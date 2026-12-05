/** Small LRU cache so Find does not retain text for every page in a large PDF. */
export class PageTextCache {
  private readonly values = new Map<number, string>();

  constructor(private readonly limit = 24) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error('Page text cache limit must be a positive integer.');
    }
  }

  get(page: number): string | undefined {
    const value = this.values.get(page);
    if (value === undefined) return undefined;
    this.values.delete(page);
    this.values.set(page, value);
    return value;
  }

  set(page: number, text: string): void {
    this.values.delete(page);
    this.values.set(page, text);
    while (this.values.size > this.limit) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) return;
      this.values.delete(oldest);
    }
  }

  clear(): void {
    this.values.clear();
  }
}

/** Reads page text sequentially and stops before publishing stale task results. */
export async function readPageTexts(
  pageCount: number,
  loadPage: (page: number) => Promise<string>,
  isCurrent: () => boolean,
  onPage: (page: number, text: string) => void,
  onProgress: (completed: number, total: number) => void,
): Promise<boolean> {
  const total = Math.max(0, Math.floor(pageCount));
  for (let page = 1; page <= total; page += 1) {
    if (!isCurrent()) return false;
    const text = await loadPage(page);
    if (!isCurrent()) return false;
    onPage(page, text);
    onProgress(page, total);
  }
  return isCurrent();
}
