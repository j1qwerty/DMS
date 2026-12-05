/**
 * React bindings for the service layer.
 *
 * `useQuery` is how pages read data. The service contract is async because the
 * API owns filtering, sorting and paging, so a page cannot derive its rows from
 * a synchronous snapshot any more; it asks and renders what comes back.
 *
 * `useDb` remains for the in-memory adapter's cross-references and counters. It
 * is empty under the HTTP adapter, so a page that needs real numbers must read
 * them from a service instead.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { service, store, dataSource, type RecordRoomService } from '../services';
import { session } from '../services/impl/session';
import { notificationMatchesChannels, realtime, type Channel } from '../services/realtime';
import { pushToast } from '../lib/toastStore';
import type { DbShape } from '../services/store';
import type { AppUser, Role } from '../types';
import type { Permission } from '../services/permissions';
import { can } from '../services/permissions';
import { permissionsStore } from '../services/permissionsStore';

export interface QueryState<T> {
  data: T;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

interface StoredQueryState<T> {
  scopeKey: string;
  requestKey: string;
  data: T;
  error: string | null;
}

/** Selects cached rows only when they belong to the currently requested scope. */
export function visibleQueryState<T>(
  state: StoredQueryState<T>,
  scopeKey: string,
  initial: T,
): Pick<QueryState<T>, 'data' | 'error'> {
  const sameScope = state.scopeKey === scopeKey;
  return {
    data: sameScope ? state.data : initial,
    error: sameScope ? state.error : null,
  };
}

/** Retains cached rows after a failed refresh only when they match its scope. */
export function queryFailureState<T>(
  current: StoredQueryState<T>,
  scopeKey: string,
  requestKey: string,
  initial: T,
  error: string,
): StoredQueryState<T> {
  return {
    scopeKey,
    requestKey,
    data: current.scopeKey === scopeKey ? current.data : initial,
    error,
  };
}

/**
 * Runs an async service call and tracks its state.
 *
 * `deps` behaves like a `useEffect` dependency list: change one and the call
 * re-runs. `initial` is what renders before the first response arrives, so a
 * page never has to special-case `undefined`.
 *
 * Loading is derived from a request key rather than stored in state. Storing it
 * would mean calling `setLoading(true)` synchronously inside the effect body,
 * which cascades an extra render on every query; deriving it means the effect
 * only ever writes state from an async callback.
 *
 * Two guards matter here. A request whose deps changed before it resolved is
 * discarded, because a slow response for an old filter would otherwise overwrite
 * the rows the user is now looking at. And `reload` exists for refetching after
 * a write.
 */
export function useQuery<T>(
  run: () => Promise<T>,
  deps: readonly unknown[],
  initial: T,
  channels: Channel[] = [],
  entityIds?: readonly (string | number)[],
): QueryState<T> {
  const [nonce, setNonce] = useState(0);

  // Keep the requested data scope independent from refreshes. A nonce change
  // starts another request for this scope, while a deps change must not expose
  // rows cached for the previous scope (even if the new request fails).
  const scopeKey = JSON.stringify(deps);
  const requestKey = `${scopeKey}#${nonce}`;

  const [state, setState] = useState<StoredQueryState<T>>({
    scopeKey,
    requestKey,
    data: initial,
    error: null,
  });

  // Another desk writing to this area invalidates what is on screen. Joining
  // the channel turns the API's push into the refetch a user expects without
  // polling.
  //
  // Keyed on the joined names, not the array: call sites pass a literal, so the
  // array identity changes every render and a `[channels]` dependency would
  // resubscribe in a loop.
  const channelKey = channels.join(',');
  const entityKey = entityIds?.map(String).sort().join(',') ?? '';

  useEffect(() => {
    if (channelKey.length === 0) return;
    const list = channelKey.split(',') as Channel[];
    const scopedEntityIds = entityKey ? new Set(entityKey.split(',')) : null;
    void realtime.join(list);
    let notificationTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribeNotifications = realtime.subscribe((notification) => {
      if (!notificationMatchesChannels(notification.channel, list)) return;
      if (scopedEntityIds && (!notification.entityId || !scopedEntityIds.has(notification.entityId)))
        return;
      if (notificationTimer !== null) return;
      notificationTimer = setTimeout(() => {
        notificationTimer = null;
        setNonce((n) => n + 1);
      }, 100);
    });
    const unsubscribeReconnect = realtime.onReconnect(() => setNonce((n) => n + 1));
    return () => {
      if (notificationTimer !== null) clearTimeout(notificationTimer);
      unsubscribeNotifications();
      unsubscribeReconnect();
    };
  }, [channelKey, entityKey]);

  // Local mode has no SignalR: the in-memory store publishes after every
  // mutation, so refetch straight from it. Without this, a write on one screen
  // (an admin edit, an issue desk receipt) leaves every other screen's queries
  // stale until a manual refresh — exactly the "data arrives but the table
  // stays as it is" symptom.
  useEffect(() => {
    if (dataSource !== 'local') return;
    const unsubscribe = store.subscribe(() => setNonce((n) => n + 1));
    return () => {
      unsubscribe();
    };
  }, []);

  // Refetch when the tab becomes visible again: a dropped realtime connection
  // or a sleep/wake cycle otherwise leaves the screen on old rows until F5.
  // Cheap and a reliable last line of defence for the http adapter.
  useEffect(() => {
    if (dataSource !== 'api') return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      if (document.visibilityState !== 'visible' || refreshTimer !== null) return;
      // Browsers commonly emit focus and visibilitychange for the same return
      // to the tab. One short debounce prevents two identical requests.
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (document.visibilityState === 'visible') setNonce((n) => n + 1);
      }, 100);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // A generation counter on top of the unmount guard: two refetches can be in
  // flight at once (deps change + reload, or a notification during a fetch),
  // and without it the older response can land last and overwrite the newer
  // rows — the other half of "the data is fetched but the UI shows the old
  // state until I refresh".
  const generation = useRef(0);

  useEffect(() => {
    let live = true;
    const runGeneration = ++generation.current;

    run().then(
      (value) => {
        if (live && runGeneration === generation.current)
          setState({ scopeKey, requestKey, data: value, error: null });
      },
      (cause: unknown) => {
        if (!live || runGeneration !== generation.current) return;
        const error = cause instanceof Error ? cause.message : String(cause);
        // Keep the previous rows on failure: an empty table plus an error reads
        // as "there is nothing here", which is a different claim. Retain them
        // only for a refresh of the same scope; a new filter must not inherit
        // rows from its predecessor.
        setState((current) => queryFailureState(current, scopeKey, requestKey, initial, error));
      },
    );

    return () => {
      live = false;
    };
    // `run` is intentionally omitted: it closes over `deps`, which is what
    // decides when to refetch. Listing it would refetch on every render, since
    // call sites pass an inline arrow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const visible = visibleQueryState(state, scopeKey, initial);

  return {
    ...visible,
    loading: state.requestKey !== requestKey,
    reload,
  };
}

export function useDb(): DbShape {
  return useSyncExternalStore(store.subscribe, store.getState, store.getState);
}

export function useService(): RecordRoomService {
  return service;
}

/** Signed-in user plus role-derived permission checks. */
export function useSession() {
  // Both subscriptions are needed: the store so a role edited elsewhere in the
  // session is reflected, and the session itself so sign-in and sign-out
  // re-render the shell. Over HTTP a sign-out touches neither the store nor a
  // page query, so without the second subscription the header would keep showing
  // a signed-in user.
  useDb();
  const user = useSyncExternalStore(session.subscribe, session.get, session.get);
  const capabilities = useSyncExternalStore(
    permissionsStore.subscribe,
    permissionsStore.getCaller,
    permissionsStore.getCaller,
  );

  const signIn = useCallback((userName: string, password: string) => {
    return service.auth.signIn(userName, password);
  }, []);

  const signOut = useCallback(() => {
    void service.auth.signOut();
  }, []);

  const allowed = useCallback(
    (permission: Permission) => can(user?.role, permission),
    [user?.role, capabilities],
  );

  return {
    user,
    capabilities,
    signIn,
    signOut,
    allowed,
    refreshCapabilities: () => service.auth.refreshCapabilities(),
    has: (role: Role | undefined, p: Permission) => can(role, p),
  };
}

/**
 * Local form state helper: keeps a controlled form and exposes a `set` that
 * mirrors the field names used by the service input types.
 */
export function useForm<T extends object>(initial: T) {
  const [value, setValue] = useState<T>(initial);
  const set = useCallback(<K extends keyof T>(key: K, next: T[K]) => {
    setValue((current) => ({ ...current, [key]: next }));
  }, []);
  const reset = useCallback(() => setValue(initial), [initial]);
  return { value, set, setValue, reset };
}

/**
 * Transient result messages (E6). Every message joins the one global toast
 * stack (`components/ui/Toasts.tsx`), so a confirmation shows in the same
 * corner of the screen on every page instead of a per-page banner.
 */
export function useFlash() {
  return useMemo(
    () => ({
      success: (text: string) => pushToast('success', text),
      danger: (text: string) => pushToast('danger', text),
      info: (text: string) => pushToast('info', text),
    }),
    [],
  );
}

export type { AppUser, Permission };
