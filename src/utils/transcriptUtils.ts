import type { TranscriptSegment, VerificationPassDetail, VerificationReport } from '../types';

export interface YouTubeValidationResult {
  valid: boolean;
  videoId: string | null;
  canonicalUrl: string | null;
  embedUrl: string | null;
  reason?: string;
}

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Strictly validates a YouTube URL against an allowlist of official YouTube hosts
 * and extracts the 11-character video ID. Rejects non-HTTP(S) schemes and non-YouTube hosts.
 */
export function validateYouTubeUrl(rawUrl: string): YouTubeValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      valid: false,
      videoId: null,
      canonicalUrl: null,
      embedUrl: null,
      reason: 'Empty URL',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      videoId: null,
      canonicalUrl: null,
      embedUrl: null,
      reason: 'Malformed URL format',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      valid: false,
      videoId: null,
      canonicalUrl: null,
      embedUrl: null,
      reason: 'Only HTTP(S) protocols are supported',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return {
      valid: false,
      videoId: null,
      canonicalUrl: null,
      embedUrl: null,
      reason: 'Host is not an official YouTube domain',
    };
  }

  let videoId: string | null = null;
  if (host === 'youtu.be') {
    videoId = parsed.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (parsed.pathname === '/watch') {
    videoId = parsed.searchParams.get('v');
  } else if (
    parsed.pathname.startsWith('/embed/') ||
    parsed.pathname.startsWith('/shorts/') ||
    parsed.pathname.startsWith('/live/')
  ) {
    videoId = parsed.pathname.split('/').filter(Boolean)[1] ?? null;
  }

  if (!videoId || !YOUTUBE_ID_REGEX.test(videoId)) {
    return {
      valid: false,
      videoId: null,
      canonicalUrl: null,
      embedUrl: null,
      reason: 'Could not find a valid 11-character YouTube video ID',
    };
  }

  return {
    valid: true,
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?enablejsapi=1&rel=0`,
  };
}

/**
 * Formats seconds as HH:MM:SS (always padded for tabular alignment).
 */
export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Formats seconds as SRT (HH:MM:SS,mmm) or VTT (HH:MM:SS.mmm).
 */
export function formatSubtitleTimestamp(seconds: number, format: 'srt' | 'vtt'): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const sep = format === 'srt' ? ',' : '.';
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
}

/**
 * Formats a human-readable duration such as "14m 32s" or "1h 08m".
 */
export function formatDurationReadable(seconds: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

/**
 * Parses a timestamp token like "00:01:23,450", "00:01:23.450", or "01:23.450" into seconds.
 */
export function parseSubtitleTimestamp(token: string): number | null {
  const cleaned = token.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (nums.length === 3) {
    return nums[0] * 3600 + nums[1] * 60 + nums[2];
  }
  return nums[0] * 60 + nums[1];
}

export interface ParsedSubtitleCue {
  start_time: number;
  end_time: number;
  text: string;
  speaker_id: string;
}

/**
 * Parses SRT or WebVTT subtitle content into structured cues.
 */
export function parseSubtitles(rawContent: string): ParsedSubtitleCue[] {
  const normalized = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/^\uFEFF/, '');
  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedSubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    // Skip WEBVTT header / NOTE / STYLE blocks
    if (
      lines[0].startsWith('WEBVTT') ||
      lines[0].startsWith('NOTE') ||
      lines[0].startsWith('STYLE')
    ) {
      continue;
    }

    const timingIdx = lines.findIndex((line) => line.includes('-->'));
    if (timingIdx === -1) continue;

    const timingLine = lines[timingIdx];
    const [startRaw, endRest] = timingLine.split('-->');
    if (!startRaw || !endRest) continue;

    const endRaw = endRest.trim().split(/\s+/)[0];
    const startSec = parseSubtitleTimestamp(startRaw);
    const endSec = parseSubtitleTimestamp(endRaw);
    if (startSec === null || endSec === null) continue;

    let text = lines
      .slice(timingIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) continue;

    let speaker = 'Speaker 1';
    const speakerMatch = text.match(/^([A-Za-z0-9 _.-]{2,28}):\s+(.+)$/);
    if (speakerMatch) {
      speaker = speakerMatch[1].trim();
      text = speakerMatch[2].trim();
    }

    cues.push({
      start_time: Number(startSec.toFixed(2)),
      end_time: Number(Math.max(endSec, startSec + 0.5).toFixed(2)),
      text,
      speaker_id: speaker,
    });
  }

  return cues;
}

function normalizeForOverlapCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set(normalizeForOverlapCompare(a).split(' ').filter(Boolean));
  const tokensB = new Set(normalizeForOverlapCompare(b).split(' ').filter(Boolean));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Removes duplicate transcript segments introduced ONLY at overlapping chunk boundaries
 * while preserving genuine spoken repetitions that occur at distinct timestamps.
 */
export function deduplicateOverlappingSegments(
  segments: TranscriptSegment[],
  overlapWindowSeconds = 6,
): { segments: TranscriptSegment[]; removedCount: number } {
  if (segments.length <= 1) {
    return { segments: segments.map((s, idx) => ({ ...s, segment_id: idx + 1 })), removedCount: 0 };
  }

  const sorted = [...segments].sort((a, b) => a.start_time - b.start_time || a.end_time - b.end_time);
  const kept: TranscriptSegment[] = [];
  let removedCount = 0;

  for (const current of sorted) {
    const prev = kept[kept.length - 1];
    if (!prev) {
      kept.push({ ...current });
      continue;
    }

    // Genuine spoken repetition occurs AFTER the previous utterance ends cleanly.
    // Chunk-boundary duplicates overlap in time (or start within the overlap boundary).
    const timeOverlap =
      current.start_time < prev.end_time + 0.75 &&
      Math.abs(current.start_time - prev.start_time) <= overlapWindowSeconds;

    if (timeOverlap) {
      const similarity = tokenJaccardSimilarity(prev.original_text, current.original_text);
      if (similarity >= 0.78) {
        // Keep the longer / higher-confidence version
        const currentScore = (current.confidence ?? 0.5) + current.original_text.length * 0.001;
        const prevScore = (prev.confidence ?? 0.5) + prev.original_text.length * 0.001;
        if (currentScore > prevScore) {
          kept[kept.length - 1] = {
            ...current,
            start_time: Math.min(prev.start_time, current.start_time),
            end_time: Math.max(prev.end_time, current.end_time),
          };
        }
        removedCount++;
        continue;
      }
    }

    kept.push({ ...current });
  }

  return {
    segments: kept.map((seg, idx) => ({ ...seg, segment_id: idx + 1 })),
    removedCount,
  };
}

/**
 * Computes transparent, honest verification metrics from actual durations & segment coverage.
 * Never fabricates accuracy percentages or claims 100% accuracy.
 */
export function buildVerificationReport(params: {
  totalAudioDuration: number;
  processedAudioDuration: number;
  detectedSpeechDuration: number;
  segments: TranscriptSegment[];
  duplicateSegmentsRemoved: number;
  passes: VerificationPassDetail[];
}): VerificationReport {
  const totalDuration = Math.max(0, Number(params.totalAudioDuration.toFixed(2)));
  const processedDuration = Math.min(
    totalDuration || params.processedAudioDuration,
    Math.max(0, Number(params.processedAudioDuration.toFixed(2))),
  );

  let coveredSpeechSeconds = 0;
  let translatedCount = 0;
  let untranslatedCount = 0;
  let unclearCount = 0;
  let reprocessedCount = 0;

  for (const seg of params.segments) {
    const segDur = Math.max(0, seg.end_time - seg.start_time);
    coveredSpeechSeconds += segDur;

    const hasTamil = seg.tamil_text.trim().length > 0;
    const isUnclear =
      seg.verification_status === 'unclear_speech' ||
      seg.tamil_text.includes('[தெளிவற்ற பேச்சு]');

    if (isUnclear) {
      unclearCount++;
    }
    if (seg.verification_status === 'reprocessed') {
      reprocessedCount++;
    }
    if (hasTamil && seg.verification_status !== 'untranslated') {
      translatedCount++;
    } else {
      untranslatedCount++;
    }
  }

  const detectedSpeech =
    params.detectedSpeechDuration > 0
      ? Number(params.detectedSpeechDuration.toFixed(2))
      : Number(Math.min(totalDuration || coveredSpeechSeconds, coveredSpeechSeconds).toFixed(2));

  const coverageRatio =
    detectedSpeech > 0
      ? Math.min(100, Number(((coveredSpeechSeconds / detectedSpeech) * 100).toFixed(1)))
      : params.segments.length > 0
        ? 100
        : 0;

  let verificationStatus: VerificationReport['verification_status'] = 'verified';
  if (untranslatedCount > 0 || coverageRatio < 80) {
    verificationStatus = 'partial';
  } else if (unclearCount > 0) {
    verificationStatus = 'needs_review';
  }

  return {
    total_audio_duration: totalDuration,
    processed_audio_duration: processedDuration,
    detected_speech_duration: detectedSpeech,
    total_segments: params.segments.length,
    translated_segment_count: translatedCount,
    untranslated_segment_count: untranslatedCount,
    unclear_speech_segments: unclearCount,
    reprocessed_segments: reprocessedCount,
    duplicate_segments_removed: params.duplicateSegmentsRemoved,
    speech_coverage_percentage: coverageRatio,
    verification_status: verificationStatus,
    accuracy_disclaimer:
      'Speech coverage measures how much detected speech duration is aligned with translated segments. It is not a human-audited accuracy score; review highlighted segments marked [தெளிவற்ற பேச்சு] or low confidence.',
    passes: params.passes,
  };
}

/**
 * Generates plain text, SRT, or WebVTT export strings cleanly preserving Tamil Unicode.
 */
export function formatTranscriptExport(
  segments: TranscriptSegment[],
  format: 'txt' | 'srt' | 'vtt',
  mode: 'tamil' | 'original' | 'bilingual',
  title?: string,
): string {
  if (format === 'txt') {
    const header = title ? `${title}\n${'='.repeat(Math.min(60, title.length))}\n\n` : '';
    const body = segments
      .map((seg) => {
        const range = `[${formatTimestamp(seg.start_time)} – ${formatTimestamp(seg.end_time)}] (${seg.speaker_id})`;
        if (mode === 'tamil') {
          return `${range}\n${seg.tamil_text}`;
        }
        if (mode === 'original') {
          return `${range}\n${seg.original_text}`;
        }
        return `${range}\nOriginal (${seg.source_language}): ${seg.original_text}\nTamil: ${seg.tamil_text}`;
      })
      .join('\n\n');
    return `${header}${body}\n`;
  }

  const lines: string[] = [];
  if (format === 'vtt') {
    lines.push('WEBVTT\n');
  }

  segments.forEach((seg, index) => {
    const start = formatSubtitleTimestamp(seg.start_time, format);
    const end = formatSubtitleTimestamp(seg.end_time, format);
    const content =
      mode === 'tamil'
        ? seg.tamil_text
        : mode === 'original'
          ? seg.original_text
          : `${seg.original_text}\n${seg.tamil_text}`;

    if (format === 'srt') {
      lines.push(`${index + 1}\n${start} --> ${end}\n${content}\n`);
    } else {
      lines.push(`${start} --> ${end}\n${content}\n`);
    }
  });

  return lines.join('\n');
}

export const EDUCATIONAL_SUBJECTS: Record<
  import('../types').EducationalSubject,
  {
    labelEn: string;
    labelTa: string;
    promptGuidance: string;
  }
> = {
  physics: {
    labelEn: 'Physics',
    labelTa: 'பௌதிகவியல்',
    promptGuidance:
      'GCE A/L Physics (Sri Lankan Tamil syllabus): preserve ALL mathematical & Greek symbols verbatim (θ, ω, α, π, τ, Δ, √, ∫, ²) and equations verbatim (e.g., ω = θ/t, v = rω, a = rω², τ = Iα, L = Iω), SI units, vectors, derivations, laws, and Sri Lankan Tamil terms such as விசை (Force), ஆர்முடுகல் (Acceleration), கோண வேகம் (Angular Velocity), கோண ஆர்முடுகல் (Angular Acceleration), முறுக்கம் (Torque), உந்தம் (Momentum), வேலை (Work), ஆற்றல் (Energy), வெப்பவியக்கவியல் (Thermodynamics), மின்னோட்டம் (Electric Current), காந்தப்புலம் (Magnetic Field).',
  },
  chemistry: {
    labelEn: 'Chemistry',
    labelTa: 'இரசாயனவியல்',
    promptGuidance:
      'GCE A/L Chemistry (Sri Lankan Tamil syllabus): preserve chemical formulas, balanced equations, molarities, oxidation states, IUPAC names, and terms such as மூல் (Mole), அயனாக்கற் சக்தி (Ionization Energy), சமநிலை (Equilibrium), வெப்பவுள்ளுறை (Enthalpy), சேதன இரசாயனம் (Organic Chemistry).',
  },
  biology: {
    labelEn: 'Biology',
    labelTa: 'உயிரியல்',
    promptGuidance:
      'GCE A/L Biology (Sri Lankan Tamil syllabus): preserve binomial scientific names, physiological pathways, anatomical structures, and terms such as கலம் (Cell), ஒளித்தொகுப்பு (Photosynthesis), கலச்சுவாசம் (Cellular Respiration), பாரம்பரியம் (Genetics), நரம்புத் தொகுதி (Nervous System).',
  },
  mathematics: {
    labelEn: 'Mathematics',
    labelTa: 'கணிதம் (Combined Mathematics)',
    promptGuidance:
      'GCE A/L Combined Mathematics (Sri Lankan Tamil syllabus): preserve every formula, symbol (θ, ω, α, π, Δ, √, ∫), algebraic step, integral, derivative, matrix, theorem, and terms such as வகையிடல் (Differentiation), தொகையிடல் (Integration), காவி (Vector), நிகழ்தகவு (Probability), நிலையியல் (Statics), இயக்கவியல் (Dynamics).',
  },
  sft: {
    labelEn: 'Science for Technology',
    labelTa: 'தொழில்நுட்பவியலுக்கான விஞ்ஞானம் (SFT)',
    promptGuidance:
      'GCE A/L Science for Technology (Sri Lankan Tamil syllabus): preserve applied physics, applied chemistry, applied biology, statistical formulas, measurement units, and Sri Lankan SFT terminology.',
  },
  ict: {
    labelEn: 'Information & Communication Technology',
    labelTa: 'தகவல் மற்றும் தொடர்பாடல் தொழில்நுட்பம் (ICT)',
    promptGuidance:
      'GCE A/L ICT (Sri Lankan Tamil syllabus): preserve logic gates, Boolean algebra, binary/hex conversions, SQL queries, Python/pseudocode syntax, networking protocols, and terms such as தரவுத்தளம் (Database), நெறிமுறை (Algorithm), வலையமைப்பு (Networking), தர்க்க வாயில் (Logic Gate).',
  },
  et: {
    labelEn: 'Engineering Technology',
    labelTa: 'பொறியியல் தொழில்நுட்பவியல் (ET)',
    promptGuidance:
      'GCE A/L Engineering Technology (Sri Lankan Tamil syllabus): preserve mechanical, electrical, civil, and electronic calculations, circuit laws, workshop tolerances, and Sri Lankan ET terminology.',
  },
};

export function buildEducationalGuidance(
  config?: import('../types').EducationalModeConfig,
): string {
  if (!config?.enabled) return '';
  const meta = EDUCATIONAL_SUBJECTS[config.subject];
  return [
    `EDUCATIONAL MODE ACTIVE — GCE Advanced Level (${meta.labelEn} / ${meta.labelTa}):`,
    meta.promptGuidance,
    'Mandatory educational preservation rules:',
    '- Preserve EVERY spoken definition, theorem, formula, mathematical symbol (θ, ω, α, π, τ, Δ, √, ∫, ²), equation (e.g., ω = θ/t, v = rω, a = rω², τ = Iα, L = Iω), worked calculation step, numerical value, SI unit, example, and student/teacher Q&A verbatim.',
    '- Do NOT convert the lecture into short notes or bullet summaries.',
    '- If the source speech is already in Tamil, transcribe verbatim Tamil without unnecessary rewriting; otherwise translate into accurate Sri Lankan Tamil with original English technical terms in brackets where helpful.',
  ].join('\n');
}

/**
 * Automatically evaluates and ranks all 4 authorized processing methods for a YouTube URL.
 */
export function buildAvailableProcessingMethods(params: {
  geminiConfigured: boolean;
  youtubePubliclyReachable: boolean;
  captionsAvailable?: boolean;
  pythonWorkerReachable?: boolean;
}): {
  recommended_method: import('../types').ProcessingMethodId;
  methods: import('../types').ProcessingMethodInfo[];
} {
  const m1Available = params.geminiConfigured && params.youtubePubliclyReachable;
  const recommended: import('../types').ProcessingMethodId = m1Available
    ? 'method_1_gemini_youtube'
    : params.captionsAvailable
      ? 'method_2_captions'
      : 'method_3_tab_capture';

  const workerTag = params.pythonWorkerReachable
    ? 'Demucs + DeepFilterNet + FFmpeg'
    : 'FFmpeg Vocal-Band DSP + FFT Denoise';

  const methods: import('../types').ProcessingMethodInfo[] = [
    {
      id: 'method_1_gemini_youtube',
      order: 1,
      label: 'Method 1: Official Gemini YouTube URL Analysis',
      label_ta: 'முறை 1: அதிகாரப்பூர்வ Gemini YouTube வீடியோ பகுப்பாய்வு',
      available: m1Available,
      recommended: recommended === 'method_1_gemini_youtube',
      music_removal_mode: 'speech_distinguished_only',
      description: m1Available
        ? 'Analyzes the public YouTube URL directly via Gemini multimodal video API, distinguishing human speech from background music (raw audio stem removal not performed).'
        : 'Requires server GEMINI_API_KEY and a public YouTube video.',
      description_ta: m1Available
        ? 'பொது YouTube இணைப்பை Gemini வீடியோ API மூலம் நேரடியாகப் பகுப்பாய்வு செய்து பேச்சை இசையிலிருந்து வேறுபடுத்தி தமிழில் மாற்றும்.'
        : 'சேவையக GEMINI_API_KEY மற்றும் பொது YouTube வீடியோ தேவை.',
    },
    {
      id: 'method_2_captions',
      order: 2,
      label: 'Method 2: Authorized Captions / SRT & VTT Import',
      label_ta: 'முறை 2: அங்கீகரிக்கப்பட்ட வசனங்கள் / SRT & VTT இறக்குமதி',
      available: true,
      recommended: recommended === 'method_2_captions',
      music_removal_mode: 'not_applicable',
      description:
        'Import authorized SRT or WebVTT caption files for exact 1-to-1 Tamil translation and verification.',
      description_ta:
        'அங்கீகரிக்கப்பட்ட SRT அல்லது WebVTT வசனக் கோப்புகளை இறக்குமதி செய்து முழுமையாகத் தமிழில் மொழிபெயர்க்கும்.',
    },
    {
      id: 'method_3_tab_capture',
      order: 3,
      label: 'Method 3: User-Authorized Browser Tab Audio Capture',
      label_ta: 'முறை 3: பயனர் அனுமதித்த உலாவித் தாவல் ஆடியோ பதிவு',
      available: true,
      recommended: recommended === 'method_3_tab_capture',
      music_removal_mode: 'raw_audio_separation',
      description: `Capture shared browser tab audio with explicit permission via MediaDevices API, with sequential chunk processing and ${workerTag}.`,
      description_ta:
        'உங்கள் வெளிப்படையான அனுமதியுடன் உலாவித் தாவல் ஆடியோவைப் பகுதி பகுதியாகப் பதிவு செய்து நேரலை தமிழ் உரையாக மாற்றும்.',
    },
    {
      id: 'method_4_local_upload',
      order: 4,
      label: 'Method 4: Local Video or Audio File Upload',
      label_ta: 'முறை 4: உள்ளூர் வீடியோ அல்லது ஆடியோ கோப்பு பதிவேற்றம்',
      available: true,
      recommended: false,
      music_removal_mode: 'raw_audio_separation',
      description: `Full raw audio extraction, real background music & noise reduction (${workerTag}), A/B audio comparison, and 6-pass verification.`,
      description_ta:
        'முழு மூல ஆடியோ பிரித்தெடுத்தல், பின்னணி இசை குறைப்பு, A/B ஆடியோ ஒப்பீடு மற்றும் 6-நிலை சரிபார்ப்பு.',
    },
  ];

  return { recommended_method: recommended, methods };
}

export interface TimeGapWindow {
  start_time: number;
  end_time: number;
  duration: number;
}

/**
 * Detects large unprocessed gaps (> minGapSeconds) or tail truncation in a transcript
 * so Pass 2 / Pass 4 verification can reprocess missed speech windows without fabricating text.
 */
export function detectTranscriptTimeGaps(
  segments: Array<{ start_time: number; end_time: number }>,
  totalDurationSeconds: number,
  minGapSeconds = 20,
): TimeGapWindow[] {
  if (totalDurationSeconds <= 0) return [];
  const sorted = [...segments].sort((a, b) => a.start_time - b.start_time);
  const gaps: TimeGapWindow[] = [];

  let cursor = 0;
  for (const seg of sorted) {
    if (seg.start_time - cursor >= minGapSeconds) {
      gaps.push({
        start_time: Number(cursor.toFixed(2)),
        end_time: Number(seg.start_time.toFixed(2)),
        duration: Number((seg.start_time - cursor).toFixed(2)),
      });
    }
    cursor = Math.max(cursor, seg.end_time);
  }

  if (totalDurationSeconds - cursor >= minGapSeconds) {
    gaps.push({
      start_time: Number(cursor.toFixed(2)),
      end_time: Number(totalDurationSeconds.toFixed(2)),
      duration: Number((totalDurationSeconds - cursor).toFixed(2)),
    });
  }

  return gaps;
}

/**
 * Detects whether a speech segment is already predominantly written in Tamil Unicode (\u0B80-\u0BFF).
 * Ignores numbers, mathematical/Greek symbols, units, and parenthetical English terms so Tamil
 * educational lectures (e.g. "கோண வேகம் ω = θ/t மற்றும் 16,000 Hz") skip redundant Tamil-to-Tamil
 * translation while keeping every formula and technical term verbatim.
 */
export function isPredominantlyTamilText(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  // Strip parenthetical English glossary hints like (Angular Velocity) or (SI) before counting letters
  const withoutParens = cleaned.replace(/\([^)]*\)/g, ' ');
  const tamilChars = (withoutParens.match(/[\u0B80-\u0BFF]/g) ?? []).length;
  // Count alphabetic letters from other scripts (Latin, Sinhala, Devanagari, Malayalam, Telugu, etc.)
  const otherLetters = (
    withoutParens.match(/[A-Za-z\u0D80-\u0DFF\u0900-\u097F\u0C00-\u0D7F\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/g) ??
    []
  ).length;
  if (tamilChars < 4) return false;
  return tamilChars / (tamilChars + otherLetters) >= 0.72;
}

export interface ProblematicSegmentFinding {
  segment_id: number;
  reasons: string[];
}

/**
 * Adaptive Segment-Level Verification (Smart Mode & Fast Mode):
 * Identifies only segments that genuinely require targeted reprocessing without running redundant
 * full-video re-passes over already verified segments.
 */
export function detectProblematicSegments(
  segments: TranscriptSegment[],
): ProblematicSegmentFinding[] {
  const findings: ProblematicSegmentFinding[] = [];
  const mathSymbolRegex = /[θωαπτΔ√∫²³±×÷≤≥≠∞]/g;
  const numericTokenRegex = /\b\d+(?:[.,]\d+)?\b/g;

  for (const seg of segments) {
    const reasons: string[] = [];
    const orig = seg.original_text.trim();
    const ta = seg.tamil_text.trim();

    if (!ta || seg.verification_status === 'untranslated') {
      reasons.push('untranslated');
    }
    if (
      seg.verification_status === 'unclear_speech' ||
      orig.toLowerCase().includes('[unclear]') ||
      ta.includes('[தெளிவற்ற பேச்சு]')
    ) {
      reasons.push('unclear_speech');
    }
    if (seg.confidence !== null && seg.confidence < 0.72) {
      reasons.push('low_confidence');
    }
    if (orig.length >= 25 && ta.length > 0 && ta.length < Math.max(8, orig.length * 0.25)) {
      reasons.push('incomplete_translation');
    }
    // Check that formulas/Greek symbols in original speech are preserved in Tamil text
    const origMath = Array.from(new Set(orig.match(mathSymbolRegex) ?? []));
    const missingMath = origMath.filter((sym) => !ta.includes(sym));
    if (missingMath.length > 0) {
      reasons.push(`missing_symbols:${missingMath.join('')}`);
    }
    // Check that key numbers (e.g. 16000, 9.81, 2026) are preserved
    const origNums = Array.from(new Set(orig.match(numericTokenRegex) ?? [])).filter((n) => n.length >= 2);
    const missingNums = origNums.filter((num) => !ta.includes(num) && !ta.includes(num.replace(/,/g, '')));
    if (missingNums.length > 0 && ta.length > 0) {
      reasons.push(`missing_numbers:${missingNums.slice(0, 3).join(',')}`);
    }

    if (reasons.length > 0) {
      findings.push({ segment_id: seg.segment_id, reasons });
    }
  }

  return findings;
}

/**
 * Automatically chooses controlled parallel chunk concurrency according to CPU cores,
 * free memory, processing mode, and GPU availability while respecting Gemini API quota limits.
 */
export function computeAdaptiveConcurrency(params: {
  cpuCount: number;
  freeMemMb: number;
  mode: import('../types').ProcessingMode;
  hasGpuWorker?: boolean;
}): number {
  const cpuBound = Math.max(1, Math.min(4, Math.floor(params.cpuCount / 2) || 1));
  const memBound = params.freeMemMb < 512 ? 1 : params.freeMemMb < 1024 ? 2 : 4;
  const base = Math.min(cpuBound, memBound);
  if (params.mode === 'fast') {
    return Math.min(4, Math.max(2, params.hasGpuWorker ? base + 1 : base + 1));
  }
  if (params.mode === 'smart') {
    return Math.min(3, Math.max(2, base));
  }
  // maximum_accuracy runs Pass 1 + Pass 2 per chunk, so keep outer chunk concurrency conservative
  return Math.min(2, Math.max(1, base));
}

/**
 * Computes honest real-time throughput and ETA strictly from measured processed duration & elapsed time.
 * Returns null ETA and null speed until real work has been completed (never fabricates estimates).
 */
export function computeRealtimeThroughput(params: {
  totalDurationSeconds: number;
  processedDurationSeconds: number;
  elapsedMs: number;
}): {
  processed_duration_seconds: number;
  remaining_duration_seconds: number;
  processing_speed_x: number | null;
  elapsed_seconds: number;
  estimated_remaining_seconds: number | null;
} {
  const total = Math.max(0, Number(params.totalDurationSeconds.toFixed(1)));
  const processed = Math.min(total || params.processedDurationSeconds, Math.max(0, Number(params.processedDurationSeconds.toFixed(1))));
  const remaining = Math.max(0, Number((total - processed).toFixed(1)));
  const elapsedSec = Math.max(0, Number((params.elapsedMs / 1000).toFixed(1)));

  if (processed <= 0 || elapsedSec < 0.25) {
    return {
      processed_duration_seconds: processed,
      remaining_duration_seconds: remaining,
      processing_speed_x: null,
      elapsed_seconds: elapsedSec,
      estimated_remaining_seconds: null,
    };
  }

  const speedX = Number((processed / elapsedSec).toFixed(2));
  const eta = speedX > 0 && remaining > 0 ? Math.max(1, Math.round(remaining / speedX)) : remaining === 0 ? 0 : null;

  return {
    processed_duration_seconds: processed,
    remaining_duration_seconds: remaining,
    processing_speed_x: speedX,
    elapsed_seconds: elapsedSec,
    estimated_remaining_seconds: eta,
  };
}


