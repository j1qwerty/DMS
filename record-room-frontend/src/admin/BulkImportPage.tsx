import { useFeatures } from '../lib/features';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle, Paperclip, UploadSimple, WarningCircle } from '@phosphor-icons/react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Field, TextArea, TextInput } from '../components/ui/Field';
import { EmptyState } from '../components/ui/EmptyState';
import { useFlash, useQuery, useService } from '../hooks/useService';
import { downloadCsv, slugify, toCsv } from '../lib/csv';
import type { BulkImportJob, BulkImportJobSummary, BulkImportRow } from '../types';
import type { Page } from '../services/contracts';

const RESULT_TONE: Record<BulkImportRow['result'], 'success' | 'danger' | 'warning' | 'neutral'> = {
  Accepted: 'success',
  'Duplicate barcode': 'warning',
  'Unknown shelf': 'danger',
  'Inactive shelf': 'danger',
  'Invalid row': 'danger',
};

const SAMPLE = `barcode,subject,shelf
RF-0000301005,Village panchayat land record,RM01001SH01
RF-0000301006,Canal maintenance estimate,RM01001SH01
RF-0000124587,Duplicate of an existing row,RM01005SH03
RF-0000301007,Row pointing at a missing shelf,RM09999SH01`;

/**
 * Bulk ingest for the registry.
 *
 * Legacy `bulk_upload` staged renamed folders and `renaming_process` committed
 * them. Here a CSV is validated against the unique barcode index and the shelf
 * barcode table first, and the operator sees every rejected row before
 * committing anything.
 */
export function BulkImportPage() {
  const { barcode } = useFeatures();
  // The CSV header keeps its names (the importer reads them); only the labels change.
  const fileIdLabel = barcode ? 'Barcode' : 'File ID';
  const shelfIdLabel = barcode ? 'Shelf barcode' : 'Shelf ID';
  const service = useService();
  const [searchParams, setSearchParams] = useSearchParams();

  const [folder, setFolder] = useState('bulk/Temp00432/');
  const [csv, setCsv] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const jobId = searchParams.get('job');
  const [validating, setValidating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [reconcilingJobId, setReconcilingJobId] = useState<string | null>(null);
  const [reconciledJob, setReconciledJob] = useState<{
    id: string;
    value: BulkImportJob | null;
  } | null>(null);
  const [reconciliationError, setReconciliationError] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const actionInFlight = useRef(false);
  const { success, danger } = useFlash();

  const selectJob = (id: string | null) => {
    setReconciledJob(null);
    setReconciliationError(null);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (id) next.set('job', id);
      else next.delete('job');
      return next;
    });
  };

  const {
    data: jobs,
    loading: loadingJobs,
    error: jobsError,
    reload: reloadJobs,
  } = useQuery(
    () => service.bulk.jobs({ page: historyPage, pageSize: 25 }),
    [historyPage],
    { items: [], total: 0, page: 1, pageSize: 25 } as Page<BulkImportJobSummary>,
  );

  const refreshAuthoritativeJob = async (id: string): Promise<BulkImportJob | null | undefined> => {
    setReconcilingJobId(id);
    setReconciliationError(null);
    try {
      const latest = await service.bulk.job(id);
      setReconciledJob({ id, value: latest });
      reloadJob();
      reloadJobs();
      return latest;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not refresh the batch status.';
      setReconciliationError({ id, message });
      return undefined;
    } finally {
      setReconcilingJobId((current) => (current === id ? null : current));
    }
  };
  const {
    data: job,
    loading: loadingJob,
    error: jobError,
    reload: reloadJob,
  } = useQuery(
    () => (jobId ? service.bulk.job(jobId) : Promise.resolve(null)),
    [jobId],
    null as BulkImportJob | null,
  );
  const displayedJob = reconciledJob?.id === jobId ? reconciledJob.value : job;
  const displayedReconciliationError =
    reconciliationError?.id === jobId ? reconciliationError.message : null;

  const validate = async () => {
    if (actionInFlight.current || validating || committing) return;
    actionInFlight.current = true;
    setValidating(true);
    try {
      const result = await service.bulk.validateCsv(csv, folder);
      if (!result.ok) {
        danger(result.error);
        return;
      }
      selectJob(result.value.id);
      const duplicateText = result.value.duplicates
        ? `, including ${result.value.duplicates} duplicate barcode(s)`
        : '';
      (result.value.accepted > 0 ? success : danger)(
        `${result.value.rows.length} row(s) validated: ${result.value.accepted} accepted, ${result.value.rejected} rejected${duplicateText}. Review each row before committing.`,
      );
      // Validating stages a job, so it belongs at the top of the import history.
      setHistoryPage(1);
      reloadJobs();
    } catch (cause) {
      danger(cause instanceof Error ? cause.message : 'Validation failed. Keep the CSV and try again.');
    } finally {
      actionInFlight.current = false;
      setValidating(false);
    }
  };

  const commit = async () => {
    if (
      !displayedJob ||
      displayedJob.status === 'Committed' ||
      displayedReconciliationError ||
      reconcilingJobId === jobId ||
      actionInFlight.current ||
      committing ||
      validating
    )
      return;
    const jobToCommit = displayedJob;
    actionInFlight.current = true;
    setCommitting(true);
    try {
      const result = await service.bulk.commit(jobToCommit.id);
      if (!result.ok) {
        danger(result.error);
        await refreshAuthoritativeJob(jobToCommit.id);
        return;
      }
      const duplicateText = result.value.duplicates
        ? `, including ${result.value.duplicates} duplicate barcode(s)`
        : '';
      success(
        `Committed ${result.value.accepted} registry row(s) from ${result.value.filename}. ${result.value.rejected} row(s) remain excluded${duplicateText}; review their row details.`,
      );
      // Committing flips the job status and writes registry rows, so both the
      // open job and the history have to come back from the API.
      await refreshAuthoritativeJob(jobToCommit.id);
    } catch (cause) {
      danger(
        cause instanceof Error
          ? `Commit failed: ${cause.message}. Check the job status before retrying.`
          : 'Commit failed. Check the job status before retrying.',
      );
      await refreshAuthoritativeJob(jobToCommit.id);
    } finally {
      actionInFlight.current = false;
      setCommitting(false);
    }
  };

  const exportRows = (rows: BulkImportRow[], name: string) => {
    downloadCsv(
      `${slugify(name)}-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        ['Row', fileIdLabel, 'Subject', shelfIdLabel, 'Result', 'Detail'],
        rows.map((row) => [
          row.rowNo,
          row.fileBarcode,
          row.subject,
          row.shelfBarcode,
          row.result,
          row.detail,
        ]),
      ),
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bulk import"
        description="Validate a staged batch before committing; nothing is written until you confirm."
      />

      <div className="grid gap-5 xl:grid-cols-[.9fr_1.1fr]">
        <Card>
          <div className="flex items-center gap-2">
            <UploadSimple size={19} className="text-accent" />
            <p className="text-sm font-semibold">Stage a batch</p>
          </div>

          <div className="mt-5 space-y-4">
            <Field
              label="Staging folder"
              htmlFor="bulk-folder"
              hint="Legacy layout: bulk/Temp00432/, bulk/Temp00433/."
            >
              <TextInput
                id="bulk-folder"
                value={folder}
                disabled={validating || committing}
                onChange={(event) => setFolder(event.target.value)}
                className="font-mono"
              />
            </Field>

            <Field
              label="CSV rows"
              htmlFor="bulk-csv"
              required
              hint={
                barcode
                  ? 'Header must contain barcode, subject and shelf.'
                  : "Header must contain barcode, subject and shelf. With barcodes off, put each file's and shelf's ID in those columns."
              }
            >
              <TextArea
                id="bulk-csv"
                value={csv}
                disabled={validating || committing}
                onChange={(event) => setCsv(event.target.value)}
                className="min-h-52 font-mono text-xs"
                placeholder={SAMPLE}
              />
            </Field>

            <div className="flex flex-wrap gap-2">
              <Button
                onClick={validate}
                disabled={validating || committing || csv.trim().length === 0}
                icon={<UploadSimple size={17} />}
              >
                {validating ? 'Validating…' : 'Validate batch'}
              </Button>
              <Button variant="ghost" disabled={validating || committing} onClick={() => setCsv(SAMPLE)}>
                Load sample
              </Button>
              <Button variant="ghost" disabled={validating || committing} onClick={() => setCsv('')}>
                Clear
              </Button>
            </div>
          </div>

          <div className="mt-5 flex gap-3 rounded-xl bg-accent-soft p-4">
            <WarningCircle size={17} className="mt-0.5 shrink-0 text-accent" />
            <p className="muted text-xs leading-6">
              Committed rows land in the registry with department{' '}
              <span className="font-mono">Unverified</span> and no area, because a CSV cannot supply
              them. They still count towards shelf occupancy and appear in the movement log.
            </p>
          </div>
        </Card>

        <div className="space-y-5">
          {jobError ? (
            <div role="alert">
              <Card>
                <p className="text-sm text-[var(--rr-danger)]">
                  Could not load this batch: {jobError}
                </p>
                <Button className="mt-3" size="sm" variant="secondary" onClick={reloadJob}>
                  Retry
                </Button>
              </Card>
            </div>
          ) : jobId && loadingJob ? (
            <Card>
              <p className="muted text-sm" role="status">Loading the selected batch…</p>
            </Card>
          ) : jobId && !displayedJob ? (
            <Card>
              <p className="text-sm font-semibold">This staged batch is unavailable.</p>
              <p className="muted mt-1 text-xs">
                It may have been removed or this link may be incomplete. Select a batch from history or validate the CSV again.
              </p>
              <Button className="mt-3" size="sm" variant="secondary" onClick={() => selectJob(null)}>
                Return to import history
              </Button>
            </Card>
          ) : displayedJob ? (
            <Card padding={false} className="overflow-hidden">
              {displayedReconciliationError && (
                <div className="border-b border-base bg-accent-soft p-4" role="alert">
                  <p className="text-sm font-semibold">Batch status could not be confirmed.</p>
                  <p className="muted mt-1 text-xs">{displayedReconciliationError}</p>
                  <Button
                    className="mt-3"
                    size="sm"
                    variant="secondary"
                    disabled={reconcilingJobId === jobId}
                    onClick={() => void refreshAuthoritativeJob(jobId!)}
                  >
                    {reconcilingJobId === jobId ? 'Checking status…' : 'Retry status check'}
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-base p-5">
                <div>
                  <p className="text-sm font-semibold">{displayedJob.filename}</p>
                  <p className="muted mt-1 text-xs">
                    {displayedJob.folder} · {displayedJob.createdAt} · {displayedJob.status}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={() => exportRows(displayedJob.rows, displayedJob.filename)}>
                    Export result
                  </Button>
                  <Button
                    onClick={commit}
                    disabled={
                      displayedJob.status === 'Committed' ||
                      displayedJob.accepted === 0 ||
                      committing ||
                      validating ||
                      reconcilingJobId === jobId ||
                      !!displayedReconciliationError
                    }
                    icon={<CheckCircle size={17} />}
                  >
                    {committing || reconcilingJobId === jobId
                      ? 'Confirming status…'
                      : displayedJob.status === 'Committed'
                        ? 'Committed'
                        : `Commit ${displayedJob.accepted} row(s)`}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-3 divide-x divide-[var(--rr-border)] border-b border-base">
                <Stat label="Accepted" value={displayedJob.accepted} tone="text-[var(--rr-success)]" />
                <Stat label="Rejected" value={displayedJob.rejected} tone="text-[var(--rr-danger)]" />
                <Stat label="Duplicates" value={displayedJob.duplicates} tone="text-[var(--rr-warning)]" />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="bg-[var(--rr-bg)] text-xs uppercase tracking-wider muted">
                    <tr>
                      <th className="px-5 py-3">Row</th>
                      <th className="px-5 py-3">{fileIdLabel}</th>
                      <th className="px-5 py-3">Subject</th>
                      <th className="px-5 py-3">{shelfIdLabel}</th>
                      <th className="px-5 py-3">Result</th>
                      <th className="px-5 py-3">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rr-border)]">
                    {displayedJob.rows.map((row) => (
                      <tr key={row.rowNo} className="hover:bg-[var(--rr-bg)]">
                        <td className="px-5 py-3 text-xs muted">{row.rowNo}</td>
                        <td className="px-5 py-3 font-mono text-xs">{row.fileBarcode}</td>
                        <td className="px-5 py-3 text-xs">{row.subject}</td>
                        <td className="px-5 py-3 font-mono text-xs muted">{row.shelfBarcode}</td>
                        <td className="px-5 py-3">
                          <span
                            className={`text-xs font-semibold ${
                              RESULT_TONE[row.result] === 'success'
                                ? 'text-[var(--rr-success)]'
                                : RESULT_TONE[row.result] === 'warning'
                                  ? 'text-[var(--rr-warning)]'
                                  : 'text-[var(--rr-danger)]'
                            }`}
                          >
                            {row.result}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-[11px] muted">{row.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            <Card>
              <EmptyState
                title="No batch staged"
                description="Paste CSV rows on the left and validate them to see a per-row verdict."
              />
            </Card>
          )}

          <Card padding={false} className="overflow-hidden">
            <div className="border-b border-base p-5">
              <p className="text-sm font-semibold">Import history</p>
              <p className="muted mt-1 text-xs">Every validated and committed batch.</p>
            </div>
            {jobsError ? (
              <div className="space-y-3 p-5" role="alert">
                <p className="text-sm text-[var(--rr-danger)]">Could not load import history: {jobsError}</p>
                <Button size="sm" variant="secondary" onClick={reloadJobs}>Retry</Button>
              </div>
            ) : loadingJobs && jobs.items.length === 0 ? (
              <p className="muted p-5 text-sm" role="status">Loading import history…</p>
            ) : jobs.total === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="Nothing imported yet"
                  description="Committed batches appear here."
                />
              </div>
            ) : (
              <ul className="divide-y divide-[var(--rr-border)]">
                {jobs.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-5"
                  >
                    <div className="flex items-center gap-3">
                      <Paperclip size={18} className="text-accent" />
                      <div>
                        <p className="text-sm font-semibold">{item.filename}</p>
                        <p className="muted mt-0.5 text-[11px]">
                          {item.createdAt} · {item.createdBy} · {item.status}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-[var(--rr-success)]">{item.accepted} accepted</span>
                      <span className="text-[var(--rr-danger)]">{item.rejected} rejected</span>
                      <Button
                        variant="ghost"
                        disabled={validating || committing}
                        onClick={() => selectJob(item.id)}
                      >
                        Open
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {jobs.total > jobs.pageSize && (
              <div className="flex items-center justify-between border-t border-base p-4">
                <p className="muted text-xs">
                  Page {jobs.page} of {Math.max(1, Math.ceil(jobs.total / jobs.pageSize))} · {jobs.total} batches
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={loadingJobs || jobs.page <= 1}
                    onClick={() => setHistoryPage((page) => page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={loadingJobs || jobs.page >= Math.ceil(jobs.total / jobs.pageSize)}
                    onClick={() => setHistoryPage((page) => page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="p-5">
      <p className="muted text-[10px] uppercase tracking-widest">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</p>
    </div>
  );
}
