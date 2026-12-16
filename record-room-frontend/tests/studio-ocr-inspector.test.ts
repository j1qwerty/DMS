import { describe, expect, it } from 'vitest';
import {
  getCurrentStudioOcrNotice,
  matchesStudioOcrJobSource,
  type StudioOcrRunNotice,
} from '../src/components/studio/StudioOcrInspector';
import type { FileScan } from '../src/types';

const scan = {
  id: 'scan-1',
  fileId: 'file-1',
  fileBarcode: 'RR-1',
  filename: 'page-1.jpg',
  pageNo: 1,
  version: 1,
  documentSize: 'A4',
  status: 'Under Digitization',
  note: '',
  uploadedAt: '2026-12-08T00:00:00Z',
  uploadedBy: 'operator',
  sourceRevision: '4',
  hasProcessed: true,
} satisfies FileScan;

const notice: StudioOcrRunNotice = {
  scanId: 'scan-1',
  sourceRevision: '4',
  sourceVariant: 'original',
  label: 'OCR complete',
};

describe('Studio OCR inspector source notices', () => {
  it('only shows the notice for the selected source and current scan revision', () => {
    expect(getCurrentStudioOcrNotice(notice, scan, 'original')).toBe(notice);
    expect(getCurrentStudioOcrNotice(notice, scan, 'processed')).toBeNull();
    expect(
      getCurrentStudioOcrNotice({ ...notice, sourceRevision: '3' }, scan, 'original'),
    ).toBeNull();
  });

  it('rejects job responses captured for another scan revision or source variant', () => {
    const jobIdentity = {
      scanId: 'scan-1',
      sourceRevision: '4',
      sourceVariant: 'original' as const,
    };
    expect(matchesStudioOcrJobSource(jobIdentity, 'scan-1', '4', 'original')).toBe(true);
    expect(matchesStudioOcrJobSource(jobIdentity, 'scan-1', '4', 'processed')).toBe(false);
    expect(matchesStudioOcrJobSource(jobIdentity, 'scan-1', '5', 'original')).toBe(false);
    expect(matchesStudioOcrJobSource(jobIdentity, 'scan-2', '4', 'original')).toBe(false);
  });
});
