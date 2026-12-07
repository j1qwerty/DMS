/**
 * Scan composition studio (work plan §3.4), redesigned: a clean page grid
 * where cards show only the preview and a status dot — click a card for the
 * full-screen preview, where every action (rotate, enhance, OCR, compare,
 * duplicate, delete) lives. Reordering is an explicit mode behind the
 * "Reorder" button: drag-and-drop is only on then, so a click never has to
 * guess between "open" and "drag". Page-extraction and OCR of new uploads run
 * as a background queue (the API OCRs in the background too), so the grid
 * stays usable while pages land.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowRight,
  ArrowsDownUp,
  ArrowsInLineHorizontal,
  ArrowsOut,
  CheckCircle,
  Copy,
  DownloadSimple,
  FilePdf,
  FloppyDisk,
  PencilSimple,
  Plus,
  Spinner,
  TextAa,
  Trash,
  X,
  XCircle,
} from '@phosphor-icons/react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { Field, TextArea, TextInput } from '../components/ui/Field';
import { StatusBadge } from '../components/ui/Flash';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { PageImageViewer } from '../components/files/PageImageViewer';
import { OcrRunStatus } from '../components/files/OcrRunStatus';
import { describeScanOcrJob } from '../components/files/scanOcrJobStatus';
import { service } from '../services';
import { useFlash, useSession } from '../hooks/useService';
import { isTyping, usePageKeys } from '../hooks/usePageKeys';
import { realtime } from '../services/realtime';
import { documentAcceptAttribute } from '../lib/document';
import { extractPdfPagesToImages } from '../lib/pdf-unpack';
import { cn } from '../lib/utils';
import type { DocumentDerivative, FileScan, RecordFile, RecordFileDocument } from '../types';
import {
  type StudioDraftState,
  type UnifiedDocumentVersion,
  getStudioDraft,
  setStudioDraft,
  computeNextVersionName,
  documentVersionKey,
} from '../lib/studioDraft';
import { reconcileStudioPages } from '../lib/studioOrder';

const ENHANCEMENTS = ['deskew', 'despeckle', 'binarize', 'crop', 'contrast'] as const;

const STATUS_DOT: Record<string, string> = {
  Processing: 'bg-amber-400 animate-pulse',
  'Pending review': 'bg-amber-500',
  Approved: 'bg-emerald-500',
  Rejected: 'bg-rose-500',
  Duplicate: 'bg-slate-400',
  Active: 'bg-emerald-500',
};

function isImmutableScan(scan: FileScan | null | undefined): boolean {
  return scan?.status === 'Approved' || scan?.status === 'Active';
}

type StudioPreview = { signature: string; url: string };
type StudioResetSnapshot = {
  workspaceRevision: string | null;
  isAdmin: boolean;
  pageIds: string[];
  eligibleIds: string[];
  approvedKeptLabels: string[];
};

const previewSignature = (page: FileScan, invalidation = 0) =>
  JSON.stringify([
    page.fileId,
    page.id,
    page.version,
    page.hasProcessed === true ? 'processed' : 'original',
    page.sourceRevision ?? '',
    page.sha256 ?? '',
    page.enhancement ?? '',
    page.filename,
    page.pageIndex ?? 0,
    invalidation,
  ]);

const MAX_PREVIEW_LOADS = 4;
const MAX_CACHED_PREVIEWS = 32;

function getReaderReturnPath(candidate: string | null, fileId: string | undefined): string | null {
  if (!candidate || !fileId) return null;
  try {
    const url = new URL(candidate, window.location.origin);
    const readerPaths = new Set([
      `/files/${fileId}/scan`,
      `/files/${fileId}/ocr`,
      `/files/${fileId}/preview`,
    ]);
    if (url.origin !== window.location.origin || !readerPaths.has(url.pathname)) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

export function ScanStudioPage() {
  const { fileId } = useParams<{ fileId: string }>();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const readerReturnPath = getReaderReturnPath(params.get('return'), fileId);
  const { allowed, user } = useSession();
  const { success, danger } = useFlash();
  const canUploadPages = allowed('digitization.upload');
  const canReview = allowed('digitization.review');
  const isAdmin = user?.role === 'Admin';

  const [scans, setScans] = useState<FileScan[]>([]);
  const approvedBuildPages = new Map<number, FileScan>();
  for (const scan of scans) {
    if (scan.status !== 'Approved') continue;
    const current = approvedBuildPages.get(scan.pageNo);
    if (!current || scan.version > current.version) approvedBuildPages.set(scan.pageNo, scan);
  }
  const buildablePageCount = approvedBuildPages.size;
  const latestPages = new Map<number, FileScan>();
  for (const scan of scans) {
    const current = latestPages.get(scan.pageNo);
    if (!current || scan.version > current.version) latestPages.set(scan.pageNo, scan);
  }
  const pendingReviewCount = [...latestPages.values()].filter(
    (scan) => scan.status === 'Pending review',
  ).length;
  const [pageSearch, setPageSearch] = useState('');
  const normalizedPageSearch = pageSearch.trim().toLowerCase();
  const visibleScans = scans
    .map((scan, index) => ({ scan, index }))
    .filter(({ scan, index }) => {
      if (!normalizedPageSearch) return true;
      const searchable = [
        String(index + 1),
        String(scan.pageNo),
        scan.filename,
        scan.status,
        scan.ocrText?.trim() ? 'text saved' : 'no text saved',
      ].join(' ').toLowerCase();
      return searchable.includes(normalizedPageSearch);
    });
  const resetEligiblePages = scans.filter((scan) => isAdmin || !isImmutableScan(scan));
  const resetApprovedKeptPages = scans.filter((scan) => !isAdmin && isImmutableScan(scan));
  const [derivatives, setDerivatives] = useState<DocumentDerivative[]>([]);
  const [documents, setDocuments] = useState<RecordFileDocument[]>([]);
  const [previews, setPreviews] = useState<Record<string, StudioPreview>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, boolean>>({});
  const previewCache = useRef<Record<string, StudioPreview>>({});
  const previewGridRef = useRef<HTMLDivElement>(null);
  const pageRailRef = useRef<HTMLElement>(null);
  const previewQueue = useRef(new Map<string, FileScan>());
  const previewInFlight = useRef(new Set<string>());
  const activePreviewLoads = useRef(0);
  const previewGeneration = useRef(0);
  const previewInvalidations = useRef<Record<string, number>>({});
  const pumpPreviewQueueRef = useRef<() => void>(() => undefined);
  const reloadSequence = useRef(0);
  const [fileNumber, setFileNumber] = useState('');
  const [error, setError] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [busy, setBusy] = useState(false);

  // Uploads run as a background queue: the grid stays interactive and pages
  // appear as they are added; the chip in the toolbar is the only progress UI.
  const [queue, setQueue] = useState<{ done: number; total: number; label: string } | null>(null);
  const queueBusy = useRef(false);

  const [reorderMode, setReorderMode] = useState(false);
  const [orderAnnouncement, setOrderAnnouncement] = useState('');
  const [orderDirty, setOrderDirty] = useState(false);
  const [orderConflict, setOrderConflict] = useState(false);
  const [orderConflictMessage, setOrderConflictMessage] = useState('');
  const scansRef = useRef<FileScan[]>([]);
  const committedOrderRef = useRef<string[] | null>(null);
  const committedOrderRevisionRef = useRef<string | null>(null);
  const workspaceFileIdRef = useRef<string | null>(null);
  const orderDirtyRef = useRef(false);
  const orderConflictRef = useRef(false);
  const orderConflictMessageRef = useRef('');
  const orderSaveInFlight = useRef(false);
  const getPreviewSignature = useCallback(
    (page: FileScan) => previewSignature(page, previewInvalidations.current[page.id] ?? 0),
    [],
  );
  const invalidatePreview = useCallback((pageId: string) => {
    previewInvalidations.current[pageId] = (previewInvalidations.current[pageId] ?? 0) + 1;
    const cached = previewCache.current[pageId];
    if (cached) URL.revokeObjectURL(cached.url);
    const nextCache = { ...previewCache.current };
    delete nextCache[pageId];
    previewCache.current = nextCache;
    setPreviews((current) => {
      const next = { ...current };
      delete next[pageId];
      return next;
    });
    setPreviewErrors((current) => {
      const next = { ...current };
      delete next[pageId];
      return next;
    });
    for (const [requestKey, queuedPage] of previewQueue.current) {
      if (queuedPage.id === pageId) {
        previewQueue.current.delete(requestKey);
        previewInFlight.current.delete(requestKey);
      }
    }
  }, []);
  const updateOrderDirty = useCallback((dirty: boolean) => {
    orderDirtyRef.current = dirty;
    setOrderDirty(dirty);
  }, []);
  const updateOrderConflict = useCallback((conflict: boolean, message = '') => {
    orderConflictRef.current = conflict;
    setOrderConflict(conflict);
    if (!conflict) {
      orderConflictMessageRef.current = '';
      setOrderConflictMessage('');
    } else if (message) {
      orderConflictMessageRef.current = message;
      setOrderConflictMessage(message);
    }
  }, []);

  useEffect(() => {
    scansRef.current = scans;
  }, [scans]);

  const loadPreview = useCallback(async (
    page: FileScan,
    signature: string,
    requestKey: string,
    generation: number,
  ) => {
    const currentPage = scansRef.current.find((row) => row.id === page.id);
    if (!currentPage || getPreviewSignature(currentPage) !== signature || !page.hasDocument) return;

    let url: string | null = null;
    try {
      let blob: Blob;
      if (page.hasProcessed) {
        try {
          blob = await service.digitization.scanBlob(page.id, 'processed');
        } catch {
          blob = await service.digitization.scanBlob(page.id, 'original');
        }
      } else {
        blob = await service.digitization.scanBlob(page.id, 'original');
      }

      if (blob.type === 'application/pdf' || page.filename.toLowerCase().endsWith('.pdf')) {
        try {
          const [firstPage] = await extractPdfPagesToImages(
            blob,
            page.filename,
            page.pageIndex ?? 1,
          );
          if (firstPage) blob = firstPage;
        } catch {
          // Keep the stored PDF as a fallback for the lightbox viewer.
        }
      }

      url = URL.createObjectURL(blob);
      const latestPage = scansRef.current.find((row) => row.id === page.id);
      if (
        generation !== previewGeneration.current ||
        !latestPage ||
        getPreviewSignature(latestPage) !== signature
      ) {
        URL.revokeObjectURL(url);
        url = null;
        return;
      }

      const entry: StudioPreview = { signature, url };
      const previous = previewCache.current[page.id];
      if (previous && previous.url !== url) URL.revokeObjectURL(previous.url);
      const nextCache = { ...previewCache.current };
      delete nextCache[page.id];
      nextCache[page.id] = entry;
      const oldestIds = Object.keys(nextCache).slice(
        0,
        Math.max(0, Object.keys(nextCache).length - MAX_CACHED_PREVIEWS),
      );
      for (const oldestId of oldestIds) {
        const oldest = nextCache[oldestId];
        if (oldest) URL.revokeObjectURL(oldest.url);
        delete nextCache[oldestId];
      }
      previewCache.current = nextCache;
      setPreviews(nextCache);
      setPreviewErrors((current) => {
        if (!current[page.id]) return current;
        const next = { ...current };
        delete next[page.id];
        return next;
      });
    } catch {
      const latestPage = scansRef.current.find((row) => row.id === page.id);
      if (
        generation === previewGeneration.current &&
        latestPage &&
        getPreviewSignature(latestPage) === signature
      )
        setPreviewErrors((current) => ({ ...current, [page.id]: true }));
    } finally {
      previewInFlight.current.delete(requestKey);
      activePreviewLoads.current = Math.max(0, activePreviewLoads.current - 1);
      pumpPreviewQueueRef.current();
    }
  }, [getPreviewSignature]);

  const pumpPreviewQueue = useCallback(() => {
    while (activePreviewLoads.current < MAX_PREVIEW_LOADS && previewQueue.current.size > 0) {
      const [requestKey, page] = previewQueue.current.entries().next().value as [string, FileScan];
      previewQueue.current.delete(requestKey);
      const signature = getPreviewSignature(page);
      const latestPage = scansRef.current.find((row) => row.id === page.id);
      if (!latestPage || getPreviewSignature(latestPage) !== signature || !page.hasDocument) {
        previewInFlight.current.delete(requestKey);
        continue;
      }
      activePreviewLoads.current += 1;
      void loadPreview(page, signature, requestKey, previewGeneration.current);
    }
  }, [getPreviewSignature, loadPreview]);

  useEffect(() => {
    pumpPreviewQueueRef.current = pumpPreviewQueue;
  }, [pumpPreviewQueue]);

  const requestPreview = useCallback((page: FileScan) => {
    if (!page.hasDocument) return;
    const signature = getPreviewSignature(page);
    const cached = previewCache.current[page.id];
    if (cached?.signature === signature) {
      const nextCache = { ...previewCache.current };
      delete nextCache[page.id];
      nextCache[page.id] = cached;
      previewCache.current = nextCache;
      return;
    }
    const requestKey = `${page.id}:${signature}`;
    if (previewInFlight.current.has(requestKey) || previewQueue.current.has(requestKey)) return;
    previewInFlight.current.add(requestKey);
    previewQueue.current.set(requestKey, page);
    pumpPreviewQueue();
  }, [getPreviewSignature, pumpPreviewQueue]);

  const retryPreview = useCallback((page: FileScan) => {
    const cached = previewCache.current[page.id];
    if (cached) URL.revokeObjectURL(cached.url);
    const nextCache = { ...previewCache.current };
    delete nextCache[page.id];
    previewCache.current = nextCache;
    setPreviews((current) => {
      const next = { ...current };
      delete next[page.id];
      return next;
    });
    setPreviewErrors((current) => {
      const next = { ...current };
      delete next[page.id];
      return next;
    });
    requestPreview(page);
  }, [requestPreview]);

  // The full-screen preview a card click opens.
  const lightboxId = params.get('page');
  const setLightboxId = useCallback(
    (id: string | null) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (id) next.set('page', id);
          else next.delete('page');
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  const [showOcr, setShowOcr] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrJobId, setOcrJobId] = useState<string | null>(null);
  const [ocrJobScanId, setOcrJobScanId] = useState<string | null>(null);
  const [ocrNotice, setOcrNotice] = useState<{
    scanId: string;
    label: string;
    active?: boolean;
    error?: boolean;
    done?: number;
    total?: number | null;
    detail?: string;
  } | null>(null);
  const [compareUrl, setCompareUrl] = useState<string | null>(null);
  const [compareScanId, setCompareScanId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<FileScan | null>(null);
  const [confirmUnpack, setConfirmUnpack] = useState<UnifiedDocumentVersion | null>(null);
  const [unpackMode, setUnpackMode] = useState<'append' | 'replace'>('append');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [resetSnapshot, setResetSnapshot] = useState<StudioResetSnapshot | null>(null);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [resetNeedsRefresh, setResetNeedsRefresh] = useState(false);
  const [rejectingPdf, setRejectingPdf] = useState<DocumentDerivative | null>(null);
  const [buildingPdf, setBuildingPdf] = useState(false);
  const [buildOperationId, setBuildOperationId] = useState<string | null>(null);
  const [buildSubmittedPayload, setBuildSubmittedPayload] = useState<{
    fileName: string;
    remarks: string;
  } | null>(null);
  const buildOperationStorageKey =
    fileId && user
      ? `recordroom:studio:pdf-build:${user.id}:${fileId}`
      : null;

  const [draft, setDraft] = useState<StudioDraftState | null>(() =>
    fileId ? getStudioDraft(fileId) : null,
  );

  const dragId = useRef<string | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const promptedSource = useRef<string | null>(null);

  const reload = useCallback(
    async (discardOrderDraft = false) => {
      if (!fileId || orderSaveInFlight.current) return false;
      const sequence = ++reloadSequence.current;
      let file: RecordFile | null;
      let pages: FileScan[];
      let pdfs: DocumentDerivative[];
      let docs: RecordFileDocument[];
      try {
        [file, pages, pdfs, docs] = await Promise.all([
          service.files.get(fileId),
          service.digitization.list(fileId),
          service.digitization.listPdfs(fileId),
          service.files.listDocuments(fileId),
        ]);
      } catch (cause) {
        if (sequence === reloadSequence.current) {
          setRefreshError(
            cause instanceof Error ? cause.message : 'The workspace could not be refreshed.',
          );
        }
        return false;
      }
      if (sequence !== reloadSequence.current) {
        return false;
      }
      setFileNumber(file?.fileNumber ?? fileId);
      const sameWorkspace = workspaceFileIdRef.current === fileId;
      const serverOrderRevision = pages[0]?.orderRevision ?? null;
      const previousOrderRevision = committedOrderRevisionRef.current;
      const previousServerIds = committedOrderRef.current;
      const serverIds = pages.map((page) => page.id);
      const membershipChanged =
        sameWorkspace &&
        previousServerIds !== null &&
        (previousServerIds.length !== serverIds.length ||
          previousServerIds.some((id) => !serverIds.includes(id)));
      const serverOrderChanged =
        sameWorkspace &&
        previousServerIds !== null &&
        !membershipChanged &&
        previousServerIds.some((id, index) => serverIds[index] !== id);
      const orderRevisionChanged =
        sameWorkspace &&
        previousOrderRevision !== null &&
        serverOrderRevision !== previousOrderRevision;
      const compositionChanged =
        sameWorkspace &&
        !discardOrderDraft &&
        orderDirtyRef.current &&
        orderRevisionChanged;
      const reconciled = reconcileStudioPages(
        pages,
        sameWorkspace && !discardOrderDraft ? committedOrderRef.current : null,
        sameWorkspace && !discardOrderDraft ? scansRef.current : [],
        sameWorkspace && !discardOrderDraft && orderDirtyRef.current,
        sameWorkspace && !discardOrderDraft && (orderConflictRef.current || compositionChanged),
      );
      workspaceFileIdRef.current = fileId;
      committedOrderRef.current = serverIds;
      committedOrderRevisionRef.current = serverOrderRevision;
      scansRef.current = reconciled.pages;
      setScans(reconciled.pages);
      setDerivatives(pdfs);
      setDocuments(docs);
      setRefreshError('');
      setResetNeedsRefresh(false);
      if (!sameWorkspace || discardOrderDraft) updateOrderDirty(false);
      const changedDetails: string[] = [];
      if (orderRevisionChanged)
        changedDetails.push(
          `Page order or membership revision changed (${previousOrderRevision} → ${serverOrderRevision ?? 'unavailable'}).`,
        );
      if (membershipChanged) {
        const oldIds = new Set(previousServerIds ?? []);
        const newIds = new Set(serverIds);
        const added = serverIds.filter((id) => !oldIds.has(id));
        const removed = (previousServerIds ?? []).filter((id) => !newIds.has(id));
        changedDetails.push(
          `Page membership changed: ${added.length} added${added.length ? ` (${added.join(', ')})` : ''}, ${removed.length} removed${removed.length ? ` (${removed.join(', ')})` : ''}.`,
        );
      } else if (serverOrderChanged) {
        changedDetails.push('The server page order changed.');
      }
      if (reconciled.conflict) {
        const message = changedDetails.length
          ? `${changedDetails.join(' ')} Your local order is preserved; reload the server order before saving.`
          : orderConflictMessageRef.current ||
            'The workspace changed while your local order was pending. Reload the server order before saving.';
        updateOrderConflict(true, message);
      } else updateOrderConflict(false);

      const nextCache: Record<string, StudioPreview> = {};
      for (const page of reconciled.pages) {
        const cached = previewCache.current[page.id];
        if (page.hasDocument && cached?.signature === getPreviewSignature(page))
          nextCache[page.id] = cached;
      }
      const retainedUrls = new Set(Object.values(nextCache).map((entry) => entry.url));
      Object.values(previewCache.current).forEach((entry) => {
        if (!retainedUrls.has(entry.url)) URL.revokeObjectURL(entry.url);
      });
      previewCache.current = nextCache;
      setPreviews(nextCache);
      for (const [requestKey, queuedPage] of previewQueue.current) {
        const currentPage = reconciled.pages.find((page) => page.id === queuedPage.id);
        if (!currentPage || getPreviewSignature(currentPage) !== getPreviewSignature(queuedPage)) {
          previewQueue.current.delete(requestKey);
          previewInFlight.current.delete(requestKey);
        }
      }
      setPreviewErrors({});
      return true;
    },
    [fileId, getPreviewSignature, updateOrderConflict, updateOrderDirty],
  );

  useEffect(
    () => () => {
      reloadSequence.current += 1;
      previewGeneration.current += 1;
      previewQueue.current.clear();
      Object.values(previewCache.current).forEach((entry) => URL.revokeObjectURL(entry.url));
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0);
    return () => window.clearTimeout(timer);
  }, [reload]);

  // Only rasterize cards that are visible or near the current grid viewport.
  // The request queue caps downloads and PDF raster work at four concurrent
  // pages, so large workspaces do not issue hundreds of requests at once.
  useEffect(() => {
    const root = previewGridRef.current;
    if (!root) return;
    const cards = root.querySelectorAll<HTMLElement>('[data-studio-page-id]');
    if (typeof IntersectionObserver === 'undefined') {
      cards.forEach((card, index) => {
        if (index < 8) {
          const page = scansRef.current.find((scan) => scan.id === card.dataset.studioPageId);
          if (page) requestPreview(page);
        }
      });
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset.studioPageId;
          const page = scansRef.current.find((scan) => scan.id === id);
          if (page) requestPreview(page);
        }
      },
      { root, rootMargin: '360px 0px', threshold: 0 },
    );
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [scans, requestPreview]);

  // While the API's background OCR pass is running on any page, refresh the
  // grid so the status dots flip to their final colour on their own.
  const hasProcessing =
    scans.some((scan) => scan.status === 'Processing') ||
    documents.some((document) => document.studioImportPending);
  useEffect(() => {
    void realtime.join(['digitization']);
    return realtime.subscribe((notification) => {
      if (notification.action === 'document.ocr.processed') void reload();
    });
  }, [reload]);
  useEffect(() => {
    if (!hasProcessing) return;
    const timer = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(timer);
  }, [hasProcessing, reload]);

  // Revoke the compare blob when its page changes or the lightbox closes.
  useEffect(() => {
    if (compareUrl && (!lightboxId || lightboxId !== compareScanId)) {
      URL.revokeObjectURL(compareUrl);
      queueMicrotask(() => {
        setCompareUrl(null);
        setCompareScanId(null);
      });
    }
  }, [compareUrl, compareScanId, lightboxId]);

  const baseSource =
    draft?.sourceFilename ||
    documents[0]?.filename ||
    derivatives[0]?.filename ||
    `${fileNumber || fileId}.pdf`;
  const defaultBuildName =
    draft?.draftFilename || computeNextVersionName(baseSource, derivatives, documents);

  const touchDraft = (pageCount: number) => {
    if (!fileId) return;
    const updated: StudioDraftState = {
      sourceVersionId: draft?.sourceVersionId,
      sourceFilename: baseSource,
      draftFilename:
        draft?.draftFilename || computeNextVersionName(baseSource, derivatives, documents),
      pageCount,
      updatedAt: new Date().toISOString(),
    };
    setDraft(updated);
    setStudioDraft(fileId, updated);
  };

  const unifiedVersions = useMemo<UnifiedDocumentVersion[]>(
    () =>
      [
        ...documents.map((doc): UnifiedDocumentVersion => ({
          id: doc.id,
          source: 'document',
          filename: doc.filename,
          versionLabel: `v${doc.version}`,
          updatedAt: doc.uploadedAt,
          pageCount: doc.pageCount,
          sizeBytes: doc.sizeBytes,
          status: 'Approved',
          rawDoc: doc,
        })),
        ...derivatives.map((deriv): UnifiedDocumentVersion => ({
          id: deriv.id,
          source: 'derivative',
          filename: deriv.filename,
          versionLabel: `Build #${deriv.id.replace(/\D/g, '') || deriv.id}`,
          updatedAt: deriv.createdAt,
          pageCount: deriv.pageCount,
          sizeBytes: deriv.sizeBytes,
          status: deriv.status,
          reviewNote: deriv.reviewNote,
          reviewedBy: deriv.reviewedBy,
          rawDeriv: deriv,
        })),
      ].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [documents, derivatives],
  );

  const requestedSource = params.get('source');
  const requestedVersion = unifiedVersions.find(
    (version) => documentVersionKey(version) === requestedSource,
  );
  const canReplaceWorkspace = isAdmin || !scans.some(isImmutableScan);
  useEffect(() => {
    if (!canUploadPages || !requestedSource || !requestedVersion) return;
    if (promptedSource.current === requestedSource) {
      if (!canReplaceWorkspace) setUnpackMode('append');
      return;
    }
    const timer = window.setTimeout(() => {
      if (promptedSource.current !== requestedSource) {
        promptedSource.current = requestedSource;
        setUnpackMode(canReview && canReplaceWorkspace ? 'replace' : 'append');
        setConfirmUnpack(requestedVersion);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canReplaceWorkspace, canReview, canUploadPages, requestedSource, requestedVersion]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The operation failed.');
    }
    setBusy(false);
  };

  /**
   * Upload images as individual scans and PDFs as stored versions. The backend
   * processes PDF pages and OCR after the upload returns.
   */
  const addPages = async (files: File[]) => {
    if (files.length === 0 || !fileId || queueBusy.current) return;
    queueBusy.current = true;
    setQueue({ done: 0, total: files.length, label: files[0]?.name ?? '' });
    try {
      let pageNo = scans.reduce((max, row) => Math.max(max, row.pageNo), 0);
      const failures: string[] = [];
      let added = 0;
      let queuedPdfs = 0;

      for (const [index, upload] of files.entries()) {
        setQueue({ done: index, total: files.length, label: upload.name });
        const isPdf =
          upload.type === 'application/pdf' || upload.name.toLowerCase().endsWith('.pdf');
        if (isPdf) {
          const result = await service.files.uploadDocument(fileId, upload, true);
          if (result.ok) queuedPdfs += 1;
          else failures.push(`${upload.name}: ${result.error}`);
        } else {
          pageNo += 1;
          const meta = await service.digitization.add(fileId, {
            pageNo,
            filename: upload.name,
            documentSize: '',
            note: 'Uploaded in the scan studio.',
          });
          if (!meta.ok) {
            failures.push(`${upload.name}: ${meta.error}`);
            continue;
          }
          const withDoc = await service.digitization.addDocument(
            meta.value.id,
            upload,
            crypto.randomUUID(),
          );
          if (withDoc.ok) added += 1;
          else failures.push(`${upload.name}: ${withDoc.error}`);
        }

        // Progressive refresh: every second file the grid picks up what has
        // landed so far; a final reload runs after the loop.
        if (index % 2 === 1) await reload();
      }

      await reload();
      if (failures.length > 0) setError(failures.slice(0, 4).join(' · '));
      if (queuedPdfs > 0) {
        success(`${queuedPdfs} PDF(s) uploaded. Studio pages and OCR are processing.`);
      }
      if (added > 0) {
        touchDraft(scans.length + added);
        success(`${added} page(s) added — text extraction and OCR finish in the background.`);
      }
    } finally {
      queueBusy.current = false;
      setQueue(null);
      if (uploadRef.current) uploadRef.current.value = '';
    }
  };

  const onUploadChange = (event: ChangeEvent<HTMLInputElement>) => {
    void addPages(Array.from(event.target.files ?? []));
  };

  /** Loads an existing PDF version into the studio grid by extracting its pages. */
  const requestVersionImport = (version: UnifiedDocumentVersion, mode: 'append' | 'replace') => {
    if (mode === 'replace' && !canReplaceWorkspace) {
      danger('Approved and active scan pages are immutable. An Admin must replace them.');
      return;
    }
    setUnpackMode(mode);
    setConfirmUnpack(version);
  };

  const unpackVersionIntoStudio = async (
    version: UnifiedDocumentVersion,
    mode: 'append' | 'replace',
  ) => {
    if (!fileId) return;
    if (mode === 'replace' && !canReplaceWorkspace) {
      danger('Approved and active scan pages are immutable. An Admin must replace them.');
      return;
    }
    setConfirmUnpack(null);

    if (draft?.sourceVersionId === documentVersionKey(version) && scans.length > 0) {
      success(`Pages from ${version.filename} are already open in the studio grid.`);
      return;
    }

    setBusy(true);
    setError('');
    const stagedIds: string[] = [];
    let replacementStarted = false;
    let replacementCompleted = false;
    try {
      const blob =
        version.source === 'document'
          ? await service.files.documentBlob(fileId, version.id)
          : await service.digitization.pdfBlob(version.id);

      const extracted = await extractPdfPagesToImages(blob, version.filename);
      if (extracted.length === 0) throw new Error('This document has no pages to import.');

      // Stage every imported page first. Existing pages stay intact until the
      // complete source has been validated and attached successfully.
      const firstPageNo =
        mode === 'append' ? scans.reduce((max, row) => Math.max(max, row.pageNo), 0) + 1 : 1;
      for (const [index, pageFile] of extracted.entries()) {
        const meta = await service.digitization.add(fileId, {
          pageNo: firstPageNo + index,
          filename: pageFile.name,
          documentSize: 'A4',
          note: `Imported from ${version.filename}`,
        });
        if (!meta.ok) throw new Error(`Page ${index + 1}: ${meta.error}`);
        stagedIds.push(meta.value.id);
        const attached = await service.digitization.addDocument(
          meta.value.id,
          pageFile,
          crypto.randomUUID(),
        );
        if (!attached.ok) throw new Error(`Page ${index + 1}: ${attached.error}`);
      }

      if (mode === 'replace') {
        replacementStarted = true;
        const replaced = await service.digitization.replaceWorkspace(
          fileId,
          scans.map((scan) => scan.id),
          stagedIds,
          scans[0]?.workspaceRevision ?? '',
        );
        if (!replaced.ok)
          throw new Error(replaced.error ?? 'The workspace replacement could not be confirmed.');
        scansRef.current = replaced.value;
        setScans(replaced.value);
        committedOrderRef.current = replaced.value.map((scan) => scan.id);
        updateOrderDirty(false);
        updateOrderConflict(false);
      }
      replacementCompleted = true;

      const nextName = computeNextVersionName(version.filename, derivatives, documents);
      const newDraft: StudioDraftState = {
        sourceVersionId: documentVersionKey(version),
        sourceFilename: version.filename,
        draftFilename: nextName,
        pageCount: mode === 'append' ? scans.length + extracted.length : extracted.length,
        updatedAt: new Date().toISOString(),
      };
      setDraft(newDraft);
      setStudioDraft(fileId, newDraft);
      success(
        mode === 'append'
          ? `Appended ${extracted.length} page(s) from ${version.filename} to the workspace.`
          : `Loaded ${extracted.length} page(s) from ${version.filename} into the workspace.`,
      );
      await reload();
    } catch (e) {
      const reason =
        e instanceof Error ? e.message : 'Could not unpack pages from the selected document.';
      const cleanupFailures: string[] = [];
      if (!replacementStarted && !replacementCompleted) {
        for (const id of stagedIds) {
          try {
            const removed = await service.digitization.remove(id);
            if (!removed.ok) cleanupFailures.push(id);
          } catch {
            cleanupFailures.push(id);
          }
        }
      }
      const replacementIssue =
        replacementCompleted && mode === 'replace'
          ? 'Pages were imported and the workspace was replaced, but Studio could not refresh its list. Reload the page. '
          : replacementCompleted
            ? 'Pages were appended, but Studio could not refresh its list. Reload the page. '
            : replacementStarted && mode === 'replace'
              ? 'The replacement could not be confirmed. Refresh Studio to check which pages are present before retrying. '
              : '';
      const cleanupIssue =
        cleanupFailures.length > 0
          ? ` Cleanup could not remove ${cleanupFailures.length} staged page(s); inspect the workspace before building.`
          : stagedIds.length > 0 && !replacementStarted
            ? ' The existing workspace was left intact.'
            : '';
      setError(`${replacementIssue}${reason}.${cleanupIssue}`);
      try {
        await reload();
      } catch {
        setError((current) => `${current} Workspace list refresh also failed; reload the page.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const executeBuildPdf = async (name: string, remarks: string, operationId: string) => {
    if (!fileId) return;
    const submittedPayload = { fileName: name.trim(), remarks: remarks.trim() };
    setBuildSubmittedPayload(submittedPayload);
    saveStoredBuildOperation(buildOperationStorageKey, { operationId, ...submittedPayload });
    setBusy(true);
    setError('');
    try {
      const result = await service.digitization.buildPdf(
        fileId,
        name.trim(),
        remarks.trim(),
        operationId,
      );
      if (result.ok) {
        setBuildingPdf(false);
        setBuildOperationId(null);
        setBuildSubmittedPayload(null);
        clearStoredBuildOperation(buildOperationStorageKey);
        setStudioDraft(fileId, null);
        setDraft(null);
        updateOrderDirty(false);
        updateOrderConflict(false);
        success(`${result.value.filename} built (${result.value.status.toLowerCase()}).`);
        try {
          await reload();
        } catch {
          setError('The PDF was built, but Studio could not refresh. Reload the page to see it.');
        }
      } else {
        setError(result.error ?? 'The PDF could not be built.');
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `The build response could not be confirmed: ${cause.message}. Retry this same request to safely recover the result.`
          : 'The build response could not be confirmed. Retry this same request to safely recover the result.',
      );
    } finally {
      setBusy(false);
    }
  };

  const reviewPdf = async (
    item: DocumentDerivative,
    decision: 'Approved' | 'Rejected',
    note = '',
  ) => {
    await run(async () => {
      const result = await service.digitization.reviewPdf(
        item.id,
        decision,
        note,
        fileId,
        item.status,
      );
      if (result.ok) {
        success(`${item.filename} ${decision.toLowerCase()}.`);
        await reload();
      } else setError(result.error ?? 'The review could not be saved.');
    });
  };

  // ---------------------------------------------------------------- lightbox
  const lightboxIndex = lightboxId ? scans.findIndex((scan) => scan.id === lightboxId) : -1;
  const lightboxScan = lightboxIndex >= 0 ? scans[lightboxIndex] : null;
  const lightboxScanImmutable = isImmutableScan(lightboxScan);
  const lightboxPreview = lightboxScan ? previews[lightboxScan.id] : undefined;
  const lightboxPreviewUrl =
    lightboxScan && lightboxPreview?.signature === getPreviewSignature(lightboxScan)
      ? lightboxPreview.url
      : null;
  useEffect(() => {
    if (lightboxScan) requestPreview(lightboxScan);
  }, [lightboxScan?.id, lightboxScan ? getPreviewSignature(lightboxScan) : '', getPreviewSignature, requestPreview]);

  useEffect(() => {
    pageRailRef.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [lightboxScan?.id]);

  useEffect(() => {
    let cancelled = false;
    if (!lightboxScan) return () => { cancelled = true; };
    void service.digitization.latestOcrJob(lightboxScan.id).then((job) => {
      if (cancelled) return;
      if (!job) {
        setOcrJobId(null);
        setOcrJobScanId(null);
        setOcrBusy(false);
        setOcrNotice(null);
        return;
      }
      if (job.status === 'Queued' || job.status === 'Running') {
        setOcrJobId(job.id);
        setOcrJobScanId(lightboxScan.id);
        setOcrBusy(true);
        setOcrNotice({ scanId: lightboxScan.id, ...describeScanOcrJob(job) });
      } else {
        setOcrJobId(null);
        setOcrJobScanId(null);
        setOcrBusy(false);
        setOcrNotice({ scanId: lightboxScan.id, ...describeScanOcrJob(job) });
      }
    }).catch(() => {
      if (!cancelled) setOcrNotice({ scanId: lightboxScan.id, label: 'OCR job status is unavailable.', error: true });
    });
    return () => { cancelled = true; };
  }, [lightboxScan?.id]);

  useEffect(() => {
    if (!ocrJobId || !lightboxScan || ocrJobScanId !== lightboxScan.id) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const job = await service.digitization.ocrJob(lightboxScan.id, ocrJobId);
        if (cancelled || !job) return;
        if (job.status === 'Queued' || job.status === 'Running') {
          setOcrNotice({ scanId: lightboxScan.id, ...describeScanOcrJob(job) });
          return;
        }
        setOcrNotice({ scanId: lightboxScan.id, ...describeScanOcrJob(job) });
        setOcrBusy(false);
        setOcrJobId(null);
        setOcrJobScanId(null);
        if (job.status === 'Completed') await reload();
      } catch {
        if (!cancelled) setOcrNotice({ scanId: lightboxScan.id, label: 'OCR status could not be refreshed.', error: true });
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [ocrJobId, ocrJobScanId, lightboxScan?.id, reload]);
  const openLightbox = (scan: FileScan) => {
    if (reorderMode) return;
    setLightboxId(scan.id);
    setShowOcr(false);
  };
  const stepLightbox = useCallback(
    (delta: number) => {
      const next = scans[lightboxIndex + delta];
      if (next) setLightboxId(next.id);
    },
    [lightboxIndex, scans, setLightboxId],
  );

  const patch = (scanId: string, updater: (page: FileScan) => FileScan) => {
    const next = scansRef.current.map((row) => (row.id === scanId ? updater(row) : row));
    scansRef.current = next;
    setScans(next);
  };

  usePageKeys(stepLightbox, lightboxScan !== null && scans.length > 1);

  useEffect(() => {
    if (!lightboxScan) return;
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !isTyping(event.target) &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        setLightboxId(null);
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [lightboxScan, setLightboxId]);

  const lightboxRotate = async (degrees: 90 | 270) => {
    if (!lightboxScan || isImmutableScan(lightboxScan)) return;
    const result = await service.digitization.rotate(
      lightboxScan.id,
      degrees,
      lightboxScan.sourceRevision ?? '',
    );
    if (result.ok) {
      invalidatePreview(lightboxScan.id);
      patch(lightboxScan.id, () => result.value);
      await reload();
    } else danger(result.error ?? 'Rotation failed.');
  };

  const lightboxEnhance = async (operation: string) => {
    if (!lightboxScan || isImmutableScan(lightboxScan)) return;
    const result = await service.digitization.enhance(
      lightboxScan.id,
      operation,
      lightboxScan.sourceRevision ?? '',
    );
    if (result.ok) {
      invalidatePreview(lightboxScan.id);
      patch(lightboxScan.id, () => result.value);
      await reload();
    } else danger(result.error ?? 'Enhancement failed.');
  };

  const lightboxOcr = async () => {
    if (!lightboxScan || isImmutableScan(lightboxScan) || ocrBusy) return;
    const scanId = lightboxScan.id;
    setOcrBusy(true);
    showOcrInspector();
    const sourceVariant = lightboxScan.hasProcessed ? 'processed' : 'original';
    setOcrNotice({ scanId, label: `Queueing OCR for the ${sourceVariant} scan…`, active: true });
    try {
      const result = await service.digitization.queueOcrJob(
        scanId,
        lightboxScan.sourceRevision ?? '',
        sourceVariant,
      );
      if (result.ok) {
        setOcrJobId(result.value.id);
        setOcrJobScanId(scanId);
        setOcrNotice({
          scanId,
          label: `OCR ${result.value.stage.toLowerCase()}…`,
          active: true,
          done: result.value.pagesCompleted,
          total: result.value.totalPages,
        });
      } else {
        setOcrBusy(false);
        setOcrNotice({ scanId, label: result.error, error: true });
      }
    } catch {
      setOcrBusy(false);
      setOcrNotice({ scanId, label: 'Could not run OCR. You can retry.', error: true });
    }
  };

  const closeComparison = () => {
    if (compareUrl) URL.revokeObjectURL(compareUrl);
    setCompareUrl(null);
    setCompareScanId(null);
  };

  const showOcrInspector = () => {
    closeComparison();
    setShowOcr(true);
  };

  const lightboxCompare = async () => {
    if (!lightboxScan) return;
    if (compareUrl && compareScanId === lightboxScan.id) {
      closeComparison();
      return;
    }
    try {
      const blob = await service.digitization.scanBlob(lightboxScan.id, 'original');
      setShowOcr(false);
      setCompareUrl(URL.createObjectURL(blob));
      setCompareScanId(lightboxScan.id);
    } catch {
      danger('The original scan could not be loaded.');
    }
  };

  const lightboxDuplicate = async () => {
    if (!lightboxScan || isImmutableScan(lightboxScan)) return;
    const result = await service.digitization.duplicate(lightboxScan.id);
    if (result.ok) {
      success('Page duplicated.');
      await reload();
    } else danger(result.error ?? 'Duplicate failed.');
  };

  const lightboxRevert = async () => {
    if (!lightboxScan || isImmutableScan(lightboxScan)) return;
    const result = await service.digitization.revert(
      lightboxScan.id,
      lightboxScan.sourceRevision ?? '',
    );
    if (result.ok) {
      invalidatePreview(lightboxScan.id);
      patch(lightboxScan.id, () => result.value);
      await reload();
    } else danger(result.error ?? 'Revert failed.');
  };

  const deletePage = async () => {
    if (!deleteTarget) return;
    const currentTarget = scans.find((scan) => scan.id === deleteTarget.id) ?? deleteTarget;
    if (isImmutableScan(currentTarget)) {
      setDeleteTarget(null);
      danger('Approved and active scan pages are immutable. An Admin must replace them.');
      return;
    }
    const result = await service.digitization.remove(currentTarget.id);
    setDeleteTarget(null);
    if (result.ok) {
      if (lightboxId === deleteTarget.id) setLightboxId(null);
      success('Page removed from the workspace.');
      await reload();
    } else danger(result.error ?? 'Delete failed.');
  };

  const openDiscardDraft = () => {
    if (!fileId || !canReview || busy || resetNeedsRefresh) return;
    if (resetEligiblePages.length === 0 && scans.length > 0) {
      setResetNotice(
        'Only approved or active pages remain. They are protected from this account; an Admin must replace or remove them.',
      );
      return;
    }
    setResetSnapshot({
      workspaceRevision: scans[0]?.workspaceRevision ?? null,
      isAdmin,
      pageIds: scans.map((scan) => scan.id),
      eligibleIds: resetEligiblePages.map((scan) => scan.id),
      approvedKeptLabels: resetApprovedKeptPages.map(
        (scan) => `page ${scan.pageNo} v${scan.version}`,
      ),
    });
    setResetNotice(null);
    setConfirmDiscard(true);
  };

  const applyResetPageSnapshot = (pages: FileScan[]) => {
    const sameWorkspace = workspaceFileIdRef.current === fileId;
    const serverOrderRevision = pages[0]?.orderRevision ?? null;
    const compositionChanged =
      sameWorkspace &&
      orderDirtyRef.current &&
      committedOrderRevisionRef.current !== null &&
      serverOrderRevision !== committedOrderRevisionRef.current;
    const reconciled = reconcileStudioPages(
      pages,
      sameWorkspace ? committedOrderRef.current : null,
      sameWorkspace ? scansRef.current : [],
      sameWorkspace && orderDirtyRef.current,
      sameWorkspace && (orderConflictRef.current || compositionChanged),
    );
    workspaceFileIdRef.current = fileId ?? null;
    committedOrderRef.current = pages.map((page) => page.id);
    committedOrderRevisionRef.current = serverOrderRevision;
    scansRef.current = reconciled.pages;
    setScans(reconciled.pages);
    updateOrderConflict(reconciled.conflict);
    setResetNeedsRefresh(false);
  };

  const clearResetDraft = (targetFileId: string) => {
    setStudioDraft(targetFileId, null);
    setDraft(null);
    updateOrderDirty(false);
    updateOrderConflict(false);
    setResetNotice(null);
  };

  const pageLabels = (pages: FileScan[]) =>
    pages.map((page) => `page ${page.pageNo} v${page.version}`).join(', ');

  const discardDraft = async () => {
    const snapshot = resetSnapshot;
    setConfirmDiscard(false);
    if (!fileId || !snapshot || !canReview || resetNeedsRefresh || busy) return;
    setBusy(true);
    setResetNotice(null);
    try {
      if (snapshot.eligibleIds.length === 0 && scans.length === 0) {
        clearResetDraft(fileId);
        success(
          'Studio workspace is already empty. Stored document attachments and built PDFs were left unchanged.',
        );
        return;
      }
      if (snapshot.workspaceRevision === null) {
        setResetNotice('The current workspace revision is unavailable. Refresh before resetting.');
        setResetNeedsRefresh(true);
        return;
      }
      const resetResult = await service.digitization.resetWorkspace(
        fileId,
        snapshot.eligibleIds,
        snapshot.workspaceRevision,
      );
      if (resetResult.ok) {
        const remaining = resetResult.value;
        applyResetPageSnapshot(remaining);
        const eligibleRemain = remaining.some((page) => snapshot.eligibleIds.includes(page.id));
        if (!eligibleRemain) {
          clearResetDraft(fileId);
          const keptApproved = remaining.filter(
            (page) => !snapshot.isAdmin && page.status === 'Approved',
          );
          const newPages = remaining.filter((page) => !snapshot.pageIds.includes(page.id));
          const addedPagesNote = newPages.length
            ? ` ${newPages.length} page(s) were added during reset and remain in the workspace.`
            : '';
          success(
            `${keptApproved.length > 0 ? `Studio workspace reset. ${keptApproved.length} approved page(s) were kept.` : 'Studio workspace reset.'}${addedPagesNote} Stored document attachments and built PDFs were left unchanged.`,
          );
        } else {
          setResetNotice(
            'The reset response still contains eligible pages. Draft information is preserved; refresh and review the workspace.',
          );
          danger('The workspace reset could not be confirmed. Review the remaining pages before retrying.');
        }
        await reload();
        return;
      }

      const conflictIds = resetResult.conflict?.currentScanIds;
      const conflictText = conflictIds ? ` Current membership contains ${conflictIds.length} page(s).` : '';
      let latestPages: FileScan[];
      try {
        latestPages = await service.digitization.list(fileId);
      } catch (cause) {
        setResetNeedsRefresh(true);
        const reason = cause instanceof Error ? ` ${cause.message}` : '';
        const message = resetResult.conflict
          ? `The workspace changed before reset; no pages were removed. Current membership is available after refresh.${conflictText}${reason}`
          : `Reset outcome is unknown. Draft information is preserved; refresh the workspace before retrying.${reason}`;
        setResetNotice(message);
        danger(message);
        const refreshed = await reload();
        if (refreshed)
          setResetNotice('Workspace refreshed. Review the remaining pages before retrying reset.');
        return;
      }
      applyResetPageSnapshot(latestPages);
      await reload();
      const message = resetResult.conflict
        ? `The Studio workspace changed before reset. No pages were removed; review the current membership (${pageLabels(latestPages) || 'no pages'}), then confirm reset again.`
        : `Workspace reset could not be confirmed (${resetResult.error}). Draft information is preserved; review the remaining pages before retrying.`;
      setResetNotice(message);
      danger(message);
    } finally {
      setResetSnapshot(null);
      setBusy(false);
    }
  };

  // ----------------------------------------------------------------- reorder
  const move = (from: string, to: string) => {
    if (orderSaveInFlight.current) return;
    const next = [...scansRef.current];
    const fromIndex = next.findIndex((row) => row.id === from);
    const toIndex = next.findIndex((row) => row.id === to);
    if (fromIndex < 0 || toIndex < 0) return;
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    scansRef.current = next;
    setScans(next);
    setOrderAnnouncement(`Moved page ${moved.pageNo} to position ${toIndex + 1} of ${next.length}.`);
    updateOrderDirty(true);
  };

  const saveOrder = () =>
    run(async () => {
      if (!fileId || orderConflictRef.current || orderSaveInFlight.current) return;
      orderSaveInFlight.current = true;
      reloadSequence.current += 1;
      try {
        const result = await service.digitization.reorder(
          fileId,
          scans.map((row) => row.id),
          scans[0]?.orderRevision ?? '',
        );
        if (result.ok) {
          scansRef.current = result.value;
          setScans(result.value);
          committedOrderRef.current = result.value.map((scan) => scan.id);
          committedOrderRevisionRef.current = result.value[0]?.orderRevision ?? null;
          updateOrderDirty(false);
          updateOrderConflict(false);
          touchDraft(result.value.length);
          success('Page order saved.');
        } else setError(result.error ?? 'The order could not be saved.');
      } finally {
        orderSaveInFlight.current = false;
        await reload();
      }
    });

  const reloadServerOrder = () => {
    void reload(true).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'The server order could not be reloaded.');
    });
  };

  const latestProcessingCount = [...latestPages.values()].filter(
    (scan) => scan.status === 'Processing',
  ).length;
  const latestOcrTextCount = [...latestPages.values()].filter(
    (scan) => scan.status !== 'Processing' && Boolean(scan.ocrText?.trim()),
  ).length;
  const latestOcrTextMissingCount = Math.max(
    0,
    latestPages.size - latestProcessingCount - latestOcrTextCount,
  );
  const ocrCoverageSummary = [
    `${latestOcrTextCount} latest page(s) have saved text`,
    latestProcessingCount > 0 ? `${latestProcessingCount} processing` : null,
    latestOcrTextMissingCount > 0 ? `${latestOcrTextMissingCount} without saved text` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const latestReviewComplete =
    latestPages.size > 0 && [...latestPages.values()].every((scan) => scan.status === 'Approved');
  const pendingImportCount = documents.filter((document) => document.studioImportPending).length;
  const workflowCurrentStep =
    scans.length === 0
      ? 1
      : orderDirty || orderConflict || Boolean(refreshError)
        ? 2
        : !latestReviewComplete || buildablePageCount === 0
          ? 3
          : 4;
  const workflowSummary =
    scans.length === 0
      ? pendingImportCount > 0
        ? 'A stored version is being imported. Its pages will appear when processing finishes.'
        : 'Start by adding scanned pages or loading a stored version.'
      : pendingImportCount > 0
        ? `${pendingImportCount} stored version import(s) are in progress; ${scans.length} page(s) are currently in the workspace.`
        : pendingReviewCount > 0
          ? `${pendingReviewCount} latest page(s) await review; ${buildablePageCount} approved page(s) can be built.`
          : latestProcessingCount > 0
            ? `${latestProcessingCount} latest page(s) are still processing. Their OCR status will refresh automatically.`
            : orderDirty
              ? 'The page order has unsaved changes. Save it before building.'
              : buildablePageCount > 0
                ? `${buildablePageCount} approved page(s) are available to build.`
                : 'No approved pages are currently available to build.';

  return (
    <div className="space-y-5">
      <input
        ref={uploadRef}
        type="file"
        multiple
        accept={documentAcceptAttribute()}
        onChange={onUploadChange}
        className="hidden"
      />

      {!lightboxId && (
        <section
          aria-labelledby="studio-workflow-title"
          className="overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--rr-accent)_28%,var(--rr-border))] bg-[var(--rr-surface)] shadow-sm"
        >
          <div className="flex flex-col gap-4 border-b border-base bg-accent-soft/20 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-accent">
                File {fileNumber || fileId}
              </p>
              <h1 id="studio-workflow-title" className="mt-1 text-lg font-bold tracking-tight">
                Scan Studio
              </h1>
              <p className="muted mt-1 max-w-2xl text-xs leading-5">{workflowSummary}</p>
            </div>
            <div
              role="group"
              aria-label="Workspace summary"
              className="flex shrink-0 flex-wrap items-center gap-2"
            >
              <Badge tone={scans.length > 0 ? 'info' : 'neutral'}>{scans.length} pages</Badge>
              {pendingReviewCount > 0 && <Badge tone="warning">{pendingReviewCount} to review</Badge>}
              {latestPages.size > 0 && (
                <Badge tone={latestOcrTextCount > 0 ? 'success' : 'neutral'}>
                  {latestOcrTextCount}/{latestPages.size} latest pages with OCR text
                </Badge>
              )}
              {buildablePageCount > 0 && (
                <Badge tone="success">{buildablePageCount} buildable</Badge>
              )}
              {orderDirty && <Badge tone="warning">Order unsaved</Badge>}
            </div>
          </div>

          <ol
            aria-label="Studio workflow steps"
            className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4 lg:p-4"
          >
            <WorkflowStep
              number={1}
              title="Import"
              current={workflowCurrentStep === 1}
              state={
                pendingImportCount > 0
                  ? scans.length > 0
                    ? `Importing · ${scans.length} loaded`
                    : 'Import in progress'
                  : scans.length > 0
                    ? `${scans.length} page(s) loaded`
                    : 'No pages loaded'
              }
              complete={scans.length > 0 && pendingImportCount === 0}
              detail={
                pendingImportCount > 0
                  ? `${pendingImportCount} stored version import(s) pending.`
                  : scans.length > 0
                    ? 'Sources are in this workspace.'
                    : 'Add scans or select a stored version.'
              }
            />
            <WorkflowStep
              number={2}
              title="Arrange"
              current={workflowCurrentStep === 2}
              state={
                refreshError
                  ? 'Refresh required'
                  : orderConflict
                    ? 'Order conflict · reload required'
                    : orderDirty
                      ? 'Order needs saving'
                      : scans.length > 1
                        ? 'Review page order'
                        : 'Order can be reviewed'
              }
              detail={
                scans.length > 1
                  ? 'Reorder pages before you build.'
                  : 'Composition order is shown below.'
              }
            />
            <WorkflowStep
              number={3}
              title="OCR / review"
              current={workflowCurrentStep === 3}
              state={
                latestProcessingCount > 0
                  ? `${latestProcessingCount} processing`
                  : pendingReviewCount > 0
                    ? `${pendingReviewCount} awaiting review`
                    : latestReviewComplete
                      ? 'Latest pages approved'
                      : scans.length > 0
                        ? 'Check page status'
                        : 'Waiting for pages'
              }
              detail={
                canReview
                  ? `${ocrCoverageSummary}. Review status is shown on each page.`
                  : `${ocrCoverageSummary}. Review permission is required for review actions.`
              }
              complete={latestReviewComplete}
            />
            <WorkflowStep
              number={4}
              title="Build"
              current={workflowCurrentStep === 4}
              state={
                refreshError
                  ? 'Refresh required first'
                  : orderConflict
                    ? 'Resolve order conflict first'
                    : orderDirty
                      ? 'Save order first'
                      : buildablePageCount > 0
                        ? `${buildablePageCount} approved page(s) ready`
                        : 'Waiting for approved pages'
              }
              complete={false}
              detail={
                refreshError
                  ? 'Refresh workspace data before building.'
                  : orderConflict
                    ? 'Reload the server order before building.'
                    : orderDirty
                      ? 'Save the pending page order before building.'
                      : buildablePageCount > 0
                        ? 'Build creates a deliverable PDF.'
                        : 'Only approved scan pages can be included.'
              }
            />
          </ol>

          <div className="flex flex-col gap-3 border-t border-base bg-[var(--rr-bg)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <p className="muted text-xs">
              {refreshError
                ? 'Refresh the workspace before continuing.'
                : orderConflict
                  ? 'Resolve the order conflict before continuing.'
                  : orderDirty
                    ? 'Save the page order before building.'
                    : workflowCurrentStep === 1
                      ? 'Next step: import pages'
                      : workflowCurrentStep === 2
                        ? 'Review the page order before continuing.'
                        : workflowCurrentStep === 3
                          ? 'Next step: finish OCR or review'
                          : 'Next step: build the approved pages'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {refreshError ? (
                <Button size="sm" disabled={busy} onClick={() => void reload()}>
                  Retry refresh
                </Button>
              ) : orderConflict ? (
                <Button size="sm" disabled={busy} onClick={reloadServerOrder}>
                  Reload server order
                </Button>
              ) : orderDirty ? (
                <Button
                  size="sm"
                  icon={<FloppyDisk size={15} />}
                  disabled={busy || orderConflict || Boolean(refreshError)}
                  onClick={saveOrder}
                >
                  Save order
                </Button>
              ) : buildablePageCount > 0 ? (
                <Button
                  size="sm"
                  icon={<FilePdf size={15} />}
                  disabled={
                    busy ||
                    queue !== null ||
                    orderDirty ||
                    orderConflict ||
                    Boolean(refreshError)
                  }
                  onClick={() => {
                    const pending = readStoredBuildOperation(buildOperationStorageKey);
                    const operationId = pending?.operationId ?? crypto.randomUUID();
                    setBuildOperationId(operationId);
                    setBuildSubmittedPayload(
                      pending?.fileName !== undefined && pending.remarks !== undefined
                        ? { fileName: pending.fileName, remarks: pending.remarks }
                        : null,
                    );
                    if (!pending) saveStoredBuildOperation(buildOperationStorageKey, { operationId });
                    setBuildingPdf(true);
                  }}
                >
                  Build PDF
                </Button>
              ) : pendingReviewCount > 0 && canReview ? (
                <Button size="sm" onClick={() => navigate(`/review/${fileId}`)}>
                  Review pages
                </Button>
              ) : scans.length === 0 && canUploadPages ? (
                <Button
                  size="sm"
                  icon={<Plus size={15} />}
                  onClick={() => uploadRef.current?.click()}
                  disabled={queue !== null}
                >
                  Add pages
                </Button>
              ) : (
                <span className="muted text-xs">
                  {pendingReviewCount > 0
                    ? 'Review access required'
                    : 'Build unavailable until pages are approved'}
                </span>
              )}
              {buildablePageCount > 0 && (orderDirty || orderConflict || Boolean(refreshError)) && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled
                  title={
                    refreshError
                      ? 'Refresh the workspace before building.'
                      : orderConflict
                        ? 'Resolve the order conflict before building.'
                        : 'Save the page order before building.'
                  }
                >
                  Build PDF
                </Button>
              )}
              {buildablePageCount > 0 && pendingReviewCount > 0 && canReview && (
                <Button size="sm" variant="secondary" onClick={() => navigate(`/review/${fileId}`)}>
                  Review pending pages
                </Button>
              )}
            </div>
          </div>
        </section>
      )}

      {requestedVersion && !lightboxId && (
        <div className="flex flex-col gap-3 rounded-xl border border-[var(--rr-accent)] bg-accent-soft/20 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-semibold">Selected document: {requestedVersion.filename}</p>
            <p className="muted mt-0.5 text-xs">
              Load its pages into this workspace, then choose whether to append or replace.
            </p>
            {!canReplaceWorkspace && (
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                Approved and active scan pages are immutable. An Admin must replace them.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canUploadPages && (
              <Button
                size="sm"
                variant="secondary"
                icon={<PencilSimple size={14} />}
                disabled={busy}
                onClick={() => requestVersionImport(requestedVersion, 'append')}
              >
                Append pages
              </Button>
            )}
            {canUploadPages && canReview && canReplaceWorkspace && (
              <Button
                size="sm"
                icon={<PencilSimple size={14} />}
                disabled={busy}
                onClick={() => requestVersionImport(requestedVersion, 'replace')}
              >
                Replace workspace
              </Button>
            )}
            {!canUploadPages && (
              <span className="muted self-center text-xs">Upload access required</span>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[color-mix(in_srgb,var(--rr-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--rr-danger)_8%,transparent)] p-3 text-xs font-medium text-[var(--rr-danger)]">
          {error}
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[color-mix(in_srgb,var(--rr-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--rr-danger)_8%,transparent)] p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs font-medium text-[var(--rr-danger)]">
            Workspace data could not be refreshed. Current pages and any unsaved order remain on screen; saving that order is paused until a refresh confirms the server revision. {refreshError}
          </p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void reload()}>
            Retry refresh
          </Button>
        </div>
      )}

      {resetNotice && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[color-mix(in_srgb,var(--rr-warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--rr-warning)_8%,transparent)] p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs font-medium">{resetNotice}</p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void reload()}>
            Refresh workspace
          </Button>
        </div>
      )}

      {orderConflict && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-[color-mix(in_srgb,var(--rr-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--rr-danger)_8%,transparent)] p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="text-xs font-medium text-[var(--rr-danger)]">
            {orderConflictMessage || 'The workspace changed while your local order was pending. Reload the server order before saving.'}
          </p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={reloadServerOrder}>
            Reload server order
          </Button>
        </div>
      )}

      {!lightboxId && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          {/* ------------------------------------------------ main studio area */}
          <div className="space-y-4">
            {/* Toolbar: workspace state on the left, the three actions on the right. */}
            <div className="flex flex-col gap-3 rounded-xl border border-base bg-[var(--rr-surface)] p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  Workspace
                  <span className="muted font-normal">{scans.length} page(s)</span>
                  {draft && <Badge tone="warning">draft · {draft.draftFilename}</Badge>}
                </p>
                <p className="muted mt-0.5 text-xs">
                  {reorderMode
                    ? 'Drag cards or use the Earlier and Later buttons, then save the order.'
                    : 'Open a page to edit, compare or run OCR.'}
                </p>
                {reorderMode && (
                  <p className="sr-only" role="status" aria-live="polite">
                    {orderAnnouncement}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {readerReturnPath && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<ArrowLeft size={15} />}
                    onClick={() => navigate(readerReturnPath)}
                  >
                    Return to reader
                  </Button>
                )}
                {canUploadPages && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Plus size={15} />}
                    onClick={() => uploadRef.current?.click()}
                    disabled={queue !== null}
                  >
                    Add pages
                  </Button>
                )}
                {scans.length > 1 && (
                  <Button
                    size="sm"
                    variant={reorderMode ? 'primary' : 'secondary'}
                    icon={<ArrowsDownUp size={15} />}
                    disabled={!reorderMode && normalizedPageSearch.length > 0}
                    onClick={() => {
                      setReorderMode((on) => !on);
                      if (reorderMode && orderDirty) updateOrderDirty(false);
                      if (!reorderMode) setLightboxId(null);
                      // Leaving reorder with unsaved moves restores stored order.
                      if (reorderMode) {
                        updateOrderConflict(false);
                        void reload();
                      }
                    }}
                    className={cn(reorderMode && 'shadow-sm')}
                    title={
                      normalizedPageSearch
                        ? 'Clear the page search before reordering'
                        : 'Toggle drag-and-drop reordering'
                    }
                  >
                    {reorderMode ? 'Done reordering' : 'Reorder'}
                  </Button>
                )}
                {reorderMode && (
                  <Button
                    size="sm"
                    icon={<FloppyDisk size={15} />}
                    disabled={!orderDirty || orderConflict || busy || Boolean(refreshError)}
                    onClick={saveOrder}
                  >
                    Save order
                  </Button>
                )}
              </div>
            </div>

            {/* Background queue chip: upload progress only — extraction and OCR
              continue in the background without blocking the grid. */}
            {queue && (
              <div
                role="status"
                aria-live="polite"
                aria-atomic="true"
                className="flex items-center gap-3 rounded-xl border border-base bg-[var(--rr-bg)] p-3"
              >
                <Spinner size={16} className="animate-spin text-accent" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">
                    Adding pages — {queue.done + 1} of {queue.total}
                    <span className="muted font-normal"> · {queue.label}</span>
                  </p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--rr-surface-2)]">
                    <div
                      className="h-full rounded-full bg-[var(--rr-accent)] transition-all"
                      style={{ width: `${Math.round((queue.done / queue.total) * 100)}%` }}
                    />
                  </div>
                </div>
                <span className="muted text-[11px]">runs in the background</span>
              </div>
            )}

            {hasProcessing && !queue && (
              <div className="flex items-center gap-2.5 rounded-xl border border-base bg-[var(--rr-bg)] p-3 text-xs">
                <Spinner size={15} className="animate-spin text-amber-500" />
                <p className="font-medium">
                  {scans.filter((scan) => scan.status === 'Processing').length} page(s) are being
                  OCR-processed in the background — their text arrives here on its own.
                </p>
              </div>
            )}

            <Card>
              {scans.length === 0 ? (
                <div className="rounded-xl border border-dashed border-base p-8 text-center">
                  <FilePdf size={28} className="mx-auto text-accent" />
                  <p className="mt-3 text-sm font-semibold">No pages in the workspace</p>
                  <p className="muted mx-auto mt-1 max-w-md text-xs leading-5">
                    Add images or multi-page PDFs — a PDF is unpacked into pages automatically, and
                    every page's OCR runs in the background. Or load any stored version from the
                    right to edit its pages.
                  </p>
                  {canUploadPages && (
                    <Button
                      size="sm"
                      className="mt-4"
                      icon={<Plus size={15} />}
                      onClick={() => uploadRef.current?.click()}
                      disabled={queue !== null}
                    >
                      Add scanned pages
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <div className="mb-3 flex flex-col gap-2 border-b border-base pb-3 sm:flex-row sm:items-end sm:justify-between">
                    <Field
                      label="Find a page"
                      htmlFor="studio-page-search"
                      hint="Search page number, position, filename, review status or OCR state."
                    >
                      <TextInput
                        id="studio-page-search"
                        type="search"
                        value={pageSearch}
                        onChange={(event) => setPageSearch(event.target.value)}
                        placeholder="e.g. 12, invoice, pending review"
                        disabled={reorderMode}
                      />
                    </Field>
                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                      <p className="muted text-xs" aria-live="polite">
                        {normalizedPageSearch
                          ? `${visibleScans.length} of ${scans.length} pages`
                          : `${scans.length} pages`}
                      </p>
                      {normalizedPageSearch && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPageSearch('')}
                          disabled={reorderMode}
                        >
                          Clear search
                        </Button>
                      )}
                    </div>
                  </div>
                  {reorderMode && normalizedPageSearch && (
                    <p className="mb-3 rounded-lg border border-base bg-[var(--rr-bg)] p-2 text-xs">
                      Clear the page search before reordering so every page stays visible.
                    </p>
                  )}
                  {visibleScans.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-base p-8 text-center">
                      <p className="text-sm font-semibold">No pages match this search</p>
                      <p className="muted mt-1 text-xs">Try a page number, filename or status.</p>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="mt-3"
                        onClick={() => setPageSearch('')}
                      >
                        Clear search
                      </Button>
                    </div>
                  ) : (
                    <div
                      ref={previewGridRef}
                      className="grid max-h-[min(58dvh,680px)] gap-3 overflow-y-auto overscroll-contain p-1 min-[360px]:grid-cols-2 lg:max-h-[min(68dvh,820px)] xl:grid-cols-3"
                    >
                  {visibleScans.map(({ scan, index }) => {
                    const preview = previews[scan.id];
                    const previewIsCurrent = preview?.signature === getPreviewSignature(scan);
                    return (
                    <div
                      key={scan.id}
                      data-studio-page-id={scan.id}
                      draggable={reorderMode && !busy}
                      onDragStart={() => (dragId.current = scan.id)}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={() => {
                        if (
                          !busy &&
                          !orderSaveInFlight.current &&
                          reorderMode &&
                          dragId.current &&
                          dragId.current !== scan.id
                        )
                          move(dragId.current, scan.id);
                        dragId.current = null;
                      }}
                      className={cn(
                        'group relative overflow-hidden rounded-xl border bg-[var(--rr-bg)] transition',
                        reorderMode
                          ? 'cursor-grab border-base active:cursor-grabbing hover:border-[var(--rr-accent)]'
                          : 'cursor-pointer border-base hover:border-[var(--rr-accent)] hover:shadow-md',
                      )}
                    >
                      <div className="grid aspect-[3/4] place-items-center overflow-hidden bg-[var(--rr-surface-2)]">
                        {previewIsCurrent && !previewErrors[scan.id] ? (
                          <img
                            src={preview?.url}
                            alt={`Page ${scan.pageNo}`}
                            className="max-h-full max-w-full object-contain"
                            onError={() =>
                              setPreviewErrors((current) => ({ ...current, [scan.id]: true }))
                            }
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-1.5 p-3 text-center">
                            <FilePdf
                              size={26}
                              className={
                                previewErrors[scan.id] ? 'text-[var(--rr-danger)]' : 'text-accent'
                              }
                            />
                            <span className="muted text-xs font-semibold">Page {scan.pageNo}</span>
                            {previewErrors[scan.id] && (
                              <span className="text-[10px] font-semibold text-[var(--rr-danger)]">
                                Preview could not render
                              </span>
                            )}
                            <span className="muted break-all text-[10px]">
                              {previewErrors[scan.id]
                                ? scan.filename
                                : scan.hasDocument
                                  ? 'Preview loads on demand'
                                  : scan.filename}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="border-t border-base px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold">
                            Position {index + 1} of {scans.length}
                          </span>
                          <span className="muted shrink-0 text-[10px]">Page {scan.pageNo}</span>
                        </div>
                        <p className="muted mt-1 truncate text-[10px]" title={scan.filename}>
                          {scan.filename}
                        </p>
                        <p className="mt-1 text-[10px] font-medium">Review: {scan.status}</p>
                        <p className="muted mt-1 flex items-center gap-1 text-[10px]">
                          <TextAa size={12} aria-hidden="true" />
                          {scan.status === 'Processing'
                            ? 'OCR: Processing'
                            : scan.ocrText?.trim()
                              ? 'OCR: Text saved'
                              : 'OCR: No text saved'}
                        </p>
                        {reorderMode && (
                          <div className="mt-2 flex flex-wrap justify-end gap-1 border-t border-base pt-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy || index === 0}
                              aria-label={`Move page ${scan.pageNo} earlier`}
                              title={`Move page ${scan.pageNo} earlier`}
                              className="min-h-11"
                              onClick={() => move(scan.id, scans[index - 1].id)}
                            >
                              Earlier
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy || index === scans.length - 1}
                              aria-label={`Move page ${scan.pageNo} later`}
                              title={`Move page ${scan.pageNo} later`}
                              className="min-h-11"
                              onClick={() => move(scan.id, scans[index + 1].id)}
                            >
                              Later
                            </Button>
                          </div>
                        )}
                      </div>

                      {/* Number + status — glanceable without opening anything. */}
                      <div className="pointer-events-none absolute left-2 top-2 rounded-md bg-[var(--rr-surface)]/90 px-1.5 py-0.5 text-[11px] font-bold backdrop-blur">
                        {reorderMode ? `#${index + 1}` : `Page ${scan.pageNo}`}
                      </div>
                      <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded-md bg-[var(--rr-surface)]/90 px-1.5 py-0.5 backdrop-blur">
                        <span
                          className={cn(
                            'size-2 rounded-full',
                            STATUS_DOT[scan.status] ?? 'bg-slate-400',
                          )}
                          title={scan.status}
                        />
                        <span className="muted text-[10px] font-semibold">
                          {scan.status === 'Processing' ? 'OCR…' : `v${scan.version}`}
                        </span>
                      </div>

                      {/* Hover: the expand icon — the one affordance on the card. */}
                      {!reorderMode && (
                        <button
                          type="button"
                          aria-label={`Open page ${scan.pageNo}, version ${scan.version}`}
                          onClick={() => openLightbox(scan)}
                          className="focus-ring group/preview absolute inset-0 grid place-items-center transition hover:bg-slate-950/10"
                        >
                          <span
                            aria-hidden="true"
                            className="grid size-11 place-items-center rounded-full bg-[var(--rr-surface)] text-[var(--rr-text)] shadow-lg sm:opacity-0 sm:group-focus-visible/preview:opacity-100 sm:group-hover/preview:opacity-100"
                          >
                            <ArrowsOut size={19} />
                          </span>
                        </button>
                      )}

                    </div>
                    );
                  })}
                    </div>
                  )}
                </>
              )}
            </Card>
          </div>

          {/* ------------------------------------------------- versions sidebar */}
          <div className="space-y-4 lg:sticky lg:top-3 lg:self-start">
            <Card>
              <div className="mb-3 flex items-center justify-between border-b border-base pb-3">
                <div>
                  <p className="text-sm font-semibold">Document versions</p>
                  <p className="muted mt-0.5 text-xs">
                    {unifiedVersions.length} version(s) · latest on top
                  </p>
                </div>
                <FilePdf size={20} className="text-accent" />
              </div>

              {Boolean(draft) && (
                <div className="mb-3 rounded-xl border-2 border-dashed border-amber-400 bg-amber-50/60 p-3 dark:border-amber-600/50 dark:bg-amber-950/20">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-amber-900 dark:text-amber-200">
                        {draft?.draftFilename ?? defaultBuildName}
                      </span>
                      <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                        Studio workspace · {scans.length} page(s)
                        {orderDirty ? ' · unsaved order' : ''}
                      </p>
                    </div>
                    <Badge tone="warning">Unsaved draft</Badge>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-amber-200/60 pt-2.5 dark:border-amber-800/60">
                    {canReview && (resetEligiblePages.length > 0 || scans.length === 0) ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={openDiscardDraft}
                        disabled={busy || resetNeedsRefresh}
                        className="!h-7 !px-2 text-[11px] text-amber-900 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/50"
                      >
                        Discard draft{resetEligiblePages.length > 0 ? ` · ${resetEligiblePages.length} page(s)` : ''}
                      </Button>
                    ) : !canReview ? (
                      <span className="muted text-[11px]">
                        Review permission is required to remove workspace pages.
                      </span>
                    ) : (
                      <span className="muted text-[11px]">
                        Approved pages are protected from this account. An Admin must remove them.
                      </span>
                    )}
                  </div>
                </div>
              )}

              {unifiedVersions.length === 0 && scans.length === 0 && !draft ? (
                <p className="muted py-4 text-center text-xs">No PDF versions registered yet.</p>
              ) : (
                <div className="max-h-[min(55dvh,640px)] space-y-3 overflow-y-auto overscroll-contain pr-1 lg:max-h-[min(68dvh,820px)]">
                  {unifiedVersions.map((version, index) => {
                    const isCurrent = index === 0;
                    const isPending = version.status === 'Pending approval';
                    return (
                      <div
                        key={documentVersionKey(version)}
                        className={cn(
                          'rounded-xl border p-3 transition',
                          params.get('source') === documentVersionKey(version)
                            ? 'border-[var(--rr-accent)] bg-accent-soft/30'
                            : 'border-base bg-[var(--rr-surface)]',
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">
                              {version.filename}
                            </span>
                            <p className="muted mt-1 text-[11px]">
                              {version.versionLabel} ·{' '}
                              {new Date(version.updatedAt).toLocaleDateString()}
                              {version.pageCount ? ` · ${version.pageCount} page(s)` : ''}
                              {version.sizeBytes
                                ? ` · ${Math.max(1, Math.round(version.sizeBytes / 1024))} KB`
                                : ''}
                            </p>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            {isCurrent && <Badge tone="success">Current version</Badge>}
                            <Badge
                              tone={
                                version.status === 'Approved'
                                  ? 'success'
                                  : version.status === 'Rejected'
                                    ? 'danger'
                                    : 'warning'
                              }
                            >
                              {version.status}
                            </Badge>
                          </div>
                        </div>

                        {version.reviewNote && (
                          <p className="muted mt-1.5 rounded bg-[var(--rr-bg)] p-2 text-[10px]">
                            Note: {version.reviewNote}
                          </p>
                        )}

                        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-base pt-2.5">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              navigate(
                                `/files/${fileId}/preview?v=${encodeURIComponent(documentVersionKey(version))}&from=studio`,
                              )
                            }
                            disabled={busy}
                            className="!h-7 !px-2 text-[11px]"
                          >
                            Preview
                          </Button>
                          {canUploadPages && (
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<PencilSimple size={13} />}
                              onClick={() => requestVersionImport(version, 'append')}
                              disabled={busy}
                              className="!h-7 !px-2 text-[11px]"
                              title="Append this PDF's pages to the studio workspace"
                            >
                              Append pages
                            </Button>
                          )}
                          {canUploadPages && canReview && canReplaceWorkspace && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => requestVersionImport(version, 'replace')}
                              disabled={busy}
                              className="!h-7 !px-2 text-[11px]"
                              title="Replace the studio workspace with this PDF's pages"
                            >
                              Replace
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<DownloadSimple size={13} />}
                            className="!h-7 !px-2 text-[11px]"
                            onClick={async () => {
                              const blob =
                                version.source === 'document'
                                  ? await service.files.documentBlob(fileId!, version.id)
                                  : await service.digitization.pdfBlob(version.id);
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = version.filename;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                          >
                            Download
                          </Button>
                          {canReview && version.rawDeriv && isPending && (
                            <>
                              <button
                                type="button"
                                onClick={() => void reviewPdf(version.rawDeriv!, 'Approved')}
                                className="focus-ring ml-auto inline-flex h-7 items-center gap-1 rounded-md bg-[var(--rr-success)] px-2 text-[11px] font-semibold text-white"
                              >
                                <CheckCircle size={12} /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectingPdf(version.rawDeriv!)}
                                className="focus-ring inline-flex h-7 items-center gap-1 rounded-md bg-[color-mix(in_srgb,var(--rr-danger)_10%,transparent)] px-2 text-[11px] font-semibold text-[var(--rr-danger)]"
                              >
                                <XCircle size={12} /> Reject
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
      {lightboxId && !lightboxScan && (
        <Button size="sm" variant="secondary" onClick={() => setLightboxId(null)}>
          Back to Studio
        </Button>
      )}

      {/* ------------------------------------------------ dedicated full-page preview */}
      {lightboxScan && (
        <div className="flex min-h-[calc(100dvh-15rem)] flex-col overflow-hidden rounded-xl bg-slate-950 text-white">
          {/* Header bar: back to grid + page identity + pager + close */}
          <div className="flex flex-col gap-2 border-b border-white/10 bg-slate-950/95 px-3 py-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-4">
            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setLightboxId(null)}
                className="focus-ring inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
                title="Return to studio grid (Esc)"
              >
                ← Back to Studio
              </button>
              {readerReturnPath && (
                <button
                  type="button"
                  onClick={() => navigate(readerReturnPath)}
                  className="focus-ring inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--rr-accent-fill)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
                >
                  <ArrowLeft size={14} /> Return to reader
                </button>
              )}
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/60">
                  Selected page
                </p>
                <p className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold">
                  <span className="max-w-[min(60vw,24rem)] truncate" title={lightboxScan.filename}>
                    {lightboxScan.filename}
                  </span>
                  <StatusBadge status={lightboxScan.status} />
                  {lightboxScan.enhancement && (
                    <Badge tone="info">{lightboxScan.enhancement}</Badge>
                  )}
                </p>
                <p className="muted text-[11px] text-white/70">
                  Scan version {lightboxScan.version}
                  {lightboxScan.dpi ? ` · ${lightboxScan.dpi} DPI` : ''}
                </p>
              </div>
            </div>

            {/* Page stepper and direct page selection */}
            <div className="flex self-start items-center gap-1 rounded-lg border border-white/15 bg-white/5 p-1 sm:self-auto">
              <button
                type="button"
                onClick={() => stepLightbox(-1)}
                disabled={lightboxIndex <= 0}
                className="focus-ring grid size-7 place-items-center rounded text-white hover:bg-white/15 disabled:opacity-30"
                title="Previous page (Left arrow)"
                aria-label="Previous page"
              >
                <ArrowLeft size={14} />
              </button>
              <select
                value={lightboxScan.id}
                onChange={(event) => setLightboxId(event.target.value)}
                aria-label="Jump to a page in the Studio workspace"
                title="Jump to a page in the Studio workspace"
                className="focus-ring h-8 max-w-[min(48vw,15rem)] rounded-md border border-white/15 bg-slate-900 px-2 text-xs font-semibold text-white"
              >
                {scans.map((scan, index) => (
                  <option key={scan.id} value={scan.id} className="text-[var(--rr-text)]">
                    Position {index + 1} of {scans.length} · Page {scan.pageNo} · {scan.filename}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => stepLightbox(1)}
                disabled={lightboxIndex >= scans.length - 1}
                className="focus-ring grid size-7 place-items-center rounded text-white hover:bg-white/15 disabled:opacity-30"
                title="Next page (Right arrow)"
                aria-label="Next page"
              >
                <ArrowRight size={14} />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setLightboxId(null)}
              className="focus-ring grid size-9 place-items-center rounded-lg hover:bg-white/10"
              aria-label="Close preview (Esc)"
              title="Close (Esc)"
            >
              <X size={18} />
            </button>
          </div>

          <div className="flex flex-col gap-2 border-b border-white/10 bg-slate-900/80 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4">
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
              <span className="text-white/65">
                Record page <strong className="text-white">{lightboxScan.pageNo}</strong>
              </span>
              <span className="text-white/65">
                Composition <strong className="text-white">{lightboxIndex + 1} of {scans.length}</strong>
              </span>
              <span className="text-white/65">
                Source{' '}
                {lightboxScan.pageIndex ? (
                  <strong className="text-white">
                    PDF page {lightboxScan.pageIndex}
                    {lightboxScan.pageCount ? ` of ${lightboxScan.pageCount}` : ''}
                  </strong>
                ) : (
                  <strong className="text-white">scan image</strong>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-semibold uppercase tracking-wide text-white/50">Next safe action</span>
              {previewErrors[lightboxScan.id] && lightboxScan.hasDocument ? (
                <button
                  type="button"
                  onClick={() => retryPreview(lightboxScan)}
                  className="focus-ring rounded-md bg-white/10 px-2.5 py-1.5 font-semibold text-white hover:bg-white/20"
                >
                  Retry preview
                </button>
              ) : lightboxScanImmutable ? (
                <span className="text-white/80">View only · page is immutable</span>
              ) : lightboxScan.status === 'Processing' ? (
                <span className="text-white/80">Wait for page processing to finish</span>
              ) : lightboxScan.status === 'Pending review' && canReview ? (
                <button
                  type="button"
                  onClick={() => navigate(`/review/${fileId}`)}
                  className="focus-ring rounded-md bg-white/10 px-2.5 py-1.5 font-semibold text-white hover:bg-white/20"
                >
                  Review pages
                </button>
              ) : lightboxScan.status === 'Pending review' ? (
                <span className="text-white/80">Review access required · page unchanged</span>
              ) : (
                <span className="text-white/80">Inspect OCR or compare copies before editing</span>
              )}
            </div>
          </div>

          <div
            role="group"
            aria-label="Page tools"
            className="flex flex-wrap items-start gap-2 border-b border-white/10 bg-slate-900 px-3 py-2 sm:gap-3 sm:px-4"
          >
            {lightboxScanImmutable && (
              <p
                role="status"
                className="basis-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs leading-5 text-white/80"
              >
                Approved and active scan pages are immutable. An Admin must replace the page to
                change it.
              </p>
            )}
            {!lightboxScanImmutable && (
              <div role="group" aria-label="Adjust page" className="min-w-0">
              <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
                Adjust
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void lightboxRotate(270)}
                  disabled={busy}
                  className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
                  title="Rotate this page 90° left"
                  aria-label="Rotate page 90 degrees left"
                >
                  <ArrowCounterClockwise size={15} /> Left
                </button>
                <button
                  type="button"
                  onClick={() => void lightboxRotate(90)}
                  disabled={busy}
                  className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
                  title="Rotate this page 90° right"
                  aria-label="Rotate page 90 degrees right"
                >
                  <ArrowClockwise size={15} /> Right
                </button>
                <select
                  className="h-9 max-w-full rounded-lg border border-white/20 bg-white/10 px-2 text-xs font-semibold text-white outline-none"
                  defaultValue=""
                  disabled={busy}
                  aria-label="Choose page enhancement"
                  onChange={(event) => {
                    const operation = event.target.value;
                    event.target.value = '';
                    if (operation) void lightboxEnhance(operation);
                  }}
                >
                  <option value="" className="text-[var(--rr-text)]">
                    Enhance…
                  </option>
                  {ENHANCEMENTS.map((operation) => (
                    <option key={operation} value={operation} className="text-[var(--rr-text)]">
                      {operation}
                    </option>
                  ))}
                </select>
              </div>
              </div>
            )}

            <div role="group" aria-label="Inspect page" className="min-w-0">
              <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
                Inspect
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => (showOcr ? setShowOcr(false) : showOcrInspector())}
                  className={cn(
                    'focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition',
                    showOcr
                      ? 'bg-[var(--rr-accent-fill)] text-white'
                      : 'bg-white/10 text-white hover:bg-white/20',
                  )}
                  aria-pressed={showOcr}
                >
                  <TextAa size={15} /> {showOcr ? 'Hide OCR text' : 'View OCR text'}
                </button>
                {lightboxScan.hasProcessed && (
                  <button
                    type="button"
                    onClick={() => void lightboxCompare()}
                    className={cn(
                      'focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition',
                      compareUrl
                        ? 'bg-[var(--rr-accent-fill)] text-white'
                        : 'bg-white/10 text-white hover:bg-white/20',
                    )}
                    title="Compare the processed copy with the original"
                  >
                    <ArrowsInLineHorizontal size={15} /> Compare copies
                  </button>
                )}
              </div>
            </div>

            {!lightboxScanImmutable && (
              <div role="group" aria-label="Manage page" className="min-w-0">
              <p className="mb-1 px-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
                Manage
              </p>
              <div className="flex flex-wrap gap-1.5">
                {lightboxScan.hasProcessed && (
                  <button
                    type="button"
                    onClick={() => void lightboxRevert()}
                    disabled={busy}
                    className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
                    title="Remove the processed copy and use the original scan"
                  >
                    Restore original
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void lightboxDuplicate()}
                  disabled={busy}
                  className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-40"
                  title="Create a separate copy of this page"
                  aria-label={`Duplicate page ${lightboxScan.pageNo}`}
                >
                  <Copy size={15} /> Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(lightboxScan)}
                  className="focus-ring inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[color-mix(in_srgb,var(--rr-danger)_25%,transparent)] px-3 py-2 text-xs font-semibold text-white hover:bg-[color-mix(in_srgb,var(--rr-danger)_45%,transparent)]"
                  title="Permanently remove this page from the workspace"
                  aria-label={`Delete page ${lightboxScan.pageNo}`}
                >
                  <Trash size={15} /> Delete page
                </button>
              </div>
              </div>
            )}
          </div>

          {/* Body: page canvas + optional OCR panel */}
          <div className="flex min-h-[min(68dvh,680px)] flex-1 flex-col overflow-y-auto xl:flex-row xl:overflow-hidden">
            {/* Keep the persistent page navigator for wide workspaces. The
              header selector and stepper remain available below this width. */}
            <nav
              ref={pageRailRef}
              aria-label="Scan pages in composition order"
              className="hidden w-56 shrink-0 flex-col gap-1 overflow-y-auto border-r border-white/10 bg-slate-900 p-2 xl:flex"
            >
              <p className="px-2 pb-1 pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white/55">
                Pages · {scans.length}
              </p>
              {scans.map((scan, index) => {
                const selected = scan.id === lightboxScan.id;
                return (
                  <button
                    key={scan.id}
                    type="button"
                    aria-current={selected ? 'page' : undefined}
                    aria-label={
                      `Open composition position ${index + 1}, page ${scan.pageNo}, ` +
                      `${scan.filename}, ${scan.status}`
                    }
                    onClick={() => setLightboxId(scan.id)}
                    className={cn(
                      'focus-ring flex min-h-14 w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition',
                      selected
                        ? 'border-[var(--rr-accent)] bg-[color-mix(in_srgb,var(--rr-accent)_22%,transparent)] text-white'
                        : 'border-transparent text-white/75 hover:border-white/15 hover:bg-white/5 hover:text-white',
                    )}
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white/10 text-[11px] font-bold tabular-nums">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold" title={scan.filename}>
                        Page {scan.pageNo} · v{scan.version}
                      </span>
                      <span
                        className="mt-0.5 block truncate text-[10px] text-white/55"
                        title={scan.filename}
                      >
                        {scan.filename}
                      </span>
                      <span className="mt-0.5 block truncate text-[10px] text-white/65">
                        {scan.status}
                      </span>
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* The page image canvas with zoom & fit controls */}
            <div
              className={cn(
                'relative flex min-h-[34dvh] min-w-0 flex-1 items-stretch',
                showOcr || (compareUrl && compareScanId === lightboxScan.id)
                  ? 'xl:flex-[1_1_0%]'
                  : 'flex-1',
              )}
            >
              {lightboxPreviewUrl && !previewErrors[lightboxScan.id] ? (
                <PageImageViewer
                  src={lightboxPreviewUrl}
                  alt={`Page ${lightboxScan.pageNo}`}
                />
              ) : (
                <div className="flex flex-1 items-center justify-center bg-slate-900 p-8 text-center">
                  <div className="flex flex-col items-center gap-2 text-center">
                    <FilePdf
                      size={36}
                      className={previewErrors[lightboxScan.id] ? 'text-red-400' : 'text-accent'}
                    />
                    <p className="text-xs text-white/70">
                      {previewErrors[lightboxScan.id]
                        ? 'Preview could not render. Reload Studio or download the source file.'
                        : lightboxScan.hasDocument
                          ? 'Loading this page preview…'
                          : 'No source image is stored for this page'}
                    </p>
                    {previewErrors[lightboxScan.id] && lightboxScan.hasDocument && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => retryPreview(lightboxScan)}
                      >
                        Retry preview
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* OCR on demand — only when asked for */}
            {showOcr && (
              <div className="flex max-h-[34dvh] min-h-0 w-full min-w-0 shrink-0 flex-col overflow-hidden border border-base bg-[var(--rr-surface)] text-[var(--rr-text)] xl:max-h-none xl:h-auto xl:w-96 xl:max-w-[38%]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base px-3 py-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-xs font-semibold">
                      <TextAa size={13} className="text-accent" /> OCR text
                    </p>
                    <p className="muted mt-0.5 text-xs">
                      {lightboxScan.hasProcessed ? 'Processed scan' : 'Original scan'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {!lightboxScanImmutable && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={ocrBusy || !lightboxScan.hasDocument}
                        onClick={() => void lightboxOcr()}
                      >
                        Re-run page OCR
                      </Button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowOcr(false)}
                      className="focus-ring muted rounded p-2 hover:text-[var(--rr-text)]"
                      aria-label="Hide OCR"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                  {ocrNotice?.scanId === lightboxScan.id && <OcrRunStatus {...ocrNotice} />}
                  {lightboxScan.ocrText?.trim() ? (
                    <p className="whitespace-pre-wrap break-words text-sm leading-6">
                      {lightboxScan.ocrText}
                    </p>
                  ) : (
                    <p className="muted py-6 text-center text-xs leading-5">
                      No OCR text yet.
                      {lightboxScan.status === 'Processing'
                        ? ' The background pass is running — it will appear on its own.'
                        : ''}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* original-vs-processed compare */}
            {compareUrl && compareScanId === lightboxScan.id && (
              <div className="flex min-h-[34dvh] min-w-0 flex-1 flex-col overflow-hidden bg-[var(--rr-surface)] text-[var(--rr-text)]">
                <div className="flex items-center justify-between border-b border-base px-3 py-2">
                  <p className="text-xs font-semibold">Compare</p>
                  <button
                    type="button"
                    onClick={closeComparison}
                    className="focus-ring muted rounded p-1 hover:text-[var(--rr-text)]"
                    aria-label="Close compare"
                  >
                    <X size={12} />
                  </button>
                </div>
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-y-auto p-2 sm:grid-cols-2 sm:overflow-hidden">
                  <div className="flex min-h-0 flex-col">
                    <p className="muted mb-1 text-center text-[10px] font-semibold">Original</p>
                    <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-[var(--rr-surface-2)]">
                      <img
                        src={compareUrl}
                        alt="Original scan"
                        className="max-h-full object-contain"
                      />
                    </div>
                  </div>
                  <div className="flex min-h-0 flex-col">
                    <p className="muted mb-1 text-center text-[10px] font-semibold">Processed</p>
                    <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-lg bg-[var(--rr-surface-2)]">
                      {lightboxPreviewUrl ? (
                        <img
                          src={lightboxPreviewUrl}
                          alt="Processed copy"
                          className="max-h-full object-contain"
                        />
                      ) : (
                        <span className="muted text-[10px]">no processed copy</span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={buildingPdf}
        onClose={() => {
          if (!busy) {
            setBuildingPdf(false);
            setBuildOperationId(null);
            setBuildSubmittedPayload(null);
            clearStoredBuildOperation(buildOperationStorageKey);
          }
        }}
        title="Save as Deliverable PDF"
        description={`Compile a deliverable PDF from ${buildablePageCount} latest approved scan page(s). Pending pages remain pending until separately reviewed.`}
      >
        {buildingPdf && (
          <BuildDeliverablePdfForm
            defaultName={buildSubmittedPayload?.fileName ?? defaultBuildName}
            defaultRemarks={buildSubmittedPayload?.remarks ?? ''}
            operationId={buildOperationId ?? ''}
            requestLocked={buildSubmittedPayload !== null}
            busy={busy}
            onCancel={() => {
              setBuildingPdf(false);
              setBuildOperationId(null);
              setBuildSubmittedPayload(null);
              clearStoredBuildOperation(buildOperationStorageKey);
            }}
            onSubmit={(name, remarks, operationId) => {
              void executeBuildPdf(name, remarks, operationId);
            }}
          />
        )}
      </Modal>

      <Modal
        open={rejectingPdf !== null}
        onClose={() => setRejectingPdf(null)}
        title={`Reject ${rejectingPdf?.filename ?? ''}`}
        description="The build stays in the history with your reason; fix the composition and build again."
      >
        {rejectingPdf && (
          <RejectPdfForm
            onSubmit={async (note) => {
              await reviewPdf(rejectingPdf, 'Rejected', note);
              setRejectingPdf(null);
            }}
          />
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Delete this page?"
        description={`Page ${deleteTarget?.pageNo ?? ''} (${deleteTarget?.filename ?? ''}) will be removed from the workspace permanently. This cannot be undone.`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void deletePage()}
      />

      <ConfirmDialog
        open={confirmUnpack !== null}
        title={unpackMode === 'replace' ? 'Replace the workspace?' : 'Append pages to workspace?'}
        description={
          unpackMode === 'replace'
            ? `Studio will validate and stage every page from "${confirmUnpack?.filename ?? ''}" first. It will replace the ${scans.length} open working page(s) only after the import succeeds. Stored document versions are not changed.`
            : `Studio will append pages from "${confirmUnpack?.filename ?? ''}" after the ${scans.length} page(s) already in the workspace. Existing working pages and stored document versions stay in place.`
        }
        confirmLabel={unpackMode === 'replace' ? 'Load and replace workspace' : 'Append pages'}
        onCancel={() => setConfirmUnpack(null)}
        onConfirm={() => {
          if (confirmUnpack) void unpackVersionIntoStudio(confirmUnpack, unpackMode);
        }}
      />

      <ConfirmDialog
        open={confirmDiscard}
        title="Reset the Studio workspace?"
        description={
          resetSnapshot
            ? resetSnapshot.eligibleIds.length === 0
              ? 'No scan pages remain. This clears only the Studio draft metadata. Original document attachments and stored PDF versions stay as they are.'
              : resetSnapshot.isAdmin
                ? `Remove all ${resetSnapshot.eligibleIds.length} page(s) from the current workspace, including approved and active pages. Original document attachments and stored PDF versions stay as they are.`
              : `Remove ${resetSnapshot.eligibleIds.length} working page(s). ${resetSnapshot.approvedKeptLabels.length} approved or active page(s) will be kept. Original document attachments and stored PDF versions stay as they are.`
            : 'Choose which current workspace pages to reset.'
        }
        confirmLabel="Reset workspace"
        busy={busy}
        onCancel={() => {
          setConfirmDiscard(false);
          setResetSnapshot(null);
        }}
        onConfirm={() => void discardDraft()}
      />
    </div>
  );
}

function WorkflowStep({
  number,
  title,
  state,
  detail,
  current,
  complete = false,
}: {
  number: number;
  title: string;
  state: string;
  detail: string;
  current: boolean;
  complete?: boolean;
}) {
  return (
    <li
      aria-current={current ? 'step' : undefined}
      className={cn(
        'min-w-0 rounded-xl border p-3 transition-colors',
        current
          ? 'border-[var(--rr-accent)] bg-accent-soft/35 shadow-sm ring-1 ring-[color-mix(in_srgb,var(--rr-accent)_25%,transparent)]'
          : complete
            ? 'border-[color-mix(in_srgb,var(--rr-success)_30%,var(--rr-border))] bg-[color-mix(in_srgb,var(--rr-success)_5%,var(--rr-bg))]'
            : 'border-base bg-[var(--rr-bg)]',
      )}
    >
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold',
            complete
              ? 'bg-[color-mix(in_srgb,var(--rr-success)_14%,transparent)] text-[var(--rr-success)]'
              : current
                ? 'bg-[var(--rr-accent-fill)] text-white'
                : 'bg-[var(--rr-surface-2)] text-[var(--rr-muted)]',
          )}
          aria-hidden="true"
        >
          {complete ? <CheckCircle size={17} weight="fill" /> : number}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <p className={cn('text-xs font-semibold', current && 'text-accent')}>{title}</p>
            {current && (
              <span className="rounded-full bg-[var(--rr-accent-fill)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white">
                Current step
              </span>
            )}
          </div>
          <p
            className={cn(
              'mt-1 text-xs font-semibold',
              complete ? 'text-[var(--rr-success)]' : current ? 'text-accent' : 'muted',
            )}
          >
            {state}
          </p>
          <p className="muted mt-1 text-[11px] leading-4">{detail}</p>
        </div>
      </div>
    </li>
  );
}

type StoredBuildOperation = { operationId: string; fileName?: string; remarks?: string };

function readStoredBuildOperation(storageKey: string | null): StoredBuildOperation | null {
  if (!storageKey) return null;
  try {
    const stored = sessionStorage.getItem(storageKey);
    if (!stored) return null;
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object') return null;
    const row = parsed as Record<string, unknown>;
    if (typeof row.operationId !== 'string') return null;
    return {
      operationId: row.operationId,
      ...(typeof row.fileName === 'string' && typeof row.remarks === 'string'
        ? { fileName: row.fileName, remarks: row.remarks }
        : {}),
    };
  } catch {
    // Storage may be unavailable; a legacy raw GUID remains recoverable when readable.
    try {
      const stored = sessionStorage.getItem(storageKey);
      return stored ? { operationId: stored } : null;
    } catch {
      return null;
    }
  }
}

function saveStoredBuildOperation(
  storageKey: string | null,
  operation: StoredBuildOperation,
): void {
  if (!storageKey) return;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(operation));
  } catch {
    // The build still works in the current view when browser storage is blocked.
  }
}

function clearStoredBuildOperation(storageKey: string | null): void {
  if (!storageKey) return;
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    // The API receipt remains authoritative when browser storage is unavailable.
  }
}

function BuildDeliverablePdfForm({
  defaultName,
  defaultRemarks,
  operationId,
  requestLocked,
  busy,
  onCancel,
  onSubmit,
}: {
  defaultName: string;
  defaultRemarks: string;
  operationId: string;
  requestLocked: boolean;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (name: string, remarks: string, operationId: string) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [remarks, setRemarks] = useState(defaultRemarks);

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        onSubmit(name.trim(), remarks.trim(), operationId);
      }}
    >
      <Field
        label="Deliverable file name"
        htmlFor="build-pdf-filename"
        hint="Keeps the original base name and appends the next version suffix."
        required
      >
        <TextInput
          id="build-pdf-filename"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Proposal_for_Zila_Panchayat_Mahoba_v3.pdf"
          disabled={busy || requestLocked}
          required
          autoFocus
        />
      </Field>
      <Field
        label="Remarks"
        htmlFor="build-pdf-remarks"
        hint="Optional: describe what changed in this version."
      >
        <TextArea
          id="build-pdf-remarks"
          value={remarks}
          onChange={(event) => setRemarks(event.target.value)}
          placeholder="Reordered pages, added supplementary sheet…"
          rows={3}
          disabled={busy || requestLocked}
        />
      </Field>
      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" icon={<FilePdf size={16} />} disabled={busy || !name.trim()}>
          {busy ? 'Building PDF…' : 'Save & Build Deliverable PDF'}
        </Button>
      </div>
    </form>
  );
}

function RejectPdfForm({ onSubmit }: { onSubmit: (note: string) => void }) {
  const [note, setNote] = useState('');

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(note);
      }}
    >
      <Field label="Reason" htmlFor="reject-pdf-note" required>
        <TextArea
          id="reject-pdf-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Wrong page order, two pages missing after page 4…"
        />
      </Field>
      <Button type="submit" disabled={!note.trim()}>
        Reject this build
      </Button>
    </form>
  );
}
