import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Volume2 } from 'lucide-react';
import type { AudioArtifacts, UILanguage } from '../types';
import { authFetch, downloadAuthenticatedFile } from '../lib/firebase';
import { formatTimestamp } from '../utils/transcriptUtils';

interface WaveformPlayerProps {
  translationId: string;
  artifacts: AudioArtifacts;
  durationSeconds: number;
  seekTrigger: { seconds: number; nonce: number } | null;
  onTimeUpdate?: (seconds: number) => void;
  uiLanguage: UILanguage;
}

export function WaveformPlayer({
  translationId,
  artifacts,
  durationSeconds,
  seekTrigger,
  onTimeUpdate,
  uiLanguage,
}: WaveformPlayerProps) {
  const [track, setTrack] = useState<'cleaned' | 'original'>(
    artifacts.has_cleaned_audio ? 'cleaned' : 'original',
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationSeconds || 0);
  const [audioObjectUrl, setAudioObjectUrl] = useState<string | undefined>(undefined);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const hasPlayableAudio =
    track === 'cleaned' ? artifacts.has_cleaned_audio : artifacts.has_original_audio;

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (!hasPlayableAudio) {
      setAudioObjectUrl(undefined);
      return;
    }
    void (async () => {
      try {
        const res = await authFetch(`/api/media/${translationId}/${track}`);
        if (!res.ok || !active) return;
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setAudioObjectUrl(createdUrl);
      } catch {
        if (active) setAudioObjectUrl(undefined);
      }
    })();
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [hasPlayableAudio, translationId, track]);

  const peaks = useMemo(
    () =>
      track === 'cleaned' && artifacts.cleaned_waveform.length > 0
        ? artifacts.cleaned_waveform
        : artifacts.original_waveform.length > 0
          ? artifacts.original_waveform
          : Array.from({ length: 64 }, (_, i) => 0.25 + ((i * 19) % 50) / 100),
    [track, artifacts.cleaned_waveform, artifacts.original_waveform],
  );

  // External timestamp seek from clickable transcript rows
  useEffect(() => {
    if (!seekTrigger) return;
    setCurrentTime(seekTrigger.seconds);
    if (audioRef.current && hasPlayableAudio) {
      audioRef.current.currentTime = seekTrigger.seconds;
      void audioRef.current.play().catch(() => {});
    }
  }, [seekTrigger, hasPlayableAudio]);

  // Draw crisp Canvas waveform
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(240, rect.width);
    const height = 72;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, width, height);

    const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;
    const barGap = 3;
    const barCount = peaks.length;
    const barWidth = Math.max(2, (width - barGap * (barCount - 1)) / barCount);
    const isDark = document.documentElement.classList.contains('dark');

    peaks.forEach((amp, i) => {
      const ratio = i / barCount;
      const barH = Math.max(6, amp * (height - 14));
      const x = i * (barWidth + barGap);
      const y = (height - barH) / 2;

      if (ratio <= progressRatio) {
        ctx.fillStyle = track === 'cleaned' ? '#0891B2' : '#4F46E5';
      } else {
        ctx.fillStyle = isDark ? '#334155' : '#CBD5E1';
      }

      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barH, 2);
      ctx.fill();
    });
  }, [peaks, currentTime, duration, track]);

  const togglePlay = () => {
    if (!audioRef.current || !hasPlayableAudio) return;
    if (isPlaying) {
      audioRef.current.pause();
    } else {
      void audioRef.current.play().catch(() => {});
    }
  };

  const handleCanvasSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = clickRatio * (duration || durationSeconds || 1);
    setCurrentTime(targetSec);
    onTimeUpdate?.(targetSec);
    if (audioRef.current && hasPlayableAudio) {
      audioRef.current.currentTime = targetSec;
    }
  };

  const switchTrack = (nextTrack: 'original' | 'cleaned') => {
    const prevTime = audioRef.current?.currentTime ?? currentTime;
    const wasPlaying = isPlaying;
    setTrack(nextTrack);
    setTimeout(() => {
      if (audioRef.current) {
        audioRef.current.currentTime = prevTime;
        if (wasPlaying) {
          void audioRef.current.play().catch(() => {});
        }
      }
    }, 60);
  };

  const audioSrc = hasPlayableAudio ? audioObjectUrl : undefined;

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <Volume2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <span>{uiLanguage === 'ta' ? 'ஆடியோ ஒப்பீட்டு பிளேயர்' : 'Audio A/B Verification Player'}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
            <button
              type="button"
              onClick={() => switchTrack('original')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                track === 'original'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {uiLanguage === 'ta' ? 'மூல ஆடியோ' : 'Original Audio'}
            </button>
            <button
              type="button"
              onClick={() => switchTrack('cleaned')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                track === 'cleaned'
                  ? 'bg-white dark:bg-slate-700 text-cyan-700 dark:text-cyan-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {uiLanguage === 'ta' ? 'சுத்திகரிக்கப்பட்ட பேச்சு' : 'Cleaned Speech'}
            </button>
          </div>

          {artifacts.has_cleaned_audio && (
            <button
              type="button"
              onClick={() =>
                void downloadAuthenticatedFile(
                  `/api/media/${translationId}/cleaned?download=1`,
                  `${translationId}_cleaned.wav`,
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{uiLanguage === 'ta' ? 'ஆடியோ பதிவிறக்கு' : 'Download Cleaned WAV'}</span>
            </button>
          )}
        </div>
      </div>

      {hasPlayableAudio && audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDuration(d);
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            onTimeUpdate?.(t);
          }}
        />
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!hasPlayableAudio}
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <canvas
            ref={canvasRef}
            onClick={handleCanvasSeek}
            data-testid="audio-waveform-canvas"
            className="w-full h-[72px] cursor-pointer block"
            aria-label="Audio waveform scrubber"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="font-mono-tabular">
          {formatTimestamp(currentTime)} / {formatTimestamp(duration || durationSeconds)}
        </span>
        <span className="truncate">
          {artifacts.processing_engine}
          {!hasPlayableAudio &&
            (uiLanguage === 'ta'
              ? ' · உரை/வசன இறக்குமதி (ஆடியோ கோப்பு இல்லை)'
              : ' · Transcript/Subtitle record (upload audio/video for A/B audio playback)')}
        </span>
      </div>
    </div>
  );
}
