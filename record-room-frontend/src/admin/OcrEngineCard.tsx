import { useState } from 'react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Field, SelectInput } from '../components/ui/Field';
import { useFlash, useQuery, useService, useSession } from '../hooks/useService';
import type { AppConfigInfo, OcrEngine } from '../services/contracts';

export function OcrEngineCard() {
  const service = useService();
  const { user } = useSession();
  const { success, danger } = useFlash();
  const { data, loading, error, reload } = useQuery<AppConfigInfo | null>(
    () => service.config.info(),
    [],
    null,
    ['config'],
  );
  const [saving, setSaving] = useState(false);
  const status = data?.ocr;

  const save = async (engine: OcrEngine) => {
    setSaving(true);
    try {
      const result = await service.config.updateOcrEngine(engine);
      if (result.ok) {
        reload();
        success('OCR engine saved for future OCR actions. Existing pages were not rerun.');
      } else {
        danger(result.error);
      }
    } catch (cause) {
      danger(cause instanceof Error ? cause.message : 'Could not save the OCR engine.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <div className="max-w-md">
        <Field
          label="OCR Engine"
          htmlFor="ocr-engine"
          hint={status?.note}
          error={error ? 'Could not load the OCR setting.' : undefined}
        >
          <SelectInput
            id="ocr-engine"
            value={status?.engine ?? 'tesseract'}
            disabled={
              user?.role !== 'Admin' ||
              loading ||
              saving ||
              !status ||
              data?.settingsEditable === false
            }
            onChange={(event) =>
              void save(event.target.value === 'paddleocr' ? 'paddleocr' : 'tesseract')
            }
          >
            <option value="tesseract">Tesseract</option>
            <option value="paddleocr">PaddleOCR</option>
          </SelectInput>
        </Field>
        {error ? (
          <div className="mt-3" role="alert">
            <p className="text-xs text-[var(--rr-danger)]">{error}</p>
            <Button className="mt-2" size="sm" variant="secondary" onClick={reload}>
              Retry settings
            </Button>
          </div>
        ) : status ? (
          <div className="mt-3 space-y-1 text-xs" role="status">
            {data?.settingsEditable === false ? (
              <p className="text-[var(--rr-warning)]">Engine settings are locked by this deployment.</p>
            ) : null}
            {!status.enabled ? (
              <p>OCR is disabled in this deployment; changing the engine will not start OCR work.</p>
            ) : status.available ? (
              <p>
                {status.engine === 'paddleocr' ? 'PaddleOCR' : 'Tesseract'} is configured and available
                for future OCR actions. Changing this selection does not rerun saved pages.
              </p>
            ) : (
              <p className="text-[var(--rr-warning)]">
                {status.engine === 'paddleocr' ? 'PaddleOCR' : 'Tesseract'} is selected but unavailable;
                configure the engine before starting OCR. {status.note}
              </p>
            )}
            <p className="muted">Configured languages: {status.languages || 'not reported'}.</p>
          </div>
        ) : null}
      </div>
    </Card>
  );
}
