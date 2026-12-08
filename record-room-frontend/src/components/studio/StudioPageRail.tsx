import type { Ref } from 'react';
import type { FileScan } from '../../types';
import { cn } from '../../lib/utils';

export interface StudioPageRailProps {
  scans: readonly FileScan[];
  selectedScanId: string;
  railRef: Ref<HTMLElement>;
  onSelect: (scanId: string) => void;
}

/** Presentation-only composition navigator for the selected Studio page. */
export function StudioPageRail({ scans, selectedScanId, railRef, onSelect }: StudioPageRailProps) {
  return (
    <nav
      ref={railRef}
      aria-label="Scan pages in composition order"
      className="hidden w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-white/10 bg-slate-900 p-2 2xl:flex"
    >
      <p className="px-2 pb-1 pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white/55">
        Pages · {scans.length}
      </p>
      {scans.map((scan, index) => {
        const selected = scan.id === selectedScanId;
        return (
          <button
            key={scan.id}
            type="button"
            aria-current={selected ? 'page' : undefined}
            aria-label={
              `Open composition position ${index + 1}, page ${scan.pageNo}, ` +
              `${scan.filename}, ${scan.status}`
            }
            onClick={() => onSelect(scan.id)}
            className={cn(
              'focus-ring flex min-h-14 w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition',
              selected
                ? 'border-[var(--rr-accent)] bg-[color-mix(in_srgb,var(--rr-accent)_22%,transparent)] text-white'
                : 'border-transparent text-white/75 hover:border-white/15 hover:bg-white/5 hover:text-white',
            )}
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/10 text-[11px] font-bold tabular-nums">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold" title={scan.filename}>
                Page {scan.pageNo} · v{scan.version}
              </span>
              <span
                className="mt-0.5 block truncate text-[10px] text-white/55"
                title={scan.filename}
              >
                {scan.filename}
              </span>
              <span className="mt-0.5 block truncate text-[10px] text-white/65">
                {scan.status}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
