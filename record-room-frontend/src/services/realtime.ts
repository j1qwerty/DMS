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

type Listener = (notification: Notification) => void;
type ReconnectListener = () => void;

const ALL: Channel[] = [
  'config',
  'dashboard',
  'files',
  'issues',
  'movements',
  'locations',
  'digitization',
  'uploads',
  'audit',
];

class RealtimeClient {
  private accessToken: string | null = null;
  private connection: HubConnection | null = null;
  private starting: Promise<void> | null = null;
  private readonly listeners = new Set<Listener>();
  private readonly reconnectListeners = new Set<ReconnectListener>();
  /** True after any successful connection, so a later wake/restart is a recovery. */
  private everConnected = false;
  /** What is currently subscribed, so a re-subscribe is idempotent. */
  private joined = new Set<Channel>();

  constructor() {
    if (typeof window !== 'undefined') {
      const handleWake = () => {
        if (document.visibilityState === 'visible') void this.ensure();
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

  /**
   * Joins the channels a view depends on.
   *
   * The hub always joins `dashboard` on connect, so the stat cards stay live
   * wherever the user is.
   */
  async join(channels: Channel[]): Promise<void> {
    if (!isHttpMode()) return;
    await this.ensure();

    const connection = this.connection;
    if (!connection) return;
    await this.subscribeChannels(connection, channels);
  }

  private async subscribeChannels(connection: HubConnection, channels: Channel[]): Promise<void> {
    const wanted = channels.filter((channel) => !this.joined.has(channel));
    if (wanted.length === 0) return;

    try {
      await connection.invoke('Subscribe', wanted);
      if (this.connection === connection) {
        for (const channel of wanted) this.joined.add(channel);
      }
    } catch {
      // A failed subscribe is recoverable: the next attempt re-runs on reload.
    }
  }

  async leave(channels: Channel[]): Promise<void> {
    if (!this.connection || channels.length === 0) return;
    const leaving = channels.filter((channel) => this.joined.delete(channel));
    if (leaving.length === 0) return;
    try {
      await this.connection.invoke('Unsubscribe', leaving);
    } catch {
      /* the group expires with the connection anyway */
    }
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

        connection.onreconnected(() => {
          if (this.connection !== connection) return;
          // The server forgets group membership on a new connection, so re-join.
          const channels = [...this.joined];
          this.joined.clear();
          void this.join(channels.length > 0 ? channels : ALL).finally(() => {
            if (this.connection !== connection) return;
            for (const listener of this.reconnectListeners) listener();
          });
        });

        connection.onclose(() => {
          if (this.connection !== connection) return;
          this.connection = null;
          this.joined.clear();
        });

        this.connection = connection;
        try {
          await connection.start();
          if (this.connection === connection) {
            await this.subscribeChannels(connection, ALL);
            const recovered = this.everConnected;
            this.everConnected = true;
            // Automatic reconnect calls onreconnected above. This covers the
            // separate case where SignalR exhausts retries, onclose clears the
            // connection, then a later focus/wake creates a fresh connection.
            if (recovered && this.connection === connection)
              for (const listener of this.reconnectListeners) listener();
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
    this.everConnected = false;
    await this.disconnect();
  }

  private async disconnect(): Promise<void> {
    const connection = this.connection;
    this.connection = null;
    this.starting = null;
    this.joined.clear();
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
