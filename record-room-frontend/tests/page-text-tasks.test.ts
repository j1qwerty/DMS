import { describe, expect, it, vi } from 'vitest';
import {
  copyPageText,
  matchPageText,
  PageTextCache,
  readPageTexts,
} from '../src/lib/pageTextTasks';

describe('page text tasks', () => {
  it('keeps saved OCR matches when PDF extraction fails and marks the partial read', () => {
    expect(
      matchPageText('Reference 42', { text: '', extractionFailed: true }, 'reference 42'),
    ).toEqual({ inOcr: true, inPdf: false, extractionFailed: true });
  });

  it('keeps PDF matches from readable pages without marking them as extraction failures', () => {
    expect(
      matchPageText('', { text: 'Invoice 730', extractionFailed: false }, 'invoice 730'),
    ).toEqual({ inOcr: false, inPdf: true, extractionFailed: false });
  });

  it('leaves a genuine no-match distinguishable from an extraction failure', () => {
    expect(
      matchPageText(
        'unrelated saved OCR',
        { text: 'unrelated PDF text', extractionFailed: false },
        'missing',
      ),
    ).toEqual({ inOcr: false, inPdf: false, extractionFailed: false });
  });

  it('preserves saved OCR for Copy all', () => {
    expect(copyPageText('Saved page text', false, { text: '', extractionFailed: false })).toEqual({
      text: 'Saved page text',
      extractionFailed: false,
    });
  });

  it('retains the failed PDF fallback outcome for Copy all reporting', () => {
    expect(copyPageText(undefined, false, { text: '', extractionFailed: true })).toEqual({
      text: '',
      extractionFailed: true,
    });
  });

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
