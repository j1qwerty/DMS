import { Copy, TextAa, X } from '@phosphor-icons/react';
import { useState } from 'react';
import { OcrRunStatus } from '../files/OcrRunStatus';
import { Button } from '../ui/Button';
import type { FileScan, ScanOcrJob, ScanOcrSourceVariant } from '../../types';

export interface StudioOcrRunNotice {
  scanId: string;
  sourceRevision?: string;
  sourceVariant?: ScanOcrSourceVariant;
  label: string;
  active?: boolean;
  error?: boolean;
  done?: number;
  total?: number | null;
  detail?: string;
}

export interface StudioOcrInspectorProps {
  scan: FileScan;
  immutable: boolean;
  busy: boolean;
  statusRefreshing: boolean;
  notice: StudioOcrRunNotice | null;
  sourceVariant: ScanOcrSourceVariant;
  onSourceVariantChange: (variant: ScanOcrSourceVariant) => void;
  onRerun: () => void;
  onRefreshStatus: () => void;
  onHide: () => void;
}

export function getCurrentStudioOcrNotice(
  notice: StudioOcrRunNotice | null,
  scan: FileScan,
  sourceVariant: ScanOcrSourceVariant,
): StudioOcrRunNotice | null {
  return notice?.scanId === scan.id &&
    notice.sourceRevision === (scan.sourceRevision ?? '1') &&
    notice.sourceVariant === sourceVariant
    ? notice
    : null;
}

export function matchesStudioOcrJobSource(
  job: Pick<ScanOcrJob, 'scanId' | 'sourceRevision' | 'sourceVariant'> | null,
  scanId: string,
  sourceRevision: string,
  sourceVariant: ScanOcrSourceVariant,
): boolean {
  return Boolean(
    job &&
      job.scanId === scanId &&
      job.sourceRevision === sourceRevision &&
      job.sourceVariant === sourceVariant,
  );
}

/** OCR inspector with persistent run status and independently scrolling text. */
export function StudioOcrInspector({
  scan,
  immutable,
  busy,
  statusRefreshing,
  notice,
  sourceVariant,
  onSourceVariantChange,
  onRerun,
  onRefreshStatus,
  onHide,
}: StudioOcrInspectorProps) {
  const currentNotice = getCurrentStudioOcrNotice(notice, scan, sourceVariant);
  const [copyFeedback, setCopyFeedback] = useState<{ key: string; message: string } | null>(null);
  const textKey = JSON.stringify([scan.id, scan.ocrText ?? '']);
  const currentCopyFeedback = copyFeedback?.key === textKey ? copyFeedback.message : '';
  const hasText = Boolean(scan.ocrText?.trim());

  const copyText = async () => {
    if (!scan.ocrText?.trim()) return;
    try {
      await navigator.clipboard.writeText(scan.ocrText);
      setCopyFeedback({ key: textKey, message: 'OCR text copied.' });
    } catch {
      setCopyFeedback({ key: textKey, message: 'Clipboard access blocked.' });
    }
  };

  return (
    <div className="flex max-h-[34dvh] min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden border border-base bg-[var(--rr-surface)] text-[var(--rr-text)] lg:h-[min(68dvh,680px)] lg:max-h-none lg:w-[min(40%,24rem)] lg:max-w-[40%] xl:w-96 xl:max-w-[38%]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-base px-3 py-2">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <TextAa size={13} className="text-accent" /> OCR text
          </p>
          {scan.hasProcessed ? (
            <div className="mt-1">
              <div
                className="flex items-center gap-1"
                role="group"
                aria-label="OCR source scan"
                aria-describedby="studio-ocr-source-help"
              >
                {(['original', 'processed'] as const).map((variant) => (
                  <button
                    key={variant}
                    type="button"
                    className={`focus-ring rounded px-2 py-1 text-xs ${
                      sourceVariant === variant
                        ? 'bg-accent text-white'
                        : 'muted border border-base hover:text-[var(--rr-text)]'
                    }`}
                    aria-pressed={sourceVariant === variant}
                    onClick={() => onSourceVariantChange(variant)}
                  >
                    {variant === 'original' ? 'Original' : 'Processed'}
                  </button>
                ))}
              </div>
              <p id="studio-ocr-source-help" className="muted mt-1 max-w-64 text-[11px] leading-4">
                Re-run uses this image; saved OCR text is shared for this page.
              </p>
            </div>
          ) : (
            <p className="muted mt-0.5 text-xs">Original scan</p>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            disabled={immutable || busy || !scan.hasDocument}
            onClick={onRerun}
          >
            Re-run page OCR
          </Button>
          <button
            type="button"
            onClick={onHide}
            className="focus-ring muted rounded p-2 hover:text-[var(--rr-text)]"
            aria-label="Hide OCR"
          >
            <X size={13} />
          </button>
        </div>
      </div>
      {currentNotice && (
        <div className="shrink-0 px-3 pt-3">
          <OcrRunStatus
            label={currentNotice.label}
            active={currentNotice.active}
            error={currentNotice.error}
            done={currentNotice.done}
            total={currentNotice.total}
            detail={currentNotice.detail}
          />
          {currentNotice.error && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="mt-2"
              disabled={statusRefreshing}
              onClick={onRefreshStatus}
            >
              {statusRefreshing ? 'Refreshing status…' : 'Refresh OCR status'}
            </Button>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="sticky top-0 z-10 flex min-h-9 items-center justify-between gap-2 bg-[var(--rr-surface)] py-1">
          <p className="muted min-w-0 truncate text-[11px]" role="status" aria-live="polite">
            {currentCopyFeedback || (hasText ? 'Saved OCR text' : 'No saved OCR text')}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon={<Copy size={14} />}
            disabled={!hasText}
            onClick={() => void copyText()}
            aria-label={`Copy OCR text for page ${scan.pageNo}`}
          >
            Copy text
          </Button>
        </div>
        {scan.ocrText?.trim() ? (
          <p className="whitespace-pre-wrap break-words text-sm leading-6">{scan.ocrText}</p>
        ) : (
          <p className="muted py-6 text-center text-xs leading-5">
            No OCR text yet.
            {scan.status === 'Processing'
              ? ' The background pass is running — it will appear on its own.'
              : ''}
          </p>
        )}
      </div>
    </div>
  );
}
