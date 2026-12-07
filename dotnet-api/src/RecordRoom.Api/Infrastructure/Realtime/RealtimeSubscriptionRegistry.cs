using System.Collections.Concurrent;
using Microsoft.AspNetCore.SignalR;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>
/// Tracks only the subscriptions already admitted by the hub on this API node.
/// Permission edits reconcile these live connections immediately; reconnects
/// still repeat the hub's normal grant check.
/// </summary>
public sealed class RealtimeSubscriptionRegistry(IHubContext<RecordRoomHub> hub)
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
        var entry = connections.GetOrAdd(connectionId, _ => new ConnectionSubscriptions(role));
        lock (entry.Gate)
        {
            if (!string.Equals(entry.Role, role, StringComparison.OrdinalIgnoreCase)) return;
            entry.Channels.Add(channel);
        }
    }

    public void Remove(string connectionId, string channel)
    {
        if (!connections.TryGetValue(connectionId, out var entry)) return;
        lock (entry.Gate) entry.Channels.Remove(channel);
    }

    public void RemoveConnection(string connectionId) => connections.TryRemove(connectionId, out _);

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

                string[] denied;
                lock (entry.Gate)
                {
                    denied = entry.Channels
                        .Where(channel => !RealtimeChannelCatalog.CanRead(channel, grants, flags))
                        .ToArray();
                }

                foreach (var channel in denied)
                {
                    await hub.Groups.RemoveFromGroupAsync(
                        pair.Key, GroupNames.Of([channel]), ct);
                    lock (entry.Gate) entry.Channels.Remove(channel);
                }
            }
        });
    }

    private sealed class ConnectionSubscriptions(string role)
    {
        public object Gate { get; } = new();
        public string Role { get; } = role;
        public HashSet<string> Channels { get; } = new(StringComparer.Ordinal);
    }
}
