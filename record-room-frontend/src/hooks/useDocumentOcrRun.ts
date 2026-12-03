import { useEffect, useRef, useState } from 'react';
import { dataSource } from '../services';
import type { DocumentOcrJob } from '../types';
import { useQuery, useService } from './useService';

export function useDocumentOcrRun(attachment?: { fileId: string; id: string }) {
  const service = useService();
  const fileId = attachment?.fileId;
  const documentId = attachment?.id;
  const supported = dataSource === 'api' && !!fileId && !!documentId;
  const {
    data: latest,
    loading,
    error,
    reload,
  } = useQuery(
    () =>
      supported && fileId && documentId
        ? service.files.latestDocumentOcrJob(fileId, documentId)
        : Promise.resolve(null),
    [supported, fileId, documentId],
    null,
  );
  const [accepted, setAccepted] = useState<DocumentOcrJob | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const acceptedForSource =
    accepted?.fileId === fileId && accepted?.documentId === documentId ? accepted : null;
  const job =
    acceptedForSource &&
    (!latest ||
      (latest.id !== acceptedForSource.id && latest.requestedAt <= acceptedForSource.requestedAt))
      ? acceptedForSource
      : latest;
  const active = job?.status === 'Queued' || job?.status === 'Running';

  useEffect(() => {
    if (!active || loading) return;
    const next = window.setTimeout(reload, error ? 5000 : 1250);
    return () => window.clearTimeout(next);
  }, [active, error, loading, reload]);

  const start = async () => {
    if (!supported || !fileId || !documentId || inFlight.current || active) return;
    inFlight.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await service.files.requestDocumentOcrJob(fileId, documentId);
      if (result.ok) setAccepted(result.value);
      else setSubmitError(result.error);
    } catch {
      setSubmitError('OCR could not be started. Check the connection and retry.');
    } finally {
      inFlight.current = false;
      setSubmitting(false);
      reload();
    }
  };

  return { job, active, loading, error, submitError, submitting, supported, reload, start };
}
