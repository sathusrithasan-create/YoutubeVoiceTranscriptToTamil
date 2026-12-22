import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { DisplayMode, TranscriptSegment, TranslationRecord, UILanguage } from '../types';
import { UI_COPY } from '../i18n/translations';
import {
  formatDurationReadable,
  formatSubtitleTimestamp,
  formatTimestamp,
} from '../utils/transcriptUtils';
import { downloadAuthenticatedFile } from '../lib/firebase';
import { WaveformPlayer } from '../components/WaveformPlayer';
import { VirtualizedSegmentList } from '../components/VirtualizedSegmentList';

interface ResultsPageProps {
  record: TranslationRecord | null;
  loading: boolean;
  uiLanguage: UILanguage;
  onBack: () => void;
  onUpdateSegment: (translationId: string, segmentId: number, tamilText: string) => Promise<void>;
  onRetrySegment?: (translationId: string, segmentId: number) => Promise<void>;
}

const DISPLAY_MODES: Array<{ id: DisplayMode; labelEn: string; labelTa: string }> = [
  { id: 'side-by-side', labelEn: 'Side by Side', labelTa: 'இரு மொழி ஒப்பீடு' },
  { id: 'tamil-only', labelEn: 'Tamil Only', labelTa: 'தமிழ் மட்டும்' },
  { id: 'original-only', labelEn: 'Original Only', labelTa: 'மூல மொழி மட்டும்' },
  { id: 'timestamp', labelEn: 'Timestamp View', labelTa: 'நேரக்குறிப்பு' },
  { id: 'speaker', labelEn: 'Speaker View', labelTa: 'பேச்சாளர் வாரியாக' },
  { id: 'paragraph', labelEn: 'Continuous Paragraph', labelTa: 'தொடர் பத்தி' },
  { id: 'subtitle', labelEn: 'Subtitle View', labelTa: 'வசன வடிவம்' },
];

export function ResultsPage({
  record,
  loading,
  uiLanguage,
  onBack,
  onUpdateSegment,
  onRetrySegment,
}: ResultsPageProps) {
  const t = UI_COPY[uiLanguage];
  const [displayMode, setDisplayMode] = useState<DisplayMode>('side-by-side');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [exportScope, setExportScope] = useState<'bilingual' | 'tamil' | 'original'>('bilingual');
  const [seekTrigger, setSeekTrigger] = useState<{ seconds: number; nonce: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [editingSegId, setEditingSegId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [retryingSegId, setRetryingSegId] = useState<number | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [showReport, setShowReport] = useState(false);

  // Debounce transcript search by 200ms so long lectures stay responsive while typing
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const filteredSegments = useMemo(() => {
    if (!record) return [];
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) return record.segments;
    return record.segments.filter(
      (s) =>
        s.original_text.toLowerCase().includes(q) ||
        s.tamil_text.toLowerCase().includes(q) ||
        s.speaker_id.toLowerCase().includes(q) ||
        s.source_language.toLowerCase().includes(q),
    );
  }, [record, debouncedQuery]);

  const speakerGroups = useMemo(() => {
    const groups: Array<{ speaker: string; segments: TranscriptSegment[] }> = [];
    for (const seg of filteredSegments) {
      const last = groups[groups.length - 1];
      if (last && last.speaker === seg.speaker_id) {
        last.segments.push(seg);
      } else {
        groups.push({ speaker: seg.speaker_id, segments: [seg] });
      }
    }
    return groups;
  }, [filteredSegments]);

  const toggleSelectSegment = useCallback((segId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(segId)) next.delete(segId);
      else next.add(segId);
      return next;
    });
  }, []);

  const startEdit = useCallback((seg: TranscriptSegment) => {
    setEditingSegId(seg.segment_id);
    setEditDraft(seg.tamil_text);
  }, []);

  const cancelEdit = useCallback(() => {
    setEditingSegId(null);
  }, []);

  const commitEdit = useCallback(
    async (segId: number) => {
      if (!record) return;
      setSavingEdit(true);
      try {
        await onUpdateSegment(record.id, segId, editDraft);
        setEditingSegId(null);
      } finally {
        setSavingEdit(false);
      }
    },
    [record, onUpdateSegment, editDraft],
  );

  const handleRetrySingleSegment = useCallback(
    async (segId: number) => {
      if (!record || !onRetrySegment) return;
      setRetryingSegId(segId);
      try {
        await onRetrySegment(record.id, segId);
        setCopyFeedback(`Segment #${segId} reprocessed and updated.`);
        window.setTimeout(() => setCopyFeedback(null), 2500);
      } finally {
        setRetryingSegId(null);
      }
    },
    [record, onRetrySegment],
  );

  const handleSeek = useCallback((seconds: number) => {
    setSeekTrigger({ seconds, nonce: Date.now() });
  }, []);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-32 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
        <div className="h-96 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
      </div>
    );
  }

  if (!record) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {uiLanguage === 'ta'
            ? 'காண்பிக்க மொழிபெயர்ப்பு எதுவும் தேர்ந்தெடுக்கப்படவில்லை.'
            : 'No translation selected. Pick one from Dashboard or History.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
        >
          {uiLanguage === 'ta' ? 'வரலாற்றுக்குத் திரும்பு' : 'Back to History'}
        </button>
      </div>
    );
  }

  const handleCopyText = async (mode: 'all' | 'selected') => {
    const targetSegs =
      mode === 'selected' && selectedIds.size > 0
        ? record.segments.filter((s) => selectedIds.has(s.segment_id))
        : record.segments;
    const text = targetSegs.map((s) => s.tamil_text).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyFeedback(
        mode === 'selected'
          ? `Copied ${targetSegs.length} selected Tamil segment(s)`
          : 'Copied complete Tamil transcript',
      );
      window.setTimeout(() => setCopyFeedback(null), 2500);
    } catch {
      setCopyFeedback('Clipboard permission blocked in this browser');
    }
  };

  const rep = record.verification_report;

  return (
    <div className="space-y-6">
      {/* Header & Back Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{uiLanguage === 'ta' ? 'திரும்பு' : 'Back to translations'}</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            {record.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>{record.source_languages.join(', ') || record.primary_language}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{formatDurationReadable(record.duration_seconds)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{record.segments.length} segments</span>
            <span aria-hidden="true">·</span>
            <span>Style: {record.tamil_style.replace('_', ' ')}</span>
          </div>
        </div>

        {/* Copy & Export Toolbar */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleCopyText('all')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.actions.copyAllTamil}</span>
          </button>

          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => handleCopyText('selected')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-xs font-semibold text-indigo-700 dark:text-indigo-300 whitespace-nowrap"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {t.actions.copySelected} ({selectedIds.size})
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowReport((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
            <span>{t.resultsPage.verificationReport}</span>
          </button>
        </div>
      </div>

      {copyFeedback && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2"
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{copyFeedback}</span>
        </div>
      )}

      {/* Optional YouTube Official Embed + Audio A/B Waveform Player */}
      {record.youtube_id && (
        <div className="aspect-video max-w-2xl overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-black">
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${record.youtube_id}?enablejsapi=1&start=${Math.floor(
              seekTrigger?.seconds ?? 0,
            )}`}
            title={record.title}
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}

      <WaveformPlayer
        translationId={record.id}
        artifacts={record.audio_artifacts}
        durationSeconds={record.duration_seconds}
        seekTrigger={seekTrigger}
        uiLanguage={uiLanguage}
      />

      {/* Export Bar (TXT, PDF, DOCX, SRT, VTT, JSON, Verification Report) */}
      <section
        aria-label="Export downloads"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {uiLanguage === 'ta' ? 'ஏற்றுமதி உள்ளடக்கம்:' : 'Export scope:'}
          </span>
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
            {(['bilingual', 'tamil', 'original'] as const).map((scope) => (
              <button
                key={scope}
                type="button"
                onClick={() => setExportScope(scope)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  exportScope === scope
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {scope}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(['txt', 'pdf', 'docx', 'srt', 'vtt', 'json', 'report'] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() =>
                void downloadAuthenticatedFile(
                  `/api/export/${record.id}?format=${fmt}&mode=${exportScope}`,
                  `tamil_voice_ai_${exportScope}.${fmt === 'report' ? 'json' : fmt}`,
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors uppercase whitespace-nowrap"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>{fmt === 'report' ? 'Verification JSON' : fmt}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 6-Pass Verification Report */}
      {showReport && (
        <section
          aria-label="Six-pass verification report"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {t.resultsPage.verificationReport}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {rep.accuracy_disclaimer}
              </p>
            </div>
            <span className="text-xs font-semibold text-cyan-700 dark:text-cyan-400">
              {rep.verification_status === 'verified'
                ? 'All Passes Verified'
                : rep.verification_status === 'needs_review'
                  ? 'Needs Human Review (Unclear Segments Marked)'
                  : 'Partial Coverage'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3 pt-1">
            {[
              { label: 'Total Audio', val: formatDurationReadable(rep.total_audio_duration) },
              { label: 'Processed Audio', val: formatDurationReadable(rep.processed_audio_duration) },
              { label: 'Detected Speech', val: formatDurationReadable(rep.detected_speech_duration) },
              { label: 'Translated Segs', val: `${rep.translated_segment_count}/${rep.total_segments}` },
              { label: 'Untranslated', val: String(rep.untranslated_segment_count) },
              { label: 'Unclear Speech', val: String(rep.unclear_speech_segments) },
              { label: 'Speech Coverage', val: `${rep.speech_coverage_percentage}%` },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 px-3 py-2.5"
              >
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{stat.label}</div>
                <div className="mt-1 text-sm font-bold font-mono-tabular text-slate-900 dark:text-slate-100">
                  {stat.val}
                </div>
              </div>
            ))}
          </div>

          {rep.passes.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              {rep.passes.map((pass) => (
                <div key={pass.pass_number} className="space-y-1 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                    {pass.status === 'warning' ? (
                      <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    )}
                    <span>{pass.name}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed">{pass.summary}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Display Mode Switcher & Live Transcript Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Transcript display modes"
          className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800"
        >
          {DISPLAY_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={displayMode === m.id}
              onClick={() => setDisplayMode(m.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                displayMode === m.id
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {uiLanguage === 'ta' ? m.labelTa : m.labelEn}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <label htmlFor="transcript-search" className="sr-only">
            Search transcript
          </label>
          <input
            id="transcript-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t.resultsPage.searchPlaceholder}
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      {/* Transcript Viewer across all 7 requested Display Modes */}
      <section
        aria-label="Transcript content"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
      >
        {filteredSegments.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No transcript segments match "{searchQuery}".
          </div>
        ) : displayMode === 'paragraph' ? (
          <div className="p-6 space-y-6">
            <div>
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                {uiLanguage === 'ta' ? 'முழுமையான தமிழ் உரை' : 'Complete Continuous Tamil Text'}
              </h3>
              <p className="font-tamil text-base text-slate-900 dark:text-slate-100 leading-8">
                {filteredSegments.map((s) => s.tamil_text).join(' ')}
              </p>
            </div>
            <div className="pt-5 border-t border-slate-200 dark:border-slate-800">
              <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                {uiLanguage === 'ta' ? 'மூல மொழி உரை' : 'Original Transcript'}
              </h3>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-7">
                {filteredSegments.map((s) => s.original_text).join(' ')}
              </p>
            </div>
          </div>
        ) : displayMode === 'subtitle' ? (
          <pre className="p-6 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-6 whitespace-pre-wrap">
            {filteredSegments
              .map(
                (s, i) =>
                  `${i + 1}\n${formatSubtitleTimestamp(s.start_time, 'srt')} --> ${formatSubtitleTimestamp(
                    s.end_time,
                    'srt',
                  )}\n${s.tamil_text}\n`,
              )
              .join('\n')}
          </pre>
        ) : displayMode === 'speaker' ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {speakerGroups.map((group, idx) => (
              <div key={`${group.speaker}-${idx}`} className="p-5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                    {group.speaker}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSeek(group.segments[0].start_time)}
                    className="font-mono-tabular text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-300"
                  >
                    [{formatTimestamp(group.segments[0].start_time)} –{' '}
                    {formatTimestamp(group.segments[group.segments.length - 1].end_time)}]
                  </button>
                </div>
                <p className="font-tamil text-base text-slate-900 dark:text-slate-100">
                  {group.segments.map((s) => s.tamil_text).join(' ')}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {group.segments.map((s) => s.original_text).join(' ')}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <VirtualizedSegmentList
            segments={filteredSegments}
            displayMode={displayMode}
            uiLanguage={uiLanguage}
            selectedIds={selectedIds}
            editingSegId={editingSegId}
            editDraft={editDraft}
            savingEdit={savingEdit}
            retryingSegId={retryingSegId}
            saveLabel={t.actions.save}
            cancelLabel={t.actions.cancel}
            onToggleSelect={toggleSelectSegment}
            onSeek={handleSeek}
            onStartEdit={startEdit}
            onEditDraftChange={setEditDraft}
            onCommitEdit={(segId) => void commitEdit(segId)}
            onCancelEdit={cancelEdit}
            onRetrySegment={onRetrySegment ? (segId) => void handleRetrySingleSegment(segId) : undefined}
          />
        )}
      </section>
    </div>
  );
}
