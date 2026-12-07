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

function isRecoveryItem(value: unknown): value is AttachmentRecoveryItem {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<AttachmentRecoveryItem>;
  return (
    Number.isInteger(item.key) &&
    typeof item.name === 'string' &&
    (item.kind === 'PDF document' || item.kind === 'page scan') &&
    ['failed', 'uncertain', 'stored'].includes(item.status ?? '') &&
    typeof item.message === 'string' &&
    typeof item.uploadOperationId === 'string' &&
    Number.isFinite(item.size) &&
    Number.isFinite(item.lastModified) &&
    typeof item.mimeType === 'string' &&
    (item.sha256 === undefined || /^[a-f\d]{64}$/i.test(item.sha256)) &&
    (item.pageNo === undefined || Number.isInteger(item.pageNo)) &&
    (item.scanId === undefined || typeof item.scanId === 'string')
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
    const value: unknown = JSON.parse(raw);
    if (
      typeof value !== 'object' ||
      value === null ||
      typeof (value as AttachmentRecoveryRecord).recordId !== 'string' ||
      typeof (value as AttachmentRecoveryRecord).reference !== 'string' ||
      typeof (value as AttachmentRecoveryRecord).updatedAt !== 'string' ||
      !Array.isArray((value as AttachmentRecoveryRecord).items) ||
      !(value as AttachmentRecoveryRecord).items.every(isRecoveryItem)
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
    if (record) localStorage.setItem(storageKey, JSON.stringify(record));
    else localStorage.removeItem(storageKey);
  } catch {
    // Recovery is best effort when browser storage is blocked or full.
  }
}

export function clearAttachmentRecovery(user: AppUser | null): void {
  writeAttachmentRecovery(user, null);
}
