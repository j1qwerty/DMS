import { useEffect, useRef, useState } from 'react';
import { dataSource } from '../services';
import { realtime } from '../services/realtime';
import type { ScanOcrJob, ScanOcrSourceVariant } from '../types';
import { useQuery, useService } from './useService';

export function useScanOcrRun(
  scan: {
    id: string;
    sourceRevision?: string;
    hasDocument?: boolean;
    hasProcessed?: boolean;
  },
  pollIntervalMs = 1200,
) {
  const service = useService();
  const scanId = scan.id;
  const sourceRevision = scan.sourceRevision ?? '1';
  const sourceVariant: ScanOcrSourceVariant = scan.hasProcessed === true ? 'processed' : 'original';
  const supported = scan.hasDocument === true;
  const sourceKey = JSON.stringify([scanId, sourceRevision, sourceVariant]);
  const {
    data: latestResponse,
    loading: queryLoading,
    error,
    reload,
  } = useQuery(
    () =>
      supported
        ? service.digitization.latestOcrJob(scanId, sourceRevision, sourceVariant)
        : Promise.resolve(null),
    [supported, scanId, sourceRevision, sourceVariant],
    null as ScanOcrJob | null,
  );
  const latest =
    latestResponse?.scanId === scanId &&
    latestResponse.sourceRevision === sourceRevision &&
    latestResponse.sourceVariant === sourceVariant
      ? latestResponse
      : null;
  const [accepted, setAccepted] = useState<ScanOcrJob | null>(null);
  const [submittingKey, setSubmittingKey] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<{ sourceKey: string; message: string } | null>(
    null,
  );
  const inFlight = useRef(new Set<string>());
  const acceptedForSource =
    accepted?.scanId === scanId &&
    accepted.sourceRevision === sourceRevision &&
    accepted.sourceVariant === sourceVariant
      ? accepted
      : null;
  const job =
    acceptedForSource &&
    (!latest ||
      (latest.id !== acceptedForSource.id && latest.requestedAt <= acceptedForSource.requestedAt))
      ? acceptedForSource
      : latest;
  const active = job?.status === 'Queued' || job?.status === 'Running';
  const submitting = submittingKey === sourceKey;

  useEffect(() => {
    if (!supported) return;
    const unsubscribeReconnect = realtime.onReconnect(reload);
    const refreshWhenOnline = () => reload();
    window.addEventListener('online', refreshWhenOnline);
    return () => {
      unsubscribeReconnect();
      window.removeEventListener('online', refreshWhenOnline);
    };
  }, [supported, scanId, sourceRevision, sourceVariant, reload]);

  useEffect(() => {
    if (!active || queryLoading) return;
    const interval = error ? Math.max(pollIntervalMs, 5000) : pollIntervalMs;
    const timer = window.setTimeout(reload, interval);
    return () => window.clearTimeout(timer);
  }, [active, error, pollIntervalMs, queryLoading, reload]);

  const start = async () => {
    if (!supported || inFlight.current.has(sourceKey) || active) return;
    const requestedKey = sourceKey;
    inFlight.current.add(requestedKey);
    setSubmittingKey(requestedKey);
    setSubmitError(null);
    try {
      const result = await service.digitization.queueOcrJob(
        scanId,
        sourceRevision,
        sourceVariant,
      );
      if (result.ok) setAccepted(result.value);
      else setSubmitError({ sourceKey: requestedKey, message: result.error });
    } catch {
      setSubmitError({
        sourceKey: requestedKey,
        message: 'Could not queue page OCR. Check the connection and retry.',
      });
    } finally {
      inFlight.current.delete(requestedKey);
      setSubmittingKey((current) => (current === requestedKey ? null : current));
      reload();
    }
  };

  return {
    job,
    active,
    loading: queryLoading,
    error,
    submitError: submitError?.sourceKey === sourceKey ? submitError.message : null,
    submitting,
    supported,
    sourceVariant,
    localDemo: dataSource === 'local',
    reload,
    start,
  };
}
