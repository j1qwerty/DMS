import type { ScanOcrJobPresentation } from './scanOcrJobStatus';
import { OcrRunStatus } from './OcrRunStatus';
import { Button } from '../ui/Button';

interface ScanOcrRunAction {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}

interface ScanOcrRunFeedbackProps {
  presentation: ScanOcrJobPresentation;
  layout?: 'inline' | 'stacked';
  context?: string;
  retry?: ScanOcrRunAction;
  refresh?: ScanOcrRunAction;
  submitError?: string | null;
  className?: string;
}

/** Shared persisted scan OCR feedback; callers retain job orchestration and action guards. */
export function ScanOcrRunFeedback({
  presentation,
  layout = 'stacked',
  context,
  retry,
  refresh,
  submitError,
  className = '',
}: ScanOcrRunFeedbackProps) {
  const inline = layout === 'inline';

  return (
    <div className={className}>
      <div className={inline ? 'flex flex-wrap items-center justify-between gap-2' : undefined}>
        <div className={inline ? 'min-w-0 flex-1' : undefined}>
          <OcrRunStatus {...presentation} />
          {context && <p className="muted mt-1 text-xs">{context}</p>}
        </div>
        {(retry || refresh) && (
          <div className={inline ? 'flex flex-wrap items-center gap-2' : 'mt-2'}>
            {retry && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={retry.disabled}
                onClick={retry.onClick}
              >
                {retry.label}
              </Button>
            )}
            {refresh && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={refresh.disabled}
                onClick={refresh.onClick}
              >
                {refresh.label}
              </Button>
            )}
          </div>
        )}
      </div>
      {submitError && (
        <p className="mt-2 w-full text-xs text-[var(--rr-danger)]" role="alert">
          {submitError}
        </p>
      )}
    </div>
  );
}
