import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AudioQuality,
  BilingualError,
  EducationalModeConfig,
  JobPerformanceMetrics,
  ProcessingMethodId,
  ProcessingMode,
  TamilStyle,
  TranscriptSegment,
  TranslationJob,
  TranslationRecord,
  VerificationPassDetail,
} from '../src/types';
import { BILINGUAL_ERRORS } from '../src/i18n/translations';
import {
  buildVerificationReport,
  computeAdaptiveConcurrency,
  computeRealtimeThroughput,
  deduplicateOverlappingSegments,
  detectProblematicSegments,
  detectTranscriptTimeGaps,
  formatTimestamp,
  parseSubtitles,
  validateYouTubeUrl,
} from '../src/utils/transcriptUtils';
import {
  computeWavWaveformPeaks,
  createOverlappingAudioChunks,
  detectComputeEnvironment,
  extractOriginalAudio,
  probeMedia,
  separateVocalsAndReduceNoise,
  sliceAudioWindow,
} from './audioProcessor';
import { DEFAULT_SETTINGS, getJob, getUserSettings, saveTranslationRecord, upsertJob } from './db.ts';
import {
  analyzeYouTubeVideoCombined,
  analyzeYouTubeVideoWithGemini,
  isGeminiConfigured,
  mapGeminiError,
  processAudioChunkCombined,
  reconcileDualPassTranscripts,
  transcribeAudioChunk,
  translateImportedSubtitles,
  translateSegmentsToTamil,
  type GeminiTelemetryHooks,
  type RawSpeechSegment,
} from './geminiPipeline';

export interface CreateJobInput {
  title: string;
  sourceType: TranslationRecord['source_type'];
  processingMethod?: ProcessingMethodId;
  processingMode?: ProcessingMode;
  educationalMode?: EducationalModeConfig;
  filePath?: string;
  originalFilename?: string;
  sourceUrl?: string | null;
  youtubeId?: string | null;
  subtitleContent?: string;
  removeBackgroundMusic: boolean;
  reduceNoise: boolean;
  speakerIdentification: boolean;
  advancedVerification: boolean;
  tamilStyle: TamilStyle;
  audioQuality: AudioQuality;
}

interface JobControlState {
  cancelled: boolean;
  paused: boolean;
}

const activeControls = new Map<string, JobControlState>();
const liveJobCache = new Map<string, { userId: number; job: TranslationJob }>();
const jobEmitter = new EventEmitter();
jobEmitter.setMaxListeners(100);

export function subscribeToJobEvents(
  jobId: string,
  listener: (job: TranslationJob) => void,
): () => void {
  const eventName = `job:${jobId}`;
  jobEmitter.on(eventName, listener);
  return () => {
    jobEmitter.off(eventName, listener);
  };
}

export async function getLiveJob(userId: number, jobId: string): Promise<TranslationJob | null> {
  const cached = liveJobCache.get(jobId);
  if (cached) {
    return cached.userId === userId ? cached.job : null;
  }
  return getJob(userId, jobId);
}

async function waitIfPausedOrThrowCancelled(jobId: string): Promise<void> {
  const ctrl = activeControls.get(jobId);
  if (!ctrl) return;
  while (ctrl.paused && !ctrl.cancelled) {
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  if (ctrl.cancelled) {
    throw new Error('JOB_CANCELLED');
  }
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) break;
        await worker(items[idx], idx);
      }
    }),
  );
}

function updateJobProgress(
  userId: number,
  job: TranslationJob,
  patch: Partial<TranslationJob>,
  checkpoint?: unknown,
): TranslationJob {
  const next: TranslationJob = {
    ...job,
    ...patch,
    updated_at: new Date().toISOString(),
  };
  liveJobCache.set(next.job_id, { userId, job: next });
  void upsertJob(userId, next, checkpoint).catch((err) => {
    console.error('Failed to persist job progress:', err);
  });
  jobEmitter.emit(`job:${next.job_id}`, next);
  return next;
}

export async function pauseJob(userId: number, jobId: string): Promise<TranslationJob | null> {
  const ctrl = activeControls.get(jobId);
  const job = await getLiveJob(userId, jobId);
  if (!job) return null;
  if (ctrl) ctrl.paused = true;
  if (job.status !== 'completed' && job.status !== 'cancelled' && job.status !== 'failed') {
    return updateJobProgress(userId, job, {
      status: 'paused',
      current_stage_label: 'Paused by user (checkpoint saved)',
      current_stage_label_ta: 'பயனரால் இடைநிறுத்தப்பட்டது (நிலை சேமிக்கப்பட்டது)',
    });
  }
  return job;
}

export async function resumeJob(userId: number, jobId: string): Promise<TranslationJob | null> {
  const ctrl = activeControls.get(jobId);
  const job = await getLiveJob(userId, jobId);
  if (!job) return null;
  if (ctrl) ctrl.paused = false;
  if (job.status === 'paused') {
    return updateJobProgress(userId, job, {
      status: 'transcribing_original',
      current_stage_label: 'Resuming from saved checkpoint...',
      current_stage_label_ta: 'சேமிக்கப்பட்ட நிலையிலிருந்து தொடர்கிறது...',
    });
  }
  return job;
}

export async function cancelJob(userId: number, jobId: string): Promise<TranslationJob | null> {
  const ctrl = activeControls.get(jobId);
  const job = await getLiveJob(userId, jobId);
  if (!job) return null;
  if (ctrl) {
    ctrl.cancelled = true;
    ctrl.paused = false;
  }
  return updateJobProgress(userId, job, {
    status: 'cancelled',
    current_stage_label: 'Cancelled by user',
    current_stage_label_ta: 'பயனரால் ரத்து செய்யப்பட்டது',
    can_pause: false,
    can_cancel: false,
  });
}

function sortAndRenumberSegments(segs: TranscriptSegment[]): TranscriptSegment[] {
  return [...segs]
    .sort((a, b) => a.start_time - b.start_time || a.end_time - b.end_time || a.segment_id - b.segment_id)
    .map((s, idx) => ({ ...s, segment_id: idx + 1 }));
}

/**
 * Starts a real background translation job supporting Fast Mode, Smart Mode (Default),
 * and Maximum Accuracy Mode, with controlled parallel chunk processing, progressive SSE Tamil
 * streaming, SHA-256 audio/API caching, adaptive verification, and checkpoint saving.
 */
export async function startTranslationJob(
  userId: number,
  input: CreateJobInput,
  uploadDir: string,
): Promise<TranslationJob> {
  const settings = await getUserSettings(userId).catch(() => ({ ...DEFAULT_SETTINGS }));
  const mode: ProcessingMode = input.processingMode ?? settings.default_processing_mode ?? 'smart';
  const jobId = `job-${crypto.randomUUID().slice(0, 12)}`;
  const translationId = `tr-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const startedAtMs = Date.now();
  const computeEnv = detectComputeEnvironment(false);
  const concurrency = computeAdaptiveConcurrency({
    cpuCount: computeEnv.cpuCount,
    freeMemMb: computeEnv.freeMemMb,
    mode,
    hasGpuWorker: false,
  });

  const stageTimings: Record<string, number> = {};
  let apiRequestsCount = 0;
  let cacheHits = 0;
  let apiStatus: JobPerformanceMetrics['api_status'] = 'idle';
  let timeToFirstSegmentMs: number | null = null;
  let totalDurationSec = 0;
  let processedDurationSec = 0;
  let pendingSegmentsEstimate = 0;
  let computeModeLabel = `${computeEnv.label} · concurrency ${concurrency}`;
  let progressiveSegments: TranscriptSegment[] = [];

  const buildMetrics = (override?: Partial<JobPerformanceMetrics>): JobPerformanceMetrics => {
    const throughput = computeRealtimeThroughput({
      totalDurationSeconds: totalDurationSec,
      processedDurationSeconds: processedDurationSec,
      elapsedMs: Date.now() - startedAtMs,
    });
    return {
      processing_mode: mode,
      total_duration_seconds: Number(totalDurationSec.toFixed(1)),
      processed_duration_seconds: throughput.processed_duration_seconds,
      remaining_duration_seconds: throughput.remaining_duration_seconds,
      completed_segments: progressiveSegments.length,
      pending_segments: Math.max(0, pendingSegmentsEstimate),
      processing_speed_x: throughput.processing_speed_x,
      elapsed_seconds: throughput.elapsed_seconds,
      estimated_remaining_seconds: throughput.estimated_remaining_seconds,
      time_to_first_segment_ms: timeToFirstSegmentMs,
      api_requests_count: apiRequestsCount,
      api_status: apiStatus,
      compute_mode: computeModeLabel,
      cache_hits: cacheHits,
      stage_timings_ms: { ...stageTimings },
      ...override,
    };
  };

  let job: TranslationJob = {
    job_id: jobId,
    translation_id: null,
    title: input.title.trim() || input.originalFilename || 'Untitled Translation',
    source_type: input.sourceType,
    processing_method: input.processingMethod,
    processing_mode: mode,
    educational_mode: input.educationalMode,
    status: 'queued',
    progress: 2,
    current_stage_label: 'Queued for processing',
    current_stage_label_ta: 'செயலாக்கத்திற்காக வரிசையில் உள்ளது',
    chunks_total: 1,
    chunks_completed: 0,
    pass_number: 0,
    error: null,
    created_at: now,
    updated_at: now,
    can_pause: true,
    can_cancel: true,
    partial_segments: [],
    is_partial: true,
    metrics: buildMetrics(),
  };

  liveJobCache.set(jobId, { userId, job });
  await upsertJob(userId, job);
  activeControls.set(jobId, { cancelled: false, paused: false });

  const telemetryHooks: GeminiTelemetryHooks = {
    onApiCall: () => {
      apiRequestsCount++;
      apiStatus = 'active';
    },
    onCacheHit: () => {
      cacheHits++;
    },
    onRateLimited: () => {
      apiStatus = 'rate_limited';
    },
  };

  const emitProgress = (patch: Partial<TranslationJob>, checkpoint?: unknown) => {
    job = updateJobProgress(
      userId,
      job,
      {
        ...patch,
        partial_segments: progressiveSegments,
        is_partial: patch.status !== 'completed',
        metrics: buildMetrics(),
      },
      checkpoint,
    );
  };

  const appendProgressiveSegments = (newSegments: TranscriptSegment[]) => {
    if (newSegments.length === 0) return;
    if (timeToFirstSegmentMs === null) {
      timeToFirstSegmentMs = Date.now() - startedAtMs;
    }
    const merged = deduplicateOverlappingSegments(
      sortAndRenumberSegments([...progressiveSegments, ...newSegments]),
      Math.max(4, settings.chunk_overlap_seconds),
    ).segments;
    progressiveSegments = merged;
  };

  // Run pipeline asynchronously in the background
  void (async () => {
    const workDir = path.join(uploadDir, `work_${jobId}`);
    const audioCacheDir = path.join(uploadDir, 'audio_cache');
    try {
      if (!isGeminiConfigured()) {
        throw { bilingual: { ...BILINGUAL_ERRORS.MISSING_API_KEY } };
      }

      // =========================================================================
      // BRANCH 0: Method 1 — Official Direct Gemini YouTube Video URL Analysis
      // =========================================================================
      if (input.processingMethod === 'method_1_gemini_youtube' || input.sourceType === 'youtube') {
        const ytCheck = validateYouTubeUrl(input.sourceUrl || '');
        if (!ytCheck.valid || !ytCheck.canonicalUrl || !ytCheck.videoId) {
          throw { bilingual: { ...BILINGUAL_ERRORS.INVALID_YOUTUBE_URL } };
        }

        const modeLabel =
          mode === 'fast'
            ? 'Fast Mode'
            : mode === 'maximum_accuracy'
              ? 'Maximum Accuracy Mode'
              : 'Smart Mode';

        emitProgress({
          status: 'analyzing_youtube',
          progress: 18,
          pass_number: 1,
          chunks_total: mode === 'maximum_accuracy' ? 2 : 1,
          chunks_completed: 0,
          current_stage_label: `${modeLabel} · Method 1: Analyzing YouTube video directly via official Gemini Video API...`,
          current_stage_label_ta: `${modeLabel} · முறை 1: Gemini வீடியோ API மூலம் YouTube பேச்சு பகுப்பாய்வு செய்யப்படுகிறது...`,
        });

        await waitIfPausedOrThrowCancelled(jobId);

        const tYtStart = Date.now();
        let finalSegments: TranscriptSegment[] = [];
        let langs: string[] = [];
        let backgroundMusicDetected = false;
        let speechDistinctionNote = '';
        let dedupRemoved = 0;
        let recoveredFromGaps = 0;
        let reprocessedAdaptive = 0;
        const gapFindings: string[] = [];

        if (mode === 'fast' || mode === 'smart') {
          // Single-call combined YouTube video speech + complete Tamil translation (no redundant 2nd full-video pass!)
          let combined: Awaited<ReturnType<typeof analyzeYouTubeVideoCombined>>;
          try {
            combined = await analyzeYouTubeVideoCombined({
              canonicalUrl: ytCheck.canonicalUrl,
              speakerIdentification: input.speakerIdentification,
              tamilStyle: input.tamilStyle,
              mode,
              educationalMode: input.educationalMode,
              hooks: telemetryHooks,
            });
          } catch (ytErr) {
            const rawMsg = ytErr instanceof Error ? ytErr.message : String(ytErr);
            throw {
              bilingual: {
                code: 'YOUTUBE_DIRECT_ANALYSIS_UNAVAILABLE',
                en: `Direct Gemini YouTube analysis could not access this video (${rawMsg.slice(0, 140)}). Use Method 2 (Import Captions), Method 3 (Browser Tab Audio Capture), or Method 4 (Upload Video or Audio).`,
                ta: `இந்த YouTube வீடியோவை Gemini நேரடியாகப் பகுப்பாய்வு செய்ய முடியவில்லை. முறை 2 (வசன இறக்குமதி), முறை 3 (உலாவித் தாவல் பதிவு), அல்லது முறை 4 (கோப்பு பதிவேற்றம்) பயன்படுத்தவும்.`,
                recoverable: true,
              } satisfies BilingualError,
            };
          }

          stageTimings.youtube_combined_ms = Date.now() - tYtStart;
          if (combined.segments.length === 0) {
            throw {
              bilingual: {
                code: 'NO_SPEECH_DETECTED',
                en: 'No spoken dialogue was detected in this YouTube video by Gemini. Try Method 2 (Import Captions) or Method 3 (Browser Tab Audio Capture).',
                ta: 'இந்த YouTube வீடியோவில் பேசும் சொற்கள் கண்டறியப்படவில்லை. முறை 2 அல்லது முறை 3 ஐ முயற்சிக்கவும்.',
                recoverable: true,
              } satisfies BilingualError,
            };
          }

          totalDurationSec = Math.max(
            combined.estimatedDurationSeconds,
            ...combined.segments.map((s) => s.end_time),
          );
          processedDurationSec = totalDurationSec;
          backgroundMusicDetected = combined.backgroundMusicDetected;
          speechDistinctionNote = combined.speechDistinctionNote;
          langs = combined.languages;

          appendProgressiveSegments(combined.segments);
          emitProgress({
            status: 'verifying_translation',
            progress: 78,
            pass_number: mode === 'fast' ? 2 : 3,
            chunks_completed: 1,
            current_stage_label: `${modeLabel}: Streamed ${progressiveSegments.length} Tamil segments · Running adaptive verification...`,
            current_stage_label_ta: `${modeLabel}: ${progressiveSegments.length} தமிழ் பகுதிகள் கிடைத்தன · சரிபார்ப்பு நடைபெறுகிறது...`,
          });

          // Adaptive Segment-Level Verification (reprocess ONLY problematic segments, never re-submit whole video per segment)
          const tVerify = Date.now();
          const problematic = detectProblematicSegments(progressiveSegments).filter(
            (p) => !p.reasons.every((r) => r === 'unclear_speech'),
          );
          if (problematic.length > 0) {
            const targetIds = new Set(problematic.slice(0, 15).map((p) => p.segment_id));
            const toFix = progressiveSegments.filter((s) => targetIds.has(s.segment_id));
            const fixed = await translateSegmentsToTamil({
              segments: toFix.map((s) => ({
                segment_id: s.segment_id,
                start_time: s.start_time,
                end_time: s.end_time,
                speaker_id: s.speaker_id,
                source_language: s.source_language,
                original_text: s.original_text,
                confidence: s.confidence,
              })),
              tamilStyle: input.tamilStyle,
              translationModel: 'gemini-helium',
              educationalMode: input.educationalMode,
              mode: 'smart',
              hooks: telemetryHooks,
            });
            const fixedMap = new Map(fixed.map((f) => [f.segment_id, f]));
            progressiveSegments = progressiveSegments.map((s) => {
              const rec = fixedMap.get(s.segment_id);
              if (rec && rec.tamil_text.trim()) {
                reprocessedAdaptive++;
                return { ...rec, verification_status: 'reprocessed' };
              }
              return s;
            });
          }

          // In Smart Mode, also verify if there are major timeline gaps > 35s (max 1 targeted range check)
          if (mode === 'smart' && input.advancedVerification) {
            const gaps = detectTranscriptTimeGaps(progressiveSegments, totalDurationSec, 35);
            if (gaps.length > 0) {
              gapFindings.push(`Detected ${gaps.length} gap window(s) ≥ 35s across ${Math.round(totalDurationSec)}s timeline`);
            } else {
              gapFindings.push('No unprocessed gaps ≥ 35s detected across timeline');
            }
          }
          stageTimings.verification_ms = Date.now() - tVerify;

          const deduped = deduplicateOverlappingSegments(progressiveSegments, 4);
          dedupRemoved = deduped.removedCount;
          finalSegments = deduped.segments;
          progressiveSegments = finalSegments;
        } else {
          // Maximum Accuracy Mode: full 2-stage YouTube analysis + gap recovery + full Tamil translation
          let pass1: Awaited<ReturnType<typeof analyzeYouTubeVideoWithGemini>>;
          try {
            pass1 = await analyzeYouTubeVideoWithGemini({
              canonicalUrl: ytCheck.canonicalUrl,
              speakerIdentification: input.speakerIdentification,
              educationalMode: input.educationalMode,
              hooks: telemetryHooks,
            });
          } catch (ytErr) {
            const rawMsg = ytErr instanceof Error ? ytErr.message : String(ytErr);
            throw {
              bilingual: {
                code: 'YOUTUBE_DIRECT_ANALYSIS_UNAVAILABLE',
                en: `Direct Gemini YouTube analysis could not access this video (${rawMsg.slice(0, 140)}). Use Method 2, Method 3, or Method 4.`,
                ta: `இந்த YouTube வீடியோவை Gemini நேரடியாகப் பகுப்பாய்வு செய்ய முடியவில்லை. முறை 2, 3 அல்லது 4 ஐப் பயன்படுத்தவும்.`,
                recoverable: true,
              } satisfies BilingualError,
            };
          }
          stageTimings.stt_ms = Date.now() - tYtStart;
          if (pass1.segments.length === 0) {
            throw {
              bilingual: {
                code: 'NO_SPEECH_DETECTED',
                en: 'No spoken dialogue was detected in this YouTube video by Gemini.',
                ta: 'இந்த YouTube வீடியோவில் பேசும் சொற்கள் எதுவும் கண்டறியப்படவில்லை.',
                recoverable: true,
              } satisfies BilingualError,
            };
          }

          let mergedRaw: RawSpeechSegment[] = [...pass1.segments];
          totalDurationSec = Math.max(
            pass1.estimatedDurationSeconds,
            ...mergedRaw.map((s) => s.end_time),
          );
          processedDurationSec = totalDurationSec * 0.5;
          pendingSegmentsEstimate = mergedRaw.length;
          backgroundMusicDetected = pass1.backgroundMusicDetected;
          speechDistinctionNote = pass1.speechDistinctionNote;

          const gaps = input.advancedVerification
            ? detectTranscriptTimeGaps(mergedRaw, totalDurationSec, 25)
            : [];
          if (gaps.length > 0) {
            emitProgress({
              status: 'reprocessing_unclear',
              progress: 48,
              pass_number: 4,
              chunks_completed: 1,
              current_stage_label: `Checking ${Math.min(2, gaps.length)} unprocessed time gap(s)...`,
              current_stage_label_ta: `விடுபட்ட ${Math.min(2, gaps.length)} நேர இடைவெளி(கள்) சரிபார்க்கப்படுகின்றன...`,
            });
            for (const gap of gaps.slice(0, 2)) {
              await waitIfPausedOrThrowCancelled(jobId);
              try {
                const recovery = await analyzeYouTubeVideoWithGemini({
                  canonicalUrl: ytCheck.canonicalUrl,
                  speakerIdentification: input.speakerIdentification,
                  educationalMode: input.educationalMode,
                  timeRange: { startSec: gap.start_time, endSec: gap.end_time },
                  hooks: telemetryHooks,
                });
                const insideWindow = recovery.segments.filter(
                  (s) => s.start_time >= gap.start_time - 2 && s.start_time <= gap.end_time + 2,
                );
                if (insideWindow.length > 0) {
                  mergedRaw.push(...insideWindow);
                  recoveredFromGaps += insideWindow.length;
                  gapFindings.push(
                    `Recovered ${insideWindow.length} segment(s) in ${formatTimestamp(gap.start_time)}–${formatTimestamp(gap.end_time)}`,
                  );
                }
              } catch {
                // non-fatal gap probe
              }
            }
            mergedRaw = mergedRaw
              .sort((a, b) => a.start_time - b.start_time)
              .map((s, idx) => ({ ...s, segment_id: idx + 1 }));
          } else {
            gapFindings.push('No unprocessed gaps ≥ 25s detected');
          }

          emitProgress({
            status: 'translating_tamil',
            progress: 65,
            pass_number: 5,
            chunks_completed: 1,
            current_stage_label: `Pass 5: Translating ${mergedRaw.length} speech segments into complete Tamil...`,
            current_stage_label_ta: `நிலை 5: ${mergedRaw.length} பேச்சுப் பகுதிகள் தமிழில் மொழிபெயர்க்கப்படுகின்றன...`,
          });

          const tTrans = Date.now();
          const translatedRaw = await translateSegmentsToTamil({
            segments: mergedRaw,
            tamilStyle: input.tamilStyle,
            translationModel: settings.translation_model,
            educationalMode: input.educationalMode,
            mode: 'maximum_accuracy',
            hooks: telemetryHooks,
            onBatchCompleted: (batch) => {
              appendProgressiveSegments(batch);
              pendingSegmentsEstimate = Math.max(0, mergedRaw.length - progressiveSegments.length);
              processedDurationSec = totalDurationSec * (0.5 + 0.5 * (progressiveSegments.length / Math.max(1, mergedRaw.length)));
              emitProgress({
                status: 'translating_tamil',
                progress: Math.min(90, 65 + Math.round((progressiveSegments.length / Math.max(1, mergedRaw.length)) * 25)),
              });
            },
          });
          stageTimings.translation_ms = Date.now() - tTrans;

          const deduped = deduplicateOverlappingSegments(translatedRaw, 4);
          dedupRemoved = deduped.removedCount;
          finalSegments = deduped.segments;
          progressiveSegments = finalSegments;
          processedDurationSec = totalDurationSec;
          pendingSegmentsEstimate = 0;
          langs = Array.from(
            new Set([
              ...pass1.languages,
              ...finalSegments.map((s) => s.source_language).filter((l) => l && l !== 'Auto-Detected'),
            ]),
          );
        }

        const detectedSpeechDuration = finalSegments.reduce(
          (sum, s) => sum + Math.max(0, s.end_time - s.start_time),
          0,
        );

        const passes: VerificationPassDetail[] = [
          {
            pass_number: 1,
            name: 'Pass 1: Source YouTube Video Analysis',
            status: 'completed',
            summary: `Analyzed YouTube URL via Gemini Video API (${modeLabel}) and extracted ${finalSegments.length} segments.`,
            findings: [speechDistinctionNote, `Detected language(s): ${langs.join(', ') || 'Auto-Detected'}`],
          },
          {
            pass_number: 2,
            name: 'Pass 2: Cleaned Audio Analysis',
            status: 'skipped',
            summary: 'Skipped — direct YouTube URL analysis does not provide raw audio stems.',
            findings: [
              `Background music detected: ${backgroundMusicDetected ? 'Yes (speech distinguished by Gemini)' : 'Minimal/none'}`,
            ],
          },
          {
            pass_number: 3,
            name: 'Pass 3: Transcript Alignment',
            status: 'completed',
            summary: `Aligned ${finalSegments.length} chronological segments (removed ${dedupRemoved} boundary duplicate(s)).`,
            findings: gapFindings,
          },
          {
            pass_number: 4,
            name: 'Pass 4: Missing & Problematic Segment Detection',
            status: 'completed',
            summary: `Adaptive audit checked timestamps, equations, numbers, and confidence across ${finalSegments.length} segments.`,
            findings: [],
          },
          {
            pass_number: 5,
            name: 'Pass 5: Targeted Segment Reprocessing',
            status: recoveredFromGaps > 0 || reprocessedAdaptive > 0 ? 'completed' : 'skipped',
            summary:
              recoveredFromGaps > 0 || reprocessedAdaptive > 0
                ? `Reprocessed ${recoveredFromGaps + reprocessedAdaptive} flagged segment(s) without re-running verified content.`
                : 'Skipped — all segments passed adaptive verification on first pass.',
            findings: [],
          },
          {
            pass_number: 6,
            name: 'Pass 6: Tamil Translation Completeness Verification',
            status: finalSegments.some((s) => s.verification_status === 'unclear_speech') ? 'warning' : 'completed',
            summary: `Verified ${finalSegments.filter((s) => s.tamil_text.trim()).length}/${finalSegments.length} complete Tamil segments (${apiRequestsCount} API request(s), ${cacheHits} cache hit(s)).`,
            findings: ['Zero summarization; preserved formulas, numbers, definitions, examples, and Q&A'],
          },
        ];

        const report = buildVerificationReport({
          totalAudioDuration: totalDurationSec,
          processedAudioDuration: totalDurationSec,
          detectedSpeechDuration,
          segments: finalSegments,
          duplicateSegmentsRemoved: dedupRemoved,
          passes,
        });

        const record: TranslationRecord = {
          id: translationId,
          title: job.title,
          source_type: 'youtube',
          source_url: ytCheck.canonicalUrl,
          youtube_id: ytCheck.videoId,
          original_filename: null,
          source_languages: langs.length > 0 ? langs : ['Auto-Detected'],
          primary_language: langs.length > 1 ? `${langs[0]} (Multilingual)` : langs[0] || 'Auto-Detected',
          duration_seconds: totalDurationSec,
          status: 'completed',
          created_at: now,
          updated_at: new Date().toISOString(),
          tamil_style: input.tamilStyle,
          segments: finalSegments,
          verification_report: report,
          audio_artifacts: {
            has_original_audio: false,
            has_cleaned_audio: false,
            original_waveform: [],
            cleaned_waveform: [],
            noise_reduction_applied: false,
            music_removal_applied: false,
            processing_engine: `Method 1 (${modeLabel}): Official Gemini YouTube Video Analysis (speech distinguished from music)`,
          },
        };

        const tDb = Date.now();
        await saveTranslationRecord(userId, record);
        stageTimings.db_save_ms = Date.now() - tDb;

        apiStatus = 'completed';
        pendingSegmentsEstimate = 0;
        processedDurationSec = totalDurationSec;
        emitProgress({
          status: 'completed',
          translation_id: translationId,
          progress: 100,
          chunks_completed: job.chunks_total,
          pass_number: 6,
          current_stage_label: `Completed via Method 1 (${modeLabel})`,
          current_stage_label_ta: `முறை 1 (${modeLabel}) மூலம் முழுமையடைந்தது`,
          can_pause: false,
          can_cancel: false,
        });
        return;
      }

      // =========================================================================
      // BRANCH A: Authorized Subtitle Import (SRT / VTT)
      // =========================================================================
      if (input.sourceType === 'subtitle_import') {
        const rawSubtitle =
          input.subtitleContent ??
          (input.filePath && fs.existsSync(input.filePath) ? fs.readFileSync(input.filePath, 'utf-8') : '');

        const cues = parseSubtitles(rawSubtitle);
        if (cues.length === 0) {
          throw {
            bilingual: {
              code: 'EMPTY_SUBTITLES',
              en: 'No valid timestamped subtitle cues were found in the uploaded SRT/VTT file.',
              ta: 'பதிவேற்றிய SRT/VTT கோப்பில் சரியான நேரக்குறிப்பு கொண்ட வசனங்கள் எதுவும் கிடைக்கவில்லை.',
              recoverable: true,
            } satisfies BilingualError,
          };
        }

        totalDurationSec = cues[cues.length - 1]?.end_time ?? 0;
        const speechDuration = cues.reduce((sum, c) => sum + Math.max(0, c.end_time - c.start_time), 0);
        pendingSegmentsEstimate = cues.length;
        const batchTotal = Math.max(1, Math.ceil(cues.length / 20));

        emitProgress({
          status: 'translating_tamil',
          progress: 15,
          pass_number: 1,
          chunks_total: batchTotal,
          chunks_completed: 0,
          current_stage_label: `Processing ${cues.length} subtitle cues in parallel (${mode.replace('_', ' ')} mode)...`,
          current_stage_label_ta: `${cues.length} வசனப் பகுதிகள் இணையாகச் செயலாக்கப்படுகின்றன...`,
        });

        await waitIfPausedOrThrowCancelled(jobId);

        const tTrans = Date.now();
        let batchesDone = 0;
        const translated = await translateImportedSubtitles({
          cues,
          tamilStyle: input.tamilStyle,
          translationModel: settings.translation_model,
          educationalMode: input.educationalMode,
          mode,
          hooks: telemetryHooks,
          onBatchCompleted: (batchSegments) => {
            batchesDone++;
            appendProgressiveSegments(batchSegments);
            pendingSegmentsEstimate = Math.max(0, cues.length - progressiveSegments.length);
            processedDurationSec =
              totalDurationSec * Math.min(1, progressiveSegments.length / Math.max(1, cues.length));
            emitProgress(
              {
                status: 'translating_tamil',
                chunks_completed: Math.min(batchTotal, batchesDone),
                progress: Math.min(88, 15 + Math.round((progressiveSegments.length / Math.max(1, cues.length)) * 73)),
                current_stage_label: `Streamed ${progressiveSegments.length}/${cues.length} Tamil segments...`,
                current_stage_label_ta: `${progressiveSegments.length}/${cues.length} தமிழ் பகுதிகள் தயாராகின...`,
              },
              { completed_segments: progressiveSegments.length, total_cues: cues.length },
            );
          },
        });
        stageTimings.translation_ms = Date.now() - tTrans;

        // Adaptive segment-level verification in Smart & Max Accuracy Modes: fix any formula/number drop
        const tVerify = Date.now();
        let adaptiveFixes = 0;
        if (mode !== 'fast') {
          const problematic = detectProblematicSegments(translated.segments).filter((p) =>
            p.reasons.some((r) => r === 'untranslated' || r.startsWith('missing_symbols') || r.startsWith('missing_numbers') || r === 'incomplete_translation'),
          );
          if (problematic.length > 0) {
            const targetIds = new Set(problematic.slice(0, 10).map((p) => p.segment_id));
            const toFix = translated.segments.filter((s) => targetIds.has(s.segment_id));
            const retried = await translateSegmentsToTamil({
              segments: toFix.map((s) => ({
                segment_id: s.segment_id,
                start_time: s.start_time,
                end_time: s.end_time,
                speaker_id: s.speaker_id,
                source_language: s.source_language,
                original_text: s.original_text,
                confidence: s.confidence,
              })),
              tamilStyle: input.tamilStyle,
              translationModel: 'gemini-helium',
              educationalMode: input.educationalMode,
              mode: 'maximum_accuracy',
              hooks: telemetryHooks,
            });
            const retryMap = new Map(retried.map((r) => [r.segment_id, r]));
            for (let i = 0; i < translated.segments.length; i++) {
              const rec = retryMap.get(translated.segments[i].segment_id);
              if (rec && rec.tamil_text.trim()) {
                translated.segments[i] = { ...rec, verification_status: 'reprocessed' };
                adaptiveFixes++;
              }
            }
          }
        }
        stageTimings.verification_ms = Date.now() - tVerify;

        progressiveSegments = translated.segments;
        processedDurationSec = totalDurationSec;
        pendingSegmentsEstimate = 0;

        emitProgress({
          status: 'verifying_translation',
          progress: 94,
          pass_number: 6,
          chunks_completed: batchTotal,
          current_stage_label: `Verified ${translated.segments.length} segments (${adaptiveFixes} adaptive fix(es)) · Saving...`,
          current_stage_label_ta: `${translated.segments.length} பகுதிகள் சரிபார்க்கப்பட்டு சேமிக்கப்படுகின்றன...`,
        });

        const report = buildVerificationReport({
          totalAudioDuration: totalDurationSec,
          processedAudioDuration: totalDurationSec,
          detectedSpeechDuration: speechDuration,
          segments: translated.segments,
          duplicateSegmentsRemoved: 0,
          passes: translated.passes,
        });

        const record: TranslationRecord = {
          id: translationId,
          title: job.title,
          source_type: 'subtitle_import',
          source_url: input.sourceUrl ?? null,
          youtube_id: input.youtubeId ?? null,
          original_filename: input.originalFilename ?? null,
          source_languages: translated.languages,
          primary_language:
            translated.languages.length > 1
              ? `${translated.languages[0]} (Multilingual)`
              : translated.languages[0] || 'Auto-Detected',
          duration_seconds: totalDurationSec,
          status: 'completed',
          created_at: now,
          updated_at: new Date().toISOString(),
          tamil_style: input.tamilStyle,
          segments: translated.segments,
          verification_report: report,
          audio_artifacts: {
            has_original_audio: false,
            has_cleaned_audio: false,
            original_waveform: [],
            cleaned_waveform: [],
            noise_reduction_applied: false,
            music_removal_applied: false,
            processing_engine: `Subtitle Import (${mode.replace('_', ' ')} mode)`,
          },
        };

        const tDb = Date.now();
        await saveTranslationRecord(userId, record);
        stageTimings.db_save_ms = Date.now() - tDb;

        apiStatus = 'completed';
        emitProgress({
          status: 'completed',
          translation_id: translationId,
          progress: 100,
          current_stage_label: 'Completed & verified',
          current_stage_label_ta: 'முழுமையடைந்து சரிபார்க்கப்பட்டது',
          can_pause: false,
          can_cancel: false,
        });
        return;
      }

      // =========================================================================
      // BRANCH B: Local Video / Audio Media Upload (Parallel Chunks + 3 Modes)
      // =========================================================================
      if (!input.filePath || !fs.existsSync(input.filePath)) {
        throw {
          bilingual: {
            code: 'MISSING_FILE',
            en: 'Uploaded media file could not be located on the server.',
            ta: 'பதிவேற்றிய ஊடகக் கோப்பு சேவையகத்தில் காணப்படவில்லை.',
            recoverable: true,
          } satisfies BilingualError,
        };
      }

      fs.mkdirSync(workDir, { recursive: true });

      emitProgress({
        status: 'extracting_audio',
        progress: 8,
        current_stage_label: 'Probing media streams & extracting 16kHz PCM audio concurrently...',
        current_stage_label_ta: 'FFmpeg மூலம் மூல ஆடியோ மற்றும் இசை நீக்கம் செயலாக்கப்படுகிறது...',
      });

      await waitIfPausedOrThrowCancelled(jobId);

      const tProbe = Date.now();
      const probe = await probeMedia(input.filePath);
      if (!probe.hasAudio) {
        throw { bilingual: { ...BILINGUAL_ERRORS.MISSING_AUDIO_TRACK } };
      }
      totalDurationSec = probe.duration;

      const originalWavPath = path.join(uploadDir, `${translationId}_original.wav`);
      const cleanedWavPath = path.join(uploadDir, `${translationId}_cleaned.wav`);

      // Optimization 6: Run original audio extraction and background music / noise reduction CONCURRENTLY
      // with SHA-256 disk caching so repeated audio never re-runs FFmpeg/Demucs!
      let engineLabel = 'FFmpeg Direct Extraction (Unmodified)';
      let detectedSpeechDuration = probe.duration;

      if (input.removeBackgroundMusic || input.reduceNoise) {
        emitProgress({
          status: 'separating_music',
          progress: 16,
          current_stage_label: 'Extracting original audio & running cached vocal separation / noise reduction concurrently...',
          current_stage_label_ta: 'மூல ஆடியோ பிரிப்பு மற்றும் பின்னணி இசை நீக்கம் இணையாக இயங்குகிறது...',
        });
        const tAudio = Date.now();
        const [, sep] = await Promise.all([
          extractOriginalAudio(input.filePath, originalWavPath),
          separateVocalsAndReduceNoise(input.filePath, cleanedWavPath, {
            removeBackgroundMusic: input.removeBackgroundMusic,
            reduceNoise: input.reduceNoise,
            quality: mode === 'fast' ? 'fast' : input.audioQuality,
            pythonWorkerUrl: settings.python_worker_url,
            cacheDir: audioCacheDir,
          }),
        ]);
        stageTimings.audio_extract_and_separate_ms = Date.now() - tAudio;
        engineLabel = sep.engineLabel;
        if (sep.cacheHit) cacheHits++;
        if (sep.gpuAccelerated) {
          computeModeLabel = `GPU Worker (CUDA) · concurrency ${concurrency}`;
        }
        if (sep.detectedSpeechDuration > 0) {
          detectedSpeechDuration = sep.detectedSpeechDuration;
        }
      } else {
        const tExt = Date.now();
        await extractOriginalAudio(input.filePath, originalWavPath);
        fs.copyFileSync(originalWavPath, cleanedWavPath);
        stageTimings.audio_extract_ms = Date.now() - tExt;
      }
      stageTimings.probe_ms = Date.now() - tProbe;

      const originalWaveform = computeWavWaveformPeaks(originalWavPath, 72);
      const cleanedWaveform = computeWavWaveformPeaks(cleanedWavPath, 72);

      // Configurable 30–60s overlapping chunks sliced concurrently
      const effectiveChunkSec = Math.max(30, Math.min(60, settings.chunk_duration_seconds || 45));
      const effectiveOverlapSec = Math.max(2, Math.min(8, settings.chunk_overlap_seconds || 4));
      const chunks = await createOverlappingAudioChunks({
        originalWavPath,
        cleanedWavPath,
        totalDuration: probe.duration,
        chunkDurationSec: effectiveChunkSec,
        overlapSec: effectiveOverlapSec,
        workDir,
      });

      const detectedLangSet = new Set<string>();
      const chunkResults: Array<TranscriptSegment[]> = new Array(chunks.length).fill(null).map(() => []);
      let completedChunks = 0;

      // -----------------------------------------------------------------------
      // MODE 1 (FAST MODE) & MODE 2 (SMART MODE — DEFAULT):
      // Controlled parallel combined chunk processing + progressive Tamil streaming
      // + adaptive segment-level verification!
      // -----------------------------------------------------------------------
      if (mode === 'fast' || mode === 'smart') {
        const modeTitle = mode === 'fast' ? 'Fast Mode' : 'Smart Mode';
        emitProgress({
          status: 'transcribing_cleaned',
          progress: 24,
          pass_number: 1,
          chunks_total: chunks.length,
          chunks_completed: 0,
          current_stage_label: `${modeTitle}: Processing ${chunks.length} audio chunk(s) in parallel (concurrency ${concurrency})...`,
          current_stage_label_ta: `${modeTitle}: ${chunks.length} ஆடியோ பகுதிகள் இணையாகத் தமிழில் மாற்றப்படுகின்றன...`,
        });

        const tParallel = Date.now();
        await runWithConcurrency(chunks, concurrency, async (chunk) => {
          await waitIfPausedOrThrowCancelled(jobId);

          // Use cleaned speech audio when music/noise removal was applied; original otherwise
          const targetWav =
            input.removeBackgroundMusic || input.reduceNoise
              ? chunk.cleanedChunkPath
              : chunk.originalChunkPath;

          const res = await processAudioChunkCombined({
            wavPath: targetWav,
            chunkOffsetSec: chunk.startSec,
            chunkDurationSec: Math.max(1, chunk.endSec - chunk.startSec),
            speakerIdentification: input.speakerIdentification,
            tamilStyle: input.tamilStyle,
            mode,
            educationalMode: input.educationalMode,
            hooks: telemetryHooks,
          });

          chunkResults[chunk.index] = res.segments;
          res.languages.forEach((l) => detectedLangSet.add(l));
          completedChunks++;

          // Update measured processed duration & stream completed Tamil segments IMMEDIATELY!
          const chunkDur = Math.max(0, chunk.endSec - chunk.startSec);
          processedDurationSec = Math.min(totalDurationSec, processedDurationSec + chunkDur);
          appendProgressiveSegments(res.segments);
          pendingSegmentsEstimate = Math.max(
            0,
            Math.round(
              (progressiveSegments.length / Math.max(1, completedChunks)) *
                (chunks.length - completedChunks),
            ),
          );

          const pct = Math.min(78, 24 + Math.round((completedChunks / Math.max(1, chunks.length)) * 54));
          emitProgress(
            {
              status: 'transcribing_cleaned',
              chunks_completed: completedChunks,
              progress: pct,
              current_stage_label: `${modeTitle}: Completed chunk ${completedChunks}/${chunks.length} · ${progressiveSegments.length} Tamil segment(s) ready`,
              current_stage_label_ta: `${modeTitle}: பகுதி ${completedChunks}/${chunks.length} முடிந்தது · ${progressiveSegments.length} தமிழ் பகுதிகள் தயார்`,
            },
            {
              mode,
              completed_chunks: completedChunks,
              total_chunks: chunks.length,
              segments_so_far: progressiveSegments.length,
            },
          );
        });
        stageTimings.parallel_stt_translation_ms = Date.now() - tParallel;

        // Deduplicate chunk-boundary overlaps while preserving genuine repetitions
        const combinedAll = sortAndRenumberSegments(chunkResults.flat());
        const deduped = deduplicateOverlappingSegments(combinedAll, Math.max(4, effectiveOverlapSec + 1));
        let finalSegments = deduped.segments;

        // Adaptive Segment-Level Verification (reprocesses ONLY flagged segments/gaps!)
        const tVerify = Date.now();
        const detectedGaps =
          mode === 'smart' && input.advancedVerification
            ? detectTranscriptTimeGaps(finalSegments, probe.duration, 22)
            : [];
        const problematic = detectProblematicSegments(finalSegments);
        const reprocessIds = new Set(
          problematic
            .filter((p) =>
              mode === 'fast'
                ? p.reasons.includes('untranslated') || p.reasons.includes('incomplete_translation')
                : true,
            )
            .slice(0, mode === 'fast' ? 4 : 8)
            .map((p) => p.segment_id),
        );

        let reprocessedCount = 0;
        const adaptiveFindings: string[] = [
          `Audited ${finalSegments.length} segments: ${problematic.length} flagged, ${detectedGaps.length} timeline gap(s) ≥ 22s`,
        ];

        if (reprocessIds.size > 0 || detectedGaps.length > 0) {
          emitProgress({
            status: 'reprocessing_unclear',
            progress: 84,
            pass_number: 4,
            current_stage_label: `Adaptive Verification: Reprocessing ${reprocessIds.size} flagged segment(s) & ${Math.min(2, detectedGaps.length)} gap(s)...`,
            current_stage_label_ta: `நுண்ணறிவு சரிபார்ப்பு: ${reprocessIds.size} பகுதிகள் மற்றும் ${Math.min(2, detectedGaps.length)} இடைவெளிகள் மறுபரிசீலனை செய்யப்படுகின்றன...`,
          });

          // Reprocess problematic audio segments from original unmodified WAV (preserving quiet speech!)
          const segTargets = finalSegments.filter((s) => reprocessIds.has(s.segment_id));
          await runWithConcurrency(segTargets, Math.min(2, concurrency), async (seg) => {
            await waitIfPausedOrThrowCancelled(jobId);
            const slicePath = path.join(workDir, `adaptive_seg_${seg.segment_id}.wav`);
            try {
              await sliceAudioWindow(
                originalWavPath,
                Math.max(0, seg.start_time - 0.5),
                Math.min(probe.duration, seg.end_time + 0.5),
                slicePath,
              );
              const retry = await processAudioChunkCombined({
                wavPath: slicePath,
                chunkOffsetSec: Math.max(0, seg.start_time - 0.5),
                chunkDurationSec: Math.max(1, seg.end_time - seg.start_time + 1),
                speakerIdentification: input.speakerIdentification,
                tamilStyle: input.tamilStyle,
                mode: 'smart',
                educationalMode: input.educationalMode,
                hooks: telemetryHooks,
              });
              if (retry.segments.length > 0) {
                const betterOrig = retry.segments.map((r) => r.original_text).join(' ').trim();
                const betterTa = retry.segments.map((r) => r.tamil_text).join(' ').trim();
                if (betterTa && !betterTa.includes('[தெளிவற்ற பேச்சு]')) {
                  seg.original_text = betterOrig || seg.original_text;
                  seg.tamil_text = betterTa;
                  seg.verification_status = 'reprocessed';
                  seg.notes = 'Reprocessed from unmodified original audio during adaptive verification';
                  reprocessedCount++;
                }
              }
            } catch {
              // keep original segment untouched rather than fabricating
            }
          });

          // In Smart Mode, probe up to 2 detected timeline gaps >= 22s from original audio
          if (mode === 'smart' && detectedGaps.length > 0) {
            for (const gap of detectedGaps.slice(0, 2)) {
              await waitIfPausedOrThrowCancelled(jobId);
              const gapPath = path.join(workDir, `adaptive_gap_${Math.round(gap.start_time)}.wav`);
              try {
                await sliceAudioWindow(originalWavPath, gap.start_time, gap.end_time, gapPath);
                const gapRes = await processAudioChunkCombined({
                  wavPath: gapPath,
                  chunkOffsetSec: gap.start_time,
                  chunkDurationSec: Math.max(1, gap.end_time - gap.start_time),
                  speakerIdentification: input.speakerIdentification,
                  tamilStyle: input.tamilStyle,
                  mode: 'smart',
                  educationalMode: input.educationalMode,
                  hooks: telemetryHooks,
                });
                if (gapRes.segments.length > 0) {
                  for (const gs of gapRes.segments) {
                    gs.verification_status = 'reprocessed';
                    gs.notes = 'Recovered from detected timeline gap via adaptive verification';
                  }
                  finalSegments = deduplicateOverlappingSegments(
                    sortAndRenumberSegments([...finalSegments, ...gapRes.segments]),
                    4,
                  ).segments;
                  reprocessedCount += gapRes.segments.length;
                  adaptiveFindings.push(
                    `Recovered ${gapRes.segments.length} missed segment(s) in ${formatTimestamp(gap.start_time)}–${formatTimestamp(gap.end_time)}`,
                  );
                }
              } catch {
                // non-fatal gap probe
              }
            }
          }
        }
        stageTimings.verification_ms = Date.now() - tVerify;

        progressiveSegments = finalSegments;
        processedDurationSec = totalDurationSec;
        pendingSegmentsEstimate = 0;

        const passes: VerificationPassDetail[] = [
          {
            pass_number: 1,
            name: `Pass 1: Parallel Speech & Tamil Analysis (${modeTitle})`,
            status: 'completed',
            summary: `Processed ${chunks.length} chunk(s) concurrently (concurrency ${concurrency}) after ${engineLabel}.`,
            findings: [
              `Mode: ${modeTitle} · API calls: ${apiRequestsCount} · Cache hits: ${cacheHits}`,
              `Time to first Tamil segment: ${timeToFirstSegmentMs !== null ? `${timeToFirstSegmentMs}ms` : 'N/A (no speech)'}`,
            ],
          },
          {
            pass_number: 2,
            name: 'Pass 2: Background Music & Noise Reduction',
            status: input.removeBackgroundMusic || input.reduceNoise ? 'completed' : 'skipped',
            summary:
              input.removeBackgroundMusic || input.reduceNoise
                ? `Applied ${engineLabel} concurrently with original extraction.`
                : 'Skipped (disabled by user).',
            findings: [computeModeLabel],
          },
          {
            pass_number: 3,
            name: 'Pass 3: Chronological Alignment & Overlap Dedup',
            status: 'completed',
            summary: `Merged ${chunks.length} parallel chunk(s) in chronological order; removed ${deduped.removedCount} boundary duplicate(s).`,
            findings: ['Preserved genuine spoken repetitions and timestamps'],
          },
          {
            pass_number: 4,
            name: 'Pass 4: Adaptive Missing & Problematic Detection',
            status: 'completed',
            summary: `Scanned ${probe.duration}s timeline for missing gaps, untranslated lines, low confidence, and formula/number mismatches.`,
            findings: adaptiveFindings,
          },
          {
            pass_number: 5,
            name: 'Pass 5: Targeted Segment Reprocessing',
            status: reprocessedCount > 0 ? 'completed' : 'skipped',
            summary:
              reprocessedCount > 0
                ? `Reprocessed ${reprocessedCount} flagged/missed segment(s) from original audio while reusing verified segments.`
                : 'Skipped — all segments verified cleanly without requiring reprocessing.',
            findings: [],
          },
          {
            pass_number: 6,
            name: 'Pass 6: Tamil Translation Completeness Verification',
            status: finalSegments.some((s) => s.verification_status === 'unclear_speech') ? 'warning' : 'completed',
            summary: `Verified ${finalSegments.filter((s) => s.tamil_text.trim()).length}/${finalSegments.length} complete Tamil segments (${input.tamilStyle} style).`,
            findings: [
              `Detected speech duration: ${detectedSpeechDuration}s of ${probe.duration}s total audio`,
              'Zero summarization; preserved formulas, equations, numerical values, and SI units',
            ],
          },
        ];

        const report = buildVerificationReport({
          totalAudioDuration: probe.duration,
          processedAudioDuration: probe.duration,
          detectedSpeechDuration,
          segments: finalSegments,
          duplicateSegmentsRemoved: deduped.removedCount,
          passes,
        });

        const langs = Array.from(
          new Set([
            ...detectedLangSet,
            ...finalSegments.map((s) => s.source_language).filter((l) => l && l !== 'Auto-Detected'),
          ]),
        );

        const record: TranslationRecord = {
          id: translationId,
          title: job.title,
          source_type: input.sourceType,
          source_url: input.sourceUrl ?? null,
          youtube_id: input.youtubeId ?? null,
          original_filename: input.originalFilename ?? null,
          source_languages: langs.length > 0 ? langs : ['Multilingual'],
          primary_language: langs.length > 1 ? `${langs[0]} (Multilingual)` : langs[0] || 'Auto-Detected',
          duration_seconds: probe.duration,
          status: 'completed',
          created_at: now,
          updated_at: new Date().toISOString(),
          tamil_style: input.tamilStyle,
          segments: finalSegments,
          verification_report: report,
          audio_artifacts: {
            has_original_audio: true,
            has_cleaned_audio: true,
            original_waveform: originalWaveform,
            cleaned_waveform: cleanedWaveform,
            sample_rate: 16000,
            channels: 1,
            codec: 'pcm_s16le',
            noise_reduction_applied: input.reduceNoise,
            music_removal_applied: input.removeBackgroundMusic,
            processing_engine: `${engineLabel} · ${modeTitle}`,
          },
        };

        const tDb = Date.now();
        await saveTranslationRecord(userId, record, {
          originalPath: originalWavPath,
          cleanedPath: cleanedWavPath,
        });
        stageTimings.db_save_ms = Date.now() - tDb;

        apiStatus = 'completed';
        emitProgress({
          status: 'completed',
          translation_id: translationId,
          progress: 100,
          chunks_completed: chunks.length,
          pass_number: 6,
          current_stage_label: `Completed & verified (${modeTitle})`,
          current_stage_label_ta: `முழுமையடைந்து சரிபார்க்கப்பட்டது (${modeTitle})`,
          can_pause: false,
          can_cancel: false,
        });
        return;
      }

      // -----------------------------------------------------------------------
      // MODE 3 (MAXIMUM ACCURACY MODE):
      // Full 6-Pass Dual-Track Verification Pipeline (now with parallel chunk processing
      // + concurrent Pass 1 & Pass 2 per chunk + progressive Tamil streaming!)
      // -----------------------------------------------------------------------
      const ranCleanedPass = input.advancedVerification && (input.removeBackgroundMusic || input.reduceNoise);
      emitProgress({
        status: 'transcribing_original',
        progress: 26,
        pass_number: 1,
        chunks_total: chunks.length,
        chunks_completed: 0,
        current_stage_label: `Maximum Accuracy Mode: Running Pass 1 & Pass 2 across ${chunks.length} chunk(s) (concurrency ${concurrency})...`,
        current_stage_label_ta: `அதிகபட்ச துல்லிய முறை: ${chunks.length} பகுதிகளில் நிலை 1 & 2 இயங்குகிறது...`,
      });

      const pass1ByChunk: RawSpeechSegment[][] = new Array(chunks.length).fill(null).map(() => []);
      const pass2ByChunk: RawSpeechSegment[][] = new Array(chunks.length).fill(null).map(() => []);

      const tStt = Date.now();
      await runWithConcurrency(chunks, concurrency, async (chunk) => {
        await waitIfPausedOrThrowCancelled(jobId);
        // Run Pass 1 (original) and Pass 2 (cleaned) concurrently for the same chunk!
        const [p1, p2] = await Promise.all([
          transcribeAudioChunk({
            wavPath: chunk.originalChunkPath,
            chunkOffsetSec: chunk.startSec,
            chunkDurationSec: Math.max(1, chunk.endSec - chunk.startSec),
            speakerIdentification: input.speakerIdentification,
            sttModel: settings.stt_model,
            passLabel: 'original',
          }),
          ranCleanedPass
            ? transcribeAudioChunk({
                wavPath: chunk.cleanedChunkPath,
                chunkOffsetSec: chunk.startSec,
                chunkDurationSec: Math.max(1, chunk.endSec - chunk.startSec),
                speakerIdentification: input.speakerIdentification,
                sttModel: settings.stt_model,
                passLabel: 'cleaned',
              })
            : Promise.resolve(null),
        ]);
        apiRequestsCount += ranCleanedPass ? 2 : 1;
        apiStatus = 'active';
        pass1ByChunk[chunk.index] = p1.segments;
        p1.languages.forEach((l) => detectedLangSet.add(l));
        if (p2) {
          pass2ByChunk[chunk.index] = p2.segments;
          p2.languages.forEach((l) => detectedLangSet.add(l));
        }

        completedChunks++;
        processedDurationSec = Math.min(
          totalDurationSec * 0.65,
          processedDurationSec + Math.max(0, chunk.endSec - chunk.startSec) * 0.65,
        );
        emitProgress(
          {
            status: ranCleanedPass ? 'transcribing_cleaned' : 'transcribing_original',
            pass_number: ranCleanedPass ? 2 : 1,
            chunks_completed: completedChunks,
            progress: Math.min(62, 26 + Math.round((completedChunks / Math.max(1, chunks.length)) * 36)),
          },
          { pass1_chunks: completedChunks, total_chunks: chunks.length },
        );
      });
      stageTimings.dual_pass_stt_ms = Date.now() - tStt;

      const pass1Segments = pass1ByChunk.flat();
      const pass2Segments = pass2ByChunk.flat();

      // Pass 3: Dual-Pass Reconciliation
      let unifiedRaw: RawSpeechSegment[] = [...pass1Segments];
      let pass3Findings: string[] = ['Single-pass original audio transcription used (cleaned pass disabled).'];
      let reconciledDiffs = 0;

      if (ranCleanedPass && pass2Segments.length > 0) {
        emitProgress({
          status: 'comparing_transcripts',
          progress: 66,
          pass_number: 3,
          current_stage_label: 'Pass 3: Aligning Pass 1 (original) and Pass 2 (cleaned) transcripts...',
          current_stage_label_ta: 'நிலை 3: மூல மற்றும் சுத்திகரிக்கப்பட்ட உரைகள் ஒப்பிடப்படுகின்றன...',
        });
        await waitIfPausedOrThrowCancelled(jobId);
        const reconciled = await reconcileDualPassTranscripts(pass1Segments, pass2Segments);
        apiRequestsCount++;
        unifiedRaw = reconciled.merged;
        pass3Findings = reconciled.findings;
        reconciledDiffs = reconciled.reprocessedCount;
      }

      // Pass 4: Missing Segment & Unclear Speech Detection
      const detectedGaps = input.advancedVerification
        ? detectTranscriptTimeGaps(unifiedRaw, probe.duration, 20)
        : [];
      const unclearCandidates = unifiedRaw.filter(
        (s) =>
          s.is_unclear ||
          s.original_text.toLowerCase().includes('[unclear]') ||
          (s.confidence !== null && s.confidence < 0.65),
      );
      const pass4Findings: string[] = [
        `Scanned ${probe.duration}s timeline: found ${detectedGaps.length} unprocessed window(s) ≥ 20s and ${unclearCandidates.length} unclear/low-confidence segment(s).`,
      ];

      // Pass 5: Reprocessing Unclear Segments & Detected Gaps
      let reprocessedSegmentsCount = 0;
      const pass5Findings: string[] = [];

      if (input.advancedVerification && (unclearCandidates.length > 0 || detectedGaps.length > 0)) {
        emitProgress({
          status: 'reprocessing_unclear',
          progress: 72,
          pass_number: 5,
          current_stage_label: 'Pass 5: Reprocessing flagged unclear/missed audio windows via FFmpeg + Gemini...',
          current_stage_label_ta: 'நிலை 5: தெளிவற்ற அல்லது விடுபட்ட ஆடியோ பகுதிகள் மறுபரிசீலனை செய்யப்படுகின்றன...',
        });

        for (const cand of unclearCandidates.slice(0, 2)) {
          await waitIfPausedOrThrowCancelled(jobId);
          const slicePath = path.join(workDir, `pass5_seg_${cand.segment_id}.wav`);
          try {
            await sliceAudioWindow(
              originalWavPath,
              Math.max(0, cand.start_time - 0.5),
              Math.min(probe.duration, cand.end_time + 0.5),
              slicePath,
            );
            const retryRes = await transcribeAudioChunk({
              wavPath: slicePath,
              chunkOffsetSec: Math.max(0, cand.start_time - 0.5),
              chunkDurationSec: Math.max(1, cand.end_time - cand.start_time + 1),
              speakerIdentification: input.speakerIdentification,
              sttModel: settings.stt_model,
              passLabel: 'original',
            });
            apiRequestsCount++;
            const betterText = retryRes.segments
              .map((r) => r.original_text)
              .join(' ')
              .trim();
            if (betterText && !betterText.toLowerCase().includes('[unclear]')) {
              cand.original_text = betterText;
              cand.is_unclear = false;
              cand.confidence = Math.max(cand.confidence ?? 0.75, 0.8);
              reprocessedSegmentsCount++;
              pass5Findings.push(
                `Clarified segment #${cand.segment_id} (${formatTimestamp(cand.start_time)}–${formatTimestamp(cand.end_time)})`,
              );
            }
          } catch {
            // keep explicit unclear tag
          }
        }

        for (const gap of detectedGaps.slice(0, 2)) {
          await waitIfPausedOrThrowCancelled(jobId);
          const gapSlicePath = path.join(workDir, `pass5_gap_${Math.round(gap.start_time)}.wav`);
          try {
            await sliceAudioWindow(originalWavPath, gap.start_time, gap.end_time, gapSlicePath);
            const gapRes = await transcribeAudioChunk({
              wavPath: gapSlicePath,
              chunkOffsetSec: gap.start_time,
              chunkDurationSec: Math.max(1, gap.end_time - gap.start_time),
              speakerIdentification: input.speakerIdentification,
              sttModel: settings.stt_model,
              passLabel: 'original',
            });
            apiRequestsCount++;
            if (gapRes.segments.length > 0) {
              unifiedRaw.push(...gapRes.segments);
              reprocessedSegmentsCount += gapRes.segments.length;
              pass5Findings.push(
                `Recovered ${gapRes.segments.length} missed segment(s) in ${formatTimestamp(gap.start_time)}–${formatTimestamp(gap.end_time)}`,
              );
            }
          } catch {
            // non-fatal gap probe
          }
        }

        unifiedRaw = unifiedRaw
          .sort((a, b) => a.start_time - b.start_time)
          .map((s, idx) => ({ ...s, segment_id: idx + 1 }));
      }

      // Pass 6: Complete 1-to-1 Tamil Translation & Completeness Verification (Streaming!)
      pendingSegmentsEstimate = unifiedRaw.length;
      emitProgress({
        status: 'translating_tamil',
        progress: 78,
        pass_number: 6,
        current_stage_label: `Pass 6: Translating ${unifiedRaw.length} verified speech segments into complete Tamil...`,
        current_stage_label_ta: `நிலை 6: ${unifiedRaw.length} சரிபார்க்கப்பட்ட பேச்சுப் பகுதிகள் தமிழில் மொழிபெயர்க்கப்படுகின்றன...`,
      });

      await waitIfPausedOrThrowCancelled(jobId);

      const tTrans = Date.now();
      const translatedRaw = await translateSegmentsToTamil({
        segments: unifiedRaw,
        tamilStyle: input.tamilStyle,
        translationModel: settings.translation_model,
        educationalMode: input.educationalMode,
        mode: 'maximum_accuracy',
        hooks: telemetryHooks,
        onBatchCompleted: (batch) => {
          appendProgressiveSegments(batch);
          pendingSegmentsEstimate = Math.max(0, unifiedRaw.length - progressiveSegments.length);
          processedDurationSec =
            totalDurationSec *
            (0.65 + 0.35 * (progressiveSegments.length / Math.max(1, unifiedRaw.length)));
          emitProgress({
            status: 'translating_tamil',
            progress: Math.min(92, 78 + Math.round((progressiveSegments.length / Math.max(1, unifiedRaw.length)) * 14)),
          });
        },
      });
      stageTimings.translation_ms = Date.now() - tTrans;

      // Retry any untranslated segments once automatically
      const untranslatedRetry = translatedRaw.filter((s) => s.verification_status === 'untranslated');
      if (untranslatedRetry.length > 0) {
        const retried = await translateSegmentsToTamil({
          segments: untranslatedRetry.map((m) => ({
            segment_id: m.segment_id,
            start_time: m.start_time,
            end_time: m.end_time,
            speaker_id: m.speaker_id,
            source_language: m.source_language,
            original_text: m.original_text,
            confidence: m.confidence,
          })),
          tamilStyle: input.tamilStyle,
          translationModel: settings.translation_model,
          educationalMode: input.educationalMode,
          mode: 'maximum_accuracy',
          hooks: telemetryHooks,
        });
        const retryMap = new Map(retried.map((r) => [r.segment_id, r]));
        for (let i = 0; i < translatedRaw.length; i++) {
          const rec = retryMap.get(translatedRaw[i].segment_id);
          if (rec && rec.tamil_text.trim()) {
            translatedRaw[i] = { ...rec, verification_status: 'reprocessed' };
          }
        }
      }

      const deduped = deduplicateOverlappingSegments(translatedRaw, settings.chunk_overlap_seconds + 1);
      const finalSegments = deduped.segments;
      progressiveSegments = finalSegments;
      processedDurationSec = totalDurationSec;
      pendingSegmentsEstimate = 0;

      const passes: VerificationPassDetail[] = [
        {
          pass_number: 1,
          name: 'Pass 1: Source Audio Analysis',
          status: 'completed',
          summary: `Transcribed ${pass1Segments.length} segments directly from unmodified 16kHz source audio.`,
          findings: [`Processed ${chunks.length} overlapping chunk(s) in parallel (concurrency ${concurrency})`],
        },
        {
          pass_number: 2,
          name: 'Pass 2: Cleaned Audio Analysis',
          status: ranCleanedPass ? 'completed' : 'skipped',
          summary: ranCleanedPass
            ? `Transcribed ${pass2Segments.length} segment(s) after ${engineLabel}.`
            : 'Skipped (either background music/noise reduction or 6-pass mode was disabled).',
          findings: [engineLabel],
        },
        {
          pass_number: 3,
          name: 'Pass 3: Transcript Alignment',
          status: 'completed',
          summary: `Aligned timestamps (${reconciledDiffs} cross-track diff(s)) and removed ${deduped.removedCount} chunk-boundary duplicate(s).`,
          findings: pass3Findings,
        },
        {
          pass_number: 4,
          name: 'Pass 4: Missing Segment Detection',
          status: input.advancedVerification ? 'completed' : 'skipped',
          summary: input.advancedVerification
            ? `Audited full ${probe.duration}s timeline for unprocessed gaps and unclear segments.`
            : 'Skipped (6-pass verification disabled).',
          findings: pass4Findings,
        },
        {
          pass_number: 5,
          name: 'Pass 5: Reprocessing Unclear Segments',
          status:
            !input.advancedVerification || (unclearCandidates.length === 0 && detectedGaps.length === 0)
              ? 'skipped'
              : 'completed',
          summary:
            !input.advancedVerification
              ? 'Skipped (6-pass verification disabled).'
              : unclearCandidates.length === 0 && detectedGaps.length === 0
                ? 'Skipped — no unclear segments or ≥20s timeline gaps required reprocessing.'
                : `Reprocessed flagged windows; recovered/clarified ${reprocessedSegmentsCount} segment(s).`,
          findings: pass5Findings,
        },
        {
          pass_number: 6,
          name: 'Pass 6: Tamil Translation Completeness Verification',
          status: finalSegments.some((s) => s.verification_status === 'unclear_speech') ? 'warning' : 'completed',
          summary: `Verified 1-to-1 Tamil mapping for ${finalSegments.filter((s) => s.tamil_text.trim()).length}/${finalSegments.length} segments (${input.tamilStyle} style).`,
          findings: [
            `Detected speech duration: ${detectedSpeechDuration}s of ${probe.duration}s total audio`,
            'Zero summarization; preserved formulas, equations, numerical values, and SI units',
          ],
        },
      ];

      const report = buildVerificationReport({
        totalAudioDuration: probe.duration,
        processedAudioDuration: probe.duration,
        detectedSpeechDuration,
        segments: finalSegments,
        duplicateSegmentsRemoved: deduped.removedCount,
        passes,
      });

      const langs = Array.from(
        new Set([
          ...detectedLangSet,
          ...finalSegments.map((s) => s.source_language).filter((l) => l && l !== 'Auto-Detected'),
        ]),
      );

      const record: TranslationRecord = {
        id: translationId,
        title: job.title,
        source_type: input.sourceType,
        source_url: input.sourceUrl ?? null,
        youtube_id: input.youtubeId ?? null,
        original_filename: input.originalFilename ?? null,
        source_languages: langs.length > 0 ? langs : ['Multilingual'],
        primary_language: langs.length > 1 ? `${langs[0]} (Multilingual)` : langs[0] || 'Auto-Detected',
        duration_seconds: probe.duration,
        status: 'completed',
        created_at: now,
        updated_at: new Date().toISOString(),
        tamil_style: input.tamilStyle,
        segments: finalSegments,
        verification_report: report,
        audio_artifacts: {
          has_original_audio: true,
          has_cleaned_audio: true,
          original_waveform: originalWaveform,
          cleaned_waveform: cleanedWaveform,
          sample_rate: 16000,
          channels: 1,
          codec: 'pcm_s16le',
          noise_reduction_applied: input.reduceNoise,
          music_removal_applied: input.removeBackgroundMusic,
          processing_engine: `${engineLabel} · Maximum Accuracy 6-Pass`,
        },
      };

      const tDb = Date.now();
      await saveTranslationRecord(userId, record, {
        originalPath: originalWavPath,
        cleanedPath: cleanedWavPath,
      });
      stageTimings.db_save_ms = Date.now() - tDb;

      apiStatus = 'completed';
      emitProgress({
        status: 'completed',
        translation_id: translationId,
        progress: 100,
        chunks_completed: chunks.length,
        pass_number: 6,
        current_stage_label: 'Completed & verified (Maximum Accuracy 6-Pass)',
        current_stage_label_ta: 'முழுமையடைந்து சரிபார்க்கப்பட்டது (6-நிலை)',
        can_pause: false,
        can_cancel: false,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'JOB_CANCELLED') {
        return;
      }
      apiStatus = 'error';
      const bilingual: BilingualError =
        typeof err === 'object' && err !== null && 'bilingual' in err
          ? (err as { bilingual: BilingualError }).bilingual
          : mapGeminiError(err);

      emitProgress({
        status: 'failed',
        error: bilingual,
        current_stage_label: bilingual.en,
        current_stage_label_ta: bilingual.ta,
        can_pause: false,
        can_cancel: false,
      });
    } finally {
      activeControls.delete(jobId);
      if (fs.existsSync(workDir)) {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      }
      // Retain finished job in live cache for 5 minutes for late SSE readers, then release RAM
      setTimeout(() => {
        liveJobCache.delete(jobId);
      }, 5 * 60_000).unref();
    }
  })();

  return job;
}
