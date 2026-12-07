import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setToken } from '../src/services/http/client';
import { httpIssuesService } from '../src/services/http';

function failedResponse(status: number, message: string): Response {
  return new Response(JSON.stringify({ success: false, data: null, errors: [{ message }] }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('HTTP issue lookups', () => {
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

  it('returns null when the receipt lookup receives 404', async () => {
    fetchMock.mockResolvedValue(failedResponse(404, 'Receipt not found.'));

    await expect(httpIssuesService.get('missing')).resolves.toBeNull();
  });

  it.each([
    { status: 401, message: 'Your session has expired. Sign in again.' },
    { status: 403, message: 'Your role does not permit that action.' },
    { status: 500, message: 'The request could not be completed.' },
  ])('preserves HTTP $status from receipt lookups as an API error', async ({ status, message }) => {
    fetchMock.mockResolvedValue(failedResponse(status, message));

    await expect(httpIssuesService.get('12')).rejects.toMatchObject({
      name: 'ApiError',
      status,
      message,
    });
  });

  it('preserves network failures from receipt lookups', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    await expect(httpIssuesService.get('12')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
      message: expect.stringContaining('Cannot reach the record-room API'),
    });
  });
});
