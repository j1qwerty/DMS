import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  documentOcrDraftKey,
  readDocumentOcrDraft,
  removeDocumentOcrDraft,
  writeDocumentOcrDraft,
} from '../src/lib/documentOcrDraft';
import type { RecentScope } from '../src/lib/recent';

describe('account-scoped OCR draft recovery', () => {
  let values: Map<string, string>;

  beforeEach(() => {
    values = new Map();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } as unknown as Storage);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('recovers only for the same account, API profile, attachment, and page', () => {
    const accountA: RecentScope = { account: '1|alice', profile: 'api:server-a' };
    const accountB: RecentScope = { account: '2|bob', profile: 'api:server-a' };
    const key = documentOcrDraftKey(accountA, '7', '9', 2);
    const draft = {
      fileId: '7',
      documentId: '9',
      pageNo: 2,
      text: '  Keep this exact Hindi: नमस्ते  ',
      baseText: 'old text',
      expectedRevision: 4,
    };

    writeDocumentOcrDraft(key, draft);

    expect(readDocumentOcrDraft(key)).toEqual(draft);
    expect(readDocumentOcrDraft(documentOcrDraftKey(accountB, '7', '9', 2))).toBeNull();
    expect(readDocumentOcrDraft(documentOcrDraftKey(accountA, '7', '10', 2))).toBeNull();
    expect(readDocumentOcrDraft(documentOcrDraftKey(accountA, '7', '9', 3))).toBeNull();

    removeDocumentOcrDraft(key);
    expect(readDocumentOcrDraft(key)).toBeNull();
  });

  it('does not create a recovery key without an authenticated scope', () => {
    expect(documentOcrDraftKey(null, '7', '9', 1)).toBeNull();
  });
});
