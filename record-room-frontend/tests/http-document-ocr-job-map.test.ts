import { describe, expect, it } from 'vitest';
import { toDocumentOcrJob } from '../src/services/http/map';

describe('HTTP attachment OCR job mapping', () => {
  it('preserves the captured engine snapshot and page outcomes', () => {
    const job = toDocumentOcrJob({
      id: '17e4567-e89b-12d3-a456-426614174000',
      fileId: 42,
      documentId: 9,
      sourceVersion: 3,
      engine: 'Tesseract',
      languages: 'hin+eng',
      model: 'Tesseract traineddata',
      status: 'Completed',
      stage: 'Completed with page failures',
      requestedAt: '2026-12-07T10:00:00Z',
      startedAt: '2026-12-07T10:00:01Z',
      finishedAt: '2026-12-07T10:00:05Z',
      totalPages: 3,
      pagesCompleted: 3,
      pagesSucceeded: 1,
      pagesBlank: 1,
      pagesFailed: 1,
      pageOutcomes: [
        { page: 1, outcome: 'success', failureCode: null },
        { page: 2, outcome: 'blank', failureCode: null },
        { page: 3, outcome: 'failure', failureCode: 'engine_failed' },
      ],
      resultRevision: 8,
      failureCode: null,
    });

    expect(job).toMatchObject({
      fileId: '42',
      documentId: '9',
      sourceVersion: 3,
      engine: 'Tesseract',
      languages: 'hin+eng',
      model: 'Tesseract traineddata',
      pagesSucceeded: 1,
      pagesBlank: 1,
      pagesFailed: 1,
      pageOutcomes: [
        { page: 1, outcome: 'success', failureCode: null },
        { page: 2, outcome: 'blank', failureCode: null },
        { page: 3, outcome: 'failure', failureCode: 'engine_failed' },
      ],
      resultRevision: 8,
    });
  });

  it('maps missing snapshot fields from older jobs to null', () => {
    const job = toDocumentOcrJob({
      id: '17e4567-e89b-12d3-a456-426614174001',
      fileId: 42,
      documentId: 9,
      sourceVersion: 1,
      status: 'Completed',
      stage: 'Completed',
      requestedAt: '2026-12-07T10:00:00Z',
      pagesCompleted: 0,
      pagesSucceeded: 0,
      pagesBlank: 0,
      pagesFailed: 0,
    });

    expect(job).toMatchObject({ engine: null, languages: null, model: null });
  });
});
