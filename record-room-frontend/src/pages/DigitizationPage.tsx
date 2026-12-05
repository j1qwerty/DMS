import { useEffect, useState } from 'react';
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
import type { FileDigitizationProgress, Page } from '../services/contracts';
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

type WorkFilter = 'all' | 'processing' | 'review' | 'attention';

function Worklist({ onOpenStudio }: { onOpenStudio: () => void }) {
  const service = useService();
  const { allowed } = useSession();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const rawPage = Number.parseInt(params.get('page') ?? '1', 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawPageSize = Number.parseInt(params.get('pageSize') ?? '50', 10);
  const pageSize = [10, 25, 50].includes(rawPageSize) ? rawPageSize : 50;
  const [filter, setFilter] = useState<WorkFilter>('all');
  const search = useDebouncedTerm(query);
  const updateParams = (updates: Record<string, string | null>, replace = true) => {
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
  const processing = (row: FileDigitizationProgress) => row.pagesProcessing;
  const reviewing = (row: FileDigitizationProgress) => row.pagesPending + row.deliverablesPending;
  const visible = rows.filter((row) =>
    filter === 'processing'
      ? processing(row) > 0
      : filter === 'review'
        ? reviewing(row) > 0
        : filter === 'attention'
          ? row.pagesRejected + row.pagesDuplicate > 0
          : true,
  );
  const searchPending = query.trim() !== search;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-base bg-[var(--rr-surface)] sm:grid-cols-4">
        <StatFigure value={result.total} label={search ? 'Files matching search' : 'Files in worklist'} />
        <StatFigure
          value={rows.reduce((sum, row) => sum + processing(row), 0)}
          label="Scan pages processing on this page"
        />
        <StatFigure
          value={rows.reduce((sum, row) => sum + row.importsPending, 0)}
          label="PDF imports pending on this page"
        />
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
              setFilter(event.target.value as WorkFilter);
              updateParams({ page: null });
            }}
          >
            <option value="all">All files</option>
            <option value="processing">Processing</option>
            <option value="review">Awaiting review</option>
            <option value="attention">Needs attention</option>
          </SelectInput>
        </div>
        <p className="muted px-4 pb-3 text-xs">
          Stage filters apply to the current page. Search totals and paging include every matching file.
        </p>

        {error && (
          <div className="p-4">
            <Notice text="Could not load the digitization worklist." onRetry={reload} />
          </div>
        )}
        {(loading || searchPending) && rows.length === 0 ? (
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
                  : 'No files on this page match the stage filter'
              }
              description={
                result.total > 0
                  ? 'Clear the stage filter or move to another page of the matching worklist.'
                  : search || filter !== 'all'
                    ? 'Adjust the search or status filter.'
                    : 'Open a record in Studio to add scan pages.'
              }
              action={
                result.total > 0 && filter !== 'all' ? (
                  <Button size="sm" variant="ghost" onClick={() => setFilter('all')}>
                    Clear stage filter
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
                    {row.importsPending > 0 && (
                      <Badge tone="info">{row.importsPending} PDF imports</Badge>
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
