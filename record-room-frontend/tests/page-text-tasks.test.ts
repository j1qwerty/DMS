import { describe, expect, it, vi } from 'vitest';
import { PageTextCache, readPageTexts } from '../src/lib/pageTextTasks';

describe('page text tasks', () => {
  it('keeps a bounded least-recently-used page text cache', () => {
    const cache = new PageTextCache(2);
    cache.set(1, 'one');
    cache.set(2, 'two');
    expect(cache.get(1)).toBe('one');
    cache.set(3, 'three');

    expect(cache.get(1)).toBe('one');
    expect(cache.get(2)).toBeUndefined();
    expect(cache.get(3)).toBe('three');
  });

  it('reports sequential progress and stops after the task becomes stale', async () => {
    let current = true;
    const loadPage = vi.fn(async (page: number) => {
      if (page === 2) current = false;
      return `page ${page}`;
    });
    const onProgress = vi.fn();
    const onPage = vi.fn();

    const result = await readPageTexts(4, loadPage, () => current, onPage, onProgress);

    expect(result).toBe(false);
    expect(loadPage).toHaveBeenCalledTimes(2);
    expect(onPage).toHaveBeenCalledTimes(1);
    expect(onPage).toHaveBeenCalledWith(1, 'page 1');
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledWith(1, 4);
  });

  it('returns all page text in order when the task stays current', async () => {
    const onProgress = vi.fn();
    const onPage = vi.fn();
    const result = await readPageTexts(
      3,
      async (page) => `text ${page}`,
      () => true,
      onPage,
      onProgress,
    );

    expect(result).toBe(true);
    expect(onPage.mock.calls).toEqual([
      [1, 'text 1'],
      [2, 'text 2'],
      [3, 'text 3'],
    ]);
    expect(onProgress.mock.calls).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
  });
});
