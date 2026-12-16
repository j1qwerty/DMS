import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../src/services/http/client';
import { httpFilesService } from '../src/services/http';

function failedResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ success: false, data: null, errors: [{ message }] }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('HTTP file lookups', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setToken(null);
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setToken(null);
  });

  it('returns null only when a file or barcode lookup receives 404', async () => {
    fetchMock
      .mockResolvedValueOnce(failedResponse(404, 'File not found.'))
      .mockResolvedValueOnce(failedResponse(404, 'File not found.'));

    await expect(httpFilesService.get('404')).resolves.toBeNull();
    await expect(httpFilesService.byBarcode('missing-barcode')).resolves.toBeNull();
  });

  it.each([
    { status: 401, message: 'Your session has expired. Sign in again.' },
    { status: 403, message: 'Your role does not permit that action.' },
  ])('preserves HTTP $status from barcode lookups as an API error', async ({ status, message }) => {
    fetchMock.mockResolvedValue(failedResponse(status, message));

    await expect(httpFilesService.byBarcode('RF-123')).rejects.toMatchObject({
      name: 'ApiError',
      status,
      message,
    });
  });

  it.each([
    { status: 401, message: 'Your session has expired. Sign in again.' },
    { status: 403, message: 'Your role does not permit that action.' },
  ])('preserves HTTP $status from file lookups as an API error', async ({ status, message }) => {
    fetchMock.mockResolvedValue(failedResponse(status, message));

    await expect(httpFilesService.get('12')).rejects.toMatchObject({
      name: 'ApiError',
      status,
      message,
    });
  });

  it('preserves network failures from file reads', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    await expect(httpFilesService.get('12')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      message: expect.stringContaining('Cannot reach the record-room API'),
    });
  });

  it('preserves network failures from barcode lookups', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    await expect(httpFilesService.byBarcode('RF-123')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      message: expect.stringContaining('Cannot reach the record-room API'),
    });
  });

  it('maps revisioned OCR snapshots and preserves the optimistic-conflict field', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: { pages: { 1: '', 2: 'हिंदी' }, correctedPages: [1], revision: 4 },
          errors: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const snapshot = await httpFilesService.documentOcrSnapshot('7', '9');
    expect(snapshot).toEqual({ pages: { 1: '', 2: 'हिंदी' }, correctedPages: [1], revision: 4 });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          data: { currentRevision: 5 },
          errors: [{ field: 'expectedRevision', message: 'OCR text changed.' }],
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const saved = await httpFilesService.saveDocumentOcr('7', '9', 1, 'draft', 4);

    expect(saved).toEqual({ ok: false, error: 'OCR text changed.', field: 'expectedRevision' });
    const [, request] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(JSON.parse(String(request.body))).toEqual({ text: 'draft', expectedRevision: 4 });
  });

  it('preserves per-page outcomes and partial-result counters for attachment OCR jobs', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            id: 'job-1',
            fileId: 7,
            documentId: 9,
            sourceVersion: 2,
            status: 'Completed',
            stage: 'completed',
            requestedAt: '2026-12-07T00:00:00Z',
            startedAt: '2026-12-07T00:00:01Z',
            finishedAt: '2026-12-07T00:00:04Z',
            totalPages: 3,
            pagesCompleted: 3,
            pagesSucceeded: 1,
            pagesBlank: 1,
            pagesFailed: 1,
            pageOutcomes: [
              { page: 1, outcome: 'success', failureCode: null },
              { page: 2, outcome: 'blank', failureCode: null },
              { page: 3, outcome: 'failure', failureCode: 'page_unreadable' },
              { page: 0, outcome: 'failure', failureCode: 'invalid_page' },
            ],
            resultRevision: 5,
            failureCode: null,
          },
          errors: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(httpFilesService.latestDocumentOcrJob('7', '9')).resolves.toMatchObject({
      status: 'Completed',
      pagesCompleted: 3,
      pagesSucceeded: 1,
      pagesBlank: 1,
      pagesFailed: 1,
      pageOutcomes: [
        { page: 1, outcome: 'success', failureCode: null },
        { page: 2, outcome: 'blank', failureCode: null },
        { page: 3, outcome: 'failure', failureCode: 'page_unreadable' },
      ],
      resultRevision: 5,
    });
  });
});
