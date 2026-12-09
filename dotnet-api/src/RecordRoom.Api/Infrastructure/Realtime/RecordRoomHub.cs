using System.Security.Claims;
using Microsoft.AspNetCore.SignalR;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>Real-time push for anything another screen may be showing.</summary>
public class RecordRoomHub(
    IPermissionService permissions,
    IFeatureFlags flags,
    ISessionStateValidator sessions,
    RealtimeSubscriptionRegistry subscriptionRegistry,
    RolePermissionGate rolePermissionGate) : Hub
{
    private const string SubscriptionStateKey = "recordroom:subscriptions";

    /// <summary>Client joins only catalogued channels/resources it is allowed to read.</summary>
    public async Task Subscribe(IEnumerable<string>? channels)
    {
        var role = Context.User?.FindFirst(ClaimTypes.Role)?.Value;
        if (string.IsNullOrWhiteSpace(role)) return;

        await rolePermissionGate.RunAsync(role, () => subscriptionRegistry.WithRoleLockAsync(role, async () =>
        {
            var subscriptions = GetSubscriptions();
            // A repeat subscription (including a reconnect) revalidates grants,
            // repairs group membership after grant restoration, and removes any
            // groups whose capability has since been revoked.
            foreach (var existing in subscriptions.ToArray())
            {
                if (await CanReadAsync(role, existing))
                {
                    // Permission reconciliation removes server membership but
                    // cannot mutate this Hub instance's connection-local set.
                    // SignalR group addition is idempotent, so repair it here.
                    await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Of([existing]));
                    subscriptionRegistry.Add(Context.ConnectionId, role, existing);
                    continue;
                }

                subscriptions.Remove(existing);
                await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.Of([existing]));
                subscriptionRegistry.Remove(Context.ConnectionId, existing);
            }

            foreach (var channel in RealtimeChannelCatalog.Valid(channels))
            {
                if (subscriptions.Contains(channel) || subscriptions.Count >= RealtimeChannelCatalog.MaxSubscriptionsPerConnection)
                    continue;

                if (await CanReadAsync(role, channel))
                {
                    await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Of([channel]));
                    subscriptions.Add(channel);
                    subscriptionRegistry.Add(Context.ConnectionId, role, channel);
                }
            }
        }));
    }

    /// <summary>Leaving a known channel is safe regardless of current grants.</summary>
    public async Task Unsubscribe(IEnumerable<string>? channels)
    {
        var subscriptions = GetSubscriptions();
        var role = Context.User?.FindFirst(ClaimTypes.Role)?.Value;
        if (string.IsNullOrWhiteSpace(role)) return;

        await subscriptionRegistry.WithRoleLockAsync(role, async () =>
        {
            foreach (var channel in RealtimeChannelCatalog.Valid(channels))
            {
                if (!subscriptions.Remove(channel)) continue;
                await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.Of([channel]));
                subscriptionRegistry.Remove(Context.ConnectionId, channel);
            }
        });
    }

    private async Task<bool> CanReadAsync(string role, string channel)
    {
        var grants = (await permissions.ForRoleAsync(role)).ToHashSet(StringComparer.Ordinal);
        return RealtimeChannelCatalog.CanRead(channel, grants, flags);
    }

    public override async Task OnConnectedAsync()
    {
        // The bearer handler has already checked the session against storage.
        // Join only the caller's exact session group so sibling tabs can hear
        // about logout without exposing the session identifier in the event.
        var sessionId = Context.User?.FindFirst("jti")?.Value;
        var sessionGroup = SessionGroupNames.For(sessionId);
        var userId = Context.User?.FindFirst("sub")?.Value;
        var userName = Context.User?.FindFirst("preferred_username")?.Value;
        var role = Context.User?.FindFirst(ClaimTypes.Role)?.Value;
        if (sessionGroup is null || string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(userId)
            || string.IsNullOrWhiteSpace(userName)
            || string.IsNullOrWhiteSpace(role))
        {
            Context.Abort();
            return;
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, sessionGroup);
        try
        {
            await subscriptionRegistry.WithRoleLockAsync(role, async () =>
            {
                // Recheck after joining and serialize installation with logout
                // cleanup. If logout has already committed, this connection is
                // removed before it can join any notification channel.
                if (!await sessions.IsCurrentAsync(Context.User, Context.ConnectionAborted))
                {
                    await Groups.RemoveFromGroupAsync(Context.ConnectionId, sessionGroup);
                    Context.Abort();
                    return;
                }

                subscriptionRegistry.TrackConnection(
                    Context.ConnectionId, sessionId, userId, userName, role);
                await Groups.AddToGroupAsync(
                    Context.ConnectionId, GroupNames.Of([RealtimeChannels.Dashboard]));
                GetSubscriptions().Add(RealtimeChannels.Dashboard);
                subscriptionRegistry.Add(Context.ConnectionId, role, RealtimeChannels.Dashboard);
            });
        }
        catch
        {
            subscriptionRegistry.RemoveConnection(Context.ConnectionId);
            Context.Abort();
            throw;
        }
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        Context.Items.Remove(SubscriptionStateKey);
        subscriptionRegistry.RemoveConnection(Context.ConnectionId);
        await base.OnDisconnectedAsync(exception);
    }

    private HashSet<string> GetSubscriptions()
    {
        if (Context.Items.TryGetValue(SubscriptionStateKey, out var value)
            && value is HashSet<string> subscriptions)
            return subscriptions;

        var created = new HashSet<string>(StringComparer.Ordinal);
        Context.Items[SubscriptionStateKey] = created;
        return created;
    }
}

/// <summary>Restricts caller supplied channel tokens to the server contract.</summary>
public static class RealtimeChannelCatalog
{
    private const int MaxTokensPerRequest = 32;
    public const int MaxSubscriptionsPerConnection = 32;

    public static IEnumerable<string> Valid(IEnumerable<string>? channels) => (channels ?? [])
        .Take(MaxTokensPerRequest)
        .Where(channel => !string.IsNullOrWhiteSpace(channel))
        .Where(channel => Parse(channel).Scope is not null)
        .Distinct(StringComparer.Ordinal);

    /// <summary>
    /// The server owns the resource-group catalog: only a declared broad
    /// channel or its positive decimal resource ID is accepted.
    /// </summary>
    public static (string? Scope, int? ResourceId) Parse(string channel)
    {
        if (RealtimeChannels.All.Contains(channel, StringComparer.Ordinal)) return (channel, null);

        var separator = channel.IndexOf(':');
        if (separator <= 0 || separator == channel.Length - 1) return (null, null);
        var scope = channel[..separator];
        var idPart = channel[(separator + 1)..];
        if (!RealtimeChannels.ResourceScoped.Contains(scope, StringComparer.Ordinal)
            || !int.TryParse(idPart, System.Globalization.NumberStyles.None,
                System.Globalization.CultureInfo.InvariantCulture, out var id)
            || id <= 0)
            return (null, null);
        return (scope, id);
    }

    /// <summary>Applies the same live grant policy to broad and resource groups.</summary>
    public static bool CanRead(string channel, IReadOnlySet<string> grants, IFeatureFlags flags)
    {
        var (scope, _) = Parse(channel);
        return scope switch
        {
            RealtimeChannels.Files => grants.Contains("files.view"),
            RealtimeChannels.Locations => flags.RecordRoomEnabled && grants.Contains("locations.view"),
            RealtimeChannels.Digitization => grants.Contains("digitization.view")
                || grants.Contains("digitization.upload")
                || grants.Contains("digitization.review")
                || grants.Contains("studio.use"),
            RealtimeChannels.Audit => grants.Contains("audit.view"),
            RealtimeChannels.Uploads => flags.MapsEnabled && grants.Contains("files.view"),
            // These API views are available to any authenticated user. The mapped
            // hub endpoint requires authentication before any method can be called.
            RealtimeChannels.Config or RealtimeChannels.Issues or RealtimeChannels.Movements
                or RealtimeChannels.Dashboard => true,
            _ => false,
        };
    }
}

public static class GroupNames
{
    public static string Of(IEnumerable<string> channels) =>
        string.Join("|", channels.Where(c => !string.IsNullOrWhiteSpace(c)).Distinct().Select(c => $"rr:{c}"));
}

/// <summary>Builds a private group name for one valid JWT session identifier.</summary>
public static class SessionGroupNames
{
    public static string? For(string? sessionId) =>
        Guid.TryParseExact(sessionId, "N", out var id) && id != Guid.Empty
            ? $"rr:session:{id:N}"
            : null;
}

/// <summary>
/// Thin wrapper so services can publish without depending on Hub instances.
/// Publishing is best-effort: a SignalR failure must never fail the write that
/// already committed to the database.
/// </summary>
public interface IRealtimePublisher
{
    Task PublishAsync(string channel, string action, string? entityId, string summary, string actor);
    Task PublishSessionRevokedAsync(string sessionId) => Task.CompletedTask;
}

public sealed class RealtimePublisher(
    IHubContext<RecordRoomHub> hub,
    RealtimeSubscriptionRegistry subscriptions,
    ILogger<RealtimePublisher> logger,
    SessionRevocationRelay? revocationRelay = null) : IRealtimePublisher
{
    public async Task PublishAsync(string channel, string action, string? entityId, string summary, string actor)
    {
        if (!RealtimeChannels.All.Contains(channel, StringComparer.Ordinal)) return;

        // Retry retained cleanup state first. Any membership that still cannot
        // be removed stays excluded from all notification group sends below.
        await subscriptions.RetryRevokedCleanupAsync();
        await subscriptions.RetryDeniedCleanupAsync();
        var excludedConnections = subscriptions.RevokedConnectionIds()
            .Concat(subscriptions.DeniedConnectionIds(channel))
            .Distinct(StringComparer.Ordinal)
            .ToArray();
        var at = DateTime.UtcNow;
        var broadPayload = RealtimePayloadSanitizer.ForBroadChannel(channel, action, at);
        try
        {
            await hub.Clients.GroupExcept(GroupNames.Of([channel]), excludedConnections)
                .SendAsync("notification", broadPayload);

            if (RealtimeChannels.ResourceScoped.Contains(channel, StringComparer.Ordinal)
                && int.TryParse(entityId, System.Globalization.NumberStyles.None,
                    System.Globalization.CultureInfo.InvariantCulture, out var resourceId)
                && resourceId > 0)
            {
                var resourcePayload = RealtimePayloadSanitizer.ForResource(channel, action, resourceId, at);
                var resourceExcludedConnections = excludedConnections
                    .Concat(subscriptions.DeniedConnectionIds(channel, resourceId))
                    .Distinct(StringComparer.Ordinal)
                    .ToArray();
                await hub.Clients.GroupExcept(
                        GroupNames.Of([$"{channel}:{resourceId}"]), resourceExcludedConnections)
                    .SendAsync("notification", resourcePayload);
            }
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Realtime publish to {Channel} failed; the write itself succeeded.", channel);
        }
    }

    public async Task PublishSessionRevokedAsync(string sessionId)
    {
        var group = SessionGroupNames.For(sessionId);
        if (group is null) return;

        try
        {
            // No user, resource, or session details are sent with this event.
            await hub.Clients.Group(group).SendAsync("session.revoked");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Realtime session-revocation notification failed.");
        }
        finally
        {
            try
            {
                // Redis pub/sub gives every other node the exact jti to clean
                // from its own connection inventory. It is best-effort when
                // Redis is unavailable; local cleanup must still complete.
                if (revocationRelay is not null)
                    await revocationRelay.PublishAsync(sessionId);
            }
            finally
            {
                // SignalR delivery is best-effort. Remove all groups for
                // connections tracked on this node even if either send fails.
                await subscriptions.RevokeSessionAsync(sessionId);
            }
        }
    }
}

/// <summary>Creates invalidation-only notifications without document metadata.</summary>
public static class RealtimePayloadSanitizer
{
    public static RealtimeNotification ForBroadChannel(string channel, string action, DateTime at) =>
        new(channel, action, null, string.Empty, string.Empty, at);

    public static RealtimeNotification ForResource(string channel, string action, int resourceId, DateTime at) =>
        new(channel, action, resourceId.ToString(System.Globalization.CultureInfo.InvariantCulture),
            string.Empty, string.Empty, at);

    /// <summary>Compatibility helper for callers that sanitize legacy payloads.</summary>
    public static RealtimeNotification Sanitize(RealtimeNotification notification)
    {
        if (notification.Action.StartsWith("document.", StringComparison.Ordinal)
            || notification.Action.StartsWith("file.document.", StringComparison.Ordinal))
            return notification with
            {
                EntityId = null,
                Summary = "A document was updated.",
                Actor = string.Empty,
            };

        return notification.Channel == RealtimeChannels.Digitization
            ? notification with
            {
                EntityId = null,
                Summary = "A digitization record was updated.",
                Actor = string.Empty,
            }
            : notification;
    }
}
