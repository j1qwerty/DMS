import { describe, expect, it } from 'vitest';
import type { FileScan } from '../src/types';
import { studioResetKeptPages } from '../src/lib/studioReset';

function row(id: string, status: FileScan['status']): FileScan {
  return {
    id,
    fileId: 'file-1',
    fileBarcode: 'RR-1',
    filename: `${id}.png`,
    pageNo: 1,
    version: 1,
    documentSize: 'A4',
    status,
    note: '',
    uploadedAt: '2026-12-08',
    uploadedBy: 'test',
  };
}

describe('studio reset retained pages', () => {
  it('includes both approved and active pages in the non-admin retained count', () => {
    const pages = [
      row('approved', 'Approved'),
      row('active', 'Active'),
      row('draft', 'Pending review'),
    ];

    expect(studioResetKeptPages(pages, false).map((page) => page.id)).toEqual([
      'approved',
      'active',
    ]);
  });

  it('does not report protected pages as kept for an admin reset', () => {
    const pages = [row('approved', 'Approved'), row('active', 'Active')];

    expect(studioResetKeptPages(pages, true)).toEqual([]);
  });
});
