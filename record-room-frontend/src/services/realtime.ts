/**
 * Realtime channel client for the .NET 10 API's SignalR hub.
 *
 * The API publishes a `notification` after any write that another screen might
 * be showing. This subscribes and turns those into query invalidations, so a
 * receipt issued on one desk moves the dashboard and movement log on another
 * without a refresh.
 *
 * Only loaded when `VITE_API_MODE=http`: in local mode there is no hub, and the
 * dependency must stay out of that bundle entirely.
 *
 * A dropped connection is not an error the user should see. Notifications only
 * trigger a refetch, so a missed one costs staleness until the next poll or
 * navigation, and reconnection is automatic.
 */

import type { HubConnection } from '@microsoft/signalr';

export type Channel =
  | 'files'
  | 'config'
  | 'locations'
  | 'issues'
  | 'movements'
  | 'digitization'
  | 'audit'
  | 'dashboard'
  | 'uploads';

export type RealtimeGroup = Channel | `files:${number}` | `digitization:${number}`;

const MAX_GROUPS_PER_CONNECTION = 32;
// The hub adds `dashboard` on connection, leaving 31 slots for client groups.
const MAX_CLIENT_GROUPS = MAX_GROUPS_PER_CONNECTION - 1;
// Overflow queries are reconciled locally one group at a time. This preserves
// the hub's authorization and membership limits while bounding API refetches.
const OVERFLOW_RECONCILE_INTERVAL_MS = 1_000;

export interface Notification {
  channel: string;
  action: string;
  entityId: string | null;
  summary: string;
  actor: string;
  at: string;
}

/** Whether a notification belongs to the channels a view is watching. */
export function notificationMatchesChannels(
  channel: string,
  channels: readonly Channel[],
): boolean {
  return channels.some((subscribed) => subscribed === channel);
}

/**
 * Resolves query channels to the backend's exact group catalog. Supplying an
 * entity list scopes files/digitization to those positive API IDs; all other
 * channels remain broad because they represent collection-wide invalidation.
 */
export function realtimeGroupsForQuery(
  channels: readonly Channel[],
  entityIds?: readonly (string | number)[],
): RealtimeGroup[] {
  const ids = entityIds?.map(normalizeResourceId).filter((id): id is string => id !== null);
  const groups = new Set<RealtimeGroup>();
  for (const channel of channels) {
    if (entityIds !== undefined && (channel === 'files' || channel === 'digitization')) {
      for (const id of ids ?? []) groups.add(`${channel}:${id}` as RealtimeGroup);
    } else {
      groups.add(channel);
    }
  }
  return [...groups];
}

function normalizeResourceId(value: string | number): string | null {
  const id = typeof value === 'number' ? value : /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? String(id) : null;
}

type Listener = (notification: Notification) => void;
type ReconnectListener = () => void;
type SessionRevokedListener = () => void;
type PermissionsChangedListener = () => void;

class RealtimeClient {
  private accessToken: string | null = null;
  private tokenRevision = 0;
  private connectionGeneration = 0;
  private connection: HubConnection | null = null;
  private starting: Promise<void> | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly listenerGroups = new Map<Listener, ReadonlySet<RealtimeGroup> | null>();
  private readonly reconnectListeners = new Set<ReconnectListener>();
  private readonly sessionRevokedListeners = new Set<SessionRevokedListener>();
  private readonly permissionsChangedListeners = new Set<PermissionsChangedListener>();
  /** True after any successful connection, so a later wake/restart is a recovery. */
  private everConnected = false;
  /** Groups currently on the connection, so repeated joins are idempotent. */
  private joined = new Set<RealtimeGroup>();
  /** Explicit joins persist for the session; retained groups follow mounted queries. */
  private readonly permanent = new Set<RealtimeGroup>();
  private readonly retained = new Map<RealtimeGroup, number>();
  private syncTask: Promise<boolean> | null = null;
  private desiredRevision = 0;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryAttempt = 0;
  private groupSyncRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private groupSyncRetryAttempt = 0;
  private pendingRecovery: HubConnection | null = null;
  private reconnectNotificationVersion = 0;
  private overflowReconcileTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly overflowReconciledAt = new Map<RealtimeGroup, number>();

  constructor() {
    if (typeof window !== 'undefined') {
      const handleWake = () => {
        if (document.visibilityState !== 'visible') return;
        if (this.wakeTimer !== null) clearTimeout(this.wakeTimer);
        this.wakeTimer = setTimeout(() => {
          this.wakeTimer = null;
          const wasConnected = this.connected;
          const notificationVersion = this.reconnectNotificationVersion;
          void this.ensure().then(() => this.syncGroups()).then((groupsSynced) => {
            // A reconnect/fresh start already notifies listeners. If the live
            // connection survived the wake, refresh them once here instead.
            if (
              wasConnected &&
              groupsSynced &&
              this.connected &&
              this.reconnectNotificationVersion === notificationVersion
            )
              this.notifyReconnectListeners();
          });
        }, 100);
      };

      document.addEventListener('visibilitychange', handleWake);
      window.addEventListener('pageshow', handleWake);
      document.addEventListener('resume', handleWake);

      window.addEventListener('online', () => {
        if (this.retryTimer !== null) {
          this.clearRetryTimer();
          this.scheduleFreshRetry(0);
        }
        if (this.groupSyncRetryTimer !== null && this.connection) {
          const connection = this.connection;
          this.clearGroupSyncRetryTimer();
          void this.syncGroupsAndScheduleRetry(connection, 0);
        }
      });
    }
  }

  get connected(): boolean {
    return this.connection?.state === 'Connected';
  }

  setAccessToken(token: string | null): void {
    if (this.accessToken === token) return;
    this.accessToken = token;
    this.tokenRevision += 1;
    this.clearRetryTimer();
    this.retryAttempt = 0;
    this.clearGroupSyncRetryTimer();
    this.groupSyncRetryAttempt = 0;
    this.pendingRecovery = null;
    void this.disconnect();
    this.refreshOverflowReconciliation();
    if (this.hasActiveConsumers()) void this.ensure();
  }

  subscribe(listener: Listener, groups?: readonly RealtimeGroup[]): () => void {
    this.listeners.add(listener);
    this.listenerGroups.set(listener, groups ? new Set(groups) : null);
    this.refreshOverflowReconciliation();
    if (isHttpMode() && this.accessToken) void this.ensure();
    return () => {
      this.listeners.delete(listener);
      this.listenerGroups.delete(listener);
      this.refreshOverflowReconciliation();
      this.cancelRetryIfInactive();
    };
  }

  /** Runs after an automatic reconnect has restored the joined groups. */
  onReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    if (isHttpMode() && this.accessToken) void this.ensure();
    return () => {
      this.reconnectListeners.delete(listener);
      this.cancelRetryIfInactive();
    };
  }

  /** Runs when the server revokes this exact authenticated session. */
  onSessionRevoked(listener: SessionRevokedListener): () => void {
    this.sessionRevokedListeners.add(listener);
    return () => {
      this.sessionRevokedListeners.delete(listener);
      this.cancelRetryIfInactive();
    };
  }

  /** Runs after the API reconciles live permissions for this connection's role. */
  onPermissionsChanged(listener: PermissionsChangedListener): () => void {
    this.permissionsChangedListeners.add(listener);
    if (isHttpMode() && this.accessToken) void this.ensure();
    return () => {
      this.permissionsChangedListeners.delete(listener);
      this.cancelRetryIfInactive();
    };
  }

  private hasActiveConsumers(): boolean {
    return (
      this.listeners.size > 0 ||
      this.reconnectListeners.size > 0 ||
      this.permissionsChangedListeners.size > 0 ||
      this.desiredGroups().length > 0
    );
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private clearGroupSyncRetryTimer(): void {
    if (this.groupSyncRetryTimer !== null) clearTimeout(this.groupSyncRetryTimer);
    this.groupSyncRetryTimer = null;
  }

  private desiredGroupsChanged(): void {
    this.clearGroupSyncRetryTimer();
    this.groupSyncRetryAttempt = 0;
    this.refreshOverflowReconciliation();
  }

  private clearOverflowReconciliationTimer(): void {
    if (this.overflowReconcileTimer !== null) clearTimeout(this.overflowReconcileTimer);
    this.overflowReconcileTimer = null;
  }

  /**
   * The first 31 client groups stay on SignalR. Remaining active groups get a
   * fair local invalidation turn, limited to one group per cadence interval.
   */
  private refreshOverflowReconciliation(): void {
    const desired = this.allDesiredGroups();
    const overflow = desired.slice(MAX_CLIENT_GROUPS);
    const desiredSet = new Set(desired);
    for (const group of this.overflowReconciledAt.keys()) {
      if (!desiredSet.has(group)) this.overflowReconciledAt.delete(group);
    }
    for (const group of overflow) {
      if (!this.overflowReconciledAt.has(group)) this.overflowReconciledAt.set(group, Date.now());
    }
    if (
      overflow.length === 0 ||
      !isHttpMode() ||
      !this.accessToken ||
      !this.connected ||
      this.listeners.size === 0
    ) {
      this.clearOverflowReconciliationTimer();
      return;
    }
    if (this.overflowReconcileTimer !== null) return;

    this.overflowReconcileTimer = setTimeout(() => {
      this.overflowReconcileTimer = null;
      const currentOverflow = this.allDesiredGroups().slice(MAX_CLIENT_GROUPS);
      if (
        currentOverflow.length === 0 ||
        !isHttpMode() ||
        !this.accessToken ||
        !this.connected ||
        this.listeners.size === 0
      ) {
        this.refreshOverflowReconciliation();
        return;
      }

      const group = currentOverflow.reduce((oldest, candidate) =>
        (this.overflowReconciledAt.get(candidate) ?? Number.NEGATIVE_INFINITY) <
        (this.overflowReconciledAt.get(oldest) ?? Number.NEGATIVE_INFINITY)
          ? candidate
          : oldest,
      );
      this.overflowReconciledAt.set(group, Date.now());
      const scoped = group.includes(':');
      const separator = group.indexOf(':');
      const channel = scoped ? group.slice(0, separator) : group;
      const entityId = scoped ? group.slice(separator + 1) : null;
      const notification: Notification = {
        channel,
        action: 'realtime.overflow.reconcile',
        entityId,
        summary: 'Scheduled local reconciliation for an unsubscribed query group.',
        actor: 'realtime-client',
        at: new Date().toISOString(),
      };
      try {
        for (const listener of this.listeners) {
          if (!this.listenerGroups.get(listener)?.has(group)) continue;
          try {
            listener(notification);
          } catch {
            // One subscriber must not block another group's local refresh.
          }
        }
      } finally {
        this.refreshOverflowReconciliation();
      }
    }, OVERFLOW_RECONCILE_INTERVAL_MS);
  }

  private cancelRetryIfInactive(): void {
    if (!this.hasActiveConsumers()) {
      this.clearRetryTimer();
      this.clearGroupSyncRetryTimer();
      this.groupSyncRetryAttempt = 0;
      this.pendingRecovery = null;
    }
  }

  private scheduleFreshRetry(delayMs?: number): void {
    if (!isHttpMode() || !this.accessToken || !this.hasActiveConsumers()) return;
    if (this.connection || this.retryTimer !== null) return;
    const tokenRevision = this.tokenRevision;
    const delay = delayMs ?? Math.min(30_000, 1_000 * 2 ** Math.min(this.retryAttempt, 5));
    this.retryAttempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (
        tokenRevision !== this.tokenRevision ||
        !this.accessToken ||
        !this.hasActiveConsumers() ||
        this.connection
      ) return;
      void this.ensure();
    }, delay);
  }

  private notifyReconnectListeners(): void {
    this.reconnectNotificationVersion += 1;
    for (const listener of this.reconnectListeners) listener();
  }

  private completeRecoveryIfReady(connection: HubConnection, revision: number): void {
    if (
      this.connection !== connection ||
      this.desiredRevision !== revision ||
      this.pendingRecovery !== connection
    ) return;
    this.pendingRecovery = null;
    this.notifyReconnectListeners();
  }

  /**
   * Joins persistent groups for callers that manage their own lifecycle.
   */
  async join(groups: RealtimeGroup[]): Promise<void> {
    if (!isHttpMode()) return;
    for (const group of groups) {
      if (!this.permanent.has(group)) {
        this.permanent.add(group);
        this.desiredRevision += 1;
        this.desiredGroupsChanged();
      }
    }
    this.cancelRetryIfInactive();
    await this.ensure();
    const synced = await this.syncGroups();
    if (!synced && this.connection) void this.syncGroupsAndScheduleRetry(this.connection);
  }

  /** Retains groups for a mounted query and releases them on cleanup. */
  retain(groups: RealtimeGroup[]): () => void {
    for (const group of groups) {
      this.retained.set(group, (this.retained.get(group) ?? 0) + 1);
      this.desiredRevision += 1;
      this.desiredGroupsChanged();
    }
    if (isHttpMode())
      void this.ensure().then(async () => {
        const synced = await this.syncGroups();
        if (!synced && this.connection) await this.syncGroupsAndScheduleRetry(this.connection);
      });
    return () => {
      for (const group of groups) {
        const count = this.retained.get(group) ?? 0;
        if (count <= 1) this.retained.delete(group);
        else this.retained.set(group, count - 1);
        this.desiredRevision += 1;
        this.desiredGroupsChanged();
      }
      this.cancelRetryIfInactive();
      void this.syncGroups().then((synced) => {
        if (!synced && this.connection) void this.syncGroupsAndScheduleRetry(this.connection);
      });
    };
  }

  private desiredGroups(): RealtimeGroup[] {
    return this.allDesiredGroups().slice(0, MAX_CLIENT_GROUPS);
  }

  private allDesiredGroups(): RealtimeGroup[] {
    return [...new Set([...this.permanent, ...this.retained.keys()])];
  }

  private async syncGroups(): Promise<boolean> {
    const connection = this.connection;
    if (!connection || connection.state !== 'Connected') return false;
    if (this.syncTask) return this.syncTask;

    const generation = this.connectionGeneration;
    const revision = this.desiredRevision;
    const task = (async () => {
      const desired = new Set(this.desiredGroups());
      const leaving = [...this.joined].filter((group) => !desired.has(group));
      if (leaving.length > 0) {
        try {
          await connection.invoke('Unsubscribe', leaving);
          if (this.connection === connection && this.connectionGeneration === generation)
            for (const group of leaving) this.joined.delete(group);
        } catch {
          // The group expires with the connection if it cannot be removed now.
        }
      }

      const wanted = this.desiredGroups().filter((group) => !this.joined.has(group));
      if (wanted.length === 0) return true;

      try {
        // Keep one request below the server's per-request and per-connection cap.
        await connection.invoke('Subscribe', wanted.slice(0, MAX_CLIENT_GROUPS));
        if (this.connection === connection && this.connectionGeneration === generation) {
          for (const group of wanted.slice(0, MAX_CLIENT_GROUPS)) this.joined.add(group);
        }
        return true;
      } catch {
        // The caller can retry before announcing a recovered connection.
        return false;
      }
    })();
    this.syncTask = task;
    let synced = false;
    try {
      synced = await task;
    } finally {
      if (this.syncTask === task) this.syncTask = null;
    }
    if (this.connection !== connection || this.connectionGeneration !== generation) return false;
    if (this.desiredRevision !== revision) return this.syncGroups();
    if (synced) this.completeRecoveryIfReady(connection, revision);
    return synced;
  }

  private async syncGroupsWithRetry(): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (await this.syncGroups()) return true;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
    return false;
  }

  private async syncGroupsAndScheduleRetry(
    connection: HubConnection,
    delayMs?: number,
  ): Promise<boolean> {
    if (this.connection !== connection || connection.state !== 'Connected') return false;
    const revision = this.desiredRevision;
    if (delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (
      this.connection !== connection ||
      connection.state !== 'Connected' ||
      revision !== this.desiredRevision ||
      !this.hasActiveConsumers()
    ) return false;

    const syncRevision = this.desiredRevision;
    const synced = await this.syncGroups();
    if (this.connection !== connection || connection.state !== 'Connected') return false;
    if (syncRevision !== this.desiredRevision)
      return this.syncGroupsAndScheduleRetry(connection);
    if (synced) {
      this.clearGroupSyncRetryTimer();
      this.groupSyncRetryAttempt = 0;
      return true;
    }

    if (this.hasActiveConsumers() && this.groupSyncRetryTimer === null) {
      const retryRevision = this.desiredRevision;
      const tokenRevision = this.tokenRevision;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(this.groupSyncRetryAttempt, 5));
      this.groupSyncRetryAttempt += 1;
      this.groupSyncRetryTimer = setTimeout(() => {
        this.groupSyncRetryTimer = null;
        if (
          this.connection !== connection ||
          connection.state !== 'Connected' ||
          this.tokenRevision !== tokenRevision ||
          this.desiredRevision !== retryRevision ||
          !this.hasActiveConsumers()
        ) return;
        void this.syncGroupsAndScheduleRetry(connection);
      }, delay);
    }
    return false;
  }

  private async ensure(): Promise<void> {
    const token = this.accessToken;
    const tokenRevision = this.tokenRevision;
    if (!isHttpMode() || !token) return;
    // Concurrent callers must share one connection attempt.
    if (this.starting) return this.starting;
    if (this.connection) return;

    const attempt: Promise<void> = Promise.resolve()
      .then(async () => {
        const { HubConnectionBuilder, LogLevel } = await import('@microsoft/signalr');
        if (
          this.starting !== attempt ||
          tokenRevision !== this.tokenRevision ||
          this.accessToken !== token
        ) return;

        const connection = new HubConnectionBuilder()
          .withUrl(`${apiOrigin()}/hubs/recordroom`, {
            // The SignalR websocket handshake cannot set headers, so the token is
            // passed in the query string the same way the JS client requires.
            accessTokenFactory: () => token,
          })
          .withAutomaticReconnect()
          .configureLogging(LogLevel.Warning)
          .build();

        connection.on('notification', (payload: Notification) => {
          if (this.connection !== connection) return;
          for (const listener of this.listeners) listener(payload);
        });

        connection.on('session.revoked', () => {
          if (this.connection !== connection) return;
          for (const listener of this.sessionRevokedListeners) listener();
        });

        connection.on('permissions.changed', () => {
          if (this.connection !== connection) return;
          for (const listener of this.permissionsChangedListeners) listener();
        });

        connection.onreconnected(() => {
          if (this.connection !== connection) return;
          this.refreshOverflowReconciliation();
          // The server forgets group membership on a new connection, so re-join.
          this.connectionGeneration += 1;
          this.clearGroupSyncRetryTimer();
          this.groupSyncRetryAttempt = 0;
          this.joined.clear();
          this.syncTask = null;
          this.desiredRevision += 1;
          this.desiredGroupsChanged();
          this.pendingRecovery = connection;
          void this.syncGroupsAndScheduleRetry(connection);
        });

        connection.onreconnecting(() => {
          if (this.connection !== connection) return;
          this.clearOverflowReconciliationTimer();
        });

        connection.onclose(() => {
          if (this.connection !== connection) return;
          this.connection = null;
          this.clearOverflowReconciliationTimer();
          this.connectionGeneration += 1;
          this.clearGroupSyncRetryTimer();
          this.groupSyncRetryAttempt = 0;
          if (this.pendingRecovery === connection) this.pendingRecovery = null;
          this.joined.clear();
          // A pending invoke belongs to the closed connection. Do not let a
          // later fresh connection reuse its sync promise and announce
          // recovery before its own desired groups have been joined.
          this.syncTask = null;
          this.scheduleFreshRetry();
        });

        this.connection = connection;
        this.connectionGeneration += 1;
        try {
          await connection.start();
          if (tokenRevision !== this.tokenRevision || this.accessToken !== token) {
            if (this.connection === connection) this.connection = null;
            await connection.stop().catch(() => undefined);
            return;
          }
          if (this.connection === connection) {
            this.refreshOverflowReconciliation();
            const groupsSynced = await this.syncGroupsWithRetry();
            const recovered = this.everConnected;
            this.everConnected = true;
            // Automatic reconnect calls onreconnected above. This covers the
            // separate case where SignalR exhausts retries, onclose clears the
            // connection, then a later focus/wake creates a fresh connection.
            if (recovered) this.pendingRecovery = connection;
            if (!groupsSynced) this.groupSyncRetryAttempt = 0;
            if (this.connection === connection) void this.syncGroupsAndScheduleRetry(connection);
            if (groupsSynced) this.retryAttempt = 0;
          }
        } catch {
          // No hub reachable: the app still works, it just stops updating itself.
          if (this.connection === connection) this.connection = null;
          if (tokenRevision === this.tokenRevision && this.accessToken === token)
            this.scheduleFreshRetry();
        }
      })
      .catch(() => {
        // A missing SignalR chunk must not prevent the view from loading.
        if (tokenRevision === this.tokenRevision && this.accessToken === token)
          this.scheduleFreshRetry();
      });

    this.starting = attempt;
    try {
      await attempt;
    } finally {
      if (this.starting === attempt) this.starting = null;
    }
  }

  /** Test seam: drops the connection so a suite can start from a clean slate. */
  async reset(): Promise<void> {
    this.listeners.clear();
    this.listenerGroups.clear();
    this.reconnectListeners.clear();
    this.sessionRevokedListeners.clear();
    this.permissionsChangedListeners.clear();
    this.everConnected = false;
    this.tokenRevision += 1;
    this.clearRetryTimer();
    this.retryAttempt = 0;
    this.clearGroupSyncRetryTimer();
    this.groupSyncRetryAttempt = 0;
    this.pendingRecovery = null;
    this.clearOverflowReconciliationTimer();
    this.overflowReconciledAt.clear();
    this.permanent.clear();
    this.retained.clear();
    if (this.wakeTimer !== null) clearTimeout(this.wakeTimer);
    this.wakeTimer = null;
    await this.disconnect();
  }

  private async disconnect(): Promise<void> {
    this.clearRetryTimer();
    this.clearOverflowReconciliationTimer();
    this.clearGroupSyncRetryTimer();
    this.groupSyncRetryAttempt = 0;
    this.pendingRecovery = null;
    const connection = this.connection;
    this.connection = null;
    this.connectionGeneration += 1;
    this.starting = null;
    this.joined.clear();
    this.syncTask = null;
    try {
      await connection?.stop();
    } catch {
      /* already gone */
    }
  }
}

function isHttpMode(): boolean {
  return import.meta.env.VITE_API_MODE === 'http';
}

function apiOrigin(): string {
  return (import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:5199').replace(/\/+$/, '');
}

export const realtime = new RealtimeClient();
