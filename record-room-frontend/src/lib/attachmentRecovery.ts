import type { AppUser } from '../types';
import { RECENT_PROFILE, recentScope } from './recent';

export interface AttachmentRecoveryItem {
  key: number;
  name: string;
  kind: 'PDF document' | 'page scan';
  status: 'stored' | 'failed' | 'uncertain';
  message: string;
  pageNo?: number;
  scanId?: string;
  uploadOperationId: string;
  size: number;
  lastModified: number;
  mimeType: string;
  sha256?: string;
}

export interface AttachmentRecoveryRecord {
  recordId: string;
  reference: string;
  updatedAt: string;
  items: AttachmentRecoveryItem[];
}

const BASE_KEY = 'rr.file-attachment-recovery.v1';
export const MAX_RECOVERABLE_ATTACHMENTS = 50;
const MAX_RECOVERY_BYTES = 64 * 1024;
const MAX_NAME_LENGTH = 512;
const MAX_MESSAGE_LENGTH = 512;

function isRecoveryItem(value: unknown): value is AttachmentRecoveryItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<AttachmentRecoveryItem>;
  return (
    Number.isInteger(item.key) &&
    (item.key ?? -1) >= 0 &&
    (item.key ?? MAX_RECOVERABLE_ATTACHMENTS) < MAX_RECOVERABLE_ATTACHMENTS &&
    typeof item.name === 'string' &&
    item.name.length <= MAX_NAME_LENGTH &&
    (item.kind === 'PDF document' || item.kind === 'page scan') &&
    ['failed', 'uncertain', 'stored'].includes(item.status ?? '') &&
    typeof item.message === 'string' &&
    item.message.length <= MAX_MESSAGE_LENGTH &&
    typeof item.uploadOperationId === 'string' &&
    item.uploadOperationId.length > 0 &&
    item.uploadOperationId.length <= 128 &&
    Number.isFinite(item.size) &&
    Number.isFinite(item.lastModified) &&
    typeof item.mimeType === 'string' &&
    item.mimeType.length <= 128 &&
    (item.sha256 === undefined || /^[a-f\d]{64}$/i.test(item.sha256)) &&
    (item.pageNo === undefined || (Number.isInteger(item.pageNo) && item.pageNo > 0)) &&
    (item.scanId === undefined || (typeof item.scanId === 'string' && item.scanId.length <= 128))
  );
}

function key(user: AppUser | null): string | null {
  const scope = recentScope(user, RECENT_PROFILE);
  if (!scope) return null;
  return `${BASE_KEY}:${encodeURIComponent(scope.profile)}:${encodeURIComponent(scope.account)}`;
}

export function readAttachmentRecovery(user: AppUser | null): AttachmentRecoveryRecord | null {
  const storageKey = key(user);
  if (!storageKey || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    if (new TextEncoder().encode(raw).byteLength > MAX_RECOVERY_BYTES) {
      localStorage.removeItem(storageKey);
      return null;
    }
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== 'object' ||
      value === null ||
      typeof (value as AttachmentRecoveryRecord).recordId !== 'string' ||
      (value as AttachmentRecoveryRecord).recordId.length === 0 ||
      (value as AttachmentRecoveryRecord).recordId.length > 128 ||
      typeof (value as AttachmentRecoveryRecord).reference !== 'string' ||
      (value as AttachmentRecoveryRecord).reference.length > 256 ||
      typeof (value as AttachmentRecoveryRecord).updatedAt !== 'string' ||
      (value as AttachmentRecoveryRecord).updatedAt.length > 64 ||
      !Array.isArray((value as AttachmentRecoveryRecord).items) ||
      (value as AttachmentRecoveryRecord).items.length > MAX_RECOVERABLE_ATTACHMENTS ||
      !(value as AttachmentRecoveryRecord).items.every(isRecoveryItem) ||
      new Set((value as AttachmentRecoveryRecord).items.map((item) => item.key)).size !==
        (value as AttachmentRecoveryRecord).items.length
    ) {
      localStorage.removeItem(storageKey);
      return null;
    }
    return value as AttachmentRecoveryRecord;
  } catch {
    return null;
  }
}

export function writeAttachmentRecovery(
  user: AppUser | null,
  record: AttachmentRecoveryRecord | null,
): void {
  const storageKey = key(user);
  if (!storageKey || typeof localStorage === 'undefined') return;
  try {
    if (!record) {
      localStorage.removeItem(storageKey);
      return;
    }
    const bounded: AttachmentRecoveryRecord = {
      ...record,
      items: record.items.map((item) => ({
        ...item,
        message: item.message.slice(0, MAX_MESSAGE_LENGTH),
      })),
    };
    if (
      bounded.recordId.length === 0 ||
      bounded.recordId.length > 128 ||
      bounded.reference.length > 256 ||
      bounded.updatedAt.length > 64 ||
      bounded.items.length > MAX_RECOVERABLE_ATTACHMENTS ||
      bounded.items.some((item) => item.name.length > MAX_NAME_LENGTH) ||
      !bounded.items.every(isRecoveryItem) ||
      new Set(bounded.items.map((item) => item.key)).size !== bounded.items.length
    ) return;
    const serialized = JSON.stringify(bounded);
    if (new TextEncoder().encode(serialized).byteLength <= MAX_RECOVERY_BYTES) {
      localStorage.setItem(storageKey, serialized);
    }
  } catch {
    // Recovery is best effort when browser storage is blocked or full.
  }
}

export function clearAttachmentRecovery(user: AppUser | null): void {
  writeAttachmentRecovery(user, null);
}
