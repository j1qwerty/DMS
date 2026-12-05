import type { RecentScope } from './recent';

export interface ScanOcrDraft {
  fileId: string;
  scanId: string;
  pageNo: number;
  text: string;
  baseText: string;
  expectedRevision: number;
  expectedSourceRevision: string;
}

export function scanOcrDraftKey(
  scope: RecentScope | null,
  fileId: string,
  scanId: string,
  pageNo: number,
): string | null {
  if (!scope || !fileId || !scanId || !Number.isInteger(pageNo) || pageNo < 1) return null;
  return [
    'rr.scan-ocr-draft.v1',
    encodeURIComponent(scope.profile),
    encodeURIComponent(scope.account),
    encodeURIComponent(fileId),
    encodeURIComponent(scanId),
    String(pageNo),
  ].join(':');
}

export function readScanOcrDraft(key: string | null): ScanOcrDraft | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const draft = value as Partial<ScanOcrDraft>;
    if (
      typeof draft.fileId !== 'string' ||
      typeof draft.scanId !== 'string' ||
      !Number.isInteger(draft.pageNo) ||
      typeof draft.text !== 'string' ||
      typeof draft.baseText !== 'string' ||
      !Number.isSafeInteger(draft.expectedRevision) ||
      (draft.expectedRevision ?? -1) < 0 ||
      typeof draft.expectedSourceRevision !== 'string'
    )
      return null;
    return draft as ScanOcrDraft;
  } catch {
    return null;
  }
}

export function writeScanOcrDraft(key: string | null, draft: ScanOcrDraft): void {
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // The live editor remains usable if browser storage is blocked.
  }
}

export function removeScanOcrDraft(key: string | null): void {
  if (!key) return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // The live editor should not fail because browser storage is unavailable.
  }
}
