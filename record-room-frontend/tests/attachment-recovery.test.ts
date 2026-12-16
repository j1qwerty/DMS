import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_RECOVERABLE_ATTACHMENTS,
  readAttachmentRecovery,
  writeAttachmentRecovery,
  type AttachmentRecoveryRecord,
} from '../src/lib/attachmentRecovery';
import type { AppUser } from '../src/types';

const values = new Map<string, string>();
const storage: Storage = {
  get length() {
    return values.size;
  },
  clear: () => values.clear(),
  getItem: (key) => values.get(key) ?? null,
  key: (index) => Array.from(values.keys())[index] ?? null,
  removeItem: (key) => values.delete(key),
  setItem: (key, value) => values.set(key, value),
};

const firstUser: AppUser = {
  id: 'user-1',
  userName: 'operator-one',
  displayName: 'Operator One',
  role: 'Operator',
  active: true,
  lastLoginAt: '2026-12-07T00:00:00Z',
};

const secondUser: AppUser = { ...firstUser, id: 'user-2', userName: 'operator-two' };

function recovery(count = 1): AttachmentRecoveryRecord {
  return {
    recordId: 'file-1',
    reference: 'RF-001',
    updatedAt: '2026-12-07T00:00:00Z',
    items: Array.from({ length: count }, (_, key) => ({
      key,
      name: `scan-${key}.png`,
      kind: 'page scan' as const,
      status: 'failed' as const,
      message: 'Upload failed.',
      pageNo: key + 1,
      uploadOperationId: `operation-${key}`,
      size: 100,
      lastModified: 1,
      mimeType: 'image/png',
      sha256: 'a'.repeat(64),
    })),
  };
}

describe('account-scoped attachment recovery metadata', () => {
  beforeEach(() => {
    values.clear();
    vi.stubGlobal('localStorage', storage);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps each recovery record within its account scope', () => {
    const saved = recovery();
    writeAttachmentRecovery(firstUser, saved);

    expect(readAttachmentRecovery(firstUser)).toEqual(saved);
    expect(readAttachmentRecovery(secondUser)).toBeNull();
  });

  it('does not persist an unbounded attachment list', () => {
    writeAttachmentRecovery(firstUser, recovery(MAX_RECOVERABLE_ATTACHMENTS + 1));

    expect(readAttachmentRecovery(firstUser)).toBeNull();
  });
});
