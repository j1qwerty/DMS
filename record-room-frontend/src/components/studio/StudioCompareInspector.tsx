import { X } from '@phosphor-icons/react';

export interface StudioCompareInspectorProps {
  originalUrl: string;
  processedUrl: string | null;
  onClose: () => void;
}

/** Presentation-only original and processed scan comparison panel. */
export function StudioCompareInspector({
  originalUrl,
  processedUrl,
  onClose,
}: StudioCompareInspectorProps) {
  return (
    <div className="flex min-h-[34dvh] min-w-0 flex-1 flex-col overflow-hidden bg-[var(--rr-surface)] text-[var(--rr-text)]">
      <div className="flex items-center justify-between border-b border-base px-3 py-2">
        <p className="text-xs font-semibold">Compare</p>
        <button
          type="button"
          onClick={onClose}
          className="focus-ring muted rounded p-1 hover:text-[var(--rr-text)]"
          aria-label="Close compare"
        >
          <X size={12} />
        </button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto p-2 sm:grid-cols-2 sm:overflow-hidden">
        <div className="flex min-h-0 flex-col">
          <p className="muted mb-1 text-center text-[10px] font-semibold">Original</p>
          <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-[var(--rr-surface-2)]">
            <img src={originalUrl} alt="Original scan" className="max-h-full object-contain" />
          </div>
        </div>
        <div className="flex min-h-0 flex-col">
          <p className="muted mb-1 text-center text-[10px] font-semibold">Processed</p>
          <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-[var(--rr-surface-2)]">
            {processedUrl ? (
              <img src={processedUrl} alt="Processed copy" className="max-h-full object-contain" />
            ) : (
              <span className="muted text-[10px]">no processed copy</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
