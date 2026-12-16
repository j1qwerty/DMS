import { describe, expect, it } from 'vitest';
import { eligibleReviewSelection } from '../src/lib/reviewSelection';

describe('eligible review selection', () => {
  it('defaults to all eligible pages before the reviewer makes an explicit choice', () => {
    expect(eligibleReviewSelection(['page-a', 'page-b'], [], false)).toEqual(['page-a', 'page-b']);
  });

  it('intersects deliberate choices with pending pages and excludes incoming or unchecked IDs', () => {
    expect(
      eligibleReviewSelection(
        ['page-a', 'page-b', 'page-c', 'page-new'],
        ['page-a', 'page-c'],
        true,
      ),
    ).toEqual(['page-a', 'page-c']);
  });

  it('keeps an explicitly empty selection empty when pending membership changes', () => {
    expect(eligibleReviewSelection(['page-new'], [], true)).toEqual([]);
  });
});
