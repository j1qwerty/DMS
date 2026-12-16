import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowsOut,
  Copy,
  DownloadSimple,
  MagnifyingGlass,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  TextAa,
  X,
} from '@phosphor-icons/react';
import { pdfjs, Document, Page } from 'react-pdf';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfDerivativeProvenance } from '../../types';
import { useFlash, useQuery, useService, useSession } from '../../hooks/useService';
import { usePageKeys } from '../../hooks/usePageKeys';
import { useDocumentOcrRun } from '../../hooks/useDocumentOcrRun';
import { Button } from '../ui/Button';
import { PageStepper } from './PageStepper';
import { DocumentOcrRunStatus, OcrRunStatus } from './OcrRunStatus';
import { useReaderWidth } from '../../hooks/useReaderWidth';
import {
  copyPageText,
  matchPageText,
  PageTextCache,
  readPageTexts,
  type PageTextRead,
} from '../../lib/pageTextTasks';
import { cn } from '../../lib/utils';
import { RECENT_PROFILE, recentScope } from '../../lib/recent';
import {
  documentOcrDraftKey,
  readDocumentOcrDraft,
  removeDocumentOcrDraft,
  writeDocumentOcrDraft,
  type DocumentOcrDraft,
} from '../../lib/documentOcrDraft';
import type { DocumentOcrSnapshot } from '../../services/contracts';

const EMPTY_OCR: DocumentOcrSnapshot = { pages: {}, correctedPages: [], revision: 0 };

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const PDF_OPTIONS = {
  cMapUrl: '/cmaps/',
  standardFontDataUrl: '/standard_fonts/',
  wasmUrl: '/wasm/',
  verbosity: 0,
} as const;

function isPdfFile(name: string, mime?: string): boolean {
  if (mime) {
    if (mime.includes('pdf')) return true;
    if (mime.startsWith('image/')) return false;
  }
  const ext = name.split('.').pop()?.toLowerCase();
  return ext !== 'png' && ext !== 'jpg' && ext !== 'jpeg' && ext !== 'gif' && ext !== 'webp';
}

interface SearchHit {
  page: number;
  source: 'PDF text' | 'OCR text' | 'PDF + OCR';
  snippet: string;
}

interface OcrEditTarget extends DocumentOcrDraft {
  draftKey: string | null;
}

interface OcrConflict {
  latest: DocumentOcrSnapshot;
}

function snippetAround(text: string, needle: string, radius = 60): string {
  const index = text.toLowerCase().indexOf(needle);
  if (index < 0) return text.slice(0, radius * 2).trim();
  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + needle.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

export function PageOcrViewer({
  docKey,
  load,
  filename,
  meta,
  attachment,
  builtPdfSnapshot = false,
  snapshotProvenance,
  sourceScanStudioHref,
  ocrTabHref,
  fullPreviewHref,
  editMode = false,
  canEdit = false,
  headerActions,
  reviewNote,
  mobileViewKey = 'reader',
  pageNumber,
  onNavigatePage,
  showOcr,
  onToggleOcr,
}: {
  docKey: string;
  load: () => Promise<Blob>;
  filename: string;
  meta?: ReactNode;
  attachment?: { fileId: string; id: string };
  builtPdfSnapshot?: boolean;
  snapshotProvenance?: PdfDerivativeProvenance;
  sourceScanStudioHref?: (scanId: string) => string;
  ocrTabHref?: string;
  fullPreviewHref?: string;
  editMode?: boolean;
  canEdit?: boolean;
  headerActions?: ReactNode;
  reviewNote?: string;
  /** Lets mobile pane choice reset when the routed reader tab changes. */
  mobileViewKey?: string;
  pageNumber: number;
  onNavigatePage: (page: number) => void;
  showOcr: boolean;
  onToggleOcr?: (open: boolean) => void;
}) {
  const service = useService();
  const { success, danger } = useFlash();
  const { user } = useSession();
  const accountId = user?.id;
  const accountName = user?.userName;
  const recentsScope = useMemo(
    () =>
      recentScope(
        accountId !== undefined && accountName !== undefined
          ? { id: accountId, userName: accountName }
          : null,
        RECENT_PROFILE,
      ),
    [accountId, accountName],
  );

  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [numPages, setNumPages] = useState(0);
  const currentPage = Math.min(pageNumber, Math.max(1, numPages));
  const pageProvenance =
    builtPdfSnapshot &&
    snapshotProvenance?.schemaVersion === 1 &&
    snapshotProvenance.sourceKind === 'approved_scan_pages'
      ? snapshotProvenance.pages.find((page) => page.outputPage === currentPage)
      : undefined;
  const sourceScanId =
    typeof pageProvenance?.scanId === 'string' && pageProvenance.scanId.trim()
      ? pageProvenance.scanId.trim()
      : typeof pageProvenance?.scanId === 'number' &&
          Number.isSafeInteger(pageProvenance.scanId) &&
          pageProvenance.scanId > 0
        ? String(pageProvenance.scanId)
        : undefined;
  const snapshotSourceHref = sourceScanId ? sourceScanStudioHref?.(sourceScanId) : undefined;
  const draftKey = documentOcrDraftKey(
    recentsScope,
    attachment?.fileId ?? '',
    attachment?.id ?? '',
    currentPage,
  );
  const [scale, setScale] = useState(1);
  const [isPdf, setIsPdf] = useState(true);

  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<{
    term: string;
    hits: SearchHit[];
    extractionFailures: number;
  } | null>(null);
  const [searchProgress, setSearchProgress] = useState<{
    request: number;
    docKey: string;
    completed: number;
    total: number;
  } | null>(null);
  const searchRequest = useRef(0);
  const pageTabRef = useRef<HTMLButtonElement>(null);
  const textTabRef = useRef<HTMLButtonElement>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<OcrEditTarget | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<OcrConflict | null>(null);
  const [confirmCloseOcr, setConfirmCloseOcr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copyProgress, setCopyProgress] = useState<{
    request: number;
    docKey: string;
    completed: number;
    total: number;
    extractionFailures: number;
  } | null>(null);
  const copyRequest = useRef(0);
  const [, refreshDraft] = useReducer((version: number) => version + 1, 0);
  const recoverableDraft = readDocumentOcrDraft(draftKey);
  const ocrRun = useDocumentOcrRun(attachment);
  const [mobilePaneChoice, setMobilePaneChoice] = useState<{
    view: string;
    pane: 'page' | 'text';
  } | null>(null);
  const mobilePane =
    mobilePaneChoice?.view === mobileViewKey ? mobilePaneChoice.pane : showOcr ? 'text' : 'page';
  const needsOcr = !!attachment && (showOcr || searchOpen);
  const {
    data: loadedDocOcr,
    loading: ocrLoading,
    error: ocrError,
    reload: reloadOcr,
  } = useQuery<DocumentOcrSnapshot | null>(
    () =>
      attachment && needsOcr
        ? service.files.documentOcrSnapshot(attachment.fileId, attachment.id)
        : Promise.resolve(null),
    [attachment?.fileId, attachment?.id, needsOcr],
    null,
    needsOcr ? ['digitization'] : [],
    attachment ? [attachment.id, attachment.fileId] : undefined,
  );
  const snapshotReady = loadedDocOcr !== null;
  const docOcr = loadedDocOcr ?? EMPTY_OCR;
  const resultRevision = ocrRun.job?.resultRevision;
  useEffect(() => {
    if (!needsOcr || resultRevision === null || resultRevision === undefined) return;
    const refresh = window.setTimeout(reloadOcr, 0);
    return () => window.clearTimeout(refresh);
  }, [needsOcr, resultRevision, reloadOcr]);

  const editIsDirty =
    editTarget !== null && editingText !== null && editingText !== editTarget.baseText;
  const liveConflictSnapshot =
    editTarget &&
    editIsDirty &&
    attachment &&
    attachment.fileId === editTarget.fileId &&
    attachment.id === editTarget.documentId &&
    loadedDocOcr &&
    loadedDocOcr.revision > editTarget.expectedRevision
      ? loadedDocOcr
      : null;
  const conflictSnapshot =
    conflict &&
    (!liveConflictSnapshot || conflict.latest.revision >= liveConflictSnapshot.revision)
      ? conflict.latest
      : liveConflictSnapshot ?? conflict?.latest ?? null;
  const visibleConflict = conflictSnapshot ? { latest: conflictSnapshot } : null;
  useEffect(() => {
    if (!editTarget || editingText === null) return;
    if (editingText === editTarget.baseText) {
      removeDocumentOcrDraft(editTarget.draftKey);
      return;
    }
    writeDocumentOcrDraft(editTarget.draftKey, { ...editTarget, text: editingText });
  }, [editTarget, editingText]);

  useEffect(() => {
    if (!editIsDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [editIsDirty]);

  const canvasRef = useRef<HTMLDivElement>(null);
  const fitWidth = useReaderWidth(canvasRef, !failed);
  useEffect(() => {
    canvasRef.current?.scrollTo(0, 0);
  }, [currentPage]);

  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const textCache = useRef(new PageTextCache());
  const textCacheGeneration = useRef(0);

  // Blob lifecycle: one object URL per docKey, revoked on change/unmount.
  useEffect(() => {
    let live = true;
    let created: string | null = null;
    textCacheGeneration.current += 1;
    textCache.current.clear();
    pdfRef.current = null;
    load()
      .then((blob) => {
        if (!live) return;
        const pdf = isPdfFile(filename, blob.type);
        setIsPdf(pdf);
        created = URL.createObjectURL(
          blob.type ? blob : new Blob([blob], { type: pdf ? 'application/pdf' : 'image/jpeg' }),
        );
        setUrl(created);
        if (!pdf) {
          setNumPages(1);
        }
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      textCacheGeneration.current += 1;
      searchRequest.current += 1;
      copyRequest.current += 1;
      if (created) URL.revokeObjectURL(created);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docKey, filename, loadRevision]);

  const pdfTextReadOf = useCallback(
    async (pageNo: number, isCurrent?: () => boolean): Promise<PageTextRead> => {
      const cached = textCache.current.get(pageNo);
      if (cached !== undefined) return { text: cached, extractionFailed: false };
      const pdf = pdfRef.current;
      if (!pdf || pageNo < 1 || pageNo > pdf.numPages)
        return { text: '', extractionFailed: false };
      const cacheGeneration = textCacheGeneration.current;
      try {
        const page = await pdf.getPage(pageNo);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? `${item.str}${item.hasEOL ? '\n' : ' '}` : ''))
          .join('')
          .trim();
        if (
          cacheGeneration === textCacheGeneration.current &&
          (!isCurrent || isCurrent())
        ) {
          textCache.current.set(pageNo, text);
        }
        return { text, extractionFailed: false };
      } catch {
        return { text: '', extractionFailed: true };
      }
    },
    [],
  );
  const pdfTextOf = useCallback(
    async (pageNo: number, isCurrent?: () => boolean) =>
      (await pdfTextReadOf(pageNo, isCurrent)).text,
    [pdfTextReadOf],
  );

  const { data: embedded } = useQuery(
    async () => ({ page: currentPage, text: showOcr ? await pdfTextOf(currentPage) : '' }),
    [currentPage, numPages, showOcr, pdfTextOf],
    { page: 0, text: '' },
  );
  const savedText = docOcr.pages[currentPage];
  const correctedPage = docOcr.correctedPages.includes(currentPage);
  const hasSavedText = Object.prototype.hasOwnProperty.call(docOcr.pages, currentPage);
  const pageText = correctedPage
    ? (savedText ?? '')
    : savedText !== undefined
      ? savedText
      : embedded.page === currentPage
        ? embedded.text
        : '';
  const goToPage = (page: number) => {
    const next = Math.max(1, Math.min(numPages, page));
    if (next !== currentPage) onNavigatePage(next);
  };
  const stepPage = (delta: number) => goToPage(currentPage + delta);
  usePageKeys(stepPage, numPages > 1 && editingText === null && !saving);

  const beginEdit = () => {
    if (!attachment || !snapshotReady || ocrLoading || ocrError) return;
    const key = documentOcrDraftKey(recentsScope, attachment.fileId, attachment.id, currentPage);
    setEditTarget({
      fileId: attachment.fileId,
      documentId: attachment.id,
      pageNo: currentPage,
      text: pageText,
      baseText: pageText,
      expectedRevision: docOcr.revision,
      draftKey: key,
    });
    setEditingText(pageText);
    setSaveError(null);
    setConflict(null);
  };

  const recoverDraft = () => {
    if (!recoverableDraft || !draftKey || !attachment) return;
    if (
      recoverableDraft.fileId !== attachment.fileId ||
      recoverableDraft.documentId !== attachment.id ||
      recoverableDraft.pageNo !== currentPage
    ) {
      removeDocumentOcrDraft(draftKey);
      return;
    }
    setEditTarget({ ...recoverableDraft, draftKey });
    setEditingText(recoverableDraft.text);
    setSaveError(null);
    setConflict(recoverableDraft.expectedRevision === docOcr.revision ? null : { latest: docOcr });
  };

  const discardEdit = () => {
    if (editIsDirty && !window.confirm('Discard this unsaved OCR correction?')) return;
    removeDocumentOcrDraft(editTarget?.draftKey ?? draftKey);
    setEditingText(null);
    setEditTarget(null);
    setSaveError(null);
    setConflict(null);
    refreshDraft();
  };

  const discardStoredDraft = () => {
    removeDocumentOcrDraft(draftKey);
    refreshDraft();
  };

  const requestCloseOcr = () => {
    if (editIsDirty) {
      setConfirmCloseOcr(true);
      return;
    }
    setMobilePaneChoice({ view: mobileViewKey, pane: 'page' });
    onToggleOcr?.(false);
  };

  const closeOcrKeepingDraft = () => {
    if (editTarget && editingText !== null && editIsDirty) {
      // Persist synchronously before closing the pane so a quick route/source
      // change cannot race the effect that normally writes session storage.
      writeDocumentOcrDraft(editTarget.draftKey, { ...editTarget, text: editingText });
    }
    setConfirmCloseOcr(false);
    setEditingText(null);
    setEditTarget(null);
    setSaveError(null);
    setConflict(null);
    setMobilePaneChoice({ view: mobileViewKey, pane: 'page' });
    refreshDraft();
    onToggleOcr?.(false);
  };

  const closeOcrDiscardingDraft = () => {
    removeDocumentOcrDraft(editTarget?.draftKey ?? draftKey);
    setConfirmCloseOcr(false);
    setEditingText(null);
    setEditTarget(null);
    setSaveError(null);
    setConflict(null);
    setMobilePaneChoice({ view: mobileViewKey, pane: 'page' });
    refreshDraft();
    onToggleOcr?.(false);
  };

  const saveCorrection = async () => {
    if (!editTarget || editingText === null) return;
    setSaving(true);
    try {
      const result = await service.files.saveDocumentOcr(
        editTarget.fileId,
        editTarget.documentId,
        editTarget.pageNo,
        editingText,
        editTarget.expectedRevision,
      );
      if (!result.ok) {
        setSaveError(result.error);
        if (result.field === 'expectedRevision') {
          try {
            const latest = await service.files.documentOcrSnapshot(
              editTarget.fileId,
              editTarget.documentId,
            );
            setConflict({ latest });
          } catch {
            setSaveError(
              `${result.error} The latest saved text could not be loaded; retry to review it.`,
            );
          }
        }
        return;
      }
      removeDocumentOcrDraft(editTarget.draftKey);
      reloadOcr();
      setEditingText(null);
      setEditTarget(null);
      setSaveError(null);
      setConflict(null);
      refreshDraft();
      success(`OCR text saved for page ${editTarget.pageNo}.`);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Could not save the OCR correction.');
    } finally {
      setSaving(false);
    }
  };

  const reloadLatestCorrection = () => {
    if (!editTarget || !visibleConflict) return;
    const latest = visibleConflict.latest;
    const latestText = latest.correctedPages.includes(editTarget.pageNo)
      ? (latest.pages[editTarget.pageNo] ?? '')
      : (latest.pages[editTarget.pageNo] ??
        (embedded.page === editTarget.pageNo ? embedded.text : ''));
    setEditingText(latestText);
    setEditTarget((current) =>
      current
        ? {
            ...current,
            baseText: latestText,
            expectedRevision: latest.revision,
          }
        : current,
    );
    setConflict(null);
    setSaveError(null);
  };

  const copyAll = async () => {
    const request = ++copyRequest.current;
    setCopyProgress({ request, docKey, completed: 0, total: numPages, extractionFailures: 0 });
    try {
      const pages: string[] = [];
      let extractionFailures = 0;
      const completed = await readPageTexts(
        numPages,
        async (page) => {
          const saved = docOcr.pages[page];
          const corrected = docOcr.correctedPages.includes(page);
          const pdfText =
            !corrected && saved === undefined
              ? await pdfTextReadOf(page, () => copyRequest.current === request)
              : { text: '', extractionFailed: false };
          const result = copyPageText(saved, corrected, pdfText);
          if (result.extractionFailed && copyRequest.current === request) {
            extractionFailures += 1;
            setCopyProgress({
              request,
              docKey,
              completed: page - 1,
              total: numPages,
              extractionFailures,
            });
          }
          return result.text;
        },
        () => copyRequest.current === request,
        (page, text) => {
          if (text.length > 0) pages.push(`Page ${page}\n${text}`);
        },
        (completed, total) =>
          setCopyProgress({ request, docKey, completed, total, extractionFailures }),
      );
      if (!completed || copyRequest.current !== request) return;
      if (pages.length > 0) {
        const partialNotice =
          extractionFailures > 0
            ? `Text copied from available pages; PDF text extraction failed on ${extractionFailures} page(s).`
            : 'Text copied.';
        const blockedNotice =
          extractionFailures > 0
            ? `The browser blocked clipboard access. PDF text extraction also failed on ${extractionFailures} page(s).`
            : 'The browser blocked clipboard access.';
        await copyText(pages.join('\n\n'), partialNotice, blockedNotice);
      } else if (extractionFailures > 0) {
        danger(
          `No text was available to copy. PDF text extraction failed on ${extractionFailures} page(s).`,
        );
      } else danger('No text is available to copy.');
    } finally {
      if (copyRequest.current === request) setCopyProgress(null);
    }
  };

  const cancelCopyAll = () => {
    copyRequest.current += 1;
    setCopyProgress(null);
  };

  const resetSearch = () => {
    searchRequest.current += 1;
    setResults(null);
    setSearchProgress(null);
    setSearching(false);
  };

  const runSearch = async () => {
    const term = query.trim();
    const needle = term.normalize('NFC').toLowerCase();
    if (!needle || numPages === 0 || ocrLoading) return;
    const request = ++searchRequest.current;
    setResults(null);
    setSearching(true);
    setSearchProgress({ request, docKey, completed: 0, total: numPages });
    const hits: SearchHit[] = [];
    let extractionFailures = 0;

    try {
      for (let page = 1; page <= numPages; page += 1) {
        if (searchRequest.current !== request) return;
        const ocrText = (docOcr.pages[page] ?? '').normalize('NFC');
        const pdfRead = await pdfTextReadOf(page, () => searchRequest.current === request);
        if (searchRequest.current !== request) return;
        const match = matchPageText(ocrText, pdfRead, needle);
        const { inOcr, inPdf } = match;
        if (match.extractionFailed) extractionFailures += 1;
        if (inOcr || inPdf) {
          hits.push({
            page,
            source: inOcr && inPdf ? 'PDF + OCR' : inOcr ? 'OCR text' : 'PDF text',
            snippet: snippetAround(inOcr ? ocrText : pdfRead.text, needle),
          });
        }
        setSearchProgress({ request, docKey, completed: page, total: numPages });
      }
      if (searchRequest.current !== request) return;
      setResults({ term, hits, extractionFailures });
    } finally {
      if (searchRequest.current === request) {
        setSearching(false);
        setSearchProgress(null);
      }
    }
  };

  const cancelSearch = () => {
    searchRequest.current += 1;
    setSearching(false);
    setSearchProgress(null);
    setResults(null);
  };

  const copyText = async (
    text: string,
    successMessage = 'Text copied.',
    blockedMessage = 'The browser blocked clipboard access.',
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      success(successMessage);
    } catch {
      danger(blockedMessage);
    }
  };

  const zoom = (delta: number) =>
    setScale((current) => Math.min(2.5, Math.max(0.5, Math.round((current + delta) * 10) / 10)));

  const moveMobilePane = (event: KeyboardEvent<HTMLButtonElement>, pane: 'page' | 'text') => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    setMobilePaneChoice({ view: mobileViewKey, pane });
    (pane === 'page' ? pageTabRef : textTabRef).current?.focus();
  };

  const actionClass =
    'focus-ring inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold hover:bg-[var(--rr-surface-2)]';
  const zoomClass =
    'focus-ring grid size-9 place-items-center hover:bg-[var(--rr-surface-2)] disabled:opacity-40';
  const activeCopyProgress = copyProgress?.docKey === docKey ? copyProgress : null;
  const activeSearchProgress = searchProgress?.docKey === docKey ? searchProgress : null;

  return (
    <section
      aria-label="Document reader"
      className="min-w-0 overflow-hidden rounded-xl border border-base bg-[var(--rr-surface)]"
    >
      <header className="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold" title={filename}>
            {filename}
          </h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">{meta}</div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">{headerActions}</div>
      </header>
      {reviewNote && (
        <p className="border-t border-base px-4 py-2 text-xs leading-5">
          <span className="font-semibold">Review note</span>{' '}
          <span className="muted">{reviewNote}</span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-y border-base bg-[var(--rr-bg)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <PageStepper
            page={currentPage}
            total={numPages}
            disabled={editingText !== null}
            onChange={goToPage}
          />
          <div
            role="group"
            aria-label="Zoom"
            className="flex h-9 items-center rounded-lg border border-base bg-[var(--rr-surface)]"
          >
            <button
              type="button"
              className={zoomClass}
              onClick={() => zoom(-0.1)}
              aria-label="Zoom out"
              disabled={!numPages || scale <= 0.5}
            >
              <MagnifyingGlassMinus size={16} />
            </button>
            <button
              type="button"
              className="focus-ring h-full min-w-11 border-x border-base px-1 text-xs font-semibold tabular-nums"
              title="Reset to fit width"
              aria-label="Reset zoom to fit width"
              onClick={() => setScale(1)}
            >
              {scale === 1 ? 'Fit' : `${Math.round(scale * 100)}%`}
            </button>
            <button
              type="button"
              className={zoomClass}
              onClick={() => zoom(0.1)}
              aria-label="Zoom in"
              disabled={!numPages || scale >= 2.5}
            >
              <MagnifyingGlassPlus size={16} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            className={cn(actionClass, searchOpen && 'bg-accent-soft text-accent')}
            aria-expanded={searchOpen}
            aria-controls="reader-search"
            onClick={() => {
              setSearchOpen(!searchOpen);
              if (searchOpen) resetSearch();
            }}
          >
            <MagnifyingGlass size={16} /> Find
          </button>
          {onToggleOcr && (
            <button
              type="button"
              className={cn(actionClass, showOcr && 'bg-accent-soft text-accent')}
              aria-pressed={showOcr}
              onClick={() => {
                const next = !showOcr;
                if (next) {
                  setMobilePaneChoice({ view: mobileViewKey, pane: 'text' });
                  onToggleOcr(true);
                } else {
                  requestCloseOcr();
                }
              }}
            >
              <TextAa size={16} /> Page text
            </button>
          )}
          {fullPreviewHref && (
            <Link to={fullPreviewHref} className={actionClass}>
              <ArrowsOut size={16} /> Full page
            </Link>
          )}
          {url && (
            <a href={url} download={filename} className={actionClass}>
              <DownloadSimple size={16} /> Download
            </a>
          )}
        </div>
      </div>

      {searchOpen && (
        <div id="reader-search" className="border-b border-base px-4 py-3">
          <form
            className="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void runSearch();
            }}
          >
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                resetSearch();
              }}
              type="search"
              placeholder="Search this version…"
              aria-label="Search PDF and OCR text"
              className="focus-ring h-9 min-w-0 flex-1 rounded-lg border border-base bg-[var(--rr-bg)] px-3 text-sm outline-none"
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={!query.trim() || !numPages || ocrLoading || searching}
            >
              {searching ? 'Searching…' : 'Find'}
            </Button>
          </form>
          {docOcr.correctedPages.length > 0 && (
            <p className="muted mt-2 text-xs leading-5">
              Find searches saved OCR and the original PDF text. A deliberate blank correction
              changes displayed and copied OCR, but matching text embedded in the PDF can still
              appear in these results.
            </p>
          )}
          {ocrError && (
            <p role="status" className="muted mt-2 text-xs">
              Saved OCR could not be refreshed; PDF text search is reported separately.
            </p>
          )}
          {(searching || results) && (
            <p role="status" className="muted mt-2 text-xs">
              {searching
                ? `Searching page ${Math.min(
                    (activeSearchProgress?.completed ?? 0) + 1,
                    numPages,
                  )} of ${numPages}…`
                : results &&
                  (results.extractionFailures > 0
                    ? results.hits.length === 0
                      ? `No matches in readable text for “${results.term}”; PDF text extraction failed on ${results.extractionFailures} page(s).`
                      : `${results.hits.length} matching page(s); PDF text extraction failed on ${results.extractionFailures} page(s).`
                    : results.hits.length === 0
                      ? `No matches for “${results.term}”.`
                      : `${results.hits.length} matching pages`)}
            </p>
          )}
          {searching && (
            <Button type="button" size="sm" variant="ghost" onClick={cancelSearch}>
              Cancel Find
            </Button>
          )}
          {results && results.hits.length > 0 && (
            <ul className="mt-2 max-h-44 divide-y divide-[var(--rr-border)] overflow-y-auto rounded-lg border border-base">
              {results.hits.map((hit) => (
                <li key={hit.page}>
                  <button
                    type="button"
                    onClick={() => goToPage(hit.page)}
                    disabled={editingText !== null}
                    className={cn(
                      'focus-ring block w-full px-3 py-2 text-left hover:bg-[var(--rr-surface-2)]',
                      hit.page === currentPage && 'bg-accent-soft',
                    )}
                  >
                    <span className="text-xs font-semibold">Page {hit.page}</span>
                    <span className="muted ml-2 text-xs">{hit.source}</span>
                    {hit.snippet && (
                      <span className="muted mt-0.5 block truncate text-xs">{hit.snippet}</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {showOcr && (
        <div
          role="tablist"
          aria-label="Reader panels"
          className="flex border-b border-base bg-[var(--rr-bg)] px-3 lg:hidden"
        >
          <button
            ref={pageTabRef}
            id="reader-page-tab"
            type="button"
            role="tab"
            aria-selected={mobilePane === 'page'}
            aria-controls="reader-page-panel"
            tabIndex={mobilePane === 'page' ? 0 : -1}
            onKeyDown={(event) => moveMobilePane(event, 'text')}
            onClick={() => setMobilePaneChoice({ view: mobileViewKey, pane: 'page' })}
            className={cn(
              'focus-ring min-h-10 flex-1 border-b-2 px-3 text-sm font-semibold',
              mobilePane === 'page'
                ? 'border-[var(--rr-accent)] text-[var(--rr-text)]'
                : 'border-transparent text-[var(--rr-muted)]',
            )}
          >
            Page
          </button>
          <button
            ref={textTabRef}
            id="reader-text-tab"
            type="button"
            role="tab"
            aria-selected={mobilePane === 'text'}
            aria-controls="reader-text-panel"
            tabIndex={mobilePane === 'text' ? 0 : -1}
            onKeyDown={(event) => moveMobilePane(event, 'page')}
            onClick={() => setMobilePaneChoice({ view: mobileViewKey, pane: 'text' })}
            className={cn(
              'focus-ring min-h-10 flex-1 border-b-2 px-3 text-sm font-semibold',
              mobilePane === 'text'
                ? 'border-[var(--rr-accent)] text-[var(--rr-text)]'
                : 'border-transparent text-[var(--rr-muted)]',
            )}
          >
            OCR text
          </button>
        </div>
      )}

      {showOcr && ocrRun.supported && (
        <div className="border-b border-base bg-[var(--rr-bg)] px-3 py-2.5 sm:px-4">
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--rr-muted)]">
                OCR activity · this attachment
              </p>
              {ocrRun.loading && !ocrRun.job ? (
                <OcrRunStatus label="Checking the latest OCR run…" active />
              ) : ocrRun.job ? (
                <DocumentOcrRunStatus job={ocrRun.job} submitting={ocrRun.submitting} />
              ) : ocrRun.submitting ? (
                <DocumentOcrRunStatus job={null} submitting />
              ) : (
                <p className="muted text-xs">No OCR run recorded for this attachment yet.</p>
              )}
            </div>
            {editMode && canEdit && attachment && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="w-full shrink-0 sm:w-auto"
                disabled={
                  ocrRun.loading || ocrRun.error !== null || ocrRun.active || ocrRun.submitting
                }
                onClick={() => void ocrRun.start()}
              >
                {ocrRun.job?.pagesFailed && ocrRun.job.pagesFailed > 0 &&
                (ocrRun.job.status === 'Completed' || ocrRun.job.status === 'Failed')
                  ? 'Retry OCR'
                  : 'Re-run document OCR'}
              </Button>
            )}
          </div>
          {ocrRun.submitError && <OcrRunStatus label={ocrRun.submitError} error />}
          {ocrRun.error && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="muted text-xs" role="status">
                Could not refresh OCR status.
              </p>
              <Button size="sm" variant="ghost" onClick={ocrRun.reload}>
                Refresh status
              </Button>
            </div>
          )}
        </div>
      )}

      <div
        className={cn(
          'grid min-w-0',
          showOcr &&
            'lg:h-[max(25rem,calc(100dvh-16rem))] lg:grid-cols-[minmax(0,1fr)_minmax(19rem,36%)]',
        )}
      >
        <div
          id="reader-page-panel"
          role="tabpanel"
          aria-labelledby={showOcr ? 'reader-page-tab' : undefined}
          aria-label={!showOcr ? 'Document page' : undefined}
          className={cn(
            'min-w-0 min-h-[420px] lg:min-h-[540px]',
            showOcr && 'lg:h-full lg:min-h-0',
            showOcr && mobilePane !== 'page' && 'hidden lg:block',
          )}
        >
          <div
            ref={canvasRef}
            className="h-full min-h-[420px] min-w-0 overflow-auto bg-[var(--rr-surface-2)] p-3 sm:p-4 lg:min-h-0"
          >
            {failed ? (
              <div className="grid min-h-64 place-items-center p-6 text-center">
                <div>
                  <p className="text-sm font-semibold">This document cannot be previewed.</p>
                  {url ? (
                    <p className="muted mt-1 text-xs">
                      Download the original to open it on your device.
                    </p>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-3"
                      onClick={() => {
                        setFailed(false);
                        setLoadRevision((value) => value + 1);
                      }}
                    >
                      Retry preview
                    </Button>
                  )}
                </div>
              </div>
            ) : !url ? (
              <div className="mx-auto grid h-72 w-full max-w-sm animate-pulse place-items-center rounded-xl bg-[var(--rr-bg)] text-xs muted">
                Loading document…
              </div>
            ) : !isPdf ? (
              <img
                src={url}
                alt={filename}
                onError={() => setFailed(true)}
                style={{ width: fitWidth ? fitWidth * scale : undefined }}
                className="mx-auto block max-w-none rounded-sm shadow-sm"
              />
            ) : (
              // react-pdf 11 suspends by default while it loads a document.
              // The boundary must be HERE, next to the reader: without it the
              // suspension bubbles to the app-shell Suspense in App.tsx, which
              // unmounts the whole shell into its "Loading…" fallback and, on
              // reveal, reconnects every effect in the tree. PageOcrViewer's
              // blob effect is among them, so it re-fetched the document,
              // created a NEW object URL, and react-pdf — keyed on the file —
              // suspended again: the entire page kept "refreshing" in a loop.
              <Suspense
                fallback={
                  <div className="mx-auto grid h-72 w-full max-w-sm animate-pulse place-items-center rounded-xl bg-[var(--rr-bg)] text-xs muted">
                    Loading document…
                  </div>
                }
              >
                <Document
                  file={url}
                  className="mx-auto w-max"
                  options={PDF_OPTIONS}
                  onLoadSuccess={(pdf) => {
                    pdfRef.current = pdf;
                    setNumPages(pdf.numPages);
                  }}
                  onLoadError={() => setFailed(true)}
                  loading={
                    <div className="mx-auto grid h-72 w-full max-w-sm place-items-center rounded-xl bg-[var(--rr-bg)] text-xs muted">
                      Loading document…
                    </div>
                  }
                  error={
                    <div className="grid h-72 place-items-center p-6 text-center text-xs muted">
                      This PDF could not be rendered. Try downloading it.
                    </div>
                  }
                >
                  <Page
                    pageNumber={currentPage}
                    width={fitWidth || undefined}
                    scale={scale}
                    renderTextLayer={false}
                    renderAnnotationLayer={false}
                    className="mx-auto shadow-sm"
                    loading={
                      <div className="h-[600px] w-[440px] animate-pulse rounded bg-[var(--rr-bg)]" />
                    }
                  />
                </Document>
              </Suspense>
            )}
          </div>
        </div>

        {showOcr && (
          <section
            id="reader-text-panel"
            role="tabpanel"
            aria-labelledby="reader-text-tab"
            aria-label="Saved OCR text and actions"
            className={cn(
              'flex max-h-[48dvh] min-h-[12rem] min-w-0 flex-col overflow-hidden border-t border-base lg:h-full lg:max-h-none lg:min-h-0 lg:border-l lg:border-t-0',
              mobilePane !== 'text' && 'hidden lg:flex',
            )}
          >
            {builtPdfSnapshot && (
              <div
                role="note"
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-base bg-[var(--rr-bg)] px-3 py-2.5"
              >
                <p className="muted text-xs leading-5">
                  Build-time text snapshot · this page’s embedded text reflects the scan text when
                  this PDF was built.
                </p>
                {snapshotSourceHref && (
                  <Link
                    to={snapshotSourceHref}
                    className="focus-ring shrink-0 rounded font-semibold text-accent hover:underline"
                  >
                    Open source scan in Studio
                  </Link>
                )}
              </div>
            )}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-base px-3 py-2.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <TextAa size={14} className="text-accent" />
                {correctedPage ? 'Corrected OCR' : hasSavedText ? 'Saved OCR' : 'PDF text'} · page{' '}
                {currentPage}
              </p>
              <div className="flex flex-wrap items-center gap-1">
                {pageText.length > 0 && (!attachment || snapshotReady) && (
                  <button
                    type="button"
                    onClick={() => void copyText(pageText)}
                    className="focus-ring rounded p-1 text-[var(--rr-muted)] hover:text-accent"
                    aria-label="Copy this page's OCR text"
                  >
                    <Copy size={13} />
                  </button>
                )}
                {editMode && canEdit && attachment && editingText === null && !recoverableDraft && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!numPages || ocrLoading || !snapshotReady || Boolean(ocrError)}
                    onClick={beginEdit}
                  >
                    Edit text
                  </Button>
                )}
                {onToggleOcr && (
                  <button
                    type="button"
                    onClick={requestCloseOcr}
                    disabled={saving}
                    className="focus-ring rounded p-1 text-[var(--rr-muted)] hover:text-[var(--rr-text)]"
                    aria-label="Close OCR panel"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            </div>
            {confirmCloseOcr && editIsDirty && (
              <div
                role="alert"
                aria-labelledby="ocr-close-warning-title"
                className="mx-3 mt-3 rounded-lg border border-[color-mix(in_srgb,var(--rr-warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--rr-warning)_8%,transparent)] p-3"
              >
                <p id="ocr-close-warning-title" className="text-xs font-semibold">
                  This OCR correction has unsaved changes.
                </p>
                <p className="muted mt-1 text-xs leading-5">
                  Keep it in this browser tab to recover later, discard it, or return to editing.
                </p>
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <Button size="sm" variant="ghost" disabled={saving} onClick={() => setConfirmCloseOcr(false)}>
                    Keep editing
                  </Button>
                  <Button size="sm" variant="ghost" disabled={saving} onClick={closeOcrDiscardingDraft}>
                    Discard and close
                  </Button>
                  <Button size="sm" variant="secondary" disabled={saving} onClick={closeOcrKeepingDraft}>
                    Keep draft and close
                  </Button>
                </div>
              </div>
            )}
            {attachment && !ocrRun.supported && (
              <div
                role="status"
                className="mx-3 mt-3 rounded-lg border border-base bg-[var(--rr-bg)] p-3 text-xs"
              >
                <p className="font-semibold">OCR recognition requires the API.</p>
                <p className="muted mt-1 leading-5">
                  Local demo mode can show saved OCR and PDF text, but it cannot run attachment OCR
                  or track its job.
                </p>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {editMode &&
                editingText === null &&
                numPages > 0 &&
                snapshotReady &&
                recoverableDraft &&
                recoverableDraft.fileId === attachment?.fileId &&
                recoverableDraft.documentId === attachment?.id &&
                recoverableDraft.pageNo === currentPage && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-base bg-[var(--rr-bg)] p-3">
                    <p className="muted text-xs">
                      An unsaved correction for page {recoverableDraft.pageNo} is saved in this tab.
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
              {editMode && editingText === null && (
                <div className="mb-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={
                      !numPages ||
                      ocrLoading ||
                      (!!attachment && !snapshotReady) ||
                      activeCopyProgress !== null
                    }
                    onClick={() => void copyAll()}
                  >
                    {activeCopyProgress
                      ? `Copying text · ${activeCopyProgress.completed}/${activeCopyProgress.total}`
                      : 'Copy all text'}
                  </Button>
                  {activeCopyProgress && (
                    <>
                      <p role="status" className="self-center text-xs muted">
                        Reading page{' '}
                        {Math.min(activeCopyProgress.completed + 1, activeCopyProgress.total)} of{' '}
                        {activeCopyProgress.total}
                        {activeCopyProgress.extractionFailures > 0 &&
                          ` · ${activeCopyProgress.extractionFailures} PDF page(s) unreadable`}
                      </p>
                      <Button type="button" size="sm" variant="ghost" onClick={cancelCopyAll}>
                        Cancel copy
                      </Button>
                    </>
                  )}
                </div>
              )}
              {editingText !== null ? (
                <div className="space-y-2">
                  <p className="muted text-xs">
                    Editing page {editTarget?.pageNo ?? currentPage} from this attachment version.
                  </p>
                  <textarea
                    value={editingText}
                    onChange={(event) => setEditingText(event.target.value)}
                    disabled={saving}
                    rows={14}
                    className="focus-ring w-full rounded-lg border border-base bg-[var(--rr-bg)] p-3 text-sm leading-6"
                    aria-label={`OCR text of page ${editTarget?.pageNo ?? currentPage}`}
                  />
                  {saveError && (
                    <p role="alert" className="text-xs text-[var(--rr-danger)]">
                      {saveError}
                    </p>
                  )}
                  {visibleConflict && editTarget && (
                    <div
                      role="alert"
                      className="space-y-2 rounded-lg border border-[color-mix(in_srgb,var(--rr-danger)_40%,transparent)] bg-[color-mix(in_srgb,var(--rr-danger)_8%,transparent)] p-3"
                    >
                      <p className="text-xs font-semibold text-[var(--rr-danger)]">
                        Saved OCR changed after you began editing. Your draft is still here and was
                        not saved.
                      </p>
                      <p className="muted text-xs">
                        Latest saved OCR
                        {visibleConflict.latest.correctedPages.includes(editTarget.pageNo)
                          ? ' correction'
                          : ''}
                        :
                      </p>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-[var(--rr-bg)] p-2 text-xs leading-5">
                        {Object.prototype.hasOwnProperty.call(
                          visibleConflict.latest.pages,
                          editTarget.pageNo,
                        )
                          ? visibleConflict.latest.pages[editTarget.pageNo] === ''
                            ? '(saved blank)'
                            : visibleConflict.latest.pages[editTarget.pageNo]
                          : visibleConflict.latest.correctedPages.includes(editTarget.pageNo)
                            ? '(saved blank)'
                            : '(no saved OCR text for this page)'}
                      </pre>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void copyText(editingText)}
                        >
                          Copy my draft
                        </Button>
                        <Button size="sm" variant="ghost" onClick={reloadLatestCorrection}>
                          Reload latest text
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            const latestText = visibleConflict.latest.pages[editTarget.pageNo] ?? '';
                            setEditTarget((current) =>
                              current
                                ? {
                                    ...current,
                                    baseText: latestText,
                                    expectedRevision: visibleConflict.latest.revision,
                                  }
                                : current,
                            );
                            setConflict(null);
                            setSaveError(null);
                          }}
                        >
                          Keep my draft and continue
                        </Button>
                      </div>
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" disabled={saving} onClick={discardEdit}>
                      Discard draft
                    </Button>
                    <Button
                      size="sm"
                      disabled={saving || visibleConflict !== null}
                      onClick={() => void saveCorrection()}
                    >
                      {saving ? 'Saving…' : 'Save correction'}
                    </Button>
                  </div>
                </div>
              ) : pageText.length > 0 ? (
                <p className="whitespace-pre-wrap break-words text-sm leading-6">{pageText}</p>
              ) : (
                <div className="muted space-y-2 py-6 text-center text-xs leading-5">
                  <p>
                    {ocrLoading
                      ? 'Loading saved OCR…'
                      : ocrError
                        ? 'Could not load saved OCR.'
                        : correctedPage && (!savedText || savedText.length === 0)
                          ? 'A saved correction deliberately leaves this page blank.'
                          : savedText === ''
                            ? 'The saved OCR text for this page is blank.'
                            : 'No text available for this page.'}
                  </p>
                  {ocrTabHref && (
                    <Link
                      to={ocrTabHref}
                      className="focus-ring inline-block font-semibold text-accent"
                    >
                      Open the OCR tab
                    </Link>
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </section>
  );
}
