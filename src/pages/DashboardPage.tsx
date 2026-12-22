import { ArrowRight, FileAudio, PlusCircle, Radio, Upload } from 'lucide-react';
import type { DashboardStats, PageId, SystemCapabilities, UILanguage } from '../types';
import { UI_COPY } from '../i18n/translations';
import { formatDurationReadable } from '../utils/transcriptUtils';

interface DashboardPageProps {
  stats: DashboardStats | null;
  capabilities: SystemCapabilities | null;
  loading: boolean;
  uiLanguage: UILanguage;
  onNavigate: (page: PageId) => void;
  onOpenTranslation: (id: string) => void;
}

export function DashboardPage({
  stats,
  capabilities,
  loading,
  uiLanguage,
  onNavigate,
  onOpenTranslation,
}: DashboardPageProps) {
  const t = UI_COPY[uiLanguage];

  return (
    <div className="space-y-8">
      {/* Workspace Header Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            {t.dashboard.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('live-translation')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Radio className="h-4 w-4 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
            <span>{t.nav.liveTranslation}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('new-translation')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors whitespace-nowrap"
          >
            <PlusCircle className="h-4 w-4" aria-hidden="true" />
            <span>{t.actions.newTranslation}</span>
          </button>
        </div>
      </div>

      {/* 4-Column Tabular Metric Grid */}
      <section aria-label="Workspace metrics" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.totalVideos}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono-tabular">
            {loading ? '—' : stats?.total_videos ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {stats?.total_segments ?? 0}{' '}
            {uiLanguage === 'ta' ? 'சரிபார்க்கப்பட்ட பகுதிகள்' : 'verified segments stored'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.totalDuration}</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-100 font-mono-tabular">
            {loading ? '—' : formatDurationReadable(stats?.total_duration_seconds ?? 0)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {stats?.languages_detected.length
              ? stats.languages_detected.slice(0, 3).join(' · ')
              : uiLanguage === 'ta'
                ? 'பன்மொழி ஆதரவு'
                : 'Auto-detected multilingual'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.avgCoverage}</p>
          <p className="mt-2 text-2xl font-bold text-cyan-700 dark:text-cyan-400 font-mono-tabular">
            {loading ? '—' : `${stats?.average_speech_coverage ?? 0}%`}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {uiLanguage === 'ta'
              ? 'உள்ளடக்க அளவீடு (துல்லிய மதிப்பெண் அல்ல)'
              : 'Speech-time coverage (distinct from accuracy)'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.activeJobs}</p>
          <p className="mt-2 text-2xl font-bold text-indigo-600 dark:text-indigo-400 font-mono-tabular">
            {loading ? '—' : stats?.active_jobs_count ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {capabilities?.ffmpeg_available
              ? uiLanguage === 'ta'
                ? 'FFmpeg & SQLite தயார்'
                : 'FFmpeg DSP & SQLite ready'
              : uiLanguage === 'ta'
                ? 'வசன செயலாக்கம் தயார்'
                : 'Subtitle & Gemini pipeline ready'}
          </p>
        </div>
      </section>

      {/* Active Background Jobs (shown only when real jobs are active) */}
      {stats && stats.active_jobs.length > 0 && (
        <section
          aria-label="Active background jobs"
          className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-white dark:bg-slate-900 p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {uiLanguage === 'ta' ? 'நடைபெறும் பின்னணி பணிகள்' : 'Active Processing Jobs'}
          </h2>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {stats.active_jobs.map((job) => (
              <div key={job.job_id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                <div className="flex items-center justify-between gap-4 text-sm">
                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {job.title}
                  </span>
                  <span className="font-mono-tabular text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                    {job.progress}% · Chunk {job.chunks_completed}/{job.chunks_total}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all duration-300"
                    style={{ width: `${job.progress}%` }}
                  />
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {uiLanguage === 'ta' ? job.current_stage_label_ta : job.current_stage_label}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Translations Table */}
      <section
        aria-label="Recent translations"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.dashboard.recentTranslations}
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
          >
            <span>{uiLanguage === 'ta' ? 'அனைத்தையும் காட்டு' : 'View all history'}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            ))}
          </div>
        ) : !stats || stats.recent_translations.length === 0 ? (
          <div className="p-10 text-center space-y-4">
            <FileAudio className="h-8 w-8 mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              {t.dashboard.emptyRecent}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('new-translation')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>{t.actions.newTranslation}</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">{uiLanguage === 'ta' ? 'தலைப்பு' : 'Title'}</th>
                  <th className="py-3 px-4">{uiLanguage === 'ta' ? 'மூல மொழி' : 'Source Language'}</th>
                  <th className="py-3 px-4 text-right">{uiLanguage === 'ta' ? 'கால அளவு' : 'Duration'}</th>
                  <th className="py-3 px-4 text-right">{uiLanguage === 'ta' ? 'பேச்சு உள்ளடக்கம்' : 'Coverage'}</th>
                  <th className="py-3 px-4">{uiLanguage === 'ta' ? 'நிலை' : 'Status'}</th>
                  <th className="py-3 px-5 text-right">{uiLanguage === 'ta' ? 'செயல்' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {stats.recent_translations.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-5 font-medium text-slate-900 dark:text-slate-100 max-w-md">
                      <button
                        type="button"
                        onClick={() => onOpenTranslation(item.id)}
                        className="text-left hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors line-clamp-1"
                      >
                        {item.title}
                      </button>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {item.translated_segment_count}/{item.total_segments} segments ·{' '}
                        {new Date(item.created_at).toLocaleDateString()}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {item.primary_language}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {formatDurationReadable(item.duration_seconds)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular text-cyan-700 dark:text-cyan-400 whitespace-nowrap">
                      {item.speech_coverage_percentage}%
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {item.status === 'completed'
                        ? uiLanguage === 'ta'
                          ? 'முடிந்தது'
                          : 'Verified'
                        : item.status}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onOpenTranslation(item.id)}
                        aria-label={`Open ${item.title}`}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        {t.actions.open}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
