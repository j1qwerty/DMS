import { WarningCircle } from '@phosphor-icons/react';
import type { DocumentOcrJob } from '../../types';

export function OcrRunStatus({
  label,
  active = false,
  error = false,
  done,
  total,
  detail,
}: {
  label: string;
  active?: boolean;
  error?: boolean;
  done?: number;
  total?: number | null;
  detail?: string;
}) {
  const knownTotal = total != null && total > 0;
  return (
    <div
      className="space-y-1.5 rounded-lg border border-base bg-[var(--rr-bg)] px-3 py-2"
      role="status"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs leading-5">
        <span className="flex min-w-0 items-center gap-1.5 font-semibold">
          {error && <WarningCircle size={15} className="shrink-0" />}
          {label}
        </span>
        {knownTotal && done !== undefined && (
          <span className="muted tabular-nums">
            {done} / {total} pages processed
          </span>
        )}
      </div>
      {detail && <p className="muted text-xs leading-5">{detail}</p>}
      {active && (
        <progress
          aria-label="OCR progress"
          className="block h-1.5 w-full accent-[var(--rr-accent-fill)]"
          max={knownTotal ? total : undefined}
          value={knownTotal && done !== undefined ? Math.min(done, total) : undefined}
        />
      )}
    </div>
  );
}

export function DocumentOcrRunStatus({
  job,
  submitting,
}: {
  job: DocumentOcrJob | null;
  submitting: boolean;
}) {
  if (submitting) return <OcrRunStatus label="Submitting OCR request…" active />;
  if (!job) return null;
  const incomplete = job.status === 'Failed' && job.pagesCompleted > 0;
  const failedPageNumbers = job.pageOutcomes
    .filter((outcome) => outcome.outcome === 'failure')
    .map((outcome) => outcome.page)
    .sort((a, b) => a - b);
  const completedWithFailures = job.status === 'Completed' && job.pagesFailed > 0;
  const skippedCorrections =
    typeof job.pagesSkippedCorrections === 'number' &&
    Number.isInteger(job.pagesSkippedCorrections) &&
    job.pagesSkippedCorrections >= 0
      ? job.pagesSkippedCorrections
      : null;
  const preservedLegacy =
    typeof job.pagesPreservedLegacy === 'number' &&
    Number.isInteger(job.pagesPreservedLegacy) &&
    job.pagesPreservedLegacy >= 0
      ? job.pagesPreservedLegacy
      : null;
  let label: string;
  if (job.status === 'Queued') label = 'Queued for OCR';
  else if (job.status === 'Running') label = 'Recognizing document…';
  else if (completedWithFailures)
    label = `OCR completed with ${job.pagesFailed} failed page${job.pagesFailed === 1 ? '' : 's'}.`;
  else if (job.status === 'Completed') label = 'OCR complete';
  else if (incomplete) label = 'OCR ended early. Saved pages are available.';
  else label = 'OCR failed. You can retry.';
  const pageSummary =
    job.status === 'Completed' || job.status === 'Failed'
      ? `${job.pagesSucceeded} successful · ${job.pagesBlank} blank · ${job.pagesFailed} failed${
          skippedCorrections === null
            ? ''
            : ` · ${skippedCorrections} skipped to preserve manual corrections`
        }${
          preservedLegacy === null
            ? ''
            : ` · ${preservedLegacy} preserved because prior origin is unknown`
        }`
      : null;
  const queuedStageDetail =
    job.status === 'Queued' && job.stage === 'Dispatch pending'
      ? 'Waiting for the OCR worker to accept this job.'
      : job.status === 'Queued' && job.stage === 'Retry scheduled'
        ? 'A previous attempt stopped. The saved page checkpoints will resume when the retry is ready.'
        : job.status === 'Queued' && job.stage === 'Recovery queued'
          ? 'The OCR worker is resuming this saved job.'
          : null;
  const detail =
    completedWithFailures || (job.status === 'Failed' && job.pagesFailed > 0)
      ? `${pageSummary}. Failed pages: ${
          failedPageNumbers.length > 0 ? failedPageNumbers.join(', ') : 'page numbers unavailable'
        }. Start another document OCR run to retry these failures.`
      : pageSummary ?? queuedStageDetail;
  return (
    <OcrRunStatus
      label={label}
      active={job.status === 'Queued' || job.status === 'Running'}
      error={job.status === 'Failed' || completedWithFailures}
      done={job.pagesCompleted}
      total={job.totalPages}
      detail={detail ?? undefined}
    />
  );
}
