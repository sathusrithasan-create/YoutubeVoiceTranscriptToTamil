import { useEffect, useRef, useState } from 'react';
import { GraduationCap, Info, Mic, MonitorSpeaker, Pause, Play, Save, Square } from 'lucide-react';
import type {
  BilingualError,
  EducationalSubject,
  LiveSubtitleEntry,
  UILanguage,
  UserSettings,
} from '../types';
import { UI_COPY } from '../i18n/translations';
import { authFetch, getFreshIdToken } from '../lib/firebase';
import { EDUCATIONAL_SUBJECTS, formatTimestamp } from '../utils/transcriptUtils';
import { BilingualErrorBanner } from '../components/BilingualErrorBanner';

interface LiveTranslationPageProps {
  settings: UserSettings;
  uiLanguage: UILanguage;
  initialSourceMode?: 'mic' | 'tab';
  initialTitle?: string;
  onSavedToHistory: (translationId: string) => void;
}

type LiveStatus = 'idle' | 'connecting' | 'listening' | 'paused' | 'stopped';
type CaptureTransport = 'chunked' | 'websocket';

function floatTo16BitPcmBase64(float32Array: Float32Array): string {
  const int16 = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function LiveTranslationPage({
  settings,
  uiLanguage,
  initialSourceMode,
  initialTitle,
  onSavedToHistory,
}: LiveTranslationPageProps) {
  const t = UI_COPY[uiLanguage];
  const [sourceMode, setSourceMode] = useState<'mic' | 'tab'>(initialSourceMode || 'tab');
  const [transport, setTransport] = useState<CaptureTransport>('chunked');
  const [status, setStatus] = useState<LiveStatus>('idle');
  const [sessionTitle, setSessionTitle] = useState(initialTitle || '');
  const [entries, setEntries] = useState<LiveSubtitleEntry[]>([]);
  const [interimText, setInterimText] = useState('');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [chunksProcessed, setChunksProcessed] = useState(0);
  const [removeMusic, setRemoveMusic] = useState(true);
  const [educationalEnabled, setEducationalEnabled] = useState(false);
  const [educationalSubject, setEducationalSubject] = useState<EducationalSubject>('physics');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<BilingualError | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunkTimerRef = useRef<number | null>(null);
  const chunkQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const statusRef = useRef<LiveStatus>('idle');
  const elapsedRef = useRef<number>(0);
  const tamilScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (initialSourceMode) setSourceMode(initialSourceMode);
    if (initialTitle) setSessionTitle(initialTitle);
  }, [initialSourceMode, initialTitle]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // Auto-scroll live subtitle feed
  useEffect(() => {
    if (tamilScrollRef.current) {
      tamilScrollRef.current.scrollTop = tamilScrollRef.current.scrollHeight;
    }
  }, [entries, interimText]);

  // Session elapsed clock
  useEffect(() => {
    if (status !== 'listening') return;
    const timer = window.setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSec(elapsedRef.current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  // Draw resting or live waveform canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(240, rect.width);
      const height = 84;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.scale(dpr, dpr);

      ctx.clearRect(0, 0, width, height);
      const isDark = document.documentElement.classList.contains('dark');

      if (analyserRef.current && statusRef.current === 'listening') {
        const bufferLen = analyserRef.current.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLen);
        analyserRef.current.getByteTimeDomainData(dataArray);

        ctx.lineWidth = 2;
        ctx.strokeStyle = '#0891B2';
        ctx.beginPath();
        const sliceWidth = width / bufferLen;
        let x = 0;
        for (let i = 0; i < bufferLen; i++) {
          const v = dataArray[i] / 128.0;
          const y = (v * height) / 2;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          x += sliceWidth;
        }
        ctx.lineTo(width, height / 2);
        ctx.stroke();
        rafRef.current = requestAnimationFrame(draw);
      } else {
        ctx.strokeStyle = isDark ? '#334155' : '#CBD5E1';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();
      }
    };

    draw();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [status]);

  const cleanupCapture = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (chunkTimerRef.current) {
      window.clearInterval(chunkTimerRef.current);
      chunkTimerRef.current = null;
    }
    if (recorderRef.current) {
      try {
        if (recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      recorderRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
  };

  useEffect(() => cleanupCapture, []);

  const uploadAudioChunkSequentially = (blob: Blob, offsetSec: number, durationSec: number) => {
    chunkQueueRef.current = chunkQueueRef.current.then(async () => {
      if (blob.size < 1024) return;
      setInterimText(
        uiLanguage === 'ta'
          ? 'ஆடியோ பகுதி தமிழில் மாற்றப்படுகிறது...'
          : 'Processing captured audio chunk...',
      );

      try {
        const formData = new FormData();
        formData.append('audio', blob, `chunk_${Math.round(offsetSec)}.webm`);
        formData.append('offset_sec', String(offsetSec));
        formData.append('duration_sec', String(durationSec));
        formData.append('remove_background_music', String(removeMusic));
        formData.append('reduce_noise', 'true');
        formData.append('tamil_style', settings.tamil_style);
        if (educationalEnabled) {
          formData.append(
            'educational_mode',
            JSON.stringify({ enabled: true, subject: educationalSubject }),
          );
        }

        const res = await authFetch('/api/live/chunk', {
          method: 'POST',
          body: formData,
        });
        const data = await res.json();
        setChunksProcessed((n) => n + 1);

        if (!res.ok) {
          setError(data.error);
          setInterimText('');
          return;
        }

        if (typeof data.latency_ms === 'number') {
          setLatencyMs(data.latency_ms);
        }
        setInterimText('');

        if (data.speech_detected && data.entry) {
          setEntries((prev) => {
            if (prev.some((e) => e.id === data.entry.id)) return prev;
            return [...prev, data.entry as LiveSubtitleEntry];
          });
        }
      } catch {
        setInterimText('');
      }
    });
  };

  const startChunkedRecorderCycle = (audioOnlyStream: MediaStream) => {
    const CHUNK_MS = 6000;
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

    const recordOneSlice = () => {
      if (statusRef.current !== 'listening' || !mediaStreamRef.current) return;
      const sliceStartSec = elapsedRef.current;
      const chunks: BlobPart[] = [];
      const recorder = mimeType
        ? new MediaRecorder(audioOnlyStream, { mimeType })
        : new MediaRecorder(audioOnlyStream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
          uploadAudioChunkSequentially(blob, sliceStartSec, CHUNK_MS / 1000);
        }
      };

      recorder.start();
      window.setTimeout(() => {
        if (recorder.state === 'recording') {
          recorder.stop();
        }
      }, CHUNK_MS - 150);
    };

    recordOneSlice();
    chunkTimerRef.current = window.setInterval(() => {
      if (statusRef.current === 'listening') {
        recordOneSlice();
      }
    }, CHUNK_MS);
  };

  const startCapture = async () => {
    setError(null);
    setStatus('connecting');
    elapsedRef.current = 0;
    setElapsedSec(0);
    setChunksProcessed(0);
    setInterimText('');

    try {
      let stream: MediaStream;
      if (sourceMode === 'tab') {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          throw new Error('TAB_CAPTURE_UNSUPPORTED');
        }
        stream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        });
        if (stream.getAudioTracks().length === 0) {
          stream.getTracks().forEach((tr) => tr.stop());
          throw new Error('NO_TAB_AUDIO');
        }
        // Automatically stop capture if user clicks browser's "Stop sharing" button
        stream.getAudioTracks()[0].addEventListener('ended', () => {
          cleanupCapture();
          setStatus('stopped');
        });
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      }

      mediaStreamRef.current = stream;

      // Setup waveform analyser for both modes
      const audioCtx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyserRef.current = analyser;
      source.connect(analyser);

      if (transport === 'chunked') {
        const audioOnlyStream = new MediaStream(stream.getAudioTracks());
        statusRef.current = 'listening';
        setStatus('listening');
        startChunkedRecorderCycle(audioOnlyStream);
        return;
      }

      // Real-time WebSocket mode (/ws/live)
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws/live`);
      wsRef.current = ws;

      ws.onopen = async () => {
        try {
          const idToken = await getFreshIdToken();
          ws.send(JSON.stringify({ type: 'start', tamilStyle: settings.tamil_style, idToken }));
        } catch {
          ws.close();
          return;
        }
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        analyser.connect(processor);
        processor.connect(audioCtx.destination);

        processor.onaudioprocess = (ev) => {
          if (statusRef.current !== 'listening' || ws.readyState !== WebSocket.OPEN) return;
          const pcmBase64 = floatTo16BitPcmBase64(ev.inputBuffer.getChannelData(0));
          ws.send(
            JSON.stringify({
              type: 'audio',
              audio: pcmBase64,
              elapsedSec: elapsedRef.current,
            }),
          );
        };
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'status') {
            if (msg.status === 'listening') setStatus('listening');
            else if (msg.status === 'paused') setStatus('paused');
            else if (msg.status === 'stopped' || msg.status === 'closed') setStatus('stopped');
          } else if (msg.type === 'interim') {
            setInterimText(String(msg.text || ''));
            if (typeof msg.latency_ms === 'number') setLatencyMs(msg.latency_ms);
          } else if (msg.type === 'subtitle' && msg.entry) {
            setInterimText('');
            setLatencyMs(msg.entry.latency_ms ?? null);
            setEntries((prev) => {
              if (prev.some((e) => e.id === msg.entry.id)) return prev;
              return [...prev, msg.entry as LiveSubtitleEntry];
            });
          } else if (msg.type === 'error' && msg.error) {
            setError(msg.error as BilingualError);
            setStatus('stopped');
          }
        } catch {
          // ignore malformed payload
        }
      };

      ws.onerror = () => {
        setError({
          code: 'WS_ERROR',
          en: 'WebSocket connection to /ws/live failed. Try Sequential Chunked mode (/api/live/chunk) or check server status.',
          ta: '/ws/live WebSocket இணைப்பு தோல்வியடைந்தது. பகுதி செயலாக்க முறையை (/api/live/chunk) முயற்சிக்கவும்.',
          recoverable: true,
        });
        cleanupCapture();
        setStatus('idle');
      };
    } catch (err) {
      cleanupCapture();
      setStatus('idle');
      const code = err instanceof Error ? err.message : '';
      if (code === 'NO_TAB_AUDIO') {
        setError({
          code: 'NO_TAB_AUDIO',
          en: 'No audio track was shared. Enable "Share tab audio" in the browser picker.',
          ta: 'தாவல் ஆடியோ பகிரப்படவில்லை. உலாவி சாளரத்தில் "Share tab audio" என்பதைத் தேர்ந்தெடுக்கவும்.',
          recoverable: true,
        });
      } else {
        setError({
          code: 'AUDIO_PERMISSION_DENIED',
          en: 'Audio capture permission was denied or no audio device is available in this browser.',
          ta: 'ஒலிவாங்கி அல்லது தாவல் ஆடியோ அனுமதி மறுக்கப்பட்டது அல்லது ஆடியோ சாதனம் இல்லை.',
          recoverable: true,
        });
      }
    }
  };

  const togglePause = () => {
    if (transport === 'chunked') {
      if (status === 'listening') {
        statusRef.current = 'paused';
        setStatus('paused');
        if (recorderRef.current?.state === 'recording') {
          recorderRef.current.stop();
        }
      } else if (status === 'paused') {
        statusRef.current = 'listening';
        setStatus('listening');
      }
      return;
    }

    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (status === 'listening') {
      wsRef.current.send(JSON.stringify({ type: 'pause' }));
      setStatus('paused');
    } else if (status === 'paused') {
      wsRef.current.send(JSON.stringify({ type: 'resume' }));
      setStatus('listening');
    }
  };

  const stopCapture = () => {
    cleanupCapture();
    setStatus('stopped');
  };

  const handleSaveTranscript = async () => {
    if (entries.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await authFetch('/api/live/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: sessionTitle.trim() || `Live Tamil Session (${new Date().toLocaleTimeString()})`,
          entries,
          duration_seconds: elapsedSec,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error);
        return;
      }
      onSavedToHistory(data.id);
    } catch {
      setError({
        code: 'SAVE_FAILED',
        en: 'Could not save live transcript.',
        ta: 'நேரலை மொழிபெயர்ப்பை சேமிக்க முடியவில்லை.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            {t.livePage.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            {t.livePage.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono-tabular text-slate-600 dark:text-slate-300">
          <span>
            {uiLanguage === 'ta' ? 'கால அளவு' : 'Elapsed'}: {formatTimestamp(elapsedSec)}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {t.livePage.latencyLabel}:{' '}
            <strong className="text-cyan-700 dark:text-cyan-400">
              {latencyMs !== null ? `${latencyMs} ms` : '—'}
            </strong>
          </span>
        </div>
      </div>

      {error && <BilingualErrorBanner error={error} onDismiss={() => setError(null)} />}

      {/* Clear Active Audio Capture Indicator Banner */}
      {(status === 'listening' || status === 'paused') && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-medium ${
            status === 'listening'
              ? 'border-rose-300 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
              : 'border-amber-300 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                status === 'listening' ? 'bg-rose-600 animate-pulse' : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
            <span>
              {status === 'listening'
                ? sourceMode === 'tab'
                  ? 'Active Audio Capture: Shared Browser Tab Audio is being processed into Tamil'
                  : 'Active Audio Capture: Microphone audio is being processed into Tamil'
                : 'Audio Capture Paused — click Resume to continue capturing'}
            </span>
          </span>
          <span className="font-mono-tabular">
            {transport === 'chunked'
              ? `Method 3 Sequential Chunks (${chunksProcessed} sent)`
              : 'WebSocket 16kHz PCM'}
          </span>
        </div>
      )}

      {/* Browser & YouTube transparency notice */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300">
        <Info className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">{t.livePage.browserNotice}</p>
      </div>

      {/* Live Controls & Waveform */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                disabled={status === 'listening' || status === 'paused'}
                onClick={() => setSourceMode('tab')}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  sourceMode === 'tab'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <MonitorSpeaker className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.livePage.sourceTab}</span>
              </button>
              <button
                type="button"
                disabled={status === 'listening' || status === 'paused'}
                onClick={() => setSourceMode('mic')}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  sourceMode === 'mic'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.livePage.sourceMic}</span>
              </button>
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                disabled={status === 'listening' || status === 'paused'}
                onClick={() => setTransport('chunked')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  transport === 'chunked'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sequential Chunks
              </button>
              <button
                type="button"
                disabled={status === 'listening' || status === 'paused'}
                onClick={() => setTransport('websocket')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  transport === 'websocket'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Live WebSocket
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {status === 'idle' || status === 'stopped' ? (
              <button
                type="button"
                onClick={startCapture}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors whitespace-nowrap"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>{t.actions.startLive}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={togglePause}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {status === 'paused' ? (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>{t.actions.resume}</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-4 w-4" aria-hidden="true" />
                      <span>{t.actions.pause}</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={stopCapture}
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:bg-rose-700 whitespace-nowrap"
                >
                  <Square className="h-4 w-4" aria-hidden="true" />
                  <span>{t.actions.stop}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleSaveTranscript}
              disabled={entries.length === 0 || saving}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>{saving ? 'Saving...' : t.actions.saveTranscript}</span>
            </button>
          </div>
        </div>

        {/* Chunked Audio Processing Options (Music Removal & Educational Mode) */}
        {transport === 'chunked' && (
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={removeMusic}
                disabled={status === 'listening'}
                onChange={(e) => setRemoveMusic(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>
                {uiLanguage === 'ta'
                  ? 'பின்னணி இசை குறைப்பு (FFmpeg / Demucs)'
                  : 'Background Music Removal on captured chunks'}
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={educationalEnabled}
                disabled={status === 'listening'}
                onChange={(e) => setEducationalEnabled(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <GraduationCap className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>GCE A/L Educational Mode</span>
            </label>

            {educationalEnabled && (
              <select
                aria-label="Live educational subject"
                value={educationalSubject}
                disabled={status === 'listening'}
                onChange={(e) => setEducationalSubject(e.target.value as EducationalSubject)}
                className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 text-xs text-slate-900 dark:text-slate-100"
              >
                {(Object.keys(EDUCATIONAL_SUBJECTS) as EducationalSubject[]).map((key) => (
                  <option key={key} value={key}>
                    {EDUCATIONAL_SUBJECTS[key].labelEn}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
            <span className="flex items-center gap-2">
              {status === 'listening' && (
                <span className="h-2 w-2 rounded-full bg-rose-500" aria-hidden="true" />
              )}
              <span>
                {status === 'listening'
                  ? transport === 'chunked'
                    ? 'Method 3 active: capturing 6s authorized audio chunks -> /api/live/chunk'
                    : 'Live WebSocket /ws/live streaming (16kHz PCM)'
                  : status === 'connecting'
                    ? 'Requesting authorized audio permission...'
                    : status === 'paused'
                      ? 'Audio capture paused'
                      : sourceMode === 'tab'
                        ? 'Ready for authorized browser tab audio capture (click Start Live Translation)'
                        : 'Ready for authorized microphone audio input'}
              </span>
            </span>
            <span className="font-mono-tabular">{entries.length} segments</span>
          </div>
          <canvas
            ref={canvasRef}
            data-testid="live-waveform-canvas"
            className="w-full h-[84px] block"
            aria-label="Live audio input waveform"
          />
        </div>

        <div className="max-w-md">
          <label htmlFor="live-session-title" className="sr-only">
            Live session title
          </label>
          <input
            id="live-session-title"
            type="text"
            value={sessionTitle}
            onChange={(e) => setSessionTitle(e.target.value)}
            placeholder={
              uiLanguage === 'ta'
                ? 'நேரலை அமர்வு தலைப்பு (சேமிக்க)...'
                : 'Optional session title for saving to history...'
            }
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
          />
        </div>
      </section>

      {/* Dual Real-Time Subtitle & Original Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[380px]">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.livePage.tamilStream}
            </h2>
            <span className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">தமிழ்</span>
          </div>
          <div ref={tamilScrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
            {entries.length === 0 && !interimText ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {uiLanguage === 'ta'
                  ? 'நேரலை ஒலிப்பதிவைத் தொடங்கியவுடன் தமிழ் வசனங்கள் இங்கே தானாகத் தோன்றும்.'
                  : 'Dynamic Tamil subtitles will appear and auto-scroll here once live audio capture starts.'}
              </p>
            ) : (
              entries.map((entry) => (
                <div key={entry.id} className="space-y-1">
                  <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                    [{formatTimestamp(entry.timestamp_sec)} – {formatTimestamp(entry.end_timestamp_sec)}] ·{' '}
                    {entry.source_language} · {entry.latency_ms} ms
                  </div>
                  <p className="font-tamil text-base text-slate-900 dark:text-slate-100">
                    {entry.tamil_text}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[380px]">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.livePage.originalStream}
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">Auto-Detect</span>
          </div>
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {entries.length === 0 && !interimText ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {uiLanguage === 'ta'
                  ? 'மூல மொழியில் பேசப்படும் சொற்கள் இங்கே நேரலையில் காட்டப்படும்.'
                  : 'Recognized speech in the original spoken language will stream here.'}
              </p>
            ) : (
              <>
                {entries.map((entry) => (
                  <div key={entry.id} className="space-y-1">
                    <div className="text-[11px] font-mono-tabular text-slate-500 dark:text-slate-400">
                      [{formatTimestamp(entry.timestamp_sec)}] · {entry.source_language}
                    </div>
                    <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                      {entry.original_text}
                    </p>
                  </div>
                ))}
                {interimText && (
                  <p className="text-sm italic text-slate-500 dark:text-slate-400">
                    {interimText}...
                  </p>
                )}
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
