import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLegacyRecents,
  getRecentFiles,
  getRecentSearches,
  pushRecentFile,
  pushRecentSearch,
  recentScope,
} from '../src/lib/recent';

describe('scoped palette recents', () => {
  let values: Map<string, string>;

  beforeEach(() => {
    values = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } as unknown as Storage);
  });

  afterEach(() => vi.unstubAllGlobals());

  const file = { id: 'f-1', ref: 'RF-1', subject: 'Sealed record', status: 'Available' };

  it('isolates file and search recents by account and runtime profile', () => {
    const accountA = recentScope({ id: '1', userName: 'alice' }, 'api:server-a');
    const accountB = recentScope({ id: '2', userName: 'bob' }, 'api:server-a');
    const localA = recentScope({ id: '1', userName: 'alice' }, 'local');

    pushRecentFile(file, accountA);
    pushRecentSearch('confidential query', accountA);

    expect(getRecentFiles(accountA)).toEqual([file]);
    expect(getRecentSearches(accountA)).toEqual(['confidential query']);
    expect(getRecentFiles(accountB)).toEqual([]);
    expect(getRecentSearches(accountB)).toEqual([]);
    expect(getRecentFiles(localA)).toEqual([]);
    expect(getRecentSearches(localA)).toEqual([]);
  });

  it('does not write recents without an authenticated account scope', () => {
    pushRecentFile(file, null);
    pushRecentSearch('confidential query', null);

    expect(values.size).toBe(0);
    expect(getRecentFiles(null)).toEqual([]);
    expect(getRecentSearches(null)).toEqual([]);
  });

  it('removes the old global keys instead of migrating shared-terminal data', () => {
    values.set('rr.recent-files', JSON.stringify([file]));
    values.set('rr.recent-searches', JSON.stringify(['old query']));

    clearLegacyRecents();

    expect(values.has('rr.recent-files')).toBe(false);
    expect(values.has('rr.recent-searches')).toBe(false);
  });
});
