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
    ISessionStateValidator sessions) : Hub
{
    private const string SubscriptionStateKey = "recordroom:subscriptions";

    /// <summary>Client joins only catalogued channels/resources it is allowed to read.</summary>
    public async Task Subscribe(IEnumerable<string>? channels)
    {
        var role = Context.User?.FindFirst(ClaimTypes.Role)?.Value;
        if (string.IsNullOrWhiteSpace(role)) return;

        var subscriptions = GetSubscriptions();
        // A repeat subscription (including a reconnect) revalidates grants and
        // removes any groups whose capability has since been revoked.
        foreach (var existing in subscriptions.ToArray())
        {
            if (await CanReadAsync(role, existing)) continue;
            subscriptions.Remove(existing);
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.Of([existing]));
        }

        foreach (var channel in RealtimeChannelCatalog.Valid(channels))
        {
            if (subscriptions.Contains(channel) || subscriptions.Count >= RealtimeChannelCatalog.MaxSubscriptionsPerConnection)
                continue;

            if (await CanReadAsync(role, channel))
            {
                await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Of([channel]));
                subscriptions.Add(channel);
            }
        }
    }

    /// <summary>Leaving a known channel is safe regardless of current grants.</summary>
    public async Task Unsubscribe(IEnumerable<string>? channels)
    {
        var subscriptions = GetSubscriptions();
        foreach (var channel in RealtimeChannelCatalog.Valid(channels))
        {
            if (!subscriptions.Remove(channel)) continue;
            await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.Of([channel]));
        }
    }

    private async Task<bool> CanReadAsync(string role, string channel)
    {
        var (scope, resourceId) = RealtimeChannelCatalog.Parse(channel);
        if (scope is null) return false;

        // Resource groups follow the exact same capability as their broad
        // channel. Resource IDs never grant access by themselves.
        _ = resourceId;
        return scope switch
        {
            RealtimeChannels.Files => await permissions.HasAsync(role, "files.view"),
            RealtimeChannels.Locations => flags.RecordRoomEnabled
                && await permissions.HasAsync(role, "locations.view"),
            RealtimeChannels.Digitization => await HasAnyAsync(role,
                "digitization.view", "digitization.upload", "digitization.review", "studio.use"),
            RealtimeChannels.Audit => await permissions.HasAsync(role, "audit.view"),
            RealtimeChannels.Uploads => flags.MapsEnabled,
            // These API views are available to any authenticated user. The mapped
            // hub endpoint requires authentication before any method can be called.
            RealtimeChannels.Config or RealtimeChannels.Issues or RealtimeChannels.Movements
                or RealtimeChannels.Dashboard => true,
            _ => false,
        };
    }

    private async Task<bool> HasAnyAsync(string role, params string[] requiredPermissions)
    {
        foreach (var permission in requiredPermissions)
        {
            if (await permissions.HasAsync(role, permission)) return true;
        }
        return false;
    }

    public override async Task OnConnectedAsync()
    {
        // The bearer handler has already checked the session against storage.
        // Join only the caller's exact session group so sibling tabs can hear
        // about logout without exposing the session identifier in the event.
        var sessionId = Context.User?.FindFirst("jti")?.Value;
        var sessionGroup = SessionGroupNames.For(sessionId);
        if (sessionGroup is null)
        {
            Context.Abort();
            return;
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, sessionGroup);
        try
        {
            // Recheck after joining to close the race where logout commits and
            // publishes between bearer validation and group membership.
            if (!await sessions.IsCurrentAsync(Context.User, Context.ConnectionAborted))
            {
                await Groups.RemoveFromGroupAsync(Context.ConnectionId, sessionGroup);
                Context.Abort();
                return;
            }
        }
        catch
        {
            Context.Abort();
            throw;
        }

        // Every authenticated connection starts on the broadly-readable
        // dashboard channel so its stat cards and activity list stay live.
        await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Of([RealtimeChannels.Dashboard]));
        GetSubscriptions().Add(RealtimeChannels.Dashboard);
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        Context.Items.Remove(SubscriptionStateKey);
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
    ILogger<RealtimePublisher> logger) : IRealtimePublisher
{
    public async Task PublishAsync(string channel, string action, string? entityId, string summary, string actor)
    {
        if (!RealtimeChannels.All.Contains(channel, StringComparer.Ordinal)) return;

        var at = DateTime.UtcNow;
        var broadPayload = RealtimePayloadSanitizer.ForBroadChannel(channel, action, at);
        try
        {
            await hub.Clients.Group(GroupNames.Of([channel])).SendAsync("notification", broadPayload);

            if (RealtimeChannels.ResourceScoped.Contains(channel, StringComparer.Ordinal)
                && int.TryParse(entityId, System.Globalization.NumberStyles.None,
                    System.Globalization.CultureInfo.InvariantCulture, out var resourceId)
                && resourceId > 0)
            {
                var resourcePayload = RealtimePayloadSanitizer.ForResource(channel, action, resourceId, at);
                await hub.Clients.Group(GroupNames.Of([$"{channel}:{resourceId}"]))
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
