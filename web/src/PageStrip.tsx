import { useRef, useState, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';
import { t } from './core';

export function reordered<T>(items: T[], from: number, to: number) {
  const next = items.slice();
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [value] = next.splice(from, 1);
  next.splice(to, 0, value);
  return next;
}
export default function PageStrip<T>({
  pages,
  index,
  select,
  move,
  id,
  render,
  disabled = false,
  aspectRatio,
}: {
  pages: T[];
  index: number;
  select: (i: number) => void;
  move: (from: number, to: number) => void;
  id: (p: T) => string;
  render: (p: T) => ReactNode;
  disabled?: boolean;
  aspectRatio?: number;
}) {
  const [hover, set] = useState(-1),
    from = useRef(-1),
    strip = useRef<HTMLDivElement>(null);
  function target(x: number, y: number) {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-position]');
    return el && strip.current?.contains(el) ? Number(el.dataset.position) : -1;
  }
  function finish(to: number) {
    if (!disabled && from.current !== -1 && to !== -1 && from.current !== to)
      move(from.current, to);
    from.current = -1;
    set(-1);
  }
  function scroll(x: number) {
    const el = strip.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    if (x < bounds.left + 35) el.scrollLeft -= 22;
    else if (x > bounds.right - 35) el.scrollLeft += 22;
  }
  return (
    <div>
      <small>
        {t(
          'Drag pages to reorder. Use Alt + ← or → on a focused page.',
          'पृष्ठ खींचकर क्रम बदलें। कीबोर्ड पर Alt + ← या → दबाएँ।',
        )}
      </small>
      <div
        className="strip"
        ref={strip}
        aria-label={t('Page order', 'पृष्ठ क्रम')}
        style={
          aspectRatio
            ? ({ '--strip-aspect': String(aspectRatio) } as React.CSSProperties)
            : undefined
        }
      >
        {pages.map((p, i) => (
          <button
            type="button"
            key={id(p)}
            disabled={disabled}
            data-position={i}
            className={'thumb ' + (index === i ? 'chosen ' : '') + (i === hover ? 'drop' : '')}
            draggable={!disabled}
            aria-pressed={index === i}
            aria-label={t('Page ', 'पृष्ठ ') + (i + 1)}
            onClick={() => select(i)}
            onKeyDown={(e) => {
              if (!e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
              e.preventDefault();
              const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
              if (to >= 0 && to < pages.length) move(i, to);
            }}
            onDragStart={(e) => {
              from.current = i;
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', String(i));
            }}
            onDragOver={(e) => {
              if (from.current !== -1) {
                e.preventDefault();
                set(i);
                scroll(e.clientX);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              finish(i);
            }}
            onDragEnd={() => finish(-1)}
          >
            <span className="tile">{render(p)}</span>
            <span
              className="grip"
              onPointerDown={(e) => {
                if (e.pointerType === 'mouse') return;
                e.currentTarget.setPointerCapture(e.pointerId);
                from.current = i;
                set(i);
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                scroll(e.clientX);
                set(target(e.clientX, e.clientY));
              }}
              onPointerUp={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.preventDefault();
                  finish(target(e.clientX, e.clientY));
                }
              }}
              onPointerCancel={() => finish(-1)}
            >
              <GripVertical />
              {i + 1}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
