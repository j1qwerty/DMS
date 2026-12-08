import { TextAa, X } from '@phosphor-icons/react';
import { OcrRunStatus } from '../files/OcrRunStatus';
import { Button } from '../ui/Button';
import type { FileScan } from '../../types';

export interface StudioOcrRunNotice {
  scanId: string;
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
  notice: StudioOcrRunNotice | null;
  onRerun: () => void;
  onHide: () => void;
}

/** OCR inspector with persistent run status and independently scrolling text. */
export function StudioOcrInspector({
  scan,
  immutable,
  busy,
  notice,
  onRerun,
  onHide,
}: StudioOcrInspectorProps) {
  const currentNotice = notice?.scanId === scan.id ? notice : null;

  return (
    <div className="flex max-h-[34dvh] min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden border border-base bg-[var(--rr-surface)] text-[var(--rr-text)] xl:max-h-none xl:h-auto xl:w-96 xl:max-w-[38%]">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-base px-3 py-2">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <TextAa size={13} className="text-accent" /> OCR text
          </p>
          <p className="muted mt-0.5 text-xs">
            {scan.hasProcessed ? 'Processed scan' : 'Original scan'}
          </p>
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
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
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
