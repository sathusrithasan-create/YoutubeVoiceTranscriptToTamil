import { AlertTriangle, RotateCcw } from 'lucide-react';
import type { BilingualError } from '../types';

interface BilingualErrorBannerProps {
  error: BilingualError;
  onRetry?: () => void;
  onDismiss?: () => void;
}

export function BilingualErrorBanner({ error, onRetry, onDismiss }: BilingualErrorBannerProps) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
        <div className="flex-1 min-w-0 space-y-1">
          <p className="font-semibold text-rose-900 dark:text-rose-200">{error.en}</p>
          <p className="font-tamil text-rose-800 dark:text-rose-300 text-xs">{error.ta}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onRetry && error.recoverable !== false && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50"
            >
              Dismiss
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
