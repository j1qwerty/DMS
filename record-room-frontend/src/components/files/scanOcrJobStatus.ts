import type { ScanOcrJob } from '../../types';

export interface ScanOcrJobPresentation {
  label: string;
  active?: boolean;
  error?: boolean;
  done?: number;
  total?: number | null;
  detail?: string;
}

/** Consistent status wording for persisted scan OCR jobs in Reader and Studio. */
export function describeScanOcrJob(job: ScanOcrJob): ScanOcrJobPresentation {
  const active = job.status === 'Queued' || job.status === 'Running';
  const failed = job.status === 'Failed';
  const hasPartialFailures = job.failedPages > 0;
  const error = failed || hasPartialFailures;
  const source = `${job.sourceVariant} scan · source revision ${job.sourceRevision}`;
  let label: string;
  let detail: string | undefined;

  if (job.status === 'Queued') label = `OCR queued · ${source}`;
  else if (job.status === 'Running') label = `OCR ${job.stage.toLowerCase()} · ${source}`;
  else if (failed) {
    label = `OCR failed${job.failureCode ? ` (${job.failureCode})` : ''} · ${source}`;
    detail = job.savedPages > 0
      ? `${job.savedPages} page(s) were saved before the run stopped. Previous saved text remains available.`
      : 'Previous saved text remains available.';
  } else if (hasPartialFailures) {
    label = `OCR finished with ${job.failedPages} failed page(s) · ${source}`;
  } else if (job.skippedCorrections > 0) {
    label = `OCR finished; saved corrections were kept · ${source}`;
  } else if (job.blankPages > 0) {
    label = `OCR found no new text; previous saved text remains available · ${source}`;
  } else {
    label = `OCR complete · ${source}`;
  }

  if (hasPartialFailures && !failed) {
    detail = `${job.failedPages} page(s) failed. Saved OCR text remains available.`;
  }

  return {
    label,
    active,
    error,
    done: job.pagesCompleted,
    total: job.totalPages,
    detail,
  };
}
