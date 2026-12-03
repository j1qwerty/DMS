using System.Security.Claims;
using Microsoft.AspNetCore.SignalR;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>Real-time push for anything another screen may be showing.</summary>
public class RecordRoomHub(IPermissionService permissions, IFeatureFlags flags) : Hub
{
    /// <summary>Client joins only known channels it is allowed to read.</summary>
    public async Task Subscribe(IEnumerable<string>? channels)
    {
        var role = Context.User?.FindFirst(ClaimTypes.Role)?.Value;
        if (string.IsNullOrWhiteSpace(role)) return;

        // Grants are evaluated when joining. Existing SignalR group membership
        // is not proactively revoked when an administrator changes permissions;
        // it is re-evaluated on the next connection.
        foreach (var channel in RealtimeChannelCatalog.Valid(channels))
        {
            if (await CanReadAsync(role, channel))
                await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Of([channel]));
        }
    }

    /// <summary>Leaving a known channel is safe regardless of current grants.</summary>
    public Task Unsubscribe(IEnumerable<string>? channels) => Task.WhenAll(
        RealtimeChannelCatalog.Valid(channels)
            .Select(channel => Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.Of([channel]))));

    private async Task<bool> CanReadAsync(string role, string channel) => channel switch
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
        // Every authenticated connection starts on the broadly-readable
        // dashboard channel so its stat cards and activity list stay live.
        await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Of([RealtimeChannels.Dashboard]));
        await base.OnConnectedAsync();
    }
}

/// <summary>Restricts caller supplied channel tokens to the server contract.</summary>
public static class RealtimeChannelCatalog
{
    private const int MaxTokensPerRequest = 32;

    public static IEnumerable<string> Valid(IEnumerable<string>? channels) => (channels ?? [])
        .Take(MaxTokensPerRequest)
        .Where(channel => !string.IsNullOrWhiteSpace(channel))
        .Where(channel => RealtimeChannels.All.Contains(channel, StringComparer.Ordinal))
        .Distinct(StringComparer.Ordinal);
}

public static class GroupNames
{
    public static string Of(IEnumerable<string> channels) =>
        string.Join("|", channels.Where(c => !string.IsNullOrWhiteSpace(c)).Distinct().Select(c => $"rr:{c}"));
}

/// <summary>
/// Thin wrapper so services can publish without depending on Hub instances.
/// Publishing is best-effort: a SignalR failure must never fail the write that
/// already committed to the database.
/// </summary>
public interface IRealtimePublisher
{
    Task PublishAsync(string channel, string action, string? entityId, string summary, string actor);
}

public sealed class RealtimePublisher(
    IHubContext<RecordRoomHub> hub,
    ILogger<RealtimePublisher> logger) : IRealtimePublisher
{
    public async Task PublishAsync(string channel, string action, string? entityId, string summary, string actor)
    {
        var notification = new RealtimeNotification(channel, action, entityId, summary, actor, DateTime.UtcNow);
        var payload = RealtimePayloadSanitizer.Sanitize(notification);
        try
        {
            await hub.Clients.Group(GroupNames.Of([channel])).SendAsync("notification", payload);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Realtime publish to {Channel} failed; the write itself succeeded.", channel);
        }
    }
}

/// <summary>Removes document metadata from broad invalidation notifications.</summary>
public static class RealtimePayloadSanitizer
{
    public static RealtimeNotification Sanitize(RealtimeNotification notification)
    {
        if (notification.Action.StartsWith("document.", StringComparison.Ordinal)
            || notification.Action.StartsWith("file.document.", StringComparison.Ordinal))
        {
            return notification with
            {
                EntityId = null,
                Summary = "A document was updated.",
                Actor = string.Empty,
            };
        }

        // The digitization group is broad and carries scan filenames and file
        // references in many action summaries (including page.processed).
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
