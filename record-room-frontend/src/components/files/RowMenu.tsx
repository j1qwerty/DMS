import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { DotsThreeVertical } from '@phosphor-icons/react';
import { cn } from '../../lib/utils';

/**
 * Overflow menu rendered in a portal.
 *
 * Tables sit inside `overflow-x-auto`, which also clips vertically, so an
 * absolutely positioned menu would be cut off on the last rows. The portal
 * positions itself from the trigger's rectangle and flips upward near the
 * bottom of the viewport.
 */
export function RowMenu({
  label,
  children,
  className,
  trigger,
}: {
  label: string;
  children: (close: () => void) => ReactNode;
  className?: string;
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const menuId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) button.current?.focus();
  };
  const items = () =>
    Array.from(
      panel.current?.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)') ?? [],
    );

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const rect = button.current.getBoundingClientRect();
    const width = 232;
    const up = window.innerHeight - rect.bottom < 240 && rect.top > 240;
    setPos({
      top: up ? rect.top - 6 : rect.bottom + 6,
      left: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
      up,
    });
  }, [open]);

  useEffect(() => {
    if (open && pos) items()[0]?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      close();
    };
    const closeOnViewportChange = () => setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', key);
    window.addEventListener('scroll', closeOnViewportChange, true);
    window.addEventListener('resize', closeOnViewportChange);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', closeOnViewportChange, true);
      window.removeEventListener('resize', closeOnViewportChange);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={label}
        title={label}
        className={cn(
          'focus-ring inline-flex items-center justify-center rounded-lg border border-base bg-[var(--rr-surface)] hover:bg-[var(--rr-surface-2)]',
          trigger ? 'min-h-11 min-w-11 gap-2 px-3 text-[13px] font-semibold' : 'size-11 min-h-11 min-w-11',
          className,
        )}
      >
        {trigger ?? <DotsThreeVertical size={18} weight="bold" />}
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={panel}
            id={menuId}
            role="menu"
            aria-label={label}
            onBlur={(event) => {
              const next = event.relatedTarget;
              if (!event.currentTarget.contains(next) && !button.current?.contains(next))
                close(false);
            }}
            onKeyDown={(event) => {
              const controls = items();
              const current = controls.indexOf(document.activeElement as HTMLElement);
              if (!controls.length) return;
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const delta = event.key === 'ArrowDown' ? 1 : -1;
                controls[(current + delta + controls.length) % controls.length]?.focus();
              } else if (event.key === 'Home' || event.key === 'End') {
                event.preventDefault();
                controls[event.key === 'Home' ? 0 : controls.length - 1]?.focus();
              }
            }}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: 232,
              transform: pos.up ? 'translateY(-100%)' : undefined,
            }}
            className="surface animate-fade z-[70] rounded-xl p-1.5"
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </>
  );
}

export const menuItemClass =
  'focus-ring flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-[var(--rr-surface-2)]';
