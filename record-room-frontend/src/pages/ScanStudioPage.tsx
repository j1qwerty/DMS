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
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowsDownUp,
  ArrowsOut,
  CheckCircle,
  DownloadSimple,
  FilePdf,
  FloppyDisk,
  PencilSimple,
  Plus,
  Spinner,
  TextAa,
  X,
  XCircle,
} from '@phosphor-icons/react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { Field, TextInput } from '../components/ui/Field';
import { StatusBadge } from '../components/ui/Flash';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { PageImageViewer } from '../components/files/PageImageViewer';
import { StudioPageTools } from '../components/studio/StudioPageTools';
import { StudioPageRail } from '../components/studio/StudioPageRail';
import { BuildDeliverablePdfForm, RejectPdfForm } from '../components/studio/StudioBuildForms';
import { StudioBuildBlockerLinks } from '../components/studio/StudioBuildBlockerLinks';
import {
  matchesStudioOcrJobSource,
  StudioOcrInspector,
  type StudioOcrRunNotice,
} from '../components/studio/StudioOcrInspector';
import { StudioCompareInspector } from '../components/studio/StudioCompareInspector';
import { describeScanOcrJob } from '../components/files/scanOcrJobStatus';
import { dataSource, service } from '../services';
import { useFlash, useQuery, useSession } from '../hooks/useService';
import { isTyping, usePageKeys } from '../hooks/usePageKeys';
import { realtime } from '../services/realtime';
import { documentAcceptAttribute } from '../lib/document';
import { extractPdfPagesToImages } from '../lib/pdf-unpack';
import { cn } from '../lib/utils';
import type {
  DocumentDerivative,
  FileScan,
  RecordFile,
  RecordFileDocument,
  ScanOcrSourceVariant,
  StudioPdfImportJob,
} from '../types';
import {
  type StudioDraftState,
  type UnifiedDocumentVersion,
  getStudioDraft,
  setStudioDraft,
  computeNextVersionName,
  documentVersionKey,
} from '../lib/studioDraft';
import { reconcileStudioPages } from '../lib/studioOrder';
import { isImmutableStudioScan, studioResetKeptPages } from '../lib/studioReset';

const ENHANCEMENTS = ['deskew', 'despeckle', 'binarize', 'crop', 'contrast'] as const;

const STATUS_DOT: Record<string, string> = {
  Processing: 'bg-amber-400 animate-pulse',
  'Pending review': 'bg-amber-500',
  Approved: 'bg-emerald-500',
  Rejected: 'bg-rose-500',
  Duplicate: 'bg-slate-400',
  Active: 'bg-emerald-500',
};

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
const MAX_STUDIO_IMPORT_STATUS_READS = 4;

type StudioPdfImportStatusRow = {
  document: RecordFileDocument;
  job: StudioPdfImportJob | null;
};

const EMPTY_STUDIO_PDF_IMPORT_ROWS: StudioPdfImportStatusRow[] = [];

async function loadStudioPdfImportStatuses(
  fileId: string,
  documents: readonly RecordFileDocument[],
): Promise<StudioPdfImportStatusRow[]> {
  const rows = new Array<StudioPdfImportStatusRow>(documents.length);
  let nextIndex = 0;
  const workerCount = Math.min(MAX_STUDIO_IMPORT_STATUS_READS, documents.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < documents.length) {
        const index = nextIndex++;
        const document = documents[index];
        if (!document) continue;
        const job = await service.files.latestStudioPdfImportJob(fileId, document.id);
        rows[index] = { document, job };
      }
    }),
  );
  return rows;
}

function isActiveStudioImport(job: StudioPdfImportJob | null): boolean {
  return job?.status === 'Requested' || job?.status === 'Queued' || job?.status === 'Running';
}

function isStudioImportConflict(job: StudioPdfImportJob | null): boolean {
  if (job?.status !== 'Failed' || !job.failureCode) return false;
  const code = job.failureCode.toLowerCase();
  return code.includes('conflict') || code.includes('revision');
}

function studioImportMatchesDocument(
  version: UnifiedDocumentVersion,
  job: StudioPdfImportJob | null,
): boolean {
  return Boolean(
    version.source === 'document' &&
      version.rawDoc &&
      job &&
      job.documentId === version.id &&
      job.sourceVersion === version.rawDoc.version &&
      job.sourceSha256.toLowerCase() === version.rawDoc.sha256.toLowerCase(),
  );
}

function studioImportProgress(job: StudioPdfImportJob): string {
  if (job.totalPages !== null) return `${job.pagesImported} / ${job.totalPages} pages imported`;
  return job.pagesImported > 0
    ? `${job.pagesImported} page${job.pagesImported === 1 ? '' : 's'} imported`
    : '';
}

function studioImportDetail(row: StudioPdfImportStatusRow): string {
  const { document, job } = row;
  if (!job) return '';
  const progress = job.status === 'Running' ? studioImportProgress(job) : '';
  const conflict = isStudioImportConflict(job);
  const state = conflict ? 'Conflict' : job.status;
  const failure = job.status === 'Failed' && job.failureCode ? ` · ${job.failureCode}` : '';
  const stage = job.status === 'Requested' || job.status === 'Queued' ? ` · ${job.stage}` : '';
  const detail = progress ? ` · ${progress}` : '';
  return `${document.filename} v${job.sourceVersion}: ${job.mode} ${state}${stage}${detail}${failure}`;
}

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
  const resetEligiblePages = scans.filter((scan) => isAdmin || !isImmutableStudioScan(scan));
  const resetApprovedKeptPages = studioResetKeptPages(scans, isAdmin);
  const [derivatives, setDerivatives] = useState<DocumentDerivative[]>([]);
  const [documents, setDocuments] = useState<RecordFileDocument[]>([]);
  const pdfDocuments = useMemo(
    () =>
      documents.filter(
        (document) =>
          document.fileId === fileId &&
          (document.contentType.toLowerCase() === 'application/pdf' ||
            document.filename.toLowerCase().endsWith('.pdf')),
      ),
    [documents, fileId],
  );
  const pdfDocumentKey = pdfDocuments
    .map((document) => `${document.id}:${document.version}:${document.sha256}`)
    .join(',');
  const canReadPdfImportStatus = allowed('files.view');
  const {
    data: studioPdfImportRows,
    loading: studioPdfImportLoading,
    error: studioPdfImportError,
    reload: reloadStudioPdfImportStatuses,
  } = useQuery(
    () =>
      dataSource !== 'api' || !fileId || !canReadPdfImportStatus || pdfDocuments.length === 0
        ? Promise.resolve(EMPTY_STUDIO_PDF_IMPORT_ROWS)
        : loadStudioPdfImportStatuses(fileId, pdfDocuments),
    [fileId, pdfDocumentKey, dataSource, canReadPdfImportStatus],
    EMPTY_STUDIO_PDF_IMPORT_ROWS,
    ['digitization'],
  );
  const [previews, setPreviews] = useState<Record<string, StudioPreview>>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, boolean>>({});
  const previewCache = useRef<Record<string, StudioPreview>>({});
  const pendingStudioImportRefreshes = useRef(new Set<string>());
  const previewGridRef = useRef<HTMLDivElement>(null);
  const versionPanelRef = useRef<HTMLDivElement>(null);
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
  const [versionDownloads, setVersionDownloads] = useState<
    Record<string, { request: number; status: 'loading' | 'error' }>
  >({});
  const versionDownloadRequest = useRef(0);
  const versionDownloadsInFlight = useRef(new Map<string, number>());

  const downloadVersion = async (version: UnifiedDocumentVersion, key: string) => {
    if (versionDownloadsInFlight.current.has(key)) return;
    const request = ++versionDownloadRequest.current;
    versionDownloadsInFlight.current.set(key, request);
    setVersionDownloads((current) => ({ ...current, [key]: { request, status: 'loading' } }));
    let objectUrl: string | null = null;
    let anchor: HTMLAnchorElement | null = null;
    try {
      const blob =
        version.source === 'document'
          ? await service.files.documentBlob(fileId!, version.id)
          : await service.digitization.pdfBlob(version.id);
      objectUrl = URL.createObjectURL(blob);
      anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = version.filename || 'document.pdf';
      anchor.hidden = true;
      document.body.appendChild(anchor);
      anchor.click();
      const startedDownloadUrl = objectUrl;
      objectUrl = null;
      window.setTimeout(() => URL.revokeObjectURL(startedDownloadUrl), 1000);
      setVersionDownloads((current) => {
        if (current[key]?.request !== request) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    } catch {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setVersionDownloads((current) =>
        current[key]?.request === request
          ? { ...current, [key]: { request, status: 'error' } }
          : current,
      );
    } finally {
      anchor?.remove();
      if (versionDownloadsInFlight.current.get(key) === request) {
        versionDownloadsInFlight.current.delete(key);
      }
    }
  };

  // Uploads run as a background queue: the grid stays interactive and pages
  // appear as they are added; the chip in the toolbar is the only progress UI.
  const [queue, setQueue] = useState<{ done: number; total: number; label: string } | null>(null);
  const queueBusy = useRef(false);

  const [reorderMode, setReorderMode] = useState(false);
  const [movePageId, setMovePageId] = useState('');
  const [moveToPosition, setMoveToPosition] = useState('');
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
  const [ocrStatusRefreshing, setOcrStatusRefreshing] = useState(false);
  const [ocrNotice, setOcrNotice] = useState<StudioOcrRunNotice | null>(null);
  const [ocrSourceSelections, setOcrSourceSelections] = useState<Record<string, ScanOcrSourceVariant>>({});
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
  const [buildBlockerError, setBuildBlockerError] = useState<string | null>(null);
  const [buildOperationId, setBuildOperationId] = useState<string | null>(null);
  const [buildSubmittedPayload, setBuildSubmittedPayload] = useState<{
    fileName: string;
    remarks: string;
  } | null>(null);
  const {
    data: buildPreflight,
    loading: buildPreflightLoading,
    error: buildPreflightError,
    reload: reloadBuildPreflight,
  } = useQuery(
    async () => {
      if (!buildingPdf || !fileId) return null;
      const result = await service.digitization.pdfBuildPreflight(fileId);
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    [buildingPdf, fileId],
    null,
    ['digitization'],
  );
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

  // API-backed imports have their own persisted status query and active-job
  // polling. Keep the legacy boolean only for the local demo's background import.
  const hasProcessing =
    scans.some((scan) => scan.status === 'Processing') ||
    (dataSource === 'local' &&
      documents.some((document) => document.fileId === fileId && document.studioImportPending));
  useEffect(() => {
    void realtime.join(['digitization']);
    return realtime.subscribe((notification) => {
      if (notification.action === 'document.ocr.processed') void reload();
    }, ['digitization']);
  }, [reload]);
  useEffect(() => {
    if (!hasProcessing) return;
    const timer = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(timer);
  }, [hasProcessing, reload]);
  const hasActiveStudioPdfImports = studioPdfImportRows.some((row) => isActiveStudioImport(row.job));
  useEffect(() => {
    if (dataSource !== 'api' || !hasActiveStudioPdfImports) return;
    const timer = window.setInterval(() => reloadStudioPdfImportStatuses(), 3000);
    return () => window.clearInterval(timer);
  }, [hasActiveStudioPdfImports, reloadStudioPdfImportStatuses]);
  useEffect(() => {
    if (dataSource !== 'api') return;
    studioPdfImportRows.forEach(({ job }) => {
      if (job?.status === 'Failed') pendingStudioImportRefreshes.current.delete(job.id);
    });
    const completed = studioPdfImportRows.flatMap(({ document, job }) =>
      job && pendingStudioImportRefreshes.current.has(job.id) && job.status === 'Completed'
        ? [{ document, job }]
        : [],
    );
    if (completed.length === 0) return;
    completed.forEach(({ document, job }) => {
      pendingStudioImportRefreshes.current.delete(job.id);
      const newDraft: StudioDraftState = {
        sourceVersionId: documentVersionKey({ source: 'document', id: document.id }),
        sourceFilename: document.filename,
        draftFilename: computeNextVersionName(document.filename, derivatives, documents),
        pageCount:
          job.mode === 'Append' ? scans.length + job.pagesImported : job.pagesImported,
        updatedAt: new Date().toISOString(),
      };
      setDraft(newDraft);
      if (fileId) setStudioDraft(fileId, newDraft);
    });
    void reload();
  }, [studioPdfImportRows, derivatives, documents, scans.length, fileId, reload]);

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
  const canReplaceWorkspace = isAdmin || !scans.some(isImmutableStudioScan);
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
    if (dataSource === 'api' && version.source === 'document') {
      try {
        const expectedWorkspaceRevision = scans[0]?.workspaceRevision;
        if (mode === 'replace' && scans.length > 0 && !expectedWorkspaceRevision) {
          throw new Error(
            'The current workspace revision is unavailable. Refresh Studio before requesting replacement.',
          );
        }
        const requested = await service.files.requestStudioPdfImportJob(
          fileId,
          version.id,
          mode === 'replace' ? 'Replace' : 'Append',
          expectedWorkspaceRevision ?? undefined,
        );
        if (!requested.ok) {
          const conflict = requested.field === 'expectedWorkspaceRevision';
          throw new Error(
            conflict
              ? `${requested.error} No replacement was published. Refresh Studio and review the current pages before retrying.`
              : requested.error ?? 'The stored PDF import could not be queued.',
          );
        }
        success(
          `${mode === 'replace' ? 'Replace' : 'Append'} import queued for ${version.filename} v${requested.value.sourceVersion}. Studio will refresh after publication.`,
        );
        pendingStudioImportRefreshes.current.add(requested.value.id);
        await reloadStudioPdfImportStatuses();
      } catch (e) {
        const reason =
          e instanceof Error ? e.message : 'Could not queue the stored PDF import.';
        setError(reason);
      } finally {
        setBusy(false);
      }
      return;
    }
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
      const importedMessage =
        mode === 'append'
          ? `Appended ${extracted.length} page(s) from ${version.filename} to the workspace.`
          : `Loaded ${extracted.length} page(s) from ${version.filename} into the workspace.`;
      success(
        dataSource === 'local'
          ? `Local demo import: ${importedMessage} This session does not use durable staging.`
          : importedMessage,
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
    setBuildBlockerError(null);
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
        setBuildBlockerError(result.error ?? null);
        reloadBuildPreflight();
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `The build response could not be confirmed: ${cause.message}. Retry this same request to safely recover the result.`
          : 'The build response could not be confirmed. Retry this same request to safely recover the result.',
      );
      reloadBuildPreflight();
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
  const lightboxSourceRevision = lightboxScan?.sourceRevision ?? '1';
  const lightboxSourceKey = lightboxScan
    ? JSON.stringify([lightboxScan.id, lightboxSourceRevision])
    : '';
  const lightboxOcrSourceVariant: ScanOcrSourceVariant = lightboxScan
    ? lightboxScan.hasProcessed
      ? ocrSourceSelections[lightboxSourceKey] ?? 'processed'
      : 'original'
    : 'original';
  const ocrContextRef = useRef('');
  ocrContextRef.current = JSON.stringify([
    lightboxScan?.id ?? '',
    lightboxSourceRevision,
    lightboxOcrSourceVariant,
  ]);
  const lightboxScanImmutable = isImmutableStudioScan(lightboxScan);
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
    const sourceRevision = lightboxSourceRevision;
    const sourceVariant = lightboxOcrSourceVariant;
    const contextKey = JSON.stringify([lightboxScan.id, sourceRevision, sourceVariant]);
    void service.digitization.latestOcrJob(lightboxScan.id, sourceRevision, sourceVariant).then((job) => {
      if (cancelled || ocrContextRef.current !== contextKey) return;
      if (!job) {
        setOcrJobId(null);
        setOcrJobScanId(null);
        setOcrBusy(false);
        setOcrNotice(null);
        return;
      }
      if (!matchesStudioOcrJobSource(job, lightboxScan.id, sourceRevision, sourceVariant)) {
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
        setOcrNotice({ scanId: lightboxScan.id, sourceRevision, sourceVariant, ...describeScanOcrJob(job) });
      } else {
        setOcrJobId(null);
        setOcrJobScanId(null);
        setOcrBusy(false);
        setOcrNotice({ scanId: lightboxScan.id, sourceRevision, sourceVariant, ...describeScanOcrJob(job) });
      }
    }).catch(() => {
      if (!cancelled && ocrContextRef.current === contextKey) {
        setOcrBusy(false);
        setOcrNotice({
          scanId: lightboxScan.id,
          sourceRevision,
          sourceVariant,
          label: 'OCR job status is unavailable.',
          error: true,
        });
      }
    });
    return () => { cancelled = true; };
  }, [lightboxScan?.id, lightboxSourceRevision, lightboxOcrSourceVariant]);

  useEffect(() => {
    if (!ocrJobId || !lightboxScan || ocrJobScanId !== lightboxScan.id) return;
    let cancelled = false;
    const sourceRevision = lightboxSourceRevision;
    const sourceVariant = lightboxOcrSourceVariant;
    const contextKey = JSON.stringify([lightboxScan.id, sourceRevision, sourceVariant]);
    const poll = async () => {
      try {
        const job = await service.digitization.ocrJob(lightboxScan.id, ocrJobId);
        if (cancelled || ocrContextRef.current !== contextKey || !job) return;
        if (!matchesStudioOcrJobSource(job, lightboxScan.id, sourceRevision, sourceVariant)) return;
        if (job.status === 'Queued' || job.status === 'Running') {
          setOcrNotice({ scanId: lightboxScan.id, sourceRevision, sourceVariant, ...describeScanOcrJob(job) });
          return;
        }
        setOcrNotice({ scanId: lightboxScan.id, sourceRevision, sourceVariant, ...describeScanOcrJob(job) });
        setOcrBusy(false);
        setOcrJobId(null);
        setOcrJobScanId(null);
        if (job.status === 'Completed' || job.status === 'Failed') await reload();
      } catch {
        if (!cancelled && ocrContextRef.current === contextKey) {
          setOcrNotice({
            scanId: lightboxScan.id,
            sourceRevision,
            sourceVariant,
            label: 'OCR status could not be refreshed.',
            error: true,
          });
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [ocrJobId, ocrJobScanId, lightboxScan?.id, lightboxSourceRevision, lightboxOcrSourceVariant, reload]);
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
    if (!lightboxScan || isImmutableStudioScan(lightboxScan)) return;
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
    if (!lightboxScan || isImmutableStudioScan(lightboxScan)) return;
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
    if (!lightboxScan || isImmutableStudioScan(lightboxScan) || ocrBusy) return;
    const scanId = lightboxScan.id;
    const sourceRevision = lightboxSourceRevision;
    const sourceVariant = lightboxOcrSourceVariant;
    const contextKey = JSON.stringify([scanId, sourceRevision, sourceVariant]);
    setOcrBusy(true);
    showOcrInspector();
    setOcrNotice({
      scanId,
      sourceRevision,
      sourceVariant,
      label: `Queueing OCR for the ${sourceVariant} scan…`,
      active: true,
    });
    try {
      const result = await service.digitization.queueOcrJob(
        scanId,
        sourceRevision,
        sourceVariant,
      );
      if (ocrContextRef.current !== contextKey) return;
      if (!result.ok || !matchesStudioOcrJobSource(result.value, scanId, sourceRevision, sourceVariant)) {
        setOcrBusy(false);
        setOcrNotice({
          scanId,
          sourceRevision,
          sourceVariant,
          label: result.ok ? 'The OCR job source did not match this scan. You can retry.' : result.error,
          error: true,
        });
        return;
      }
      setOcrJobId(result.value.id);
      setOcrJobScanId(scanId);
      setOcrNotice({
        scanId,
        sourceRevision,
        sourceVariant,
        ...describeScanOcrJob(result.value),
      });
    } catch {
      if (ocrContextRef.current !== contextKey) return;
      setOcrBusy(false);
      setOcrNotice({
        scanId,
        sourceRevision,
        sourceVariant,
        label: 'Could not run OCR. You can retry.',
        error: true,
      });
    }
  };

  const refreshLightboxOcrStatus = async () => {
    if (!lightboxScan || ocrStatusRefreshing) return;
    const scanId = lightboxScan.id;
    const sourceRevision = lightboxSourceRevision;
    const sourceVariant = lightboxOcrSourceVariant;
    const contextKey = JSON.stringify([scanId, sourceRevision, sourceVariant]);
    setOcrStatusRefreshing(true);
    try {
      const matchingJobId =
        ocrJobId !== null &&
        ocrJobScanId === scanId &&
        ocrNotice?.scanId === scanId &&
        ocrNotice?.sourceRevision === sourceRevision &&
        ocrNotice?.sourceVariant === sourceVariant
          ? ocrJobId
          : null;
      const job = matchingJobId
        ? await service.digitization.ocrJob(scanId, matchingJobId)
        : await service.digitization.latestOcrJob(scanId, sourceRevision, sourceVariant);
      if (ocrContextRef.current !== contextKey) return;
      if (job && !matchesStudioOcrJobSource(job, scanId, sourceRevision, sourceVariant)) {
        setOcrNotice({
          scanId,
          sourceRevision,
          sourceVariant,
          label: 'The refreshed OCR status belongs to a different source. You can retry.',
          error: true,
        });
        return;
      }
      if (!job) {
        setOcrJobId(null);
        setOcrJobScanId(null);
        setOcrBusy(false);
        setOcrNotice({
          scanId,
          sourceRevision,
          sourceVariant,
          label: 'No saved OCR run was found for this source.',
          detail: 'You can start a new page OCR run when ready.',
        });
        return;
      }
      const active = job.status === 'Queued' || job.status === 'Running';
      setOcrJobId(active ? job.id : null);
      setOcrJobScanId(active ? scanId : null);
      setOcrBusy(active);
      setOcrNotice({
        scanId,
        sourceRevision,
        sourceVariant,
        ...describeScanOcrJob(job),
      });
      if (!active) await reload();
    } catch {
      if (ocrContextRef.current === contextKey) {
        setOcrNotice({
          scanId,
          sourceRevision,
          sourceVariant,
          label: 'OCR status could not be refreshed.',
          error: true,
        });
      }
    } finally {
      setOcrStatusRefreshing(false);
    }
  };

  const selectOcrSource = (variant: ScanOcrSourceVariant) => {
    if (!lightboxScan) return;
    const key = JSON.stringify([lightboxScan.id, lightboxSourceRevision]);
    setOcrSourceSelections((current) => ({ ...current, [key]: variant }));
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
    if (!lightboxScan || isImmutableStudioScan(lightboxScan)) return;
    const result = await service.digitization.duplicate(lightboxScan.id);
    if (result.ok) {
      success('Page duplicated.');
      await reload();
    } else danger(result.error ?? 'Duplicate failed.');
  };

  const lightboxRevert = async () => {
    if (!lightboxScan || isImmutableStudioScan(lightboxScan)) return;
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
    if (isImmutableStudioScan(currentTarget)) {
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
          const keptProtectedPages = studioResetKeptPages(remaining, snapshot.isAdmin);
          const newPages = remaining.filter((page) => !snapshot.pageIds.includes(page.id));
          const addedPagesNote = newPages.length
            ? ` ${newPages.length} page(s) were added during reset and remain in the workspace.`
            : '';
          success(
            `${keptProtectedPages.length > 0 ? `Studio workspace reset. ${keptProtectedPages.length} approved or active page(s) were kept.` : 'Studio workspace reset.'}${addedPagesNote} Stored document attachments and built PDFs were left unchanged.`,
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

  const movePageToPosition = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fromIndex = scans.findIndex((row) => row.id === movePageId);
    const targetPosition = Number(moveToPosition);
    if (
      fromIndex < 0 ||
      !Number.isInteger(targetPosition) ||
      targetPosition < 1 ||
      targetPosition > scans.length
    )
      return;
    if (fromIndex === targetPosition - 1) {
      setOrderAnnouncement(`Page ${scans[fromIndex].pageNo} is already at position ${targetPosition} of ${scans.length}.`);
      return;
    }
    const target = scans[targetPosition - 1];
    if (target) move(movePageId, target.id);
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
  const studioPdfJobs = studioPdfImportRows.flatMap((row) => (row.job ? [row] : []));
  const requestedImportCount = studioPdfJobs.filter((row) => row.job?.status === 'Requested').length;
  const queuedImportCount = studioPdfJobs.filter((row) => row.job?.status === 'Queued').length;
  const runningImportRows = studioPdfJobs.filter((row) => row.job?.status === 'Running');
  const conflictImportRows = studioPdfJobs.filter((row) => isStudioImportConflict(row.job));
  const failedImportRows = studioPdfJobs.filter(
    (row) => row.job?.status === 'Failed' && !isStudioImportConflict(row.job),
  );
  const completedImportCount = studioPdfJobs.filter((row) => row.job?.status === 'Completed').length;
  const hasStudioImportFailure = failedImportRows.length > 0 || conflictImportRows.length > 0;
  const importCountsSummary = [
    requestedImportCount > 0 ? `${requestedImportCount} requested` : null,
    queuedImportCount > 0 ? `${queuedImportCount} queued` : null,
    runningImportRows.length > 0 ? `${runningImportRows.length} running` : null,
    conflictImportRows.length > 0 ? `${conflictImportRows.length} conflict` : null,
    failedImportRows.length > 0 ? `${failedImportRows.length} failed` : null,
    completedImportCount > 0 ? `${completedImportCount} completed` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const importJobDetails = studioPdfJobs
    .filter((row) => row.job?.status !== 'Completed' || completedImportCount === 1)
    .slice(0, 3)
    .map(studioImportDetail);
  const importStatusUnavailable = pdfDocuments.length > 0 && !canReadPdfImportStatus;
  const importStatusSummary =
    pdfDocuments.length === 0
      ? null
      : dataSource === 'local'
        ? 'Durable PDF import-job tracking is unsupported in local demo mode.'
        : importStatusUnavailable
          ? 'PDF import status is unavailable because files.view permission is required.'
          : studioPdfImportError
            ? `PDF import status could not be refreshed: ${studioPdfImportError}${studioPdfJobs.length > 0 ? ' Last loaded status may be outdated.' : ''}`
            : studioPdfImportLoading && studioPdfJobs.length === 0
              ? 'Checking persisted PDF import status…'
              : studioPdfJobs.length === 0
                ? 'No persisted Studio import job is recorded for the stored PDF attachment(s).'
                : `${importCountsSummary}${importJobDetails.length > 0 ? ` · ${importJobDetails.join(' · ')}` : ''}${studioPdfImportLoading ? ' · Refreshing status…' : ''}`;
  const importStepState =
    pdfDocuments.length > 0 && dataSource === 'local'
      ? 'Persisted status unsupported'
      : importStatusUnavailable
        ? 'Import status unavailable'
        : studioPdfImportError
          ? 'Import status unavailable'
          : studioPdfImportLoading && studioPdfJobs.length === 0
            ? 'Checking PDF imports'
            : requestedImportCount > 0 || queuedImportCount > 0 || runningImportRows.length > 0
              ? `${requestedImportCount + queuedImportCount + runningImportRows.length} import(s) active`
              : conflictImportRows.length > 0
                ? `${conflictImportRows.length} import(s) conflicted`
                : failedImportRows.length > 0
                  ? `${failedImportRows.length} import(s) failed`
                  : completedImportCount > 0
                    ? `${completedImportCount} import(s) completed`
                    : scans.length > 0
                      ? `${scans.length} page(s) loaded`
                      : 'No pages loaded';
  const importStepDetail =
    importStatusSummary ??
    (scans.length > 0
      ? 'Sources are in this workspace.'
      : 'Add scans or select a stored version.');
  const importStepComplete =
    scans.length > 0 &&
    !hasActiveStudioPdfImports &&
    !hasStudioImportFailure &&
    !studioPdfImportLoading &&
    !studioPdfImportError &&
    !importStatusUnavailable &&
    !(dataSource === 'local' && pdfDocuments.length > 0);
  const workflowCurrentStep =
    scans.length === 0
      ? 1
      : orderDirty || orderConflict || Boolean(refreshError)
        ? 2
        : !latestReviewComplete || buildablePageCount === 0
          ? 3
          : 4;
  const coreWorkflowSummary =
    scans.length === 0
      ? pdfDocuments.length > 0 ||
        hasStudioImportFailure ||
        studioPdfImportError ||
        hasActiveStudioPdfImports
        ? ''
        : 'Start by adding scanned pages or loading a stored version.'
      : pendingReviewCount > 0
        ? `${pendingReviewCount} latest page(s) await review; ${buildablePageCount} approved page(s) can be built.`
        : latestProcessingCount > 0
          ? `${latestProcessingCount} latest page(s) are still processing. Their OCR status will refresh automatically.`
          : orderDirty
            ? 'The page order has unsaved changes. Save it before building.'
            : buildablePageCount > 0
              ? `${buildablePageCount} approved page(s) are available to build.`
              : 'No approved pages are currently available to build.';
  const workflowSummary = [coreWorkflowSummary, importStatusSummary]
    .filter(Boolean)
    .join(' · ');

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
              state={importStepState}
              complete={importStepComplete}
              detail={importStepDetail}
              onRetry={studioPdfImportError && canReadPdfImportStatus ? reloadStudioPdfImportStatuses : undefined}
              retryDisabled={studioPdfImportLoading}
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
          {buildBlockerError === error && (
            <StudioBuildBlockerLinks
              message={error}
              scans={scans}
              onOpenPage={setLightboxId}
            />
          )}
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
                    ? 'Drag cards, use Earlier/Later, or move a page directly to a position; then save the order.'
                    : 'Open a page to edit, compare or run OCR.'}
                </p>
                {reorderMode && (
                  <p className="sr-only" role="status" aria-live="polite">
                    {orderAnnouncement}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-2 sm:items-end">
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
                <div
                  role="group"
                  aria-label={canUploadPages ? 'Import pages and select a source' : 'Select a document source'}
                  className={cn(
                    'flex flex-wrap items-center gap-2 rounded-lg border border-base bg-[var(--rr-bg)] p-2',
                    !canUploadPages && 'lg:hidden',
                  )}
                >
                  <span className="muted px-1 text-[10px] font-bold uppercase tracking-wide">
                    {canUploadPages ? 'Add to workspace' : 'Document sources'}
                  </span>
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
                  <Button
                    size="sm"
                    variant="secondary"
                    className="lg:hidden"
                    onClick={() => {
                      versionPanelRef.current?.focus({ preventScroll: true });
                      versionPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    aria-label="Jump to document versions and stored PDF imports"
                  >
                    Document versions
                  </Button>
                </div>
                {scans.length > 1 && (
                  <div
                    role="group"
                    aria-label="Arrange workspace pages"
                    className="flex min-w-0 flex-col gap-2 rounded-lg border border-base bg-[var(--rr-bg)] p-2"
                  >
                    <span className="muted px-1 text-[10px] font-bold uppercase tracking-wide">
                      Arrange pages
                    </span>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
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
                            : 'Toggle Studio page reordering'
                        }
                      >
                        {reorderMode ? 'Done reordering' : 'Reorder'}
                      </Button>
                      {reorderMode && (
                        <form
                          className="flex min-w-0 flex-wrap items-end gap-2 rounded-lg border border-base bg-[var(--rr-bg)] p-2"
                          aria-label="Move a page to a composition position"
                          onSubmit={movePageToPosition}
                        >
                          <div className="flex min-w-0 flex-col gap-1">
                            <label htmlFor="studio-move-page" className="text-[11px] font-semibold">
                              Page to move
                            </label>
                            <select
                              id="studio-move-page"
                              className="focus-ring h-9 max-w-64 rounded-md border border-base bg-[var(--rr-surface)] px-2 text-xs"
                              value={scans.some((scan) => scan.id === movePageId) ? movePageId : ''}
                              onChange={(event) => setMovePageId(event.target.value)}
                              required
                              disabled={busy || orderConflict || Boolean(refreshError)}
                            >
                              <option value="" disabled>
                                Choose a page
                              </option>
                              {scans.map((scan, index) => (
                                <option key={scan.id} value={scan.id}>
                                  Position {index + 1} · Page {scan.pageNo} · {scan.filename}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="flex flex-col gap-1">
                            <label htmlFor="studio-move-position" className="text-[11px] font-semibold">
                              New position (1–{scans.length})
                            </label>
                            <input
                              id="studio-move-position"
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={scans.length}
                              step={1}
                              required
                              value={moveToPosition}
                              onChange={(event) => setMoveToPosition(event.target.value)}
                              className="focus-ring h-9 w-24 rounded-md border border-base bg-[var(--rr-surface)] px-2 text-xs"
                              disabled={busy || orderConflict || Boolean(refreshError)}
                            />
                          </div>
                          <Button
                            type="submit"
                            size="sm"
                            variant="secondary"
                            disabled={
                              !scans.some((scan) => scan.id === movePageId) ||
                              busy ||
                              orderConflict ||
                              Boolean(refreshError) ||
                              orderSaveInFlight.current
                            }
                          >
                            Move page
                          </Button>
                        </form>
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
          <div
            ref={versionPanelRef}
            tabIndex={-1}
            aria-label="Document versions and stored PDF imports"
            className="scroll-mt-4 space-y-4 outline-none lg:sticky lg:top-3 lg:self-start"
          >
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
                    const downloadKey = JSON.stringify([
                      fileId,
                      documentVersionKey(version),
                      version.rawDoc?.version ?? null,
                      version.rawDoc?.sha256 ?? null,
                      version.rawDeriv?.id ?? null,
                    ]);
                    const downloadState = versionDownloads[downloadKey];
                    const downloading = downloadState?.status === 'loading';
                    const downloadFailed = downloadState?.status === 'error';
                    const latestImportJob =
                      version.source === 'document'
                        ? studioPdfImportRows.find((row) => row.document.id === version.id)?.job ?? null
                        : null;
                    const retryImportMode = latestImportJob?.mode === 'Replace' ? 'replace' : 'append';
                    const canRetryFailedImport =
                      dataSource === 'api' &&
                      canUploadPages &&
                      latestImportJob?.status === 'Failed' &&
                      studioImportMatchesDocument(version, latestImportJob) &&
                      (retryImportMode === 'append' || (canReview && canReplaceWorkspace));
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
                          {canRetryFailedImport && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => requestVersionImport(version, retryImportMode)}
                              disabled={busy}
                              className="!h-7 !px-2 text-[11px]"
                              aria-label={`Retry ${retryImportMode} import for ${version.filename} version ${latestImportJob?.sourceVersion}`}
                            >
                              Retry {retryImportMode === 'replace' ? 'Replace' : 'Append'}
                            </Button>
                          )}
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
                            icon={
                              downloading ? (
                                <Spinner size={13} className="animate-spin" />
                              ) : (
                                <DownloadSimple size={13} />
                              )
                            }
                            className="!h-7 !px-2 text-[11px]"
                            disabled={downloading}
                            aria-label={`${downloading ? 'Downloading' : 'Download'} ${version.filename} ${version.versionLabel}`}
                            onClick={() => void downloadVersion(version, downloadKey)}
                          >
                            {downloading ? 'Preparing…' : 'Download'}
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
                        {downloadFailed && (
                          <p className="mt-2 text-xs text-[var(--rr-danger)]" role="alert">
                            Could not download {version.filename}. Check access and retry.
                          </p>
                        )}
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
                {lightboxScan.sourceAttachmentFileName &&
                lightboxScan.sourceAttachmentVersion != null &&
                lightboxScan.pageIndex ? (
                  <strong
                    className="text-white"
                    aria-label={`From ${lightboxScan.sourceAttachmentFileName} v${lightboxScan.sourceAttachmentVersion} · PDF page ${lightboxScan.pageIndex}${lightboxScan.pageCount ? ` of ${lightboxScan.pageCount}` : ''}`}
                  >
                    from {lightboxScan.sourceAttachmentFileName} v{lightboxScan.sourceAttachmentVersion}
                    {' · PDF page '}
                    {lightboxScan.pageIndex}
                    {lightboxScan.pageCount ? ` of ${lightboxScan.pageCount}` : ''}
                  </strong>
                ) : lightboxScan.pageIndex ? (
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

          <StudioPageTools
            pageNo={lightboxScan.pageNo}
            immutable={lightboxScanImmutable}
            busy={busy}
            hasProcessed={Boolean(lightboxScan.hasProcessed)}
            showOcr={showOcr}
            compareActive={Boolean(compareUrl && compareScanId === lightboxScan.id)}
            enhancements={ENHANCEMENTS}
            onRotate={(degrees) => void lightboxRotate(degrees)}
            onEnhance={(operation) => void lightboxEnhance(operation)}
            onToggleOcr={() => (showOcr ? setShowOcr(false) : showOcrInspector())}
            onToggleCompare={() => void lightboxCompare()}
            onRevert={() => void lightboxRevert()}
            onDuplicate={() => void lightboxDuplicate()}
            onDelete={() => setDeleteTarget(lightboxScan)}
          />

          {/* Body: page canvas + optional OCR panel */}
          <div
            className={cn(
              'flex min-h-[min(68dvh,680px)] flex-1 flex-col overflow-y-auto',
              showOcr ? 'lg:flex-row lg:overflow-hidden' : 'xl:flex-row xl:overflow-hidden',
            )}
          >
            {/* Keep the persistent page navigator for wide workspaces. The
              header selector and stepper remain available below this width. */}
            <StudioPageRail
              scans={scans}
              selectedScanId={lightboxScan.id}
              railRef={pageRailRef}
              onSelect={setLightboxId}
            />

            {/* The page image canvas with zoom & fit controls */}
            <div
              className={cn(
                'relative flex min-h-[34dvh] min-w-0 flex-1 items-stretch',
                showOcr || (compareUrl && compareScanId === lightboxScan.id)
                  ? showOcr
                    ? 'lg:min-h-0 lg:flex-[1_1_0%] xl:flex-[1_1_0%]'
                    : 'xl:flex-[1_1_0%]'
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
              <StudioOcrInspector
                scan={lightboxScan}
                immutable={lightboxScanImmutable}
                busy={ocrBusy}
                statusRefreshing={ocrStatusRefreshing}
                notice={ocrNotice}
                sourceVariant={lightboxOcrSourceVariant}
                onSourceVariantChange={selectOcrSource}
                onRerun={() => void lightboxOcr()}
                onRefreshStatus={() => void refreshLightboxOcrStatus()}
                onHide={() => setShowOcr(false)}
              />
            )}

            {/* original-vs-processed compare */}
            {compareUrl && compareScanId === lightboxScan.id && (
              <StudioCompareInspector
                originalUrl={compareUrl}
                processedUrl={lightboxPreviewUrl}
                onClose={closeComparison}
              />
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
          <section
            aria-labelledby="studio-build-preflight-title"
            className="mb-5 space-y-3 rounded-xl border border-base bg-[var(--rr-bg)] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="studio-build-preflight-title" className="text-sm font-semibold">
                  Build readiness
                </h2>
                <p className="muted mt-1 text-xs">
                  Check the server-selected approved-page order and source availability before building.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={buildPreflightLoading || busy}
                onClick={() => reloadBuildPreflight()}
              >
                {buildPreflightLoading ? 'Checking…' : 'Refresh readiness'}
              </Button>
            </div>
            {buildPreflightLoading ? (
              <p className="muted text-xs" role="status">Checking approved pages and stored bytes…</p>
            ) : buildPreflightError ? (
              <p className="text-xs text-[var(--rr-danger)]" role="alert">
                Readiness could not be checked: {buildPreflightError} Build PDF will still recheck
                eligibility and bytes when submitted.
              </p>
            ) : buildPreflight ? (
              <div className="space-y-3" role="status" aria-live="polite">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                  <p className="font-semibold">
                    {buildPreflight.source === 'local-demo' ? 'Local demo check' : 'Server check'}
                    {' · '}
                    {buildPreflight.canBuild
                      ? `${buildPreflight.approvedPageCount} approved source page(s) currently pass availability checks.`
                      : `${buildPreflight.blockers.length} blocker(s) found.`}
                  </p>
                  {buildPreflight.checkedSourceBytes > 0 && (
                    <span className="muted tabular-nums">
                      {Math.ceil(buildPreflight.checkedSourceBytes / (1024 * 1024))} MiB checked
                    </span>
                  )}
                </div>
                <p className="muted text-xs">{buildPreflight.notice}</p>
                {buildPreflight.blockers.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--rr-danger)]">
                    {buildPreflight.blockers.map((blocker, index) => (
                      <li key={`${index}:${blocker}`}>{blocker}</li>
                    ))}
                  </ul>
                )}
                {buildPreflight.sources.length > 0 && (
                  <ol className="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-base p-2">
                    {buildPreflight.sources.map((source) => {
                      const matchingScan = scans.find(
                        (scan) =>
                          scan.id === source.scanId &&
                          scan.pageNo === source.sheetNumber &&
                          scan.version === source.version,
                      );
                      return (
                        <li
                          key={source.scanId}
                          className="flex flex-wrap items-center justify-between gap-2 border-b border-base py-1.5 last:border-b-0"
                        >
                          <span className="min-w-0 flex-1 text-xs">
                            <span className="font-semibold">
                              Output {source.outputPage} · Sheet {source.sheetNumber} · v{source.version}
                            </span>
                            <span className="muted ml-1">
                              {source.sourceVariant} · {source.filename}
                              {source.hasSavedOcrText ? ' · saved OCR' : ' · no saved OCR'}
                            </span>
                            {source.blocker && (
                              <span className="mt-0.5 block text-[var(--rr-danger)]">
                                {source.blocker}
                              </span>
                            )}
                          </span>
                          <span className="flex items-center gap-2">
                            <span className={source.sourceBytesAvailable ? 'text-emerald-700 dark:text-emerald-300' : 'text-[var(--rr-danger)]'}>
                              {source.sourceBytesAvailable ? 'Bytes available' : 'Blocked'}
                            </span>
                            {matchingScan && (
                              <button
                                type="button"
                                className="focus-ring rounded px-1.5 py-1 font-semibold underline underline-offset-2"
                                onClick={() => setLightboxId(matchingScan.id)}
                                aria-label={`Open Studio sheet ${source.sheetNumber}, version ${source.version}`}
                              >
                                Open page
                              </button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
                <p className="muted text-[11px]">
                  This snapshot is advisory. The build reselects approved pages and rechecks current
                  bytes, source order and size limits; it can still fail if the workspace changes.
                </p>
              </div>
            ) : null}
          </section>
        )}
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
  onRetry,
  retryDisabled = false,
}: {
  number: number;
  title: string;
  state: string;
  detail: string;
  current: boolean;
  complete?: boolean;
  onRetry?: () => void;
  retryDisabled?: boolean;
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
          {onRetry && (
            <Button
              size="sm"
              variant="secondary"
              className="mt-2"
              onClick={onRetry}
              disabled={retryDisabled}
            >
              Retry import status
            </Button>
          )}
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
