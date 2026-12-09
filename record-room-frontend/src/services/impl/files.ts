/**
 * `file_tbl` registry.
 *
 * Validation mirrors legacy `File.php`: `checkfilebarcode` enforces the unique
 * index on `file_barcode`, `checkShelfBarcode` requires the referenced shelf to
 * exist and be active, and `getpincode` resolves the area → pincode lookup.
 */

import {
  err,
  ok,
  type Result,
  type DocumentOcrSnapshot,
  type FieldIssue,
  type FileQuery,
  type FilesApi,
  type ShelfFileSummary,
  type StudioPdfImportFailureList,
} from '../contracts';
import { newId, store, timestamp } from '../store';
import type { FileCreateInput, RecordFile, Room, Section, Shelf, StorageUnit } from '../../types';
import { log } from './audit';
import { locationsService } from './locations';
import { session } from './session';
import { buildPayload } from '../../lib/barcode';
import {
  addLocalRecordDocument,
  deleteLocalRecordDocument,
  getLocalDocumentOcr,
  getLocalDocumentOcrSnapshot,
  listLocalRecordDocuments,
  localRecordDocumentBlob,
  setLocalDocumentOcrPage,
} from './document-storage';

const MAX_POSITION = 100;
const RF_PREFIX = 'RF-';
const DEMO_REGISTRY_ESTIMATE = 2_478_450;

function matchSearch(file: RecordFile, needle: string): boolean {
  const haystack = [
    file.fileBarcode,
    file.rfId,
    file.fileNumber,
    file.subject,
    file.department,
    file.location,
    file.holder ?? '',
    file.area,
    file.dealer,
    file.recordKind ?? (file.fileType === 'Map' ? 'Map' : 'File'),
    file.documentSize ?? '',
    file.eOfficeReference ?? '',
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(needle);
}

function locationPath(
  room: Room | undefined,
  section: Section | undefined,
  unit: StorageUnit | undefined,
  shelf: Shelf | undefined,
) {
  return [room?.code, section?.code, unit?.code, shelf?.code].filter(Boolean).join(' / ');
}

/** Next RF id in the `RF-0000000000` series, based on the highest live value. */
export function nextFileBarcode(existing: RecordFile[]): string {
  const highest = existing.reduce((max, file) => {
    const digits = Number(file.fileBarcode.replace(/\D/g, ''));
    return Number.isFinite(digits) && digits > max ? digits : max;
  }, 1_200_000);
  return `${RF_PREFIX}${String(highest + 1).padStart(10, '0')}`;
}

export const filesService: FilesApi = {
  async list(query: FileQuery = {}) {
    const state = store.getState();
    const search = query.search?.trim().toLowerCase() ?? '';
    // §3.1: the registry search also covers the OCR text of digitized pages.
    // Barcodes matched only through OCR are flagged so the UI can say so.
    const ocrBarcodes = new Set(
      search
        ? state.scanPages
            .filter((row) => (row.ocrText ?? '').toLowerCase().includes(search))
            .map((row) => row.fileBarcode)
        : [],
    );
    const filtered = state.files.filter((file) => {
      if (search && !matchSearch(file, search) && !ocrBarcodes.has(file.fileBarcode)) return false;
      if (query.department && query.department !== 'All' && file.department !== query.department) {
        return false;
      }
      if (query.status && query.status !== 'All' && file.status !== query.status) return false;
      const recordKind = file.recordKind ?? (file.fileType === 'Map' ? 'Map' : 'File');
      if (query.recordKind && query.recordKind !== 'All' && recordKind !== query.recordKind)
        return false;
      if (query.fileType && query.fileType !== 'All' && file.fileType !== query.fileType)
        return false;
      const hasEOffice = Boolean(file.eOfficeReference?.trim());
      if (query.eOfficeStatus === 'Linked' && !hasEOffice) return false;
      if (query.eOfficeStatus === 'Not linked' && hasEOffice) return false;
      if (query.roomId && file.roomId !== query.roomId) return false;
      if (query.sectionId && file.sectionId !== query.sectionId) return false;
      if (query.shelfId && file.shelfId !== query.shelfId) return false;
      if (query.area && query.area !== 'All' && file.area !== query.area) return false;
      return true;
    });

    const sortKey = query.sort ?? 'fileNumber';
    const direction = query.direction === 'desc' ? -1 : 1;
    filtered.sort((a, b) => {
      const left = a[sortKey];
      const right = b[sortKey];
      if (typeof left === 'number' && typeof right === 'number') return (left - right) * direction;
      return String(left ?? '').localeCompare(String(right ?? ''), 'en-IN') * direction;
    });

    const pageSize = Math.max(1, query.pageSize ?? 10);
    const page = Math.max(1, query.page ?? 1);
    const start = (page - 1) * pageSize;
    const items = filtered
      .slice(start, start + pageSize)
      .map((file) =>
        search && !matchSearch(file, search) && ocrBarcodes.has(file.fileBarcode)
          ? { ...file, matchedVia: 'ocr' as const }
          : file,
      );
    return {
      items,
      total: filtered.length,
      page,
      pageSize,
      collectionTotal: DEMO_REGISTRY_ESTIMATE,
      collectionTotalKind: 'demo-estimate',
    };
  },

  async get(id) {
    return store.getState().files.find((file) => file.id === id) ?? null;
  },

  async filePreview(fileId) {
    const file = store.getState().files.find((item) => item.id === fileId);
    return file ? buildPayload('File', file.fileBarcode, file.fileNumber) : null;
  },

  async byBarcode(barcode) {
    const needle = barcode.trim().toUpperCase();
    if (!needle) return null;
    return store.getState().files.find((file) => file.fileBarcode.toUpperCase() === needle) ?? null;
  },

  async byShelf(shelfId) {
    return store.getState().files.filter((file) => file.shelfId === shelfId);
  },

  async shelfSummary(shelfId): Promise<ShelfFileSummary> {
    const files = store.getState().files.filter((file) => file.shelfId === shelfId);
    const positions = files.reduce(
      (range, file) => ({
        min: Math.min(range.min, file.position),
        max: Math.max(range.max, file.position),
      }),
      { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY },
    );
    return files.length
      ? { total: files.length, minPosition: positions.min, maxPosition: positions.max }
      : { total: 0, minPosition: null, maxPosition: null };
  },

  async departments() {
    return [...new Set(store.getState().files.map((file) => file.department))].sort();
  },

  async validateCreate(input: FileCreateInput): Promise<FieldIssue[]> {
    const issues: FieldIssue[] = [];
    const state = store.getState();

    const barcode = input.fileBarcode.trim().toUpperCase();
    // Empty means service-generated identity, matching the HTTP API when
    // barcode entry is disabled; don't derive one from a truncated page.
    if (barcode && !barcode.startsWith(RF_PREFIX)) {
      issues.push({
        field: 'fileBarcode',
        message: `Legacy barcodes start with ${RF_PREFIX}.`,
        severity: 'warning',
      });
    } else if (barcode && state.files.some((file) => file.fileBarcode.toUpperCase() === barcode)) {
      issues.push({
        field: 'fileBarcode',
        message: `${barcode} is already registered.`,
        severity: 'error',
      });
    }

    if (!input.subject.trim()) {
      issues.push({ field: 'subject', message: 'Subject is required.', severity: 'error' });
    }
    if (!input.department.trim()) {
      issues.push({ field: 'department', message: 'Department is required.', severity: 'error' });
    }
    if (!Number.isFinite(input.year) || input.year < 1800 || input.year > 2200) {
      issues.push({ field: 'year', message: 'Enter a four-digit year.', severity: 'error' });
    }
    if ((input.eOfficeReference?.trim().length ?? 0) > 200) {
      issues.push({
        field: 'eOfficeReference',
        message: 'E-office reference must be 200 characters or fewer.',
        severity: 'error',
      });
    }

    // checkShelfBarcode: placement is optional — only an explicitly chosen
    // shelf must exist and be usable.
    if (input.shelfId) {
      const shelf = await locationsService.findShelf(input.shelfId);
      if (!shelf) {
        issues.push({ field: 'shelfId', message: 'Select a shelf.', severity: 'error' });
      } else if (shelf.status !== 'Active') {
        issues.push({
          field: 'shelfId',
          message: `${shelf.code} is ${shelf.status.toLowerCase()} and cannot accept new files.`,
          severity: 'error',
        });
      } else if (shelf.occupied >= shelf.capacity) {
        issues.push({
          field: 'shelfId',
          message: `${shelf.code} is full (${shelf.occupied}/${shelf.capacity}).`,
          severity: 'warning',
        });
      }

      if (!Number.isFinite(input.position) || input.position < 1 || input.position > MAX_POSITION) {
        issues.push({
          field: 'position',
          message: `Position must be between 1 and ${MAX_POSITION}.`,
          severity: 'error',
        });
      }
    }

    // getpincode: the area must be a known master area.
    const areaName = input.area.trim();
    if (areaName) {
      const area = state.areas.find((item) => item.name.toLowerCase() === areaName.toLowerCase());
      if (!area) {
        issues.push({
          field: 'area',
          message: `${areaName} is not a known area.`,
          severity: 'error',
        });
      } else if (area.status !== 'Active') {
        issues.push({
          field: 'area',
          message: `${area.name} is inactive in master_area_tbl.`,
          severity: 'warning',
        });
      }
    }

    return issues;
  },

  async create(input: FileCreateInput) {
    const issues = await filesService.validateCreate(input);
    const blocking = issues.filter((issue) => issue.severity === 'error');
    if (blocking.length > 0) {
      return err(blocking[0].message, blocking[0].field);
    }

    const state = store.getState();
    // Placement is optional (user decision 2026-10-28): an empty shelf id
    // registers the file as "Not placed"; it can be shelved later via Move.
    const shelf = input.shelfId ? (await locationsService.findShelf(input.shelfId))! : null;
    const fileBarcode = input.fileBarcode.trim().toUpperCase() || nextFileBarcode(state.files);
    const unit = shelf
      ? state.rooms.flatMap((room) => room.storageUnits).find((item) => item.id === shelf.almirahId)
      : undefined;
    const room = unit ? state.rooms.find((item) => item.id === unit.roomId) : undefined;
    const section =
      unit && room ? room.sections.find((item) => item.id === unit.sectionId) : undefined;
    const area = state.areas.find(
      (item) => item.name.toLowerCase() === input.area.trim().toLowerCase(),
    );

    const now = timestamp();
    const file: RecordFile = {
      id: newId('file'),
      fileBarcode,
      rfId: fileBarcode,
      // Match the API: the complete, unique barcode is the stable public reference.
      fileNumber: fileBarcode,
      subject: input.subject.trim(),
      department: input.department.trim(),
      year: input.year,
      fileType: input.fileType,
      recordKind:
        input.recordKind ??
        (input.documentSize === 'A0' ? 'Map' : input.fileType === 'Map' ? 'Map' : 'File'),
      documentSize: input.documentSize ?? 'Other',
      eOfficeReference: input.eOfficeReference?.trim() || undefined,
      status: 'Available',
      location: shelf ? locationPath(room, section, unit, shelf) : 'Not placed',
      roomId: room?.id ?? '',
      sectionId: section?.id ?? '',
      section: section?.code ?? '',
      almirahId: unit?.id ?? '',
      almirah: unit?.code ?? '',
      shelfId: shelf?.id ?? '',
      shelf: shelf?.code ?? '',
      shelfBarcode: shelf?.barcode ?? '',
      position: shelf ? input.position : 0,
      pincode: input.pincode.trim() || area?.pincode || '',
      area: input.area.trim(),
      propertyNo: input.propertyNo.trim(),
      propertyArea: input.propertyArea.trim(),
      dealer: input.dealer.trim(),
      codalLife: input.codalLife.trim(),
      createdAt: now.slice(0, 10),
      createdBy: session.userName(),
      updatedAt: now.slice(0, 10),
      updatedBy: session.userName(),
      lastMovement: now,
      description: input.description.trim(),
    };

    store.update((draft) => {
      draft.files.push(file);
      if (shelf && unit) {
        const targetUnit = draft.rooms
          .flatMap((item) => item.storageUnits)
          .find((item) => item.id === unit.id);
        const targetShelf = targetUnit?.shelves.find((item) => item.id === shelf.id);
        if (targetShelf) targetShelf.occupied += 1;
      }

      draft.movements.unshift({
        id: newId('mv'),
        kind: 'File created',
        fileId: file.id,
        fileBarcode: file.fileBarcode,
        subject: file.subject,
        from: '—',
        to: file.location,
        actor: session.userName(),
        at: now,
        detail: shelf
          ? `Registered on shelf ${shelf.code} (barcode ${shelf.barcode}).`
          : 'Registered without physical placement.',
      });

      log(draft, {
        action: 'Create',
        entity: 'RecordFile',
        entityId: file.id,
        before: '—',
        after: `${file.fileBarcode} @ ${shelf ? shelf.code : 'not placed'}`,
        summary: `Created ${file.fileNumber} — ${file.subject}`,
      });
    });

    return ok(file);
  },

  async relocate(fileId, shelfId, position, reason) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    if (file.status === 'Issued') {
      return err('Return the file before changing its shelf.', 'shelfId');
    }

    const state = store.getState();
    const shelf = await locationsService.findShelf(shelfId);
    if (!shelf) return err('Shelf not found.', 'shelfId');
    if (shelf.status !== 'Active') {
      return err(`${shelf.code} is ${shelf.status.toLowerCase()}.`, 'shelfId');
    }
    if (!Number.isFinite(position) || position < 1 || position > MAX_POSITION) {
      return err(`Position must be between 1 and ${MAX_POSITION}.`, 'position');
    }

    const unit = state.rooms
      .flatMap((room) => room.storageUnits)
      .find((item) => item.id === shelf.almirahId);
    const room = state.rooms.find((item) => item.id === unit?.roomId);
    const section = room?.sections.find((item) => item.id === unit?.sectionId);
    const from = file.location;
    const now = timestamp();

    const updated: RecordFile = {
      ...file,
      location: locationPath(room, section, unit, shelf),
      roomId: room?.id ?? '',
      sectionId: section?.id ?? '',
      section: section?.code ?? '',
      almirahId: unit?.id ?? '',
      almirah: unit?.code ?? '',
      shelfId: shelf.id,
      shelf: shelf.code,
      shelfBarcode: shelf.barcode,
      position,
      updatedAt: now.slice(0, 10),
      updatedBy: session.userName(),
      lastMovement: now,
    };

    store.update((draft) => {
      const index = draft.files.findIndex((item) => item.id === fileId);
      if (index < 0) return;
      draft.files[index] = updated;

      const previousUnit = draft.rooms
        .flatMap((item) => item.storageUnits)
        .find((item) => item.id === file.almirahId);
      const previousShelf = previousUnit?.shelves.find((item) => item.id === file.shelfId);
      if (previousShelf && previousShelf.id !== shelf.id)
        previousShelf.occupied = Math.max(0, previousShelf.occupied - 1);

      const nextUnit = draft.rooms
        .flatMap((item) => item.storageUnits)
        .find((item) => item.id === shelf.almirahId);
      const nextShelf = nextUnit?.shelves.find((item) => item.id === shelf.id);
      if (nextShelf && nextShelf.id !== file.shelfId) nextShelf.occupied += 1;

      draft.movements.unshift({
        id: newId('mv'),
        kind: 'Location change',
        fileId: file.id,
        fileBarcode: file.fileBarcode,
        subject: file.subject,
        from,
        to: updated.location,
        actor: session.userName(),
        at: now,
        detail: reason.trim() || 'Shelf reassigned from the file registry.',
      });

      log(draft, {
        action: 'Relocate',
        entity: 'RecordFile',
        entityId: file.id,
        before: `shelf=${file.shelf}`,
        after: `shelf=${updated.shelf}`,
        summary: `${file.fileBarcode} relocated to ${updated.shelf}`,
      });
    });

    return ok(updated);
  },

  async updateEOfficeReference(fileId, reference) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');

    const previous = file.eOfficeReference?.trim() ?? '';
    const next = reference.trim();
    if (next.length > 200)
      return err('E-office reference must be 200 characters or fewer.', 'eOfficeReference');
    const updated: RecordFile = {
      ...file,
      eOfficeReference: next || undefined,
      updatedAt: timestamp().slice(0, 10),
      updatedBy: session.userName(),
    };

    store.update((draft) => {
      const index = draft.files.findIndex((item) => item.id === fileId);
      if (index >= 0) draft.files[index] = updated;
      log(draft, {
        action: 'Update',
        entity: 'RecordFile',
        entityId: fileId,
        before: previous || 'Not linked',
        after: next || 'Not linked',
        summary: `Updated e-office reference for ${file.fileBarcode}`,
      });
    });
    return ok(updated);
  },

  async listDocuments(fileId) {
    return listLocalRecordDocuments(fileId);
  },

  async uploadDocument(fileId, file, importToStudio, uploadOperationId) {
    const record = await filesService.get(fileId);
    if (!record) return err('File not found.', 'fileId');
    const result = await addLocalRecordDocument(fileId, record.fileBarcode, file, uploadOperationId);
    if (result.ok) {
      store.update((draft) =>
        log(draft, {
          action: 'Create',
          entity: 'RecordFileDocument',
          entityId: result.value.id,
          before: '—',
          after: `${result.value.filename} · v${result.value.version}`,
          summary: `PDF/image attachment added for ${record.fileBarcode}`,
        }),
      );
    }
    if (result.ok && importToStudio && typeof document !== 'undefined') {
      void importLocalPdf(fileId, file, record.documentSize ?? 'A4').catch((error: unknown) => {
        console.error('Could not import PDF pages into Studio.', error);
      });
    }
    return result;
  },

  async documentBlob(fileId, documentId) {
    return localRecordDocumentBlob(fileId, documentId);
  },

  async documentOcr(fileId, documentId) {
    const docs = await filesService.listDocuments(fileId);
    return docs.some((doc) => doc.id === documentId) ? (getLocalDocumentOcr(documentId) ?? {}) : {};
  },

  async documentOcrSnapshot(fileId, documentId): Promise<DocumentOcrSnapshot> {
    const docs = await filesService.listDocuments(fileId);
    if (!docs.some((doc) => doc.id === documentId)) throw new Error('Document not found.');
    return getLocalDocumentOcrSnapshot(documentId);
  },

  async rerunDocumentOcr() {
    return err('OCR recognition requires the API.', 'ocr');
  },

  async requestDocumentOcrJob() {
    return err('OCR job tracking requires the API.', 'ocr');
  },

  async latestDocumentOcrJob() {
    throw new Error('OCR job tracking requires the API.');
  },

  async latestStudioPdfImportJob() {
    // The local adapter does not persist Studio import requests. Null means
    // unsupported here; the worklist labels the demo state explicitly.
    return null;
  },

  async latestFailedStudioPdfImports(): Promise<Result<StudioPdfImportFailureList>> {
    return ok({ supported: false, items: [] });
  },

  async requestStudioPdfImportJob() {
    return err('Durable PDF import jobs require the API; local demo mode does not stage stored versions.');
  },

  async documentOcrJob() {
    throw new Error('OCR job tracking requires the API.');
  },

  async saveDocumentOcr(fileId, documentId, pageNo, text, expectedRevision) {
    const doc = (await filesService.listDocuments(fileId)).find((row) => row.id === documentId);
    if (!doc) return err('Document not found.', 'documentId');
    if (pageNo < 1 || (doc.pageCount && pageNo > doc.pageCount)) {
      return err('Page is outside this document.', 'pageNo');
    }
    const saved = await setLocalDocumentOcrPage(documentId, pageNo, text, expectedRevision);
    if (!saved)
      return err('OCR text changed in another editor. Refresh before saving.', 'expectedRevision');
    store.update(() => {});
    return ok(true);
  },

  async deleteDocument(fileId, documentId) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    const removed = await deleteLocalRecordDocument(fileId, documentId);
    if (!removed) return err('Scan version not found.', 'documentId');
    store.update((draft) =>
      log(draft, {
        action: 'Delete',
        entity: 'RecordFileDocument',
        entityId: documentId,
        before: `${removed.filename} · v${removed.version}`,
        after: '—',
        summary: `Scan version removed from ${file.fileBarcode}`,
      }),
    );
    return ok(true);
  },

  async remove(fileId) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    if (file.status === 'Issued') {
      return err('This file is issued. Return it before deleting the registry row.', 'fileId');
    }

    // Same guards as the API: issue history, scan pages and maps keep the row.
    const state = store.getState();
    const issueLines = state.issues.reduce(
      (sum, issue) => sum + (issue.lines?.filter((line) => line.fileId === fileId).length ?? 0),
      0,
    );
    if (issueLines > 0) {
      return err(
        `${issueLines} issue receipt line(s) reference this file; issue history must stay traceable.`,
        'fileId',
      );
    }
    const scans = state.scanPages.filter((row) => row.fileBarcode === file.fileBarcode).length;
    if (scans > 0) {
      return err(`${scans} scan page(s) still belong to this file. Remove them first.`, 'fileId');
    }
    const maps = store.getState().maps.filter((row) => row.fileBarcode === file.fileBarcode).length;
    if (maps > 0) {
      return err(`${maps} map/copy row(s) still belong to this file. Remove them first.`, 'fileId');
    }

    store.update((draft) => {
      draft.files = draft.files.filter((item) => item.id !== fileId);
      const unit = draft.rooms
        .flatMap((item) => item.storageUnits)
        .find((item) => item.id === file.almirahId);
      const shelf = unit?.shelves.find((item) => item.id === file.shelfId);
      if (shelf) shelf.occupied = Math.max(0, shelf.occupied - 1);

      log(draft, {
        action: 'Delete',
        entity: 'RecordFile',
        entityId: fileId,
        before: `${file.fileBarcode} @ ${file.shelf}`,
        after: 'deleted',
        summary: `Registry row removed for ${file.fileBarcode}`,
      });
    });
    return ok(true);
  },
};

async function importLocalPdf(fileId: string, file: File, documentSize: string) {
  const [{ extractPdfPagesToImages }, { scansService }] = await Promise.all([
    import('../../lib/pdf-unpack'),
    import('./scans'),
  ]);
  const pages = await extractPdfPagesToImages(file, file.name);
  for (const image of pages) {
    const scans = await scansService.list(fileId);
    const pageNo = scans.reduce((max, row) => Math.max(max, row.pageNo), 0) + 1;
    const row = await scansService.add(fileId, { pageNo, filename: image.name, documentSize });
    if (row.ok) await scansService.addDocument(row.value.id, image);
  }
}
