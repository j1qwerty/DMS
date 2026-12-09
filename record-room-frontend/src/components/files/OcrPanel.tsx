import { Suspense, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Copy, PencilSimple } from '@phosphor-icons/react';
import { Document, Page } from 'react-pdf';
import { usePageKeys } from '../../hooks/usePageKeys';
import { useScanOcrRun } from '../../hooks/useScanOcrRun';
import { OcrRunStatus } from './OcrRunStatus';
import { ScanOcrRunFeedback } from './ScanOcrRunFeedback';
import { describeScanOcrJob } from './scanOcrJobStatus';
import { useFlash, useService, useSession } from '../../hooks/useService';
import { useReaderWidth } from '../../hooks/useReaderWidth';
import { PageStepper } from './PageStepper';
import type { FileScan } from '../../types';
import { Button, LinkButton } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { StatusBadge } from '../ui/Flash';
import { RECENT_PROFILE, recentScope, type RecentScope } from '../../lib/recent';
import {
  readScanOcrDraft,
  removeScanOcrDraft,
  scanOcrDraftKey,
  writeScanOcrDraft,
  type ScanOcrDraft,
} from '../../lib/scanOcrDraft';
import type { ScanOcrRevisionConflict } from '../../services/contracts';

interface ScanOcrEditTarget extends ScanOcrDraft {
  storageKey: string | null;
}

const PDF_OPTIONS = {
  cMapUrl: '/cmaps/',
  standardFontDataUrl: '/standard_fonts/',
  wasmUrl: '/wasm/',
};

export function OcrPanel({
  fileId,
  pages,
  reload,
  selectedScanId,
  onSelectScan,
}: {
  fileId: string;
  pages: FileScan[];
  reload: () => void;
  selectedScanId?: string;
  onSelectScan?: (scanId: string) => void;
}) {
  const { allowed, user } = useSession();
  const draftScope = useMemo(
    () =>
      recentScope(user ? { id: user.id, userName: user.userName } : null, RECENT_PROFILE),
    [user?.id, user?.userName],
  );
  const scans = useMemo(
    () => pages.filter((page) => page.hasDocument || page.ocrText?.trim()),
    [pages],
  );
  const [localSelectedId, setLocalSelectedId] = useState<string>();
  const [editingId, setEditingId] = useState<string>();
  const selectedId = selectedScanId ?? localSelectedId;
  const selectedIndex = scans.findIndex((scan) => scan.id === selectedId);
  const index = selectedIndex < 0 ? 0 : selectedIndex;
  const page = selectedScanId !== undefined && selectedIndex < 0 ? undefined : scans[index];
  const editing = page?.id === editingId;
  const select = (position: number) => {
    const next = scans[position - 1];
    if (next && !editing) {
      if (onSelectScan) onSelectScan(next.id);
      else setLocalSelectedId(next.id);
    }
  };
  usePageKeys((delta) => select(index + 1 + delta), scans.length > 1 && !editing);

  if (!page)
    return (
      <EmptyState
        title={
          selectedScanId !== undefined && scans.length > 0
            ? 'Selected scan is unavailable'
            : 'No pages to read'
        }
        description={
          selectedScanId !== undefined && scans.length > 0
            ? 'This scan is no longer available. The workspace will select an available scan.'
            : 'Pages with a scan or saved text appear here.'
        }
      />
    );

  return (
    <section
      aria-label="Workspace OCR"
      className="overflow-hidden rounded-xl border border-base bg-[var(--rr-surface)]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base bg-[var(--rr-bg)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <PageStepper page={index + 1} total={scans.length} disabled={editing} onChange={select} />
          <p className="muted text-xs">Workspace OCR</p>
        </div>
        {allowed('studio.use') && (
          <LinkButton
            size="sm"
            variant="ghost"
            to={`/files/${fileId}/studio?page=${encodeURIComponent(page.id)}`}
            icon={<PencilSimple size={15} />}
          >
            Open page in Studio
          </LinkButton>
        )}
      </div>
      <WorkspaceRunContexts
        scans={scans}
        selectedScanId={page.id}
      />
      <WorkspacePage
        key={page.id}
        fileId={fileId}
        page={page}
        scans={scans}
        reload={reload}
        draftScope={draftScope}
        onEditing={(active) => setEditingId(active ? page.id : undefined)}
      />
    </section>
  );
}

/** Shows persisted run snapshots for pages other than the one currently open. */
function WorkspaceRunContexts({
  scans,
  selectedScanId,
}: {
  scans: FileScan[];
  selectedScanId: string;
}) {
  const [batchStart, setBatchStart] = useState(0);
  const batchSize = 8;
  const otherScans = scans.filter((scan) => scan.id !== selectedScanId);
  if (!otherScans.length) return null;
  const lastBatchStart = Math.floor((otherScans.length - 1) / batchSize) * batchSize;
  const effectiveBatchStart = Math.min(batchStart, lastBatchStart);
  const batch = otherScans.slice(effectiveBatchStart, effectiveBatchStart + batchSize);
  const first = batch[0];
  const last = batch[batch.length - 1];
  const batchNumber = Math.floor(effectiveBatchStart / batchSize) + 1;
  const batchCount = Math.ceil(otherScans.length / batchSize);
  return (
    <div className="border-b border-base px-3 py-2" aria-label="Other page OCR runs">
      <p className="muted mb-2 text-xs">
        OCR runs on other pages · saved job state, separate from page review. Checking batch{' '}
        {batchNumber} of {batchCount}: page records {first.pageNo}–{last.pageNo} ({batch.length} of{' '}
        {otherScans.length} other scan pages). Only this batch is queried.
      </p>
      <div className="space-y-2">
        {batch.map((scan) => (
          <WorkspaceRunContext key={scan.id} scan={scan} />
        ))}
      </div>
      {batchCount > 1 && (
        <div className="mt-2 flex justify-between gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={effectiveBatchStart === 0}
            onClick={() => setBatchStart(Math.max(0, effectiveBatchStart - batchSize))}
          >
            Previous page activity
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={effectiveBatchStart >= lastBatchStart}
            onClick={() => setBatchStart(Math.min(effectiveBatchStart + batchSize, lastBatchStart))}
          >
            Load next page activity
          </Button>
        </div>
      )}
    </div>
  );
}

function WorkspaceRunContext({ scan }: { scan: FileScan }) {
  const { allowed } = useSession();
  const ocrRun = useScanOcrRun(scan, 10_000);
  const job = ocrRun.job;
  const hasPageFailures = (job?.failedPages ?? 0) > 0;
  if (
    !job ||
    (job.status !== 'Queued' && job.status !== 'Running' && job.status !== 'Failed' && !hasPageFailures)
  )
    return null;
  const failed = job.status === 'Failed' || hasPageFailures;
  const label =
    job.status === 'Queued'
      ? 'Queued'
      : job.status === 'Running'
        ? `OCR ${job.stage.toLowerCase()}`
        : job.status === 'Failed'
          ? `OCR failed${job.failureCode ? ` (${job.failureCode})` : ''}`
          : `OCR completed with ${job.failedPages} failed page(s)`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-base bg-[var(--rr-bg)] px-3 py-2">
      <div className="min-w-0 flex-1">
        <OcrRunStatus
          label={`${label} · page ${scan.pageNo}, v${scan.version} · source revision ${job.sourceRevision} · ${job.sourceVariant} source`}
          active={job.status === 'Queued' || job.status === 'Running'}
          error={failed}
          done={job.pagesCompleted}
          total={job.totalPages}
        />
        {failed && (
          <p className="muted mt-1 text-xs">
            {job.savedPages > 0
              ? `${job.savedPages} page(s) saved before the run stopped; saved OCR text remains available.`
              : 'Saved OCR text remains available.'}
          </p>
        )}
      </div>
      {failed && allowed('studio.use') && scan.hasDocument && (
        <Button
          size="sm"
          variant="secondary"
          disabled={ocrRun.submitting || ocrRun.active}
          onClick={() => void ocrRun.start()}
        >
          {ocrRun.submitting ? 'Queueing…' : 'Retry OCR'}
        </Button>
      )}
      {ocrRun.submitError && (
        <p className="w-full text-xs text-[var(--rr-danger)]" role="alert">
          {ocrRun.submitError}
        </p>
      )}
    </div>
  );
}

function WorkspacePage({
  fileId,
  page,
  scans,
  reload,
  draftScope,
  onEditing,
}: {
  fileId: string;
  page: FileScan;
  scans: FileScan[];
  reload: () => void;
  draftScope: RecentScope | null;
  onEditing: (editing: boolean) => void;
}) {
  const service = useService();
  const { allowed } = useSession();
  const { success, danger } = useFlash();
  const [draft, setDraft] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<ScanOcrEditTarget | null>(null);
  const [conflict, setConflict] = useState<ScanOcrRevisionConflict | null>(null);
  const [acknowledgedPageRevision, setAcknowledgedPageRevision] = useState<{
    text: number;
    source: string;
  } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [, refreshDraft] = useReducer((version: number) => version + 1, 0);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ url: string; pdf: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirmed, setConfirmed] = useState<{ before?: string; after: string }>();
  const ocrRun = useScanOcrRun(page);
  const canvasRef = useRef<HTMLDivElement>(null);
  const width = useReaderWidth(canvasRef);
  const canEdit = allowed('digitization.upload');
  const isProcessing = page.status === 'Processing';
  const draftKey = scanOcrDraftKey(draftScope, fileId, page.id, page.pageNo);
  const recoverableDraft = readScanOcrDraft(draftKey);
  const editorForScope = editTarget !== null && editTarget.storageKey === draftKey;
  const visibleDraft = editorForScope ? draft : null;
  const editIsDirty =
    editTarget !== null &&
    editTarget.storageKey === draftKey &&
    draft !== null &&
    draft !== editTarget.baseText;
  const currentPageRevision = page.ocrRevision ?? 0;
  const currentPageSourceRevision = page.sourceRevision ?? '1';
  const pageRevisionDiffersFromEdit =
    editIsDirty &&
    editTarget !== null &&
    editTarget.scanId === page.id &&
    (currentPageRevision !== editTarget.expectedRevision ||
      currentPageSourceRevision !== editTarget.expectedSourceRevision);
  const pageRevisionWasAcknowledged =
    acknowledgedPageRevision?.text === currentPageRevision &&
    acknowledgedPageRevision.source === currentPageSourceRevision;
  const pageRevisionConflict =
    pageRevisionDiffersFromEdit && !pageRevisionWasAcknowledged
      ? {
          currentRevision: currentPageRevision,
          currentText: page.ocrText ?? null,
          currentTextSource: page.ocrTextSource ?? 'legacy_unknown',
          currentSourceRevision: currentPageSourceRevision,
        }
      : null;
  const activeConflict = pageRevisionConflict ?? conflict;
  const matchingRecoverableDraft =
    recoverableDraft?.fileId === fileId &&
    recoverableDraft.scanId === page.id &&
    recoverableDraft.pageNo === page.pageNo;
  const text =
    confirmed && page.ocrText === confirmed.before ? confirmed.after : (page.ocrText ?? '');
  const savedBlank =
    text.length === 0 &&
    ((page.ocrTextSource === 'manual' && page.ocrText === '') || confirmed?.after === '');

  useEffect(() => {
    if (ocrRun.job?.status === 'Completed' || ocrRun.job?.status === 'Failed') reload();
  }, [ocrRun.job?.id, ocrRun.job?.status, reload]);

  useEffect(() => {
    if (!editTarget || !editorForScope || draft === null) return;
    if (draft === editTarget.baseText) {
      removeScanOcrDraft(editTarget.storageKey);
      return;
    }
    writeScanOcrDraft(editTarget.storageKey, {
      fileId: editTarget.fileId,
      scanId: editTarget.scanId,
      pageNo: editTarget.pageNo,
      text: draft,
      baseText: editTarget.baseText,
      expectedRevision: editTarget.expectedRevision,
      expectedSourceRevision: editTarget.expectedSourceRevision,
    });
  }, [editorForScope, editTarget, draft]);

  useEffect(() => {
    if (!editIsDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [editIsDirty]);

  useEffect(() => {
    if (!page.hasDocument) return;
    let live = true;
    let url: string | null = null;
    void service.digitization
      .scanBlob(page.id, page.hasProcessed ? 'processed' : 'original')
      .then((blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setPreview({ url, pdf: blob.type === 'application/pdf' });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [page.id, page.hasDocument, page.hasProcessed, page.enhancement, page.sha256, service]);

  const edit = () => {
    const target: ScanOcrEditTarget = {
      fileId,
      scanId: page.id,
      pageNo: page.pageNo,
      text,
      baseText: text,
      expectedRevision: page.ocrRevision ?? 0,
      expectedSourceRevision: page.sourceRevision ?? '1',
      storageKey: draftKey,
    };
    setEditTarget(target);
    setDraft(text);
    setSaveError(null);
    setConflict(null);
    setAcknowledgedPageRevision(null);
    onEditing(true);
  };

  const recoverDraft = () => {
    if (!recoverableDraft) return;
    if (
      recoverableDraft.fileId !== fileId ||
      recoverableDraft.scanId !== page.id ||
      recoverableDraft.pageNo !== page.pageNo
    ) {
      removeScanOcrDraft(draftKey);
      refreshDraft();
      return;
    }
    setEditTarget({ ...recoverableDraft, storageKey: draftKey });
    setDraft(recoverableDraft.text);
    setSaveError(null);
    setAcknowledgedPageRevision(null);
    const currentRevision = page.ocrRevision ?? 0;
    const currentSourceRevision = page.sourceRevision ?? '1';
    setConflict(
      currentRevision !== recoverableDraft.expectedRevision ||
        currentSourceRevision !== recoverableDraft.expectedSourceRevision
        ? {
            currentRevision,
            currentText: page.ocrText ?? null,
            currentTextSource: page.ocrTextSource ?? 'legacy_unknown',
            currentSourceRevision,
          }
        : null,
    );
    onEditing(true);
  };

  const discardEdit = () => {
    removeScanOcrDraft(editTarget?.storageKey ?? draftKey);
    setConfirmExit(false);
    setDraft(null);
    setEditTarget(null);
    setConflict(null);
    setAcknowledgedPageRevision(null);
    setSaveError(null);
    onEditing(false);
    refreshDraft();
  };

  const requestExit = () => {
    if (editIsDirty) {
      setConfirmExit(true);
      return;
    }
    discardEdit();
  };

  const keepDraftAndExit = () => {
    if (editTarget && editorForScope && draft !== null && editIsDirty)
      writeScanOcrDraft(editTarget.storageKey, {
        fileId: editTarget.fileId,
        scanId: editTarget.scanId,
        pageNo: editTarget.pageNo,
        text: draft,
        baseText: editTarget.baseText,
        expectedRevision: editTarget.expectedRevision,
        expectedSourceRevision: editTarget.expectedSourceRevision,
      });
    setConfirmExit(false);
    setDraft(null);
    setEditTarget(null);
    setConflict(null);
    setAcknowledgedPageRevision(null);
    setSaveError(null);
    onEditing(false);
    refreshDraft();
  };

  const save = async () => {
    if (draft === null || !editTarget || !editorForScope || activeConflict) return;
    setSaving(true);
    try {
      const result = await service.digitization.saveOcrText(
        editTarget.scanId,
        draft,
        editTarget.expectedRevision,
        editTarget.expectedSourceRevision,
      );
      if (!result.ok) {
        setSaveError(result.error);
        if (result.conflict) setConflict(result.conflict);
        return;
      }
      setConfirmed({ before: page.ocrText, after: result.value.ocrText ?? draft });
      removeScanOcrDraft(editTarget.storageKey);
      setDraft(null);
      setEditTarget(null);
      setConflict(null);
      setAcknowledgedPageRevision(null);
      setSaveError(null);
      setConfirmExit(false);
      onEditing(false);
      refreshDraft();
      reload();
      success(`OCR text saved for page ${page.pageNo}.`);
    } catch {
      setSaveError('Could not save the OCR correction. Your draft is still available.');
    } finally {
      setSaving(false);
    }
  };

  const resolveConflictAndKeepDraft = () => {
    if (!editTarget || !activeConflict) return;
    setAcknowledgedPageRevision({ text: currentPageRevision, source: currentPageSourceRevision });
    setEditTarget((current) =>
      current
        ? {
            ...current,
            baseText: activeConflict.currentText ?? '',
            expectedRevision: activeConflict.currentRevision,
            expectedSourceRevision: activeConflict.currentSourceRevision,
          }
        : current,
    );
    setConflict(null);
    setSaveError(null);
  };

  const discardStoredDraft = () => {
    removeScanOcrDraft(draftKey);
    refreshDraft();
  };

  const rerun = async () => {
    await ocrRun.start();
  };

  const job = ocrRun.job;
  const runStatus = job ? describeScanOcrJob(job) : null;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      success('Text copied.');
    } catch {
      danger('Clipboard access blocked.');
    }
  };

  return (
    <div className="grid min-w-0 lg:h-[calc(100dvh-16rem)] lg:grid-cols-[minmax(0,1fr)_minmax(290px,36%)]">
      <div className="order-2 min-w-0 lg:order-1">
        <div
          className="truncate border-b border-base px-4 py-3 text-sm font-semibold"
          title={page.filename}
        >
          {page.filename}
        </div>
        <div
          ref={canvasRef}
          className="min-h-72 overflow-auto bg-[var(--rr-surface-2)] p-3 sm:p-4 lg:h-full"
        >
          {preview?.pdf ? (
            <Suspense fallback={<p className="muted text-sm">Loading preview…</p>}>
              <Document file={preview.url} options={PDF_OPTIONS}>
                <Page
                  pageNumber={page.pageIndex ?? 1}
                  width={width || undefined}
                  className="mx-auto shadow-sm"
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                />
              </Document>
            </Suspense>
          ) : preview ? (
            <img
              src={preview.url}
              alt={page.filename}
              onError={() => {
                setPreview(null);
                setFailed(true);
              }}
              className="mx-auto block max-w-full rounded-sm shadow-sm"
            />
          ) : (
            <p className="muted py-8 text-center text-sm">
              {failed || !page.hasDocument ? 'Preview unavailable.' : 'Loading preview…'}
            </p>
          )}
        </div>
      </div>
      <aside
        aria-label="Page text"
        className="order-1 flex max-h-[42dvh] min-h-[12rem] min-w-0 flex-col overflow-hidden border-b border-base lg:order-2 lg:h-full lg:max-h-none lg:min-h-0 lg:border-b-0 lg:border-l"
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-base px-4 py-2.5">
          <div>
            <p className="text-sm font-semibold">OCR text</p>
            <p className="muted mt-0.5 text-xs">
              Page {page.pageNo} · v{page.version} · source revision {page.sourceRevision ?? '1'} · text
              revision {page.ocrRevision ?? 0}
              {page.ocrTextSource === 'manual' ? ' · manual correction' : ''} ·{' '}
              {ocrRun.sourceVariant} source
            </p>
          </div>
          <StatusBadge status={page.status} />
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 sm:p-4">
          {ocrRun.submitting ? (
            <OcrRunStatus label={`Queueing OCR for the ${ocrRun.sourceVariant} scan…`} active />
          ) : ocrRun.loading && !job ? (
            <OcrRunStatus label="Checking saved OCR job…" active />
          ) : runStatus ? (
            <ScanOcrRunFeedback
              presentation={runStatus}
              layout="inline"
              context={
                job && (ocrRun.active || job.status === 'Failed')
                  ? `Page ${page.pageNo}, v${page.version} · source revision ${job.sourceRevision}. OCR job status is separate from page review status.`
                  : undefined
              }
              retry={
                job &&
                (job.status === 'Failed' || job.failedPages > 0) &&
                allowed('studio.use') &&
                page.hasDocument
                  ? {
                      label: ocrRun.submitting ? 'Queueing…' : 'Retry OCR',
                      disabled: ocrRun.submitting || ocrRun.active,
                      onClick: () => void ocrRun.start(),
                    }
                  : undefined
              }
              submitError={ocrRun.submitError}
            />
          ) : isProcessing ? (
            <OcrRunStatus label="OCR is processing this page…" active />
          ) : ocrRun.submitError ? (
            <ScanOcrRunFeedback
              presentation={{ label: ocrRun.submitError, error: true }}
              layout="inline"
            />
          ) : null}
          {ocrRun.error && (
            <p className="text-xs text-[var(--rr-danger)]" role="alert">
              Saved OCR job status could not be refreshed. The last saved page text remains shown.
            </p>
          )}
          {ocrRun.localDemo && (
            <p className="muted text-xs">
              Local demo mode records a deterministic sample OCR result. Connect the API for real
              recognition.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {!!text.trim() && visibleDraft === null && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Copy size={14} />}
                onClick={() => void copy(text)}
              >
                Copy
              </Button>
            )}
            {visibleDraft === null &&
              (!!text.trim() || scans.some((scan) => scan.ocrText?.trim())) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void copy(
                    scans
                      .map(
                        (scan) =>
                          `Page ${scan.pageNo} · v${scan.version}\n${scan.id === page.id ? text : (scan.ocrText ?? '')}`,
                      )
                      .join('\n\n'),
                  )
                }
              >
                Copy all
              </Button>
            )}
            {canEdit && visibleDraft === null && !matchingRecoverableDraft && (
              <Button
                size="sm"
                variant="secondary"
                disabled={ocrRun.active || ocrRun.submitting}
                onClick={edit}
              >
                Edit text
              </Button>
            )}
            {allowed('studio.use') && page.hasDocument && visibleDraft === null && (
              <Button
                size="sm"
                variant="ghost"
                disabled={ocrRun.active || ocrRun.submitting || isProcessing}
                onClick={() => void rerun()}
              >
                {ocrRun.submitting ? 'Queueing…' : 'Re-run page OCR'}
              </Button>
            )}
          </div>
          {matchingRecoverableDraft && draft === null && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-base bg-[var(--rr-bg)] p-3">
              <p className="muted text-xs">
                An unsaved correction for this scan page is saved in this browser tab.
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={recoverDraft}>
                  Recover draft
                </Button>
                <Button size="sm" variant="ghost" onClick={discardStoredDraft}>
                  Discard draft
                </Button>
              </div>
            </div>
          )}
          {visibleDraft !== null ? (
            <>
              <p className="muted text-xs">
                Editing this scan page at text revision {editTarget?.expectedRevision ?? 0} and
                source revision {editTarget?.expectedSourceRevision ?? 'unknown'}.
              </p>
              <textarea
                value={visibleDraft}
                onChange={(event) => setDraft(event.target.value)}
                disabled={saving}
                rows={14}
                aria-label="OCR correction"
                className="focus-ring min-h-48 w-full rounded-lg border border-base bg-[var(--rr-bg)] p-3 text-sm leading-6"
              />
              {saveError && (
                <p className="text-xs text-[var(--rr-danger)]" role="alert">
                  {saveError}
                </p>
              )}
              {activeConflict && editTarget && (
                <div
                  role="alert"
                  className="space-y-2 rounded-lg border border-[color-mix(in_srgb,var(--rr-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--rr-danger)_8%,transparent)] p-3"
                >
                  <p className="text-xs font-semibold text-[var(--rr-danger)]">
                    {activeConflict.currentSourceRevision !== editTarget.expectedSourceRevision
                      ? 'The scan source changed while you were editing.'
                      : 'OCR text changed while you were editing.'}{' '}
                    Your draft is safe and was not saved.
                  </p>
                  <p className="muted text-xs">
                    Latest saved text · revision {activeConflict.currentRevision} · source{' '}
                    {activeConflict.currentSourceRevision} · {activeConflict.currentTextSource}:
                  </p>
                  <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--rr-bg)] p-2 text-xs leading-5">
                    {activeConflict.currentText === ''
                      ? '(saved blank)'
                      : activeConflict.currentText ?? '(no saved OCR text for this page)'}
                  </pre>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="ghost" onClick={() => void copy(visibleDraft)}>
                      Copy my draft
                    </Button>
                    <Button size="sm" variant="secondary" onClick={resolveConflictAndKeepDraft}>
                      Keep my draft for latest version
                    </Button>
                  </div>
                </div>
              )}
              {confirmExit && editIsDirty && (
                <div
                  role="alert"
                  aria-labelledby="scan-ocr-exit-warning"
                  className="rounded-lg border border-[color-mix(in_srgb,var(--rr-warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--rr-warning)_8%,transparent)] p-3"
                >
                  <p id="scan-ocr-exit-warning" className="text-xs font-semibold">
                    This OCR correction has unsaved changes.
                  </p>
                  <p className="muted mt-1 text-xs leading-5">
                    Keep it in this browser tab to recover later, discard it, or continue editing.
                  </p>
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <Button size="sm" variant="ghost" disabled={saving} onClick={() => setConfirmExit(false)}>
                      Keep editing
                    </Button>
                    <Button size="sm" variant="ghost" disabled={saving} onClick={discardEdit}>
                      Discard draft
                    </Button>
                    <Button size="sm" variant="secondary" disabled={saving} onClick={keepDraftAndExit}>
                      Keep draft and close
                    </Button>
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" disabled={saving} onClick={requestExit}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={saving || activeConflict !== null}
                  onClick={() => void save()}
                >
                  {saving ? 'Saving…' : 'Save correction'}
                </Button>
              </div>
            </>
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-6">
              {text.trim() ||
                (savedBlank
                  ? 'A saved manual correction deliberately leaves this scan page blank.'
                  : isProcessing
                    ? 'OCR is processing.'
                    : 'No saved text for this page.')}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
