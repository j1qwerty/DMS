import { describe, expect, it } from 'vitest';
import { queryFailureState, visibleQueryState } from '../src/hooks/useService';
import { notificationMatchesChannels } from '../src/services/realtime';

describe('useQuery scope behavior', () => {
  it('does not show rows or errors from an old scope while a new query is pending', () => {
    const visible = visibleQueryState(
      { scopeKey: '["files",1]', requestKey: '["files",1]#0', data: ['old'], error: null },
      '["files",2]',
      ['initial'],
    );

    expect(visible).toEqual({ data: ['initial'], error: null });
  });

  it('keeps same-scope rows visible when a refresh fails', () => {
    const failed = queryFailureState(
      {
        scopeKey: '["files",1]',
        requestKey: '["files",1]#0',
        data: ['current'],
        error: null,
      },
      '["files",1]',
      '["files",1]#1',
      ['initial'],
      'refresh failed',
    );
    const visible = visibleQueryState(failed, '["files",1]', ['initial']);

    expect(visible).toEqual({ data: ['current'], error: 'refresh failed' });
  });

  it('shows the new scope error with its initial data after that query fails', () => {
    const failed = queryFailureState(
      {
        scopeKey: '["files",1]',
        requestKey: '["files",1]#0',
        data: ['previous'],
        error: null,
      },
      '["files",2]',
      '["files",2]#0',
      ['initial'],
      'new scope failed',
    );
    const visible = visibleQueryState(failed, '["files",2]', ['initial']);

    expect(visible).toEqual({ data: ['initial'], error: 'new scope failed' });
  });
});

describe('query realtime channel matching', () => {
  it('invalidates for a subscribed channel only', () => {
    expect(notificationMatchesChannels('files', ['files', 'movements'])).toBe(true);
    expect(notificationMatchesChannels('audit', ['files', 'movements'])).toBe(false);
  });
});
