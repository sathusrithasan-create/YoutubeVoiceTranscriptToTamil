-- Tamil Voice AI — Supabase PostgreSQL Initial Schema
-- Run this in your Supabase Dashboard -> SQL Editor (or via `npm run db:push:supabase`).
-- Safe to run multiple times (idempotent).

CREATE TABLE IF NOT EXISTS public.users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  email TEXT NOT NULL,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.videos (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_url TEXT,
  youtube_id TEXT,
  original_filename TEXT,
  duration_seconds DOUBLE PRECISION NOT NULL DEFAULT 0,
  primary_language TEXT NOT NULL DEFAULT 'Auto-Detect',
  source_languages_json TEXT NOT NULL DEFAULT '[]',
  tamil_style TEXT NOT NULL DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_videos_user_created
  ON public.videos (user_id, created_at);

CREATE TABLE IF NOT EXISTS public.audio_files (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  original_path TEXT,
  cleaned_path TEXT,
  sample_rate INTEGER,
  channels INTEGER,
  codec TEXT,
  noise_reduction_applied BOOLEAN NOT NULL DEFAULT FALSE,
  music_removal_applied BOOLEAN NOT NULL DEFAULT FALSE,
  processing_engine TEXT NOT NULL DEFAULT 'FFmpeg DSP',
  original_waveform_json TEXT NOT NULL DEFAULT '[]',
  cleaned_waveform_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.transcripts (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  pass_type TEXT NOT NULL DEFAULT 'merged',
  detected_languages_json TEXT NOT NULL DEFAULT '[]',
  raw_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.transcript_segments (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  segment_id INTEGER NOT NULL,
  start_time DOUBLE PRECISION NOT NULL,
  end_time DOUBLE PRECISION NOT NULL,
  speaker_id TEXT NOT NULL DEFAULT 'Speaker 1',
  source_language TEXT NOT NULL DEFAULT 'English',
  original_text TEXT NOT NULL,
  confidence DOUBLE PRECISION,
  verification_status TEXT NOT NULL DEFAULT 'verified',
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_segments_video_seg
  ON public.transcript_segments (video_id, segment_id);

CREATE TABLE IF NOT EXISTS public.tamil_translations (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  segment_id INTEGER NOT NULL,
  tamil_text TEXT NOT NULL,
  tamil_style TEXT NOT NULL DEFAULT 'standard',
  edited_by_user BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tamil_video_seg
  ON public.tamil_translations (video_id, segment_id);

CREATE TABLE IF NOT EXISTS public.translation_jobs (
  job_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  video_id TEXT,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  current_stage_label TEXT NOT NULL,
  current_stage_label_ta TEXT NOT NULL,
  chunks_total INTEGER NOT NULL DEFAULT 1,
  chunks_completed INTEGER NOT NULL DEFAULT 0,
  pass_number INTEGER NOT NULL DEFAULT 0,
  checkpoint_json TEXT,
  error_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_user_updated
  ON public.translation_jobs (user_id, updated_at);

CREATE TABLE IF NOT EXISTS public.verification_reports (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL UNIQUE REFERENCES public.videos(id) ON DELETE CASCADE,
  total_audio_duration DOUBLE PRECISION NOT NULL,
  processed_audio_duration DOUBLE PRECISION NOT NULL,
  detected_speech_duration DOUBLE PRECISION NOT NULL,
  total_segments INTEGER NOT NULL,
  translated_segment_count INTEGER NOT NULL,
  untranslated_segment_count INTEGER NOT NULL,
  unclear_speech_segments INTEGER NOT NULL,
  reprocessed_segments INTEGER NOT NULL DEFAULT 0,
  duplicate_segments_removed INTEGER NOT NULL DEFAULT 0,
  speech_coverage_percentage DOUBLE PRECISION NOT NULL,
  verification_status TEXT NOT NULL,
  accuracy_disclaimer TEXT NOT NULL,
  passes_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.translation_history (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL UNIQUE REFERENCES public.videos(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  last_opened_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_settings (
  user_id INTEGER PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Enable Row Level Security (RLS) on all tables.
-- By default with RLS enabled and no public policies, direct anonymous PostgREST
-- requests using the browser anon key are denied, while the authenticated Express
-- backend (PostgreSQL role / service role) retains controlled server-side access.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audio_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transcript_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tamil_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.translation_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
