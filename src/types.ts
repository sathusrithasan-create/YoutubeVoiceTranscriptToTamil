export type PageId =
  | 'dashboard'
  | 'new-translation'
  | 'live-translation'
  | 'results'
  | 'history'
  | 'settings'
  | 'help';

export type UILanguage = 'en' | 'ta';
export type ThemeMode = 'light' | 'dark';
export type TamilStyle = 'standard' | 'sri_lankan' | 'academic';
export type AudioQuality = 'fast' | 'balanced' | 'studio';
export type ProcessingMode = 'fast' | 'smart' | 'maximum_accuracy';

export type DisplayMode =
  | 'side-by-side'
  | 'tamil-only'
  | 'original-only'
  | 'timestamp'
  | 'speaker'
  | 'paragraph'
  | 'subtitle';

export type VerificationStatus =
  | 'verified'
  | 'unclear_speech'
  | 'reprocessed'
  | 'needs_review'
  | 'untranslated';

export type ProcessingMethodId =
  | 'method_1_gemini_youtube'
  | 'method_2_captions'
  | 'method_3_tab_capture'
  | 'method_4_local_upload';

export type EducationalSubject =
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'mathematics'
  | 'sft'
  | 'ict'
  | 'et';

export interface EducationalModeConfig {
  enabled: boolean;
  subject: EducationalSubject;
}

export interface ProcessingMethodInfo {
  id: ProcessingMethodId;
  order: 1 | 2 | 3 | 4;
  label: string;
  label_ta: string;
  available: boolean;
  recommended: boolean;
  music_removal_mode: 'raw_audio_separation' | 'speech_distinguished_only' | 'not_applicable';
  description: string;
  description_ta: string;
}

export type JobStatus =
  | 'queued'
  | 'analyzing_youtube'
  | 'extracting_audio'
  | 'separating_music'
  | 'transcribing_original'
  | 'transcribing_cleaned'
  | 'comparing_transcripts'
  | 'reprocessing_unclear'
  | 'translating_tamil'
  | 'verifying_translation'
  | 'completed'
  | 'paused'
  | 'cancelled'
  | 'failed';

export interface BilingualError {
  code: string;
  en: string;
  ta: string;
  recoverable?: boolean;
  suggestion?: string;
}

export interface TranscriptSegment {
  segment_id: number;
  start_time: number; // seconds
  end_time: number; // seconds
  speaker_id: string;
  source_language: string;
  original_text: string;
  tamil_text: string;
  confidence: number | null; // null if model does not emit numeric confidence
  verification_status: VerificationStatus;
  notes?: string;
}

export interface VerificationPassDetail {
  pass_number: number;
  name: string;
  status: 'completed' | 'skipped' | 'warning' | 'failed';
  summary: string;
  findings: string[];
}

export interface VerificationReport {
  total_audio_duration: number;
  processed_audio_duration: number;
  detected_speech_duration: number;
  total_segments: number;
  translated_segment_count: number;
  untranslated_segment_count: number;
  unclear_speech_segments: number;
  reprocessed_segments: number;
  duplicate_segments_removed: number;
  speech_coverage_percentage: number;
  verification_status: 'verified' | 'partial' | 'needs_review';
  accuracy_disclaimer: string;
  passes: VerificationPassDetail[];
}

export interface AudioArtifacts {
  has_original_audio: boolean;
  has_cleaned_audio: boolean;
  original_waveform: number[];
  cleaned_waveform: number[];
  sample_rate?: number;
  channels?: number;
  codec?: string;
  noise_reduction_applied: boolean;
  music_removal_applied: boolean;
  processing_engine: string;
}

export interface TranslationRecord {
  id: string;
  title: string;
  source_type: 'youtube' | 'video_upload' | 'audio_upload' | 'subtitle_import' | 'live_capture';
  source_url: string | null;
  youtube_id: string | null;
  original_filename: string | null;
  source_languages: string[];
  primary_language: string;
  duration_seconds: number;
  status: JobStatus;
  created_at: string;
  updated_at: string;
  tamil_style: TamilStyle;
  segments: TranscriptSegment[];
  verification_report: VerificationReport;
  audio_artifacts: AudioArtifacts;
}

export interface JobPerformanceMetrics {
  processing_mode: ProcessingMode;
  total_duration_seconds: number;
  processed_duration_seconds: number;
  remaining_duration_seconds: number;
  completed_segments: number;
  pending_segments: number;
  processing_speed_x: number | null;
  elapsed_seconds: number;
  estimated_remaining_seconds: number | null;
  time_to_first_segment_ms: number | null;
  api_requests_count: number;
  api_status: 'idle' | 'active' | 'rate_limited' | 'error' | 'completed';
  compute_mode: string;
  cache_hits: number;
  stage_timings_ms?: Record<string, number>;
}

export interface TranslationJob {
  job_id: string;
  translation_id: string | null;
  title: string;
  source_type: TranslationRecord['source_type'];
  processing_method?: ProcessingMethodId;
  processing_mode?: ProcessingMode;
  educational_mode?: EducationalModeConfig;
  status: JobStatus;
  progress: number; // 0-100
  current_stage_label: string;
  current_stage_label_ta: string;
  chunks_total: number;
  chunks_completed: number;
  pass_number: number;
  error: BilingualError | null;
  created_at: string;
  updated_at: string;
  can_pause: boolean;
  can_cancel: boolean;
  partial_segments?: TranscriptSegment[];
  is_partial?: boolean;
  metrics?: JobPerformanceMetrics;
}

export interface UserSettings {
  stt_model: 'gemini-3.5-transcribe' | 'gemini-helium' | 'whisper-large-v3-worker';
  translation_model: 'gemini-helium' | 'gemini-3.5-flash-lite';
  default_processing_mode: ProcessingMode;
  tamil_style: TamilStyle;
  audio_quality: AudioQuality;
  theme: ThemeMode;
  ui_language: UILanguage;
  retention_hours: number;
  chunk_duration_seconds: number;
  chunk_overlap_seconds: number;
  enable_indexeddb_cache: boolean;
  python_worker_url: string;
}

export interface DashboardStats {
  total_videos: number;
  total_duration_seconds: number;
  total_segments: number;
  average_speech_coverage: number;
  active_jobs_count: number;
  languages_detected: string[];
  recent_translations: Array<{
    id: string;
    title: string;
    source_type: TranslationRecord['source_type'];
    primary_language: string;
    duration_seconds: number;
    status: JobStatus;
    created_at: string;
    speech_coverage_percentage: number;
    translated_segment_count: number;
    total_segments: number;
  }>;
  active_jobs: TranslationJob[];
}

export interface SystemCapabilities {
  ffmpeg_available: boolean;
  ffprobe_available: boolean;
  demucs_available?: boolean;
  sqlite_active: boolean;
  gemini_configured: boolean;
  python_worker_configured: boolean;
  python_worker_reachable: boolean;
  noto_tamil_pdf_font: boolean;
  max_upload_mb: number;
}

export type DiagnosticStatus =
  | 'Connected'
  | 'Unavailable'
  | 'Configuration Required'
  | 'Failed';

export interface DiagnosticItem {
  id:
    | 'backend_server'
    | 'gemini_api'
    | 'youtube_url_analysis'
    | 'ffmpeg'
    | 'demucs'
    | 'noise_reduction'
    | 'speech_recognition'
    | 'database'
    | 'export_services';
  label: string;
  label_ta: string;
  status: DiagnosticStatus;
  detail: string;
}

export interface DiagnosticsReport {
  checked_at: string;
  overall_status: 'healthy' | 'degraded';
  items: DiagnosticItem[];
}

export interface LiveSubtitleEntry {
  id: string;
  timestamp_sec: number;
  end_timestamp_sec: number;
  source_language: string;
  original_text: string;
  tamil_text: string;
  latency_ms: number;
  is_final: boolean;
}
