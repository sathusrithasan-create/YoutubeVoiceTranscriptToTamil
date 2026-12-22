import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Edit3, Loader2, RotateCcw } from 'lucide-react';
import type { DisplayMode, TranscriptSegment, UILanguage } from '../types';
import { formatTimestamp } from '../utils/transcriptUtils';

interface SegmentRowProps {
  seg: TranscriptSegment;
  displayMode: DisplayMode;
  uiLanguage: UILanguage;
  selected: boolean;
  isEditing: boolean;
  editDraft: string;
  savingEdit: boolean;
  retrying: boolean;
  saveLabel: string;
  cancelLabel: string;
  onToggleSelect: (segId: number) => void;
  onSeek: (seconds: number) => void;
  onStartEdit: (seg: TranscriptSegment) => void;
  onEditDraftChange: (val: string) => void;
  onCommitEdit: (segId: number) => void;
  onCancelEdit: () => void;
  onRetrySegment?: (segId: number) => void;
}

const SegmentRow = memo(function SegmentRow({
  seg,
  displayMode,
  uiLanguage,
  selected,
  isEditing,
  editDraft,
  savingEdit,
  retrying,
  saveLabel,
  cancelLabel,
  onToggleSelect,
  onSeek,
  onStartEdit,
  onEditDraftChange,
  onCommitEdit,
  onCancelEdit,
  onRetrySegment,
}: SegmentRowProps) {
  const isUnclear =
    seg.verification_status === 'unclear_speech' ||
    seg.tamil_text.includes('[தெளிவற்ற பேச்சு]');
  const needsRetry =
    isUnclear ||
    seg.verification_status === 'untranslated' ||
    seg.verification_status === 'needs_review';

  return (
    <div
      className={`p-5 border-b border-slate-200 dark:border-slate-800 last:border-b-0 transition-colors ${
        isUnclear ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''
      }`}
    >
      {/* Segment Metadata Row (clean unboxed text with · separators) */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggleSelect(seg.segment_id)}
            aria-label={`Select segment ${seg.segment_id}`}
            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
          />
          <button
            type="button"
            onClick={() => onSeek(seg.start_time)}
            className="font-mono-tabular font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            [{formatTimestamp(seg.start_time)} – {formatTimestamp(seg.end_time)}]
          </button>
          <span aria-hidden="true">·</span>
          <span className="font-medium text-slate-700 dark:text-slate-300">
            {seg.speaker_id}
          </span>
          <span aria-hidden="true">·</span>
          <span>{seg.source_language}</span>
          {seg.confidence !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                ASR conf: {Math.round(seg.confidence * 100)}%
              </span>
            </>
          )}
          {isUnclear && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                Unclear Speech Flagged
              </span>
            </>
          )}
          {seg.verification_status === 'reprocessed' && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                Reprocessed
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3">
          {needsRetry && onRetrySegment && !isEditing && (
            <button
              type="button"
              disabled={retrying}
              onClick={() => onRetrySegment(seg.segment_id)}
              aria-label={`Retry segment ${seg.segment_id}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-200 disabled:opacity-50"
            >
              {retrying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {retrying
                  ? uiLanguage === 'ta'
                    ? 'மீண்டும் செயலாக்குகிறது...'
                    : 'Retrying...'
                  : uiLanguage === 'ta'
                    ? 'மீண்டும் முயற்சி'
                    : 'Retry Segment'}
              </span>
            </button>
          )}

          {!isEditing && displayMode !== 'original-only' && (
            <button
              type="button"
              onClick={() => onStartEdit(seg)}
              aria-label={`Edit Tamil segment ${seg.segment_id}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400"
            >
              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{uiLanguage === 'ta' ? 'திருத்து' : 'Edit Tamil'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Content Columns depending on display mode */}
      <div
        className={
          displayMode === 'side-by-side'
            ? 'grid grid-cols-1 lg:grid-cols-2 gap-4'
            : 'space-y-2.5'
        }
      >
        {(displayMode === 'side-by-side' ||
          displayMode === 'original-only' ||
          displayMode === 'timestamp') && (
          <div>
            <span className="block text-[11px] font-medium text-slate-400 mb-1">
              Original ({seg.source_language})
            </span>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {seg.original_text}
            </p>
          </div>
        )}

        {(displayMode === 'side-by-side' ||
          displayMode === 'tamil-only' ||
          displayMode === 'timestamp') && (
          <div>
            <span className="block text-[11px] font-medium text-slate-400 mb-1">
              Tamil (தமிழ்)
            </span>
            {isEditing ? (
              <div className="space-y-2">
                <textarea
                  rows={3}
                  value={editDraft}
                  onChange={(e) => onEditDraftChange(e.target.value)}
                  aria-label={`Edit Tamil text for segment ${seg.segment_id}`}
                  className="w-full rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 p-2.5 font-tamil text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => onCommitEdit(seg.segment_id)}
                    className="px-3 py-1.5 rounded-md bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {savingEdit ? 'Saving...' : saveLabel}
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEdit}
                    className="px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300"
                  >
                    {cancelLabel}
                  </button>
                </div>
              </div>
            ) : (
              <p className="font-tamil text-[15px] text-slate-900 dark:text-slate-100">
                {seg.tamil_text}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
});

interface VirtualizedSegmentListProps {
  segments: TranscriptSegment[];
  displayMode: DisplayMode;
  uiLanguage: UILanguage;
  selectedIds: Set<number>;
  editingSegId: number | null;
  editDraft: string;
  savingEdit: boolean;
  retryingSegId: number | null;
  saveLabel: string;
  cancelLabel: string;
  onToggleSelect: (segId: number) => void;
  onSeek: (seconds: number) => void;
  onStartEdit: (seg: TranscriptSegment) => void;
  onEditDraftChange: (val: string) => void;
  onCommitEdit: (segId: number) => void;
  onCancelEdit: () => void;
  onRetrySegment?: (segId: number) => void;
}

const VIRTUALIZE_THRESHOLD = 40;
const ESTIMATED_ROW_HEIGHT = 148;
const OVERSCAN_ROWS = 8;

/**
 * Renders transcript segments directly for compact transcripts (<= 40 items) and
 * switches seamlessly to windowed virtual scrolling for long multi-hour lectures
 * so the DOM stays lightweight and responsive.
 */
export function VirtualizedSegmentList({
  segments,
  displayMode,
  uiLanguage,
  selectedIds,
  editingSegId,
  editDraft,
  savingEdit,
  retryingSegId,
  saveLabel,
  cancelLabel,
  onToggleSelect,
  onSeek,
  onStartEdit,
  onEditDraftChange,
  onCommitEdit,
  onCancelEdit,
  onRetrySegment,
}: VirtualizedSegmentListProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);

  const shouldVirtualize = segments.length > VIRTUALIZE_THRESHOLD;

  const handleScroll = useCallback(() => {
    if (containerRef.current) {
      setScrollTop(containerRef.current.scrollTop);
    }
  }, []);

  useEffect(() => {
    if (!shouldVirtualize || !containerRef.current) return;
    const el = containerRef.current;
    setViewportHeight(el.clientHeight || 640);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.height > 0) {
          setViewportHeight(entry.contentRect.height);
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldVirtualize]);

  if (!shouldVirtualize) {
    return (
      <div>
        {segments.map((seg) => (
          <SegmentRow
            key={seg.segment_id}
            seg={seg}
            displayMode={displayMode}
            uiLanguage={uiLanguage}
            selected={selectedIds.has(seg.segment_id)}
            isEditing={editingSegId === seg.segment_id}
            editDraft={editingSegId === seg.segment_id ? editDraft : ''}
            savingEdit={savingEdit}
            retrying={retryingSegId === seg.segment_id}
            saveLabel={saveLabel}
            cancelLabel={cancelLabel}
            onToggleSelect={onToggleSelect}
            onSeek={onSeek}
            onStartEdit={onStartEdit}
            onEditDraftChange={onEditDraftChange}
            onCommitEdit={onCommitEdit}
            onCancelEdit={onCancelEdit}
            onRetrySegment={onRetrySegment}
          />
        ))}
      </div>
    );
  }

  const startIndex = Math.max(
    0,
    Math.floor(scrollTop / ESTIMATED_ROW_HEIGHT) - OVERSCAN_ROWS,
  );
  const visibleCount = Math.ceil(viewportHeight / ESTIMATED_ROW_HEIGHT) + OVERSCAN_ROWS * 2;
  const endIndex = Math.min(segments.length, startIndex + visibleCount);

  const topSpacerPx = startIndex * ESTIMATED_ROW_HEIGHT;
  const bottomSpacerPx = Math.max(0, (segments.length - endIndex) * ESTIMATED_ROW_HEIGHT);
  const visibleSlice = segments.slice(startIndex, endIndex);

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="max-h-[70vh] overflow-y-auto"
    >
      {topSpacerPx > 0 && <div style={{ height: topSpacerPx }} aria-hidden="true" />}
      {visibleSlice.map((seg) => (
        <SegmentRow
          key={seg.segment_id}
          seg={seg}
          displayMode={displayMode}
          uiLanguage={uiLanguage}
          selected={selectedIds.has(seg.segment_id)}
          isEditing={editingSegId === seg.segment_id}
          editDraft={editingSegId === seg.segment_id ? editDraft : ''}
          savingEdit={savingEdit}
          retrying={retryingSegId === seg.segment_id}
          saveLabel={saveLabel}
          cancelLabel={cancelLabel}
          onToggleSelect={onToggleSelect}
          onSeek={onSeek}
          onStartEdit={onStartEdit}
          onEditDraftChange={onEditDraftChange}
          onCommitEdit={onCommitEdit}
          onCancelEdit={onCancelEdit}
          onRetrySegment={onRetrySegment}
        />
      ))}
      {bottomSpacerPx > 0 && <div style={{ height: bottomSpacerPx }} aria-hidden="true" />}
    </div>
  );
}
