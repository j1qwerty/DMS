import { describe, expect, it } from 'vitest';
import { safeReturnPath } from '../src/layouts/returnPath';

describe('safe login return path', () => {
  it('preserves an internal pathname, search and hash', () => {
    expect(safeReturnPath('/files/42/studio?q=ledger&page=3#ocr')).toBe(
      '/files/42/studio?q=ledger&page=3#ocr',
    );
  });

  it('defaults to the file registry when there is no valid return path', () => {
    expect(safeReturnPath(undefined)).toBe('/files');
    expect(safeReturnPath('https://outside.example/')).toBe('/files');
    expect(safeReturnPath('//outside.example/path')).toBe('/files');
    expect(safeReturnPath('/\\outside.example/path')).toBe('/files');
  });
});
