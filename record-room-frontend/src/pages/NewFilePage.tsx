import { useFeatures } from '../lib/features';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Barcode, CheckCircle, MapPin, Sparkle, WarningCircle } from '@phosphor-icons/react';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Field, FormGrid, SelectInput, TextArea, TextInput } from '../components/ui/Field';
import { DepartmentSelect } from '../components/DepartmentSelect';
import { Flash } from '../components/ui/Flash';
import { BarcodeSymbol } from '../components/BarcodeSymbol';
import { useQuery, useService, useSession } from '../hooks/useService';
import { buildPayload } from '../lib/barcode';
import {
  clearAttachmentRecovery,
  readAttachmentRecovery,
  writeAttachmentRecovery,
  MAX_RECOVERABLE_ATTACHMENTS,
  type AttachmentRecoveryItem,
  type AttachmentRecoveryRecord,
} from '../lib/attachmentRecovery';
import { documentAcceptAttribute, formatDocumentSize, validateDocumentFile } from '../lib/document';
import type {
  Area,
  DocumentSize,
  FileCreateInput,
  FileType,
  RecordKind,
  Section,
  Shelf,
  StorageStatus,
  StorageUnit,
} from '../types';

const FILE_TYPES: FileType[] = ['Letter', 'File', 'Register', 'Map', 'Drawing', 'Report'];
const DOCUMENT_SIZES: DocumentSize[] = ['A0', 'A1', 'A2', 'A3', 'A4', 'Other'];
const COAL_LIVES = [
  '10 years',
  '15 years',
  '25 years',
  '30 years',
  'Permanent',
  'As per department rules',
];

const emptyForm: FileCreateInput = {
  fileBarcode: '',
  subject: '',
  department: '',
  year: new Date().getFullYear(),
  fileType: 'File',
  recordKind: 'File',
  documentSize: 'A4',
  eOfficeReference: '',
  shelfId: '',
  position: 1,
  pincode: '',
  area: '',
  propertyNo: '',
  propertyArea: '',
  dealer: '',
  codalLife: '25 years',
  description: '',
};

/** One row of the location tree, flattened for the shelf dropdowns. */
interface ShelfPath {
  id: string;
  status: StorageStatus;
  roomId: string;
  roomLabel: string;
  sectionId: string;
  sectionLabel: string;
  almirahId: string;
  almirahLabel: string;
  barcode: string;
  code: string;
  capacity: number;
  occupied: number;
  free: number;
  /** `room / section / almirah / shelf`, as shown to the operator. */
  label: string;
  /** Same path without the section, as the blocked-shelf notice used to read. */
  blockedLabel: string;
  path: string;
}

interface AttachmentOutcome {
  key: number;
  file: File;
  kind: 'PDF document' | 'page scan';
  status: 'stored' | 'failed' | 'uncertain';
  message: string;
  /** Stable retry identity for page scans. */
  pageNo?: number;
  scanId?: string;
  /** Stable server idempotency key reused when this item is retried. */
  uploadOperationId: string;
  /** Fingerprint checked when an operator reselects a file after reload. */
  sha256?: string;
}

async function fingerprint(file: File): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  try {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

function shelfPathsForSelection(
  room: { id: string; code: string; name: string } | undefined,
  section: Section | undefined,
  almirah: StorageUnit | undefined,
  shelves: Shelf[],
): ShelfPath[] {
  if (!room || !section || !almirah) return [];
  return shelves.map((shelf) => ({
    id: shelf.id,
    status: shelf.status,
    roomId: room.id,
    roomLabel: `${room.code} — ${room.name}`,
    sectionId: section.id,
    sectionLabel: `${section.code} — ${section.name}`,
    almirahId: almirah.id,
    almirahLabel: `${almirah.code} — ${almirah.name}`,
    barcode: shelf.barcode,
    code: shelf.code,
    capacity: shelf.capacity,
    occupied: shelf.occupied,
    free: shelf.capacity - shelf.occupied,
    label: `${room.code} / ${section.code} / ${almirah.code} / ${shelf.code}`,
    blockedLabel: `${room.code} / ${almirah.code} / ${shelf.code}`,
    path: [room.code, section.code, almirah.code, shelf.code].filter(Boolean).join(' / '),
  }));
}

function LocationLoadStatus({ text }: { text: string }) {
  return (
    <p className="muted mt-1.5 text-xs" role="status">
      {text}
    </p>
  );
}

function LocationLoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div
      className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-base bg-[var(--rr-bg)] px-2 py-1.5"
      role="alert"
    >
      <p className="text-xs text-[var(--rr-danger)]">{text}</p>
      <Button type="button" variant="ghost" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

/**
 * File registration with the legacy guards applied.
 *
 * `checkfilebarcode` (unique barcode), `checkShelfBarcode` (shelf exists and is
 * active) and `getpincode` (area → pincode) all run through
 * `filesService.validateCreate` before the write is allowed.
 */
export function NewFilePage() {
  const { barcode, recordRoom } = useFeatures();
  const service = useService();
  const navigate = useNavigate();
  const { allowed, user } = useSession();
  // `?intent=digitize` comes from the Digitization workbench: after a
  // successful create the operator lands straight in the scan studio with the
  // uploaded images, ready to compose and build the deliverable PDF.
  const [params] = useSearchParams();
  const digitizeIntent = params.get('intent') === 'digitize';

  const [draft, setDraft] = useState<FileCreateInput>(emptyForm);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const [selectedSectionId, setSelectedSectionId] = useState('');
  const [selectedAlmirahId, setSelectedAlmirahId] = useState('');
  const [recordKindManuallySet, setRecordKindManuallySet] = useState(false);
  /** Set once the operator types a barcode of their own; null means "follow the registry". */
  const [barcodeOverride, setBarcodeOverride] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [createdOwner, setCreatedOwner] = useState<string | null>(null);
  const [createdReference, setCreatedReference] = useState('');
  const [saving, setSaving] = useState(false);
  /**
   * Round 4: one or many attachments. PDFs become the record's versioned
   * documents; every image becomes a page scan that the studio (and the review
   * queue) picks up.
   */
  const [selectedDocuments, setSelectedDocuments] = useState<File[]>([]);
  /** How many page scans the last create produced, for the studio hand-off. */
  const [createdPageCount, setCreatedPageCount] = useState(0);
  const [attachmentMessage, setAttachmentMessage] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [attachmentOutcomes, setAttachmentOutcomes] = useState<AttachmentOutcome[]>([]);
  const [retryingAttachment, setRetryingAttachment] = useState<number | null>(null);
  const [recovery, setRecovery] = useState<AttachmentRecoveryRecord | null>(() =>
    readAttachmentRecovery(user),
  );
  const [recoveryOwner, setRecoveryOwner] = useState<string | null>(() => user?.id ?? null);
  const [recoveryFiles, setRecoveryFiles] = useState<Record<number, File>>({});
  const [workspaceOwner, setWorkspaceOwner] = useState<string | null>(() => user?.id ?? null);
  const previousUserId = useRef(user?.id ?? null);
  const activeUserId = useRef(user?.id ?? null);
  useLayoutEffect(() => {
    activeUserId.current = user?.id ?? null;
  }, [user?.id]);

  const publishRecovery = useCallback(
    (ownerId: string | null, next: AttachmentRecoveryRecord | null) => {
      if (activeUserId.current !== ownerId) return;
      setRecovery(next);
      setRecoveryOwner(ownerId);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const ownerId = user?.id ?? null;
      if (previousUserId.current !== ownerId) {
        previousUserId.current = ownerId;
        setDraft(emptyForm);
        setSelectedRoomId('');
        setSelectedSectionId('');
        setSelectedAlmirahId('');
        setRecordKindManuallySet(false);
        setBarcodeOverride(null);
        setCreatedId(null);
        setCreatedOwner(null);
        setCreatedReference('');
        setSelectedDocuments([]);
        setCreatedPageCount(0);
        setAttachmentOutcomes([]);
        setRetryingAttachment(null);
        setError(null);
        setSaving(false);
      }
      publishRecovery(user?.id ?? null, readAttachmentRecovery(user));
      setRecoveryFiles({});
      setAttachmentMessage(null);
      setWorkspaceOwner(ownerId);
    });
    return () => {
      active = false;
    };
  }, [user, publishRecovery]);

  const hasPendingRecovery = Boolean(
    recovery && recoveryOwner === user?.id && recovery.items.some((item) => item.status !== 'stored'),
  );
  const hasCreatedRecord = Boolean(createdId && createdOwner === user?.id);

  const set = <K extends keyof FileCreateInput>(key: K, value: FileCreateInput[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const updateRecoveryItem = (
    recordId: string | null,
    itemKey: number,
    status: AttachmentRecoveryItem['status'],
    message: string,
    target?: Pick<AttachmentRecoveryItem, 'pageNo' | 'scanId'>,
  ) => {
    if (
      !recordId ||
      !recovery ||
      recoveryOwner !== user?.id ||
      activeUserId.current !== (user?.id ?? null) ||
      recovery.recordId !== recordId
    )
      return;
    const next = {
      ...recovery,
      updatedAt: new Date().toISOString(),
      items: recovery.items.map((item) =>
        item.key === itemKey ? { ...item, ...target, status, message } : item,
      ),
    };
    if (next.items.every((item) => item.status === 'stored')) {
      clearAttachmentRecovery(user);
      publishRecovery(user?.id ?? null, null);
    } else {
      writeAttachmentRecovery(user, next);
      publishRecovery(user?.id ?? null, next);
    }
  };

  // Never infer a unique identity from a truncated registry page. The API
  // allocates the next identifier when barcodes are disabled; when enabled,
  // the operator enters the barcode and the API checks its uniqueness.
  const form: FileCreateInput = {
    ...draft,
    fileBarcode: barcode ? (barcodeOverride ?? draft.fileBarcode ?? '') : '',
    shelfId: recordRoom ? draft.shelfId : '',
  };

  const {
    data: roomOptions,
    loading: roomsLoading,
    error: roomsError,
    reload: reloadRooms,
  } = useQuery(
    () => (recordRoom ? service.locations.selectionRooms() : Promise.resolve([])),
    [recordRoom],
    [] as Array<{ id: string; code: string; name: string }>,
  );
  const {
    data: sectionOptions,
    loading: sectionsLoading,
    error: sectionsError,
    reload: reloadSections,
  } = useQuery(
    () =>
      recordRoom && selectedRoomId
        ? service.locations.sectionsOf(selectedRoomId)
        : Promise.resolve([] as Section[]),
    [recordRoom, selectedRoomId],
    [] as Section[],
  );
  const {
    data: almirahOptions,
    loading: almirahsLoading,
    error: almirahsError,
    reload: reloadAlmirahs,
  } = useQuery(
    () =>
      recordRoom && selectedSectionId
        ? service.locations.unitsOf(selectedSectionId)
        : Promise.resolve([] as StorageUnit[]),
    [recordRoom, selectedSectionId],
    [] as StorageUnit[],
  );
  const {
    data: selectedShelves,
    loading: shelvesLoading,
    error: shelvesError,
    reload: reloadShelves,
  } = useQuery(
    () =>
      recordRoom && selectedAlmirahId
        ? service.locations.shelvesOf(selectedAlmirahId)
        : Promise.resolve([] as Shelf[]),
    [recordRoom, selectedAlmirahId],
    [] as Shelf[],
  );
  const { data: areas } = useQuery(
    () => (recordRoom ? service.locations.areas() : Promise.resolve([] as Area[])),
    [recordRoom],
    [] as Area[],
  );

  const selectedRoom = roomOptions.find((room) => room.id === selectedRoomId);
  const selectedSection = sectionOptions.find((section) => section.id === selectedSectionId);
  const selectedAlmirah = almirahOptions.find((almirah) => almirah.id === selectedAlmirahId);
  const shelfPaths = useMemo(
    () => shelfPathsForSelection(selectedRoom, selectedSection, selectedAlmirah, selectedShelves),
    [selectedRoom, selectedSection, selectedAlmirah, selectedShelves],
  );
  const shelfOptions = useMemo(
    () => shelfPaths.filter((path) => path.status === 'Active'),
    [shelfPaths],
  );
  const blockedShelves = useMemo(
    () => shelfPaths.filter((path) => path.status !== 'Active'),
    [shelfPaths],
  );

  // Live validation mirrors the service, so the operator sees the same verdict
  // before pressing the button. It costs a round trip, so it stays off until
  // there is something worth checking.
  const { data: issues } = useQuery(
    () =>
      form.fileBarcode.trim() || form.shelfId
        ? service.files.validateCreate(form)
        : Promise.resolve([]),
    [
      form.fileBarcode,
      form.subject,
      form.department,
      form.year,
      form.shelfId,
      form.position,
      form.area,
      form.pincode,
      form.eOfficeReference,
      form.fileType,
      form.recordKind,
      form.documentSize,
    ],
    [],
  );
  const errorsFor = (field: string) =>
    issues.find((i) => i.field === field && i.severity === 'error')?.message;
  const warningFor = (field: string) =>
    issues.find((i) => i.field === field && i.severity === 'warning')?.message;

  // Do not manufacture a barcode while the operator has not supplied one.
  // With barcode support disabled, creation leaves the identifier blank so
  // the API/local adapter can allocate it using their existing resolver.
  const payload =
    barcode && form.fileBarcode.trim()
      ? buildPayload('File', form.fileBarcode.trim())
      : null;

  // getpincode: resolve the pincode as soon as a known area is picked.
  const onAreaChange = (name: string) => {
    const area = areas.find((item) => item.name === name);
    setDraft((current) => ({
      ...current,
      area: name,
      pincode: area ? area.pincode : current.pincode,
    }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ownerId = user?.id ?? null;
    const stillOwner = () => activeUserId.current === ownerId;
    if (!stillOwner()) return;
    if (hasPendingRecovery) {
      setError('Resume or dismiss the previous attachment recovery before creating another file.');
      return;
    }
    if (selectedDocuments.length > MAX_RECOVERABLE_ATTACHMENTS) {
      setError(`Choose no more than ${MAX_RECOVERABLE_ATTACHMENTS} attachments per registration so every retry target can be recovered safely.`);
      return;
    }
    for (const document of selectedDocuments) {
      if (document.name.length > 512 || document.type.length > 128) {
        setError(`${document.name.slice(0, 100)}: filename or media type is too long to recover safely.`);
        return;
      }
      const documentError = validateDocumentFile(document);
      if (documentError) {
        setError(`${document.name}: ${documentError}`);
        return;
      }
    }
    setSaving(true);
    try {
      const result = await service.files.create(form);
      if (!stillOwner()) return;
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setError(null);
      setCreatedId(result.value.id);
      setCreatedOwner(ownerId);
      setCreatedReference(result.value.fileNumber || result.value.fileBarcode);
      setAttachmentMessage(null);
      setCreatedPageCount(0);

      const outcomes: AttachmentOutcome[] = selectedDocuments.map((document, key) => {
        const isPdf =
          document.type === 'application/pdf' || document.name.toLowerCase().endsWith('.pdf');
        return {
          key,
          file: document,
          kind: isPdf ? ('PDF document' as const) : ('page scan' as const),
          status: 'failed' as const,
          message: 'Upload did not complete.',
          uploadOperationId: crypto.randomUUID(),
        };
      });
      setAttachmentOutcomes(outcomes);
      const initialRecovery: AttachmentRecoveryRecord = {
        recordId: result.value.id,
        reference: result.value.fileNumber || result.value.fileBarcode,
        updatedAt: new Date().toISOString(),
        items: outcomes.map((outcome) => ({
          key: outcome.key,
          name: outcome.file.name,
          kind: outcome.kind,
          status: outcome.status,
          message: outcome.message,
          uploadOperationId: outcome.uploadOperationId,
          size: outcome.file.size,
          lastModified: outcome.file.lastModified,
          mimeType: outcome.file.type,
          sha256: outcome.sha256,
        })),
      };
      if (outcomes.length > 0) {
        publishRecovery(user?.id ?? null, initialRecovery);
        writeAttachmentRecovery(user, initialRecovery);
      }
      let pageNo = 0;
      // The list is the source of truth for the next page number, so it is
      // re-read before every image: earlier uploads in this same batch already
      // claimed their numbers.
      for (const outcome of outcomes) {
        const { file: document } = outcome;
        const isPdf = outcome.kind === 'PDF document';
        try {
          outcome.sha256 = await fingerprint(document);
          if (!stillOwner()) return;
          const fingerprinted = {
            ...initialRecovery,
            updatedAt: new Date().toISOString(),
            items: outcomes.map((current) => ({
              key: current.key,
              name: current.file.name,
              kind: current.kind,
              status: current.status,
              message: current.message,
              pageNo: current.pageNo,
              scanId: current.scanId,
              uploadOperationId: current.uploadOperationId,
              size: current.file.size,
              lastModified: current.file.lastModified,
              mimeType: current.file.type,
              sha256: current.sha256,
            })),
          };
          publishRecovery(user?.id ?? null, fingerprinted);
          writeAttachmentRecovery(user, fingerprinted);
          if (isPdf) {
            const upload = await service.files.uploadDocument(
              result.value.id,
              document,
              true,
              outcome.uploadOperationId,
            );
            if (!stillOwner()) return;
            if (!upload.ok) outcome.message = upload.error;
            else {
              outcome.status = 'stored';
              outcome.message = 'Stored as a document version.';
            }
          } else {
            const pages = await service.digitization.list(result.value.id);
            if (!stillOwner()) return;
            pageNo = pages.reduce((max, row) => Math.max(max, row.pageNo), 0) + 1;
            outcome.pageNo = pageNo;
            // Save the reserved page before asking the server to create its
            // metadata row. If that request succeeds but its response is lost,
            // a reload can still reconcile this exact page instead of losing
            // the target and requiring a manual search through the record.
            const reservedTarget: AttachmentRecoveryRecord = {
              ...initialRecovery,
              updatedAt: new Date().toISOString(),
              items: outcomes.map((current) => ({
                key: current.key,
                name: current.file.name,
                kind: current.kind,
                status: current.status,
                message:
                  current.key === outcome.key
                    ? `Reserved page ${pageNo}; confirming its scan target before upload.`
                    : current.message,
                pageNo: current.pageNo,
                scanId: current.scanId,
                uploadOperationId: current.uploadOperationId,
                size: current.file.size,
                lastModified: current.file.lastModified,
                mimeType: current.file.type,
                sha256: current.sha256,
              })),
            };
            publishRecovery(user?.id ?? null, reservedTarget);
            writeAttachmentRecovery(user, reservedTarget);
            const added = await service.digitization.add(result.value.id, {
              pageNo,
              filename: document.name,
              documentSize: form.documentSize || 'Other',
              note: 'Uploaded while registering the file.',
            });
            if (!stillOwner()) return;
            if (!added.ok) {
              outcome.message = added.error;
              const failedTarget = {
                ...initialRecovery,
                updatedAt: new Date().toISOString(),
                items: outcomes.map((current) => ({
                  key: current.key,
                  name: current.file.name,
                  kind: current.kind,
                  status: current.status,
                  message: current.key === outcome.key ? added.error : current.message,
                  pageNo: current.pageNo,
                  scanId: current.scanId,
                  uploadOperationId: current.uploadOperationId,
                  size: current.file.size,
                  lastModified: current.file.lastModified,
                  mimeType: current.file.type,
                  sha256: current.sha256,
                })),
              };
              publishRecovery(user?.id ?? null, failedTarget);
              writeAttachmentRecovery(user, failedTarget);
              continue;
            }
            outcome.scanId = added.value.id;
            const knownTarget = {
              ...initialRecovery,
              updatedAt: new Date().toISOString(),
              items: outcomes.map((current) => ({
                key: current.key,
                name: current.file.name,
                kind: current.kind,
                status: current.status,
                message: current.message,
                pageNo: current.key === outcome.key ? pageNo : current.pageNo,
                scanId: current.key === outcome.key ? added.value.id : current.scanId,
                uploadOperationId: current.uploadOperationId,
                size: current.file.size,
                lastModified: current.file.lastModified,
                mimeType: current.file.type,
                sha256: current.sha256,
              })),
            };
            publishRecovery(user?.id ?? null, knownTarget);
            writeAttachmentRecovery(user, knownTarget);
            const withDocument = await service.digitization.addDocument(
              added.value.id,
              document,
              outcome.uploadOperationId,
            );
            if (!stillOwner()) return;
            if (!withDocument.ok) outcome.message = withDocument.error;
            else {
              outcome.status = 'stored';
              outcome.message = `Stored as page ${pageNo}.`;
            }
          }
        } catch (uploadError) {
          if (!stillOwner()) return;
          // A rejected request may have reached the server before the
          // connection failed. Keep its retry identity and call that out so
          // staff know to reconcile the existing target instead of recreating
          // the registration.
          outcome.status = 'uncertain';
          outcome.message = uploadError instanceof Error ? uploadError.message : 'Upload failed.';
        }
        setAttachmentOutcomes([...outcomes]);
        const progressRecovery: AttachmentRecoveryRecord = {
          ...initialRecovery,
          updatedAt: new Date().toISOString(),
          items: outcomes.map((item) => ({
            key: item.key,
            name: item.file.name,
            kind: item.kind,
            status: item.status,
            message: item.message,
            pageNo: item.pageNo,
            scanId: item.scanId,
            uploadOperationId: item.uploadOperationId,
            size: item.file.size,
            lastModified: item.file.lastModified,
            mimeType: item.file.type,
            sha256: item.sha256,
          })),
        };
        if (progressRecovery.items.every((item) => item.status === 'stored')) {
          clearAttachmentRecovery(user);
          publishRecovery(user?.id ?? null, null);
        } else {
          publishRecovery(user?.id ?? null, progressRecovery);
          writeAttachmentRecovery(user, progressRecovery);
        }
      }

      setAttachmentOutcomes(outcomes);

      const pagesAfter = await service.digitization
        .list(result.value.id)
        .then((rows) => rows.length)
        .catch(() => 0);
      if (!stillOwner()) return;
      setCreatedPageCount(pagesAfter);

      if (outcomes.some((outcome) => outcome.status !== 'stored')) {
        const failedCount = outcomes.filter((outcome) => outcome.status !== 'stored').length;
        setAttachmentMessage({
          tone: 'danger',
          text: `The record was created. ${failedCount} attachment(s) need attention; retry them below against this same record.`,
        });
      } else if (selectedDocuments.length > 0) {
        setAttachmentMessage({
          tone: 'success',
          text:
            pagesAfter > 0
              ? `${selectedDocuments.length} attachment(s) stored — ${pagesAfter} page scan(s) now await review in the Digitization queue.`
              : `${selectedDocuments.length} attachment(s) stored as the record's document version(s).`,
        });
      }
      setSelectedDocuments([]);

      // The digitization workbench hands over to the studio straight away: the
      // operator just scanned a stack, and composing/building the PDF is the
      // next step of the same session. Replace keeps the create form out of
      // the history stack, so Back from the studio lands on the registry.
      // Keep the per-attachment retry list visible when any transfer failed.
      // The result card still offers an explicit Studio hand-off after the
      // operator has reviewed or retried those items.
      if (digitizeIntent && outcomes.every((outcome) => outcome.status === 'stored')) {
        navigate(`/files/${result.value.id}/studio`, { replace: true, state: { from: '/files' } });
        return;
      }
    } finally {
      if (stillOwner()) setSaving(false);
    }
  };

  const retryAttachment = async (outcome: AttachmentOutcome, recordId = createdId) => {
    const ownerId = user?.id ?? null;
    if (
      !recordId ||
      retryingAttachment !== null ||
      activeUserId.current !== ownerId ||
      !allowed('digitization.upload')
    ) return;
    setRetryingAttachment(outcome.key);
    try {
      const contentHash = outcome.sha256 ?? (await fingerprint(outcome.file));
      if (activeUserId.current !== ownerId) return;
      if (!contentHash) throw new Error('The attachment could not be fingerprinted. Inspect the record before retrying.');
      if (outcome.kind === 'page scan') {
        let scanId = outcome.scanId;
        if (!scanId) {
          if (outcome.pageNo === undefined)
            throw new Error('The scan target is unknown. Open the record and inspect its scans before retrying.');
          const candidates = (await service.digitization.list(recordId)).filter(
            (scan) =>
              scan.pageNo === outcome.pageNo &&
              scan.filename === outcome.file.name &&
              !scan.hasDocument,
          );
          if (activeUserId.current !== ownerId) return;
          if (candidates.length !== 1)
            throw new Error(
              candidates.length === 0
                ? 'The reserved scan target was not found. Open the record and inspect its scans before retrying.'
                : 'More than one scan matches this recovery. Open the record and inspect its scans before retrying.',
            );
          scanId = candidates[0].id;
          setAttachmentOutcomes((current) =>
            current.map((item) =>
              item.key === outcome.key ? { ...item, scanId } : item,
            ),
          );
          updateRecoveryItem(
            recordId,
            outcome.key,
            outcome.status,
            'Confirmed the reserved scan target; upload is ready to resume.',
            { pageNo: outcome.pageNo, scanId },
          );
        }
        const currentPages = await service.digitization.list(recordId);
        if (activeUserId.current !== ownerId) return;
        const currentTarget = currentPages.find((scan) => scan.id === scanId);
        if (!currentTarget) {
          throw new Error('The saved scan target is no longer present. Open the record and inspect its scans before retrying.');
        }
        if (currentTarget.hasDocument) {
          if (
            currentTarget.filename === outcome.file.name &&
            currentTarget.sizeBytes === outcome.file.size &&
            currentTarget.sha256?.toLowerCase() === contentHash.toLowerCase()
          ) {
            const message = `Already stored as page ${currentTarget.pageNo}; confirmed from the saved scan.`;
            setAttachmentOutcomes((current) =>
              current.map((item) =>
                item.key === outcome.key
                  ? { ...item, scanId: currentTarget.id, status: 'stored', message }
                  : item,
              ),
            );
            updateRecoveryItem(recordId, outcome.key, 'stored', message, {
              pageNo: currentTarget.pageNo,
              scanId: currentTarget.id,
            });
            setAttachmentMessage({ tone: 'success', text: `${outcome.file.name} was already stored.` });
            return;
          }
          throw new Error('The saved scan target contains different or unverifiable content. Open the record and inspect it before retrying.');
        }
        const stored = await service.digitization.addDocument(
          scanId,
          outcome.file,
          outcome.uploadOperationId,
        );
        if (activeUserId.current !== ownerId) return;
        if (!stored.ok) throw new Error(stored.error);
        setAttachmentOutcomes((current) =>
          current.map((item) =>
            item.key === outcome.key
              ? { ...item, scanId: stored.value.id, pageNo: stored.value.pageNo, status: 'stored', message: `Stored as page ${stored.value.pageNo}.` }
              : item,
          ),
        );
        updateRecoveryItem(
          recordId,
          outcome.key,
          'stored',
          `Stored as page ${stored.value.pageNo}.`,
        );
      } else {
        const currentDocuments = await service.files.listDocuments(recordId);
        if (activeUserId.current !== ownerId) return;
        const operationMatches = currentDocuments.filter(
          (document) => document.uploadOperationId === outcome.uploadOperationId,
        );
        if (operationMatches.length > 1) {
          throw new Error('More than one saved document matches this upload operation. Open the record and inspect its versions.');
        }
        if (operationMatches.length === 1) {
          const committed = operationMatches[0];
          if (
            committed.filename === outcome.file.name &&
            committed.sizeBytes === outcome.file.size &&
            committed.sha256.toLowerCase() === contentHash.toLowerCase()
          ) {
            const message = `Already stored as document version ${committed.version}; confirmed from the saved record.`;
            setAttachmentOutcomes((current) =>
              current.map((item) =>
                item.key === outcome.key ? { ...item, status: 'stored', message } : item,
              ),
            );
            updateRecoveryItem(recordId, outcome.key, 'stored', message);
            setAttachmentMessage({ tone: 'success', text: `${outcome.file.name} was already stored.` });
            return;
          }
          throw new Error('The saved document operation has different or unverifiable content. Open the record and inspect its versions.');
        }
        const uploaded = await service.files.uploadDocument(
          recordId,
          outcome.file,
          true,
          outcome.uploadOperationId,
        );
        if (activeUserId.current !== ownerId) return;
        if (!uploaded.ok) throw new Error(uploaded.error);
        setAttachmentOutcomes((current) =>
          current.map((item) =>
            item.key === outcome.key
              ? { ...item, status: 'stored', message: `Stored as document version ${uploaded.value.version}.` }
              : item,
          ),
        );
        updateRecoveryItem(
          recordId,
          outcome.key,
          'stored',
          `Stored as document version ${uploaded.value.version}.`,
        );
      }
      setAttachmentMessage({ tone: 'success', text: `${outcome.file.name} was stored.` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Retry failed.';
      setAttachmentOutcomes((current) =>
        current.map((item) =>
          item.key === outcome.key ? { ...item, status: 'uncertain', message } : item,
        ),
      );
      updateRecoveryItem(recordId, outcome.key, 'uncertain', message);
      setAttachmentMessage({ tone: 'danger', text: `${outcome.file.name}: ${message}` });
    } finally {
      if (activeUserId.current === ownerId) setRetryingAttachment(null);
    }
  };

  const resumeRecoveryItem = async (item: AttachmentRecoveryItem) => {
    const file = recoveryFiles[item.key];
    if (!recovery || recoveryOwner !== user?.id || !user || !file || retryingAttachment !== null) return;
    if (
      file.name !== item.name ||
      file.size !== item.size ||
      file.type !== item.mimeType ||
      file.lastModified !== item.lastModified
    ) {
      setAttachmentMessage({ tone: 'danger', text: 'Select the same attachment that was used for this registration.' });
      return;
    }
    const selectedFingerprint = await fingerprint(file);
    if (activeUserId.current !== (user?.id ?? null)) return;
    if (!item.sha256 || selectedFingerprint !== item.sha256) {
      setAttachmentMessage({ tone: 'danger', text: 'The attachment contents could not be matched safely. Open the record and inspect it before retrying.' });
      return;
    }
    if (item.kind === 'page scan' && item.pageNo === undefined) {
      setAttachmentMessage({ tone: 'danger', text: 'The reserved scan page is unknown. Open the record and inspect its scans before retrying.' });
      return;
    }
    const outcome: AttachmentOutcome = {
      ...item,
      file,
    };
    await retryAttachment(outcome, recovery.recordId);
  };

  const resetForm = () => {
    setDraft(emptyForm);
    setSelectedRoomId('');
    setSelectedSectionId('');
    setSelectedAlmirahId('');
    setRecordKindManuallySet(false);
    setBarcodeOverride(null);
    setCreatedId(null);
    setCreatedOwner(null);
    setCreatedReference('');
    setSelectedDocuments([]);
    setCreatedPageCount(0);
    setAttachmentMessage(null);
    setAttachmentOutcomes([]);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Create physical file"
        description={
          barcode
            ? 'Unique barcode and known area; placement is optional.'
            : 'Unique file number and known area; placement is optional.'
        }
      />

      {!hasCreatedRecord && recovery && recoveryOwner === user?.id && (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Registration needs attachment follow-up</p>
              <p className="muted mt-1 text-sm">
                Record {recovery.reference || recovery.recordId} · ID {recovery.recordId}. Reselect
                the original attachment to verify its contents before resuming.
              </p>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => navigate(`/files/${recovery.recordId}`)}>
                Open record
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  clearAttachmentRecovery(user);
                  publishRecovery(user?.id ?? null, null);
                }}
              >
                Dismiss
              </Button>
            </div>
          </div>
          {attachmentMessage && (
            <div className="mt-3">
              <Flash
                tone={attachmentMessage.tone}
                text={attachmentMessage.text}
                onDismiss={() => setAttachmentMessage(null)}
              />
            </div>
          )}
          <ul className="mt-4 space-y-2" aria-label="Recovered attachment operations">
            {recovery.items.map((item) => {
              const canResume = allowed('digitization.upload') && item.status !== 'stored' && Boolean(item.sha256) &&
                (item.kind === 'PDF document' || item.pageNo !== undefined);
              const target = item.kind === 'PDF document'
                ? `Record ${recovery.recordId} · operation ${item.uploadOperationId}`
                : item.scanId
                  ? `Scan ${item.scanId} · page ${item.pageNo ?? 'unknown'} · operation ${item.uploadOperationId}`
                  : item.pageNo !== undefined
                    ? `Reserved page ${item.pageNo} · target will be reconciled before retry · operation ${item.uploadOperationId}`
                    : `Page ${item.pageNo ?? 'unconfirmed'} · scan target is unknown; inspect before retrying`;
              return (
                <li key={item.key} className="rounded-xl border border-base p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="min-w-0 break-all">
                      <strong>{item.name}</strong> · {item.kind} · {item.status}
                      <span className="muted block text-xs">{target}</span>
                      <span className="muted block text-xs">{item.message}</span>
                    </span>
                    {item.status !== 'stored' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          aria-label={`Reselect ${item.name}`}
                          type="file"
                          accept={documentAcceptAttribute()}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            if (file) setRecoveryFiles((current) => ({ ...current, [item.key]: file }));
                          }}
                        />
                        <Button
                          variant="ghost"
                          disabled={!canResume || !recoveryFiles[item.key] || retryingAttachment !== null}
                          onClick={() => void resumeRecoveryItem(item)}
                        >
                          {retryingAttachment === item.key ? 'Retrying…' : 'Resume item'}
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="muted mt-3 text-xs">
            File contents are not saved in this browser. An item with a reserved page but no
            confirmed scan target is reconciled against the existing scan before retry; an item
            without a reserved page requires inspection in the record.
          </p>
          {hasPendingRecovery && (
            <p className="muted mt-3 text-sm">
              Finish or dismiss this recovery before creating another file. This keeps saved retry
              details attached to the correct record.
            </p>
          )}
          {hasPendingRecovery && !allowed('digitization.upload') && (
            <p className="muted mt-2 text-sm">
              The digitization upload permission is required to resume these attachments. The
              record remains available for review.
            </p>
          )}
        </Card>
      )}

      {workspaceOwner !== (user?.id ?? null) ? (
        <Card>
          <p className="muted text-sm">Preparing this account’s registration workspace…</p>
        </Card>
      ) : hasCreatedRecord && createdId ? (
        <Card>
          <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
            <div className="flex gap-3">
              <CheckCircle size={22} weight="fill" className="mt-0.5 text-[var(--rr-success)]" />
              <div>
                <p className="text-sm font-semibold">
                  {createdReference || form.subject || 'Document'} registered
                </p>
                <p className="muted mt-1 text-sm leading-6">
                  Shelf occupancy and the movement log were updated in the same write, and the
                  creation is on the audit trail.
                </p>
                {createdPageCount > 0 && (
                  <p className="mt-2 text-sm">
                    <strong>{createdPageCount} page scan(s)</strong> were stored with this file —
                    open the scan studio to compose them and build the deliverable PDF.
                  </p>
                )}
                {attachmentMessage && (
                  <div className="mt-3">
                    <Flash
                      tone={attachmentMessage.tone}
                      text={attachmentMessage.text}
                      onDismiss={() => setAttachmentMessage(null)}
                    />
                  </div>
                )}
                {attachmentOutcomes.length > 0 && (
                  <ul className="mt-3 space-y-2" aria-label="Attachment outcomes">
                    {attachmentOutcomes.map((outcome) => {
                      const retryTarget =
                        outcome.kind === 'PDF document'
                          ? `Record ${createdReference}; upload operation ${outcome.uploadOperationId}`
                          : outcome.scanId
                            ? `Scan ${outcome.scanId} · page ${outcome.pageNo}`
                            : outcome.pageNo
                              ? `Page ${outcome.pageNo}; retry checks for an existing scan before creating one`
                              : 'Next available page; retry checks the scan list first';
                      const retryAction =
                        outcome.kind === 'PDF document'
                          ? 'Retry reuses this operation ID against the registered record.'
                          : 'Retry reuses the identified scan when present, or checks the reserved page number.';
                      const stateLabel =
                        outcome.status === 'stored'
                          ? 'Stored'
                          : outcome.status === 'uncertain'
                            ? 'Outcome unknown · check before retry'
                            : 'Upload failed · retry available';
                      return (
                      <li key={outcome.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-base p-3 text-sm">
                        <span className="min-w-0 break-all">
                          <strong>{outcome.file.name}</strong> · {outcome.kind} · {stateLabel}
                          <span className="muted block text-xs">{outcome.message}</span>
                          <span className="muted block text-xs">Target: {retryTarget}. {retryAction}</span>
                        </span>
                        {outcome.status !== 'stored' && allowed('digitization.upload') && (
                          <Button
                            variant="ghost"
                            disabled={retryingAttachment !== null}
                            onClick={() => void retryAttachment(outcome)}
                          >
                            {retryingAttachment === outcome.key ? 'Retrying…' : 'Retry this item'}
                          </Button>
                        )}
                      </li>
                      );
                    })}
                  </ul>
                )}
                {attachmentOutcomes.some((outcome) => outcome.status !== 'stored') &&
                  !allowed('digitization.upload') && (
                    <p className="muted mt-2 text-sm">
                      The digitization upload permission is required to retry these attachments.
                    </p>
                  )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="ghost"
                onClick={() => navigate(`/files/${createdId}`, { state: { from: '/files' } })}
              >
                Open file
              </Button>
              {allowed('studio.use') && (
                <Button
                  variant="ghost"
                  icon={<Sparkle size={17} />}
                  onClick={() =>
                    navigate(`/files/${createdId}/studio`, { state: { from: '/files' } })
                  }
                >
                  Open in scan studio
                </Button>
              )}
              <Button onClick={resetForm}>Register another</Button>
            </div>
          </div>
        </Card>
      ) : (
        <form onSubmit={submit}>
          <div className="grid gap-5 xl:grid-cols-[1fr_.7fr]">
            <div className="space-y-5">
              <Card>
                <p className="text-sm font-semibold">Identity</p>
                <div className="mt-4">
                  <FormGrid>
                    {barcode && (
                      <Field
                        label="File barcode"
                        htmlFor="file-barcode"
                        required
                        error={errorsFor('fileBarcode')}
                        hint={
                          warningFor('fileBarcode') ??
                          'Enter a barcode. The server checks that it is unique.'
                        }
                      >
                        <TextInput
                          id="file-barcode"
                          value={form.fileBarcode}
                          onChange={(event) => {
                            setBarcodeOverride(event.target.value);
                          }}
                          className="font-mono"
                          invalid={Boolean(errorsFor('fileBarcode'))}
                        />
                      </Field>
                    )}
                    <DepartmentSelect
                      id="file-department"
                      value={form.department}
                      onChange={(next) => set('department', next)}
                      required
                      hint={errorsFor('department') ?? undefined}
                    />
                    <Field
                      label="Subject"
                      htmlFor="file-subject"
                      required
                      error={errorsFor('subject')}
                    >
                      <TextInput
                        id="file-subject"
                        value={form.subject}
                        onChange={(event) => set('subject', event.target.value)}
                        placeholder="Land acquisition review for NH-2"
                      />
                    </Field>
                    <Field label="Year" htmlFor="file-year" required error={errorsFor('year')}>
                      <TextInput
                        id="file-year"
                        type="number"
                        value={form.year}
                        onChange={(event) => set('year', Number(event.target.value))}
                      />
                    </Field>
                    <Field label="Type" htmlFor="file-type">
                      <SelectInput
                        id="file-type"
                        value={form.fileType}
                        onChange={(event) => {
                          const fileType = event.target.value as FileType;
                          setDraft((current) => ({
                            ...current,
                            fileType,
                            ...(!recordKindManuallySet
                              ? {
                                  recordKind:
                                    fileType === 'Map' || current.documentSize === 'A0'
                                      ? 'Map'
                                      : 'File',
                                }
                              : {}),
                          }));
                        }}
                      >
                        {FILE_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {type}
                          </option>
                        ))}
                      </SelectInput>
                    </Field>
                    <Field
                      label="E-office file name / ID"
                      htmlFor="file-eoffice-reference"
                      hint="Optional. Paste the filename or reference assigned by e-office."
                      error={errorsFor('eOfficeReference')}
                    >
                      <TextInput
                        id="file-eoffice-reference"
                        value={form.eOfficeReference ?? ''}
                        onChange={(event) => set('eOfficeReference', event.target.value)}
                        invalid={Boolean(errorsFor('eOfficeReference'))}
                        placeholder="e.g. EOFFICE/REV/2026/00123"
                      />
                    </Field>
                    <Field
                      label="Record kind"
                      htmlFor="file-record-kind"
                      required
                      hint="A0 defaults to Map; choose File or Map explicitly when needed."
                    >
                      <SelectInput
                        id="file-record-kind"
                        value={form.recordKind ?? 'File'}
                        onChange={(event) => {
                          setRecordKindManuallySet(true);
                          set('recordKind', event.target.value as RecordKind);
                        }}
                      >
                        <option value="File">File</option>
                        <option value="Map">Map</option>
                      </SelectInput>
                    </Field>
                    <Field label="Document size" htmlFor="file-document-size">
                      <SelectInput
                        id="file-document-size"
                        value={form.documentSize ?? 'Other'}
                        onChange={(event) => {
                          const size = event.target.value as DocumentSize;
                          setDraft((current) => ({
                            ...current,
                            documentSize: size,
                            ...(!recordKindManuallySet
                              ? {
                                  recordKind:
                                    size === 'A0' || current.fileType === 'Map' ? 'Map' : 'File',
                                }
                              : {}),
                          }));
                        }}
                      >
                        {DOCUMENT_SIZES.map((size) => (
                          <option key={size} value={size}>
                            {size === 'Other' ? 'Other / not known' : size}
                          </option>
                        ))}
                      </SelectInput>
                    </Field>
                    <Field label="Codal life" htmlFor="file-codal">
                      <SelectInput
                        id="file-codal"
                        value={form.codalLife}
                        onChange={(event) => set('codalLife', event.target.value)}
                      >
                        {COAL_LIVES.map((life) => (
                          <option key={life} value={life}>
                            {life}
                          </option>
                        ))}
                      </SelectInput>
                    </Field>
                  </FormGrid>
                </div>
              </Card>

              <Card>
                <p className="text-sm font-semibold">
                  {recordRoom ? 'Placement and location details' : 'Property details'}
                </p>
                {recordRoom && (
                  <p className="muted mt-1 text-xs">
                    Optional — register a file now and shelve it later. Leave the shelf empty if it
                    is not in the record room yet.
                  </p>
                )}
                <div className="mt-4">
                  <FormGrid>
                    {recordRoom && (
                      <>
                    <Field label="Room" htmlFor="file-room">
                      <SelectInput
                        id="file-room"
                        value={selectedRoomId}
                        disabled={roomsLoading || Boolean(roomsError)}
                        onChange={(event) => {
                          setSelectedRoomId(event.target.value);
                          setSelectedSectionId('');
                          setSelectedAlmirahId('');
                          set('shelfId', '');
                        }}
                      >
                        <option value="">Not placed yet</option>
                        {roomOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.code} — {item.name}
                          </option>
                        ))}
                      </SelectInput>
                      {roomsLoading && <LocationLoadStatus text="Loading rooms…" />}
                      {roomsError && <LocationLoadError text="Could not load rooms." onRetry={reloadRooms} />}
                      {!roomsLoading && !roomsError && roomOptions.length === 0 && (
                        <LocationLoadStatus text="No rooms are configured." />
                      )}
                    </Field>
                    <Field label="Section" htmlFor="file-section">
                      <SelectInput
                        id="file-section"
                        value={selectedSectionId}
                        onChange={(event) => {
                          setSelectedSectionId(event.target.value);
                          setSelectedAlmirahId('');
                          set('shelfId', '');
                        }}
                        disabled={!selectedRoomId || sectionsLoading || Boolean(sectionsError)}
                      >
                        <option value="">Select a section</option>
                        {sectionOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.code} — {item.name}
                          </option>
                        ))}
                      </SelectInput>
                      {sectionsLoading && <LocationLoadStatus text="Loading sections…" />}
                      {sectionsError && <LocationLoadError text="Could not load sections." onRetry={reloadSections} />}
                      {!sectionsLoading && !sectionsError && selectedRoomId && sectionOptions.length === 0 && (
                        <LocationLoadStatus text="No sections are configured for this room." />
                      )}
                    </Field>
                    <Field label="Almirah / rack" htmlFor="file-almirah">
                      <SelectInput
                        id="file-almirah"
                        value={selectedAlmirahId}
                        onChange={(event) => {
                          setSelectedAlmirahId(event.target.value);
                          set('shelfId', '');
                        }}
                        disabled={!selectedSectionId || almirahsLoading || Boolean(almirahsError)}
                      >
                        <option value="">Select an almirah or rack</option>
                        {almirahOptions.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.code} — {item.name}
                          </option>
                        ))}
                      </SelectInput>
                      {almirahsLoading && <LocationLoadStatus text="Loading almirahs…" />}
                      {almirahsError && <LocationLoadError text="Could not load almirahs." onRetry={reloadAlmirahs} />}
                      {!almirahsLoading && !almirahsError && selectedSectionId && almirahOptions.length === 0 && (
                        <LocationLoadStatus text="No almirahs are configured for this section." />
                      )}
                    </Field>
                    <Field
                      label="Shelf"
                      htmlFor="file-shelf"
                      error={errorsFor('shelfId')}
                      hint={
                        warningFor('shelfId') ??
                        (shelvesError
                          ? 'Shelf lookup failed. Retry the request below.'
                          : selectedAlmirahId
                            ? shelfOptions.length > 0
                              ? `${shelfOptions.length} active shelves available`
                              : 'No shelves are configured for this almirah.'
                            : selectedSectionId
                              ? 'Select an almirah to load its shelves'
                              : selectedRoomId
                                ? 'Select a section to continue'
                                : 'Empty keeps the file unplaced')
                      }
                      className="sm:col-span-2"
                    >
                      <SelectInput
                        id="file-shelf"
                        value={form.shelfId}
                        disabled={!selectedAlmirahId || shelvesLoading || Boolean(shelvesError)}
                        onChange={(event) => set('shelfId', event.target.value)}
                        invalid={Boolean(errorsFor('shelfId'))}
                      >
                        <option value="">Not placed yet</option>
                        {shelfOptions.map((shelf) => (
                          <option key={shelf.id} value={shelf.id}>
                            {shelf.label} · {shelf.free} free{barcode ? ` · ${shelf.barcode}` : ''}
                          </option>
                        ))}
                      </SelectInput>
                      {shelvesLoading && <LocationLoadStatus text="Loading shelves…" />}
                      {shelvesError && <LocationLoadError text="Could not load shelves." onRetry={reloadShelves} />}
                    </Field>
                    <Field
                      label="Position on shelf (1–100)"
                      htmlFor="file-position"
                      error={errorsFor('position')}
                      hint="Only used when the file is shelved."
                    >
                      <TextInput
                        id="file-position"
                        type="number"
                        min={1}
                        max={100}
                        value={form.position}
                        onChange={(event) => set('position', Number(event.target.value))}
                      />
                    </Field>
                      </>
                    )}
                    <Field
                      label="Area"
                      htmlFor="file-area"
                      error={errorsFor('area')}
                      hint={warningFor('area')}
                    >
                      <SelectInput
                        id="file-area"
                        value={form.area}
                        onChange={(event) => onAreaChange(event.target.value)}
                      >
                        <option value="">Not recorded</option>
                        {areas.map((area) => (
                          <option key={area.id} value={area.name}>
                            {area.name} · {area.pincode}
                            {area.status !== 'Active' ? ' (inactive)' : ''}
                          </option>
                        ))}
                      </SelectInput>
                    </Field>
                    <Field
                      label="Pincode"
                      htmlFor="file-pincode"
                      hint="Resolved from the area, like getpincode"
                    >
                      <TextInput
                        id="file-pincode"
                        value={form.pincode}
                        onChange={(event) => set('pincode', event.target.value)}
                        className="font-mono"
                      />
                    </Field>
                    <Field label="Property number" htmlFor="file-property">
                      <TextInput
                        id="file-property"
                        value={form.propertyNo}
                        onChange={(event) => set('propertyNo', event.target.value)}
                        placeholder="PROP-0000"
                      />
                    </Field>
                    <Field label="Property area" htmlFor="file-property-area">
                      <TextInput
                        id="file-property-area"
                        value={form.propertyArea}
                        onChange={(event) => set('propertyArea', event.target.value)}
                        placeholder="2.4 hectare"
                      />
                    </Field>
                    <Field label="Dealer" htmlFor="file-dealer">
                      <TextInput
                        id="file-dealer"
                        value={form.dealer}
                        onChange={(event) => set('dealer', event.target.value)}
                      />
                    </Field>
                    <Field label="Description" htmlFor="file-description" className="sm:col-span-2">
                      <TextArea
                        id="file-description"
                        value={form.description}
                        onChange={(event) => set('description', event.target.value)}
                        placeholder="Short identification note for retrieval staff"
                      />
                    </Field>
                    <Field
                      label="Scans and documents (optional, one or many)"
                      htmlFor="new-file-document"
                      hint="Attach scanned pages or a PDF now — PDFs become the record's document versions, images become page scans you can compose in the studio. PDF/JPG/PNG/GIF."
                      className="sm:col-span-2"
                    >
                      <input
                        id="new-file-document"
                        type="file"
                        multiple
                        accept={documentAcceptAttribute()}
                        onChange={(event) =>
                          setSelectedDocuments(Array.from(event.target.files ?? []))
                        }
                        className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:font-semibold file:text-accent"
                      />
                      {selectedDocuments.length > 0 && (
                        <ul className="muted mt-2 space-y-1 text-xs">
                          {selectedDocuments.map((document) => (
                            <li key={document.name} className="break-all">
                              {document.name} · {formatDocumentSize(document.size)}
                            </li>
                          ))}
                        </ul>
                      )}
                    </Field>
                  </FormGrid>
                </div>
              </Card>

              {recordRoom && blockedShelves.length > 0 && (
                <div className="flex gap-3 rounded-2xl border border-base bg-accent-soft p-5">
                  <WarningCircle size={20} className="mt-0.5 shrink-0 text-accent" />
                  <div>
                    <p className="text-sm font-semibold">
                      {blockedShelves.length} shelves are not accepting new files
                    </p>
                    <p className="muted mt-1 text-xs leading-6">
                      {blockedShelves
                        .slice(0, 4)
                        .map((shelf) => `${shelf.blockedLabel} (${shelf.status})`)
                        .join(', ')}
                      {blockedShelves.length > 4 && ` and ${blockedShelves.length - 4} more`}.
                      Reopen them in the location designer before filing against them.
                    </p>
                  </div>
                </div>
              )}

              {error && <Flash tone="danger" text={error} onDismiss={() => setError(null)} />}

              <div className="flex gap-2">
                <Button
                  type="submit"
                  icon={<CheckCircle size={17} />}
                  disabled={saving || hasPendingRecovery}
                >
                  {saving
                    ? 'Creating…'
                    : hasPendingRecovery
                      ? 'Resolve attachment recovery first'
                      : 'Create file'}
                </Button>
                <Button type="button" variant="ghost" onClick={() => navigate('/files')}>
                  Cancel
                </Button>
              </div>
            </div>

            <div className="space-y-5">
              {barcode && (
                <Card>
                  <div className="flex items-center gap-2">
                    <Barcode className="text-accent" size={19} />
                    <p className="text-sm font-semibold">Identity preview</p>
                  </div>
                  <div className="mt-5 rounded-xl bg-[var(--rr-bg)] p-4">
                    <p className="muted text-[10px] uppercase tracking-widest">File barcode</p>
                    <p className="mt-2 font-mono text-lg font-semibold text-accent">
                      {form.fileBarcode || '—'}
                    </p>
                    {payload ? (
                      <div className="mt-4 text-[var(--rr-text)]">
                        <BarcodeSymbol value={payload.value} height={56} />
                      </div>
                    ) : (
                      <p className="muted mt-4 text-xs">Enter a barcode to preview its label.</p>
                    )}
                    <p className="muted mt-4 text-xs leading-6">
                      Permanent identity: the RF barcode never changes. Location is stored
                      separately and can be corrected without issuing a new identity.
                    </p>
                  </div>
                </Card>
              )}

              {recordRoom && (
                <Card>
                  <div className="flex items-center gap-2">
                    <MapPin className="text-accent" size={19} />
                    <p className="text-sm font-semibold">Placement preview</p>
                  </div>
                  <div className="mt-4 rounded-xl bg-[var(--rr-bg)] p-4">
                    {form.shelfId ? (
                      <PlacementPreview
                        path={shelfPaths.find((item) => item.id === form.shelfId) ?? null}
                      />
                    ) : (
                      <p className="muted text-xs">Pick a shelf to see the retrieval path.</p>
                    )}
                  </div>
                </Card>
              )}
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

function PlacementPreview({ path }: { path: ShelfPath | null }) {
  const { barcode } = useFeatures();
  if (!path) return <p className="muted text-xs">Shelf not found.</p>;

  return (
    <div className="space-y-3">
      <p className="font-mono text-sm font-semibold">{path.path}</p>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        {barcode && (
          <div>
            <dt className="muted">Shelf barcode</dt>
            <dd className="mt-0.5 font-mono font-semibold">{path.barcode}</dd>
          </div>
        )}
        <div>
          <dt className="muted">Occupancy</dt>
          <dd className="mt-0.5 font-semibold">
            {path.occupied}/{path.capacity}
          </dd>
        </div>
        <div>
          <dt className="muted">Files assigned</dt>
          <dd className="mt-0.5 font-semibold">{path.occupied}</dd>
        </div>
        <div>
          <dt className="muted">Status</dt>
          <dd className="mt-0.5 font-semibold">{path.status}</dd>
        </div>
      </dl>
    </div>
  );
}
