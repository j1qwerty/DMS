using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Features;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Tests;

public sealed class RealtimeSessionRevocationTests
{
    [Fact]
    public async Task Failed_revocation_event_still_removes_session_and_channel_memberships()
    {
        var hub = new RecordingHubContext();
        var registry = new RealtimeSubscriptionRegistry(
            hub, NullLogger<RealtimeSubscriptionRegistry>.Instance);
        var sessionId = Guid.NewGuid().ToString("N");
        const string connectionId = "connection-1";
        var sessionGroup = SessionGroupNames.For(sessionId)!;
        var dashboardGroup = GroupNames.Of([RealtimeChannels.Dashboard]);
        var fileGroup = GroupNames.Of(["files:42"]);

        await hub.Groups.AddToGroupAsync(connectionId, sessionGroup);
        await hub.Groups.AddToGroupAsync(connectionId, dashboardGroup);
        await hub.Groups.AddToGroupAsync(connectionId, fileGroup);
        registry.TrackConnection(connectionId, sessionId, "1", "operator", "Operator");
        registry.Add(connectionId, "Operator", RealtimeChannels.Dashboard);
        registry.Add(connectionId, "Operator", "files:42");

        hub.Clients.FailRevocationSend = true;
        var publisher = new RealtimePublisher(
            hub, registry, NullLogger<RealtimePublisher>.Instance);

        await publisher.PublishSessionRevokedAsync(sessionId);
        hub.Clients.FailRevocationSend = false;
        await publisher.PublishAsync("files", "file.updated", "42", "", "");

        Assert.Equal(
            new[] { sessionGroup, dashboardGroup, fileGroup }.OrderBy(group => group),
            hub.Groups.Removed.Select(x => x.Group).OrderBy(group => group));
        Assert.Contains(hub.Clients.Deliveries, delivery => delivery.Method == "session.revoked");
        Assert.All(
            hub.Clients.Deliveries.Where(delivery => delivery.Method == "notification"),
            delivery => Assert.DoesNotContain(connectionId, delivery.ConnectionIds));
    }

    [Fact]
    public async Task Failed_group_removal_retains_state_and_excludes_connection_until_retry_succeeds()
    {
        var hub = new RecordingHubContext();
        var registry = new RealtimeSubscriptionRegistry(
            hub, NullLogger<RealtimeSubscriptionRegistry>.Instance);
        var sessionId = Guid.NewGuid().ToString("N");
        const string connectionId = "connection-2";
        var sessionGroup = SessionGroupNames.For(sessionId)!;
        var dashboardGroup = GroupNames.Of([RealtimeChannels.Dashboard]);
        var fileGroup = GroupNames.Of(["files:42"]);

        await hub.Groups.AddToGroupAsync(connectionId, sessionGroup);
        await hub.Groups.AddToGroupAsync(connectionId, dashboardGroup);
        await hub.Groups.AddToGroupAsync(connectionId, fileGroup);
        registry.TrackConnection(connectionId, sessionId, "1", "operator", "Operator");
        registry.Add(connectionId, "Operator", RealtimeChannels.Dashboard);
        registry.Add(connectionId, "Operator", "files:42");
        hub.Groups.FailedRemovals.Add(fileGroup);

        var publisher = new RealtimePublisher(
            hub, registry, NullLogger<RealtimePublisher>.Instance);

        await publisher.PublishSessionRevokedAsync(sessionId);
        Assert.Contains(connectionId, hub.Groups.Members(fileGroup));
        Assert.Contains(connectionId, registry.RevokedConnectionIds());

        await publisher.PublishAsync("files", "file.updated", "42", "", "");
        Assert.All(
            hub.Clients.Deliveries.Where(delivery => delivery.Method == "notification"),
            delivery => Assert.DoesNotContain(connectionId, delivery.ConnectionIds));

        hub.Groups.FailedRemovals.Remove(fileGroup);
        await publisher.PublishAsync("files", "file.updated", "42", "", "");
        Assert.DoesNotContain(connectionId, hub.Groups.Members(fileGroup));
        Assert.Empty(registry.RevokedConnectionIds());
    }

    [Fact]
    public async Task Failed_permission_removal_fails_closed_for_broad_and_resource_events_then_recovers_on_authorized_subscribe()
    {
        var hub = new RecordingHubContext();
        var registry = new RealtimeSubscriptionRegistry(
            hub, NullLogger<RealtimeSubscriptionRegistry>.Instance);
        const string connectionId = "connection-denied";
        const string allowedConnectionId = "connection-allowed";
        const string broadChannel = "files";
        const string resourceChannel = "files:42";
        var broadGroup = GroupNames.Of([broadChannel]);
        var resourceGroup = GroupNames.Of([resourceChannel]);
        await hub.Groups.AddToGroupAsync(connectionId, broadGroup);
        await hub.Groups.AddToGroupAsync(connectionId, resourceGroup);
        await hub.Groups.AddToGroupAsync(allowedConnectionId, broadGroup);
        await hub.Groups.AddToGroupAsync(allowedConnectionId, resourceGroup);
        registry.TrackConnection(connectionId, Guid.NewGuid().ToString("N"), "1", "operator", "Operator");
        registry.Add(connectionId, "Operator", broadChannel);
        registry.Add(connectionId, "Operator", resourceChannel);
        hub.Groups.FailedRemovals.Add(broadGroup);
        hub.Groups.FailedRemovals.Add(resourceGroup);

        var flags = new TestFeatureFlags();
        await registry.ReconcileRoleAsync("Operator", new HashSet<string>(), flags);
        Assert.Contains(connectionId, hub.Groups.Members(broadGroup));
        Assert.Contains(connectionId, hub.Groups.Members(resourceGroup));

        var publisher = new RealtimePublisher(
            hub, registry, NullLogger<RealtimePublisher>.Instance);
        await publisher.PublishAsync(broadChannel, "file.updated", "42", "", "");
        var deniedDeliveries = hub.Clients.Deliveries
            .Where(delivery => delivery.Method == "notification")
            .ToArray();
        Assert.Contains(deniedDeliveries, delivery => delivery.Group == broadGroup);
        Assert.Contains(deniedDeliveries, delivery => delivery.Group == resourceGroup);
        Assert.All(deniedDeliveries, delivery =>
        {
            Assert.DoesNotContain(connectionId, delivery.ConnectionIds);
            Assert.Contains(allowedConnectionId, delivery.ConnectionIds);
        });

        hub.Groups.FailedRemovals.Clear();
        await publisher.PublishAsync(broadChannel, "file.updated", "42", "", "");
        Assert.DoesNotContain(connectionId, hub.Groups.Members(broadGroup));
        Assert.DoesNotContain(connectionId, hub.Groups.Members(resourceGroup));

        // A fresh role reconciliation validates the grant; the following
        // group additions model RecordRoomHub.Subscribe's successful repair.
        await registry.ReconcileRoleAsync("Operator", new HashSet<string> { "files.view" }, flags);
        await hub.Groups.AddToGroupAsync(connectionId, broadGroup);
        await hub.Groups.AddToGroupAsync(connectionId, resourceGroup);
        registry.Add(connectionId, "Operator", broadChannel);
        registry.Add(connectionId, "Operator", resourceChannel);
        await publisher.PublishAsync(broadChannel, "file.updated", "42", "", "");

        var restoredDeliveries = hub.Clients.Deliveries
            .Where(delivery => delivery.Method == "notification")
            .TakeLast(2)
            .ToArray();
        Assert.Contains(restoredDeliveries, delivery =>
            delivery.Group == broadGroup && delivery.ConnectionIds.Contains(connectionId));
        Assert.Contains(restoredDeliveries, delivery =>
            delivery.Group == resourceGroup && delivery.ConnectionIds.Contains(connectionId));
    }

    private sealed class TestFeatureFlags : IFeatureFlags
    {
        public bool BarcodeEnabled => false;
        public bool RecordRoomEnabled => true;
        public bool MapsEnabled => false;
        public bool SupportEnabled => false;
        public bool IsEnabled(string featureKey) => featureKey == "recordRoom";
        public IReadOnlyDictionary<string, bool> Snapshot() => new Dictionary<string, bool>();
        public void Apply(IReadOnlyDictionary<string, bool> overrides) { }
    }

    private sealed class RecordingHubContext : IHubContext<RecordRoomHub>
    {
        public RecordingGroupManager Groups { get; } = new();
        public RecordingHubClients Clients { get; }

        public RecordingHubContext() => Clients = new RecordingHubClients(Groups);

        IHubClients IHubContext<RecordRoomHub>.Clients => Clients;
        IGroupManager IHubContext<RecordRoomHub>.Groups => Groups;
    }

    private sealed class RecordingGroupManager : IGroupManager
    {
        private readonly Dictionary<string, HashSet<string>> members = new(StringComparer.Ordinal);
        public List<(string ConnectionId, string Group)> Removed { get; } = [];
        public HashSet<string> FailedRemovals { get; } = new(StringComparer.Ordinal);

        public Task AddToGroupAsync(string connectionId, string groupName, CancellationToken cancellationToken = default)
        {
            if (!members.TryGetValue(groupName, out var groupMembers))
                members[groupName] = groupMembers = new HashSet<string>(StringComparer.Ordinal);
            groupMembers.Add(connectionId);
            return Task.CompletedTask;
        }

        public Task RemoveFromGroupAsync(string connectionId, string groupName, CancellationToken cancellationToken = default)
        {
            Removed.Add((connectionId, groupName));
            if (FailedRemovals.Contains(groupName))
                throw new InvalidOperationException("simulated group removal failure");
            if (members.TryGetValue(groupName, out var groupMembers)) groupMembers.Remove(connectionId);
            return Task.CompletedTask;
        }

        public string[] Members(string groupName) =>
            members.TryGetValue(groupName, out var groupMembers) ? groupMembers.ToArray() : [];
    }

    private sealed class RecordingHubClients(RecordingGroupManager groups) : IHubClients
    {
        public bool FailRevocationSend { get; set; }
        public List<(string Group, string Method, string[] ConnectionIds)> Deliveries { get; } = [];

        public IClientProxy All => Proxy("*");
        public IClientProxy AllExcept(IReadOnlyList<string> excludedConnectionIds) => Proxy("*");
        public IClientProxy Client(string connectionId) => Proxy(connectionId);
        public IClientProxy Clients(IReadOnlyList<string> connectionIds) => Proxy(string.Join(",", connectionIds));
        public IClientProxy Group(string groupName) => Proxy(groupName);
        public IClientProxy GroupExcept(string groupName, IReadOnlyList<string> excludedConnectionIds) =>
            Proxy(groupName, excludedConnectionIds);
        public IClientProxy Groups(IReadOnlyList<string> groupNames) => Proxy(string.Join(",", groupNames));
        public IClientProxy User(string userId) => Proxy(userId);
        public IClientProxy Users(IReadOnlyList<string> userIds) => Proxy(string.Join(",", userIds));

        private IClientProxy Proxy(string groupName, IReadOnlyList<string>? excludedConnectionIds = null) =>
            new RecordingClientProxy(
                groupName, excludedConnectionIds ?? [], groups, Deliveries, () => FailRevocationSend);
    }

    private sealed class RecordingClientProxy(
        string group,
        IReadOnlyList<string> excludedConnectionIds,
        RecordingGroupManager groups,
        List<(string Group, string Method, string[] ConnectionIds)> deliveries,
        Func<bool> failRevocationSend) : IClientProxy
    {
        public Task SendCoreAsync(string method, object?[] args, CancellationToken cancellationToken = default)
        {
            var recipients = groups.Members(group)
                .Where(connectionId => !excludedConnectionIds.Contains(connectionId, StringComparer.Ordinal))
                .ToArray();
            deliveries.Add((group, method, recipients));
            if (method == "session.revoked" && failRevocationSend())
                throw new InvalidOperationException("simulated hub send failure");
            return Task.CompletedTask;
        }
    }
}
