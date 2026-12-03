import { WarningCircle } from '@phosphor-icons/react';
import type { DocumentOcrJob } from '../../types';

export function OcrRunStatus({
  label,
  active = false,
  error = false,
  done,
  total,
}: {
  label: string;
  active?: boolean;
  error?: boolean;
  done?: number;
  total?: number | null;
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
  const label =
    job.status === 'Queued'
      ? 'Queued for OCR'
      : job.status === 'Running'
        ? 'Recognizing document…'
        : job.status === 'Completed'
          ? 'OCR complete'
          : incomplete
            ? 'OCR ended early. Saved pages are available.'
            : 'OCR failed. You can retry.';
  return (
    <OcrRunStatus
      label={label}
      active={job.status === 'Queued' || job.status === 'Running'}
      error={job.status === 'Failed'}
      done={job.pagesCompleted}
      total={job.totalPages}
    />
  );
}
