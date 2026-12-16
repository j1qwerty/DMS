import type { RecordFile } from '../types';

/** Return exact file-number matches from a broader server-side search result. */
export function exactFileNumberMatches<T extends Pick<RecordFile, 'fileNumber'>>(
  files: readonly T[],
  query: string,
): T[] {
  const normalizedQuery = query.trim().toUpperCase();
  if (!normalizedQuery) return [];
  return files.filter((file) => file.fileNumber.trim().toUpperCase() === normalizedQuery);
}
