/**
 * Domain types for the record-room platform.
 *
 * These mirror the legacy SQL schema (`jhs_digitization_db (1).sql`) so the
 * service layer in `src/services/` can be replaced by the planned .NET 10 +
 * SQLite API without changing any page.
 */

// ---------------------------------------------------------------- auth/roles

export const ROLES = ['Admin', 'Supervisor', 'Operator', 'Employee'] as const;
export type Role = (typeof ROLES)[number];

export interface AppUser {
  id: string;
  userName: string;
  /** Display name shown in the shell and audit trail. */
  displayName: string;
  role: Role;
  /** Links a login to `drm_employee` when the user is an employee. */
  employeeCode?: string;
  active: boolean;
  lastLoginAt: string;
}

export type LoginOutcome = 'Success' | 'Failed' | 'Signed out';

export interface LoginHistoryEntry {
  id: string;
  userName: string;
  role: Role;
  channel: 'Web' | 'Mobile';
  ip: string;
  userAgent: string;
  loginAt: string;
  logoutAt: string | null;
  outcome: LoginOutcome;
  detail: string;
}

// ------------------------------------------------------------------ employees

export type EmployeeStatus = 'Active' | 'Inactive' | 'Retired';

export interface Employee {
  id: string;
  employeeCode: string;
  prefix: string;
  name: string;
  fatherName: string;
  gender: 'Male' | 'Female' | 'Other';
  dateOfBirth: string;
  department: string;
  designation: string;
  email: string;
  mobile: string;
  pan: string;
  aadhaar: string;
  role: Role;
  gradePay: string;
  payScale: string;
  status: EmployeeStatus;
  createdAt: string;
  modifiedAt: string;
}

// ------------------------------------------------------------------- location

export type StorageStatus = 'Active' | 'Maintenance' | 'Inactive' | 'Decommissioned';

export interface Area {
  id: string;
  name: string;
  pincode: string;
  status: 'Active' | 'Inactive';
}

/** `section_tbl` — room → section → almirah → shelf. */
export interface Section {
  id: string;
  roomId: string;
  code: string;
  name: string;
  status: StorageStatus;
  createdAt: string;
  updatedAt: string;
}

/** `shelf_tbl`. */
export interface Shelf {
  id: string;
  almirahId: string;
  /** Physical label barcode; a file may only reference an active shelf. */
  barcode: string;
  code: string;
  name: string;
  status: StorageStatus;
  capacity: number;
  occupied: number;
  position: number;
}

/** `almirah_tbl`. */
export interface StorageUnit {
  id: string;
  sectionId: string;
  roomId: string;
  barcode: string;
  code: string;
  name: string;
  type: 'Almirah' | 'Rack' | 'Cabinet';
  status: StorageStatus;
  x: number;
  y: number;
  width: number;
  height: number;
  shelves: Shelf[];
}

/** `room_tbl`. */
export interface Room {
  id: string;
  code: string;
  name: string;
  building: string;
  floor: string;
  occupancy: number;
  capacity: number;
  status: 'Operational' | 'Restricted' | 'Maintenance';
  sections: Section[];
  storageUnits: StorageUnit[];
}

// ---------------------------------------------------------------------- files

export type FileStatus = 'Available' | 'Issued' | 'Under Digitization' | 'Missing' | 'Archived';
export type FileType = 'Letter' | 'File' | 'Register' | 'Map' | 'Drawing' | 'Report';
export type RecordKind = 'File' | 'Map';
export type DocumentSize = 'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'Other';

/** `file_tbl`. */
export interface RecordFile {
  id: string;
  /** Stable physical-file identity (`file_barcode`, UNIQUE in legacy). */
  fileBarcode: string;
  /** Legacy display alias kept because the UI and mock data reference RF ids. */
  rfId: string;
  fileNumber: string;
  /** "ocr" when a search matched this file only through its pages' OCR text. */
  matchedVia?: 'ocr';
  subject: string;
  department: string;
  year: number;
  fileType: FileType;
  /** Operational distinction between a physical record file and a large-format map. */
  recordKind?: RecordKind;
  /** Physical sheet/document size; A0 records default to Map at creation time. */
  documentSize?: DocumentSize;
  /** Optional e-office file name or identifier assigned by the external record system. */
  eOfficeReference?: string;
  status: FileStatus;
  location: string;
  roomId: string;
  sectionId: string;
  section: string;
  almirahId: string;
  almirah: string;
  shelfId: string;
  shelf: string;
  /** `file_tbl.shelf_barcode` — must exist and be active. */
  shelfBarcode: string;
  position: number;
  pincode: string;
  area: string;
  propertyNo: string;
  propertyArea: string;
  dealer: string;
  codalLife: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  lastMovement: string;
  holder?: string;
  holderEmployeeCode?: string;
  description: string;
}

export interface FileCreateInput {
  fileBarcode: string;
  subject: string;
  department: string;
  year: number;
  fileType: FileType;
  recordKind?: RecordKind;
  documentSize?: DocumentSize;
  eOfficeReference?: string;
  shelfId: string;
  position: number;
  pincode: string;
  area: string;
  propertyNo: string;
  propertyArea: string;
  dealer: string;
  codalLife: string;
  description: string;
}

// --------------------------------------------------------- issue and movement

export type IssueStatus = 'Issued' | 'Returned' | 'Overdue' | 'Partially returned';

export interface IssueLine {
  fileId: string;
  fileBarcode: string;
  /** File number for display. The API fills it so barcode-free screens need no lookup. */
  fileNumber?: string;
  returnedAt: string | null;
}

/** `issue_file_tbl`, extended to support the legacy multi-file issue flow. */
export interface IssueRecord {
  id: string;
  receiptNumber: string;
  /** Borrower — a registered employee or a walk-in depositor code. */
  borrowerType: 'Employee' | 'Depositor';
  borrowerName: string;
  borrowerEmployeeCode: string;
  department: string;
  purpose: string;
  lines: IssueLine[];
  issuedAt: string;
  dueAt: string;
  returnedAt: string | null;
  status: IssueStatus;
  remark: string;
  issuedBy: string;
  createdAt: string;
}

export type MovementKind =
  'Issue' | 'Return' | 'Location change' | 'Digitization' | 'File created' | 'Relocation';

export interface MovementEvent {
  id: string;
  kind: MovementKind;
  fileId: string;
  fileBarcode: string;
  /** File number for display; see IssueLine. */
  fileNumber?: string;
  subject: string;
  from: string;
  to: string;
  actor: string;
  at: string;
  detail: string;
  issueId?: string;
}

// ------------------------------------------------------------------- audit log

export type AuditAction =
  | 'Login'
  | 'Logout'
  | 'Create'
  | 'Update'
  | 'Delete'
  | 'Issue'
  | 'Return'
  | 'Relocate'
  | 'Approve'
  | 'Reject'
  | 'Export'
  | 'View';

export interface AuditEntry {
  id: string;
  action: AuditAction;
  entity: string;
  entityId: string;
  actor: string;
  role: Role;
  at: string;
  ip: string;
  before: string;
  after: string;
  summary: string;
}

// -------------------------------------------------------------- digitization

export type PageStatus =
  'Pending review' | 'Approved' | 'Rejected' | 'Duplicate' | 'Active' | 'Processing';

/**
 * One scanned page of a file (page-by-page digitization). Scans live on the
 * file — there are no employee batches — and the Digitization section is the
 * pending-review queue across files.
 */
export interface FileScan {
  id: string;
  /** Frontend file id (route param); '' when the enrich pass could not resolve the barcode. */
  fileId: string;
  fileBarcode: string;
  /** File number for display. The API fills it so barcode-free screens need no lookup. */
  fileNumber?: string;
  filename: string;
  pageNo: number;
  version: number;
  /** Physical sheet size; same options as the file (A0–A4, Other). */
  documentSize: string;
  status: PageStatus;
  note: string;
  uploadedAt: string;
  uploadedBy: string;
  hasDocument?: boolean;
  contentType?: string;
  sizeBytes?: number;
  sha256?: string;
  /** Pages in a stored PDF; absent when the count is unknown. */
  pageCount?: number;
  /** 1-based page inside a multi-page PDF that this row represents. */
  pageIndex?: number;
  /** Immutable attachment that produced this page through a Studio PDF import. */
  sourceAttachmentFileName?: string;
  /** Attachment version selected for the Studio PDF import. */
  sourceAttachmentVersion?: number;
  /** Stable Studio import attempt that produced this page. */
  studioPdfImportJobId?: string;
  /** SHA-256 of the immutable source attachment selected for import. */
  sourceSha256?: string;
  /** Composition order inside the file; the studio reorders freely. */
  orderIndex?: number;
  /** Opaque precondition for saving a changed composition order; ignores status and source edits. */
  orderRevision?: string;
  /** Opaque precondition for other operations that depend on the full workspace state. */
  workspaceRevision?: string;
  /** Opaque precondition for editing this page's processed source. */
  sourceRevision?: string;
  /** Horizontal resolution read at upload; the DPI gate's evidence. */
  dpi?: number;
  /** Local adapter retry identity for the upload operation that created this scan version. */
  uploadOperationId?: string;
  /** Original scan row targeted by the upload; stable across rescan versions. */
  uploadTargetScanId?: string;
  /** Label of the applied enhancement, e.g. "deskewed" or "rotated 90°". */
  enhancement?: string;
  /** A processed (enhanced/rotated) copy exists; the original is kept. */
  hasProcessed?: boolean;
  /** Extracted OCR text of the page; searchable through the registry search. */
  ocrText?: string;
  ocrRevision?: number;
  /** Provenance of saved scan text; `manual` may represent a deliberate blank. */
  ocrTextSource?: string;
  /** Who last corrected the OCR text by hand, and when. */
  ocrEditedBy?: string;
  ocrEditedAt?: string;
}

export type ScanOcrJobStatus = 'Queued' | 'Running' | 'Completed' | 'Failed';
export type ScanOcrSourceVariant = 'original' | 'processed';

/** Persisted OCR execution snapshot for one scan revision and source variant. */
export interface ScanOcrJob {
  id: string;
  scanId: string;
  sourceRevision: string;
  sourceVariant: ScanOcrSourceVariant;
  engine: string;
  languages: string;
  model: string;
  status: ScanOcrJobStatus;
  stage: string;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  totalPages: number | null;
  pagesCompleted: number;
  savedPages: number;
  blankPages: number;
  failedPages: number;
  skippedCorrections: number;
  resultRevision: number | null;
  failureCode: string | null;
}

/** A generated PDF deliverable built from a file's approved scan pages. */
export interface DocumentDerivative {
  id: string;
  fileId: string;
  fileBarcode: string;
  fileNumber?: string;
  kind: string;
  filename: string;
  sizeBytes?: number;
  sha256?: string;
  pageCount: number;
  /** Which scan versions the deliverable was built from, for provenance. */
  sourceVersions: string;
  includesOcrText: boolean;
  /** Machine-readable text-layer outcome for newly generated PDFs; absent for legacy rows. */
  textLayerOutcome?: string;
  /** Exact source and per-output-page text provenance for newly generated PDFs. */
  provenance?: PdfDerivativeProvenance;
  /** Caller operation identity for replay-safe Studio builds. */
  buildOperationId?: string;
  /** Opaque request receipt used to reject operation ID reuse with changed inputs. */
  buildRequestFingerprint?: string;
  createdAt: string;
  createdBy: string;
  /**
   * Round 4: a built PDF waits for reviewer sign-off before it counts as the
   * file's deliverable. Old builds keep their place in the history either way.
   */
  status: 'Pending approval' | 'Approved' | 'Rejected';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  /** Set when this build is a compressed copy of another stored version. */
  compressedFrom?: string;
  compressionLevel?: string;
  savedPercent?: number;
}

export interface PdfDerivativeProvenance {
  schemaVersion: number;
  operation: string;
  sourceKind: string;
  sourceId?: number | string;
  sourceVersion?: number;
  sourceSha256?: string;
  sourceOcrRevision?: number;
  sourceVariant?: string;
  parentDerivativeId?: number | string;
  pages: PdfPageProvenance[];
}

export interface PdfPageProvenance {
  outputPage: number;
  scanId?: number | string;
  scanPageNo?: number;
  scanVersion?: number;
  sourceVariant?: string;
  sourceSha256?: string;
  sourceSettings?: string;
  ocrRevision?: number;
  textSource: string;
  textOutcome: string;
}

export type CustodyDirection = 'Intake' | 'Return';

/**
 * One handover in the digitization custody chain (work plan §3.8): an intake —
 * a department's files received and counted for digitization — or a return,
 * the handover sign-off back to the department. Rows are immutable;
 * corrections are new events, never edits.
 */
export interface CustodyEvent {
  id: string;
  direction: CustodyDirection;
  /** Free-text digitization batch / reference the handover is tied to. */
  batchRef: string;
  department: string;
  vendor: string;
  /** Files declared by the department (intake) or leaving the room (return). */
  fileCount: number;
  /** Files actually counted; null until the intake side is reconciled. */
  reconciledCount?: number | null;
  /** Who ran the reconciliation count, and when (intakes only). */
  reconciledBy?: string | null;
  reconciledAt?: string | null;
  /** Files already returned against this intake (intakes only). */
  returnedCount?: number;
  /** The intake a return was recorded against, when it was. */
  sourceCustodyId?: string | null;
  recordedBy: string;
  recordedAt: string;
  signedOffBy?: string | null;
  signedOffAt?: string | null;
  remarks: string;
}

/** A managed department (round 3): names and codes maintained in one place. */
export interface Department {
  id: string;
  name: string;
  code: string;
  remarks: string;
  /** Employees currently filed under the department; blocks deletion when > 0. */
  employeeCount: number;
  createdAt: string;
}

/** `upload_map` — scanned room/area maps attached to a file. */
export interface MapUpload {
  /** Id of the file this page belongs to; lets screens link to it without a barcode lookup. */
  fileId?: string;
  id: string;
  fileBarcode: string;
  /** File number for display. The API fills it so barcode-free screens need no lookup. */
  fileNumber?: string;
  filename: string;
  pageNo: number;
  version: number;
  status: PageStatus;
  uploadedAt: string;
  uploadedBy: string;
  sizeKb: number;
  hasDocument?: boolean;
  contentType?: string;
  sizeBytes?: number;
  sha256?: string;
  /** Pages in a stored PDF; absent when the count is unknown. */
  pageCount?: number;
  /** 1-based page inside a multi-page PDF that this row represents. */
  pageIndex?: number;
}

/** File-level attachment metadata. Uploaded bytes are served by an authenticated endpoint. */
export interface RecordFileDocument {
  id: string;
  fileId: string;
  fileBarcode: string;
  version: number;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedAt: string;
  uploadedBy: string;
  /** Pages in a stored PDF; absent when the count is unknown. */
  pageCount?: number;
  studioImportPending?: boolean;
  /** Stable upload identity used to reconcile a retry with the server record. */
  uploadOperationId?: string;
}

export type DocumentOcrJobStatus = 'Queued' | 'Running' | 'Completed' | 'Failed';

export interface DocumentOcrPageOutcome {
  page: number;
  outcome: 'success' | 'blank' | 'failure' | 'skipped_correction' | 'preserved_legacy';
  failureCode: string | null;
}

/** Persisted OCR rerun state for one exact, immutable attachment version. */
export interface DocumentOcrJob {
  id: string;
  fileId: string;
  documentId: string;
  sourceVersion: number;
  engine: string | null;
  languages: string | null;
  model: string | null;
  status: DocumentOcrJobStatus;
  stage: string;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  totalPages: number | null;
  pagesCompleted: number;
  pagesSucceeded: number;
  pagesBlank: number;
  pagesFailed: number;
  pagesSkippedCorrections?: number;
  pagesPreservedLegacy?: number;
  pageOutcomes: DocumentOcrPageOutcome[];
  resultRevision: number | null;
  failureCode: string | null;
}

export type StudioPdfImportJobStatus = 'Requested' | 'Queued' | 'Running' | 'Completed' | 'Failed';

/** Durable import state for one exact PDF attachment version selected for Studio. */
export interface StudioPdfImportJob {
  id: string;
  fileId: string;
  documentId: string;
  sourceVersion: number;
  sourceSha256: string;
  mode: 'Append' | 'Replace';
  expectedWorkspaceRevision: string | null;
  status: StudioPdfImportJobStatus;
  stage: string;
  requestedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  totalPages: number | null;
  pagesImported: number;
  failureCode: string | null;
}

/** Latest failed durable Studio import for one exact PDF attachment. */
export interface StudioPdfImportFailure {
  documentId: string;
  filename: string;
  jobId: string;
  sourceVersion: number;
  status: 'Failed';
  stage: string;
  requestedAt: string;
  finishedAt: string | null;
  totalPages: number | null;
  pagesImported: number;
  failureCode: string | null;
}

// ------------------------------------------------------------------- barcodes

export type BarcodeSubject = 'File' | 'Shelf' | 'Almirah' | 'Section' | 'Room' | 'Area';

export interface BarcodePayload {
  subject: BarcodeSubject;
  /** Symbology: Code128 for linear labels, QR for scanner-to-URL. */
  symbology: 'Code128' | 'QR';
  value: string;
  label: string;
  meta: string;
  valid: boolean;
  reason?: string;
}

export interface BarcodeJob {
  id: string;
  subject: BarcodeSubject;
  targetId: string;
  label: string;
  symbology: 'Code128' | 'QR';
  value: string;
  quantity: number;
  requestedBy: string;
  createdAt: string;
  status: 'Queued' | 'Printed' | 'Cancelled';
}

export interface ScanResult {
  ok: boolean;
  payload: BarcodePayload | null;
  message: string;
}

// ---------------------------------------------------------------- bulk ingest

export interface BulkImportRow {
  rowNo: number;
  fileBarcode: string;
  subject: string;
  shelfBarcode: string;
  result: 'Accepted' | 'Duplicate barcode' | 'Unknown shelf' | 'Inactive shelf' | 'Invalid row';
  detail: string;
}

export interface BulkImportJob {
  id: string;
  filename: string;
  folder: string;
  createdAt: string;
  createdBy: string;
  status: 'Validated' | 'Committed' | 'Failed';
  accepted: number;
  rejected: number;
  duplicates: number;
}

/** Local persisted job data keeps its rows; API job reads return the bounded summary above. */
export interface BulkImportJobRecord extends BulkImportJob {
  rows: BulkImportRow[];
}

export type BulkImportJobSummary = BulkImportJob;

// ------------------------------------------------------------------- reports

export type ReportKey =
  | 'issue-register'
  | 'return-register'
  | 'movement-log'
  | 'file-registry'
  | 'digitization-progress'
  | 'login-history'
  | 'location-occupancy'
  | 'overdue-files';

export interface ReportDefinition {
  key: ReportKey;
  title: string;
  description: string;
  columns: string[];
  legacySource: string;
}

export interface DashboardStats {
  totalRecords: number;
  /** True registry count in API mode; historical reference estimate in local demo mode. */
  registryTotalKind?: 'measured' | 'demo-estimate';
  registryCountAsOf?: string;
  /** Records with a recorded physical shelf assignment and the denominator used. */
  mappedRecords?: number;
  mappingDenominator?: number;
  mappedPercent: number;
  issuedNow: number;
  dueToday: number;
  digitizationPercent: number;
  overdueCount: number;
  roomCount: number;
  activeBorrowers: number;
  pendingApprovals: number;
}

// ------------------------------------------------------------------- timeline

export interface TimelineEvent {
  id: string;
  label: string;
  date: string;
  actor: string;
  detail: string;
  tone: 'default' | 'success' | 'warning' | 'danger';
}

/** Editorial cards used by the masonry knowledge surface. */
export interface GalleryItem {
  id: string;
  title: string;
  text: string;
  height: number;
}
