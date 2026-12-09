/**
 * DTO → frontend type mapping for the HTTP adapter.
 *
 * The API speaks in integer ids and PascalCase DTOs; the frontend contract uses
 * string ids and a flatter shape. All of that difference is absorbed here so
 * the adapters above deal only in frontend types.
 *
 * Fields the API does not carry are mapped deliberately rather than left
 * undefined, and each one is commented: a silent `undefined` in a field the UI
 * renders is worse than a documented placeholder.
 */

import type {
  DocumentDerivative,
  DocumentOcrJob,
  AppUser,
  Area,
  AuditEntry,
  BarcodeJob,
  BarcodePayload,
  BulkImportJob,
  BulkImportJobSummary,
  BulkImportRow,
  CustodyEvent,
  Department,
  DashboardStats,
  Employee,
  FileScan,
  IssueLine,
  IssueRecord,
  LoginHistoryEntry,
  MapUpload,
  MovementEvent,
  RecordFile,
  RecordFileDocument,
  ReportDefinition,
  Room,
  ScanResult,
  ScanOcrJob,
  ScanOcrJobStatus,
  ScanOcrSourceVariant,
  Section,
  StudioPdfImportFailure,
  StudioPdfImportJob,
  Shelf,
  StorageUnit,
  TimelineEvent,
} from '../../types';
import type { ReportKey } from '../../types';
import { toId } from './client';
import { cleanDisplayText } from '../../lib/utils';

export const str = (value: unknown): string =>
  value === null || value === undefined ? '' : cleanDisplayText(String(value));

export const num = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

// ---------------------------------------------------------------- identity

export function toAppUser(dto: Record<string, unknown>): AppUser {
  return {
    id: toId(dto.id as number),
    userName: str(dto.userName),
    displayName: str(dto.displayName),
    role: str(dto.role) as AppUser['role'],
    employeeCode: dto.employeeCode ? str(dto.employeeCode) : undefined,
    active: dto.active === true,
    lastLoginAt: str(dto.lastLoginAt),
  };
}

// --------------------------------------------------------------- locations

export function toShelf(dto: Record<string, unknown>, almirahId: string): Shelf {
  return {
    id: toId(dto.id as number),
    almirahId,
    barcode: str(dto.barcode),
    code: str(dto.code),
    name: str(dto.name),
    status: str(dto.status) as Shelf['status'],
    capacity: num(dto.capacity, 80),
    occupied: num(dto.occupied),
    position: num(dto.position),
  };
}

export function toUnit(dto: Record<string, unknown>, roomId: string): StorageUnit {
  const id = toId(dto.id as number);
  const shelves = Array.isArray(dto.shelves)
    ? (dto.shelves as Record<string, unknown>[]).map((shelf) => toShelf(shelf, id))
    : [];

  return {
    id,
    roomId,
    sectionId: '',
    barcode: str(dto.barcode),
    code: str(dto.code),
    name: str(dto.name),
    type: (str(dto.type) || 'Almirah') as StorageUnit['type'],
    status: str(dto.status) as StorageUnit['status'],
    x: num(dto.x),
    y: num(dto.y),
    width: num(dto.width),
    height: num(dto.height),
    shelves,
  };
}

export function toSection(dto: Record<string, unknown>, roomId: string): Section {
  const units = Array.isArray(dto.storageUnits)
    ? (dto.storageUnits as Record<string, unknown>[]).map((unit) => {
        const mapped = toUnit(unit, roomId);
        mapped.sectionId = toId(dto.id as number);
        return mapped;
      })
    : [];

  return {
    id: toId(dto.id as number),
    roomId,
    code: str(dto.code),
    name: str(dto.name),
    status: str(dto.status) as Section['status'],
    // The API does not expose section timestamps; the UI only shows them as
    // metadata, so an empty string is honest rather than a fabricated date.
    createdAt: '',
    updatedAt: '',
    // Units are attached by toRoom, which also needs them on the room itself.
    ...({ storageUnits: units } as Record<string, unknown>),
  } as Section;
}

export function toRoom(dto: Record<string, unknown>): Room {
  const roomId = toId(dto.id as number);

  // The API returns each room's units once, in `storageUnits`, and repeats them
  // per section. Build each unit exactly once and share the object, so the two
  // views cannot disagree about a unit's sectionId or its shelves.
  const unitById = new Map<string, StorageUnit>();

  const sections = Array.isArray(dto.sections)
    ? (dto.sections as Record<string, unknown>[]).map((sectionDto) => {
        const sectionId = toId(sectionDto.id as number);
        const own: StorageUnit[] = [];

        for (const unitDto of (sectionDto.storageUnits ?? []) as Record<string, unknown>[]) {
          const unit = toUnit(unitDto, roomId);
          unit.sectionId = sectionId;
          unitById.set(unit.id, unit);
          own.push(unit);
        }

        return {
          id: sectionId,
          roomId,
          code: str(sectionDto.code),
          name: str(sectionDto.name),
          status: str(sectionDto.status) as Section['status'],
          // The API does not expose section timestamps; the UI shows them only
          // as metadata, so an empty string is honest rather than invented.
          createdAt: '',
          updatedAt: '',
          storageUnits: own,
        } as Section & { storageUnits: StorageUnit[] };
      })
    : [];

  // A unit listed on the room but attached to no section would otherwise vanish.
  for (const unitDto of (dto.storageUnits ?? []) as Record<string, unknown>[]) {
    const id = toId(unitDto.id as number);
    if (!unitById.has(id)) unitById.set(id, toUnit(unitDto, roomId));
  }

  return {
    id: roomId,
    code: str(dto.code),
    name: str(dto.name),
    building: str(dto.building),
    floor: str(dto.floor),
    occupancy: num(dto.occupancy),
    capacity: num(dto.capacity),
    status: str(dto.status) as Room['status'],
    sections: sections as Section[],
    storageUnits: [...unitById.values()],
  };
}

export function toArea(dto: Record<string, unknown>): Area {
  return {
    id: toId(dto.id as number),
    name: str(dto.name),
    pincode: str(dto.pincode),
    // The API sends a boolean; the UI colours on the word.
    status: dto.active === true ? 'Active' : 'Inactive',
  };
}

// ------------------------------------------------------------------- files

export function toFile(dto: Record<string, unknown>): RecordFile {
  const fileBarcode = str(dto.fileBarcode);
  return {
    id: toId(dto.id as number),
    fileBarcode,
    // The API has no separate rfId column; the legacy alias is the barcode.
    rfId: fileBarcode,
    fileNumber: str(dto.fileNumber),
    subject: str(dto.subject),
    department: str(dto.department),
    year: num(dto.year),
    fileType: str(dto.fileType) as RecordFile['fileType'],
    recordKind: str(dto.recordKind) as RecordFile['recordKind'],
    documentSize: str(dto.documentSize) as RecordFile['documentSize'],
    eOfficeReference: str(dto.eOfficeReference) || undefined,
    status: str(dto.status) as RecordFile['status'],
    location: str(dto.location),
    roomId: dto.roomId === null || dto.roomId === undefined ? '' : toId(dto.roomId as number),
    sectionId:
      dto.sectionId === null || dto.sectionId === undefined ? '' : toId(dto.sectionId as number),
    section: str(dto.section),
    almirahId:
      dto.almirahId === null || dto.almirahId === undefined ? '' : toId(dto.almirahId as number),
    almirah: str(dto.almirah),
    shelfId: dto.shelfId === null || dto.shelfId === undefined ? '' : toId(dto.shelfId as number),
    shelf: str(dto.shelf),
    shelfBarcode: str(dto.shelfBarcode),
    position: num(dto.position),
    pincode: str(dto.pincode),
    area: str(dto.area),
    propertyNo: str(dto.propertyNo),
    propertyArea: str(dto.propertyArea),
    dealer: str(dto.dealer),
    codalLife: str(dto.codalLife),
    createdAt: str(dto.createdAt),
    createdBy: str(dto.createdBy),
    updatedAt: str(dto.updatedAt),
    updatedBy: str(dto.updatedBy),
    lastMovement: str(dto.lastMovement),
    holder: dto.holder ? str(dto.holder) : undefined,
    holderEmployeeCode: dto.holderEmployeeCode ? str(dto.holderEmployeeCode) : undefined,
    description: str(dto.description),
    matchedVia: dto.matchedVia === 'ocr' ? 'ocr' : undefined,
  };
}

// ------------------------------------------------------------------ issues

export function toIssue(dto: Record<string, unknown>): IssueRecord {
  const issuedAt = str(dto.issuedAt);
  return {
    id: toId(dto.id as number),
    receiptNumber: str(dto.receiptNumber),
    borrowerType: str(dto.borrowerType) as IssueRecord['borrowerType'],
    borrowerName: str(dto.borrowerName),
    borrowerEmployeeCode: str(dto.borrowerEmployeeCode),
    department: str(dto.department),
    purpose: str(dto.purpose),
    lines: (Array.isArray(dto.lines) ? (dto.lines as Record<string, unknown>[]) : []).map(
      (line): IssueLine => ({
        fileId: toId(line.fileId as number),
        fileBarcode: str(line.fileBarcode),
        fileNumber: line.fileNumber ? str(line.fileNumber) : undefined,
        returnedAt: line.returnedAt ? str(line.returnedAt) : null,
      }),
    ),
    issuedAt,
    dueAt: str(dto.dueAt),
    returnedAt: dto.returnedAt ? str(dto.returnedAt) : null,
    status: str(dto.status) as IssueRecord['status'],
    remark: str(dto.remark),
    issuedBy: str(dto.issuedBy),
    // The API has no separate createdAt; the receipt is created when issued.
    createdAt: issuedAt,
  };
}

// --------------------------------------------------------------- movement

export function toMovement(dto: Record<string, unknown>): MovementEvent {
  return {
    id: toId(dto.id as number),
    kind: str(dto.kind) as MovementEvent['kind'],
    fileId: toId(dto.fileId as number),
    fileBarcode: str(dto.fileBarcode),
    fileNumber: dto.fileNumber ? str(dto.fileNumber) : undefined,
    subject: str(dto.subject),
    from: str(dto.from),
    to: str(dto.to),
    actor: str(dto.actor),
    at: str(dto.at),
    detail: str(dto.detail),
    issueId:
      dto.issueId === null || dto.issueId === undefined ? undefined : toId(dto.issueId as number),
  };
}

// ------------------------------------------------------------------ audit

export function toAuditEntry(dto: Record<string, unknown>): AuditEntry {
  return {
    id: toId(dto.id as number),
    action: str(dto.action) as AuditEntry['action'],
    entity: str(dto.entity),
    entityId: str(dto.entityId),
    actor: str(dto.actor),
    role: str(dto.role) as AuditEntry['role'],
    at: str(dto.at),
    ip: str(dto.ip),
    before: str(dto.before),
    after: str(dto.after),
    summary: str(dto.summary),
  };
}

export function toLoginHistory(dto: Record<string, unknown>): LoginHistoryEntry {
  return {
    id: toId(dto.id as number),
    userName: str(dto.userName),
    role: str(dto.role) as LoginHistoryEntry['role'],
    channel: str(dto.channel) as LoginHistoryEntry['channel'],
    ip: str(dto.ip),
    userAgent: str(dto.userAgent),
    loginAt: str(dto.loginAt),
    logoutAt: dto.logoutAt ? str(dto.logoutAt) : null,
    outcome: str(dto.outcome) as LoginHistoryEntry['outcome'],
    detail: str(dto.detail),
  };
}

// ------------------------------------------------------------------ people

export function toEmployee(dto: Record<string, unknown>): Employee {
  return {
    id: toId(dto.id as number),
    employeeCode: str(dto.employeeCode),
    prefix: str(dto.prefix),
    name: str(dto.name),
    fatherName: str(dto.fatherName),
    gender: (str(dto.gender) || 'Male') as Employee['gender'],
    dateOfBirth: str(dto.dateOfBirth),
    department: str(dto.department),
    designation: str(dto.designation),
    email: str(dto.email),
    mobile: str(dto.mobile),
    pan: str(dto.pan),
    aadhaar: str(dto.aadhaar),
    role: str(dto.role) as Employee['role'],
    gradePay: str(dto.gradePay),
    payScale: str(dto.payScale),
    status: str(dto.status) as Employee['status'],
    createdAt: str(dto.createdAt),
    modifiedAt: str(dto.modifiedAt),
  };
}

// ----------------------------------------------------------- digitization

export function toFileScan(dto: Record<string, unknown>): FileScan {
  return {
    id: toId(dto.id as number),
    fileId: dto.fileId == null ? '' : toId(dto.fileId as number),
    fileBarcode: str(dto.fileBarcode),
    fileNumber: dto.fileNumber ? str(dto.fileNumber) : undefined,
    filename: str(dto.fileName),
    pageNo: num(dto.pageNo, 1),
    version: num(dto.version, 1),
    documentSize: str(dto.documentSize),
    status: str(dto.status) as FileScan['status'],
    note: str(dto.note),
    uploadedAt: str(dto.uploadedAt),
    uploadedBy: str(dto.uploadedBy),
    hasDocument: dto.hasDocument === true,
    contentType: dto.contentType ? str(dto.contentType) : undefined,
    sizeBytes: dto.sizeBytes == null ? undefined : num(dto.sizeBytes),
    sha256: dto.sha256 ? str(dto.sha256) : undefined,
    pageCount: dto.pageCount == null ? undefined : num(dto.pageCount),
    pageIndex: dto.pageIndex == null ? undefined : num(dto.pageIndex),
    sourceAttachmentFileName: str(dto.sourceAttachmentFileName) || undefined,
    sourceAttachmentVersion:
      dto.sourceAttachmentVersion == null ? undefined : num(dto.sourceAttachmentVersion),
    studioPdfImportJobId: str(dto.studioPdfImportJobId) || undefined,
    sourceSha256: str(dto.sourceSha256) || undefined,
    orderIndex: num(dto.orderIndex),
    orderRevision: dto.orderRevision ? str(dto.orderRevision) : undefined,
    workspaceRevision: dto.workspaceRevision ? str(dto.workspaceRevision) : undefined,
    sourceRevision: dto.sourceRevision ? str(dto.sourceRevision) : undefined,
    dpi: dto.dpi == null ? undefined : num(dto.dpi),
    enhancement: str(dto.enhancement) || undefined,
    hasProcessed: dto.hasProcessed === true,
    ocrText: dto.ocrText == null ? undefined : String(dto.ocrText),
    ocrRevision: dto.ocrRevision == null ? undefined : num(dto.ocrRevision),
    ocrTextSource: str(dto.ocrTextSource) || undefined,
  };
}

export function toScanOcrJob(dto: Record<string, unknown>): ScanOcrJob {
  const status = str(dto.status);
  const variant = str(dto.sourceVariant);
  return {
    id: str(dto.id),
    scanId: toId(dto.scanId as number),
    sourceRevision: str(dto.sourceRevision),
    sourceVariant: variant === 'processed' ? 'processed' : ('original' as ScanOcrSourceVariant),
    engine: str(dto.engine),
    languages: str(dto.languages),
    model: str(dto.model),
    status:
      status === 'Queued' || status === 'Running' || status === 'Completed' || status === 'Failed'
        ? (status as ScanOcrJobStatus)
        : 'Failed',
    stage: str(dto.stage),
    requestedAt: str(dto.requestedAt),
    startedAt: dto.startedAt == null ? null : str(dto.startedAt),
    finishedAt: dto.finishedAt == null ? null : str(dto.finishedAt),
    totalPages: dto.totalPages == null ? null : num(dto.totalPages),
    pagesCompleted: num(dto.pagesCompleted),
    savedPages: num(dto.savedPages),
    blankPages: num(dto.blankPages),
    failedPages: num(dto.failedPages),
    skippedCorrections: num(dto.skippedCorrections),
    resultRevision: dto.resultRevision == null ? null : num(dto.resultRevision),
    failureCode: dto.failureCode == null ? null : str(dto.failureCode),
  };
}

// ------------------------------------------------------------- custody chain

export function toCustodyEvent(dto: Record<string, unknown>): CustodyEvent {
  return {
    id: toId(dto.id as number),
    direction: str(dto.direction) as CustodyEvent['direction'],
    batchRef: str(dto.batchRef),
    department: str(dto.department),
    vendor: str(dto.vendor),
    fileCount: num(dto.fileCount),
    reconciledCount: dto.reconciledCount == null ? null : num(dto.reconciledCount),
    reconciledBy: dto.reconciledBy ? str(dto.reconciledBy) : null,
    reconciledAt: dto.reconciledAt ? str(dto.reconciledAt) : null,
    returnedCount: dto.returnedCount == null ? 0 : num(dto.returnedCount),
    sourceCustodyId: dto.sourceCustodyId ? toId(dto.sourceCustodyId as number) : null,
    recordedBy: str(dto.recordedBy),
    recordedAt: str(dto.recordedAt),
    signedOffBy: dto.signedOffBy ? str(dto.signedOffBy) : null,
    signedOffAt: dto.signedOffAt ? str(dto.signedOffAt) : null,
    remarks: str(dto.remarks),
  };
}

export function toDepartment(dto: Record<string, unknown>): Department {
  return {
    id: toId(dto.id as number),
    name: str(dto.name),
    code: str(dto.code),
    remarks: str(dto.remarks),
    employeeCount: num(dto.employeeCount),
    createdAt: str(dto.createdAt),
  };
}

export function toMapUpload(dto: Record<string, unknown>): MapUpload {
  return {
    id: toId(dto.id as number),
    // The API sends `fileBarcode`; `barcode` was a mismatch that left this empty.
    fileBarcode: str(dto.fileBarcode ?? dto.barcode),
    fileNumber: dto.fileNumber ? str(dto.fileNumber) : undefined,
    fileId: dto.fileId == null ? undefined : toId(dto.fileId as number),
    filename: str(dto.fileName),
    pageNo: num(dto.pageNo, 1),
    version: num(dto.version, 1),
    status: str(dto.status) as MapUpload['status'],
    uploadedAt: str(dto.uploadedAt),
    uploadedBy: str(dto.uploadedBy),
    sizeKb: num(dto.sizeKb),
    hasDocument: dto.hasDocument === true,
    contentType: dto.contentType ? str(dto.contentType) : undefined,
    sizeBytes: dto.sizeBytes == null ? undefined : num(dto.sizeBytes),
    sha256: dto.sha256 ? str(dto.sha256) : undefined,
    pageCount: dto.pageCount == null ? undefined : num(dto.pageCount),
    pageIndex: dto.pageIndex == null ? undefined : num(dto.pageIndex),
  };
}

export function toRecordFileDocument(dto: Record<string, unknown>): RecordFileDocument {
  return {
    id: toId(dto.id as number),
    fileId: toId(dto.fileId as number),
    fileBarcode: str(dto.fileBarcode),
    version: num(dto.version, 1),
    filename: str(dto.fileName),
    contentType: str(dto.contentType),
    sizeBytes: num(dto.sizeBytes),
    sha256: str(dto.sha256),
    uploadedAt: str(dto.uploadedAt),
    uploadedBy: str(dto.uploadedBy),
    pageCount: dto.pageCount == null ? undefined : num(dto.pageCount),
    studioImportPending: dto.studioImportPending === true,
    uploadOperationId: dto.uploadOperationId ? str(dto.uploadOperationId) : undefined,
  };
}

export function toDocumentOcrJob(dto: Record<string, unknown>): DocumentOcrJob {
  const status = str(dto.status);
  return {
    id: str(dto.id),
    fileId: toId(dto.fileId as number),
    documentId: toId(dto.documentId as number),
    sourceVersion: num(dto.sourceVersion),
    engine: dto.engine == null ? null : str(dto.engine),
    languages: dto.languages == null ? null : str(dto.languages),
    model: dto.model == null ? null : str(dto.model),
    status:
      status === 'Queued' || status === 'Running' || status === 'Completed' || status === 'Failed'
        ? status
        : 'Failed',
    stage: str(dto.stage),
    requestedAt: str(dto.requestedAt),
    startedAt: dto.startedAt == null ? null : str(dto.startedAt),
    finishedAt: dto.finishedAt == null ? null : str(dto.finishedAt),
    totalPages: dto.totalPages == null ? null : num(dto.totalPages),
    pagesCompleted: num(dto.pagesCompleted),
    pagesSucceeded: num(dto.pagesSucceeded),
    pagesBlank: num(dto.pagesBlank),
    pagesFailed: num(dto.pagesFailed),
    pagesSkippedCorrections:
      typeof dto.pagesSkippedCorrections === 'number' &&
      Number.isInteger(dto.pagesSkippedCorrections) &&
      dto.pagesSkippedCorrections >= 0
        ? dto.pagesSkippedCorrections
        : undefined,
    pagesPreservedLegacy:
      typeof dto.pagesPreservedLegacy === 'number' &&
      Number.isInteger(dto.pagesPreservedLegacy) &&
      dto.pagesPreservedLegacy >= 0
        ? dto.pagesPreservedLegacy
        : undefined,
    pageOutcomes: Array.isArray(dto.pageOutcomes)
      ? dto.pageOutcomes.flatMap((item) => {
          if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
          const outcome = item as Record<string, unknown>;
          const page = num(outcome.page);
          const kind = str(outcome.outcome);
          if (!Number.isInteger(page) || page <= 0) return [];
          if (
            kind !== 'success' &&
            kind !== 'blank' &&
            kind !== 'failure' &&
            kind !== 'skipped_correction' &&
            kind !== 'preserved_legacy'
          )
            return [];
          return [
            {
              page,
              outcome: kind,
              failureCode: outcome.failureCode == null ? null : str(outcome.failureCode),
            },
          ];
        })
      : [],
    resultRevision: dto.resultRevision == null ? null : num(dto.resultRevision),
    failureCode: dto.failureCode == null ? null : str(dto.failureCode),
  };
}

export function toStudioPdfImportJob(dto: Record<string, unknown>): StudioPdfImportJob {
  const status = str(dto.status);
  return {
    id: str(dto.id),
    fileId: toId(dto.fileId as number),
    documentId: toId(dto.documentId as number),
    sourceVersion: num(dto.sourceVersion),
    sourceSha256: str(dto.sourceSha256),
    mode: str(dto.mode) === 'Replace' ? 'Replace' : 'Append',
    expectedWorkspaceRevision:
      dto.expectedWorkspaceRevision == null ? null : str(dto.expectedWorkspaceRevision),
    status:
      status === 'Requested' ||
      status === 'Queued' ||
      status === 'Running' ||
      status === 'Completed' ||
      status === 'Failed'
        ? status
        : 'Failed',
    stage: str(dto.stage),
    requestedAt: str(dto.requestedAt),
    startedAt: dto.startedAt == null ? null : str(dto.startedAt),
    finishedAt: dto.finishedAt == null ? null : str(dto.finishedAt),
    totalPages: dto.totalPages == null ? null : num(dto.totalPages),
    pagesImported: num(dto.pagesImported),
    failureCode: dto.failureCode == null ? null : str(dto.failureCode),
  };
}

export function toStudioPdfImportFailure(dto: Record<string, unknown>): StudioPdfImportFailure {
  return {
    documentId: toId(dto.documentId as number),
    filename: str(dto.fileName),
    jobId: str(dto.jobId),
    sourceVersion: num(dto.sourceVersion),
    status: 'Failed',
    stage: str(dto.stage),
    requestedAt: str(dto.requestedAt),
    finishedAt: dto.finishedAt == null ? null : str(dto.finishedAt),
    totalPages: dto.totalPages == null ? null : num(dto.totalPages),
    pagesImported: num(dto.pagesImported),
    failureCode: dto.failureCode == null ? null : str(dto.failureCode),
  };
}

// ------------------------------------------------------------------- bulk

export function toBulkJob(dto: Record<string, unknown>): BulkImportJob {
  return {
    id: toId(dto.id as number),
    filename: str(dto.fileName),
    folder: str(dto.folder),
    createdAt: str(dto.createdAt),
    createdBy: str(dto.createdBy),
    status: str(dto.status) as BulkImportJob['status'],
    rows: (Array.isArray(dto.rows) ? (dto.rows as Record<string, unknown>[]) : []).map(
      (row): BulkImportRow => ({
        rowNo: num(row.rowNo),
        fileBarcode: str(row.fileBarcode),
        subject: str(row.subject),
        shelfBarcode: str(row.shelfBarcode),
        result: str(row.result) as BulkImportRow['result'],
        detail: str(row.detail),
      }),
    ),
    accepted: num(dto.accepted),
    rejected: num(dto.rejected),
    duplicates: num(dto.duplicates),
  };
}

export function toBulkJobSummary(dto: Record<string, unknown>): BulkImportJobSummary {
  return {
    id: toId(dto.id as number),
    filename: str(dto.fileName),
    folder: str(dto.folder),
    createdAt: str(dto.createdAt),
    createdBy: str(dto.createdBy),
    status: str(dto.status) as BulkImportJob['status'],
    accepted: num(dto.accepted),
    rejected: num(dto.rejected),
    duplicates: num(dto.duplicates),
  };
}

// --------------------------------------------------------------- dashboard

export function toStats(dto: Record<string, unknown>): DashboardStats {
  return {
    totalRecords: num(dto.totalRecords),
    registryTotalKind: dto.registryTotalKind === 'demo-estimate' ? 'demo-estimate' : 'measured',
    registryCountAsOf: str(dto.registryCountAsOf),
    mappedRecords: num(dto.mappedRecords),
    mappingDenominator: num(dto.mappingDenominator),
    mappedPercent: num(dto.mappedPercent),
    issuedNow: num(dto.issuedNow),
    dueToday: num(dto.dueToday),
    digitizationPercent: num(dto.digitizationPercent),
    overdueCount: num(dto.overdueCount),
    roomCount: num(dto.roomCount),
    activeBorrowers: num(dto.activeBorrowers),
    pendingApprovals: num(dto.pendingApprovals),
  };
}

export function toTimeline(dto: Record<string, unknown>): TimelineEvent {
  return {
    id: str(dto.id),
    label: str(dto.label),
    date: str(dto.date),
    actor: str(dto.actor),
    detail: str(dto.detail),
    tone: (str(dto.tone) || 'default') as TimelineEvent['tone'],
  };
}

// --------------------------------------------------------------- barcodes

export function toPayload(dto: Record<string, unknown>): BarcodePayload {
  return {
    subject: str(dto.subject) as BarcodePayload['subject'],
    symbology: (str(dto.symbology) || 'Code128') as BarcodePayload['symbology'],
    value: str(dto.value),
    label: str(dto.label),
    meta: str(dto.meta),
    valid: dto.valid === true,
    reason: dto.reason ? str(dto.reason) : undefined,
  };
}

export function toScanResult(dto: Record<string, unknown>): ScanResult {
  return {
    ok: dto.ok === true,
    payload: dto.payload ? toPayload(dto.payload as Record<string, unknown>) : null,
    message: str(dto.message),
  };
}

export function toBarcodeJob(dto: Record<string, unknown>): BarcodeJob {
  return {
    id: toId(dto.id as number),
    subject: str(dto.subject) as BarcodeJob['subject'],
    targetId: str(dto.targetId),
    label: str(dto.label),
    // Print jobs are always Code 128; QR is a sticker variant of the same value.
    symbology: 'Code128',
    value: str(dto.value),
    quantity: num(dto.quantity),
    requestedBy: str(dto.requestedBy),
    createdAt: str(dto.createdAt),
    status: str(dto.status) as BarcodeJob['status'],
  };
}

// ---------------------------------------------------------------- reports

export function toReportDefinition(dto: Record<string, unknown>): ReportDefinition {
  return {
    key: str(dto.key) as ReportKey,
    title: str(dto.title),
    description: str(dto.description),
    columns: (Array.isArray(dto.columns) ? (dto.columns as unknown[]) : []).map(str),
    legacySource: str(dto.legacySource),
  };
}

export function toDerivative(dto: Record<string, unknown>): DocumentDerivative {
  return {
    id: String(dto.id),
    fileId: String(dto.fileId ?? ''),
    fileBarcode: str(dto.fileBarcode),
    fileNumber: str(dto.fileNumber) || undefined,
    kind: str(dto.kind) || 'Pdf',
    filename: str(dto.fileName),
    sizeBytes: dto.sizeBytes == null ? undefined : num(dto.sizeBytes),
    sha256: str(dto.sha256) || undefined,
    pageCount: num(dto.pageCount),
    sourceVersions: str(dto.sourceVersions),
    includesOcrText: dto.includesOcrText === true,
    textLayerOutcome: str(dto.textLayerOutcome) || undefined,
    provenance: toDerivativeProvenance(dto.provenance),
    buildOperationId: str(dto.buildOperationId) || undefined,
    createdAt: str(dto.createdAt),
    createdBy: str(dto.createdBy),
    status: (str(dto.status) || 'Pending approval') as DocumentDerivative['status'],
    reviewedBy: str(dto.reviewedBy) || undefined,
    reviewedAt: str(dto.reviewedAt) || undefined,
    reviewNote: str(dto.reviewNote) || undefined,
    compressedFrom: str(dto.compressedFrom) || undefined,
    compressionLevel: str(dto.compressionLevel) || undefined,
    savedPercent: dto.savedPercent == null ? undefined : num(dto.savedPercent),
  };
}

function toDerivativeProvenance(value: unknown): DocumentDerivative['provenance'] {
  if (!value || typeof value !== 'object') return undefined;
  const dto = value as Record<string, unknown>;
  const pages = Array.isArray(dto.pages) ? dto.pages : [];
  return {
    schemaVersion: num(dto.schemaVersion),
    operation: str(dto.operation),
    sourceKind: str(dto.sourceKind),
    sourceId: dto.sourceId == null ? undefined : num(dto.sourceId),
    sourceVersion: dto.sourceVersion == null ? undefined : num(dto.sourceVersion),
    sourceSha256: str(dto.sourceSha256) || undefined,
    sourceOcrRevision: dto.sourceOcrRevision == null ? undefined : num(dto.sourceOcrRevision),
    sourceVariant: str(dto.sourceVariant) || undefined,
    parentDerivativeId: dto.parentDerivativeId == null ? undefined : num(dto.parentDerivativeId),
    pages: pages.map((item): NonNullable<DocumentDerivative['provenance']>['pages'][number] => {
      const page = item as Record<string, unknown>;
      return {
        outputPage: num(page.outputPage),
        scanId: page.scanId == null ? undefined : num(page.scanId),
        scanPageNo: page.scanPageNo == null ? undefined : num(page.scanPageNo),
        scanVersion: page.scanVersion == null ? undefined : num(page.scanVersion),
        sourceVariant: str(page.sourceVariant) || undefined,
        sourceSha256: str(page.sourceSha256) || undefined,
        sourceSettings: str(page.sourceSettings) || undefined,
        ocrRevision: page.ocrRevision == null ? undefined : num(page.ocrRevision),
        textSource: str(page.textSource) || 'unknown',
        textOutcome: str(page.textOutcome) || 'unknown',
      };
    }),
  };
}
