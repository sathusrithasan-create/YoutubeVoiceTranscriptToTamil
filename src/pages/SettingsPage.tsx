import { useCallback, useEffect, useState } from 'react';
import { Activity, Check, Moon, RefreshCw, Sun, Trash2 } from 'lucide-react';
import type {
  AudioQuality,
  DiagnosticsReport,
  DiagnosticStatus,
  ProcessingMode,
  SystemCapabilities,
  TamilStyle,
  ThemeMode,
  UILanguage,
  UserSettings,
} from '../types';
import { UI_COPY } from '../i18n/translations';
import { authFetch } from '../lib/firebase';
import { clearIdbCache } from '../utils/indexedDbCache';

interface SettingsPageProps {
  settings: UserSettings;
  capabilities: SystemCapabilities | null;
  uiLanguage: UILanguage;
  onSaveSettings: (next: Partial<UserSettings>) => Promise<void>;
}

const STATUS_STYLE: Record<DiagnosticStatus, string> = {
  Connected: 'text-emerald-700 dark:text-emerald-400',
  'Configuration Required': 'text-amber-700 dark:text-amber-400',
  Unavailable: 'text-slate-500 dark:text-slate-400',
  Failed: 'text-rose-700 dark:text-rose-400',
};

export function SettingsPage({
  settings,
  capabilities,
  uiLanguage,
  onSaveSettings,
}: SettingsPageProps) {
  const t = UI_COPY[uiLanguage];
  const [draft, setDraft] = useState<UserSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsReport | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);

  const loadDiagnostics = useCallback(async (forceRefresh = false) => {
    setLoadingDiag(true);
    try {
      const res = await authFetch(forceRefresh ? '/api/diagnostics?refresh=1' : '/api/diagnostics');
      if (res.ok) {
        setDiagnostics((await res.json()) as DiagnosticsReport);
      }
    } catch {
      // show offline fallback honestly
      setDiagnostics({
        checked_at: new Date().toISOString(),
        overall_status: 'degraded',
        items: [
          {
            id: 'backend_server',
            label: 'Backend Server',
            label_ta: 'பின்புல சேவையகம்',
            status: 'Failed',
            detail: 'Could not reach /api/diagnostics on the backend server.',
          },
        ],
      });
    } finally {
      setLoadingDiag(false);
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics(false);
  }, [loadDiagnostics]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedBanner(null);
    try {
      await onSaveSettings(draft);
      setSavedBanner(t.settingsPage.savedNotice);
      void loadDiagnostics(true);
      window.setTimeout(() => setSavedBanner(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    await clearIdbCache();
    setSavedBanner('Browser IndexedDB offline cache cleared.');
    window.setTimeout(() => setSavedBanner(null), 3000);
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-4xl">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
          {t.settingsPage.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t.settingsPage.subtitle}</p>
      </div>

      {savedBanner && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2"
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          <span>{savedBanner}</span>
        </div>
      )}

      {/* AI & Model Configuration (Server-managed credentials — no API key inputs) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {uiLanguage === 'ta' ? 'AI பேச்சு மற்றும் மொழிபெயர்ப்பு மாதிரிகள்' : 'AI Speech & Translation Models'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {uiLanguage === 'ta'
              ? 'Gemini API விசை சேவையகச் சூழலில் பாதுகாப்பாக நிர்வகிக்கப்படுகிறது.'
              : 'Server-side Gemini credentials are managed securely through environment secrets and are never exposed to the browser.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="stt-model"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {uiLanguage === 'ta' ? 'பேச்சு அறிதல் மாதிரி' : 'Speech Recognition Engine'}
            </label>
            <select
              id="stt-model"
              value={draft.stt_model}
              onChange={(e) =>
                setDraft({ ...draft, stt_model: e.target.value as UserSettings['stt_model'] })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="gemini-3.5-transcribe">Gemini 3.5 Transcribe (Recommended Server STT)</option>
              <option value="gemini-helium">Gemini Helium Multimodal Audio</option>
              <option value="whisper-large-v3-worker">Faster-Whisper Large V3 (Python Worker)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="translation-model"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {uiLanguage === 'ta' ? 'தமிழ் மொழிபெயர்ப்பு மாதிரி' : 'Tamil Translation & Verification Model'}
            </label>
            <select
              id="translation-model"
              value={draft.translation_model}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  translation_model: e.target.value as UserSettings['translation_model'],
                })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="gemini-helium">Gemini Helium (Complete Multilingual Tamil)</option>
              <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite (High Throughput)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-tamil-style"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {uiLanguage === 'ta' ? 'இயல்பு தமிழ் நடை' : 'Default Tamil Translation Style'}
            </label>
            <select
              id="settings-tamil-style"
              value={draft.tamil_style}
              onChange={(e) => setDraft({ ...draft, tamil_style: e.target.value as TamilStyle })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="standard">Standard Tamil (பொதுத் தமிழ்)</option>
              <option value="sri_lankan">Sri Lankan Tamil (இலங்கைத் தமிழ்)</option>
              <option value="academic">Formal Academic Tamil (கல்வித் தமிழ்)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="settings-audio-quality"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {uiLanguage === 'ta' ? 'ஆடியோ செயலாக்கத் தரம்' : 'Audio Processing Quality (FFmpeg DSP / Demucs)'}
            </label>
            <select
              id="settings-audio-quality"
              value={draft.audio_quality}
              onChange={(e) => setDraft({ ...draft, audio_quality: e.target.value as AudioQuality })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="fast">Fast (Light FFT Denoise)</option>
              <option value="balanced">Balanced (Vocal Band + Adaptive FFT)</option>
              <option value="studio">Studio (Deep Noise Attenuation + SpeechNorm)</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="settings-processing-mode"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              {uiLanguage === 'ta'
                ? 'இயல்பு செயலாக்க முறை (வேகம் vs துல்லியம்)'
                : 'Default Processing Mode (Speed vs Verification Depth)'}
            </label>
            <select
              id="settings-processing-mode"
              value={draft.default_processing_mode || 'smart'}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  default_processing_mode: e.target.value as ProcessingMode,
                })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
            >
              <option value="fast">Fast Mode — Low-latency parallel single-pass full transcription</option>
              <option value="smart">Smart Mode (Default) — Parallel transcription + adaptive segment verification</option>
              <option value="maximum_accuracy">Maximum Accuracy Mode — Full 6-pass dual-track original vs cleaned audio verification</option>
            </select>
          </div>
        </div>
      </section>

      {/* Appearance & Interface Language */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {uiLanguage === 'ta' ? 'தோற்றம் மற்றும் இடைமுக மொழி' : 'Appearance & Interface Language'}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              {uiLanguage === 'ta' ? 'வண்ணத் தீம்' : 'Color Theme'}
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {(['light', 'dark'] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    const next = { ...draft, theme: mode };
                    setDraft(next);
                    void onSaveSettings({ theme: mode });
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold capitalize transition-colors ${
                    draft.theme === mode
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {mode === 'light' ? (
                    <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{mode}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Interface Language
            </span>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                onClick={() => {
                  setDraft({ ...draft, ui_language: 'en' });
                  void onSaveSettings({ ui_language: 'en' });
                }}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                  draft.ui_language === 'en'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft({ ...draft, ui_language: 'ta' });
                  void onSaveSettings({ ui_language: 'ta' });
                }}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors font-tamil ${
                  draft.ui_language === 'ta'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                தமிழ்
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Long Video Chunking, Retention & Optional Python Worker */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {uiLanguage === 'ta' ? 'நீண்ட வீடியோ, சேமிப்பகம் & Python சேவையகம்' : 'Long-Video Chunking, Storage & Python Worker'}
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="chunk-duration"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Chunk Duration (seconds)
            </label>
            <input
              id="chunk-duration"
              type="number"
              min={20}
              max={180}
              value={draft.chunk_duration_seconds}
              onChange={(e) =>
                setDraft({ ...draft, chunk_duration_seconds: Number(e.target.value) || 60 })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="chunk-overlap"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Chunk Overlap (seconds)
            </label>
            <input
              id="chunk-overlap"
              type="number"
              min={0}
              max={15}
              value={draft.chunk_overlap_seconds}
              onChange={(e) =>
                setDraft({ ...draft, chunk_overlap_seconds: Number(e.target.value) || 5 })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="retention-hours"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Temp Audio Retention (hours)
            </label>
            <input
              id="retention-hours"
              type="number"
              min={1}
              max={720}
              value={draft.retention_hours}
              onChange={(e) => setDraft({ ...draft, retention_hours: Number(e.target.value) || 24 })}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="python-worker-url"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
          >
            Optional Python FastAPI Worker URL (Demucs + DeepFilterNet + Faster-Whisper)
          </label>
          <input
            id="python-worker-url"
            type="url"
            value={draft.python_worker_url}
            onChange={(e) => setDraft({ ...draft, python_worker_url: e.target.value })}
            placeholder="http://localhost:8000"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
          />
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            IndexedDB browser cache{' '}
            {draft.enable_indexeddb_cache ? 'enabled' : 'disabled'} · Max upload:{' '}
            {capabilities?.max_upload_mb ?? 250} MB
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.enable_indexeddb_cache}
              onChange={(e) => setDraft({ ...draft, enable_indexeddb_cache: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600"
            />
            <span>Cache transcripts locally in browser IndexedDB for offline review</span>
          </label>

          <button
            type="button"
            onClick={handleClearCache}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Clear Browser Cache</span>
          </button>
        </div>
      </section>

      <div className="flex items-center justify-end">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50 transition-colors"
        >
          {saving ? 'Saving...' : t.actions.save}
        </button>
      </div>

      {/* Live Backend Diagnostics Section (all 9 subsystems checked honestly) */}
      <section
        aria-label="Backend diagnostics"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {uiLanguage === 'ta' ? 'பின்புல அமைப்பு நிலை (Backend Diagnostics)' : 'Backend Diagnostics'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {diagnostics
                  ? `Last verified: ${new Date(diagnostics.checked_at).toLocaleTimeString()}`
                  : 'Running live backend & audio checks...'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadDiagnostics(true)}
            disabled={loadingDiag}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingDiag ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loadingDiag ? 'Checking...' : 'Re-run Diagnostics'}</span>
          </button>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
          {(diagnostics?.items ?? []).map((item) => (
            <div
              key={item.id}
              className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-1.5 text-xs"
            >
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  {uiLanguage === 'ta' ? item.label_ta : item.label}
                </p>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  {item.detail}
                </p>
              </div>
              <span className={`font-semibold shrink-0 ${STATUS_STYLE[item.status]}`}>
                {item.status}
              </span>
            </div>
          ))}
        </div>
      </section>
    </form>
  );
}
