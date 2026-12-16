/** Recent file and search hints used by the command palette. */

import type { AppUser } from '../types';

export type RecentFile = { id: string; ref: string; subject: string; status: string };
export type RecentScope = { account: string; profile: string };

const FILE_KEY = 'rr.recent-files.v2';
const SEARCH_KEY = 'rr.recent-searches.v2';
const LEGACY_FILE_KEY = 'rr.recent-files';
const LEGACY_SEARCH_KEY = 'rr.recent-searches';
const LIMIT = 6;
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:5199').replace(/\/+$/, '');

/** Separate local demo data from each configured API deployment. */
export const RECENT_PROFILE =
  import.meta.env.VITE_API_MODE === 'http' ? `api:${API_BASE}` : 'local';

/** No identity means no recents read or write. */
export function recentScope(
  user: Pick<AppUser, 'id' | 'userName'> | null,
  profile = RECENT_PROFILE,
): RecentScope | null {
  if (!user) return null;
  const account = `${user.id.trim()}|${user.userName.trim().toLowerCase()}`;
  return account === '|' ? null : { account, profile };
}

function scopedKey(base: string, scope: RecentScope | null): string | null {
  if (!scope) return null;
  return `${base}:${encodeURIComponent(scope.profile)}:${encodeURIComponent(scope.account)}`;
}

/** Removes the signed-in account's history when leaving a shared browser session. */
export function clearRecentData(scope: RecentScope | null): void {
  try {
    const files = scopedKey(FILE_KEY, scope);
    const searches = scopedKey(SEARCH_KEY, scope);
    if (files) localStorage.removeItem(files);
    if (searches) localStorage.removeItem(searches);
  } catch {
    // A blocked store must not prevent sign-out.
  }
}

/** Drops the unsafe, unscoped keys once the scoped format is installed. */
export function clearLegacyRecents(): void {
  try {
    localStorage.removeItem(LEGACY_FILE_KEY);
    localStorage.removeItem(LEGACY_SEARCH_KEY);
  } catch {
    // Storage may be unavailable; scoped reads will safely return empty too.
  }
}

clearLegacyRecents();

function read<T>(key: string | null): T[] {
  if (!key) return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function write<T>(key: string | null, items: T[]): void {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Private browsing or a full quota: recents are a nicety, never an error.
  }
}

/** Records a file visit, newest first, de-duplicated by id within the scope. */
export function pushRecentFile(file: RecentFile, scope: RecentScope | null): void {
  const key = scopedKey(FILE_KEY, scope);
  if (!key) return;
  const next = [file, ...read<RecentFile>(key).filter((item) => item.id !== file.id)];
  write(key, next.slice(0, LIMIT));
}

export function getRecentFiles(scope: RecentScope | null): RecentFile[] {
  return read<RecentFile>(scopedKey(FILE_KEY, scope));
}

/** Records a search term, newest first, de-duplicated case-insensitively. */
export function pushRecentSearch(term: string, scope: RecentScope | null): void {
  const value = term.trim();
  const key = scopedKey(SEARCH_KEY, scope);
  if (value.length < 2 || !key) return;
  const lower = value.toLowerCase();
  const next = [value, ...read<string>(key).filter((item) => item.toLowerCase() !== lower)];
  write(key, next.slice(0, LIMIT));
}

export function getRecentSearches(scope: RecentScope | null): string[] {
  return read<string>(scopedKey(SEARCH_KEY, scope));
}
