import { useState, useEffect, useMemo, useCallback, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowsLeftRight,
  CheckCircle,
  ClockCounterClockwise,
  FileText,
  Info as InfoIcon,
  MapPin,
  MapPinPlus,
  MapTrifold,
  PencilSimple,
  Printer,
  TextAa as TextAaIcon,
  Trash,
  UploadSimple,
  UserCircle,
} from '@phosphor-icons/react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Field, SelectInput, TextInput } from '../components/ui/Field';
import { StatusBadge } from '../components/ui/Flash';
import { BarcodeSymbol } from '../components/BarcodeSymbol';
import { ShelfView } from '../components/ShelfView';
import { DocumentViewer } from '../components/files/DocumentViewer';
import { PageOcrViewer } from '../components/files/PageOcrViewer';
import {
  DocumentVersionActions,
  DocumentVersionRail,
} from '../components/files/DocumentVersionRail';
import { RowMenu, menuItemClass } from '../components/files/RowMenu';
import { OcrPanel } from '../components/files/OcrPanel';
import { CompressModal } from '../components/files/CompressModal';
import {
  DeleteFileModal,
  MoveFileModal,
  UploadFileModal,
  UploadMapModal,
} from '../components/files/FileActionModals';
import { ScanStudioPage } from './ScanStudioPage';
import {
  documentVersionKey,
  documentVersionSourceLabel,
  getStudioDraft,
  type UnifiedDocumentVersion,
} from '../lib/studioDraft';
import { useFlash, useQuery, useService, useSession } from '../hooks/useService';
import { useFeatures } from '../lib/features';
import { buildPayload } from '../lib/barcode';
import { pushRecentFile, recentScope, RECENT_PROFILE } from '../lib/recent';
import { describePageCount, formatDocumentSize } from '../lib/document';
import { cn } from '../lib/utils';
import type {
  DocumentDerivative,
  IssueRecord,
  MapUpload,
  MovementEvent,
  RecordFile,
  RecordFileDocument,
  Room,
} from '../types';
import type { CompressionTarget, Page } from '../services/contracts';

const EMPTY_ROOMS: Room[] = [];
const EMPTY_MOVEMENTS: MovementEvent[] = [];
const EMPTY_DOCS: RecordFileDocument[] = [];
const EMPTY_MAPS: MapUpload[] = [];
const EMPTY_ISSUE_PAGE: Page<IssueRecord> = { items: [], total: 0, page: 1, pageSize: 1 };

type Dialog = 'upload' | 'mapUpload' | 'move' | 'deleteFile' | null;
type TabKey = 'preview' | 'scan' | 'details' | 'ocr' | 'studio' | 'map';

/** One pending destructive action, confirmed through the shared dialog. */
type PendingRemoval =
  | { kind: 'document'; doc: RecordFileDocument }
  | { kind: 'derivative'; derivative: DocumentDerivative }
  | { kind: 'map'; map: MapUpload };

export function FileDetailPage() {
  const { fileId = '' } = useParams();
  return <FileRecord key={fileId} fileId={fileId} />;
}

function FileRecord({ fileId }: { fileId: string }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const service = useService();
  const { allowed, user } = useSession();
  const { barcode, recordRoom, maps: mapsEnabled } = useFeatures();
  const { success, danger } = useFlash();

  const tab: TabKey = pathname.endsWith('/preview')
    ? 'preview'
    : pathname.endsWith('/studio')
      ? 'studio'
      : pathname.endsWith('/map')
        ? 'map'
        : pathname.endsWith('/details')
          ? 'details'
          : pathname.endsWith('/ocr')
            ? 'ocr'
            : 'scan';

  const canEdit = allowed('files.edit');
  const canStudio = allowed('studio.use');
  const canRelocate = canEdit && recordRoom;
  const canUploadDocument = allowed('digitization.upload');
  const canUploadMap = canEdit || allowed('digitization.upload');
  const canCompress = allowed('digitization.upload');
  // The API gates every document-version delete on files.edit (destructive
  // admin action); the UI follows the same rule instead of its own role check.
  const canDeleteScan = canEdit;
  const canDeleteDeliverable = canStudio;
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

  const [dialog, setDialog] = useState<Dialog>(null);
  const [removal, setRemoval] = useState<PendingRemoval | null>(null);
  const [removalBusy, setRemovalBusy] = useState(false);
  const [shelfId, setShelfId] = useState('');
  const [position, setPosition] = useState(1);
  const [reason, setReason] = useState('');
  const [eOfficeDraft, setEOfficeDraft] = useState<string | null>(null);
  const [savingEOffice, setSavingEOffice] = useState(false);
  const [compressing, setCompressing] = useState<CompressionTarget | null>(null);
  const ocrOpen = params.get('text') === '1';
  const reading = tab === 'scan' || tab === 'ocr' || tab === 'preview';
  const detailing = tab === 'details';

  const setOcrOpen = (open: boolean) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (open) next.set('text', '1');
        else next.delete('text');
        return next;
      },
      { replace: true },
    );

  const {
    data: file,
    loading: loadingFile,
    error: fileError,
    reload: reloadFile,
  } = useQuery(
    () => service.files.get(fileId),
    [fileId],
    null as RecordFile | null,
    ['files'],
    [fileId],
  );

  const { data: rooms } = useQuery(
    () => (recordRoom && detailing ? service.locations.listRooms() : Promise.resolve(EMPTY_ROOMS)),
    [recordRoom, detailing],
    EMPTY_ROOMS,
  );

  const {
    data: docs,
    loading: docsLoading,
    error: docError,
    reload: reloadDocs,
  } = useQuery(
    () => (reading ? service.files.listDocuments(fileId) : Promise.resolve(EMPTY_DOCS)),
    [fileId, reading],
    EMPTY_DOCS,
    ['files'],
  );

  const {
    data: deliverables,
    loading: buildsLoading,
    error: buildError,
    reload: reloadDeliverables,
  } = useQuery(
    () => (reading ? service.digitization.listPdfs(fileId) : Promise.resolve([])),
    [fileId, reading],
    [] as DocumentDerivative[],
    ['digitization'],
    [fileId],
  );

  const {
    data: scanPages,
    loading: scanPagesLoading,
    error: scanPagesError,
    reload: reloadScanPages,
  } = useQuery(
    () => (tab === 'ocr' ? service.digitization.list(fileId) : Promise.resolve([])),
    [fileId, tab === 'ocr'],
    [] as Awaited<ReturnType<typeof service.digitization.list>>,
    ['digitization'],
    [fileId],
  );

  const selectWorkspaceScan = useCallback(
    (scanId: string) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.set('v', 'workspace');
          next.set('page', scanId);
          next.delete('p');
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  const hasRequestedWorkspacePage = params.has('page');
  const requestedWorkspacePage = params.get('page');
  useEffect(() => {
    if (
      tab !== 'ocr' ||
      !hasRequestedWorkspacePage ||
      scanPagesLoading ||
      scanPagesError ||
      scanPages.length === 0 ||
      scanPages.some((page) => page.id === requestedWorkspacePage)
    )
      return;
    selectWorkspaceScan(scanPages[0].id);
  }, [
    tab,
    hasRequestedWorkspacePage,
    requestedWorkspacePage,
    scanPagesLoading,
    scanPagesError,
    scanPages,
    selectWorkspaceScan,
  ]);

  const fileBarcode = file?.fileBarcode ?? '';
  const { data: maps, reload: reloadMaps } = useQuery(
    async () =>
      mapsEnabled && tab === 'map' && fileBarcode
        ? [...(await service.uploads.maps({ fileBarcode }))].sort(
            (a, b) => a.pageNo - b.pageNo || b.version - a.version,
          )
        : EMPTY_MAPS,
    [fileBarcode, mapsEnabled, tab === 'map'],
    EMPTY_MAPS,
  );

  const { data: movements, reload: reloadMovements } = useQuery(
    () =>
      detailing ? service.movements.list({ fileId, limit: 50 }) : Promise.resolve(EMPTY_MOVEMENTS),
    [fileId, detailing],
    EMPTY_MOVEMENTS,
  );

  const { data: openIssues } = useQuery(
    () =>
      detailing && file?.holder
        ? service.issues.list({ fileId, open: true, pageSize: 1 })
        : Promise.resolve(EMPTY_ISSUE_PAGE),
    [fileId, detailing, file?.holder],
    EMPTY_ISSUE_PAGE,
  );
  const openIssue = openIssues.items[0];

  useEffect(() => {
    if (!file) return;
    pushRecentFile(
      {
        id: file.id,
        ref: barcode ? file.fileBarcode : file.fileNumber,
        subject: file.subject,
        status: file.status,
      },
      recentsScope,
    );
  }, [file, barcode, recentsScope]);

  if (!file) {
    return (
      <EmptyState
        title={
          loadingFile
            ? 'Opening document…'
            : fileError
              ? 'Could not open this document'
              : 'File not found'
        }
        description={
          loadingFile
            ? 'Loading registry record.'
            : fileError || 'That file is not in the registry any more.'
        }
        action={
          loadingFile ? undefined : (
            <Link to="/files" className="focus-ring text-sm font-semibold text-accent">
              Back to documents
            </Link>
          )
        }
      />
    );
  }

  const allVersions: UnifiedDocumentVersion[] = [
    ...docs.map((doc) => ({
      id: doc.id,
      source: 'document' as const,
      filename: doc.filename,
      versionLabel: `v${doc.version}`,
      updatedAt: doc.uploadedAt,
      pageCount: doc.pageCount,
      sizeBytes: doc.sizeBytes,
      status: 'Approved' as const,
      rawDoc: doc,
    })),
    ...deliverables.map((deriv) => ({
      id: deriv.id,
      source: 'derivative' as const,
      filename: deriv.filename,
      versionLabel: `Build ${deriv.id}`,
      updatedAt: deriv.createdAt,
      pageCount: deriv.pageCount,
      sizeBytes: deriv.sizeBytes,
      status: (deriv.status === 'Approved'
        ? 'Approved'
        : deriv.status === 'Rejected'
          ? 'Rejected'
          : 'Pending approval') as UnifiedDocumentVersion['status'],
      reviewNote: deriv.reviewNote,
      reviewedBy: deriv.reviewedBy,
      rawDeriv: deriv,
    })),
  ].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const picked = params.get('v');
  const exactVersion = allVersions.find((version) => documentVersionKey(version) === picked);
  const legacyVersionMatches = allVersions.filter((version) => version.id === picked);
  const explicitVersion =
    exactVersion ?? (legacyVersionMatches.length === 1 ? legacyVersionMatches[0] : undefined);
  const versionsLoading = docsLoading || buildsLoading;
  const versionsError = docError || buildError;
  const unresolvedPickedSource =
    !!picked && picked !== 'workspace' && !explicitVersion && !versionsLoading && !versionsError;
  const selectedVersion =
    explicitVersion ??
    (picked && picked !== 'workspace' && versionsLoading
      ? undefined
      : allVersions.find((version) => version.status === 'Approved'));
  const fallbackVersionLabel = selectedVersion
    ? `${documentVersionSourceLabel(selectedVersion)} · ${selectedVersion.filename} · ${selectedVersion.versionLabel}`
    : 'no available source';
  const sourceFallbackNotice = unresolvedPickedSource
    ? legacyVersionMatches.length > 1
      ? selectedVersion
        ? `This source identifier matches multiple versions. Showing ${fallbackVersionLabel}; choose the intended source.`
        : 'This source identifier matches multiple versions. Choose the intended source to review it.'
      : selectedVersion
        ? `This source is no longer available. Showing ${fallbackVersionLabel}; choose another source.`
        : allVersions.length > 0
          ? 'This source is no longer available. Choose an available version to review it.'
          : 'This source is no longer available, and no replacement PDF is currently attached.'
    : null;
  const selectedMap =
    maps.find((row) => row.id === picked) ?? maps.find((row) => row.hasDocument) ?? maps[0];

  const pick = (id: string) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.set('v', id);
        if (id === 'workspace') {
          next.delete('p');
        } else {
          const targetVersion = allVersions.find((version) => documentVersionKey(version) === id);
          if (
            typeof targetVersion?.pageCount === 'number' &&
            Number.isInteger(targetVersion.pageCount) &&
            targetVersion.pageCount > 0 &&
            pageNumber > targetVersion.pageCount
          ) {
            next.delete('p');
          }
          next.delete('page');
        }
        return next;
      },
      { replace: true },
    );

  const clearVersion = (key: string, oldId: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (next.get('v') === key || next.get('v') === oldId) {
          next.delete('v');
          next.delete('p');
        }
        return next;
      },
      { replace: true },
    );

  const doneAction = (msg: string) => {
    setDialog(null);
    success(msg);
    reloadFile();
    reloadDocs();
    reloadMaps();
    reloadDeliverables();
  };

  // One shared confirmation dialog for every destructive action on this page:
  // stored scan version, built deliverable, map version. The API blocks
  // deletes it must refuse and its reasons surface as a toast.
  const confirmRemoval = async () => {
    if (!removal) return;
    setRemovalBusy(true);
    try {
      if (removal.kind === 'document') {
        const result = await service.files.deleteDocument(fileId, removal.doc.id);
        if (result.ok) {
          success(`Deleted ${removal.doc.filename} v${removal.doc.version}.`);
          clearVersion(`document:${removal.doc.id}`, removal.doc.id);
          setRemoval(null);
          reloadFile();
          reloadDocs();
        } else {
          danger(result.error);
        }
      } else if (removal.kind === 'derivative') {
        const result = await service.digitization.removePdf(removal.derivative.id, fileId);
        if (result.ok) {
          success(`Deleted build ${removal.derivative.filename}.`);
          clearVersion(`derivative:${removal.derivative.id}`, removal.derivative.id);
          setRemoval(null);
          reloadDeliverables();
        } else {
          danger(result.error);
        }
      } else {
        const result = await service.uploads.removeMap(removal.map.id);
        if (result.ok) {
          success(`Deleted map ${removal.map.filename} (page ${removal.map.pageNo}).`);
          if (params.get('v') === removal.map.id) setParams({}, { replace: true });
          setRemoval(null);
          reloadMaps();
        } else {
          danger(result.error);
        }
      }
    } finally {
      setRemovalBusy(false);
    }
  };

  const removalCopy = (() => {
    if (!removal) return { title: '', description: '' };
    if (removal.kind === 'document') {
      return {
        title: 'Delete this scan version?',
        description: `${removal.doc.filename} (version ${removal.doc.version}) will be removed permanently. Earlier versions stay; this cannot be undone.`,
      };
    }
    if (removal.kind === 'derivative') {
      return {
        title: 'Delete this deliverable build?',
        description: `${removal.derivative.filename} (${removal.derivative.status.toLowerCase()}, ${removal.derivative.pageCount} page(s)) will be removed permanently. The scan pages it was built from stay untouched.`,
      };
    }
    return {
      title: 'Delete this map version?',
      description: `${removal.map.filename} (page ${removal.map.pageNo}, version ${removal.map.version}) will be removed permanently. This cannot be undone.`,
    };
  })();

  const room = rooms.find((item) => item.id === file.roomId);
  const unit =
    room?.storageUnits.find((item) => item.id === file.almirahId) ?? room?.storageUnits[0];
  const section = room?.sections.find((item) => item.id === file.sectionId);

  const shelfOptions = rooms.flatMap((item) =>
    item.sections.flatMap((sec) =>
      item.storageUnits
        .filter((u) => u.sectionId === sec.id)
        .flatMap((u) =>
          u.shelves
            .filter((shelf) => shelf.status === 'Active')
            .map((shelf) => ({
              id: shelf.id,
              label: `${item.code} / ${sec.name} / ${u.code} / ${shelf.code}`,
            })),
        ),
    ),
  );

  const saveEOfficeReference = async () => {
    if (!file) return;
    setSavingEOffice(true);
    try {
      const result = await service.files.updateEOfficeReference(
        file.id,
        eOfficeDraft ?? file.eOfficeReference ?? '',
      );
      if (!result.ok) {
        danger(result.error);
        return;
      }
      setEOfficeDraft(result.value.eOfficeReference ?? '');
      success(
        result.value.eOfficeReference ? 'E-office reference saved.' : 'E-office reference cleared.',
      );
      reloadFile();
    } finally {
      setSavingEOffice(false);
    }
  };

  const relocate = async () => {
    const result = await service.files.relocate(file.id, shelfId, position, reason);
    if (!result.ok) {
      danger(result.error);
      return;
    }
    success(
      barcode
        ? `Relocated to ${result.value.location}. Identity ${result.value.fileBarcode} is unchanged.`
        : `Relocated to ${result.value.location}.`,
    );
    setShelfId('');
    setReason('');
    reloadFile();
    reloadMovements();
  };

  const base = `/files/${file.id}`;
  const selectedKey = selectedVersion ? documentVersionKey(selectedVersion) : '';
  const defaultVersion = allVersions.find((version) => version.status === 'Approved');
  const defaultVersionKey = defaultVersion ? documentVersionKey(defaultVersion) : undefined;
  const pageParam = Number(params.get('p'));
  const pageNumber = Number.isSafeInteger(pageParam) && pageParam > 1 ? pageParam : 1;
  const setPageNumber = (page: number) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (selectedKey) next.set('v', selectedKey);
        if (page > 1) next.set('p', String(page));
        else next.delete('p');
        return next;
      },
      { replace: true },
    );
  const versionHref = (destination: string, withText = false) => {
    const next = new URLSearchParams();
    const workspacePageId = params.get('page');
    if (destination === 'ocr' && workspacePageId) {
      next.set('v', 'workspace');
      next.set('page', workspacePageId);
    } else if (selectedKey) {
      next.set('v', selectedKey);
    }
    if (!workspacePageId && pageNumber > 1) next.set('p', String(pageNumber));
    if (withText) next.set('text', '1');
    if (destination === 'preview' && tab === 'ocr') next.set('from', 'ocr');
    const query = next.toString();
    return `${base}/${destination}${query ? `?${query}` : ''}`;
  };
  const readerReturnHref = () => {
    const destination = tab === 'ocr' ? 'ocr' : 'scan';
    const next = new URLSearchParams();
    const workspacePageId = params.get('page');
    if (tab === 'ocr' && (picked === 'workspace' || workspacePageId)) {
      next.set('v', 'workspace');
      if (workspacePageId) next.set('page', workspacePageId);
    } else {
      if (selectedKey) next.set('v', selectedKey);
      if (pageNumber > 1) next.set('p', String(pageNumber));
      if (tab === 'scan' && ocrOpen) next.set('text', '1');
    }
    const query = next.toString();
    return `${base}/${destination}${query ? `?${query}` : ''}`;
  };
  const canSeeWorkspace = tab === 'ocr' && scanPages.length > 0;
  const workspaceSelected =
    canSeeWorkspace &&
    (picked === 'workspace' ||
      (!picked && !selectedVersion && allVersions.length === 0) ||
      !!params.get('page'));
  const studioTabParams = new URLSearchParams({ return: readerReturnHref() });
  const workspacePageId = params.get('page');
  if (tab === 'ocr' && workspaceSelected && workspacePageId) {
    studioTabParams.set('page', workspacePageId);
  }
  const studioTabHref = `${base}/studio?${studioTabParams.toString()}`;
  const versionSelect = (
    <div className="min-w-0">
      <label className="flex min-w-0 flex-col items-stretch gap-1.5 text-xs font-semibold sm:flex-row sm:items-center sm:gap-2">
        <span className="muted shrink-0">Source and version</span>
        <select
          aria-label="Document source and version"
          value={workspaceSelected ? 'workspace' : selectedKey}
          onChange={(event) => pick(event.target.value)}
          className="focus-ring h-9 w-full min-w-0 rounded-lg border border-base bg-[var(--rr-bg)] px-2.5 text-xs outline-none sm:w-auto sm:max-w-64"
        >
          {!selectedKey && !workspaceSelected && (
            <option value="" disabled>
              Select a version to review
            </option>
          )}
          {allVersions.map((version) => (
            <option key={documentVersionKey(version)} value={documentVersionKey(version)}>
              {documentVersionSourceLabel(version)} · {version.filename} · {version.versionLabel}
            </option>
          ))}
          {canSeeWorkspace && (
            <option value="workspace">Studio workspace · individual scans</option>
          )}
        </select>
      </label>
      {sourceFallbackNotice && (
        <p role="status" className="muted mt-1 max-w-80 text-xs leading-4">
          {sourceFallbackNotice}
        </p>
      )}
    </div>
  );

  const selectedWorkspaceScan = scanPages.find((page) => page.id === workspacePageId);
  const studioReaderParams = new URLSearchParams({ return: readerReturnHref() });
  if (workspaceSelected && workspacePageId) {
    studioReaderParams.set('page', workspacePageId);
  } else if (selectedKey) {
    studioReaderParams.set('source', selectedKey);
  }
  const returnToStudioHref = `${base}/studio?${studioReaderParams.toString()}`;
  const readerViewLink = (destination: 'scan' | 'preview' | 'ocr', label: string) => {
    const isActive =
      (destination === 'scan' && tab === 'scan') ||
      (destination === 'preview' && tab === 'preview') ||
      (destination === 'ocr' && tab === 'ocr');
    return (
      <Link
        key={destination}
        to={versionHref(destination)}
        aria-current={isActive ? 'page' : undefined}
        className={cn(
          'focus-ring inline-flex min-h-9 items-center rounded-lg px-3 text-xs font-semibold',
          isActive
            ? 'bg-[var(--rr-accent-fill)] text-white'
            : 'text-[var(--rr-muted)] hover:bg-[var(--rr-surface-2)] hover:text-[var(--rr-text)]',
        )}
      >
        {label}
      </Link>
    );
  };
  const readerContext = (
    <div className="grid min-w-0 gap-2 rounded-xl border border-base bg-[var(--rr-surface)] px-3 py-2.5 sm:gap-3 sm:px-4">
      <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
        <div className="grid min-w-0 gap-2 sm:flex sm:items-center sm:gap-4">
          <div className="min-w-0">{versionSelect}</div>
          <p
            className="muted min-w-0 border-t border-base pt-2 text-xs leading-5 sm:border-t-0 sm:pt-0"
            aria-live="polite"
          >
            <span className="block">
              Record{' '}
              <span className="font-semibold text-[var(--rr-text)]">
                {barcode ? file.fileBarcode : file.fileNumber}
              </span>
            </span>
            <span className="block pt-0.5">
              {workspaceSelected
                ? selectedWorkspaceScan
                  ? `Studio scan #${selectedWorkspaceScan.id} · v${selectedWorkspaceScan.version} · sheet ${selectedWorkspaceScan.pageNo}`
                  : 'Studio workspace · select a scan to set the page location'
                : selectedVersion
                  ? `${documentVersionSourceLabel(selectedVersion)} · ${selectedVersion.filename} · ${selectedVersion.versionLabel} · page ${pageNumber}`
                  : 'Choose a source to set the reader location'}
            </span>
          </p>
        </div>
        {canStudio && (
          <Link
            to={returnToStudioHref}
            className="focus-ring inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 text-xs font-semibold text-accent hover:bg-[var(--rr-surface-2)]"
          >
            Return to Studio
          </Link>
        )}
      </div>
      <nav
        aria-label="Reader views"
        className="flex min-w-0 flex-wrap gap-1 border-t border-base pt-2"
      >
        {readerViewLink('scan', 'Document')}
        {readerViewLink('preview', 'Full page')}
        {readerViewLink('ocr', 'Page text')}
      </nav>
    </div>
  );

  const actionsFor = (version: UnifiedDocumentVersion) => {
    const { rawDoc, rawDeriv } = version;
    const studioParams = new URLSearchParams({
      source: documentVersionKey(version),
      return: readerReturnHref(),
    });
    return {
      studioHref: canStudio
        ? `${base}/studio?${studioParams.toString()}`
        : undefined,
      onCompress: canCompress
        ? () => setCompressing({ fileId: file.id, source: version.source, id: version.id })
        : undefined,
      onDelete:
        rawDoc && canDeleteScan
          ? () => setRemoval({ kind: 'document', doc: rawDoc })
          : rawDeriv && canDeleteDeliverable
            ? () => setRemoval({ kind: 'derivative', derivative: rawDeriv })
            : undefined,
    };
  };

  const renderVersion = (version: UnifiedDocumentVersion) => (
    <PageOcrViewer
      key={`${file.id}/${documentVersionKey(version)}`}
      docKey={documentVersionKey(version)}
      load={() =>
        version.source === 'document'
          ? service.files.documentBlob(file.id, version.id)
          : service.digitization.pdfBlob(version.id)
      }
      filename={version.filename}
      attachment={version.source === 'document' ? { fileId: file.id, id: version.id } : undefined}
      builtPdfSnapshot={version.source === 'derivative'}
      snapshotProvenance={version.source === 'derivative' ? version.rawDeriv?.provenance : undefined}
      sourceScanStudioHref={
        canStudio && version.source === 'derivative' && version.rawDeriv?.provenance
          ? (scanId) => {
              const studioParams = new URLSearchParams({ page: scanId, return: readerReturnHref() });
              return `${base}/studio?${studioParams.toString()}`;
            }
          : undefined
      }
      pageNumber={pageNumber}
      onNavigatePage={setPageNumber}
      mobileViewKey={tab}
      headerActions={
        <>
          {tab !== 'preview' && (
            <DocumentVersionActions filename={version.filename} {...actionsFor(version)} />
          )}
        </>
      }
      meta={
        <>
          <span className="muted text-xs">
            {[
              version.source === 'document' ? 'Uploaded PDF' : 'Studio PDF',
              version.versionLabel,
              version.pageCount ? describePageCount(version.pageCount) : '',
              version.sizeBytes ? formatDocumentSize(version.sizeBytes) : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {version.source === 'derivative' && version.status !== 'Approved' && (
            <Badge tone={version.status === 'Rejected' ? 'danger' : 'warning'}>
              {version.status}
            </Badge>
          )}
          {version.rawDeriv?.compressedFrom && (
            <span className="muted text-xs">
              Compressed from {version.rawDeriv.compressedFrom}
              {version.rawDeriv.savedPercent === undefined
                ? ''
                : ` · ${version.rawDeriv.savedPercent}% smaller`}
            </span>
          )}
          {version.source === 'derivative' && (
            <span className="muted text-xs">Any embedded text is a build-time snapshot</span>
          )}
        </>
      }
      reviewNote={version.reviewNote}
      showOcr={ocrOpen || tab === 'ocr'}
      onToggleOcr={tab === 'ocr' ? undefined : setOcrOpen}
      canEdit={canUploadDocument}
      editMode={tab === 'ocr'}
      ocrTabHref={tab === 'ocr' ? undefined : versionHref('ocr')}
      fullPreviewHref={
        tab === 'preview' ? undefined : versionHref('preview', ocrOpen || tab === 'ocr')
      }
    />
  );

  const draft = canStudio ? getStudioDraft(file.id) : null;
  const uploadPdf = canUploadDocument && (
    <Button size="sm" onClick={() => setDialog('upload')} icon={<UploadSimple size={16} />}>
      Upload PDF
    </Button>
  );
  const noVersion = (
    <EmptyState
      title={
        versionsLoading
          ? 'Loading PDF versions…'
          : versionsError
            ? 'Could not load PDF versions'
            : sourceFallbackNotice
              ? 'Requested source unavailable'
              : allVersions.length > 0
                ? 'No approved PDF source selected'
                : 'No PDF attached'
      }
      description={
        sourceFallbackNotice ??
        (versionsLoading
          ? 'Opening the document history.'
          : versionsError ||
            (allVersions.length > 0
              ? 'Available versions are rejected or awaiting approval. Choose a version to inspect it intentionally.'
              : 'Upload a complete PDF, or add individual pages in Studio.')
        )
      }
      action={
        versionsError ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              reloadDocs();
              reloadDeliverables();
            }}
          >
            Retry
          </Button>
        ) : !versionsLoading ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {(allVersions.length > 0 || sourceFallbackNotice) && tab !== 'scan' && versionSelect}
            {tab !== 'preview' && uploadPdf}
          </div>
        ) : undefined
      }
    />
  );

  if (tab === 'preview') {
    const fromStudio = params.get('from') === 'studio' && canStudio;
    const fromOcr = params.get('from') === 'ocr';
    const backHref = fromStudio
      ? `${base}/studio`
      : versionHref(fromOcr ? 'ocr' : 'scan', !fromOcr && ocrOpen);
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            className="focus-ring rounded text-sm font-semibold text-accent"
            to={fromStudio ? returnToStudioHref : backHref}
          >
            {fromStudio ? '← Back to Studio' : fromOcr ? '← Back to OCR' : '← Back to document'}
          </Link>
          <span className="muted text-xs">{file.fileNumber}</span>
        </div>
        {readerContext}
        {selectedVersion ? renderVersion(selectedVersion) : noVersion}
      </div>
    );
  }

  // Segmented tab control: one glanceable row, active tab filled, counts on
  // the tabs that have them.
  const tabLink = (to: string, label: string, IconCmp: typeof FileText, isActive: boolean) => (
    <Link
      to={to}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'focus-ring inline-flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold transition',
        isActive
          ? 'bg-[var(--rr-accent-fill)] text-white shadow-sm'
          : 'text-[var(--rr-muted)] hover:bg-[var(--rr-surface-2)] hover:text-[var(--rr-text)]',
      )}
    >
      <IconCmp size={15} weight={isActive ? 'fill' : 'regular'} />
      {label}
    </Link>
  );

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="mono font-semibold text-accent">{file.fileNumber}</span>
            {file.department && <span className="muted">{file.department}</span>}
            <StatusBadge status={file.status} />
          </div>
          <h1 className="max-w-4xl break-words text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
            {file.subject || file.fileNumber}
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {tab === 'scan' && (selectedVersion || versionsLoading) && uploadPdf}
          <RowMenu label="Record actions">
            {(close) => (
              <>
                {barcode && (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemClass}
                    onClick={() => {
                      close();
                      window.print();
                    }}
                  >
                    <Printer size={16} /> Print label
                  </button>
                )}
                {canRelocate && (
                  <button
                    type="button"
                    role="menuitem"
                    className={menuItemClass}
                    onClick={() => {
                      close();
                      setDialog('move');
                    }}
                  >
                    <ArrowsLeftRight size={16} /> Move file
                  </button>
                )}
                <Link role="menuitem" to="/issue" onClick={close} className={menuItemClass}>
                  <ArrowsLeftRight size={16} /> Issue / return
                </Link>
                {canEdit && (
                  <button
                    type="button"
                    role="menuitem"
                    className={cn(menuItemClass, 'text-[var(--rr-danger)]')}
                    onClick={() => {
                      close();
                      setDialog('deleteFile');
                    }}
                  >
                    <Trash size={16} /> Delete record
                  </button>
                )}
              </>
            )}
          </RowMenu>
        </div>
      </header>

      <nav
        aria-label="Document sections"
        className="no-scrollbar flex gap-1 overflow-x-auto border-b border-base pb-2"
      >
        {tabLink(versionHref('scan', ocrOpen), 'Document', FileText, tab === 'scan')}
        {tabLink(versionHref('ocr'), 'OCR', TextAaIcon, tab === 'ocr')}
        {canStudio && tabLink(studioTabHref, 'Studio', PencilSimple, tab === 'studio')}
        {tabLink(`${base}/details`, 'Details', InfoIcon, tab === 'details')}
        {mapsEnabled && tabLink(`${base}/map`, 'Map', MapTrifold, tab === 'map')}
      </nav>

      {tab === 'scan' &&
        (selectedVersion ? (
          <div className="space-y-3">
            {readerContext}
            <div
              className={cn(
                'grid min-w-0 grid-cols-1 gap-4',
                !ocrOpen && 'lg:grid-cols-[minmax(0,1fr)_300px]',
              )}
            >
              <div className="min-w-0">{renderVersion(selectedVersion)}</div>
              {!ocrOpen && (
                <DocumentVersionRail
                  versions={allVersions}
                  selectedKey={selectedKey}
                  defaultKey={defaultVersionKey}
                  onSelect={pick}
                  actionsFor={actionsFor}
                  draftHref={draft ? `${base}/studio` : undefined}
                />
              )}
            </div>
          </div>
        ) : allVersions.length > 0 && !versionsLoading && !versionsError ? (
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0">{noVersion}</div>
            <DocumentVersionRail
              versions={allVersions}
              selectedKey={selectedKey}
              defaultKey={defaultVersionKey}
              onSelect={pick}
              actionsFor={actionsFor}
              draftHref={draft ? `${base}/studio` : undefined}
              selectionPrompt="No approved PDF is selected. Choose a version to inspect it intentionally."
            />
          </div>
        ) : (
          noVersion
        ))}

      {/* TAB 2: Details (Clean metadata & physical placement — NO redundant preview) */}
      {tab === 'details' && (
        <div className="grid gap-5 xl:grid-cols-[1.1fr_.9fr]">
          <div className="space-y-5">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="font-mono text-sm font-semibold text-accent">
                    {barcode ? file.fileBarcode : file.fileNumber}
                  </p>
                  <p className="muted mt-2 text-xs">
                    {barcode
                      ? 'Permanent identity · immutable for the file lifecycle'
                      : 'File number'}
                  </p>
                </div>
                <StatusBadge status={file.status} />
              </div>
              <div className="mt-6 space-y-6">
                <DetailSection title="Classification">
                  <Info label="File number" value={file.fileNumber} />
                  <Info label="Department" value={file.department} />
                  <Info label="Type" value={file.fileType} />
                  <Info label="Year" value={String(file.year)} />
                  <Info label="Codal life" value={file.codalLife} />
                  <Info label="Last movement" value={file.lastMovement} />
                </DetailSection>
                <DetailSection title="Origin & area">
                  <Info label="Created" value={`${file.createdAt} by ${file.createdBy}`} />
                  <Info
                    label="Area / pincode"
                    value={`${file.area || '—'} / ${file.pincode || '—'}`}
                  />
                  <Info label="Dealer" value={file.dealer || '—'} />
                </DetailSection>
                <DetailSection title="Property">
                  <Info label="Property number" value={file.propertyNo || '—'} />
                  <Info label="Property area" value={file.propertyArea || '—'} />
                </DetailSection>
                <section>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--rr-muted)]">
                    Description
                  </p>
                  <p className="muted mt-3 text-sm leading-7">
                    {file.description || 'No description provided.'}
                  </p>
                </section>
              </div>
              {barcode && (
                <div className="mt-6 rounded-xl bg-[var(--rr-bg)] p-4 text-[var(--rr-text)]">
                  <BarcodeSymbol value={buildPayload('File', file.fileBarcode).value} height={56} />
                </div>
              )}
            </Card>

            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">E-office reference</p>
                  <p className="muted mt-1 text-xs">
                    {file.eOfficeReference?.trim()
                      ? 'This registry record is linked to an e-office file.'
                      : 'No e-office file name or ID has been recorded.'}
                  </p>
                </div>
                <Badge tone={file.eOfficeReference?.trim() ? 'success' : 'neutral'}>
                  {file.eOfficeReference?.trim() ? 'Linked' : 'Not linked'}
                </Badge>
              </div>
              {file.eOfficeReference?.trim() && (
                <p className="mt-3 break-all rounded-lg bg-[var(--rr-bg)] p-3 font-mono text-xs">
                  {file.eOfficeReference}
                </p>
              )}
              {allowed('files.edit') && (
                <div className="mt-4 space-y-3 border-t border-base pt-4">
                  <Field
                    label="E-office file name / ID"
                    htmlFor="eoffice-reference"
                    hint="Optional. Clear the field to remove the link."
                  >
                    <TextInput
                      id="eoffice-reference"
                      value={eOfficeDraft ?? file.eOfficeReference ?? ''}
                      onChange={(event) => setEOfficeDraft(event.target.value)}
                      placeholder="e.g. EOFFICE/REV/2026/00123"
                    />
                  </Field>
                  <div className="flex justify-end">
                    <Button onClick={() => void saveEOfficeReference()} disabled={savingEOffice}>
                      {savingEOffice ? 'Saving…' : 'Save e-office reference'}
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            <Card padding={false} className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-base p-5">
                <ClockCounterClockwise className="text-accent" size={19} />
                <p className="text-sm font-semibold">Location and movement history</p>
              </div>
              {movements.length === 0 ? (
                <p className="muted p-5 text-xs">No recorded movement for this file yet.</p>
              ) : (
                <ol className="divide-y divide-[var(--rr-border)]">
                  {movements.map((event) => (
                    <li key={event.id} className="p-5">
                      <div className="flex items-center justify-between gap-3">
                        <Badge tone="info">{event.kind}</Badge>
                        <span className="muted text-[11px]">
                          {event.at} · {event.actor}
                        </span>
                      </div>
                      <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
                        <div>
                          <p className="muted text-[10px] uppercase tracking-wider">From</p>
                          <p className="mt-0.5 font-semibold">{event.from}</p>
                        </div>
                        <div>
                          <p className="muted text-[10px] uppercase tracking-wider">To</p>
                          <p className="mt-0.5 font-semibold">{event.to}</p>
                        </div>
                      </div>
                      <p className="muted mt-2 text-[11px]">{event.detail}</p>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>

          <div className="space-y-5">
            {recordRoom && (
              <>
                <Card>
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold">Exact physical location</p>
                      <p className="muted mt-1 text-xs">Room → section → almirah → shelf</p>
                    </div>
                    <MapPin className="text-accent" size={19} />
                  </div>
                  <div className="mt-4 rounded-xl bg-accent-soft p-4">
                    <p className="text-sm font-semibold">{file.location || 'Not placed'}</p>
                    {file.shelfId ? (
                      <>
                        <p className="muted mt-2 text-xs">
                          Approximate shelf position · {file.position}% along shelf
                        </p>
                        <div className="mt-3 h-3 overflow-hidden rounded-full bg-[var(--rr-surface)]">
                          <div
                            className="h-full rounded-full bg-[var(--rr-accent)]"
                            style={{ width: `${file.position}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <p className="muted mt-2 text-xs">
                        Not on a shelf yet — pick a shelf below to place it.
                      </p>
                    )}
                    {barcode && (
                      <p className="muted mt-3 font-mono text-[11px]">
                        shelf barcode {file.shelfBarcode || '—'}
                      </p>
                    )}
                  </div>
                  <div className="mt-4 flex gap-2">
                    {file.roomId ? (
                      <Link
                        to={`/rooms/${file.roomId}`}
                        className="focus-ring inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-base bg-[var(--rr-surface)] py-2 text-xs font-semibold hover:bg-[var(--rr-surface-2)]"
                      >
                        <MapPin size={16} /> Open room
                      </Link>
                    ) : (
                      <p className="muted flex-1 text-xs">No room assigned yet.</p>
                    )}
                  </div>
                  {section && (
                    <p className="muted mt-4 border-t border-base pt-4 text-xs leading-6">
                      Section <span className="font-mono font-semibold">{section.name}</span> of
                      room {room?.code}.
                    </p>
                  )}
                </Card>

                {unit && (
                  <Card>
                    <ShelfView unit={unit} activeShelf={file.shelf} />
                  </Card>
                )}
              </>
            )}

            <Card>
              <div className="flex items-center gap-2">
                <UserCircle className="text-accent" size={19} />
                <p className="text-sm font-semibold">Current custodian state</p>
              </div>
              <div className="mt-4 flex items-start gap-3 rounded-xl bg-[var(--rr-bg)] p-4">
                <CheckCircle
                  size={20}
                  className={file.holder ? 'text-[var(--rr-warning)]' : 'text-[var(--rr-success)]'}
                />
                <div>
                  <p className="text-sm font-semibold">{file.holder ?? 'In record room'}</p>
                  {openIssue ? (
                    <p className="muted mt-1 text-xs">
                      Receipt {openIssue.receiptNumber} · due {openIssue.dueAt} ·{' '}
                      {openIssue.purpose}
                    </p>
                  ) : (
                    <p className="muted mt-1 text-xs">
                      Custody changes only through the issue and return desks.
                    </p>
                  )}
                </div>
              </div>
            </Card>

            {canRelocate && (
              <Card>
                <p className="text-sm font-semibold">
                  {file.shelfId ? 'Relocate this file' : 'Place this file on a shelf'}
                </p>
                <div className="mt-4 space-y-4">
                  <Field label="New shelf" htmlFor="relocate-shelf" required>
                    <SelectInput
                      id="relocate-shelf"
                      value={shelfId}
                      onChange={(event) => setShelfId(event.target.value)}
                    >
                      <option value="">Select a shelf</option>
                      {shelfOptions.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </SelectInput>
                  </Field>
                  <Field label="Position on shelf (1–100)" htmlFor="relocate-position">
                    <TextInput
                      id="relocate-position"
                      type="number"
                      min={1}
                      max={100}
                      value={position}
                      onChange={(event) => setPosition(Number(event.target.value))}
                    />
                  </Field>
                  <Field label="Reason" htmlFor="relocate-reason">
                    <TextInput
                      id="relocate-reason"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Shelf mapping reconciled during physical audit"
                    />
                  </Field>
                  <Button className="w-full" onClick={relocate} disabled={!shelfId}>
                    {file.shelfId ? 'Relocate file' : 'Place file'}
                  </Button>
                </div>
              </Card>
            )}
          </div>
        </div>
      )}

      {tab === 'ocr' &&
        (workspaceSelected ? (
          <div className="space-y-3">
            {readerContext}
            <OcrPanel
              fileId={file.id}
              pages={scanPages}
              reload={reloadScanPages}
              selectedScanId={params.get('page') ?? undefined}
              onSelectScan={selectWorkspaceScan}
            />
          </div>
        ) : selectedVersion ? (
          <div className="space-y-3">
            {readerContext}
            {renderVersion(selectedVersion)}
          </div>
        ) : (
          noVersion
        ))}

      {/* TAB 4: Edit in studio */}
      {tab === 'studio' && (
        <div>
          <ScanStudioPage />
        </div>
      )}

      {/* TAB 5: Map (Large format / A0 optimized) */}
      {tab === 'map' && (
        !mapsEnabled ? (
          <Card>
            <EmptyState
              title="Maps are unavailable"
              description="The Maps feature is switched off for this deployment. This file is still available in Documents."
              action={
                <Link
                  to={versionHref('scan')}
                  className="focus-ring rounded-lg border border-base px-3 py-2 text-sm font-semibold"
                >
                  Open document
                </Link>
              }
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          {/* Main Map Viewer */}
          <div className="min-w-0">
            {selectedMap?.hasDocument ? (
              <DocumentViewer
                fill
                docKey={selectedMap.id}
                load={() => service.uploads.mapBlob(selectedMap.id)}
                filename={selectedMap.filename}
                contentType={selectedMap.contentType}
                toolbar={
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold">{selectedMap.filename}</p>
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                        A0 Map
                      </span>
                    </div>
                    <p className="muted text-xs">
                      Page {selectedMap.pageNo} · Version {selectedMap.version} ·{' '}
                      {selectedMap.sizeKb} KB
                    </p>
                  </div>
                }
              />
            ) : (
              <Card>
                <EmptyState
                  title="No map document attached"
                  description="Register or upload an A0 map drawing or copy for this file."
                  action={
                    canUploadMap && (
                      <Button
                        size="sm"
                        onClick={() => setDialog('mapUpload')}
                        icon={<MapPinPlus size={16} />}
                      >
                        Upload map
                      </Button>
                    )
                  }
                />
              </Card>
            )}
          </div>

          {/* Right Sidebar: Map Versions */}
          <div className="space-y-4">
            <Card>
              <div className="mb-3 flex items-center justify-between border-b border-base pb-3">
                <div>
                  <p className="text-sm font-semibold">Map versions</p>
                  <p className="muted text-xs">{maps.length} map row(s)</p>
                </div>
                {canUploadMap && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setDialog('mapUpload')}
                    icon={<MapPinPlus size={15} />}
                  >
                    Upload map
                  </Button>
                )}
              </div>

              {maps.length === 0 ? (
                <p className="muted py-4 text-center text-xs">No maps registered for this file.</p>
              ) : (
                <ul className="divide-y divide-[var(--rr-border)]">
                  {maps.map((m) => {
                    const isSelected = selectedMap?.id === m.id;
                    return (
                      <li
                        key={m.id}
                        className={cn(
                          'rounded-xl p-3 transition',
                          isSelected
                            ? 'bg-accent-soft/40 border border-[var(--rr-accent)]'
                            : 'hover:bg-[var(--rr-surface-2)]',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => pick(m.id)}
                            className="min-w-0 flex-1 text-left focus:outline-none"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold">{m.filename}</span>
                              <StatusBadge status={m.status} />
                            </div>
                            <p className="muted mt-1 text-[11px]">
                              Page {m.pageNo} · v{m.version} · {m.sizeKb} KB
                            </p>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setRemoval({ kind: 'map', map: m })}
                              className="focus-ring rounded p-1 text-[var(--rr-muted)] hover:text-[var(--rr-danger)]"
                              title="Delete this map version"
                              aria-label="Delete this map version"
                            >
                              <Trash size={14} />
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
          </div>
        )
      )}

      {/* Dialog Modals */}
      {dialog === 'move' && (
        <MoveFileModal
          file={file}
          onClose={() => setDialog(null)}
          onDone={(msg) => doneAction(msg)}
        />
      )}
      {dialog === 'upload' && (
        <UploadFileModal
          file={file}
          onClose={() => setDialog(null)}
          onDone={(message, latestUpload) => {
            success(message);
            if (latestUpload) pick(documentVersionKey({ source: 'document', id: latestUpload.id }));
            reloadDocs();
          }}
        />
      )}
      {dialog === 'deleteFile' && (
        <DeleteFileModal
          file={file}
          onClose={() => setDialog(null)}
          onDone={(msg) => {
            setDialog(null);
            success(msg);
            navigate('/files');
          }}
        />
      )}
      <ConfirmDialog
        open={removal !== null}
        title={removalCopy.title}
        description={removalCopy.description}
        busy={removalBusy}
        onCancel={() => setRemoval(null)}
        onConfirm={() => void confirmRemoval()}
      />
      {dialog === 'mapUpload' && (
        <UploadMapModal
          file={file}
          onClose={() => setDialog(null)}
          onDone={(msg) => doneAction(msg)}
        />
      )}
      {compressing && (
        <CompressModal
          target={compressing}
          filename={
            allVersions.find(
              (version) => version.id === compressing.id && version.source === compressing.source,
            )?.filename ?? 'document.pdf'
          }
          onClose={() => setCompressing(null)}
          onDone={(version) => {
            pick(documentVersionKey({ source: 'derivative', id: version.id }));
            reloadDeliverables();
          }}
        />
      )}
    </div>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--rr-muted)]">
        {title}
      </p>
      <div className="mt-3 grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="muted text-[10px] uppercase tracking-[0.12em]">{label}</p>
      <p className="mt-1 text-sm font-semibold">{value}</p>
    </div>
  );
}
