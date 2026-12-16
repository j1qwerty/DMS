import { useEffect, useRef, useState, type Ref } from 'react';
import type { FileScan } from '../../types';
import { cn } from '../../lib/utils';

const ROW_HEIGHT = 76;
const ROW_GAP = 4;
const ROW_EXTENT = ROW_HEIGHT + ROW_GAP;
const OVERSCAN = 5;
const WINDOW_SIZE = 22;

export interface StudioPageRailProps {
  scans: readonly FileScan[];
  selectedScanId: string;
  railRef: Ref<HTMLElement>;
  onSelect: (scanId: string) => void;
}

/** Presentation-only composition navigator for the selected Studio page. */
export function StudioPageRail({ scans, selectedScanId, railRef, onSelect }: StudioPageRailProps) {
  const [scrollTop, setScrollTop] = useState(0);
  const focusAfterSelection = useRef<string | null>(null);
  const selectedButtonRef = useRef<HTMLButtonElement | null>(null);
  const selectedIndex = scans.findIndex((scan) => scan.id === selectedScanId);
  const windowStart = Math.max(0, Math.floor(scrollTop / ROW_EXTENT) - OVERSCAN);
  const windowEnd = Math.min(scans.length, windowStart + WINDOW_SIZE);
  const visibleIndexes = new Set<number>();
  for (let index = windowStart; index < windowEnd; index += 1) visibleIndexes.add(index);
  if (selectedIndex >= 0) visibleIndexes.add(selectedIndex);
  const renderedIndexes = [...visibleIndexes].sort((left, right) => left - right);

  useEffect(() => {
    selectedButtonRef.current?.scrollIntoView({ block: 'nearest' });
    if (focusAfterSelection.current !== selectedScanId) return;
    focusAfterSelection.current = null;
    selectedButtonRef.current?.focus();
  }, [selectedIndex, selectedScanId]);

  const selectByKeyboard = (index: number) => {
    const scan = scans[index];
    if (!scan || scan.id === selectedScanId) return;
    focusAfterSelection.current = scan.id;
    onSelect(scan.id);
  };

  return (
    <nav
      ref={railRef}
      aria-label="Scan pages in composition order"
      className="hidden w-56 shrink-0 flex-col border-r border-white/10 bg-slate-900 p-2 2xl:flex"
    >
      <p className="px-2 pb-1 pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white/55">
        Pages · {scans.length}
      </p>
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div
          className="relative"
          style={{ height: Math.max(0, scans.length * ROW_EXTENT - ROW_GAP) }}
        >
          {renderedIndexes.map((index) => {
            const scan = scans[index];
            if (!scan) return null;
            const selected = scan.id === selectedScanId;
            return (
              <button
                key={scan.id}
                ref={selected ? selectedButtonRef : undefined}
                type="button"
                aria-current={selected ? 'page' : undefined}
                tabIndex={selected ? 0 : -1}
                aria-label={
                  `Open composition position ${index + 1}, page ${scan.pageNo}, ` +
                  `${scan.filename}, ${scan.status}`
                }
                onClick={() => onSelect(scan.id)}
                onKeyDown={(event) => {
                  let nextIndex: number | null = null;
                  if (event.key === 'ArrowDown') nextIndex = index + 1;
                  else if (event.key === 'ArrowUp') nextIndex = index - 1;
                  else if (event.key === 'Home') nextIndex = 0;
                  else if (event.key === 'End') nextIndex = scans.length - 1;
                  else if (event.key === 'PageDown') nextIndex = index + WINDOW_SIZE;
                  else if (event.key === 'PageUp') nextIndex = index - WINDOW_SIZE;
                  if (nextIndex === null) return;
                  event.preventDefault();
                  selectByKeyboard(Math.max(0, Math.min(scans.length - 1, nextIndex)));
                }}
                className={cn(
                  'focus-ring absolute left-2 right-2 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition',
                  selected
                    ? 'border-[var(--rr-accent)] bg-[color-mix(in_srgb,var(--rr-accent)_22%,transparent)] text-white'
                    : 'border-transparent text-white/75 hover:border-white/15 hover:bg-white/5 hover:text-white',
                )}
                style={{ top: index * ROW_EXTENT, height: ROW_HEIGHT }}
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
        </div>
      </div>
    </nav>
  );
}
