import { X } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';

const widths = { md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-5xl' };

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

type ModalFocusFrame = { dialog: HTMLDivElement; previouslyFocused: HTMLElement | null };
const modalStack: ModalFocusFrame[] = [];
let bodyOverflowBeforeModals = '';

/**
 * Dialog on desktop, bottom sheet on phones.
 *
 * The body scrolls on its own so a long form or a PDF preview never pushes the
 * title bar or the footer off screen, and the page behind is locked while open.
 *
 * Rendered through a portal on `document.body`: `position: fixed` resolves
 * against the nearest ancestor that has a transform, filter or `backdrop-filter`,
 * and the command palette is mounted inside the Topbar, whose `backdrop-blur-xl`
 * turned that 64px header into the containing block — the panel was centred on
 * the header and its top half sat above the viewport. A portal puts every dialog
 * on the root, so `inset-0` means the viewport again.
 *
 * Keyboard/SR behaviour (work plan §2.3 E2): focus is trapped inside the
 * dialog while it is open — Tab wraps at the edges instead of escaping into
 * the page behind — and focus returns to the element that opened it.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof widths;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  // Keep the ref current without touching it during render.
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    if (dialog) {
      if (modalStack.length === 0) {
        bodyOverflowBeforeModals = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      modalStack.push({ dialog, previouslyFocused });
    }

    // Focus dialog only if focus is not already inside it (e.g. an autoFocus input)
    const timer = setTimeout(() => {
      if (
        dialog &&
        modalStack[modalStack.length - 1]?.dialog === dialog &&
        !dialog.contains(document.activeElement)
      ) {
        dialog.focus();
      }
    }, 0);

    const onKey = (event: KeyboardEvent) => {
      if (!dialog || modalStack[modalStack.length - 1]?.dialog !== dialog) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.getClientRects().length > 0,
      );
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
      const frameIndex = modalStack.findIndex((frame) => frame.dialog === dialog);
      const wasTop = frameIndex === modalStack.length - 1;
      if (frameIndex >= 0) modalStack.splice(frameIndex, 1);
      const topDialog = modalStack[modalStack.length - 1]?.dialog;
      if (modalStack.length === 0) document.body.style.overflow = bodyOverflowBeforeModals;
      if (!wasTop) return;
      // A nested dialog can outlive its parent. Keep focus inside the surviving top dialog.
      if (topDialog) {
        if (previouslyFocused?.isConnected && topDialog.contains(previouslyFocused)) {
          previouslyFocused.focus();
        } else {
          topDialog.focus();
        }
      } else if (
        previouslyFocused?.isConnected &&
        previouslyFocused !== document.body &&
        previouslyFocused !== document.documentElement
      ) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div
      className="animate-fade fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/55 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={cn(
          'animate-sheet surface flex max-h-[92dvh] w-full flex-col rounded-t-2xl outline-none sm:max-h-[88dvh] sm:rounded-2xl',
          widths[size],
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-base px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold leading-snug">
              {title}
            </h2>
            {description && <p className="muted mt-1 text-sm leading-5">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="focus-ring -mr-2 grid size-10 shrink-0 place-items-center rounded-lg hover:bg-[var(--rr-surface-2)]"
            aria-label="Close"
          >
            <X size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && (
          <div className="pb-safe flex flex-col-reverse gap-2 border-t border-base px-5 pt-4 sm:flex-row sm:justify-end">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
