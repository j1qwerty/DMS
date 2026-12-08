import { describe, expect, it } from 'vitest';
import { workFilterFromParam } from '../src/pages/DigitizationPage';

describe('digitization worklist status URL filter', () => {
  it('restores each supported status filter from the URL', () => {
    expect(workFilterFromParam('processing')).toBe('processing');
    expect(workFilterFromParam('studio-import-failed')).toBe('studio-import-failed');
  });

  it('uses the unfiltered view for missing or unsupported URL values', () => {
    expect(workFilterFromParam(null)).toBe('all');
    expect(workFilterFromParam('unknown')).toBe('all');
  });
});
