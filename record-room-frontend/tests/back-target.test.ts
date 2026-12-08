import { describe, expect, it } from 'vitest';
import { parentOf } from '../src/hooks/useBackTarget';

describe('top-bar back target', () => {
  it('returns a review detail route to the review queue', () => {
    expect(parentOf('/review/42')).toBe('/review');
    expect(parentOf('/review/42/')).toBe('/review');
  });

  it('does not treat the review queue itself as a detail route', () => {
    expect(parentOf('/review')).toBeNull();
  });
});
