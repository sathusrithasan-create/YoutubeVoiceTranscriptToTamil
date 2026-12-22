import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  GraduationCap,
  Link2,
  Loader2,
  Pause,
  Play,
  Radio,
  Sparkles,
  Square,
  UploadCloud,
} from 'lucide-react';
import type {
  BilingualError,
  EducationalModeConfig,
  EducationalSubject,
  ProcessingMethodId,
  ProcessingMethodInfo,
  ProcessingMode,
  SystemCapabilities,
  TamilStyle,
  TranslationJob,
  TranslationRecord,
  UILanguage,
  UserSettings,
} from '../types';
import { BILINGUAL_ERRORS, UI_COPY } from '../i18n/translations';
import { authFetch, downloadAuthenticatedFile } from '../lib/firebase';
import {
  EDUCATIONAL_SUBJECTS,
  formatDurationReadable,
  formatTimestamp,
  validateYouTubeUrl,
} from '../utils/transcriptUtils';
import { BilingualErrorBanner } from '../components/BilingualErrorBanner';

interface NewTranslationPageProps {
  settings: UserSettings;
  capabilities: SystemCapabilities | null;
  uiLanguage: UILanguage;
  onJobCompleted: (translationId: string) => void;
  onRefreshData?: () => void;
  onOpenTranslation?: (translationId: string) => void;
  onStartLiveFromYoutube?: (videoTitle: string) => void;
}

type InputTab = 'media' | 'youtube' | 'subtitle';

interface ValidatedYouTubeMeta {
  video_id: string;
  canonical_url: string;
  embed_url: string;
  title: string;
  author: string;
  direct_gemini_supported: boolean;
  recommended_method: ProcessingMethodId;
  available_methods: ProcessingMethodInfo[];
  background_music_removal_info: {
    available_for_youtube_direct: boolean;
    available_for_tab_capture: boolean;
    available_for_local_upload: boolean;
    engine: string;
    note_en: string;
    note_ta: string;
  };
  access_notice: { en: string; ta: string };
}

interface UploadedFileInfo {
  file_id: string;
  filename: string;
  size_bytes: number;
  is_subtitle: boolean;
  source_type: 'video_upload' | 'audio_upload' | 'subtitle_import';
  media_info: { duration: number; hasAudio: boolean; codec: string; sampleRate: number } | null;
}

const SAMPLE_SRT_TEMPLATE = `1
00:00:00,000 --> 00:00:07,500
Speaker 1: Today we are going to learn about artificial intelligence and how speech models work.

2
00:00:07,500 --> 00:00:15,000
Speaker 1: Every sentence, number like 16,000 Hz, and technical term is preserved without summarizing.`;

export function NewTranslationPage({
  settings,
  capabilities,
  uiLanguage,
  onJobCompleted,
  onRefreshData,
  onOpenTranslation,
  onStartLiveFromYoutube,
}: NewTranslationPageProps) {
  const t = UI_COPY[uiLanguage];
  const [activeTab, setActiveTab] = useState<InputTab>('media');
  const [title, setTitle] = useState('');

  // YouTube state
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [validatingYt, setValidatingYt] = useState(false);
  const [ytMeta, setYtMeta] = useState<ValidatedYouTubeMeta | null>(null);
  const [inlineYtRecord, setInlineYtRecord] = useState<TranslationRecord | null>(null);
  const [copiedInlineTamil, setCopiedInlineTamil] = useState(false);

  // Local media & subtitle upload state
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadedFile, setUploadedFile] = useState<UploadedFileInfo | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [localPreviewKind, setLocalPreviewKind] = useState<'video' | 'audio' | null>(null);
  const [pastedSubtitle, setPastedSubtitle] = useState('');

  // Pipeline toggles
  const [removeMusic, setRemoveMusic] = useState(true);
  const [reduceNoise, setReduceNoise] = useState(true);
  const [speakerId, setSpeakerId] = useState(true);
  const [advancedVerification, setAdvancedVerification] = useState(true);
  const [processingMode, setProcessingMode] = useState<ProcessingMode>(
    settings.default_processing_mode || 'smart',
  );
  const [tamilStyle, setTamilStyle] = useState<TamilStyle>(settings.tamil_style);
  const [educationalEnabled, setEducationalEnabled] = useState(false);
  const [educationalSubject, setEducationalSubject] = useState<EducationalSubject>('physics');
  const [copiedPartialTamil, setCopiedPartialTamil] = useState(false);

  // Job tracking state
  const [activeJob, setActiveJob] = useState<TranslationJob | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<BilingualError | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const sseAbortRef = useRef<AbortController | null>(null);
  const handledCompletionJobIdRef = useRef<string | null>(null);
  const onJobCompletedRef = useRef(onJobCompleted);
  const onRefreshDataRef = useRef(onRefreshData);
  onJobCompletedRef.current = onJobCompleted;
  onRefreshDataRef.current = onRefreshData;

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  const activeJobId = activeJob?.job_id ?? null;
  const activeJobStatus = activeJob?.status ?? null;
  const activeJobSourceType = activeJob?.source_type ?? null;
  const activeJobTranslationId = activeJob?.translation_id ?? null;
  const activeJobError = activeJob?.error ?? null;

  // Handle terminal job transitions at most once per job_id
  useEffect(() => {
    if (!activeJobId || !activeJobStatus) return;
    const isTerminal =
      activeJobStatus === 'completed' ||
      activeJobStatus === 'cancelled' ||
      activeJobStatus === 'failed';
    if (!isTerminal) return;

    if (sseAbortRef.current) {
      sseAbortRef.current.abort();
      sseAbortRef.current = null;
    }
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }

    if (handledCompletionJobIdRef.current === activeJobId) return;
    handledCompletionJobIdRef.current = activeJobId;

    if (activeJobStatus === 'completed' && activeJobTranslationId) {
      if (activeJobSourceType === 'youtube') {
        onRefreshDataRef.current?.();
        void (async () => {
          try {
            const res = await authFetch(`/api/history/${activeJobTranslationId}`);
            if (res.ok) {
              setInlineYtRecord((await res.json()) as TranslationRecord);
            }
          } catch {
            onJobCompletedRef.current(activeJobTranslationId);
          }
        })();
      } else {
        onJobCompletedRef.current(activeJobTranslationId);
      }
    }

    if (activeJobStatus === 'failed' && activeJobError) {
      setError(activeJobError);
    }
  }, [
    activeJobId,
    activeJobStatus,
    activeJobSourceType,
    activeJobTranslationId,
    activeJobError,
  ]);

  // Open a single authenticated SSE stream per activeJobId (with polling fallback)
  useEffect(() => {
    if (!activeJobId) return;
    if (handledCompletionJobIdRef.current === activeJobId) return;

    const closeStreams = () => {
      if (sseAbortRef.current) {
        sseAbortRef.current.abort();
        sseAbortRef.current = null;
      }
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };

    const startFallbackPoll = (jobId: string) => {
      if (pollTimerRef.current) return;
      pollTimerRef.current = window.setInterval(async () => {
        try {
          const res = await authFetch(`/api/jobs/${jobId}`);
          if (!res.ok) return;
          const latest = (await res.json()) as TranslationJob;
          setActiveJob(latest);
          if (
            latest.status === 'completed' ||
            latest.status === 'failed' ||
            latest.status === 'cancelled'
          ) {
            closeStreams();
          }
        } catch {
          // transient network error during fallback poll
        }
      }, 2000);
    };

    const controller = new AbortController();
    sseAbortRef.current = controller;

    void (async () => {
      try {
        const res = await authFetch(`/api/jobs/${activeJobId}/stream`, {
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          startFallbackPoll(activeJobId);
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const line = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            try {
              const latest = JSON.parse(line.slice(5).trim()) as TranslationJob;
              setActiveJob(latest);
            } catch {
              // ignore malformed SSE packet
            }
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          startFallbackPoll(activeJobId);
        }
      }
    })();

    return closeStreams;
  }, [activeJobId]);

  const handleValidateYouTube = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setYtMeta(null);
    setInlineYtRecord(null);

    const clientCheck = validateYouTubeUrl(youtubeUrl);
    if (!clientCheck.valid) {
      setError({ ...BILINGUAL_ERRORS.INVALID_YOUTUBE_URL });
      return;
    }

    setValidatingYt(true);
    try {
      const res = await fetch('/api/video/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: youtubeUrl }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        setError(data.error || BILINGUAL_ERRORS.YOUTUBE_UNAVAILABLE);
        return;
      }
      setYtMeta(data as ValidatedYouTubeMeta);
      if (!title.trim() && data.title) {
        setTitle(data.title);
      }
    } catch {
      setError({ ...BILINGUAL_ERRORS.NETWORK_ERROR });
    } finally {
      setValidatingYt(false);
    }
  };

  const handleFileSelected = async (file: File) => {
    setError(null);
    setUploading(true);
    setUploadedFile(null);

    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
      setLocalPreviewUrl(null);
      setLocalPreviewKind(null);
    }

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await authFetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || BILINGUAL_ERRORS.UNSUPPORTED_FORMAT);
        return;
      }

      const info = data as UploadedFileInfo;
      setUploadedFile(info);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^/.]+$/, ''));
      }

      if (info.source_type === 'video_upload') {
        setLocalPreviewUrl(URL.createObjectURL(file));
        setLocalPreviewKind('video');
      } else if (info.source_type === 'audio_upload') {
        setLocalPreviewUrl(URL.createObjectURL(file));
        setLocalPreviewKind('audio');
      }
    } catch {
      setError({ ...BILINGUAL_ERRORS.NETWORK_ERROR });
    } finally {
      setUploading(false);
    }
  };

  const getEducationalPayload = (): EducationalModeConfig | undefined =>
    educationalEnabled ? { enabled: true, subject: educationalSubject } : undefined;

  const handleAnalyzeYouTubeWithGemini = async () => {
    setError(null);
    setInlineYtRecord(null);

    const targetUrl = ytMeta?.canonical_url || youtubeUrl.trim();
    const check = validateYouTubeUrl(targetUrl);
    if (!check.valid || !check.canonicalUrl) {
      setError({ ...BILINGUAL_ERRORS.INVALID_YOUTUBE_URL });
      return;
    }

    setStarting(true);
    try {
      const res = await authFetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || ytMeta?.title || `YouTube Video (${check.videoId})`,
          processing_method: 'method_1_gemini_youtube',
          processing_mode: processingMode,
          youtube_url: check.canonicalUrl,
          source_url: check.canonicalUrl,
          youtube_id: check.videoId,
          speaker_identification: speakerId,
          advanced_verification: advancedVerification,
          tamil_style: tamilStyle,
          audio_quality: settings.audio_quality,
          educational_mode: getEducationalPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || BILINGUAL_ERRORS.TRANSLATION_FAILED);
        return;
      }
      setActiveJob(data as TranslationJob);
    } catch {
      setError({ ...BILINGUAL_ERRORS.NETWORK_ERROR });
    } finally {
      setStarting(false);
    }
  };

  const handleStartJob = async () => {
    setError(null);

    // If on YouTube tab with a valid URL, run Method 1 Direct Gemini YouTube Analysis directly
    if (activeTab === 'youtube') {
      if (ytMeta || youtubeUrl.trim()) {
        await handleAnalyzeYouTubeWithGemini();
        return;
      }
      setError({ ...BILINGUAL_ERRORS.INVALID_YOUTUBE_URL });
      return;
    }

    const hasSubtitleText = activeTab === 'subtitle' && pastedSubtitle.trim().length > 0;
    if (!uploadedFile && !hasSubtitleText) {
      setError({
        code: 'MISSING_INPUT',
        en: 'Please upload a supported video, audio, or SRT/VTT file (or paste subtitle text) before starting.',
        ta: 'தொடங்குவதற்கு முன் வீடியோ, ஆடியோ அல்லது SRT/VTT கோப்பைப் பதிவேற்றவும்.',
        recoverable: true,
      });
      return;
    }

    setStarting(true);
    try {
      const res = await authFetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || uploadedFile?.filename || 'Tamil Voice AI Translation',
          file_id: uploadedFile?.file_id,
          subtitle_content: hasSubtitleText ? pastedSubtitle : undefined,
          source_url: ytMeta?.canonical_url ?? null,
          youtube_id: ytMeta?.video_id ?? null,
          processing_mode: processingMode,
          remove_background_music: removeMusic,
          reduce_noise: reduceNoise,
          speaker_identification: speakerId,
          advanced_verification: advancedVerification,
          tamil_style: tamilStyle,
          audio_quality: settings.audio_quality,
          educational_mode: getEducationalPayload(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || BILINGUAL_ERRORS.TRANSLATION_FAILED);
        return;
      }
      setActiveJob(data as TranslationJob);
    } catch {
      setError({ ...BILINGUAL_ERRORS.NETWORK_ERROR });
    } finally {
      setStarting(false);
    }
  };

  const handleJobControl = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!activeJob) return;
    try {
      const res = await authFetch(`/api/jobs/${activeJob.job_id}/${action}`, { method: 'POST' });
      if (res.ok) {
        setActiveJob((await res.json()) as TranslationJob);
      }
    } catch {
      setError({ ...BILINGUAL_ERRORS.NETWORK_ERROR });
    }
  };

  const handleCopyInlineTamil = async () => {
    if (!inlineYtRecord) return;
    const text = inlineYtRecord.segments
      .map((s) => `[${formatTimestamp(s.start_time)}] ${s.tamil_text}`)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInlineTamil(true);
      setTimeout(() => setCopiedInlineTamil(false), 2000);
    } catch {
      // clipboard blocked in sandbox
    }
  };

  const handleCopyPartialTamil = async () => {
    const partial = activeJob?.partial_segments ?? [];
    if (partial.length === 0) return;
    const text = partial
      .map((s) => `[${formatTimestamp(s.start_time)}] ${s.tamil_text}`)
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPartialTamil(true);
      setTimeout(() => setCopiedPartialTamil(false), 2000);
    } catch {
      // clipboard blocked in sandbox
    }
  };

  const triggerInlineExport = (format: 'pdf' | 'docx' | 'txt' | 'srt') => {
    if (!inlineYtRecord) return;
    void downloadAuthenticatedFile(
      `/api/export/${inlineYtRecord.id}?format=${format}&mode=bilingual`,
      `tamil_voice_ai_bilingual.${format}`,
    );
  };

  const activeMethodLabel =
    activeJob?.processing_method === 'method_1_gemini_youtube'
      ? uiLanguage === 'ta'
        ? 'முறை 1: அதிகாரப்பூர்வ Gemini YouTube பகுப்பாய்வு'
        : 'Method 1: Official Gemini YouTube URL Analysis'
      : activeJob?.processing_method === 'method_2_captions'
        ? uiLanguage === 'ta'
          ? 'முறை 2: வசன இறக்குமதி (SRT/VTT)'
          : 'Method 2: Authorized Captions (SRT/VTT)'
        : activeJob?.processing_method === 'method_4_local_upload'
          ? uiLanguage === 'ta'
            ? 'முறை 4: உள்ளூர் வீடியோ / ஆடியோ பதிவேற்றம்'
            : 'Method 4: Local Video / Audio Upload'
          : null;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
          {t.newPage.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">{t.newPage.subtitle}</p>
      </div>

      {error && <BilingualErrorBanner error={error} onDismiss={() => setError(null)} />}

      {/* Active Job Real-Time Processing Dashboard & Progressive Tamil Display */}
      {activeJob && (
        <section
          aria-label="Real-time processing dashboard"
          className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {activeJob.title}
                </h2>
                <span className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                  ·{' '}
                  {activeJob.processing_mode === 'fast'
                    ? 'Fast Mode'
                    : activeJob.processing_mode === 'maximum_accuracy'
                      ? 'Maximum Accuracy Mode'
                      : 'Smart Mode'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeMethodLabel ? `${activeMethodLabel} · ` : ''}
                {uiLanguage === 'ta'
                  ? activeJob.current_stage_label_ta
                  : activeJob.current_stage_label}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {activeJob.can_pause && (
                <button
                  type="button"
                  onClick={() => handleJobControl('pause')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.actions.pause}</span>
                </button>
              )}
              {activeJob.status === 'paused' && (
                <button
                  type="button"
                  onClick={() => handleJobControl('resume')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.actions.resume}</span>
                </button>
              )}
              {activeJob.can_cancel && (
                <button
                  type="button"
                  onClick={() => handleJobControl('cancel')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                >
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.actions.cancel}</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
              <span>
                Pass {activeJob.pass_number}/6 · Chunks {activeJob.chunks_completed}/
                {activeJob.chunks_total}
              </span>
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                {activeJob.progress}%
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all duration-300"
                style={{ width: `${activeJob.progress}%` }}
              />
            </div>
          </div>

          {/* Measured Real-Time Processing Metrics */}
          {activeJob.metrics && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-xs">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Duration</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {activeJob.metrics.total_duration_seconds > 0
                    ? `${Math.round(activeJob.metrics.processed_duration_seconds)}s / ${Math.round(activeJob.metrics.total_duration_seconds)}s`
                    : 'Direct Stream'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Segments</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {activeJob.metrics.completed_segments} done · {activeJob.metrics.pending_segments} pending
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Speed</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {activeJob.metrics.processing_speed_x !== null
                    ? `${activeJob.metrics.processing_speed_x}x realtime`
                    : 'Measuring...'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Elapsed / ETA</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                  {activeJob.metrics.elapsed_seconds}s /{' '}
                  {activeJob.metrics.estimated_remaining_seconds !== null
                    ? `~${activeJob.metrics.estimated_remaining_seconds}s`
                    : activeJob.status === 'completed'
                      ? '0s'
                      : 'Measuring...'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Gemini API</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                  {activeJob.metrics.api_requests_count} req
                  {activeJob.metrics.cache_hits > 0 ? ` · ${activeJob.metrics.cache_hits} cached` : ''}
                  {activeJob.metrics.api_status === 'rate_limited' ? ' (retry)' : ''}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3 py-2">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Compute</div>
                <div className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                  {activeJob.metrics.compute_mode}
                </div>
              </div>
            </div>
          )}

          {/* Progressive Tamil Text Display (streams live during processing & stays copyable) */}
          {activeJob.partial_segments && activeJob.partial_segments.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {activeJob.is_partial
                      ? uiLanguage === 'ta'
                        ? 'பகுதி முடிவுகள் — மீதமுள்ள பகுதிகள் செயலாக்கப்படுகின்றன...'
                        : 'Partial Results — Remaining segments processing...'
                      : uiLanguage === 'ta'
                        ? 'நிறைவடைந்தது & சரிபார்க்கப்பட்டது'
                        : 'Completed & Verified'}
                  </span>
                  <span className="ml-2 text-slate-500 dark:text-slate-400 font-mono-tabular">
                    ({activeJob.partial_segments.length} segments ready)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyPartialTamil()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {copiedPartialTamil ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {copiedPartialTamil
                      ? uiLanguage === 'ta'
                        ? 'நகலெடுக்கப்பட்டது'
                        : 'Copied Tamil'
                      : uiLanguage === 'ta'
                        ? 'முடிந்த தமிழை நகலெடு'
                        : 'Copy Completed Tamil'}
                  </span>
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 divide-y divide-slate-200/80 dark:divide-slate-800">
                {activeJob.partial_segments.map((seg) => (
                  <div key={seg.segment_id} className="px-3.5 py-2.5 space-y-1">
                    <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      [{formatTimestamp(seg.start_time)} – {formatTimestamp(seg.end_time)}] ·{' '}
                      {seg.speaker_id} · {seg.source_language}
                    </div>
                    <p className="font-tamil text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                      {seg.tamil_text}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Input Source Selector (8 cols) */}
        <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          {/* Input Mode Segmented Tabs */}
          <div
            role="tablist"
            aria-label="Input source method"
            className="inline-flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'media'}
              onClick={() => setActiveTab('media')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'media'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Film className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.newPage.tabMedia}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'youtube'}
              onClick={() => setActiveTab('youtube')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'youtube'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.newPage.tabYoutube}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'subtitle'}
              onClick={() => setActiveTab('subtitle')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                activeTab === 'subtitle'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.newPage.tabSubtitle}</span>
            </button>
          </div>

          {/* Translation Title Input */}
          <div>
            <label
              htmlFor="translation-title"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {uiLanguage === 'ta' ? 'மொழிபெயர்ப்பு தலைப்பு' : 'Project / Video Title'}
            </label>
            <input
              id="translation-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                uiLanguage === 'ta'
                  ? 'எ.கா: இயந்திரக் கற்றல் விரிவுரை பகுதி 1'
                  : 'e.g., Machine Learning Lecture Part 1'
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* TAB 1: Local Video / Audio Upload */}
          {activeTab === 'media' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
                className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
                  dragActive
                    ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/40'
                }`}
              >
                <UploadCloud className="h-8 w-8 mx-auto text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t.newPage.dropTitle}
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {t.newPage.dropSubtitle}
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".mp4,.mkv,.mov,.avi,.mp3,.wav,.m4a,.webm,.ogg,.flac,.srt,.vtt"
                  className="sr-only"
                  id="media-file-input"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileSelected(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>{uiLanguage === 'ta' ? 'பதிவேற்றி சரிபார்க்கிறது...' : 'Uploading & Probing...'}</span>
                    </>
                  ) : (
                    <span>{uiLanguage === 'ta' ? 'கோப்பைத் தேர்ந்தெடு' : 'Choose Media File'}</span>
                  )}
                </button>
              </div>

              {uploadedFile && (
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 text-xs">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {uploadedFile.filename}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400 font-mono-tabular mt-0.5">
                          {(uploadedFile.size_bytes / (1024 * 1024)).toFixed(2)} MB
                          {uploadedFile.media_info
                            ? ` · ${formatDurationReadable(uploadedFile.media_info.duration)} · ${uploadedFile.media_info.codec} · ${uploadedFile.media_info.sampleRate} Hz`
                            : ' · Subtitle file verified'}
                        </p>
                      </div>
                    </div>
                  </div>

                  {localPreviewUrl && localPreviewKind === 'video' && (
                    <video
                      src={localPreviewUrl}
                      controls
                      className="w-full max-h-64 rounded-lg bg-black"
                    />
                  )}
                  {localPreviewUrl && localPreviewKind === 'audio' && (
                    <audio src={localPreviewUrl} controls className="w-full" />
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: YouTube URL Processing Interface (Automatic 4-Method Pipeline) */}
          {activeTab === 'youtube' && (
            <div className="space-y-4">
              <form onSubmit={handleValidateYouTube} className="flex flex-col sm:flex-row gap-2.5">
                <label htmlFor="youtube-url-input" className="sr-only">
                  YouTube video URL
                </label>
                <input
                  id="youtube-url-input"
                  type="url"
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                  placeholder={t.newPage.youtubePlaceholder}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button
                  type="submit"
                  disabled={validatingYt}
                  className="px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {validatingYt
                    ? uiLanguage === 'ta'
                      ? 'சரிபார்க்கிறது...'
                      : 'Validating...'
                    : t.newPage.validateUrl}
                </button>
              </form>

              {ytMeta && (
                <div className="space-y-4">
                  {/* Video Metadata Header */}
                  <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {ytMeta.title}
                    </h3>
                    <span>
                      {ytMeta.author} · {inlineYtRecord ? inlineYtRecord.primary_language : 'Auto-Detect Language'}
                    </span>
                  </div>

                  {/* Official Embedded YouTube Player */}
                  <div className="aspect-video w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-black">
                    <iframe
                      src={ytMeta.embed_url}
                      title={ytMeta.title}
                      className="h-full w-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  </div>

                  {/* Automatic Processing Method & Action Controls */}
                  <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-indigo-950 dark:text-indigo-200">
                        {uiLanguage === 'ta'
                          ? 'தானியங்கி செயலாக்க முறை தேர்வு'
                          : 'Automatic Processing Pipeline'}
                      </p>
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        {ytMeta.direct_gemini_supported
                          ? uiLanguage === 'ta'
                            ? 'செயலில்: முறை 1 (Gemini YouTube பகுப்பாய்வு)'
                            : 'Active: Method 1 (Official Gemini YouTube Analysis)'
                          : uiLanguage === 'ta'
                            ? 'மாற்று முறைகள் தயாராக உள்ளன'
                            : 'Fallback methods ready'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {uiLanguage === 'ta' ? ytMeta.access_notice.ta : ytMeta.access_notice.en}
                    </p>

                    {/* Primary & Fallback Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleAnalyzeYouTubeWithGemini()}
                        disabled={!ytMeta.direct_gemini_supported || starting || (activeJob !== null && activeJob.can_cancel)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                      >
                        {starting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Analyze with Gemini</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTab('subtitle')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Import Captions</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onStartLiveFromYoutube?.(ytMeta.title)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Radio className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
                        <span>Start Live Tamil Translation</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveTab('media')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Upload Video or Audio</span>
                      </button>
                    </div>

                    {/* 4-Method Fallback Availability & Honest Background Music Removal Status */}
                    <div className="pt-3 border-t border-indigo-200/70 dark:border-indigo-900/50 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        {ytMeta.available_methods.map((m) => (
                          <div
                            key={m.id}
                            className={`rounded-lg border px-3 py-2 ${
                              m.recommended
                                ? 'border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900'
                                : 'border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60'
                            }`}
                          >
                            <p className="font-semibold text-slate-900 dark:text-slate-100">
                              {uiLanguage === 'ta' ? m.label_ta : m.label}
                            </p>
                            <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                              {m.music_removal_mode === 'speech_distinguished_only'
                                ? uiLanguage === 'ta'
                                  ? 'பேச்சு vs இசை வேறுபடுத்தல் (மூல இசை நீக்கம் இல்லை)'
                                  : 'Speech distinguished from music · No raw stem removal'
                                : m.music_removal_mode === 'raw_audio_separation'
                                  ? uiLanguage === 'ta'
                                    ? `நேரடி பின்னணி இசை நீக்கம்: ${ytMeta.background_music_removal_info.engine}`
                                    : `Raw background music removal: ${ytMeta.background_music_removal_info.engine}`
                                  : uiLanguage === 'ta'
                                    ? 'உரை வசனங்கள் (ஆடியோ பிரிப்பு தேவையில்லை)'
                                    : 'Text captions (no audio stem removal needed)'}
                            </p>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                        {uiLanguage === 'ta'
                          ? ytMeta.background_music_removal_info.note_ta
                          : ytMeta.background_music_removal_info.note_en}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* Inline Completed YouTube Translation Result & Exports */}
              {inlineYtRecord && (
                <section
                  aria-label="YouTube Tamil translation result"
                  className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        {inlineYtRecord.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 font-mono-tabular mt-1">
                        {inlineYtRecord.primary_language} ·{' '}
                        {formatDurationReadable(inlineYtRecord.duration_seconds)} ·{' '}
                        {inlineYtRecord.verification_report.translated_segment_count}/
                        {inlineYtRecord.verification_report.total_segments} segments ·{' '}
                        {inlineYtRecord.verification_report.speech_coverage_percentage}% coverage
                      </p>
                    </div>

                    {onOpenTranslation && (
                      <button
                        type="button"
                        onClick={() => onOpenTranslation(inlineYtRecord.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        <span>Open Full Studio & Verification Report</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {/* Export Action Row */}
                  <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => void handleCopyInlineTamil()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90"
                    >
                      {copiedInlineTamil ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{copiedInlineTamil ? 'Copied Tamil Text' : 'Copy Tamil Text'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerInlineExport('pdf')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Export PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerInlineExport('docx')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Export Word</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerInlineExport('txt')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Export TXT</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerInlineExport('srt')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Export SRT</span>
                    </button>
                  </div>

                  {/* Side-by-Side Original & Complete Tamil Transcript */}
                  <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
                    {inlineYtRecord.segments.map((seg) => (
                      <div
                        key={seg.segment_id}
                        className="py-3 grid grid-cols-1 md:grid-cols-2 gap-4"
                      >
                        <div className="space-y-1">
                          <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                            [{formatTimestamp(seg.start_time)} – {formatTimestamp(seg.end_time)}] ·{' '}
                            {seg.speaker_id} · {seg.source_language}
                          </div>
                          <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                            {seg.original_text}
                          </p>
                        </div>
                        <div className="space-y-1">
                          <div className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                            தமிழ் · {seg.verification_status}
                          </div>
                          <p className="font-tamil text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                            {seg.tamil_text}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Verification Report Summary */}
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                      Verification Summary · {inlineYtRecord.audio_artifacts.processing_engine}
                    </p>
                    <p>
                      Processed duration: {inlineYtRecord.verification_report.processed_audio_duration}s ·
                      Unclear segments: {inlineYtRecord.verification_report.unclear_speech_segments} ·
                      Reprocessed: {inlineYtRecord.verification_report.reprocessed_segments}
                    </p>
                    <p className="text-[11px]">
                      {inlineYtRecord.verification_report.accuracy_disclaimer}
                    </p>
                  </div>
                </section>
              )}
            </div>
          )}

          {/* TAB 3: Authorized SRT / VTT Import */}
          {activeTab === 'subtitle' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="subtitle-textarea"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {uiLanguage === 'ta'
                    ? 'SRT / VTT வசனங்களை இங்கே ஒட்டவும் அல்லது கோப்பாகப் பதிவேற்றவும்'
                    : 'Paste SRT or WebVTT transcript cues (or upload a .srt / .vtt file)'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPastedSubtitle(SAMPLE_SRT_TEMPLATE);
                    if (!title.trim()) setTitle('AI Speech Systems Sample Transcript');
                  }}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {uiLanguage === 'ta' ? 'மாதிரி SRT நிரப்பு' : 'Insert Sample SRT'}
                </button>
              </div>
              <textarea
                id="subtitle-textarea"
                rows={8}
                value={pastedSubtitle}
                onChange={(e) => setPastedSubtitle(e.target.value)}
                placeholder={SAMPLE_SRT_TEMPLATE}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          )}
        </div>

        {/* Right: Audio, Educational Mode & Multi-Pass Verification Options (4 cols) */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.newPage.optionsTitle}
          </h2>

          <div className="space-y-3.5 text-sm">
            {(() => {
              const audioBackendAvailable = Boolean(
                capabilities?.ffmpeg_available || capabilities?.python_worker_reachable,
              );
              const rawAudioInput = activeTab === 'media';
              const audioControlsDisabled = !rawAudioInput || !audioBackendAvailable;
              const musicEngineLabel = capabilities?.demucs_available
                ? 'Demucs + FFmpeg vocal separation ready'
                : capabilities?.ffmpeg_available
                  ? 'FFmpeg Vocal-Band Isolation ready (connect Python worker for Demucs)'
                  : 'Audio separation backend unavailable';
              const noiseEngineLabel = capabilities?.python_worker_reachable
                ? 'DeepFilterNet / FFmpeg FFT Denoise + SpeechNorm ready'
                : capabilities?.ffmpeg_available
                  ? 'FFmpeg Adaptive FFT Denoise (afftdn) + SpeechNorm ready'
                  : 'Noise reduction backend unavailable';

              return (
                <>
                  <label
                    className={`flex items-start justify-between gap-3 ${
                      audioControlsDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <div>
                      <span className="block font-medium text-slate-900 dark:text-slate-100">
                        {t.newPage.musicRemoval}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {activeTab === 'youtube'
                          ? uiLanguage === 'ta'
                            ? 'நேரடி YouTube முறையில் Gemini பேச்சை இசையிலிருந்து வேறுபடுத்தும்; மூல ஆடியோ இசை நீக்கத்திற்கு வீடியோ/ஆடியோ பதிவேற்றம் அல்லது உலாவித் தாவல் பதிவைப் பயன்படுத்தவும்.'
                            : 'Method 1 distinguishes speech from music via Gemini (no raw audio stream). Upload media or use Tab Capture for real stem separation.'
                          : activeTab === 'subtitle'
                            ? 'Applies to audio/video uploads (text subtitle import has no audio track).'
                            : musicEngineLabel}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={rawAudioInput && audioBackendAvailable ? removeMusic : false}
                      disabled={audioControlsDisabled}
                      onChange={(e) => setRemoveMusic(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                    />
                  </label>

                  <label
                    className={`flex items-start justify-between gap-3 ${
                      audioControlsDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
                    }`}
                  >
                    <div>
                      <span className="block font-medium text-slate-900 dark:text-slate-100">
                        {t.newPage.noiseReduction}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">
                        {activeTab === 'youtube'
                          ? uiLanguage === 'ta'
                            ? 'மூல ஆடியோ இரைச்சல் குறைப்பு பதிவேற்றப்பட்ட ஆடியோ / தாவல் பதிவிற்கு மட்டுமே.'
                            : 'Raw FFT noise reduction applies to uploaded audio/video & Tab Capture.'
                          : activeTab === 'subtitle'
                            ? 'Applies to audio/video uploads.'
                            : noiseEngineLabel}
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={rawAudioInput && audioBackendAvailable ? reduceNoise : false}
                      disabled={audioControlsDisabled}
                      onChange={(e) => setReduceNoise(e.target.checked)}
                      className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-40"
                    />
                  </label>
                </>
              );
            })()}

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <span className="block font-medium text-slate-900 dark:text-slate-100">
                  {t.newPage.speakerId}
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  {uiLanguage === 'ta'
                    ? 'பல பேச்சாளர்களைத் தனித்தனியாக அடையாளம் காணும்'
                    : 'Distinguish multiple speakers per segment'}
                </span>
              </div>
              <input
                type="checkbox"
                checked={speakerId}
                onChange={(e) => setSpeakerId(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <span className="block font-medium text-slate-900 dark:text-slate-100">
                  {t.newPage.advancedVerification}
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  {uiLanguage === 'ta'
                    ? 'விடுபட்ட நேர இடைவெளிகளைக் கண்டறிந்து மறுபரிசீலனை செய்யும்'
                    : 'Gap detection, dual-pass alignment & missed-speech recovery'}
                </span>
              </div>
              <input
                type="checkbox"
                checked={advancedVerification}
                onChange={(e) => setAdvancedVerification(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
            </label>
          </div>

          {/* GCE Advanced Level Educational Video Processing Mode */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <label className="flex items-start justify-between gap-3 cursor-pointer text-sm">
              <div className="flex items-start gap-2">
                <GraduationCap className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="block font-medium text-slate-900 dark:text-slate-100">
                    {uiLanguage === 'ta'
                      ? 'கல்வி வீடியோ முறை (GCE A/L)'
                      : 'Educational Mode (GCE A/L)'}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {uiLanguage === 'ta'
                      ? 'சூத்திரங்கள், சமன்பாடுகள் மற்றும் இலங்கை தமிழ் கலைச்சொற்களைப் பாதுகாக்கும்'
                      : 'Preserves full equations, formulas, SI units & Sri Lankan Tamil terms'}
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={educationalEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setEducationalEnabled(checked);
                  if (checked) setTamilStyle('sri_lankan');
                }}
                className="mt-1 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
            </label>

            {educationalEnabled && (
              <div>
                <label
                  htmlFor="educational-subject-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {uiLanguage === 'ta' ? 'உயர்தரப் பாடம்' : 'GCE A/L Subject'}
                </label>
                <select
                  id="educational-subject-select"
                  value={educationalSubject}
                  onChange={(e) => setEducationalSubject(e.target.value as EducationalSubject)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  {(Object.keys(EDUCATIONAL_SUBJECTS) as EducationalSubject[]).map((key) => {
                    const subj = EDUCATIONAL_SUBJECTS[key];
                    return (
                      <option key={key} value={key}>
                        {subj.labelEn} ({subj.labelTa})
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          {/* Processing Mode Selector (Smart Mode Default) */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <label
              htmlFor="processing-mode-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {uiLanguage === 'ta' ? 'செயலாக்க முறை (வேகம் vs துல்லியம்)' : 'Processing Mode'}
            </label>
            <select
              id="processing-mode-select"
              value={processingMode}
              onChange={(e) => setProcessingMode(e.target.value as ProcessingMode)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="fast">Fast Mode — Low-Latency Parallel Full Transcription</option>
              <option value="smart">Smart Mode (Default) — Parallel + Adaptive Verification</option>
              <option value="maximum_accuracy">Maximum Accuracy Mode — Full 6-Pass Dual-Track</option>
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {processingMode === 'fast'
                ? uiLanguage === 'ta'
                  ? 'குறைந்த தாமத Gemini Flash + இணைச் செயலாக்கம்; முழுப் பேச்சும் சுருக்கமின்றிப் பாதுகாக்கப்படும்.'
                  : 'Low-latency Gemini Flash + parallel chunks; reprocesses only unclear segments with zero summarization.'
                : processingMode === 'maximum_accuracy'
                  ? uiLanguage === 'ta'
                    ? 'மூல & சுத்தமான ஆடியோ ஒப்பீட்டுடன் முழு 6-நிலை சரிபார்ப்பு.'
                    : 'Full 6-pass dual-track pipeline comparing original vs cleaned audio and recovering missed speech.'
                  : uiLanguage === 'ta'
                    ? 'இணைப் பேச்சு மொழிபெயர்ப்பு + தேவையான பகுதிகளுக்கு மட்டும் தழுவல் சரிபார்ப்பு (இயல்பு).'
                    : 'Parallel full transcription with adaptive segment-level verification and Tamil passthrough.'}
            </p>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <label
              htmlFor="tamil-style-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {t.newPage.tamilStyle}
            </label>
            <select
              id="tamil-style-select"
              value={tamilStyle}
              onChange={(e) => setTamilStyle(e.target.value as TamilStyle)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="standard">Standard Tamil (பொதுத் தமிழ்)</option>
              <option value="sri_lankan">Sri Lankan Tamil (இலங்கைத் தமிழ்)</option>
              <option value="academic">Formal Academic Tamil (கல்வித் தமிழ்)</option>
            </select>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
            <p>
              {uiLanguage === 'ta'
                ? 'மூல மொழி: தானியங்கி கண்டறிதல் (பன்மொழி ஆதரவு)'
                : 'Source language: Automatic detection (multilingual)'}
            </p>
            <p>
              {uiLanguage === 'ta'
                ? 'வெளியீட்டு மொழி: தமிழ் (சுருக்கமில்லாத முழு உரை)'
                : 'Output language: Complete Tamil (zero summarization)'}
            </p>
          </div>

          <button
            type="button"
            onClick={handleStartJob}
            disabled={starting || (activeJob !== null && activeJob.can_cancel)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
          >
            {starting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>{uiLanguage === 'ta' ? 'தொடங்குகிறது...' : 'Starting Pipeline...'}</span>
              </>
            ) : activeTab === 'youtube' ? (
              <span>Analyze with Gemini</span>
            ) : (
              <span>{t.actions.startTranslation}</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
