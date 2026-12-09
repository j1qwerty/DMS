import { useEffect, useRef, useState } from 'react';
import { ArrowRight, MagnifyingGlass, Plus, Scan } from '@phosphor-icons/react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, LinkButton } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { SelectInput, TextInput } from '../components/ui/Field';
import { EmptyState } from '../components/ui/EmptyState';
import { RowSkeleton } from '../components/ui/Skeletons';
import { StatusBadge } from '../components/ui/Flash';
import { Pagination } from '../components/ui/Pagination';
import { useQuery, useService, useSession } from '../hooks/useService';
import type { RecordFile } from '../types';
import type { FileDigitizationProgress, Page, StudioPdfImportFailureList } from '../services/contracts';
import { documentVersionKey } from '../lib/studioDraft';
import { CustodyRegister } from './CustodyPage';

const EMPTY_PROGRESS: Page<FileDigitizationProgress> = {
  items: [],
  total: 0,
  page: 1,
  pageSize: 50,
};
const EMPTY_FILES: RecordFile[] = [];

/**
 * The Digitization section (round 5): the operator's home. The worklist tab
 * tracks every file on the desk — pages scanned, reviewed, rejected, builds
 * pending — and the batches tab is the custody register (the intake and return
 * handovers the departments' physical files travel in). Scanning itself
 * happens in the studio, one file at a time, opened from either tab.
 *
 * The pending-review queue that used to live here is its own Review section.
 */
export function DigitizationPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { allowed } = useSession();
  const rawTab = params.get('tab');
  const tab: 'worklist' | 'custody' = rawTab === 'custody' ? 'custody' : 'worklist';
  const [workbench, setWorkbench] = useState(rawTab === 'studio');
  const canUseStudio = allowed('studio.use');

  // Old links: the queue tab became the Review section; the studio tab opened
  // the same picker the button opens.
  useEffect(() => {
    if (rawTab === 'queue') navigate('/review', { replace: true });
  }, [rawTab, navigate]);

  const setTab = (next: 'worklist' | 'custody') => {
    const search = new URLSearchParams(params);
    if (next === 'custody') search.set('tab', next);
    else search.delete('tab');
    setParams(search, { replace: true });
  };

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Digitization</h1>
        {canUseStudio && (
          <Button icon={<Plus size={17} weight="bold" />} onClick={() => setWorkbench(true)}>
            New digitization
          </Button>
        )}
      </header>
      <div>
        <div
          role="tablist"
          aria-label="Digitization sections"
          className="flex w-full gap-1 rounded-xl border border-base bg-[var(--rr-surface)] p-1 sm:w-auto sm:self-start"
        >
          {(
            [
              ['worklist', 'Worklist'],
              ['custody', 'Custody'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={`focus-ring min-h-10 flex-1 rounded-lg px-4 text-sm font-semibold transition sm:flex-none ${
                tab === key
                  ? 'bg-[var(--rr-accent-fill)] text-white'
                  : 'muted hover:bg-[var(--rr-surface-2)] hover:text-[var(--rr-text)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'worklist' ? (
        <Worklist onOpenStudio={() => setWorkbench(true)} />
      ) : (
        <CustodyRegister />
      )}

      <Modal
        open={workbench && canUseStudio}
        onClose={() => setWorkbench(false)}
        title="New digitization"
        description="Pick the file to digitize — the studio opens next."
      >
        {workbench && canUseStudio && (
          <WorkbenchPicker
            onOpenFile={(fileId) => {
              setWorkbench(false);
              navigate(`/files/${fileId}/studio`);
            }}
          />
        )}
      </Modal>
    </div>
  );
}

/**
 * The file picker of the workbench: searches the registry as you type. The
 * digitization operator works file by file, so this is the one decision that
 * starts a session.
 */
function WorkbenchPicker({ onOpenFile }: { onOpenFile: (fileId: string) => void }) {
  const service = useService();
  const [term, setTerm] = useState('');
  const { allowed } = useSession();
  const search = useDebouncedTerm(term);
  const {
    data: results,
    loading,
    error,
    reload,
  } = useQuery(
    async () => (await service.files.list({ search: search || undefined, pageSize: 8 })).items,
    [search],
    EMPTY_FILES,
  );
  const searching = loading || term.trim() !== search;

  return (
    <div className="space-y-4">
      <div className="relative">
        <MagnifyingGlass
          size={18}
          className="muted pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
        />
        <TextInput
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="File number or subject…"
          aria-label="Search the registry for the file to digitize"
          className="pl-10"
          autoFocus
        />
      </div>

      {searching ? (
        <RowSkeleton rows={3} />
      ) : error ? (
        <Notice text={error} onRetry={reload} />
      ) : results.length === 0 ? (
        <p className="muted text-sm">No matching file. Try a file number or another search term.</p>
      ) : (
        <ul className="divide-y divide-[var(--rr-border)] rounded-xl border border-base">
          {results.map((file) => (
            <li key={file.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="truncate font-mono text-[13px] font-semibold text-accent">
                  {file.fileNumber}
                </p>
                <p className="muted mt-0.5 truncate text-xs">{file.subject}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                icon={<Scan size={15} />}
                onClick={() => onOpenFile(file.id)}
              >
                Open studio
              </Button>
            </li>
          ))}
        </ul>
      )}

      {allowed('files.create') && (
        <Link
          to="/files/new?intent=digitize"
          className="focus-ring flex min-h-11 items-center justify-center gap-2 rounded-lg border border-dashed border-base text-sm font-semibold text-accent hover:bg-accent-soft"
        >
          <Plus size={16} weight="bold" /> Register a file
        </Link>
      )}
    </div>
  );
}

function useDebouncedTerm(value: string) {
  const [term, setTerm] = useState(value.trim());
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(value.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [value]);
  return term;
}

function StatFigure({ value, label }: { value: number; label: string }) {
  return (
    <div className="px-3 py-2.5 sm:px-4">
      <p className="text-xl font-semibold tabular-nums">{value.toLocaleString()}</p>
      <p className="muted text-xs">{label}</p>
    </div>
  );
}

function Notice({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-base bg-[var(--rr-bg)] px-3 py-2"
    >
      <p className="text-sm">{text}</p>
      <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

type WorkFilter =
  | 'all'
  | 'processing'
  | 'review'
  | 'attention'
  | 'attachment-ocr-failed'
  | 'studio-import-queued'
  | 'studio-import-failed'
  | 'marked-for-studio';

const WORK_FILTERS: WorkFilter[] = [
  'all',
  'processing',
  'review',
  'attention',
  'attachment-ocr-failed',
  'studio-import-queued',
  'studio-import-failed',
  'marked-for-studio',
];

export function workFilterFromParam(value: string | null): WorkFilter {
  return WORK_FILTERS.includes(value as WorkFilter) ? (value as WorkFilter) : 'all';
}

function formatJobTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function studioImportFailureMessage(code: string | null): string {
  const messages: Record<string, string> = {
    source_missing: 'the stored PDF is missing',
    source_changed: 'the attachment changed after this request',
    engine_disabled: 'the configured OCR engine is disabled',
    engine_unavailable: 'the configured OCR engine is unavailable',
    engine_timeout: 'OCR processing timed out',
    engine_failed: 'the OCR engine failed',
    format_invalid: 'the PDF could not be read in a supported format',
    resource_limit: 'the PDF exceeded a processing limit',
    source_unreadable: 'the stored PDF could not be read',
    recognition_failed: 'text recognition failed',
    job_missing: 'the import job could not be recovered',
    job_state_invalid: 'the import could not be finalized',
    replace_snapshot_missing: 'the replacement snapshot is missing',
    replace_snapshot_invalid: 'the replacement snapshot is invalid',
    staged_pages_incomplete: 'some imported pages were not staged',
    workspace_lock_timeout: 'the Studio workspace was busy',
    workspace_conflict: 'the Studio workspace changed during import',
    requester_inactive: 'the requesting account is no longer active',
    requester_permission_revoked: 'upload permission changed during import',
    approved_pages_require_admin: 'replacement requires an administrator',
    staged_content_missing: 'staged PDF page content is missing',
    staged_content_changed: 'staged PDF page content changed',
  };
  return code
    ? messages[code] ?? 'the PDF import could not be completed'
    : 'the PDF import could not be completed';
}

function Worklist({ onOpenStudio }: { onOpenStudio: () => void }) {
  const service = useService();
  const { allowed } = useSession();
  const [params, setParams] = useSearchParams();
  const [expandedFailedImportFileId, setExpandedFailedImportFileId] = useState<string | null>(null);
  const query = params.get('q') ?? '';
  const rawPage = Number.parseInt(params.get('page') ?? '1', 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawPageSize = Number.parseInt(params.get('pageSize') ?? '50', 10);
  const pageSize = [10, 25, 50].includes(rawPageSize) ? rawPageSize : 50;
  const filter = workFilterFromParam(params.get('status'));
  const search = useDebouncedTerm(query);
  const updateParams = (updates: Record<string, string | null>, replace = true) => {
    setExpandedFailedImportFileId(null);
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace });
  };

  const {
    data: result,
    loading,
    error,
    reload,
  } = useQuery(
    () => service.digitization.progressPage({ search, page, pageSize }),
    [search, page, pageSize],
    EMPTY_PROGRESS,
    ['digitization'],
  );
  const rows = result.items;
  const canReadAttachmentJobs = allowed('files.view');
  const canOpenStudio = allowed('studio.use');
  // Attachment OCR and import status are returned in the paged aggregate and
  // redacted by the API unless the caller can view files.
  const canReadStudioImportJobs = canReadAttachmentJobs;
  const {
    data: failedImportDetail,
    loading: failedImportDetailLoading,
    error: failedImportDetailError,
    reload: reloadFailedImportDetail,
  } = useQuery(
    async () => {
      if (!expandedFailedImportFileId || !canReadStudioImportJobs) return null;
      const outcome = await service.files.latestFailedStudioPdfImports(expandedFailedImportFileId);
      if (!outcome.ok) throw new Error(outcome.error);
      return outcome.value;
    },
    [expandedFailedImportFileId, canReadStudioImportJobs],
    null as StudioPdfImportFailureList | null,
    ['digitization'],
  );
  const processing = (row: FileDigitizationProgress) => row.pagesProcessing;
  const reviewing = (row: FileDigitizationProgress) => row.pagesPending + row.deliverablesPending;
  const attachmentTotals = rows.reduce(
    (total, row) => ({
      queued: total.queued + row.attachmentOcrQueued,
      running: total.running + row.attachmentOcrRunning,
      failed: total.failed + row.attachmentOcrFailed,
    }),
    { queued: 0, running: 0, failed: 0 },
  );
  const studioImportTotals = rows.reduce(
    (total, row) => ({
      requested: total.requested + row.studioImportsRequested,
      queued: total.queued + row.studioImportsQueued,
      running: total.running + row.studioImportsRunning,
      failed: total.failed + row.studioImportsFailed,
      completed: total.completed + row.studioImportsCompleted,
    }),
    { requested: 0, queued: 0, running: 0, failed: 0, completed: 0 },
  );
  const activeJobsPolling = useRef({ pageKey: '', attempts: 0 });
  const worklistPageKey = `${search}|${page}|${pageSize}`;
  const hasActiveJobs =
    attachmentTotals.queued > 0 ||
    attachmentTotals.running > 0 ||
    studioImportTotals.requested > 0 ||
    studioImportTotals.queued > 0 ||
    studioImportTotals.running > 0;

  useEffect(() => {
    if (activeJobsPolling.current.pageKey !== worklistPageKey) {
      activeJobsPolling.current = { pageKey: worklistPageKey, attempts: 0 };
    }
    if (!hasActiveJobs) {
      activeJobsPolling.current.attempts = 0;
      return;
    }
    if (loading) return;
    const delay = Math.min(3000 * 2 ** activeJobsPolling.current.attempts, 30000);
    const timer = window.setTimeout(() => {
      activeJobsPolling.current.attempts += 1;
      reload();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [worklistPageKey, hasActiveJobs, loading, reload]);

  const attachmentFilterReady = canReadAttachmentJobs && !loading && !error;
  const studioImportFilterReady = canReadStudioImportJobs;
  const attachmentFilterSelected = filter === 'attachment-ocr-failed';
  const selectedJobFilterLoading = attachmentFilterSelected && canReadAttachmentJobs && loading;
  const selectedJobFilterError = attachmentFilterSelected && canReadAttachmentJobs && Boolean(error);
  const visible = rows.filter((row) => {
    switch (filter) {
      case 'processing':
        return processing(row) > 0;
      case 'review':
        return reviewing(row) > 0;
      case 'attention':
        return row.pagesRejected + row.pagesDuplicate > 0;
      case 'attachment-ocr-failed':
        return attachmentFilterReady && row.attachmentOcrFailed > 0;
      case 'studio-import-queued':
        return studioImportFilterReady && row.studioImportsRequested + row.studioImportsQueued > 0;
      case 'studio-import-failed':
        return studioImportFilterReady && row.studioImportsFailed > 0;
      case 'marked-for-studio':
        return row.importsPending > 0;
      default:
        return true;
    }
  });
  const searchPending = query.trim() !== search;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-base bg-[var(--rr-surface)] sm:grid-cols-4 xl:grid-cols-7">
        <StatFigure value={result.total} label={search ? 'Files matching search' : 'Files in worklist'} />
        <StatFigure
          value={rows.reduce((sum, row) => sum + processing(row), 0)}
          label="Scan pages processing on this page"
        />
        <StatFigure
          value={rows.reduce((sum, row) => sum + row.importsPending, 0)}
          label="PDF attachments marked for Studio on this page"
        />
        {canReadAttachmentJobs && !error && (
          <>
            <StatFigure value={attachmentTotals.queued} label="Attachment OCR queued on this page" />
            <StatFigure value={attachmentTotals.running} label="Attachment OCR running on this page" />
            <StatFigure value={attachmentTotals.failed} label="Attachment OCR failed on this page" />
          </>
        )}
        {canReadStudioImportJobs && (
          <>
            <StatFigure value={studioImportTotals.requested} label="Studio imports requested on this page" />
            <StatFigure value={studioImportTotals.queued} label="Studio imports queued on this page" />
            <StatFigure value={studioImportTotals.running} label="Studio imports running on this page" />
            <StatFigure value={studioImportTotals.failed} label="Studio imports failed on this page" />
            <StatFigure value={studioImportTotals.completed} label="Studio imports completed on this page" />
          </>
        )}
        <StatFigure
          value={rows.reduce((sum, row) => sum + reviewing(row), 0)}
          label="Review items on this page"
        />
      </div>
      <Card padding={false} className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-base px-4 py-3">
          <div className="relative min-w-36 flex-1">
            <MagnifyingGlass
              size={17}
              className="muted pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
            />
            <TextInput
              type="search"
              value={query}
              onChange={(event) =>
                updateParams({ q: event.target.value || null, page: null })
              }
              placeholder="Find a file in the worklist…"
              aria-label="Search the worklist"
              className="pl-10"
            />
          </div>
          <SelectInput
            aria-label="Filter worklist by status"
            value={filter}
            className="w-auto"
            onChange={(event) => {
              const nextFilter = workFilterFromParam(event.target.value);
              updateParams({ status: nextFilter === 'all' ? null : nextFilter, page: null });
            }}
          >
            <option value="all">All files</option>
            <option value="processing">Processing</option>
            <option value="review">Awaiting review</option>
            <option value="attention">Needs attention</option>
            {canReadAttachmentJobs && (
              <option value="attachment-ocr-failed" disabled={!attachmentFilterReady}>
                Attachment OCR failed
              </option>
            )}
            {canReadStudioImportJobs && (
              <>
                <option value="studio-import-queued" disabled={!studioImportFilterReady}>
                  Studio import requested or queued
                </option>
                <option value="studio-import-failed" disabled={!studioImportFilterReady}>
                  Studio import failed
                </option>
              </>
            )}
            <option value="marked-for-studio">PDFs marked for Studio</option>
          </SelectInput>
        </div>
        <p className="muted px-4 pb-3 text-xs">
          Status filters apply to the current page. Search totals and paging include every matching
          file.
        </p>

        {error && (
          <div className="p-4">
            <Notice text="Could not load the digitization worklist." onRetry={reload} />
          </div>
        )}
        {canReadStudioImportJobs && import.meta.env.VITE_API_MODE !== 'http' && (
          <p className="muted px-4 pb-3 text-xs">
            Studio PDF import job tracking is unsupported in local demo mode.
          </p>
        )}
        {selectedJobFilterLoading ? (
          <p className="muted px-4 pb-4 text-sm" role="status">
            Loading job states for this page before applying the selected filter…
          </p>
        ) : selectedJobFilterError ? (
          <p className="muted px-4 pb-4 text-sm" role="status">
            This status filter is unavailable until its job states load. Retry above or choose another
            filter.
          </p>
        ) : (loading || searchPending) && rows.length === 0 ? (
          <div className="p-4">
            <RowSkeleton rows={4} />
          </div>
        ) : visible.length === 0 && !error && !loading && !searchPending ? (
          <div className="p-4">
            <EmptyState
              title={
                result.total === 0
                  ? search || filter !== 'all'
                    ? 'No matching files'
                    : 'The worklist is empty'
                  : 'No files on this page match the status filter'
              }
              description={
                result.total > 0
                  ? 'Clear the status filter or move to another page of the matching worklist.'
                  : search || filter !== 'all'
                    ? 'Adjust the search or status filter.'
                    : 'Open a record in Studio to add scan pages.'
              }
              action={
                result.total > 0 && filter !== 'all' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => updateParams({ status: null, page: null })}
                  >
                    Clear status filter
                  </Button>
                ) : !search && filter === 'all' && allowed('studio.use') ? (
                  <Button size="sm" icon={<Scan size={16} />} onClick={onOpenStudio}>
                    Choose a file
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className="divide-y divide-[var(--rr-border)]" aria-busy={loading}>
            {visible.map((row) => (
              <li
                key={row.fileId}
                className="grid min-w-0 items-start gap-3 p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto]"
              >
                <div className="min-w-0">
                  <Link
                    to={`/files/${row.fileId}`}
                    className="focus-ring block truncate rounded text-sm font-semibold hover:text-accent"
                    title={row.subject}
                  >
                    {row.subject || row.fileNumber || row.fileBarcode}
                  </Link>
                  <p className="muted mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span className="font-mono">{row.fileNumber || row.fileBarcode}</span>
                    {row.department && <span>{row.department}</span>}
                    {row.status && <StatusBadge status={row.status} />}
                  </p>
                  {row.lastActivityAt && (
                    <p className="muted mt-1 text-xs">
                      Last activity {new Date(row.lastActivityAt).toLocaleDateString()}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold tabular-nums">
                    {row.pagesTotal
                      ? `${row.pagesApproved} of ${row.pagesTotal} scan pages accepted`
                      : 'No scan pages yet'}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {canReadAttachmentJobs &&
                      !error &&
                      row.attachmentOcrQueued > 0 && (
                        <Badge tone="info">
                          {row.attachmentOcrQueued} attachment OCR queued
                        </Badge>
                      )}
                    {canReadStudioImportJobs &&
                      row.studioImportsRequested > 0 && (
                        <Badge tone="info">
                          {row.studioImportsRequested} Studio import requested
                        </Badge>
                      )}
                    {canReadStudioImportJobs &&
                      row.studioImportsQueued > 0 && (
                        <Badge tone="info">
                          {row.studioImportsQueued} Studio import queued
                        </Badge>
                      )}
                    {canReadStudioImportJobs &&
                      row.studioImportsRunning > 0 && (
                        <Badge tone="info">
                          {row.studioImportsRunning} Studio import running
                        </Badge>
                      )}
                    {canReadStudioImportJobs &&
                      row.studioImportsFailed > 0 && (
                        <button
                          type="button"
                          className="focus-ring rounded-full"
                          aria-expanded={expandedFailedImportFileId === row.fileId}
                          aria-controls={
                            expandedFailedImportFileId === row.fileId
                              ? `failed-studio-imports-${row.fileId}`
                              : undefined
                          }
                          onClick={() =>
                            setExpandedFailedImportFileId((current) =>
                              current === row.fileId ? null : row.fileId,
                            )
                          }
                        >
                          <Badge tone="danger">
                            {row.studioImportsFailed} Studio import failed · View sources
                          </Badge>
                        </button>
                      )}
                    {canReadStudioImportJobs &&
                      row.studioImportsCompleted > 0 && (
                        <Badge tone="neutral">
                          {row.studioImportsCompleted} Studio import completed
                        </Badge>
                      )}
                    {canReadAttachmentJobs &&
                      !error &&
                      row.attachmentOcrRunning > 0 && (
                        <Badge tone="info">
                          {row.attachmentOcrRunning} attachment OCR running
                        </Badge>
                      )}
                    {canReadAttachmentJobs &&
                      !error &&
                      row.attachmentOcrFailed > 0 && (
                        <Badge tone="danger">
                          {row.attachmentOcrFailed} attachment OCR failed
                        </Badge>
                      )}
                    {row.importsPending > 0 && (
                      <Badge tone="warning">{row.importsPending} PDFs marked for Studio</Badge>
                    )}
                    {row.pagesProcessing > 0 && (
                      <Badge tone="info">{row.pagesProcessing} processing</Badge>
                    )}
                    {row.pagesPending > 0 && (
                      <Badge tone="warning">{row.pagesPending} in review</Badge>
                    )}
                    {row.pagesRejected > 0 && (
                      <Badge tone="danger">{row.pagesRejected} rejected</Badge>
                    )}
                    {row.pagesDuplicate > 0 && (
                      <Badge tone="neutral">{row.pagesDuplicate} duplicates</Badge>
                    )}
                    {row.deliverablesPending > 0 && (
                      <Badge tone="warning">{row.deliverablesPending} PDF approvals</Badge>
                    )}
                    {row.deliverables > row.deliverablesPending && (
                      <Badge tone="neutral">{row.deliverables} built PDFs</Badge>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 lg:justify-end">
                  {reviewing(row) > 0 && allowed('digitization.review') && (
                    <LinkButton
                      to={`/review/${row.fileId}`}
                      size="sm"
                      variant="ghost"
                      icon={<ArrowRight size={15} />}
                    >
                      Review
                    </LinkButton>
                  )}
                  {allowed('studio.use') && (
                    <LinkButton
                      to={`/files/${row.fileId}/studio`}
                      size="sm"
                      variant="secondary"
                      icon={<Scan size={15} />}
                    >
                      Open Studio
                    </LinkButton>
                  )}
                </div>
                {canReadStudioImportJobs && expandedFailedImportFileId === row.fileId && (
                  <section
                    id={`failed-studio-imports-${row.fileId}`}
                    className="lg:col-span-3 rounded-lg border border-base bg-[var(--rr-bg)] p-3"
                    aria-label={`Latest failed Studio imports for ${row.fileNumber || row.fileBarcode}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Failed Studio PDF imports</h3>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={failedImportDetailLoading}
                        onClick={() => reloadFailedImportDetail()}
                      >
                        {failedImportDetailLoading ? 'Refreshing…' : 'Refresh details'}
                      </Button>
                    </div>
                    {failedImportDetailLoading ? (
                      <p className="muted mt-2 text-xs" role="status">
                        Loading latest failed attachment jobs…
                      </p>
                    ) : failedImportDetailError ? (
                      <div className="mt-2" role="alert">
                        <p className="text-xs text-[var(--rr-danger)]">
                          Failed import details could not be loaded: {failedImportDetailError}
                        </p>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="mt-2"
                          onClick={() => reloadFailedImportDetail()}
                        >
                          Retry details
                        </Button>
                      </div>
                    ) : failedImportDetail?.supported ? (
                      failedImportDetail.items.length > 0 ? (
                        <ul className="mt-2 divide-y divide-[var(--rr-border)]">
                          {failedImportDetail.items.map((failure) => (
                            <li
                              key={failure.documentId}
                              className="flex flex-wrap items-center justify-between gap-2 py-2"
                            >
                              <div className="min-w-0 text-xs">
                                <p className="font-semibold">
                                  {failure.filename} · v{failure.sourceVersion} · {failure.status}
                                </p>
                                <p className="muted mt-0.5">
                                  {failure.finishedAt
                                    ? `Finished ${formatJobTime(failure.finishedAt)}`
                                    : `Requested ${formatJobTime(failure.requestedAt)}`}
                                  {' · '}
                                  {failure.totalPages === null
                                    ? `${failure.pagesImported} pages imported`
                                    : `${failure.pagesImported} of ${failure.totalPages} pages imported`}
                                  {' · '}
                                  {studioImportFailureMessage(failure.failureCode)}
                                </p>
                              </div>
                              {canOpenStudio ? (
                                <LinkButton
                                  to={`/files/${row.fileId}/studio?source=${encodeURIComponent(
                                    documentVersionKey({
                                      source: 'document',
                                      id: failure.documentId,
                                    }),
                                  )}`}
                                  size="sm"
                                  variant="secondary"
                                >
                                  Open this PDF in Studio
                                </LinkButton>
                              ) : (
                                <span className="muted text-xs">
                                  Studio access is required to open this PDF.
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted mt-2 text-xs" role="status">
                          No latest failed import remains for this file. Refresh the worklist for current counts.
                        </p>
                      )
                    ) : (
                      <p className="muted mt-2 text-xs" role="status">
                        Durable Studio import details are unsupported in local demo mode.
                      </p>
                    )}
                    <p className="muted mt-2 text-[11px]">
                      This list shows only the latest import per PDF attachment. Existing Studio
                      permissions and retry rules still apply.
                    </p>
                  </section>
                )}
              </li>
            ))}
          </ul>
        )}
        {result.total > 0 && !error && (
          <Pagination
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            onPage={(nextPage) => updateParams({ page: String(nextPage) }, false)}
            onPageSize={(nextPageSize) =>
              updateParams({ pageSize: String(nextPageSize), page: null })
            }
            label="matching worklist files"
          />
        )}
      </Card>
    </div>
  );
}
