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

class RealtimeClient {
  private accessToken: string | null = null;
  private connection: HubConnection | null = null;
  private starting: Promise<void> | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly reconnectListeners = new Set<ReconnectListener>();
  private readonly sessionRevokedListeners = new Set<SessionRevokedListener>();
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
  private reconnectNotificationVersion = 0;

  constructor() {
    if (typeof window !== 'undefined') {
      const handleWake = () => {
        if (document.visibilityState !== 'visible') return;
        if (this.wakeTimer !== null) clearTimeout(this.wakeTimer);
        this.wakeTimer = setTimeout(() => {
          this.wakeTimer = null;
          const wasConnected = this.connected;
          const notificationVersion = this.reconnectNotificationVersion;
          void this.ensure().then(() => this.syncGroups()).then(() => {
            // A reconnect/fresh start already notifies listeners. If the live
            // connection survived the wake, refresh them once here instead.
            if (
              wasConnected &&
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
    }
  }

  get connected(): boolean {
    return this.connection?.state === 'Connected';
  }

  setAccessToken(token: string | null): void {
    if (this.accessToken === token) return;
    this.accessToken = token;
    void this.disconnect();
    if (this.listeners.size > 0) void this.ensure();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Runs after an automatic reconnect has restored the joined groups. */
  onReconnect(listener: ReconnectListener): () => void {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  /** Runs when the server revokes this exact authenticated session. */
  onSessionRevoked(listener: SessionRevokedListener): () => void {
    this.sessionRevokedListeners.add(listener);
    return () => this.sessionRevokedListeners.delete(listener);
  }

  private notifyReconnectListeners(): void {
    this.reconnectNotificationVersion += 1;
    for (const listener of this.reconnectListeners) listener();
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
      }
    }
    await this.ensure();
    await this.syncGroups();
  }

  /** Retains groups for a mounted query and releases them on cleanup. */
  retain(groups: RealtimeGroup[]): () => void {
    for (const group of groups) {
      this.retained.set(group, (this.retained.get(group) ?? 0) + 1);
      this.desiredRevision += 1;
    }
    if (isHttpMode()) void this.ensure().then(() => this.syncGroups());
    return () => {
      for (const group of groups) {
        const count = this.retained.get(group) ?? 0;
        if (count <= 1) this.retained.delete(group);
        else this.retained.set(group, count - 1);
        this.desiredRevision += 1;
      }
      void this.syncGroups();
    };
  }

  private desiredGroups(): RealtimeGroup[] {
    const groups = new Set([...this.permanent, ...this.retained.keys()]);
    return [...groups].slice(0, MAX_CLIENT_GROUPS);
  }

  private async syncGroups(): Promise<boolean> {
    const connection = this.connection;
    if (!connection || connection.state !== 'Connected') return false;
    if (this.syncTask) return this.syncTask;

    const revision = this.desiredRevision;
    const task = (async () => {
      const desired = new Set(this.desiredGroups());
      const leaving = [...this.joined].filter((group) => !desired.has(group));
      if (leaving.length > 0) {
        try {
          await connection.invoke('Unsubscribe', leaving);
          if (this.connection === connection) for (const group of leaving) this.joined.delete(group);
        } catch {
          // The group expires with the connection if it cannot be removed now.
        }
      }

      const wanted = this.desiredGroups().filter((group) => !this.joined.has(group));
      if (wanted.length === 0) return true;

      try {
        // Keep one request below the server's per-request and per-connection cap.
        await connection.invoke('Subscribe', wanted.slice(0, MAX_CLIENT_GROUPS));
        if (this.connection === connection) {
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
    if (this.connection !== connection) return false;
    if (this.desiredRevision !== revision) return this.syncGroups();
    return synced;
  }

  private async syncGroupsWithRetry(): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (await this.syncGroups()) return true;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
    return false;
  }

  private async ensure(): Promise<void> {
    const token = this.accessToken;
    if (!isHttpMode() || !token) return;
    // Concurrent callers must share one connection attempt.
    if (this.starting) return this.starting;
    if (this.connection) return;

    const attempt: Promise<void> = Promise.resolve()
      .then(async () => {
        const { HubConnectionBuilder, LogLevel } = await import('@microsoft/signalr');
        if (this.starting !== attempt) return;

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

        connection.onreconnected(() => {
          if (this.connection !== connection) return;
          // The server forgets group membership on a new connection, so re-join.
          this.joined.clear();
          this.syncTask = null;
          this.desiredRevision += 1;
          void this.syncGroupsWithRetry().then((synced) => {
            if (!synced || this.connection !== connection) return;
            this.notifyReconnectListeners();
          });
        });

        connection.onclose(() => {
          if (this.connection !== connection) return;
          this.connection = null;
          this.joined.clear();
          // A pending invoke belongs to the closed connection. Do not let a
          // later fresh connection reuse its sync promise and announce
          // recovery before its own desired groups have been joined.
          this.syncTask = null;
        });

        this.connection = connection;
        try {
          await connection.start();
          if (this.connection === connection) {
            const groupsSynced = await this.syncGroupsWithRetry();
            const recovered = this.everConnected;
            this.everConnected = true;
            // Automatic reconnect calls onreconnected above. This covers the
            // separate case where SignalR exhausts retries, onclose clears the
            // connection, then a later focus/wake creates a fresh connection.
            if (recovered && groupsSynced && this.connection === connection)
              this.notifyReconnectListeners();
          }
        } catch {
          // No hub reachable: the app still works, it just stops updating itself.
          if (this.connection === connection) this.connection = null;
        }
      })
      .catch(() => {
        // A missing SignalR chunk must not prevent the view from loading.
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
    this.reconnectListeners.clear();
    this.sessionRevokedListeners.clear();
    this.everConnected = false;
    this.permanent.clear();
    this.retained.clear();
    if (this.wakeTimer !== null) clearTimeout(this.wakeTimer);
    this.wakeTimer = null;
    await this.disconnect();
  }

  private async disconnect(): Promise<void> {
    const connection = this.connection;
    this.connection = null;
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
