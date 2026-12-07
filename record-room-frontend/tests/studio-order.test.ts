import { describe, expect, it } from 'vitest';
import { reconcileStudioPages } from '../src/lib/studioOrder';

describe('Studio order reconciliation', () => {
  it('keeps local order without conflict when OCR status changes during refresh', () => {
    const result = reconcileStudioPages(
      [
        { id: 'a', status: 'Approved' },
        { id: 'b', status: 'Processing' },
      ],
      ['a', 'b'],
      [
        { id: 'b', status: 'Pending review' },
        { id: 'a', status: 'Pending review' },
      ],
      true,
      false,
    );

    expect(result.pages).toEqual([
      { id: 'b', status: 'Processing' },
      { id: 'a', status: 'Approved' },
    ]);
    expect(result.conflict).toBe(false);
  });

  it('preserves the draft and flags changed membership or server order', () => {
    const changedMembership = reconcileStudioPages(
      [
        { id: 'a', status: 'Approved' },
        { id: 'c', status: 'Processing' },
      ],
      ['a', 'b'],
      [
        { id: 'b', status: 'Approved' },
        { id: 'a', status: 'Pending review' },
      ],
      true,
      false,
    );
    expect(changedMembership.pages.map((page) => page.id)).toEqual(['b', 'a', 'c']);
    expect(changedMembership.pages[0]?.status).toBe('Approved');
    expect(changedMembership.conflict).toBe(true);

    const changedOrder = reconcileStudioPages(
      [
        { id: 'b', status: 'Approved' },
        { id: 'a', status: 'Approved' },
      ],
      ['a', 'b'],
      [
        { id: 'a', status: 'Approved' },
        { id: 'b', status: 'Approved' },
      ],
      true,
      false,
    );
    expect(changedOrder.pages.map((page) => page.id)).toEqual(['a', 'b']);
    expect(changedOrder.conflict).toBe(true);
  });
});
