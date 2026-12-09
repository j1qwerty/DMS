import { useState } from 'react';
import { DownloadSimple, Table } from '@phosphor-icons/react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { Pagination } from '../components/ui/Pagination';
import { RowSkeleton } from '../components/ui/Skeletons';
import { useFlash, useQuery, useService, useSession } from '../hooks/useService';
import { dataSource } from '../services';
import { cn } from '../lib/utils';
import type { ReportDefinition, ReportKey } from '../types';
import type { ReportResult } from '../services/contracts';

const PAGE_SIZE = 12;
function formatGeneratedAt(value: string): string {
  // The local adapter's timestamp has no suffix, but is made from toISOString()
  // and therefore represents UTC too. Make that explicit instead of letting the
  // browser silently reinterpret it in each operator's local timezone.
  const utcValue = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}:00Z`
    : value;
  const date = new Date(utcValue);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(date);
}

/**
 * Reports, redesigned: no card gallery — one tab per report, the table right
 * under it. A tab builds its report on demand, so the page never compiles the
 * whole registry to decide what to show. Exports stay CSV and audited.
 */
export function ReportsPage() {
  const service = useService();
  const { allowed } = useSession();
  const { success, danger } = useFlash();

  const {
    data: definitions,
    loading: definitionsLoading,
    error: definitionsError,
    reload: reloadDefinitions,
  } = useQuery(
    () => service.reports.definitions(),
    [],
    [] as ReportDefinition[],
  );

  const [active, setActive] = useState<ReportKey | null>(null);
  const [exporting, setExporting] = useState(false);
  const [page, setPage] = useState(1);

  // Default to the first available report. The query key changes with the
  // selected tab, so useQuery discards responses from reports left in flight.
  const reportKey = active ?? definitions[0]?.key ?? null;
  const reportQuery = useQuery(
    () => (reportKey ? service.reports.build(reportKey) : Promise.resolve(null)),
    [reportKey],
    null as ReportResult | null,
  );
  const result = reportQuery.data;

  const runExport = async () => {
    if (!allowed('reports.export') || !reportKey || !result || exporting) return;
    setExporting(true);
    try {
      const exported = await service.reports.exportCsv(reportKey);
      const title = activeDefinition?.title ?? 'Report';
      const count = exported.rowCount;
      const scope = exported.isTruncated
        ? ` The CSV contains ${count?.toLocaleString('en-IN') ?? 'a bounded number of'} row(s) out of ${exported.totalRowCount?.toLocaleString('en-IN') ?? 'the matching scope'}.`
        : count !== undefined
          ? ` The CSV contains ${count.toLocaleString('en-IN')} row(s).`
          : ' The API applied this report’s bounded export scope; see the preview for the returned-row and cap details.';
      success(`${title} CSV downloaded.${scope}`);
    } catch (error) {
      danger(error instanceof Error ? error.message : 'The report could not be exported.');
    } finally {
      setExporting(false);
    }
  };

  const rows = result ? result.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) : [];
  const activeDefinition = definitions.find((def) => def.key === reportKey);
  const returnedRowCount = result?.rowCount ?? result?.rows.length ?? 0;
  const totalRowCount = result?.totalRowCount ?? returnedRowCount;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        description="Built live from the same data the desks write — pick a tab, read the table, export CSV."
        actions={
          allowed('reports.export') && (
            <Button
              icon={<DownloadSimple size={17} />}
              onClick={runExport}
              disabled={!result || exporting}
            >
              {exporting ? 'Exporting…' : 'Export CSV'}
            </Button>
          )
        }
      />

      {/* One tab per report kind; the table follows directly. */}
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto rounded-xl border border-base bg-[var(--rr-bg)] p-1.5">
        {definitions.map((definition) => (
          <button
            key={definition.key}
            type="button"
            onClick={() => {
              setActive(definition.key);
              setPage(1);
            }}
            title={definition.description}
            className={cn(
              'focus-ring inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold transition',
              reportKey === definition.key
                ? 'bg-[var(--rr-accent-fill)] text-white shadow-sm'
                : 'text-[var(--rr-muted)] hover:bg-[var(--rr-surface-2)] hover:text-[var(--rr-text)]',
            )}
          >
            {definition.title}
          </button>
        ))}
        {definitions.length === 0 && definitionsLoading && (
          <span className="muted p-2 text-xs" role="status">
            Loading reports…
          </span>
        )}
        {definitions.length === 0 && !definitionsLoading && !definitionsError && (
          <span className="muted p-2 text-xs">No reports are available.</span>
        )}
        {definitions.length > 0 && definitionsError && (
          <div className="flex min-w-0 items-center gap-2 px-2 text-xs" role="status">
            <span className="text-[var(--rr-danger)]">Could not refresh report options.</span>
            <Button
              size="sm"
              variant="ghost"
              disabled={definitionsLoading}
              onClick={reloadDefinitions}
            >
              Retry
            </Button>
          </div>
        )}
      </div>

      <Card padding={false} className="overflow-hidden">
        {/* table header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-base px-5 py-4">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-semibold">
              <Table size={16} className="text-accent" />
              {activeDefinition?.title ?? '—'}
            </p>
            <p className="muted mt-0.5 truncate text-xs">
              {activeDefinition?.description ?? ''}
              {result
                ? ` · ${returnedRowCount.toLocaleString('en-IN')} returned row(s) · generated ${formatGeneratedAt(result.generatedAt)}`
                : ''}
            </p>
            {result ? (
              <p className="muted mt-1 text-xs" role="note">
                {dataSource === 'api'
                  ? `The API returned ${returnedRowCount.toLocaleString('en-IN')} row(s)${
                      result.isTruncated
                        ? ` out of ${totalRowCount.toLocaleString('en-IN')} matching rows`
                        : ''
                    }.`
                  : `The local demo returned ${returnedRowCount.toLocaleString('en-IN')} row(s).`}{' '}
                {result.isTruncated
                  ? 'This result is capped at 5,000 rows; the total includes matching rows beyond the returned set. '
                  : ''}
                The table shows up to {PAGE_SIZE} rows per page. The app has no configured display
                timezone; timestamps here are shown in UTC.
              </p>
            ) : null}
          </div>
          {result && (
            <Badge tone="neutral">{result.definition.legacySource.split('·')[0].trim()}</Badge>
          )}
        </div>

        {reportQuery.error && result && !reportQuery.loading && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 border-b border-base px-5 py-3 text-sm"
            role="status"
          >
            <span className="text-[var(--rr-danger)]">
              Refresh failed. Showing the last loaded rows. {reportQuery.error}
            </span>
            <Button size="sm" variant="secondary" onClick={reportQuery.reload}>
              Retry
            </Button>
          </div>
        )}

        {!reportKey && definitionsLoading ? (
          <div className="p-4">
            <RowSkeleton rows={6} />
          </div>
        ) : !reportKey && definitionsError ? (
          <div className="p-6" role="alert">
            <EmptyState
              title="Could not load reports"
              description={definitionsError}
              action={
                <Button
                  variant="secondary"
                  disabled={definitionsLoading}
                  onClick={reloadDefinitions}
                >
                  Retry
                </Button>
              }
            />
          </div>
        ) : !reportKey ? (
          <div className="p-6">
            <EmptyState
              title="No reports available"
              description="No reports are currently configured for this workspace."
            />
          </div>
        ) : reportQuery.loading || (reportKey && !result && !reportQuery.error) ? (
          <div className="p-4">
            <RowSkeleton rows={6} />
          </div>
        ) : reportQuery.error && !result ? (
          <div className="p-6" role="alert">
            <EmptyState
              title="Could not build this report"
              description={reportQuery.error}
              action={
                <Button variant="secondary" onClick={reportQuery.reload}>
                  Retry
                </Button>
              }
            />
          </div>
        ) : !result || result.rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No rows for this report"
              description="There is nothing to report on yet — the tables fill as the desks write data."
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead>
                  <tr className="border-b border-base text-xs uppercase tracking-wider text-[var(--rr-muted)]">
                    {result.columns.map((column) => (
                      <th key={column} className="px-4 py-3 font-semibold">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--rr-border)]">
                  {rows.map((row, index) => (
                    <tr
                      key={`${active}-${(page - 1) * PAGE_SIZE + index}`}
                      className="transition hover:bg-[var(--rr-surface-2)]"
                    >
                      {row.map((cell, cellIndex) => (
                        <td
                          key={cellIndex}
                          className={cn(
                            'px-4 py-3 text-[13px]',
                            cellIndex === 0 && 'font-semibold',
                          )}
                        >
                          {String(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="border-t border-base p-4">
              <Pagination
                page={page}
                pageSize={PAGE_SIZE}
                total={result.rows.length}
                onPage={setPage}
              />
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
