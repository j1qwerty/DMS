import { describe, expect, it } from 'vitest';
import { exactFileNumberMatches } from '../src/lib/file-lookup';

describe('exact file-number lookup', () => {
  it('matches the normalized exact file number, not a fuzzy result', () => {
    const files = [{ fileNumber: 'RF-001' }, { fileNumber: 'RF-0012' }];

    expect(exactFileNumberMatches(files, ' rf-001 ')).toEqual([{ fileNumber: 'RF-001' }]);
    expect(exactFileNumberMatches(files, 'RF-00')).toEqual([]);
  });

  it('keeps duplicate exact historical numbers ambiguous', () => {
    const files = [{ fileNumber: 'OLD-0042' }, { fileNumber: 'old-0042' }];

    expect(exactFileNumberMatches(files, 'OLD-0042')).toHaveLength(2);
  });
});
