import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsInLineHorizontal,
  Copy,
  TextAa,
  Trash,
} from '@phosphor-icons/react';
import { cn } from '../../lib/utils';

export interface StudioPageToolsProps {
  pageNo: number;
  immutable: boolean;
  busy: boolean;
  hasProcessed: boolean;
  showOcr: boolean;
  compareActive: boolean;
  enhancements: readonly string[];
  onRotate: (degrees: 90 | 270) => void;
  onEnhance: (operation: string) => void;
  onToggleOcr: () => void;
  onToggleCompare: () => void;
  onRevert: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** Presentation-only toolbar for actions on the selected Studio page. */
export function StudioPageTools({
  pageNo,
  immutable,
  busy,
  hasProcessed,
  showOcr,
  compareActive,
  enhancements,
  onRotate,
  onEnhance,
  onToggleOcr,
  onToggleCompare,
  onRevert,
  onDuplicate,
  onDelete,
}: StudioPageToolsProps) {
  return (
    <div
      role="group"
      aria-label="Page tools"
      className="flex flex-wrap items-start gap-2 border-b border-white/10 bg-slate-900 px-3 py-2 sm:gap-3 sm:px-4"
    >
      {immutable && (
        <p
          role="status"
          className="basis-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs leading-5 text-white/80"
        >
          Approved and active scan pages are immutable. An Admin must replace the page to change
          it.
        </p>
      )}
      {!immutable && (
        <div role="group" aria-label="Adjust page" className="min-w-0">
          <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
            Adjust
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => onRotate(270)}
              disabled={busy}
              className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
              title="Rotate this page 90° left"
              aria-label="Rotate page 90 degrees left"
            >
              <ArrowCounterClockwise size={15} /> Left
            </button>
            <button
              type="button"
              onClick={() => onRotate(90)}
              disabled={busy}
              className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
              title="Rotate this page 90° right"
              aria-label="Rotate page 90 degrees right"
            >
              <ArrowClockwise size={15} /> Right
            </button>
            <select
              className="h-9 max-w-full rounded-lg border border-white/20 bg-white/10 px-2 text-xs font-semibold text-white outline-none"
              defaultValue=""
              disabled={busy}
              aria-label="Choose page enhancement"
              onChange={(event) => {
                const operation = event.target.value;
                event.target.value = '';
                if (operation) onEnhance(operation);
              }}
            >
              <option value="" className="text-[var(--rr-text)]">
                Enhance…
              </option>
              {enhancements.map((operation) => (
                <option key={operation} value={operation} className="text-[var(--rr-text)]">
                  {operation}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      <div role="group" aria-label="Inspect page" className="min-w-0">
        <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
          Inspect
        </p>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onToggleOcr}
            className={cn(
              'focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition',
              showOcr
                ? 'bg-[var(--rr-accent-fill)] text-white'
                : 'bg-white/10 text-white hover:bg-white/20',
            )}
            aria-pressed={showOcr}
          >
            <TextAa size={15} /> {showOcr ? 'Hide OCR text' : 'View OCR text'}
          </button>
          {hasProcessed && (
            <button
              type="button"
              onClick={onToggleCompare}
              className={cn(
                'focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition',
                compareActive
                  ? 'bg-[var(--rr-accent-fill)] text-white'
                  : 'bg-white/10 text-white hover:bg-white/20',
              )}
              title="Compare the processed copy with the original"
              aria-pressed={compareActive}
            >
              <ArrowsInLineHorizontal size={15} /> Compare copies
            </button>
          )}
        </div>
      </div>

      {!immutable && (
        <div role="group" aria-label="Manage page" className="min-w-0">
          <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
            Manage
          </p>
          <div className="flex flex-wrap gap-1.5">
            {hasProcessed && (
              <button
                type="button"
                onClick={onRevert}
                disabled={busy}
                className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
                title="Remove the processed copy and use the original scan"
              >
                Restore original
              </button>
            )}
            <button
              type="button"
              onClick={onDuplicate}
              disabled={busy}
              className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
              title="Create a separate copy of this page"
              aria-label={`Duplicate page ${pageNo}`}
            >
              <Copy size={15} /> Duplicate
            </button>
            <button
              type="button"
              onClick={onDelete}
              className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[color-mix(in_srgb,var(--rr-danger)_25%,transparent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[color-mix(in_srgb,var(--rr-danger)_45%,transparent)]"
              title="Permanently remove this page from the workspace"
              aria-label={`Delete page ${pageNo}`}
            >
              <Trash size={15} /> Delete page
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
