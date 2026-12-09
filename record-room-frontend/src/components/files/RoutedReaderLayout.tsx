import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

export type RoutedReaderView = 'scan' | 'preview' | 'ocr';

const VIEW_LABELS: Record<RoutedReaderView, string> = {
  scan: 'Document',
  preview: 'Full page',
  ocr: 'Page text',
};
const READER_VIEWS: RoutedReaderView[] = ['scan', 'preview', 'ocr'];

export function RoutedReaderLayout({
  children,
  sourceSelector,
  recordNumber,
  locationLabel,
  returnToStudioHref,
  view,
  viewHrefs,
}: {
  children: ReactNode;
  sourceSelector: ReactNode;
  recordNumber: string;
  locationLabel: string;
  returnToStudioHref?: string;
  view: RoutedReaderView;
  viewHrefs: Record<RoutedReaderView, string>;
}) {
  return (
    <div className="space-y-3">
      <div className="grid min-w-0 gap-2 rounded-xl border border-base bg-[var(--rr-surface)] px-3 py-2.5 sm:gap-3 sm:px-4">
        <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
          <div className="grid min-w-0 gap-2 sm:flex sm:items-center sm:gap-4">
            <div className="min-w-0">{sourceSelector}</div>
            <p
              className="muted min-w-0 border-t border-base pt-2 text-xs leading-5 sm:border-t-0 sm:pt-0"
              aria-live="polite"
            >
              <span className="block">
                Record <span className="font-semibold text-[var(--rr-text)]">{recordNumber}</span>
              </span>
              <span className="block pt-0.5">{locationLabel}</span>
            </p>
          </div>
          {returnToStudioHref && (
            <Link
              to={returnToStudioHref}
              className="focus-ring inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 text-xs font-semibold text-accent hover:bg-[var(--rr-surface-2)]"
            >
              Return to Studio
            </Link>
          )}
        </div>
        <nav
          aria-label="Reader views"
          className="flex min-w-0 flex-wrap gap-1 border-t border-base pt-2"
        >
          {READER_VIEWS.map((destination) => {
            const active = destination === view;
            return (
              <Link
                key={destination}
                to={viewHrefs[destination]}
                aria-current={active ? 'page' : undefined}
                className={`focus-ring inline-flex min-h-9 items-center rounded-lg px-3 text-xs font-semibold ${
                  active
                    ? 'bg-[var(--rr-accent-fill)] text-white'
                    : 'text-[var(--rr-muted)] hover:bg-[var(--rr-surface-2)] hover:text-[var(--rr-text)]'
                }`}
              >
                {VIEW_LABELS[destination]}
              </Link>
            );
          })}
        </nav>
      </div>
      {children}
    </div>
  );
}
