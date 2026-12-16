import { useEffect } from 'react';
import { useFeatures } from '../lib/features';
import { ArrowRight, Funnel, MagnifyingGlass, MapPin } from '@phosphor-icons/react';
import { Link, useSearchParams } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { SelectInput } from '../components/ui/Field';
import { EmptyState } from '../components/ui/EmptyState';
import { RowSkeleton } from '../components/ui/Skeletons';
import { Pagination } from '../components/ui/Pagination';
import { StatusBadge } from '../components/ui/Flash';
import { PageHeader } from '../components/ui/PageHeader';
import { DecorativeField } from '../components/DecorativeField';
import { useQuery, useService } from '../hooks/useService';
import type { FileStatus, RecordFile } from '../types';
import type { Page } from '../services/contracts';

const STATUSES: Array<FileStatus | 'All'> = [
  'All',
  'Available',
  'Issued',
  'Under Digitization',
  'Missing',
  'Archived',
];

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE = 1_000_000;
const EMPTY: Page<RecordFile> = { items: [], total: 0, page: 1, pageSize: DEFAULT_PAGE_SIZE };

function positivePage(value: string | null): number {
  if (!value || !/^\d+$/.test(value)) return 1;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_PAGE ? parsed : 1;
}

/**
 * Global search across the registry.
 *
 * Search uses the shared paged registry service in API and local modes. Filters
 * and page selection live in the URL so a query can be refreshed or shared.
 */
export function SearchPage() {
  const { barcode, recordRoom, maps } = useFeatures();
  const service = useService();
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const statusValue = params.get('status');
  const status: FileStatus | 'All' = STATUSES.includes(statusValue as FileStatus)
    ? (statusValue as FileStatus)
    : 'All';
  const department = params.get('department') || 'All';
  const eOfficeValue = params.get('eOffice');
  const eOfficeStatus: 'All' | 'Linked' | 'Not linked' =
    eOfficeValue === 'Linked' || eOfficeValue === 'Not linked' ? eOfficeValue : 'All';
  const page = positivePage(params.get('page'));
  const parsedPageSize = Number.parseInt(params.get('pageSize') ?? '', 10);
  const pageSize = [10, 25, 50].includes(parsedPageSize) ? parsedPageSize : DEFAULT_PAGE_SIZE;

  const updateQuery = (updates: Record<string, string | null>, replace = false) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(updates)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace });
  };

  const { data: result, loading, error, reload } = useQuery(
    () => service.files.list({ search: query, status, department, eOfficeStatus, page, pageSize }),
    [query, status, department, eOfficeStatus, page, pageSize],
    EMPTY,
  );
  const { data: departments } = useQuery(() => service.files.departments(), [], [] as string[]);

  useEffect(() => {
    if (loading || error) return;
    const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
    if (page <= lastPage) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (lastPage > 1) next.set('page', String(lastPage));
        else next.delete('page');
        return next;
      },
      { replace: true },
    );
  }, [error, loading, page, pageSize, result.total, setParams]);

  const clearSearch = () =>
    updateQuery(
      { q: null, status: null, department: null, eOffice: null, page: null, pageSize: null },
      false,
    );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Search the registry"
        description="Find a record by its number, subject, department, status, or e-office reference."
      />

      <section className="relative overflow-hidden rounded-2xl border border-base bg-[var(--rr-surface)] p-5">
        <div className="pointer-events-none absolute -left-8 bottom-0 h-24 w-36 opacity-25">
          <img src="/decorative/geo-03.svg" alt="" className="h-full w-full" />
        </div>
        <DecorativeField variant={4} className="-right-7 -top-8 w-48" />
        <div className="relative flex flex-col gap-3 lg:flex-row">
          <div className="relative flex-1">
            <MagnifyingGlass
              className="absolute left-4 top-1/2 -translate-y-1/2 text-accent"
              size={20}
            />
            <input
              autoFocus
              value={query}
              onChange={(event) =>
                updateQuery({ q: event.target.value || null, page: null }, true)
              }
              className="focus-ring h-12 w-full rounded-xl border border-base bg-[var(--rr-bg)] pl-12 pr-4 text-sm outline-none"
              placeholder="Try RF-0000124587, REV/2021/4587, land acquisition or Revenue"
              aria-label="Search the registry"
            />
          </div>
          <SelectInput
            value={department}
            onChange={(event) =>
              updateQuery(
                { department: event.target.value === 'All' ? null : event.target.value, page: null },
              )
            }
            aria-label="Department"
            className="lg:w-52"
          >
            <option value="All">All departments</option>
            {departments.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            value={status}
            onChange={(event) =>
              updateQuery({
                status: event.target.value === 'All' ? null : event.target.value,
                page: null,
              })
            }
            aria-label="Status"
            className="lg:w-48"
          >
            {STATUSES.map((item) => (
              <option key={item} value={item}>
                {item === 'All' ? 'All statuses' : item}
              </option>
            ))}
          </SelectInput>
          <SelectInput
            value={eOfficeStatus}
            onChange={(event) =>
              updateQuery({
                eOffice: event.target.value === 'All' ? null : event.target.value,
                page: null,
              })
            }
            aria-label="E-office link"
            className="lg:w-48"
          >
            <option value="All">E-office: all</option>
            <option value="Linked">Linked to e-office</option>
            <option value="Not linked">Not linked to e-office</option>
          </SelectInput>
        </div>
        <p className="muted relative mt-3 flex items-center gap-1.5 text-[11px]">
          <Funnel size={13} />
          Search checks registry details and saved OCR on digitized scan pages. With the API, it also
          checks saved OCR for the newest uploaded attachment version. OCR held only in legacy
          sidecar files may not be searchable until imported; the search does not read PDF bytes
          directly.
        </p>
      </section>

      {error && (
        <section
          className="surface-flat flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between"
          role="alert"
        >
          <div>
            <p className="text-sm font-semibold">Search could not be loaded.</p>
            <p className="muted mt-1 text-xs">{error}</p>
          </div>
          <Button variant="secondary" onClick={reload} disabled={loading}>
            {loading ? 'Retrying…' : 'Retry search'}
          </Button>
        </section>
      )}

      {(result.total > 0 || loading) && !error && (
        <Pagination
          page={result.page || page}
          pageSize={result.pageSize || pageSize}
          total={result.total}
          collectionTotal={result.collectionTotal}
          collectionTotalKind={result.collectionTotalKind}
          onPage={(nextPage) => updateQuery({ page: String(nextPage) })}
          onPageSize={(nextSize) => updateQuery({ pageSize: String(nextSize), page: null })}
          label="matching records"
        />
      )}

      {loading && result.items.length === 0 ? (
        <RowSkeleton rows={7} />
      ) : error ? null : result.items.length === 0 ? (
        <EmptyState
          title="Nothing matched that search"
          description={
            barcode
              ? 'Try an exact or partial barcode, a file number, a department, or clear the filters.'
              : 'Try a file number, a department, or clear the filters.'
          }
          action={<Button variant="ghost" onClick={clearSearch}>Clear search</Button>}
        />
      ) : (
        <div className="space-y-3">
          {result.items.map((file) => (
            <Link
              key={file.id}
              to={
                maps &&
                (file.recordKind === 'Map' || file.documentSize === 'A0' || file.fileType === 'Map')
                  ? `/files/${file.id}/map`
                  : `/files/${file.id}`
              }
              className="block rounded-2xl border border-base bg-[var(--rr-surface)] p-5 transition hover:border-[var(--rr-accent)]"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={file.status} />
                    {barcode && <span className="font-mono text-xs muted">{file.fileBarcode}</span>}
                    <Badge tone="neutral">
                      {file.recordKind ??
                        (file.documentSize === 'A0' || file.fileType === 'Map' ? 'Map' : 'File')}
                    </Badge>
                    <Badge tone={file.eOfficeReference?.trim() ? 'success' : 'neutral'}>
                      {file.eOfficeReference?.trim() ? 'E-office linked' : 'Not linked'}
                    </Badge>
                    {file.matchedVia === 'ocr' && (
                      <Badge tone="info" title="No registry details matched this query.">
                        OCR-only match
                      </Badge>
                    )}
                  </div>
                  <h2 className="mt-3 text-lg font-semibold tracking-tight">{file.subject}</h2>
                  <p className="muted mt-1 text-sm">
                    {file.fileNumber} · {file.department} · {file.year}
                  </p>
                  <p className="muted mt-3 max-w-3xl text-sm leading-6">{file.description}</p>
                  {file.eOfficeReference?.trim() && (
                    <p className="mt-2 break-all font-mono text-xs muted">
                      E-office reference: {file.eOfficeReference}
                    </p>
                  )}
                  {file.holder && (
                    <p className="mt-3 text-xs text-[var(--rr-warning)]">
                      Currently with {file.holder}
                    </p>
                  )}
                </div>
                {recordRoom && (
                  <div className="min-w-0 rounded-xl bg-[var(--rr-bg)] p-4 lg:w-[360px]">
                    <div className="flex items-center gap-2 text-xs font-bold text-accent">
                      <MapPin size={16} /> Physical location
                    </div>
                    <p className="mt-2 text-xs leading-5">{file.location || 'Location not recorded'}</p>
                    <p className="mt-3 text-[10px] uppercase tracking-[0.12em] muted">
                      Approx shelf position
                    </p>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--rr-surface-2)]">
                      <div
                        className="h-full rounded-full bg-[var(--rr-accent)]"
                        style={{ width: `${Math.max(0, Math.min(100, file.position))}%` }}
                      />
                    </div>
                    <p className="mt-1 text-right text-[10px] muted">
                      {Math.max(0, Math.min(100, file.position))}% along shelf
                    </p>
                  </div>
                )}
              </div>
              <div className="mt-4 flex items-center justify-end gap-1 text-xs font-semibold text-accent">
                {maps &&
                (file.recordKind === 'Map' || file.documentSize === 'A0' || file.fileType === 'Map')
                  ? 'Open map record'
                  : 'Open record'}{' '}
                <ArrowRight size={14} />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
