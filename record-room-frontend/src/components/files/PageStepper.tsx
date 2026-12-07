import { useState } from 'react';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';

const stepClass =
  'focus-ring grid size-9 place-items-center hover:bg-[var(--rr-surface-2)] disabled:opacity-40';

export function PageStepper({
  page,
  total,
  disabled,
  onChange,
}: {
  page: number;
  total: number;
  disabled?: boolean;
  onChange: (page: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const value = Number(draft);
    if (!Number.isSafeInteger(value) || value < 1 || value > total) {
      setValidationMessage(`Enter a page from 1 to ${total}.`);
      return;
    }
    setDraft(null);
    setValidationMessage(null);
    if (value !== page) onChange(value);
  };

  return (
    <div className="inline-flex min-w-0 flex-col items-start gap-1">
      <div
        role="group"
        aria-label="Page navigation"
        className="inline-flex h-9 items-center rounded-lg border border-base bg-[var(--rr-surface)]"
      >
        <button
          type="button"
          className={stepClass}
          aria-label="Previous page"
          onClick={() => onChange(page - 1)}
          disabled={disabled || page <= 1}
        >
          <CaretLeft size={15} weight="bold" />
        </button>
        <div className="flex h-full items-center gap-1 border-x border-base px-2 text-xs font-semibold tabular-nums">
          {total > 1 ? (
            <input
              aria-label="Page number"
              aria-invalid={validationMessage ? true : undefined}
              aria-describedby={validationMessage ? 'page-number-error' : undefined}
              inputMode="numeric"
              pattern="[0-9]*"
              value={draft ?? page}
              disabled={disabled}
              onChange={(event) => {
                setDraft(event.target.value);
                setValidationMessage(null);
              }}
              onBlur={commit}
              onFocus={(event) => event.target.select()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commit();
                if (event.key === 'Escape') {
                  setDraft(null);
                  setValidationMessage(null);
                }
              }}
              className="focus-ring min-w-8 rounded bg-transparent px-0.5 text-center"
              style={{ width: `${Math.max(3, String(total).length + 1)}ch` }}
            />
          ) : (
            <span>{total === 1 ? '1' : '—'}</span>
          )}
          {total > 0 && <span className="muted">/ {total}</span>}
        </div>
        <button
          type="button"
          className={stepClass}
          aria-label="Next page"
          onClick={() => onChange(page + 1)}
          disabled={disabled || page >= total}
        >
          <CaretRight size={15} weight="bold" />
        </button>
      </div>
      {validationMessage && (
        <p
          id="page-number-error"
          role="status"
          className="px-1 text-[11px] leading-4 text-[var(--rr-danger)]"
        >
          {validationMessage}
        </p>
      )}
    </div>
  );
}
