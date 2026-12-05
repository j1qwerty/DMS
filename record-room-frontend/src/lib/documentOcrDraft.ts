import type { RecentScope } from './recent';

export interface DocumentOcrDraft {
  fileId: string;
  documentId: string;
  pageNo: number;
  text: string;
  baseText: string;
  expectedRevision: number;
}

export function documentOcrDraftKey(
  scope: RecentScope | null,
  fileId: string,
  documentId: string,
  pageNo: number,
): string | null {
  if (!scope || !fileId || !documentId || !Number.isInteger(pageNo) || pageNo < 1) return null;
  return [
    'rr.document-ocr-draft',
    encodeURIComponent(scope.profile),
    encodeURIComponent(scope.account),
    encodeURIComponent(fileId),
    encodeURIComponent(documentId),
    String(pageNo),
  ].join(':');
}

export function readDocumentOcrDraft(key: string | null): DocumentOcrDraft | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const draft = value as Partial<DocumentOcrDraft>;
    if (
      typeof draft.fileId !== 'string' ||
      typeof draft.documentId !== 'string' ||
      !Number.isInteger(draft.pageNo) ||
      typeof draft.text !== 'string' ||
      typeof draft.baseText !== 'string' ||
      !Number.isSafeInteger(draft.expectedRevision) ||
      (draft.expectedRevision ?? -1) < 0
    ) {
      return null;
    }
    return draft as DocumentOcrDraft;
  } catch {
    return null;
  }
}

export function writeDocumentOcrDraft(key: string | null, draft: DocumentOcrDraft): void {
  if (!key) return;
  try {
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch {
    // Recovery is best-effort; the live editor remains usable if storage is blocked.
  }
}

export function removeDocumentOcrDraft(key: string | null): void {
  if (!key) return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // The live editor should not fail because browser storage is unavailable.
  }
}
