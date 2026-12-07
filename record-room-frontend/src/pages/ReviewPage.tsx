import { useState } from 'react';
import { ArrowRight, FilePdf } from '@phosphor-icons/react';
import { Link } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { RowSkeleton } from '../components/ui/Skeletons';
import { TextInput } from '../components/ui/Field';
import { Pagination } from '../components/ui/Pagination';
import { Button } from '../components/ui/Button';
import { useQuery, useService, useSession } from '../hooks/useService';
import type { DigitizationReviewQueueRow, Page } from '../services/contracts';

const EMPTY_QUEUE: Page<DigitizationReviewQueueRow> = {
  items: [],
  total: 0,
  page: 1,
  pageSize: 50,
};

/**
 * The Review section (round 5): the pending-review queue of the digitization
 * pipeline, one row per file. A page rescan, an added sheet or a rebuilt
 * deliverable folds into that file's single row, so one file with changes on
 * many pages is one reviewable unit — the queue shows summary counts only.
 *
 * Clicking Review opens the file's own review page (/review/:fileId) — the
 * whole viewport for the page grid, a URL to share, the browser's back button.
 *
 * Actions are gated on `digitization.review` (Supervisor and Admin by default);
 * everyone else sees the queue read-only.
 */
export function ReviewPage() {
  const service = useService();
  const { allowed } = useSession();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 50;

  const { data: queue, loading, error, reload } = useQuery(
    () => service.digitization.reviewQueue({ search, page, pageSize }),
    [search, page, pageSize],
    EMPTY_QUEUE,
    ['digitization'],
  );

  const pageScanCount = queue.items.reduce((sum, row) => sum + row.pendingScanPages, 0);
  const pagePdfCount = queue.items.reduce((sum, row) => sum + row.pendingDeliverables, 0);
  const canReview = allowed('digitization.review');

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Review</h1>
          <p className="muted mt-1 text-sm">
            {error
              ? 'The current review queue is unavailable until it reloads successfully.'
              : queue.total > 0
              ? `${queue.total.toLocaleString('en-IN')} matching file(s) · ${pageScanCount} pending scan page(s) and ${pagePdfCount} PDF build(s) on this page`
              : 'Page changes and deliverable builds awaiting sign-off'}
          </p>
        </div>
        <div className="sm:w-72">
          <TextInput
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="File number, barcode or subject…"
            aria-label="Search the review queue"
          />
        </div>
      </div>

      <Card padding={false} className="overflow-hidden">
        {error && (
          <div className="p-4" role="alert">
            <p className="text-sm font-semibold">Could not load the review queue.</p>
            <p className="muted mt-1 text-xs">{error}</p>
            <Button className="mt-3" variant="secondary" onClick={reload} disabled={loading}>
              {loading ? 'Retrying…' : 'Retry queue'}
            </Button>
          </div>
        )}
        {!error && loading && queue.items.length === 0 ? (
          <div className="p-4">
            <RowSkeleton rows={4} />
          </div>
        ) : !error && queue.items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="Nothing to review"
              description={
                search
                  ? 'No file matches this search.'
                  : 'Changes land here the moment an operator scans, replaces or rearranges a page, or builds a deliverable.'
              }
            />
          </div>
        ) : !error ? (
          <>
            {/* Desktop: a real queue table — file, what changed, when, action. */}
            <table className="hidden w-full text-left text-sm xl:table">
              <thead>
                <tr className="border-b border-base text-left text-xs uppercase tracking-wider text-[var(--rr-muted)]">
                  <th scope="col" className="px-5 py-3 font-semibold">File</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Changes</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Builds</th>
                  <th scope="col" className="px-3 py-3 font-semibold">Updated</th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rr-border)]">
                {queue.items.map((row) => (
                  <tr key={row.fileId} className="transition hover:bg-[var(--rr-surface-2)]">
                    <td className="max-w-[22rem] px-5 py-3.5">
                      <Link
                        to={`/files/${row.fileId}`}
                        onClick={(event) => event.stopPropagation()}
                        className="focus-ring inline-flex min-h-11 items-center font-mono text-[13px] font-semibold text-accent"
                      >
                        {row.fileNumber || row.fileBarcode}
                      </Link>
                      {row.department && (
                        <Badge tone="neutral">
                          <span className="ml-0 mt-1 inline-block">{row.department}</span>
                        </Badge>
                      )}
                      <p className="muted mt-0.5 truncate text-xs">{row.subject}</p>
                    </td>
                    <td className="px-3 py-3.5 align-top">
                      {row.pendingScanPages > 0 ? (
                        <div className="space-y-1">
                          <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent">
                            {row.pendingScanPages} pending scan page(s)
                          </span>
                        </div>
                      ) : (
                        <span className="muted text-xs">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3.5 align-top">
                      {row.pendingDeliverables > 0 ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                          <FilePdf size={14} className="text-accent" />
                          {row.pendingDeliverables} awaiting approval
                        </span>
                      ) : (
                        <span className="muted text-xs">—</span>
                      )}
                    </td>
                    <td className="muted px-3 py-3.5 align-top text-xs">
                      {row.lastActivityAt ? new Date(row.lastActivityAt).toLocaleString() : '—'}
                    </td>
                    <td className="px-5 py-3.5 text-right align-top">
                      <Link
                        to={`/review/${row.fileId}`}
                        aria-label={`${canReview ? 'Review changes for' : 'View'} file ${row.fileNumber || row.fileBarcode}`}
                        className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold text-accent hover:bg-[var(--rr-surface-2)]"
                      >
                        {canReview ? 'Review' : 'View'} <ArrowRight size={14} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Phone: card rows with the same information. */}
            <ul aria-label="Files awaiting review" className="divide-y divide-[var(--rr-border)] xl:hidden">
              {queue.items.map((row) => (
                <li key={row.fileId} className="p-4">
                  <div className="flex flex-col gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/files/${row.fileId}`}
                          className="focus-ring inline-flex min-h-11 items-center font-mono text-[13px] font-semibold text-accent"
                        >
                          {row.fileNumber || row.fileBarcode}
                        </Link>
                        {row.department && <Badge tone="neutral">{row.department}</Badge>}
                      </div>
                      <p className="muted mt-0.5 truncate text-xs">{row.subject}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                        {row.pendingScanPages > 0 && (
                          <span className="flex items-center gap-1.5">
                            <span className="rounded-md bg-accent-soft px-1.5 py-0.5 font-semibold text-accent">
                              {row.pendingScanPages} pending page(s)
                            </span>
                          </span>
                        )}
                        {row.pendingDeliverables > 0 && (
                          <span className="flex items-center gap-1.5">
                            <FilePdf size={14} className="text-accent" />
                            <span className="font-semibold">
                              {row.pendingDeliverables} build{row.pendingDeliverables > 1 ? 's' : ''}
                            </span>
                          </span>
                        )}
                        <span className="muted">
                          {row.lastActivityAt ? new Date(row.lastActivityAt).toLocaleDateString() : '—'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      {canReview ? null : <span className="muted text-xs">Read-only</span>}
                      <Link
                        to={`/review/${row.fileId}`}
                        aria-label={`${canReview ? 'Review changes for' : 'View'} file ${row.fileNumber || row.fileBarcode}`}
                        className="focus-ring inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-base bg-[var(--rr-surface)] px-3 text-[13px] font-semibold hover:bg-[var(--rr-surface-2)]"
                      >
                        <ArrowRight size={15} className="text-accent" />
                        {canReview ? 'Review' : 'View'}
                      </Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {!error && queue.total > 0 && (
          <Pagination
            page={queue.page}
            pageSize={queue.pageSize}
            total={queue.total}
            onPage={setPage}
            label="review files"
          />
        )}
      </Card>
    </div>
  );
}
