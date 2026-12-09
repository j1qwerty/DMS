/**
 * File-centric digitization (2026-10-28 decision): every file carries its own
 * scan pages — a full PDF goes through the documents API, page-by-page scans
 * land here — and the Digitization section is the pending-review queue across
 * files. The legacy employee/folder batches are gone.
 *
 * The version rules match the legacy `upload_file` behaviour: a repeated
 * file + `pageNo` pair becomes the next `version` rather than an overwrite,
 * and a rescan of a page that already has an `Active` copy is flagged
 * `Duplicate`.
 */

import {
  err,
  ok,
  type Result,
  type ScanApi,
  type CompressionTarget,
  type PdfBuildPreflight,
  type PdfBuildSource,
} from '../contracts';
import { newId, store, timestamp } from '../store';
import type { FileScan } from '../../types';
import { log } from './audit';
import { filesService } from './files';
import { session } from './session';
import { can } from '../permissions';
import {
  localDocumentBlob,
  localDerivativeBlob,
  deleteLocalDerivativeBytes,
  saveLocalRowDocument,
  saveLocalDerivativeBytes,
} from './document-storage';
import type { DocumentDerivative } from '../../types';
import { validateDocumentFile } from '../../lib/document';
import { groupPendingByFile } from '../../lib/reviewGroup';
import { buildLevelEstimates, COMPRESSION_LEVELS } from '../../lib/compression-levels';

const DOCUMENT_SIZES = ['A0', 'A1', 'A2', 'A3', 'A4', 'Other'];

function approvedBuildPages(rows: FileScan[]): FileScan[] {
  const latestApproved = new Map<number, FileScan>();
  for (const row of rows.filter((scan) => scan.status === 'Approved')) {
    const current = latestApproved.get(row.pageNo);
    if (
      !current ||
      row.version > current.version ||
      (row.version === current.version && row.id.localeCompare(current.id) > 0)
    ) {
      latestApproved.set(row.pageNo, row);
    }
  }
  return [...latestApproved.values()].sort(
    (a, b) =>
      (a.orderIndex ?? a.pageNo) - (b.orderIndex ?? b.pageNo) ||
      a.pageNo - b.pageNo ||
      a.version - b.version,
  );
}

function decorate(row: FileScan, fileId: string, fileNumber?: string): FileScan {
  return { ...row, fileId, fileNumber: fileNumber ?? row.fileNumber };
}

function sourceRevisionOf(row: FileScan): string {
  return row.sourceRevision ?? '1';
}

function workspaceRevisionOf(rows: FileScan[]): string {
  return rows
    .slice()
    .sort(
      (a, b) =>
        (a.orderIndex ?? a.pageNo) - (b.orderIndex ?? b.pageNo) || a.id.localeCompare(b.id),
    )
    .map(
      (row) =>
        `${row.id}:${row.orderIndex ?? row.pageNo}:${row.status}:${sourceRevisionOf(row)}`,
    )
    .join('|');
}

function orderRevisionOf(rows: FileScan[]): string {
  return rows
    .slice()
    .sort(
      (a, b) =>
        (a.orderIndex ?? a.pageNo) - (b.orderIndex ?? b.pageNo) || a.id.localeCompare(b.id),
    )
    .map((row) => `${row.id}:${row.orderIndex ?? row.pageNo}`)
    .join('|');
}

export const scansService: ScanApi = {
  async reviewState(fileId) {
    const snapshot = store.getState();
    const file = snapshot.files.find((row) => row.id === fileId);
    if (!file) return { scans: [], pdfs: [] };

    const rows = snapshot.scanPages
      .filter((row) => row.fileBarcode === file.fileBarcode)
      .sort(
        (a, b) =>
          (a.orderIndex ?? a.pageNo) - (b.orderIndex ?? b.pageNo) ||
          a.pageNo - b.pageNo ||
          a.version - b.version,
      )
      .map((row) => decorate(row, file.id, file.fileNumber));
    const workspaceRevision = workspaceRevisionOf(rows);
    const orderRevision = orderRevisionOf(rows);
    const scans = rows.map((row) => ({
      ...row,
      sourceRevision: sourceRevisionOf(row),
      workspaceRevision,
      orderRevision,
    }));
    const pdfs = snapshot.derivatives
      .filter((row) => row.fileId === fileId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    return { scans, pdfs };
  },

  async list(fileId) {
    const file = await filesService.get(fileId);
    if (!file) return [];
    const rows = store
      .getState()
      .scanPages.filter((row) => row.fileBarcode === file.fileBarcode)
      .sort(
        (a, b) =>
          (a.orderIndex ?? a.pageNo) - (b.orderIndex ?? b.pageNo) ||
          a.pageNo - b.pageNo ||
          a.version - b.version,
      )
      .map((row) => decorate(row, file.id, file.fileNumber));
    const workspaceRevision = workspaceRevisionOf(rows);
    const orderRevision = orderRevisionOf(rows);
    return rows.map((row) => ({
      ...row,
      sourceRevision: sourceRevisionOf(row),
      workspaceRevision,
      orderRevision,
    }));
  },

  async add(fileId, input) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    if (input.pageNo < 1) return err('Page number starts at 1.', 'pageNo');

    const size = input.documentSize.trim().toUpperCase() || file.documentSize || 'Other';
    if (!DOCUMENT_SIZES.includes(size)) {
      return err('Choose one of A0, A1, A2, A3, A4 or Other.', 'documentSize');
    }

    const siblings = store
      .getState()
      .scanPages.filter(
        (row) => row.fileBarcode === file.fileBarcode && row.pageNo === input.pageNo,
      );
    const nextVersion = siblings.reduce((max, row) => Math.max(max, row.version), 0) + 1;

    const page: FileScan = {
      id: newId('scan'),
      fileId: file.id,
      fileBarcode: file.fileBarcode,
      fileNumber: file.fileNumber,
      filename:
        input.filename.trim() ||
        `${file.fileBarcode}-FILE-${input.pageNo}${nextVersion > 1 ? `-V${nextVersion}` : ''}.pdf`,
      pageNo: input.pageNo,
      version: nextVersion,
      documentSize: size,
      status:
        nextVersion > 1 && siblings.some((row) => row.status === 'Active')
          ? 'Duplicate'
          : 'Pending review',
      note:
        nextVersion > 1 ? `Rescan of an existing page (previous version ${nextVersion - 1}).` : '',
      uploadedAt: timestamp(),
      uploadedBy: session.userName(),
    };

    store.update((draft) => {
      draft.scanPages.push(page);
      log(draft, {
        action: 'Create',
        entity: 'FileScanPage',
        entityId: page.id,
        before: '—',
        after: `${page.filename} · v${page.version}`,
        summary: `Page ${page.pageNo} of ${file.fileBarcode} added`,
      });
    });
    return ok(page);
  },

  async addDocument(scanId, file, uploadOperationId) {
    const issue = validateDocumentFile(file);
    if (issue) return err(issue, 'document');
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');

    if (uploadOperationId) {
      const replay = store.getState().scanPages.find(
        (item) => item.uploadTargetScanId === scanId && item.uploadOperationId === uploadOperationId,
      );
      if (replay) {
        const saved = await localDocumentBlob('page', replay.id).arrayBuffer();
        const retry = await file.arrayBuffer();
        const savedBytes = new Uint8Array(saved);
        const retryBytes = new Uint8Array(retry);
        const sameBytes = saved.byteLength === retry.byteLength
          && savedBytes.every((byte, index) => byte === retryBytes[index]);
        return sameBytes && replay.filename === file.name
          ? ok(replay)
          : err('This upload operation was already used for different file content. Start a new upload.', 'uploadOperationId');
      }
    }

    // A metadata-only registration is filled in place — registering the page
    // and attaching its scan is one page, not two versions. Attaching to a row
    // that already has content is a rescan and becomes the next version.
    if (!row.hasDocument) {
      const info = await saveLocalRowDocument('page', row.id, file);
      const updated: FileScan = {
        ...row,
        filename: file.name,
        status: row.status === 'Duplicate' ? 'Duplicate' : 'Pending review',
        note: `Attached scan for page ${row.pageNo}.`,
        uploadedAt: timestamp(),
        uploadedBy: session.userName(),
        hasDocument: true,
        contentType: info.contentType,
        sizeBytes: info.sizeBytes,
        pageCount: info.pageCount,
        sha256: info.sha256,
        uploadOperationId,
        uploadTargetScanId: uploadOperationId ? scanId : undefined,
      };
      store.update((draft) => {
        const index = draft.scanPages.findIndex((item) => item.id === scanId);
        if (index >= 0) draft.scanPages[index] = updated;
        log(draft, {
          action: 'Update',
          entity: 'FileScanPage',
          entityId: scanId,
          before: row.filename,
          after: `${file.name}; bytes=${info.sizeBytes}`,
          summary: `Attached scan for page ${row.pageNo} of ${row.fileBarcode}`,
        });
      });
      return ok(updated);
    }

    const siblings = store
      .getState()
      .scanPages.filter(
        (item) => item.fileBarcode === row.fileBarcode && item.pageNo === row.pageNo,
      );
    const version = siblings.reduce((max, item) => Math.max(max, item.version), 0) + 1;

    const created: FileScan = {
      ...row,
      id: newId('scan'),
      filename: file.name,
      version,
      status:
        version > 1 && siblings.some((item) => item.status === 'Active')
          ? 'Duplicate'
          : 'Pending review',
      note: `Uploaded document version ${version} for page ${row.pageNo}.`,
      uploadedAt: timestamp(),
      uploadedBy: session.userName(),
      hasDocument: true,
      uploadOperationId,
      uploadTargetScanId: uploadOperationId ? scanId : undefined,
    };

    const info = await saveLocalRowDocument('page', created.id, file);
    created.contentType = info.contentType;
    created.sizeBytes = info.sizeBytes;
    created.pageCount = info.pageCount;
    created.sha256 = info.sha256;

    store.update((draft) => {
      draft.scanPages.push(created);
      log(draft, {
        action: 'Create',
        entity: 'FileScanPage',
        entityId: created.id,
        before: `page=${row.pageNo}; version=${row.version}`,
        after: `${file.name}; version=${version}; bytes=${info.sizeBytes}`,
        summary: `Uploaded ${file.name} as version ${version} for ${row.fileBarcode}`,
      });
    });
    return ok(created);
  },

  async remove(scanId) {
    const state = store.getState();
    const page = state.scanPages.find((row) => row.id === scanId);
    if (!page) return err('Scan page not found.', 'scanId');
    if (page.status === 'Approved' && session.role() !== 'Admin') {
      return err('Approved scans can only be removed by an admin.', 'scanId');
    }

    store.update((draft) => {
      draft.scanPages = draft.scanPages.filter((row) => row.id !== scanId);
      log(draft, {
        action: 'Delete',
        entity: 'FileScanPage',
        entityId: scanId,
        before: `${page.filename} · v${page.version}`,
        after: 'deleted',
        summary: `Page ${page.pageNo} scan removed from ${page.fileBarcode}`,
      });
    });
    return ok(true);
  },

  async review(scanId, decision, note, expectedWorkspaceRevision) {
    const page = store.getState().scanPages.find((row) => row.id === scanId);
    if (!page) return err('Scan page not found.', 'scanId');
    const workspace = store.getState().scanPages.filter((row) => row.fileBarcode === page.fileBarcode);
    if (!expectedWorkspaceRevision || workspaceRevisionOf(workspace) !== expectedWorkspaceRevision) {
      return err('The workspace or page status changed. Reload before deciding.', 'expectedWorkspaceRevision');
    }
    if (page.status === 'Processing') {
      return err('This page is still processing its scan — try again in a moment.', 'scanId');
    }
    if (decision === 'Rejected' && !note.trim()) {
      return err('A rejection reason is required.', 'note');
    }

    const updated: FileScan = {
      ...page,
      status: decision === 'Approved' ? 'Approved' : 'Rejected',
      note: note.trim() || page.note,
    };
    store.update((draft) => {
      const index = draft.scanPages.findIndex((row) => row.id === scanId);
      if (index >= 0) draft.scanPages[index] = updated;
      log(draft, {
        action: decision === 'Approved' ? 'Approve' : 'Reject',
        entity: 'FileScanPage',
        entityId: scanId,
        before: `status=${page.status}`,
        after: `status=${updated.status}`,
        summary: `${page.filename} ${updated.status.toLowerCase()}`,
      });
    });
    return ok(updated);
  },

  async reviewAll(fileId, decision, note, expectedWorkspaceRevision) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    const workspace = store.getState().scanPages.filter((row) => row.fileBarcode === file.fileBarcode);
    if (!expectedWorkspaceRevision || workspaceRevisionOf(workspace) !== expectedWorkspaceRevision) {
      return err('The workspace changed. Reload before deciding pages.', 'expectedWorkspaceRevision');
    }
    if (decision === 'Rejected' && !note.trim()) {
      return err('A rejection reason is required.', 'note');
    }

    const pending = store
      .getState()
      .scanPages.filter(
        (row) => row.fileBarcode === file.fileBarcode && row.status === 'Pending review',
      );
    if (pending.length === 0) return err('No pages are awaiting review.', 'fileId');

    const status = decision === 'Approved' ? 'Approved' : 'Rejected';
    const trimmed = note.trim();
    store.update((draft) => {
      for (const row of draft.scanPages) {
        if (row.fileBarcode === file.fileBarcode && row.status === 'Pending review') {
          row.status = status;
          if (trimmed) row.note = trimmed;
        }
      }
      log(draft, {
        action: decision === 'Approved' ? 'Approve' : 'Reject',
        entity: 'FileScanPage',
        entityId: fileId,
        before: `pending=${pending.length}`,
        after: `${status.toLowerCase()}=${pending.length}`,
        summary: `${file.fileBarcode}: ${pending.length} page(s) ${status.toLowerCase()}`,
      });
    });
    return ok(pending.length);
  },

  async pending(query = {}) {
    const search = query.search?.trim().toLowerCase() ?? '';
    const files = store.getState().files;
    const fileByBarcode = new Map(files.map((f) => [f.fileBarcode, f]));
    return store
      .getState()
      .scanPages.filter((row) => row.status === 'Pending review')
      .filter((row) => {
        if (!search) return true;
        const haystack =
          `${row.fileBarcode} ${row.filename} ${fileByBarcode.get(row.fileBarcode)?.fileNumber ?? ''}`.toLowerCase();
        return haystack.includes(search);
      })
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
      .slice(0, 200)
      .map((row) => {
        const file = fileByBarcode.get(row.fileBarcode);
        return decorate(row, file?.id ?? '', file?.fileNumber);
      });
  },

  async pendingReviewCount() {
    return store.getState().scanPages.filter((row) => row.status === 'Pending review').length;
  },

  async pendingPdfs(query = {}) {
    const search = query.search?.trim().toLowerCase() ?? '';
    return store
      .getState()
      .derivatives.filter((row) => row.status === 'Pending approval')
      .filter((row) => {
        if (!search) return true;
        const haystack = `${row.filename} ${row.fileBarcode} ${row.fileNumber ?? ''}`.toLowerCase();
        return haystack.includes(search);
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  // ------------------------------------------------ review grouping (round 5)
  //
  // The Review section shows one row per file: the pending pages and pending
  // deliverable builds fold into a single group, so a five-page rescan is one
  // reviewable unit. The grouping itself is pure (`lib/reviewGroup.ts`) so the
  // HTTP adapter derives the same shape from its two pending endpoints.

  async pendingByFile(query = {}) {
    const [pages, pdfs] = await Promise.all([
      scansService.pending(query),
      scansService.pendingPdfs(query),
    ]);
    return groupPendingByFile(pages, pdfs, store.getState().files);
  },

  async reviewQueue(query = {}) {
    const allGroups = await scansService.pendingByFile();
    const search = query.search?.trim().toLowerCase() ?? '';
    const rows = allGroups
      .filter((group) => {
        if (!search) return true;
        return `${group.fileBarcode} ${group.fileNumber ?? ''} ${group.subject} ${group.department ?? ''}`
          .toLowerCase()
          .includes(search);
      })
      .map((group) => ({
        fileId: group.fileId,
        fileBarcode: group.fileBarcode,
        fileNumber: group.fileNumber,
        subject: group.subject,
        department: group.department,
        pendingScanPages: group.pages.length,
        pendingDeliverables: group.pdfs.length,
        lastActivityAt: group.lastActivityAt || null,
      }))
      .sort(
        (a, b) =>
          (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') ||
          (a.fileNumber ?? '').localeCompare(b.fileNumber ?? '') ||
          a.fileId.localeCompare(b.fileId),
      );
    const pageSize = Math.max(1, Math.min(200, query.pageSize ?? 50));
    const maxPage = Math.max(1, Math.ceil(rows.length / pageSize));
    const page = Math.min(Math.max(1, query.page ?? 1), maxPage);
    return {
      items: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
      page,
      pageSize,
      collectionTotal: allGroups.length,
      collectionTotalKind: 'measured' as const,
    };
  },

  async reviewScans(scanIds, decision, note, fileId, expectedWorkspaceRevision) {
    if (scanIds.length === 0) return err('Select at least one page.', 'scanIds');
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    const workspace = store.getState().scanPages.filter((row) => row.fileBarcode === file.fileBarcode);
    if (!expectedWorkspaceRevision || workspaceRevisionOf(workspace) !== expectedWorkspaceRevision) {
      return err('The workspace changed. Reload before deciding pages.', 'expectedWorkspaceRevision');
    }
    if (decision === 'Rejected' && !note.trim()) {
      return err('A rejection reason is required.', 'note');
    }
    const trimmed = note.trim();
    const rows = store.getState().scanPages.filter((row) => scanIds.includes(row.id));
    if (rows.length !== scanIds.length || rows.some((row) => row.fileBarcode !== file.fileBarcode)
      || rows.some((row) => row.status !== 'Pending review')) {
      return err('Selected page membership or status changed. Reload before deciding.', 'expectedWorkspaceRevision');
    }
    const status = decision === 'Approved' ? 'Approved' : 'Rejected';
    store.update((draft) => {
      for (const row of draft.scanPages) {
        if (!scanIds.includes(row.id)) continue;
        row.status = status;
        if (trimmed) row.note = trimmed;
      }
      log(draft, {
        action: decision === 'Approved' ? 'Approve' : 'Reject',
        entity: 'FileScanPage',
        entityId: rows[0].fileBarcode,
        before: 'pending review',
        after: `${status.toLowerCase()}=${rows.length}`,
        summary: `${rows[0].fileBarcode}: ${rows.length} page(s) ${status.toLowerCase()}`,
      });
    });
    return ok(rows.length);
  },

  async saveOcrText(scanId, text, expectedRevision, expectedSourceRevision) {
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    const currentRevision = row.ocrRevision ?? 0;
    const currentSourceRevision = sourceRevisionOf(row);
    const conflict = {
      currentRevision,
      currentText: row.ocrText ?? null,
      currentTextSource: row.ocrTextSource ?? (row.ocrEditedBy ? 'manual' : 'legacy_unknown'),
      currentSourceRevision,
    };
    if (currentSourceRevision !== expectedSourceRevision) {
      return {
        ok: false,
        error: 'The scan source changed while you were editing. Review the latest source before saving.',
        field: 'expectedSourceRevision',
        conflict,
      };
    }
    if (currentRevision !== expectedRevision) {
      return {
        ok: false,
        error: 'OCR text changed while you were editing. Review the latest text before saving.',
        field: 'expectedRevision',
        conflict,
      };
    }
    const before = row.ocrText?.length ?? 0;
    const updated: FileScan = {
      ...row,
      ocrText: text,
      ocrRevision: currentRevision + 1,
      ocrTextSource: 'manual',
      sourceRevision: currentSourceRevision,
      ocrEditedBy: session.actorName(),
      ocrEditedAt: timestamp(),
    };
    store.update((draft) => {
      const index = draft.scanPages.findIndex((item) => item.id === scanId);
      if (index >= 0) draft.scanPages[index] = updated;
      log(draft, {
        action: 'Update',
        entity: 'FileScanPage',
        entityId: scanId,
        before: `${before} characters`,
        after: `${text.length} characters`,
        summary: `OCR text corrected by hand for page ${row.pageNo} of ${row.fileBarcode}`,
      });
    });
    return ok(updated);
  },

  // ------------------------------------------------- pdf compression (round 5)
  //
  // Local mode runs the whole pipeline in the browser: probe the first pages
  // per level for measured estimates, then rasterize + JPEG-encode every page
  // into a new deliverable that waits for reviewer sign-off like any build.

  async compressionEstimate(target: CompressionTarget) {
    const { probeCompression } = await import('../../lib/pdf-compress');
    const blob = await compressionSourceBlob(target);
    if (!blob) return err('That version has no stored bytes to compress.', 'id');
    const currentBytes = blob.size;
    const perLevel = {
      light: 0,
      balanced: 0,
      strong: 0,
    } as Record<'light' | 'balanced' | 'strong', number>;
    let pageCount = 0;
    for (const def of COMPRESSION_LEVELS) {
      try {
        const probe = await probeCompression(blob, def.key);
        pageCount = probe.pageCount;
        perLevel[def.key] = Math.round(probe.bytesPerPage * probe.pageCount + 1024);
      } catch {
        perLevel[def.key] = 0;
      }
    }
    if (pageCount === 0) return err('The PDF could not be read for compression.', 'id');
    const levels = buildLevelEstimates(currentBytes, pageCount, perLevel);
    const best = Math.min(...levels.map((level) => level.estimatedBytes));
    return ok({
      currentBytes,
      pageCount,
      bytesPerPage: currentBytes / pageCount,
      levels,
      notWorthIt: best >= currentBytes * 0.95,
    });
  },

  async applyCompression(target: CompressionTarget, level, remarks) {
    const note = remarks?.trim();
    if (note && note.length > 500)
      return err('Remarks must be 500 characters or fewer.', 'remarks');
    const { compressPdfBlob } = await import('../../lib/pdf-compress');
    const file = await filesService.get(target.fileId);
    if (!file) return err('File not found.', 'fileId');
    const blob = await compressionSourceBlob(target);
    if (!blob) return err('That version has no stored bytes to compress.', 'id');

    let result;
    try {
      result = await compressPdfBlob(blob, level);
    } catch {
      return err('The PDF could not be compressed.', 'id');
    }
    if (result.bytes.byteLength >= blob.size) {
      return err('Compression would not shrink this file; nothing was saved.', 'level');
    }

    const sourceName = compressionSourceName(target);
    const savedPercent = Math.round((1 - result.bytes.byteLength / blob.size) * 100);
    const derivative: DocumentDerivative = {
      id: newId('derivative'),
      fileId: file.id,
      fileBarcode: file.fileBarcode,
      fileNumber: file.fileNumber,
      kind: 'Compressed PDF',
      filename: uniqueCompressionName(sourceName, store.getState().derivatives),
      sizeBytes: result.bytes.byteLength,
      sha256: '',
      pageCount: result.pageCount,
      sourceVersions: `compressed ${target.source} ${target.id} (${level})`,
      includesOcrText: false,
      textLayerOutcome: 'unknown',
      createdAt: timestamp(),
      createdBy: session.actorName(),
      status: 'Pending approval',
      reviewNote: note || undefined,
      compressedFrom: sourceName,
      compressionLevel: level,
      savedPercent,
    };
    await saveLocalDerivativeBytes(derivative.id, result.bytes);
    store.update((draft) => {
      draft.derivatives.unshift(derivative);
      log(draft, {
        action: 'Create',
        entity: 'DocumentDerivative',
        entityId: derivative.id,
        before: `${sourceName}; ${blob.size} bytes`,
        after: `${derivative.filename}; ${result.bytes.byteLength} bytes; −${savedPercent}%`,
        summary: `Compressed copy of ${sourceName} built (−${savedPercent}%)`,
      });
    });
    return ok(derivative);
  },

  // ------------------------------------------------- operator worklist (round 5)
  //
  // One row per file the operator is responsible for: every file with scan
  // pages plus every file still marked "Under Digitization", with its pages
  // and deliverable counts so the worklist answers "what is left on my desk".

  async progress(query = {}) {
    const search = query.search?.trim().toLowerCase() ?? '';
    const state = store.getState();
    const byBarcode = new Map(state.files.map((file) => [file.fileBarcode, file]));

    type Accumulator = {
      pagesTotal: number;
      pagesApproved: number;
      pagesProcessing: number;
      pagesPending: number;
      pagesRejected: number;
      pagesDuplicate: number;
      lastActivityAt: string | null;
    };
    const pagesByBarcode = new Map<string, Accumulator>();
    for (const row of state.scanPages) {
      const acc =
        pagesByBarcode.get(row.fileBarcode) ??
        ({
          pagesTotal: 0,
          pagesApproved: 0,
          pagesProcessing: 0,
          pagesPending: 0,
          pagesRejected: 0,
          pagesDuplicate: 0,
          lastActivityAt: null,
        } as Accumulator);
      acc.pagesTotal += 1;
      if (row.status === 'Approved' || row.status === 'Active') acc.pagesApproved += 1;
      else if (row.status === 'Processing') acc.pagesProcessing += 1;
      else if (row.status === 'Pending review') acc.pagesPending += 1;
      else if (row.status === 'Rejected') acc.pagesRejected += 1;
      else if (row.status === 'Duplicate') acc.pagesDuplicate += 1;
      if (!acc.lastActivityAt || row.uploadedAt > acc.lastActivityAt) {
        acc.lastActivityAt = row.uploadedAt;
      }
      pagesByBarcode.set(row.fileBarcode, acc);
    }
    const deliverablesByBarcode = new Map<
      string,
      { total: number; pending: number; latest: string }
    >();
    for (const row of state.derivatives) {
      const acc = deliverablesByBarcode.get(row.fileBarcode) ?? {
        total: 0,
        pending: 0,
        latest: '',
      };
      acc.total += 1;
      if (row.status === 'Pending approval') acc.pending += 1;
      if (row.createdAt > acc.latest) acc.latest = row.createdAt;
      deliverablesByBarcode.set(row.fileBarcode, acc);
    }

    const barcodes = new Set<string>([
      ...pagesByBarcode.keys(),
      ...deliverablesByBarcode.keys(),
      ...state.files
        .filter((file) => file.status === 'Under Digitization')
        .map((f) => f.fileBarcode),
    ]);

    const rows = [...barcodes]
      .map((barcode) => {
        const file = byBarcode.get(barcode);
        if (!file) return null;
        const pages = pagesByBarcode.get(barcode);
        const deliverables = deliverablesByBarcode.get(barcode);
        return {
          fileId: file.id,
          fileBarcode: barcode,
          fileNumber: file.fileNumber,
          subject: file.subject,
          department: file.department,
          status: file.status,
          pagesTotal: pages?.pagesTotal ?? 0,
          pagesApproved: pages?.pagesApproved ?? 0,
          pagesProcessing: pages?.pagesProcessing ?? 0,
          pagesPending: pages?.pagesPending ?? 0,
          pagesRejected: pages?.pagesRejected ?? 0,
          pagesDuplicate: pages?.pagesDuplicate ?? 0,
          importsPending: 0,
          deliverables: deliverables?.total ?? 0,
          deliverablesPending: deliverables?.pending ?? 0,
          // Local mode has no durable Studio PDF import job store.
          studioImportsRequested: 0,
          studioImportsQueued: 0,
          studioImportsRunning: 0,
          studioImportsFailed: 0,
          studioImportsCompleted: 0,
          // Local mode has no durable attachment OCR job store.
          attachmentOcrQueued: 0,
          attachmentOcrRunning: 0,
          attachmentOcrFailed: 0,
          lastActivityAt:
            (pages?.lastActivityAt ?? '') > (deliverables?.latest ?? '')
              ? (pages?.lastActivityAt ?? null)
              : deliverables?.latest || null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .filter((row) => {
        if (!search) return true;
        const haystack =
          `${row.fileBarcode} ${row.fileNumber ?? ''} ${row.subject} ${row.department ?? ''}`.toLowerCase();
        return haystack.includes(search);
      })
      .sort((a, b) => (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? ''));

    return rows;
  },

  async progressPage(query = {}) {
    const rows = (await scansService.progress(query)).sort(
      (a, b) =>
        (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '') ||
        (a.fileNumber ?? '').localeCompare(b.fileNumber ?? '') ||
        a.fileId.localeCompare(b.fileId),
    );
    const pageSize = Math.max(1, Math.min(200, query.pageSize ?? 50));
    const maxPage = Math.max(1, Math.ceil(rows.length / pageSize));
    const page = Math.min(Math.max(1, query.page ?? 1), maxPage);
    return {
      items: rows.slice((page - 1) * pageSize, page * pageSize),
      total: rows.length,
      page,
      pageSize,
      collectionTotal: rows.length,
      collectionTotalKind: 'measured' as const,
    };
  },

  // -------------------------------------------------- scan studio (§3.4, §3.2)
  //
  // Local mode simulates the pixel work: rotations and enhancements are
  // recorded as labels on the page row (the UI flow is what matters here);
  // the HTTP adapter is the one that stores real processed copies, because
  // the API runs the OpenCV pipeline. Originals are never touched either way.

  async reorder(fileId, scanIds, expectedOrderRevision) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    if (scanIds.length === 0) return err('Give the page order as a list of scan ids.', 'scanIds');
    const known = store.getState().scanPages.filter((row) => row.fileBarcode === file.fileBarcode);
    const currentOrderRevision = orderRevisionOf(known);
    if (currentOrderRevision !== expectedOrderRevision) {
      return err('The page order or membership changed. Reload before saving the order.', 'expectedOrderRevision');
    }
    const knownIds = new Set(known.map((row) => row.id));
    if (
      new Set(scanIds).size !== scanIds.length ||
      scanIds.length !== known.length ||
      scanIds.some((id) => !knownIds.has(id))
    ) {
      return err('The order must include every current page exactly once.', 'scanIds');
    }
    store.update((draft) => {
      scanIds.forEach((scanId, index) => {
        const row = draft.scanPages.find((item) => item.id === scanId);
        if (row) row.orderIndex = index + 1;
      });
      log(draft, {
        action: 'Update',
        entity: 'FileScanPage',
        entityId: fileId,
        before: 'composition order',
        after: `${scanIds.length} page(s) reordered`,
        summary: `${file.fileBarcode}: studio page order saved`,
      });
    });
    return ok(await scansService.list(fileId));
  },

  async replaceWorkspace(fileId, previousScanIds, stagedScanIds, expectedWorkspaceRevision) {
    const role = session.role();
    if (!can(role, 'studio.use') || !can(role, 'digitization.review')) {
      return err('Studio workspace replacement requires studio and review access.', 'permission');
    }
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    if (stagedScanIds.length === 0) {
      return err('Staged pages cannot be empty.', 'stagedScanIds');
    }
    if (
      new Set(previousScanIds).size !== previousScanIds.length ||
      new Set(stagedScanIds).size !== stagedScanIds.length
    ) {
      return err('Scan ids must not contain duplicates.', 'scanIds');
    }
    const previousIds = new Set(previousScanIds);
    const stagedIds = new Set(stagedScanIds);
    if (stagedScanIds.some((id) => previousIds.has(id))) {
      return err('Current and staged scan ids must be separate.', 'scanIds');
    }

    const state = store.getState();
    const requestedIds = new Set([...previousScanIds, ...stagedScanIds]);
    const requestedRows = state.scanPages.filter((row) => requestedIds.has(row.id));
    if (requestedRows.length !== requestedIds.size) {
      return err('Some scan ids no longer exist.', 'scanIds');
    }
    if (requestedRows.some((row) => row.fileBarcode !== file.fileBarcode)) {
      return err('Every scan id must belong to this file.', 'scanIds');
    }
    const existing = state.scanPages.filter((row) => row.fileBarcode === file.fileBarcode);
    if (workspaceRevisionOf(existing) !== expectedWorkspaceRevision) {
      return err(
        'The workspace changed. Reload the latest pages before replacing them.',
        'expectedWorkspaceRevision',
      );
    }
    if (
      existing.length !== requestedIds.size ||
      existing.some((row) => !requestedIds.has(row.id))
    ) {
      return err(
        'The workspace changed after it was loaded. Refresh and review the current pages before replacing it.',
        'previousScanIds',
      );
    }
    const oldRows = existing.filter((row) => previousIds.has(row.id));
    const stagedRows = existing.filter((row) => stagedIds.has(row.id));
    if (oldRows.some((row) => row.status === 'Approved' && role !== 'Admin')) {
      return err('Approved scans can only be removed by an admin.', 'previousScanIds');
    }
    if (stagedRows.some((row) => !row.hasDocument)) {
      return err(
        'Every staged page must have saved scan content before the workspace can be replaced.',
        'stagedScanIds',
      );
    }

    store.update((draft) => {
      draft.scanPages = draft.scanPages.filter((row) => !previousIds.has(row.id));
      log(draft, {
        action: 'Delete',
        entity: 'FileScanPage',
        entityId: file.id,
        before: `${oldRows.length} existing page(s)`,
        after: `replaced with ${stagedRows.length} staged page(s)`,
        summary: `${file.fileBarcode}: studio workspace replaced atomically`,
      });
    });
    return ok(await scansService.list(fileId));
  },

  async resetWorkspace(fileId, eligibleScanIds, expectedWorkspaceRevision) {
    const role = session.role();
    if (!can(role, 'digitization.review')) {
      return {
        ok: false,
        error: 'Studio workspace reset requires review access.',
        field: 'permission',
      };
    }
    const file = await filesService.get(fileId);
    if (!file) return { ok: false, error: 'File not found.', field: 'fileId' };
    if (new Set(eligibleScanIds).size !== eligibleScanIds.length) {
      return {
        ok: false,
        error: 'Eligible scan ids must not contain duplicates.',
        field: 'eligibleScanIds',
      };
    }

    const existing = store.getState().scanPages.filter((row) => row.fileBarcode === file.fileBarcode);
    if (workspaceRevisionOf(existing) !== expectedWorkspaceRevision) {
      return {
        ok: false,
        error: 'The workspace changed. Review its current pages before resetting.',
        field: 'expectedWorkspaceRevision',
        conflict: {
          currentRevision: workspaceRevisionOf(existing),
          currentScanIds: existing.map((row) => row.id),
        },
      };
    }
    const eligibleIds = new Set(eligibleScanIds);
    const removed = existing.filter((row) => eligibleIds.has(row.id));
    if (removed.length !== eligibleIds.size) {
      return {
        ok: false,
        error: 'Every eligible scan id must belong to the current workspace.',
        field: 'eligibleScanIds',
      };
    }
    if (removed.some((row) => row.status === 'Approved' && role !== 'Admin')) {
      return { ok: false, error: 'Approved scans can only be removed by an admin.', field: 'eligibleScanIds' };
    }

    store.update((draft) => {
      draft.scanPages = draft.scanPages.filter((row) => !eligibleIds.has(row.id));
      for (const page of removed) {
        log(draft, {
          action: 'Delete',
          entity: 'FileScanPage',
          entityId: page.id,
          before: `${page.filename} · v${page.version}`,
          after: 'removed by Studio workspace reset',
          summary: `Studio reset removed page ${page.pageNo} v${page.version} from ${file.fileBarcode}`,
        });
      }
    });
    return { ok: true, value: await scansService.list(fileId) };
  },

  async runOcr(scanId) {
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    const protectedText =
      row.ocrTextSource === 'manual' ||
      Boolean(row.ocrEditedBy) ||
      (row.ocrTextSource === 'legacy_unknown' && Boolean(row.ocrText?.trim()));
    if (protectedText)
      return err(
        'Existing manual or legacy OCR text is protected. Save an explicit correction before replacing it.',
        'expectedTextRevision',
      );
    const file = store.getState().files.find((item) => item.fileBarcode === row.fileBarcode);
    const text = row.ocrText?.trim() || `Page ${row.pageNo} of ${file?.fileNumber ?? row.fileBarcode} (${row.documentSize}).`;
    const nextRevision = text === row.ocrText ? (row.ocrRevision ?? 0) : (row.ocrRevision ?? 0) + 1;
    store.update((draft) => {
      const page = draft.scanPages.find((item) => item.id === scanId);
      if (page) {
        page.ocrText = text;
        page.ocrRevision = nextRevision;
      }
    });
    const result = {
      scanId,
      barcode: row.fileBarcode,
      pageNo: row.pageNo,
      version: row.version,
      ocrText: text,
      method: 'local demo',
      ranAt: timestamp(),
    };
    return ok(result);
  },

  async queueOcrJob(scanId, expectedSourceRevision, sourceVariant) {
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    if (sourceRevisionOf(row) !== expectedSourceRevision)
      return err('The scan source changed. Reload before requesting OCR.', 'expectedSourceRevision');
    if (sourceVariant === 'processed' && !row.hasProcessed)
      return err('The selected source has no processed scan.', 'sourceVariant');
    if (sourceVariant === 'original' && !row.hasDocument)
      return err('The selected source has no stored scan.', 'sourceVariant');
    const protectedText =
      row.ocrTextSource === 'manual' ||
      Boolean(row.ocrEditedBy) ||
      (row.ocrTextSource === 'legacy_unknown' && Boolean(row.ocrText?.trim()));
    const file = store.getState().files.find((item) => item.fileBarcode === row.fileBarcode);
    const text = protectedText
      ? (row.ocrText ?? '')
      : row.ocrText?.trim() ||
        `Page ${row.pageNo} of ${file?.fileNumber ?? row.fileBarcode} (${row.documentSize}).`;
    const now = timestamp();
    const job = {
      id: newId('scan-ocr-job'),
      scanId,
      sourceRevision: expectedSourceRevision,
      sourceVariant,
      engine: 'demo',
      languages: 'hin+eng',
      model: 'local demo',
      status: 'Completed' as const,
      stage: 'Completed',
      requestedAt: now,
      startedAt: now,
      finishedAt: now,
      totalPages: 1,
      pagesCompleted: 1,
      savedPages: protectedText ? 0 : 1,
      blankPages: 0,
      failedPages: 0,
      skippedCorrections: protectedText ? 1 : 0,
      resultRevision: (row.ocrRevision ?? 0) + (protectedText ? 0 : 1),
      failureCode: null,
    };
    store.update((draft) => {
      const page = draft.scanPages.find((item) => item.id === scanId);
      if (page && !protectedText) {
        page.ocrText = text;
        page.ocrRevision = job.resultRevision ?? 0;
        page.ocrTextSource = 'machine';
      }
      draft.scanOcrJobs.push(job);
      log(draft, {
        action: 'Update',
        entity: 'FileScanPage',
        entityId: scanId,
        before: row.ocrText?.trim() ? 'text present' : 'no text',
        after: protectedText ? 'manual or legacy correction preserved' : `${text.length} characters`,
        summary: protectedText
          ? `OCR correction protected for page ${row.pageNo} of ${row.fileBarcode}: demo mode`
          : `OCR re-run for page ${row.pageNo} of ${row.fileBarcode}: demo mode`,
      });
    });
    return ok(job);
  },

  async latestOcrJob(scanId, sourceRevision, sourceVariant) {
    return (
      store
        .getState()
        .scanOcrJobs.filter(
          (job) =>
            job.scanId === scanId &&
            job.sourceRevision === sourceRevision &&
            job.sourceVariant === sourceVariant,
        )
        .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || b.id.localeCompare(a.id))[0] ??
        null
    );
  },

  async ocrJob(scanId, jobId) {
    return store
      .getState()
      .scanOcrJobs.find((job) => job.scanId === scanId && job.id === jobId) ?? null;
  },

  async rotate(scanId, degrees, expectedSourceRevision) {
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    if (![90, 180, 270].includes(degrees))
      return err('Rotation must be 90, 180 or 270 degrees.', 'degrees');
    if (sourceRevisionOf(row) !== expectedSourceRevision)
      return err('The page source changed. Reload before editing it.', 'expectedSourceRevision');
    const nextSourceRevision = String(Number(sourceRevisionOf(row)) + 1);
    store.update((draft) => {
      const page = draft.scanPages.find((item) => item.id === scanId);
      if (page) {
        page.enhancement = `rotated ${degrees}°`;
        page.hasProcessed = true;
        page.sourceRevision = nextSourceRevision;
      }
      log(draft, {
        action: 'Update',
        entity: 'FileScanPage',
        entityId: scanId,
        before: 'original',
        after: `rotated ${degrees}°`,
        summary: `Page ${row.pageNo} of ${row.fileBarcode} rotated (original kept)`,
      });
    });
    return ok({ ...row, enhancement: `rotated ${degrees}°`, hasProcessed: true, sourceRevision: nextSourceRevision });
  },

  async enhance(scanId, operation, expectedSourceRevision) {
    const labels: Record<string, string> = {
      deskew: 'deskewed',
      despeckle: 'despeckled',
      binarize: 'binarized',
      crop: 'cropped',
      contrast: 'contrast (CLAHE)',
    };
    const label = labels[operation];
    if (!label) return err('Unknown enhancement operation.', 'operation');
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    if (sourceRevisionOf(row) !== expectedSourceRevision)
      return err('The page source changed. Reload before editing it.', 'expectedSourceRevision');
    const nextSourceRevision = String(Number(sourceRevisionOf(row)) + 1);
    store.update((draft) => {
      const page = draft.scanPages.find((item) => item.id === scanId);
      if (page) {
        page.enhancement = label;
        page.hasProcessed = true;
        page.sourceRevision = nextSourceRevision;
      }
      log(draft, {
        action: 'Update',
        entity: 'FileScanPage',
        entityId: scanId,
        before: 'original',
        after: label,
        summary: `Page ${row.pageNo} of ${row.fileBarcode} ${label} (original kept)`,
      });
    });
    return ok({ ...row, enhancement: label, hasProcessed: true, sourceRevision: nextSourceRevision });
  },

  async revert(scanId, expectedSourceRevision) {
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    if (!row.hasProcessed) return err('This page has no processed copy to revert.', 'scanId');
    if (sourceRevisionOf(row) !== expectedSourceRevision)
      return err('The page source changed. Reload before editing it.', 'expectedSourceRevision');
    const nextSourceRevision = String(Number(sourceRevisionOf(row)) + 1);
    store.update((draft) => {
      const page = draft.scanPages.find((item) => item.id === scanId);
      if (page) {
        page.enhancement = undefined;
        page.hasProcessed = false;
        page.sourceRevision = nextSourceRevision;
      }
      log(draft, {
        action: 'Update',
        entity: 'FileScanPage',
        entityId: scanId,
        before: row.enhancement ?? 'processed',
        after: 'original',
        summary: `Page ${row.pageNo} of ${row.fileBarcode} reverted to the original scan`,
      });
    });
    return ok({ ...row, enhancement: undefined, hasProcessed: false, sourceRevision: nextSourceRevision });
  },

  async duplicate(scanId) {
    const row = store.getState().scanPages.find((item) => item.id === scanId);
    if (!row) return err('Scan page not found.', 'scanId');
    const siblings = store
      .getState()
      .scanPages.filter(
        (item) => item.fileBarcode === row.fileBarcode && item.pageNo === row.pageNo,
      );
    const nextVersion = siblings.reduce((max, item) => Math.max(max, item.version), 0) + 1;
    const nextOrder =
      store
        .getState()
        .scanPages.filter((item) => item.fileBarcode === row.fileBarcode)
        .reduce((max, item) => Math.max(max, item.orderIndex ?? item.pageNo), 0) + 1;
    const copy: FileScan = {
      ...row,
      id: newId('scan'),
      version: nextVersion,
      status: 'Pending review',
      note: `Duplicated from version ${row.version}.`,
      uploadedAt: timestamp(),
      uploadedBy: session.actorName(),
      orderIndex: nextOrder,
    };
    store.update((draft) => {
      draft.scanPages.push(copy);
      log(draft, {
        action: 'Create',
        entity: 'FileScanPage',
        entityId: copy.id,
        before: '-',
        after: `duplicate of v${row.version}`,
        summary: `Page ${row.pageNo} of ${row.fileBarcode} duplicated as version ${nextVersion}`,
      });
    });
    return ok(copy);
  },

  async scanBlob(scanId, variant) {
    // Local mode keeps one blob per page; the processed variant is the same
    // bytes (the enhancement is simulated). The API serves the real copy.
    void variant;
    return localDocumentBlob('page', scanId);
  },

  // Deliverable PDFs (§3.5), round 4: rows persist in the store and their bytes
  // in the IndexedDB document store, so the studio's history — including every
  // superseded build — survives a refresh. Local mode composes a real, minimal
  // text PDF from the pages' OCR text; the API composes the image deliverable
  // with QuestPDF.
  async listPdfs(fileId) {
    const file = await filesService.get(fileId);
    if (!file) return [];
    return store
      .getState()
      .derivatives.filter((row) => row.fileId === fileId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  },

  async pdfBuildPreflight(fileId): Promise<Result<PdfBuildPreflight>> {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    const pages = approvedBuildPages(await scansService.list(fileId));
    const blockers = pages.length === 0
      ? ['No approved scan pages are available to build from.']
      : [];
    const sources: PdfBuildSource[] = pages.map((page, index) => {
      const blocker = page.hasDocument ? null : 'No stored scan bytes are registered for this page.';
      if (blocker) blockers.push(`Page ${page.pageNo}, version ${page.version}: ${blocker}`);
      return {
        scanId: page.id,
        outputPage: index + 1,
        sheetNumber: page.pageNo,
        version: page.version,
        filename: page.filename,
        sourceVariant: page.hasProcessed ? 'processed' : 'original',
        sourceBytesAvailable: page.hasDocument === true,
        sizeBytes: page.sizeBytes ?? null,
        hasSavedOcrText: Boolean(page.ocrText?.trim()),
        blocker,
      };
    });
    const checkedSourceBytes = sources.reduce(
      (total, source) => total + (source.sourceBytesAvailable ? (source.sizeBytes ?? 0) : 0),
      0,
    );
    return ok({
      source: 'local-demo',
      approvedPageCount: pages.length,
      canBuild: pages.length > 0 && sources.every((source) => source.sourceBytesAvailable),
      checkedSourceBytes,
      notice:
        'Local demo checks registered scan-byte state only. The API verifies stored bytes and build limits again when you build.',
      blockers,
      sources,
    });
  },

  async buildPdf(fileId, filename, remarks, operationId) {
    const file = await filesService.get(fileId);
    if (!file) return err('File not found.', 'fileId');
    const requestFingerprint = JSON.stringify({
      fileName: filename?.trim() || null,
      remarks: remarks?.trim() || null,
    });
    if (operationId) {
      const replay = store
        .getState()
        .derivatives.find((row) => row.fileId === fileId && row.buildOperationId === operationId);
      if (replay) {
        return replay.buildRequestFingerprint === requestFingerprint
          ? ok(replay)
          : err(
              'This operation ID was already used with a different filename or remarks. Start a new build operation.',
              'operationId',
            );
      }
    }
    const pages = approvedBuildPages(await scansService.list(fileId));
    if (pages.length === 0) {
      return err(
        'No approved scan pages are available to build from. Review the Studio pages first.',
        'fileId',
      );
    }
    const missing = pages.filter((row) => !row.hasDocument);
    if (missing.length > 0) {
      return err(
        missing
          .map(
            (row) =>
              `Cannot build PDF: approved scan ${row.id} (sheet ${row.pageNo}, version ${row.version}) has missing scan bytes.`,
          )
          .join(' '),
        'fileId',
      );
    }
    const texts = pages.map((row, index) => ({
      label: `${file.fileNumber} — ${file.subject} · page ${index + 1} of ${pages.length}`,
      text:
        row.ocrText?.trim() || `Page ${row.pageNo} of ${file.fileNumber} (${row.documentSize}).`,
    }));
    const bytes = composeLocalPdf(texts);
    const existingDerivs = store.getState().derivatives.filter((d) => d.fileId === file.id);
    const existingDocs = await filesService.listDocuments(file.id);
    const latestOriginal = existingDocs[0]?.filename ?? existingDerivs[0]?.filename;
    let computedName = filename?.trim();
    if (!computedName) {
      if (latestOriginal) {
        const clean = latestOriginal.replace(/\.pdf$/i, '').replace(/[_-]v\d+$/i, '');
        computedName = `${clean}_v${existingDerivs.length + 2}.pdf`;
      } else {
        computedName = `${file.fileNumber}_v1.pdf`;
      }
    }
    if (!computedName.toLowerCase().endsWith('.pdf')) computedName += '.pdf';

    const derivative: DocumentDerivative = {
      id: newId('derivative'),
      fileId: file.id,
      fileBarcode: file.fileBarcode,
      fileNumber: file.fileNumber,
      kind: 'Pdf',
      filename: computedName,
      sizeBytes: bytes.byteLength,
      sha256: '',
      pageCount: pages.length,
      sourceVersions: pages.map((row) => `#${row.id}:v${row.version}`).join(', '),
      includesOcrText: pages.some((row) => !!row.ocrText?.trim()),
      textLayerOutcome: pages.some((row) => !!row.ocrText?.trim())
        ? 'searchable'
        : 'image_only_no_text',
      provenance: {
        schemaVersion: 1,
        operation: 'studio_build',
        sourceKind: 'approved_scan_pages',
        pages: pages.map((row, index) => ({
          outputPage: index + 1,
          scanId: row.id,
          scanPageNo: row.pageNo,
          scanVersion: row.version,
          sourceVariant: row.hasProcessed ? 'processed' : 'original',
          sourceSha256: row.sha256,
          sourceSettings: `size=${row.documentSize}; enhancement=${row.enhancement ?? 'none'}`,
          ocrRevision: row.ocrRevision,
          textSource: row.ocrText?.trim() ? 'saved_scan_ocr' : 'none',
          textOutcome: row.ocrText?.trim() ? 'included' : 'no_text',
        })),
      },
      buildOperationId: operationId,
      buildRequestFingerprint: requestFingerprint,
      createdAt: timestamp(),
      createdBy: session.actorName(),
      // A fresh build waits for reviewer sign-off before it is the deliverable.
      status: 'Pending approval',
      reviewNote: remarks?.trim() || undefined,
    };
    await saveLocalDerivativeBytes(derivative.id, bytes);
    store.update((draft) => {
      draft.derivatives.unshift(derivative);
      log(draft, {
        action: 'Create',
        entity: 'DocumentDerivative',
        entityId: derivative.id,
        before: '-',
        after: `${derivative.filename}; pages=${derivative.pageCount}; status=pending approval`,
        summary: `Deliverable PDF built for ${file.fileBarcode} from ${pages.length} approved page(s)`,
      });
    });
    return ok(derivative);
  },

  async reviewPdf(derivativeId, decision, note, _fileId, expectedStatus = 'Pending approval') {
    const row = store.getState().derivatives.find((item) => item.id === derivativeId);
    if (!row) return err('Deliverable PDF not found.', 'derivativeId');
    if (row.status !== expectedStatus) {
      return err(
        'This deliverable changed while you were reviewing it. Reload the latest status before deciding.',
        'expectedStatus',
      );
    }
    if (row.status !== 'Pending approval') {
      return err(`This PDF was already ${row.status.toLowerCase()}.`, 'derivativeId');
    }
    if (decision === 'Rejected' && !note?.trim()) {
      return err('A rejection reason is required.', 'note');
    }
    const updated: DocumentDerivative = {
      ...row,
      status: decision,
      reviewedBy: session.actorName(),
      reviewedAt: timestamp(),
      reviewNote: note?.trim() || undefined,
    };
    store.update((draft) => {
      const index = draft.derivatives.findIndex((item) => item.id === derivativeId);
      if (index >= 0) draft.derivatives[index] = updated;
      log(draft, {
        action: decision === 'Approved' ? 'Approve' : 'Reject',
        entity: 'DocumentDerivative',
        entityId: derivativeId,
        before: 'pending approval',
        after: decision.toLowerCase(),
        summary: `${row.filename} ${decision.toLowerCase()} by ${updated.reviewedBy}`,
      });
    });
    return ok(updated);
  },

  async removePdf(derivativeId) {
    const row = store.getState().derivatives.find((item) => item.id === derivativeId);
    if (!row) return err('Deliverable PDF not found.', 'derivativeId');
    store.update((draft) => {
      draft.derivatives = draft.derivatives.filter((item) => item.id !== derivativeId);
      log(draft, {
        action: 'Delete',
        entity: 'DocumentDerivative',
        entityId: derivativeId,
        before: row.status.toLowerCase(),
        after: 'deleted',
        summary: `Removed deliverable build ${row.filename} (${row.status})`,
      });
    });
    await deleteLocalDerivativeBytes(derivativeId);
    return ok(true);
  },

  async pdfBlob(derivativeId) {
    const blob = localDerivativeBlob(derivativeId);
    // A missing blob (cleared browser storage) still downloads an empty shell
    // rather than failing the whole studio, mirroring the old behaviour.
    return blob ?? new Blob([], { type: 'application/pdf' });
  },
};

/** The stored bytes a compression target refers to, from either store. */
async function compressionSourceBlob(target: CompressionTarget): Promise<Blob | null> {
  if (target.source === 'document') {
    return filesService.documentBlob(target.fileId, target.id);
  }
  return localDerivativeBlob(target.id);
}

/** The display name of the version being compressed. */
function compressionSourceName(target: CompressionTarget): string {
  if (target.source === 'derivative') {
    const row = store.getState().derivatives.find((item) => item.id === target.id);
    if (row) return row.filename;
  }
  return 'document.pdf';
}

/** `Report_v2.pdf` → `Report_v2_compressed.pdf`, `-2` on a name clash. */
function uniqueCompressionName(sourceName: string, existing: DocumentDerivative[]): string {
  const base = sourceName.replace(/\.pdf$/i, '').replace(/_compressed(-\d+)?$/i, '');
  let candidate = `${base}_compressed.pdf`;
  let counter = 2;
  const taken = new Set(existing.map((row) => row.filename.toLowerCase()));
  while (taken.has(candidate.toLowerCase())) {
    candidate = `${base}_compressed-${counter}.pdf`;
    counter += 1;
  }
  return candidate;
}

/** A small, valid, text-only PDF: one page per sheet, with header lines. */
function composeLocalPdf(pages: Array<{ label: string; text: string }>): Uint8Array {
  const esc = (s: string) =>
    s
      .split('')
      .map((ch) => (ch === '(' || ch === ')' || ch === '\\' ? '\\' + ch : ch))
      .join('');
  const objects: string[] = [];
  const pageCount = pages.length;
  const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(' ');
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageCount} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((page, index) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
    );
    const lines = [...(page.text.match(/.{1,90}(?:\s|$)/g)?.slice(0, 40) ?? [])];
    const content =
      'BT /F1 10 Tf 40 800 Td 14 TL\n' +
      lines.map((line) => `(${esc(line)}) Tj T*`).join('\n') +
      '\nET';
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i += 1) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}
