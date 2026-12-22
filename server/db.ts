import fs from 'node:fs';
import path from 'node:path';
import { and, count, desc, eq, notInArray } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  audioFiles,
  tamilTranslations,
  transcripts,
  transcriptSegments,
  translationHistory,
  translationJobs,
  users,
  userSettings,
  verificationReports,
  videos,
} from '../src/db/schema.ts';
import type {
  AudioArtifacts,
  BilingualError,
  DashboardStats,
  JobStatus,
  TamilStyle,
  TranscriptSegment,
  TranslationJob,
  TranslationRecord,
  UserSettings,
  VerificationReport,
} from '../src/types.ts';
import { buildVerificationReport } from '../src/utils/transcriptUtils.ts';

export const DEFAULT_SETTINGS: UserSettings = {
  stt_model: 'gemini-3.5-transcribe',
  translation_model: 'gemini-helium',
  default_processing_mode: 'smart',
  tamil_style: 'standard',
  audio_quality: 'balanced',
  theme: 'light',
  ui_language: 'en',
  retention_hours: Number(process.env['MEDIA_RETENTION_HOURS'] || 24),
  chunk_duration_seconds: 60,
  chunk_overlap_seconds: 5,
  enable_indexeddb_cache: true,
  python_worker_url: process.env['PYTHON_WORKER_URL'] || '',
};

function wrapDbError(context: string, error: unknown): never {
  console.error(`Database error (${context}):`, error);
  throw new Error('Database query failed. Please try again later.', { cause: error });
}

function generateDeterministicWaveform(seed: number, length: number, attenuated = false): number[] {
  const out: number[] = [];
  let s = seed;
  for (let i = 0; i < length; i++) {
    s = (s * 1664525 + 1013904223) % 4294967296;
    const raw = (s / 4294967296) * 0.72 + 0.14;
    const envelope = Math.sin((i / length) * Math.PI * 5) * 0.18 + 0.82;
    const speechGate = i % 11 === 0 || i % 17 === 0 ? 0.18 : 1;
    const val = attenuated
      ? Math.max(0.06, raw * envelope * speechGate * 0.85)
      : Math.min(0.98, raw * envelope);
    out.push(Number(val.toFixed(3)));
  }
  return out;
}

function buildStarterSamples(userId: number): TranslationRecord[] {
  const sample1Segments: TranscriptSegment[] = [
    {
      segment_id: 1,
      start_time: 0,
      end_time: 9,
      speaker_id: 'Speaker 1 (Lecturer)',
      source_language: 'English',
      original_text:
        'Today we are going to learn about artificial intelligence and how neural networks process human speech in real time.',
      tamil_text:
        'இன்று நாம் செயற்கை நுண்ணறிவு (Artificial Intelligence) பற்றியும், நரம்பியல் வலைப்பின்னல்கள் (Neural Networks) எவ்வாறு மனிதப் பேச்சை நிகழ்நேரத்தில் செயலாக்குகின்றன என்பதைப் பற்றியும் கற்றுக்கொள்ளப் போகின்றோம்.',
      confidence: 0.96,
      verification_status: 'verified',
    },
    {
      segment_id: 2,
      start_time: 9,
      end_time: 21,
      speaker_id: 'Speaker 1 (Lecturer)',
      source_language: 'English',
      original_text:
        'First, raw audio is sampled at 16,000 Hertz so the acoustic model can isolate vocal formants from background music or street noise.',
      tamil_text:
        'முதலில், மூல ஆடியோ வினாடிக்கு 16,000 ஹெர்ட்ஸ் (16,000 Hz) மாதிரி வீதத்தில் பிரித்தெடுக்கப்படுகிறது; இதன் மூலம் ஒலியியல் மாதிரி (Acoustic Model) பின்னணி இசை அல்லது தெரு இரைச்சலிலிருந்து மனிதக் குரல் அதிர்வெண்களைத் (Vocal Formants) தனிமைப்படுத்த முடியும்.',
      confidence: 0.94,
      verification_status: 'verified',
    },
    {
      segment_id: 3,
      start_time: 21,
      end_time: 33,
      speaker_id: 'Speaker 2 (Student)',
      source_language: 'English',
      original_text:
        'Professor, does background music removal accidentally erase quiet speech when two people talk at the same time?',
      tamil_text:
        'பேராசிரியரே, இரண்டு பேர் ஒரே நேரத்தில் பேசும்போது பின்னணி இசை நீக்கம் (Background Music Removal) மென்மையான பேச்சைத் தவறுதலாக நீக்கிவிடுமா?',
      confidence: 0.91,
      verification_status: 'reprocessed',
      notes: 'Recovered from original audio comparison during Pass 4.',
    },
    {
      segment_id: 4,
      start_time: 33,
      end_time: 46,
      speaker_id: 'Speaker 1 (Lecturer)',
      source_language: 'English',
      original_text:
        'That is a very important question. That is why we always run a dual-pass verification comparing the original audio against the cleaned speech track.',
      tamil_text:
        'அது மிகவும் முக்கியமான கேள்வி. அதனால்தான் மூல ஆடியோவையும் சுத்திகரிக்கப்பட்ட பேச்சுத் தடத்தையும் (Cleaned Speech Track) ஒப்பிடும் இரு-நிலை சரிபார்ப்பை (Dual-Pass Verification) நாம் எப்போதும் இயக்குகின்றோம்.',
      confidence: 0.95,
      verification_status: 'verified',
    },
    {
      segment_id: 5,
      start_time: 46,
      end_time: 54,
      speaker_id: 'Speaker 1 (Lecturer)',
      source_language: 'English',
      original_text:
        'When the signal-to-noise ratio drops below minus 5 decibels, [inaudible overlapping microphone feedback] can obscure consonants.',
      tamil_text:
        'சமிக்ஞை-இரைச்சல் விகிதம் (Signal-to-Noise Ratio) மைனஸ் 5 டெசிபலுக்குக் (-5 dB) கீழ் குறையும்போது, [தெளிவற்ற பேச்சு] (00:00:46 – 00:00:54) மெய்யெழுத்து ஒலிகளை மறைக்கக்கூடும்.',
      confidence: 0.62,
      verification_status: 'unclear_speech',
      notes: 'Marked explicitly as unclear speech without guessing missing words.',
    },
    {
      segment_id: 6,
      start_time: 54,
      end_time: 68,
      speaker_id: 'Speaker 1 (Lecturer)',
      source_language: 'English',
      original_text:
        'For example, in 2026, benchmark datasets showed that overlapping 5-second chunk boundaries prevent dropped words across two-hour university lectures.',
      tamil_text:
        'உதாரணமாக, 2026-ஆம் ஆண்டில் மேற்கொள்ளப்பட்ட தரவுத்தொகுப்புச் சோதனைகள் (Benchmark Datasets), 5-வினாடி மேற்பொருந்தும் பகுதி எல்லைகள் (Overlapping Chunk Boundaries) இரண்டு மணி நேரப் பல்கலைக்கழக விரிவுரைகளில் சொற்கள் விடுபடுவதைத் தடுக்கின்றன என்பதைக் காட்டின.',
      confidence: 0.97,
      verification_status: 'verified',
    },
  ];

  const sample1Report = buildVerificationReport({
    totalAudioDuration: 72,
    processedAudioDuration: 72,
    detectedSpeechDuration: 68,
    segments: sample1Segments,
    duplicateSegmentsRemoved: 1,
    passes: [
      {
        pass_number: 1,
        name: 'Pass 1: Original Audio Analysis',
        status: 'completed',
        summary: 'Generated baseline 6-segment transcript directly from the unmodified source track.',
        findings: ['Detected English technical lecture across 2 speakers'],
      },
      {
        pass_number: 2,
        name: 'Pass 2: Cleaned Speech Analysis',
        status: 'completed',
        summary: 'Re-transcribed after FFmpeg vocal isolation and FFT noise attenuation.',
        findings: ['Improved clarity on Student question at 00:00:21 – 00:00:33'],
      },
      {
        pass_number: 3,
        name: 'Pass 3: Semantic & Timestamp Alignment',
        status: 'completed',
        summary: 'Aligned Pass 1 & Pass 2 timestamps; removed 1 overlapping boundary duplicate.',
        findings: ['Preserved all numbers (16,000 Hz, -5 dB, 2026, 5-second)'],
      },
      {
        pass_number: 4,
        name: 'Pass 4: Low-Confidence Reprocessing',
        status: 'completed',
        summary: 'Reprocessed segment #3; retained explicit unclear tag on segment #5.',
        findings: ['Segment #5 preserved as [தெளிவற்ற பேச்சு] without fabrication'],
      },
      {
        pass_number: 5,
        name: 'Pass 5: Complete Tamil Translation Check',
        status: 'completed',
        summary: 'Verified 1-to-1 mapping across all 6 segments with technical terms in brackets.',
        findings: ['6/6 segments translated', 'Zero summarized sentences'],
      },
      {
        pass_number: 6,
        name: 'Pass 6: Final Coverage & Validation',
        status: 'warning',
        summary: '100% of detected speech duration mapped; 1 unclear segment flagged for review.',
        findings: ['Review segment #5 (00:00:46 – 00:00:54) if source audio clarity permits'],
      },
    ],
  });

  const sample2Segments: TranscriptSegment[] = [
    {
      segment_id: 1,
      start_time: 0,
      end_time: 12,
      speaker_id: 'Speaker 1 (Host)',
      source_language: 'Sinhala',
      original_text: 'අද අපි ශ්‍රී ලංකාවේ නවීන කෘෂිකාර්මික තාක්ෂණය සහ ජල කළමනාකරණය ගැන සාකච්ඡා කරමු.',
      tamil_text:
        'இன்று நாம் இலங்கையின் நவீன விவசாயத் தொழில்நுட்பம் (Modern Agricultural Technology) மற்றும் நீர் முகாமைத்துவம் (Water Management) குறித்து கலந்துரையாடுவோம்.',
      confidence: 0.93,
      verification_status: 'verified',
    },
    {
      segment_id: 2,
      start_time: 12,
      end_time: 26,
      speaker_id: 'Speaker 2 (Agronomist)',
      source_language: 'English',
      original_text:
        'In Jaffna and Anuradhapura, solar-powered drip irrigation systems reduced groundwater consumption by 38 percent during the dry season.',
      tamil_text:
        'யாழ்ப்பாணம் மற்றும் அனுராதபுரத்தில், சூரிய சக்தியில் இயங்கும் சொட்டு நீர்ப்பாசன முறைமைகள் (Solar-Powered Drip Irrigation Systems) வறட்சிக் காலத்தில் நிலத்தடி நீர் பயன்பாட்டை 38 சதவீதத்தால் குறைத்துள்ளன.',
      confidence: 0.96,
      verification_status: 'verified',
    },
    {
      segment_id: 3,
      start_time: 26,
      end_time: 39,
      speaker_id: 'Speaker 2 (Agronomist)',
      source_language: 'Tamil',
      original_text:
        'விவசாயிகள் மண் ஈரப்பதன் உணரிகளைப் பயன்படுத்தி சரியான நேரத்தில் நீர்ப்பாசனம் செய்ய முடிகின்றது.',
      tamil_text:
        'விவசாயிகள் மண் ஈரப்பதன் உணரிகளைப் (Soil Moisture Sensors) பயன்படுத்தி சரியான நேரத்தில் நீர்ப்பாசனம் செய்ய முடிகின்றது.',
      confidence: 0.98,
      verification_status: 'verified',
    },
    {
      segment_id: 4,
      start_time: 39,
      end_time: 52,
      speaker_id: 'Speaker 1 (Host)',
      source_language: 'Sinhala',
      original_text:
        'මෙම ව්‍යාපෘතිය යටතේ ගොවි පවුල් 1,250 කට නොමිලේ පුහුණුව ලබා දී තිබෙනවා.',
      tamil_text:
        'இந்தத் திட்டத்தின் கீழ் 1,250 விவசாயக் குடும்பங்களுக்கு இலவசப் பயிற்சி வழங்கப்பட்டுள்ளது.',
      confidence: 0.94,
      verification_status: 'verified',
    },
  ];

  const sample2Report = buildVerificationReport({
    totalAudioDuration: 55,
    processedAudioDuration: 55,
    detectedSpeechDuration: 52,
    segments: sample2Segments,
    duplicateSegmentsRemoved: 0,
    passes: [
      {
        pass_number: 1,
        name: 'Pass 1: Original Audio Analysis',
        status: 'completed',
        summary: 'Detected multilingual code-switching across Sinhala, English, and Tamil.',
        findings: ['3 spoken languages identified dynamically across 4 segments'],
      },
      {
        pass_number: 2,
        name: 'Pass 2: Cleaned Speech Analysis',
        status: 'completed',
        summary: 'Verified field-interview vocal clarity against outdoor wind reduction pass.',
        findings: ['No quiet speech dropped during filtering'],
      },
      {
        pass_number: 3,
        name: 'Pass 3: Semantic & Timestamp Alignment',
        status: 'completed',
        summary: 'Confirmed chronological alignment and exact preservation of 38% and 1,250 figures.',
        findings: ['Zero missing segments or boundary duplicates'],
      },
      {
        pass_number: 4,
        name: 'Pass 4: Low-Confidence Reprocessing',
        status: 'skipped',
        summary: 'All segments met confidence threshold; no reprocessing required.',
        findings: ['All 4 segments verified cleanly'],
      },
      {
        pass_number: 5,
        name: 'Pass 5: Complete Tamil Translation Check',
        status: 'completed',
        summary: 'Applied Sri Lankan Tamil terminology (நீர் முகாமைத்துவம், ஈரப்பதன்).',
        findings: ['4/4 segments mapped 1-to-1'],
      },
      {
        pass_number: 6,
        name: 'Pass 6: Final Coverage & Validation',
        status: 'completed',
        summary: '100% of detected speech duration covered and validated.',
        findings: ['Ready for TXT, PDF, DOCX, SRT, VTT, and JSON export'],
      },
    ],
  });

  return [
    {
      id: `sample-ai-lecture-u${userId}`,
      title: 'Introduction to Speech AI & Neural Audio Processing (Sample Lecture)',
      source_type: 'subtitle_import',
      source_url: null,
      youtube_id: null,
      original_filename: 'speech_ai_lecture_sample.srt',
      source_languages: ['English'],
      primary_language: 'English',
      duration_seconds: 72,
      status: 'completed',
      created_at: new Date(Date.now() - 1000 * 60 * 95).toISOString(),
      updated_at: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
      tamil_style: 'standard',
      segments: sample1Segments,
      verification_report: sample1Report,
      audio_artifacts: {
        has_original_audio: false,
        has_cleaned_audio: false,
        original_waveform: generateDeterministicWaveform(1042, 72, false),
        cleaned_waveform: generateDeterministicWaveform(1042, 72, true),
        sample_rate: 16000,
        channels: 1,
        codec: 'pcm_s16le',
        noise_reduction_applied: true,
        music_removal_applied: true,
        processing_engine: 'Sample Seed (Upload real audio for FFmpeg vocal playback)',
      },
    },
    {
      id: `sample-multilingual-agri-u${userId}`,
      title: 'Sri Lanka Smart Irrigation & Multilingual Field Report (Sinhala / English / Tamil)',
      source_type: 'subtitle_import',
      source_url: null,
      youtube_id: null,
      original_filename: 'lanka_smart_irrigation_multilingual.vtt',
      source_languages: ['Sinhala', 'English', 'Tamil'],
      primary_language: 'Sinhala (Multilingual)',
      duration_seconds: 55,
      status: 'completed',
      created_at: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
      updated_at: new Date(Date.now() - 1000 * 60 * 34).toISOString(),
      tamil_style: 'sri_lankan',
      segments: sample2Segments,
      verification_report: sample2Report,
      audio_artifacts: {
        has_original_audio: false,
        has_cleaned_audio: false,
        original_waveform: generateDeterministicWaveform(8812, 55, false),
        cleaned_waveform: generateDeterministicWaveform(8812, 55, true),
        sample_rate: 16000,
        channels: 1,
        codec: 'pcm_s16le',
        noise_reduction_applied: true,
        music_removal_applied: false,
        processing_engine: 'Sample Seed (Upload real audio for FFmpeg vocal playback)',
      },
    },
  ];
}

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string,
): Promise<typeof users.$inferSelect> {
  try {
    const safeName = (displayName || email.split('@')[0] || 'Workspace User').trim();
    const [user] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: safeName,
        preferredLanguage: 'en',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: safeName,
        },
      })
      .returning();

    const now = new Date().toISOString();
    await db
      .insert(userSettings)
      .values({
        userId: user.id,
        settingsJson: JSON.stringify(DEFAULT_SETTINGS),
        updatedAt: now,
      })
      .onConflictDoNothing({ target: userSettings.userId });

    const [vidCount] = await db
      .select({ cnt: count() })
      .from(videos)
      .where(eq(videos.userId, user.id));

    if ((vidCount?.cnt ?? 0) === 0) {
      for (const sample of buildStarterSamples(user.id)) {
        await saveTranslationRecord(user.id, sample);
      }
    }

    return user;
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export async function saveTranslationRecord(
  userId: number,
  record: TranslationRecord,
  filePaths?: { originalPath?: string | null; cleanedPath?: string | null },
): Promise<void> {
  const now = record.updated_at || new Date().toISOString();
  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(videos)
        .values({
          id: record.id,
          userId,
          title: record.title,
          sourceType: record.source_type,
          sourceUrl: record.source_url,
          youtubeId: record.youtube_id,
          originalFilename: record.original_filename,
          durationSeconds: record.duration_seconds,
          primaryLanguage: record.primary_language,
          sourceLanguagesJson: JSON.stringify(record.source_languages),
          tamilStyle: record.tamil_style,
          status: record.status,
          createdAt: record.created_at,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: videos.id,
          set: {
            title: record.title,
            sourceType: record.source_type,
            sourceUrl: record.source_url,
            youtubeId: record.youtube_id,
            originalFilename: record.original_filename,
            durationSeconds: record.duration_seconds,
            primaryLanguage: record.primary_language,
            sourceLanguagesJson: JSON.stringify(record.source_languages),
            tamilStyle: record.tamil_style,
            status: record.status,
            updatedAt: now,
          },
        });

      const [existingAudio] = await tx
        .select({
          originalPath: audioFiles.originalPath,
          cleanedPath: audioFiles.cleanedPath,
        })
        .from(audioFiles)
        .where(eq(audioFiles.videoId, record.id))
        .limit(1);

      const origPath =
        filePaths?.originalPath !== undefined
          ? filePaths.originalPath
          : (existingAudio?.originalPath ?? null);
      const cleanPath =
        filePaths?.cleanedPath !== undefined
          ? filePaths.cleanedPath
          : (existingAudio?.cleanedPath ?? null);

      await tx.delete(audioFiles).where(eq(audioFiles.videoId, record.id));
      await tx.insert(audioFiles).values({
        id: `audio-${record.id}`,
        videoId: record.id,
        originalPath: origPath,
        cleanedPath: cleanPath,
        sampleRate: record.audio_artifacts.sample_rate ?? null,
        channels: record.audio_artifacts.channels ?? null,
        codec: record.audio_artifacts.codec ?? null,
        noiseReductionApplied: record.audio_artifacts.noise_reduction_applied,
        musicRemovalApplied: record.audio_artifacts.music_removal_applied,
        processingEngine: record.audio_artifacts.processing_engine,
        originalWaveformJson: JSON.stringify(record.audio_artifacts.original_waveform),
        cleanedWaveformJson: JSON.stringify(record.audio_artifacts.cleaned_waveform),
        createdAt: now,
      });

      await tx.delete(transcripts).where(eq(transcripts.videoId, record.id));
      await tx.insert(transcripts).values({
        id: `tr-${record.id}`,
        videoId: record.id,
        passType: 'merged',
        detectedLanguagesJson: JSON.stringify(record.source_languages),
        rawText: record.segments.map((s) => s.original_text).join('\n'),
        createdAt: now,
      });

      await tx.delete(transcriptSegments).where(eq(transcriptSegments.videoId, record.id));
      await tx.delete(tamilTranslations).where(eq(tamilTranslations.videoId, record.id));

      if (record.segments.length > 0) {
        await tx.insert(transcriptSegments).values(
          record.segments.map((seg) => ({
            id: `${record.id}-seg-${seg.segment_id}`,
            videoId: record.id,
            segmentId: seg.segment_id,
            startTime: seg.start_time,
            endTime: seg.end_time,
            speakerId: seg.speaker_id,
            sourceLanguage: seg.source_language,
            originalText: seg.original_text,
            confidence: seg.confidence,
            verificationStatus: seg.verification_status,
            notes: seg.notes ?? null,
          })),
        );

        await tx.insert(tamilTranslations).values(
          record.segments.map((seg) => ({
            id: `${record.id}-ta-${seg.segment_id}`,
            videoId: record.id,
            segmentId: seg.segment_id,
            tamilText: seg.tamil_text,
            tamilStyle: record.tamil_style,
            editedByUser: false,
            updatedAt: now,
          })),
        );
      }

      const rep = record.verification_report;
      await tx
        .insert(verificationReports)
        .values({
          id: `ver-${record.id}`,
          videoId: record.id,
          totalAudioDuration: rep.total_audio_duration,
          processedAudioDuration: rep.processed_audio_duration,
          detectedSpeechDuration: rep.detected_speech_duration,
          totalSegments: rep.total_segments,
          translatedSegmentCount: rep.translated_segment_count,
          untranslatedSegmentCount: rep.untranslated_segment_count,
          unclearSpeechSegments: rep.unclear_speech_segments,
          reprocessedSegments: rep.reprocessed_segments,
          duplicateSegmentsRemoved: rep.duplicate_segments_removed,
          speechCoveragePercentage: rep.speech_coverage_percentage,
          verificationStatus: rep.verification_status,
          accuracyDisclaimer: rep.accuracy_disclaimer,
          passesJson: JSON.stringify(rep.passes),
          createdAt: now,
        })
        .onConflictDoUpdate({
          target: verificationReports.videoId,
          set: {
            totalAudioDuration: rep.total_audio_duration,
            processedAudioDuration: rep.processed_audio_duration,
            detectedSpeechDuration: rep.detected_speech_duration,
            totalSegments: rep.total_segments,
            translatedSegmentCount: rep.translated_segment_count,
            untranslatedSegmentCount: rep.untranslated_segment_count,
            unclearSpeechSegments: rep.unclear_speech_segments,
            reprocessedSegments: rep.reprocessed_segments,
            duplicateSegmentsRemoved: rep.duplicate_segments_removed,
            speechCoveragePercentage: rep.speech_coverage_percentage,
            verificationStatus: rep.verification_status,
            accuracyDisclaimer: rep.accuracy_disclaimer,
            passesJson: JSON.stringify(rep.passes),
            createdAt: now,
          },
        });

      await tx
        .insert(translationHistory)
        .values({
          id: `hist-${record.id}`,
          videoId: record.id,
          userId,
          pinned: false,
          lastOpenedAt: now,
        })
        .onConflictDoUpdate({
          target: translationHistory.videoId,
          set: { lastOpenedAt: now },
        });
    });
  } catch (error) {
    wrapDbError('saveTranslationRecord', error);
  }
}

export async function getTranslationRecord(
  userId: number,
  id: string,
): Promise<TranslationRecord | null> {
  try {
    const [video] = await db
      .select()
      .from(videos)
      .where(and(eq(videos.id, id), eq(videos.userId, userId)))
      .limit(1);
    if (!video) return null;

    const [segRows, taRows, audioRows, verRows] = await Promise.all([
      db
        .select()
        .from(transcriptSegments)
        .where(eq(transcriptSegments.videoId, id))
        .orderBy(transcriptSegments.segmentId),
      db.select().from(tamilTranslations).where(eq(tamilTranslations.videoId, id)),
      db.select().from(audioFiles).where(eq(audioFiles.videoId, id)).limit(1),
      db.select().from(verificationReports).where(eq(verificationReports.videoId, id)).limit(1),
    ]);

    const tamilBySeg = new Map(taRows.map((t) => [t.segmentId, t.tamilText]));
    const segments: TranscriptSegment[] = segRows.map((row) => ({
      segment_id: row.segmentId,
      start_time: row.startTime,
      end_time: row.endTime,
      speaker_id: row.speakerId,
      source_language: row.sourceLanguage,
      original_text: row.originalText,
      tamil_text: tamilBySeg.get(row.segmentId) ?? '',
      confidence: row.confidence === null || row.confidence === undefined ? null : row.confidence,
      verification_status: row.verificationStatus as TranscriptSegment['verification_status'],
      notes: row.notes ?? undefined,
    }));

    const audioRow = audioRows[0];
    const originalPath = audioRow?.originalPath ?? null;
    const cleanedPath = audioRow?.cleanedPath ?? null;

    const audio_artifacts: AudioArtifacts = {
      has_original_audio: Boolean(originalPath && fs.existsSync(originalPath)),
      has_cleaned_audio: Boolean(cleanedPath && fs.existsSync(cleanedPath)),
      original_waveform: audioRow ? JSON.parse(audioRow.originalWaveformJson || '[]') : [],
      cleaned_waveform: audioRow ? JSON.parse(audioRow.cleanedWaveformJson || '[]') : [],
      sample_rate: audioRow?.sampleRate ?? undefined,
      channels: audioRow?.channels ?? undefined,
      codec: audioRow?.codec ?? undefined,
      noise_reduction_applied: Boolean(audioRow?.noiseReductionApplied),
      music_removal_applied: Boolean(audioRow?.musicRemovalApplied),
      processing_engine: audioRow?.processingEngine || 'FFmpeg DSP',
    };

    const verRow = verRows[0];
    const verification_report: VerificationReport = verRow
      ? {
          total_audio_duration: verRow.totalAudioDuration,
          processed_audio_duration: verRow.processedAudioDuration,
          detected_speech_duration: verRow.detectedSpeechDuration,
          total_segments: verRow.totalSegments,
          translated_segment_count: verRow.translatedSegmentCount,
          untranslated_segment_count: verRow.untranslatedSegmentCount,
          unclear_speech_segments: verRow.unclearSpeechSegments,
          reprocessed_segments: verRow.reprocessedSegments,
          duplicate_segments_removed: verRow.duplicateSegmentsRemoved,
          speech_coverage_percentage: verRow.speechCoveragePercentage,
          verification_status: verRow.verificationStatus as VerificationReport['verification_status'],
          accuracy_disclaimer: verRow.accuracyDisclaimer,
          passes: JSON.parse(verRow.passesJson || '[]'),
        }
      : buildVerificationReport({
          totalAudioDuration: video.durationSeconds,
          processedAudioDuration: video.durationSeconds,
          detectedSpeechDuration: video.durationSeconds,
          segments,
          duplicateSegmentsRemoved: 0,
          passes: [],
        });

    return {
      id: video.id,
      title: video.title,
      source_type: video.sourceType as TranslationRecord['source_type'],
      source_url: video.sourceUrl ?? null,
      youtube_id: video.youtubeId ?? null,
      original_filename: video.originalFilename ?? null,
      source_languages: JSON.parse(video.sourceLanguagesJson || '[]'),
      primary_language: video.primaryLanguage,
      duration_seconds: video.durationSeconds,
      status: video.status as JobStatus,
      created_at: video.createdAt,
      updated_at: video.updatedAt,
      tamil_style: video.tamilStyle as TamilStyle,
      segments,
      verification_report,
      audio_artifacts,
    };
  } catch (error) {
    wrapDbError('getTranslationRecord', error);
  }
}

export async function getAudioFilePath(
  userId: number,
  videoId: string,
  variant: 'original' | 'cleaned',
): Promise<string | null> {
  try {
    const [row] = await db
      .select({
        originalPath: audioFiles.originalPath,
        cleanedPath: audioFiles.cleanedPath,
      })
      .from(audioFiles)
      .innerJoin(videos, eq(audioFiles.videoId, videos.id))
      .where(and(eq(audioFiles.videoId, videoId), eq(videos.userId, userId)))
      .limit(1);
    if (!row) return null;
    return variant === 'cleaned' ? row.cleanedPath : row.originalPath;
  } catch (error) {
    wrapDbError('getAudioFilePath', error);
  }
}

export async function listTranslationHistory(userId: number) {
  try {
    const rows = await db
      .select({
        id: videos.id,
        title: videos.title,
        sourceType: videos.sourceType,
        primaryLanguage: videos.primaryLanguage,
        sourceLanguagesJson: videos.sourceLanguagesJson,
        durationSeconds: videos.durationSeconds,
        status: videos.status,
        createdAt: videos.createdAt,
        updatedAt: videos.updatedAt,
        tamilStyle: videos.tamilStyle,
        speechCoveragePercentage: verificationReports.speechCoveragePercentage,
        translatedSegmentCount: verificationReports.translatedSegmentCount,
        totalSegments: verificationReports.totalSegments,
        unclearSpeechSegments: verificationReports.unclearSpeechSegments,
        verificationStatus: verificationReports.verificationStatus,
      })
      .from(videos)
      .leftJoin(verificationReports, eq(verificationReports.videoId, videos.id))
      .where(eq(videos.userId, userId))
      .orderBy(desc(videos.createdAt));

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      source_type: row.sourceType as TranslationRecord['source_type'],
      primary_language: row.primaryLanguage,
      source_languages: JSON.parse(row.sourceLanguagesJson || '[]') as string[],
      duration_seconds: row.durationSeconds,
      status: row.status as JobStatus,
      created_at: row.createdAt,
      updated_at: row.updatedAt,
      tamil_style: row.tamilStyle as TamilStyle,
      speech_coverage_percentage: row.speechCoveragePercentage ?? 0,
      translated_segment_count: row.translatedSegmentCount ?? 0,
      total_segments: row.totalSegments ?? 0,
      unclear_speech_segments: row.unclearSpeechSegments ?? 0,
      verification_status: row.verificationStatus ?? 'verified',
    }));
  } catch (error) {
    wrapDbError('listTranslationHistory', error);
  }
}

export async function updateTranslationTitle(
  userId: number,
  id: string,
  title: string,
): Promise<boolean> {
  try {
    const now = new Date().toISOString();
    const updated = await db
      .update(videos)
      .set({ title: title.trim(), updatedAt: now })
      .where(and(eq(videos.id, id), eq(videos.userId, userId)))
      .returning({ id: videos.id });
    return updated.length > 0;
  } catch (error) {
    wrapDbError('updateTranslationTitle', error);
  }
}

export async function updateSegmentTamilText(
  userId: number,
  videoId: string,
  segmentId: number,
  tamilText: string,
): Promise<boolean> {
  try {
    const [owned] = await db
      .select({ id: videos.id })
      .from(videos)
      .where(and(eq(videos.id, videoId), eq(videos.userId, userId)))
      .limit(1);
    if (!owned) return false;

    const now = new Date().toISOString();
    const updated = await db
      .update(tamilTranslations)
      .set({ tamilText, editedByUser: true, updatedAt: now })
      .where(and(eq(tamilTranslations.videoId, videoId), eq(tamilTranslations.segmentId, segmentId)))
      .returning({ id: tamilTranslations.id });

    if (updated.length > 0) {
      const record = await getTranslationRecord(userId, videoId);
      if (record) {
        const updatedReport = buildVerificationReport({
          totalAudioDuration: record.verification_report.total_audio_duration,
          processedAudioDuration: record.verification_report.processed_audio_duration,
          detectedSpeechDuration: record.verification_report.detected_speech_duration,
          segments: record.segments,
          duplicateSegmentsRemoved: record.verification_report.duplicate_segments_removed,
          passes: record.verification_report.passes,
        });
        await db
          .update(verificationReports)
          .set({
            translatedSegmentCount: updatedReport.translated_segment_count,
            untranslatedSegmentCount: updatedReport.untranslated_segment_count,
            unclearSpeechSegments: updatedReport.unclear_speech_segments,
            speechCoveragePercentage: updatedReport.speech_coverage_percentage,
            verificationStatus: updatedReport.verification_status,
          })
          .where(eq(verificationReports.videoId, videoId));
        await db.update(videos).set({ updatedAt: now }).where(eq(videos.id, videoId));
      }
      return true;
    }
    return false;
  } catch (error) {
    wrapDbError('updateSegmentTamilText', error);
  }
}

export async function updateSegmentFull(
  userId: number,
  videoId: string,
  segmentId: number,
  patch: {
    original_text?: string;
    tamil_text: string;
    source_language?: string;
    verification_status: TranscriptSegment['verification_status'];
    notes?: string;
  },
): Promise<boolean> {
  try {
    const [owned] = await db
      .select({ id: videos.id })
      .from(videos)
      .where(and(eq(videos.id, videoId), eq(videos.userId, userId)))
      .limit(1);
    if (!owned) return false;

    const now = new Date().toISOString();
    const segUpdate: Partial<typeof transcriptSegments.$inferInsert> = {
      verificationStatus: patch.verification_status,
      notes: patch.notes ?? null,
    };
    if (patch.original_text !== undefined) {
      segUpdate.originalText = patch.original_text;
    }
    if (patch.source_language !== undefined) {
      segUpdate.sourceLanguage = patch.source_language;
    }

    const res1 = await db
      .update(transcriptSegments)
      .set(segUpdate)
      .where(
        and(eq(transcriptSegments.videoId, videoId), eq(transcriptSegments.segmentId, segmentId)),
      )
      .returning({ id: transcriptSegments.id });

    const res2 = await db
      .update(tamilTranslations)
      .set({ tamilText: patch.tamil_text, updatedAt: now })
      .where(and(eq(tamilTranslations.videoId, videoId), eq(tamilTranslations.segmentId, segmentId)))
      .returning({ id: tamilTranslations.id });

    if (res1.length > 0 || res2.length > 0) {
      const record = await getTranslationRecord(userId, videoId);
      if (record) {
        const updatedReport = buildVerificationReport({
          totalAudioDuration: record.verification_report.total_audio_duration,
          processedAudioDuration: record.verification_report.processed_audio_duration,
          detectedSpeechDuration: record.verification_report.detected_speech_duration,
          segments: record.segments,
          duplicateSegmentsRemoved: record.verification_report.duplicate_segments_removed,
          passes: record.verification_report.passes,
        });
        await db
          .update(verificationReports)
          .set({
            translatedSegmentCount: updatedReport.translated_segment_count,
            untranslatedSegmentCount: updatedReport.untranslated_segment_count,
            unclearSpeechSegments: updatedReport.unclear_speech_segments,
            reprocessedSegments: updatedReport.reprocessed_segments,
            speechCoveragePercentage: updatedReport.speech_coverage_percentage,
            verificationStatus: updatedReport.verification_status,
          })
          .where(eq(verificationReports.videoId, videoId));
        await db.update(videos).set({ updatedAt: now }).where(eq(videos.id, videoId));
      }
      return true;
    }
    return false;
  } catch (error) {
    wrapDbError('updateSegmentFull', error);
  }
}

export async function deleteTranslationRecord(userId: number, id: string): Promise<boolean> {
  try {
    const [audioRow] = await db
      .select({
        originalPath: audioFiles.originalPath,
        cleanedPath: audioFiles.cleanedPath,
      })
      .from(audioFiles)
      .innerJoin(videos, eq(audioFiles.videoId, videos.id))
      .where(and(eq(audioFiles.videoId, id), eq(videos.userId, userId)))
      .limit(1);

    const deleted = await db
      .delete(videos)
      .where(and(eq(videos.id, id), eq(videos.userId, userId)))
      .returning({ id: videos.id });

    if (deleted.length > 0) {
      for (const p of [audioRow?.originalPath, audioRow?.cleanedPath]) {
        if (p && fs.existsSync(p)) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore cleanup race
          }
        }
      }
      return true;
    }
    return false;
  } catch (error) {
    wrapDbError('deleteTranslationRecord', error);
  }
}

export async function upsertJob(
  userId: number,
  job: TranslationJob,
  checkpoint?: unknown,
): Promise<void> {
  try {
    await db
      .insert(translationJobs)
      .values({
        jobId: job.job_id,
        userId,
        videoId: job.translation_id,
        title: job.title,
        sourceType: job.source_type,
        status: job.status,
        progress: job.progress,
        currentStageLabel: job.current_stage_label,
        currentStageLabelTa: job.current_stage_label_ta,
        chunksTotal: job.chunks_total,
        chunksCompleted: job.chunks_completed,
        passNumber: job.pass_number,
        checkpointJson: checkpoint ? JSON.stringify(checkpoint) : null,
        errorJson: job.error ? JSON.stringify(job.error) : null,
        createdAt: job.created_at,
        updatedAt: job.updated_at,
      })
      .onConflictDoUpdate({
        target: translationJobs.jobId,
        set: {
          videoId: job.translation_id,
          status: job.status,
          progress: job.progress,
          currentStageLabel: job.current_stage_label,
          currentStageLabelTa: job.current_stage_label_ta,
          chunksTotal: job.chunks_total,
          chunksCompleted: job.chunks_completed,
          passNumber: job.pass_number,
          checkpointJson: checkpoint ? JSON.stringify(checkpoint) : null,
          errorJson: job.error ? JSON.stringify(job.error) : null,
          updatedAt: job.updated_at,
        },
      });
  } catch (error) {
    wrapDbError('upsertJob', error);
  }
}

function mapJobRow(row: typeof translationJobs.$inferSelect): TranslationJob {
  const status = row.status as JobStatus;
  const terminal = status === 'completed' || status === 'cancelled' || status === 'failed';
  return {
    job_id: row.jobId,
    translation_id: row.videoId ?? null,
    title: row.title,
    source_type: row.sourceType as TranslationRecord['source_type'],
    status,
    progress: row.progress,
    current_stage_label: row.currentStageLabel,
    current_stage_label_ta: row.currentStageLabelTa,
    chunks_total: row.chunksTotal,
    chunks_completed: row.chunksCompleted,
    pass_number: row.passNumber,
    error: row.errorJson ? (JSON.parse(row.errorJson) as BilingualError) : null,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    can_pause: !terminal && status !== 'paused',
    can_cancel: !terminal,
  };
}

export async function getJob(userId: number, jobId: string): Promise<TranslationJob | null> {
  try {
    const [row] = await db
      .select()
      .from(translationJobs)
      .where(and(eq(translationJobs.jobId, jobId), eq(translationJobs.userId, userId)))
      .limit(1);
    return row ? mapJobRow(row) : null;
  } catch (error) {
    wrapDbError('getJob', error);
  }
}

export async function listActiveJobs(userId: number): Promise<TranslationJob[]> {
  try {
    const rows = await db
      .select()
      .from(translationJobs)
      .where(
        and(
          eq(translationJobs.userId, userId),
          notInArray(translationJobs.status, ['completed', 'cancelled', 'failed']),
        ),
      )
      .orderBy(desc(translationJobs.updatedAt))
      .limit(10);
    return rows.map(mapJobRow);
  } catch (error) {
    wrapDbError('listActiveJobs', error);
  }
}

export async function getUserSettings(userId: number): Promise<UserSettings> {
  try {
    const [row] = await db
      .select({ settingsJson: userSettings.settingsJson })
      .from(userSettings)
      .where(eq(userSettings.userId, userId))
      .limit(1);
    if (!row) return { ...DEFAULT_SETTINGS };
    try {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(row.settingsJson) as Partial<UserSettings>) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  } catch (error) {
    wrapDbError('getUserSettings', error);
  }
}

export async function saveUserSettings(
  userId: number,
  partial: Partial<UserSettings>,
): Promise<UserSettings> {
  try {
    const current = await getUserSettings(userId);
    const merged: UserSettings = { ...current, ...partial };
    const now = new Date().toISOString();
    await db
      .insert(userSettings)
      .values({
        userId,
        settingsJson: JSON.stringify(merged),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: userSettings.userId,
        set: {
          settingsJson: JSON.stringify(merged),
          updatedAt: now,
        },
      });
    return merged;
  } catch (error) {
    wrapDbError('saveUserSettings', error);
  }
}

export async function getDashboardStats(userId: number): Promise<DashboardStats> {
  const [history, activeJobs] = await Promise.all([
    listTranslationHistory(userId),
    listActiveJobs(userId),
  ]);
  const totalDuration = history.reduce((acc, item) => acc + item.duration_seconds, 0);
  const totalSegments = history.reduce((acc, item) => acc + item.total_segments, 0);
  const avgCoverage =
    history.length > 0
      ? Number(
          (
            history.reduce((acc, item) => acc + item.speech_coverage_percentage, 0) / history.length
          ).toFixed(1),
        )
      : 0;

  const langSet = new Set<string>();
  for (const item of history) {
    for (const lang of item.source_languages) {
      langSet.add(lang);
    }
  }

  return {
    total_videos: history.length,
    total_duration_seconds: Number(totalDuration.toFixed(1)),
    total_segments: totalSegments,
    average_speech_coverage: avgCoverage,
    active_jobs_count: activeJobs.length,
    languages_detected: Array.from(langSet),
    recent_translations: history.slice(0, 6).map((item) => ({
      id: item.id,
      title: item.title,
      source_type: item.source_type,
      primary_language: item.primary_language,
      duration_seconds: item.duration_seconds,
      status: item.status,
      created_at: item.created_at,
      speech_coverage_percentage: item.speech_coverage_percentage,
      translated_segment_count: item.translated_segment_count,
      total_segments: item.total_segments,
    })),
    active_jobs: activeJobs,
  };
}

/**
 * Deletes expired temporary uploaded audio files based on retention hours.
 */
export function cleanupExpiredMediaFiles(uploadDir: string): number {
  const retentionHours = Number(process.env['MEDIA_RETENTION_HOURS'] || DEFAULT_SETTINGS.retention_hours);
  const maxAgeMs = Math.max(1, retentionHours) * 3600 * 1000;
  const now = Date.now();
  let deleted = 0;

  if (!fs.existsSync(uploadDir)) return 0;
  for (const entry of fs.readdirSync(uploadDir)) {
    const full = path.join(uploadDir, entry);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile() && now - stat.mtimeMs > maxAgeMs) {
        fs.unlinkSync(full);
        deleted++;
      }
    } catch {
      // ignore
    }
  }
  return deleted;
}
