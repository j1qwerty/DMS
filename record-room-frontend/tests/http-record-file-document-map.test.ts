import { describe, expect, it } from 'vitest';
import { toRecordFileDocument } from '../src/services/http/map';

describe('HTTP record document mapping', () => {
  it('preserves the upload operation ID used for retry reconciliation', () => {
    const document = toRecordFileDocument({
      id: 9,
      fileId: 42,
      fileBarcode: 'RF-42',
      version: 3,
      fileName: 'register.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      sha256: 'a'.repeat(64),
      uploadedAt: '2026-12-07T10:00:00Z',
      uploadedBy: 'operator',
      uploadOperationId: '17e4567-e89b-12d3-a456-426614174000',
    });

    expect(document).toMatchObject({
      id: '9',
      fileId: '42',
      filename: 'register.pdf',
      uploadOperationId: '17e4567-e89b-12d3-a456-426614174000',
    });
  });

  it('remains compatible with document metadata from older API responses', () => {
    const document = toRecordFileDocument({
      id: 9,
      fileId: 42,
      fileBarcode: 'RF-42',
      version: 1,
      fileName: 'register.pdf',
      contentType: 'application/pdf',
      sizeBytes: 1024,
      sha256: 'a'.repeat(64),
      uploadedAt: '2026-12-07T10:00:00Z',
      uploadedBy: 'operator',
    });

    expect(document.uploadOperationId).toBeUndefined();
  });
});
