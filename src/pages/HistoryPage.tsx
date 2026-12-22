import { useMemo, useState } from 'react';
import { Check, Edit3, FolderOpen, Search, Trash2, X } from 'lucide-react';
import type { JobStatus, TamilStyle, TranslationRecord, UILanguage } from '../types';
import { UI_COPY } from '../i18n/translations';
import { formatDurationReadable } from '../utils/transcriptUtils';

export interface HistoryListItem {
  id: string;
  title: string;
  source_type: TranslationRecord['source_type'];
  primary_language: string;
  source_languages: string[];
  duration_seconds: number;
  status: JobStatus;
  created_at: string;
  updated_at: string;
  tamil_style: TamilStyle;
  speech_coverage_percentage: number;
  translated_segment_count: number;
  total_segments: number;
  unclear_speech_segments: number;
  verification_status: string;
}

interface HistoryPageProps {
  items: HistoryListItem[];
  loading: boolean;
  uiLanguage: UILanguage;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export function HistoryPage({
  items,
  loading,
  uiLanguage,
  onOpen,
  onRename,
  onDelete,
}: HistoryPageProps) {
  const t = UI_COPY[uiLanguage];
  const [search, setSearch] = useState('');
  const [langFilter, setLangFilter] = useState('all');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const availableLanguages = useMemo(() => {
    const set = new Set<string>();
    items.forEach((it) => it.source_languages.forEach((l) => set.add(l)));
    return Array.from(set).sort();
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      const matchesLang =
        langFilter === 'all' ||
        item.source_languages.includes(langFilter) ||
        item.primary_language.toLowerCase().includes(langFilter.toLowerCase());
      const matchesSearch =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.primary_language.toLowerCase().includes(q);
      return matchesLang && matchesSearch;
    });
  }, [items, search, langFilter]);

  const submitRename = async (id: string) => {
    if (!renameDraft.trim()) return;
    setBusyId(id);
    try {
      await onRename(id, renameDraft.trim());
      setRenamingId(null);
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async (id: string) => {
    setBusyId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
          {t.historyPage.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">{t.historyPage.subtitle}</p>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <label htmlFor="history-search" className="sr-only">
            Filter translation history
          </label>
          <input
            id="history-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.historyPage.searchPlaceholder}
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="history-lang-filter" className="text-xs text-slate-500 dark:text-slate-400">
            {uiLanguage === 'ta' ? 'மொழி:' : 'Language:'}
          </label>
          <select
            id="history-lang-filter"
            value={langFilter}
            onChange={(e) => setLangFilter(e.target.value)}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
          >
            <option value="all">{uiLanguage === 'ta' ? 'அனைத்து மொழிகள்' : 'All languages'}</option>
            {availableLanguages.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* History Data Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.historyPage.empty}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">{uiLanguage === 'ta' ? 'தலைப்பு' : 'Title'}</th>
                  <th className="py-3 px-4">{uiLanguage === 'ta' ? 'மூல மொழி' : 'Source Language'}</th>
                  <th className="py-3 px-4">{uiLanguage === 'ta' ? 'தேதி' : 'Date'}</th>
                  <th className="py-3 px-4 text-right">{uiLanguage === 'ta' ? 'கால அளவு' : 'Duration'}</th>
                  <th className="py-3 px-4 text-right">{uiLanguage === 'ta' ? 'உள்ளடக்கம்' : 'Coverage'}</th>
                  <th className="py-3 px-5 text-right">{uiLanguage === 'ta' ? 'செயல்கள்' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filtered.map((item) => {
                  const isRenaming = renamingId === item.id;
                  const isDeleting = confirmDeleteId === item.id;

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-5 min-w-[240px]">
                        {isRenaming ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              aria-label="New translation title"
                              className="flex-1 rounded-md border border-indigo-400 bg-white dark:bg-slate-950 px-2.5 py-1 text-sm text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => submitRename(item.id)}
                              aria-label={`Save title for ${item.title}`}
                              className="p-1.5 rounded-md bg-indigo-600 text-white hover:bg-indigo-700"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingId(null)}
                              aria-label="Cancel rename"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div>
                            <button
                              type="button"
                              onClick={() => onOpen(item.id)}
                              className="font-medium text-slate-900 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 text-left line-clamp-1"
                            >
                              {item.title}
                            </button>
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {item.source_type.replace('_', ' ')} · {item.translated_segment_count}/
                              {item.total_segments} segments
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {item.primary_language}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 font-mono-tabular whitespace-nowrap">
                        {new Date(item.created_at).toLocaleDateString()}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDurationReadable(item.duration_seconds)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-tabular text-cyan-700 dark:text-cyan-400 whitespace-nowrap">
                        {item.speech_coverage_percentage}%
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {isDeleting ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                              Delete?
                            </span>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => confirmDelete(item.id)}
                              className="px-2.5 py-1 rounded-md bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpen(item.id)}
                              aria-label={`Open ${item.title}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{t.actions.open}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(item.id);
                                setRenameDraft(item.title);
                              }}
                              aria-label={`Rename ${item.title}`}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              aria-label={`Delete ${item.title}`}
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
