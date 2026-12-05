import { hideFileIds, useFeatures } from '../lib/features';
import { useFileLabels } from '../hooks/useFileLabels';
import { useState, type ReactNode } from 'react';
import { ArrowsClockwise, Clock, MagnifyingGlass, Scan } from '@phosphor-icons/react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { SelectInput, TextInput } from '../components/ui/Field';
import { EmptyState } from '../components/ui/EmptyState';
import { Pagination } from '../components/ui/Pagination';
import { RowSkeleton } from '../components/ui/Skeletons';
import { Flash } from '../components/ui/Flash';
import { useService, useQuery } from '../hooks/useService';
import { formatNumber } from '../lib/utils';
import type { MovementKind, MovementEvent, IssueRecord } from '../types';

const EMPTY_MOVEMENTS: MovementEvent[] = [];
const EMPTY_ISSUES: IssueRecord[] = [];
const DEFAULT_PAGE_SIZE = 10;
const MOVEMENT_WINDOW = import.meta.env.VITE_API_MODE === 'http' ? 1_000 : 300;

const KINDS: Array<MovementKind | 'All'> = [
  'All',
  'Issue',
  'Return',
  'Location change',
  'Digitization',
  'File created',
  'Relocation',
];

const KIND_TONE: Record<MovementKind, 'success' | 'warning' | 'info' | 'neutral'> = {
  Issue: 'warning',
  Return: 'success',
  'Location change': 'info',
  Digitization: 'info',
  'File created': 'neutral',
  Relocation: 'neutral',
};

/**
 * Movement log driven by the events the write services append.
 *
 * Nothing here is hardcoded: issuing a file on the issue desk or relocating one
 * from its detail page shows up here immediately. Both reads are async, so the
 * filters drive `useQuery` deps and the rows render once the service answers.
 */
export function MovementPage() {
  const { barcode } = useFeatures();
  const service = useService();

  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<MovementKind | 'All'>('All');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const { data: rows, loading } = useQuery(
    () => service.movements.list({ search, kind, limit: MOVEMENT_WINDOW }),
    [search, kind],
    EMPTY_MOVEMENTS,
    // Any write produces a movement event; this is the live log.
    ['movements'],
  );
  const pagedRows = rows.slice((page - 1) * pageSize, page * pageSize);
  // Overdue receipts and the unfiltered total do not depend on the filters above,
  // so they are asked for once rather than on every keystroke.
  const { data: overdue } = useQuery(() => service.issues.overdue(), [], EMPTY_ISSUES, ['issues']);
  const labels = useFileLabels(
    rows.filter((row) => !row.fileNumber).map((row) => row.fileBarcode),
    !barcode,
  );
  const todayCount = rows.filter(
    (row) => row.at.slice(0, 10) === new Date().toISOString().slice(0, 10),
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Movement log"
        description="Issue, return, relocation and digitization events, newest first. Counts and pages cover the returned event window only."
      />

      <section className="grid gap-4 md:grid-cols-3">
        <Mini
          icon={<Scan />}
          label="Events in view"
          value={formatNumber(rows.length)}
          note="Filtered"
        />
        <Mini
          icon={<ArrowsClockwise />}
          label="Events today"
          value={formatNumber(todayCount)}
          note="Since midnight"
        />
        <Mini
          icon={<Clock />}
          label="Overdue receipts"
          value={formatNumber(overdue.length)}
          note="Needs follow-up"
          tone="warning"
        />
      </section>

      <Card padding={false} className="overflow-hidden">
        <div className="grid gap-3 border-b border-base p-4 lg:grid-cols-[1.4fr_1fr]">
          <div className="relative">
            <MagnifyingGlass
              className="muted absolute left-3.5 top-1/2 -translate-y-1/2"
              size={17}
            />
            <TextInput
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder={
                barcode
                  ? 'Barcode, subject, actor, from or to…'
                  : 'File number, subject, actor, from or to…'
              }
              className="pl-10"
              aria-label="Search movement log"
            />
          </div>
          <SelectInput
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as MovementKind | 'All');
              setPage(1);
            }}
            aria-label="Filter by movement kind"
          >
            {KINDS.map((item) => (
              <option key={item} value={item}>
                {item === 'All' ? 'All movement kinds' : item}
              </option>
            ))}
          </SelectInput>
        </div>

        <p className="border-b border-base px-4 py-3 text-xs muted">
          Showing at most the latest {MOVEMENT_WINDOW.toLocaleString('en-IN')} matching events (
          {import.meta.env.VITE_API_MODE === 'http' ? 'API' : 'demo'} window). Search, counts and
          pages apply only to this returned set.
        </p>

        {loading && rows.length === 0 ? (
          <RowSkeleton rows={7} />
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No movement events match"
              description="Clear the filters, or issue a file from the issue desk to see a new event appear here."
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--rr-border)]">
            {pagedRows.map((row) => (
              <div
                key={row.id}
                className="grid gap-4 p-5 lg:grid-cols-[1.1fr_.9fr_1fr_auto] lg:items-center"
              >
                <div className="min-w-0">
                  <p className="font-mono text-xs text-accent">
                    {barcode ? row.fileBarcode : row.fileNumber || labels[row.fileBarcode] || '—'}
                  </p>
                  <p className="mt-2 text-sm font-semibold">{row.subject}</p>
                  <p className="muted mt-1 text-[11px] leading-5">
                    {hideFileIds(row.detail, barcode)}
                  </p>
                </div>
                <div>
                  <p className="muted text-[10px] uppercase tracking-wider">From</p>
                  <p className="mt-1 text-xs">{row.from}</p>
                </div>
                <div>
                  <p className="muted text-[10px] uppercase tracking-wider">To</p>
                  <p className="mt-1 text-xs">{row.to}</p>
                </div>
                <div className="flex flex-col items-start gap-2 lg:items-end">
                  <Badge tone={KIND_TONE[row.kind]}>{row.kind}</Badge>
                  <span className="text-[11px] muted">{row.at}</span>
                  <span className="text-[11px] muted">by {row.actor}</span>
                </div>
              </div>
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={rows.length}
            onPage={setPage}
            onPageSize={(nextPageSize) => {
              setPage(1);
              setPageSize(nextPageSize);
            }}
            label="movement events"
          />
        )}
      </Card>

      {overdue.length > 0 && (
        <Flash
          tone="danger"
          text={`${overdue.length} receipt(s) are past their due date: ${overdue
            .map((issue) => issue.receiptNumber)
            .join(', ')}.`}
        />
      )}
    </div>
  );
}

function Mini({
  icon,
  label,
  value,
  note,
  tone = 'neutral',
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
  tone?: 'neutral' | 'warning';
}) {
  return (
    <Card>
      <div className="flex items-center gap-3">
        <div
          className={`rounded-lg p-2 ${tone === 'warning' ? 'text-[var(--rr-warning)]' : 'text-accent'}`}
          style={
            tone === 'warning'
              ? { background: 'color-mix(in srgb, var(--rr-warning) 12%, transparent)' }
              : undefined
          }
        >
          {icon}
        </div>
        <div>
          <p className="text-xs font-semibold">{label}</p>
          <p className="mt-1 text-xl font-semibold">{value}</p>
          <p className="muted text-[10px]">{note}</p>
        </div>
      </div>
    </Card>
  );
}
