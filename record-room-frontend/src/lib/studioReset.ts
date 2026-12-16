import type { FileScan } from '../types';

export function isImmutableStudioScan(scan: FileScan | null | undefined): boolean {
  return scan?.status === 'Approved' || scan?.status === 'Active';
}

export function studioResetKeptPages(pages: FileScan[], isAdmin: boolean): FileScan[] {
  return isAdmin ? [] : pages.filter(isImmutableStudioScan);
}
