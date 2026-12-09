using System.Collections.Concurrent;
using Microsoft.AspNetCore.SignalR;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>
/// Tracks subscriptions and session IDs for connections admitted by the hub on
/// this API node. Permission edits and logout reconcile these live connections;
/// reconnects still repeat the hub's normal grant check.
/// </summary>
public sealed class RealtimeSubscriptionRegistry(
    IHubContext<RecordRoomHub> hub,
    ILogger<RealtimeSubscriptionRegistry> logger)
{
    private readonly ConcurrentDictionary<string, ConnectionSubscriptions> connections = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, SemaphoreSlim> roleGates =
        new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Serializes grant evaluation and membership changes for one role.</summary>
    public async Task WithRoleLockAsync(string role, Func<Task> operation)
    {
        var gate = roleGates.GetOrAdd(role, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync();
        try
        {
            await operation();
        }
        finally
        {
            gate.Release();
        }
    }

    public void Add(string connectionId, string role, string channel)
    {
        var entry = connections.GetOrAdd(
            connectionId, _ => new ConnectionSubscriptions(string.Empty, string.Empty, string.Empty, role));
        lock (entry.Gate)
        {
            if (entry.Revoked
                || !string.Equals(entry.Role, role, StringComparison.OrdinalIgnoreCase)) return;
            entry.Channels.Add(channel);
            // Add is called by the hub only after its live catalog/grant check
            // and successful SignalR group join. A fresh authorized subscribe
            // can therefore release a fail-closed marker left by reconciliation.
            entry.DeniedChannels.Remove(channel);
        }
    }

    public void TrackConnection(
        string connectionId,
        string sessionId,
        string userId,
        string userName,
        string role)
    {
        var entry = connections.GetOrAdd(
            connectionId, _ => new ConnectionSubscriptions(sessionId, userId, userName, role));
        lock (entry.Gate)
        {
            if (!string.Equals(entry.SessionId, sessionId, StringComparison.Ordinal)
                || !string.Equals(entry.UserId, userId, StringComparison.Ordinal)
                || !string.Equals(entry.UserName, userName, StringComparison.Ordinal)
                || entry.Revoked
                || !string.Equals(entry.Role, role, StringComparison.OrdinalIgnoreCase))
                return;
            entry.Tracked = true;
        }
    }

    /// <summary>Current session identities for authenticated connections on this node.</summary>
    public TrackedRealtimeSession[] TrackedSessions() => connections.Values
        .Where(entry =>
        {
            lock (entry.Gate) return entry.Tracked && !entry.Revoked;
        })
        .Select(entry => new TrackedRealtimeSession(
            entry.SessionId, entry.UserId, entry.UserName, entry.Role))
        .DistinctBy(session => session.SessionId, StringComparer.Ordinal)
        .ToArray();

    public void Remove(string connectionId, string channel)
    {
        if (!connections.TryGetValue(connectionId, out var entry)) return;
        lock (entry.Gate)
        {
            entry.Channels.Remove(channel);
            entry.DeniedChannels.Remove(channel);
        }
    }

    public void RemoveConnection(string connectionId) => connections.TryRemove(connectionId, out _);

    /// <summary>Distinct roles with active, authenticated connections on this API node.</summary>
    public string[] TrackedRoles() => connections.Values
        .Where(entry =>
        {
            lock (entry.Gate) return entry.Tracked && !entry.Revoked;
        })
        .Select(entry => entry.Role)
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .ToArray();

    /// <summary>Active authenticated connections for one role, for private direct notifications.</summary>
    public string[] TrackedConnectionIds(string role) => connections
        .Where(pair => string.Equals(pair.Value.Role, role, StringComparison.OrdinalIgnoreCase))
        .Where(pair =>
        {
            lock (pair.Value.Gate) return pair.Value.Tracked && !pair.Value.Revoked;
        })
        .Select(pair => pair.Key)
        .ToArray();

    /// <summary>Notifies only this node's active connections for the reconciled role.</summary>
    public async Task NotifyRolePermissionsChangedAsync(string role)
    {
        var connectionIds = TrackedConnectionIds(role);
        if (connectionIds.Length == 0) return;

        try
        {
            // The event carries no role, grant, or user data. Clients reload
            // their own capabilities using their authenticated HTTP session.
            await hub.Clients.Clients(connectionIds).SendAsync("permissions.changed");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not notify active connections after permission reconciliation for role {Role}.", role);
        }
    }

    /// <summary>
    /// Removes all session and subscribed group memberships known to this API
    /// node. The role lock serializes cleanup against subscribe/unsubscribe and
    /// permission reconciliation.
    /// </summary>
    public async Task RevokeSessionAsync(string sessionId, CancellationToken ct = default)
    {
        var matches = connections
            .Where(pair => string.Equals(pair.Value.SessionId, sessionId, StringComparison.Ordinal))
            .Select(pair => (pair.Key, pair.Value, pair.Value.Role))
            .ToArray();

        foreach (var (connectionId, entry, role) in matches)
        {
            await WithRoleLockAsync(role, async () =>
            {
                string[] channels;
                lock (entry.Gate)
                {
                    if (!entry.Tracked
                        || !string.Equals(entry.SessionId, sessionId, StringComparison.Ordinal))
                        return;
                    entry.Revoked = true;
                    channels = entry.Channels.ToArray();
                }

                var complete = true;
                var sessionGroup = SessionGroupNames.For(sessionId);
                if (sessionGroup is not null)
                    complete &= await TryRemoveGroupAsync(connectionId, sessionGroup, ct);

                foreach (var channel in channels)
                    complete &= await TryRemoveGroupAsync(
                        connectionId, GroupNames.Of([channel]), ct);

                if (complete && connections.TryGetValue(connectionId, out var current)
                    && ReferenceEquals(current, entry))
                    connections.TryRemove(connectionId, out _);
            });
        }
    }

    /// <summary>Connection IDs whose memberships still need cleanup after logout.</summary>
    public string[] RevokedConnectionIds() => connections
        .Where(pair =>
        {
            lock (pair.Value.Gate) return pair.Value.Tracked && pair.Value.Revoked;
        })
        .Select(pair => pair.Key)
        .ToArray();

    /// <summary>Retries retained cleanup state before the next notification publish.</summary>
    public async Task RetryRevokedCleanupAsync(CancellationToken ct = default)
    {
        var sessionIds = connections.Values
            .Where(entry =>
            {
                lock (entry.Gate) return entry.Tracked && entry.Revoked;
            })
            .Select(entry => entry.SessionId)
            .Distinct(StringComparer.Ordinal)
            .ToArray();

        foreach (var sessionId in sessionIds)
            await RevokeSessionAsync(sessionId, ct);
    }

    /// <summary>Connection IDs denied a broad channel or a specific resource under it.</summary>
    public string[] DeniedConnectionIds(string channel, int? resourceId = null)
    {
        var resourceChannel = resourceId is > 0 ? $"{channel}:{resourceId.Value}" : null;
        return connections
            .Where(pair =>
            {
                lock (pair.Value.Gate)
                    return pair.Value.DeniedChannels.Contains(channel)
                        || (resourceChannel is not null
                            && pair.Value.DeniedChannels.Contains(resourceChannel));
            })
            .Select(pair => pair.Key)
            .ToArray();
    }

    /// <summary>Retries failed permission-revocation group removals before publish.</summary>
    public async Task RetryDeniedCleanupAsync(CancellationToken ct = default)
    {
        var pending = connections
            .Select(pair => (pair.Key, pair.Value, pair.Value.Role))
            .ToArray();

        foreach (var (connectionId, entry, role) in pending)
        {
            await WithRoleLockAsync(role, async () =>
            {
                string[] denied;
                lock (entry.Gate)
                {
                    if (entry.Revoked) return;
                    denied = entry.DeniedChannels.ToArray();
                }

                foreach (var channel in denied)
                {
                    if (await TryRemoveGroupAsync(
                        connectionId, GroupNames.Of([channel]), ct))
                    {
                        lock (entry.Gate) entry.Channels.Remove(channel);
                    }
                }
            });
        }
    }

    private async Task<bool> TryRemoveGroupAsync(string connectionId, string group, CancellationToken ct)
    {
        try
        {
            await hub.Groups.RemoveFromGroupAsync(connectionId, group, ct);
            return true;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not remove SignalR connection from {Group}.", group);
            return false;
        }
    }

    /// <summary>Removes only subscriptions that the updated role can no longer read.</summary>
    public async Task ReconcileRoleAsync(
        string role,
        IReadOnlySet<string> grants,
        IFeatureFlags flags,
        CancellationToken ct = default)
    {
        await WithRoleLockAsync(role, async () =>
        {
            foreach (var pair in connections)
            {
                var entry = pair.Value;
                if (!string.Equals(entry.Role, role, StringComparison.OrdinalIgnoreCase)) continue;

                string[] subscribed;
                lock (entry.Gate)
                {
                    if (entry.Revoked) continue;
                    subscribed = entry.Channels.ToArray();

                    // Mark all newly denied groups before any network cleanup
                    // call. Publishers consult this state even if removal fails.
                    foreach (var channel in subscribed.Where(
                        channel => !RealtimeChannelCatalog.CanRead(channel, grants, flags)))
                        entry.DeniedChannels.Add(channel);

                    // A refreshed live grant is sufficient to clear the marker.
                    // If cleanup already succeeded, Subscribe will rejoin later;
                    // if cleanup failed, the current membership is now authorized.
                    foreach (var channel in entry.DeniedChannels.Where(
                        channel => RealtimeChannelCatalog.CanRead(channel, grants, flags)).ToArray())
                        entry.DeniedChannels.Remove(channel);
                }

                var denied = subscribed
                    .Where(channel => !RealtimeChannelCatalog.CanRead(channel, grants, flags))
                    .ToArray();
                foreach (var channel in denied)
                {
                    if (await TryRemoveGroupAsync(
                        pair.Key, GroupNames.Of([channel]), ct))
                    {
                        lock (entry.Gate) entry.Channels.Remove(channel);
                    }
                }
            }
        });
    }

    private sealed class ConnectionSubscriptions(
        string sessionId,
        string userId,
        string userName,
        string role)
    {
        public object Gate { get; } = new();
        public string SessionId { get; } = sessionId;
        public string UserId { get; } = userId;
        public string UserName { get; } = userName;
        public string Role { get; } = role;
        public bool Tracked { get; set; }
        public bool Revoked { get; set; }
        public HashSet<string> Channels { get; } = new(StringComparer.Ordinal);
        public HashSet<string> DeniedChannels { get; } = new(StringComparer.Ordinal);
    }
}

public sealed record TrackedRealtimeSession(
    string SessionId,
    string UserId,
    string UserName,
    string Role);
