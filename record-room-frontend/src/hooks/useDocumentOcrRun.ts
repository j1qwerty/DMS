import { useEffect, useRef, useState } from 'react';
import { dataSource } from '../services';
import { realtime, realtimeGroupsForQuery } from '../services/realtime';
import type { DocumentOcrJob } from '../types';
import { useQuery, useService } from './useService';

export function useDocumentOcrRun(attachment?: { fileId: string; id: string }) {
  const service = useService();
  const fileId = attachment?.fileId;
  const documentId = attachment?.id;
  const supported = dataSource === 'api' && !!fileId && !!documentId;
  const sourceKey = fileId && documentId ? JSON.stringify([fileId, documentId]) : '';
  const {
    data: latestResponse,
    loading: queryLoading,
    error,
    reload,
  } = useQuery(
    () =>
      supported && fileId && documentId
        ? service.files.latestDocumentOcrJob(fileId, documentId)
        : Promise.resolve(null),
    [supported, fileId, documentId],
    undefined as DocumentOcrJob | null | undefined,
  );
  const latest = latestResponse ?? null;
  const loading = queryLoading || (latestResponse === undefined && !error);
  const [accepted, setAccepted] = useState<DocumentOcrJob | null>(null);
  const [submittingSource, setSubmittingSource] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<{ sourceKey: string; message: string } | null>(null);
  const inFlight = useRef(new Set<string>());
  const submitting = submittingSource === sourceKey;
  const visibleSubmitError = submitError?.sourceKey === sourceKey ? submitError.message : null;
  const acceptedForSource =
    accepted?.fileId === fileId && accepted?.documentId === documentId ? accepted : null;
  // Keep the UI source-scoped even if an adapter or a delayed response ever
  // returns a job for a different attachment than the requested key.
  const latestForSource =
    latest?.fileId === fileId && latest?.documentId === documentId ? latest : null;
  const job =
    acceptedForSource &&
    (!latestForSource ||
      (latestForSource.id !== acceptedForSource.id &&
        latestForSource.requestedAt <= acceptedForSource.requestedAt))
      ? acceptedForSource
      : latestForSource;
  const active = job?.status === 'Queued' || job?.status === 'Running';

  // Rejoin both resource groups after reconnect. Page and terminal hints refresh
  // this attachment's persisted job; active runs still poll as a recovery path.
  useEffect(() => {
    if (!supported || !fileId || !documentId) return;
    const groups = realtimeGroupsForQuery(['digitization'], [documentId, fileId]);
    const releaseGroup = realtime.retain(groups);
    const unsubscribeNotification = realtime.subscribe((notification) => {
      if (notification.channel !== 'digitization') return;
      if (
        notification.action === 'realtime.overflow.reconcile' &&
        (notification.entityId === documentId || notification.entityId === fileId)
      ) {
        reload();
        return;
      }
      const legacyCompletion =
        notification.action === 'document.ocr.processed' && notification.entityId === documentId;
      const attachmentRefresh =
        (notification.action === 'document.ocr.page.updated' ||
          notification.action === 'document.ocr.job.updated') &&
        notification.entityId === fileId;
      if (legacyCompletion || attachmentRefresh) reload();
    }, groups);
    const unsubscribeReconnect = realtime.onReconnect(reload);
    const refreshWhenOnline = () => reload();
    window.addEventListener('online', refreshWhenOnline);
    return () => {
      unsubscribeNotification();
      unsubscribeReconnect();
      releaseGroup();
      window.removeEventListener('online', refreshWhenOnline);
    };
  }, [supported, fileId, documentId, reload]);

  useEffect(() => {
    if (!active || loading) return;
    const next = window.setTimeout(reload, error ? 5000 : 1250);
    return () => window.clearTimeout(next);
  }, [active, error, loading, reload]);

  const start = async () => {
    if (!supported || !fileId || !documentId || inFlight.current.has(sourceKey) || active) return;
    const requestedSourceKey = sourceKey;
    inFlight.current.add(requestedSourceKey);
    setSubmittingSource(requestedSourceKey);
    setSubmitError(null);
    try {
      const result = await service.files.requestDocumentOcrJob(fileId, documentId);
      if (result.ok) setAccepted(result.value);
      else setSubmitError({ sourceKey: requestedSourceKey, message: result.error });
    } catch {
      setSubmitError({
        sourceKey: requestedSourceKey,
        message: 'OCR could not be started. Check the connection and retry.',
      });
    } finally {
      inFlight.current.delete(requestedSourceKey);
      setSubmittingSource((current) =>
        current === requestedSourceKey ? null : current,
      );
      reload();
    }
  };

  return {
    job,
    active,
    loading,
    error,
    submitError: visibleSubmitError,
    submitting,
    supported,
    reload,
    start,
  };
}
