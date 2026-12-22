import { CheckCircle2, Info, Server, Terminal } from 'lucide-react';
import type { SystemCapabilities, UILanguage } from '../types';
import { UI_COPY } from '../i18n/translations';

interface HelpPageProps {
  capabilities: SystemCapabilities | null;
  uiLanguage: UILanguage;
}

export function HelpPage({ capabilities, uiLanguage }: HelpPageProps) {
  const t = UI_COPY[uiLanguage];

  const capabilityRows = [
    {
      label: 'FFmpeg & FFprobe Audio Engine',
      ready: Boolean(capabilities?.ffmpeg_available && capabilities?.ffprobe_available),
      detail: 'Real audio extraction, vocal-band isolation, FFT denoising, silencedetect VAD, and overlapping chunk slicing.',
    },
    {
      label: 'Local SQLite Database (10 Tables)',
      ready: Boolean(capabilities?.sqlite_active),
      detail: 'Stores users, videos, audio_files, transcripts, transcript_segments, tamil_translations, jobs, verification_reports, history, and settings.',
    },
    {
      label: 'Embedded Noto Sans Tamil PDF Font',
      ready: Boolean(capabilities?.noto_tamil_pdf_font),
      detail: 'Embeds NotoSansTamil-Regular.ttf & NotoSansTamil-Bold.ttf directly into PDF exports alongside UTF-8 DOCX/SRT/VTT/TXT/JSON.',
    },
    {
      label: 'Companion Python FastAPI Worker (Demucs / DeepFilterNet / Whisper Large V3)',
      ready: Boolean(capabilities?.python_worker_reachable),
      detail: 'Included in /docker/python-worker for dedicated GPU/CPU neural stem separation when deployed alongside Docker Compose.',
    },
  ];

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
          {t.helpPage.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t.helpPage.subtitle}</p>
      </div>

      {/* Live Environment Capabilities */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
          <Server className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <h2>Runtime Environment Verification</h2>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {capabilityRows.map((row) => (
            <div key={row.label} className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
              <div className="space-y-0.5">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{row.label}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{row.detail}</p>
              </div>
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap ${
                  row.ready
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {row.ready ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Active</span>
                  </>
                ) : (
                  <>
                    <Info className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Optional / External</span>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 6-Pass Verification Methodology */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Six-Pass Verification & Completeness Rules
        </h2>
        <ol className="list-decimal list-inside space-y-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Pass 1 (Original Audio):</strong>{' '}
            Baseline verbatim speech recognition on unmodified 16kHz PCM audio so quiet speakers are never dropped.
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Pass 2 (Cleaned Speech):</strong>{' '}
            Second recognition pass after FFmpeg vocal isolation & FFT denoising (or Demucs/DeepFilterNet in the Python worker).
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Pass 3 (Semantic & Timestamp Alignment):</strong>{' '}
            Aligns both passes, detects missing words/numbers/names, and removes only chunk-boundary duplicates while preserving genuine spoken repetitions.
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Pass 4 (Reprocessing):</strong>{' '}
            Reconciles conflicting or low-confidence windows from both audio versions; marks truly unintelligible segments explicitly as{' '}
            <span className="font-tamil font-semibold">[தெளிவற்ற பேச்சு]</span>.
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Pass 5 (1-to-1 Tamil Translation):</strong>{' '}
            Translates every spoken segment completely with zero summarization, keeping English technical terms in brackets where helpful.
          </li>
          <li>
            <strong className="text-slate-900 dark:text-slate-100">Pass 6 (Honest Coverage Report):</strong>{' '}
            Reports total duration, detected speech duration, translated segment count, and speech coverage % without fabricating accuracy scores.
          </li>
        </ol>
      </section>

      {/* Localhost, Python Worker & Docker Commands */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
          <Terminal className="h-4 w-4 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
          <h2>Localhost, Python Demucs/Whisper Worker & Docker Setup</h2>
        </div>

        <pre className="rounded-lg bg-slate-950 text-slate-100 p-4 text-xs font-mono overflow-x-auto leading-6">
{`# 1. Run Full-Stack Node/Express + React + SQLite + FFmpeg locally
npm install
npm run dev

# 2. Optional: Run the Companion Python FastAPI Worker (Demucs + DeepFilterNet + Silero VAD + Faster-Whisper)
cd docker/python-worker
python -m venv .venv
source .venv/bin/activate   # On Windows: .venv\\Scripts\\activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000

# 3. Full Docker Compose Stack (Web + Python Worker)
docker compose up --build`}
        </pre>
      </section>
    </div>
  );
}
