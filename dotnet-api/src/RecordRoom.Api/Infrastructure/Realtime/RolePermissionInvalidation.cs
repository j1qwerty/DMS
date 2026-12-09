using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;
using StackExchange.Redis;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>Reloads authoritative role grants and local feature switches before reconciling local sessions.</summary>
public sealed class RoleRealtimePermissionReconciler(
    AppDbContext db,
    IConfiguration configuration,
    ICacheService cache,
    IFeatureFlags flags,
    RealtimeSubscriptionRegistry subscriptions,
    RolePermissionGate? rolePermissionGate = null)
{
    private readonly RolePermissionGate permissionGate = rolePermissionGate ?? new RolePermissionGate();

    public async Task ReconcileAsync(string role, CancellationToken ct = default)
    {
        if (!RolePermissionInvalidation.TryNormalizeRole(role, out var normalizedRole)) return;

        await permissionGate.RunAsync(normalizedRole, async () =>
        {
            // Each node may have its own warm role entry. Clear it before loading
            // grants and touching local SignalR memberships.
            await cache.RemoveAsync($"perms:{normalizedRole}");

            var stored = await db.RolePermissions.AsNoTracking()
                .Where(permission => permission.Role == normalizedRole)
                .Select(permission => permission.Permission)
                .ToListAsync(ct);
            var configured = await db.RolePermissionRevisions.AsNoTracking()
                .Where(revision => revision.Role == normalizedRole)
                .Select(revision => (bool?)revision.Configured)
                .SingleOrDefaultAsync(ct) ?? false;
            configured |= stored.Count > 0;
            var grants = string.Equals(normalizedRole, RecordRoom.Api.Domain.Role.Admin.ToString(), StringComparison.Ordinal)
                ? PermissionService.Catalogue.ToHashSet(StringComparer.Ordinal)
                : configured
                    ? PermissionService.Catalogue.Where(stored.Contains).ToHashSet(StringComparer.Ordinal)
                    : AuthService.PermissionsForRole(Enum.Parse<RecordRoom.Api.Domain.Role>(normalizedRole))
                        .ToHashSet(StringComparer.Ordinal);

            var storedFeatureSettings = await db.FeatureSettings.AsNoTracking()
                .ToDictionaryAsync(setting => setting.FeatureKey, setting => setting.Enabled,
                    StringComparer.OrdinalIgnoreCase, ct);
            var featureSettings = FeatureFlags.KnownKeys.ToDictionary(
                key => key,
                key => storedFeatureSettings.TryGetValue(key, out var enabled)
                    ? enabled
                    : FeatureFlags.Parse(configuration[$"Features:{key}Enabled"], fallback: false),
                StringComparer.OrdinalIgnoreCase);
            flags.Apply(featureSettings);

            await subscriptions.ReconcileRoleAsync(normalizedRole, grants, flags, ct);
            await subscriptions.NotifyRolePermissionsChangedAsync(normalizedRole);
        });
    }
}

/// <summary>Role-only payload contract used on the private Redis invalidation channel.</summary>
public static class RolePermissionInvalidation
{
    public static bool TryNormalizeRole(string? role, out string normalized)
    {
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(role)) return false;
        var candidate = role.Trim();
        var match = PermissionService.Roles.FirstOrDefault(
            item => string.Equals(item, candidate, StringComparison.OrdinalIgnoreCase));
        if (match is null) return false;
        normalized = match;
        return true;
    }
}

public interface IRolePermissionInvalidationPublisher
{
    Task PublishAsync(string role);
}

/// <summary>Best-effort Redis relay; subscribers reload grants instead of trusting event data.</summary>
public sealed class RolePermissionInvalidationRelay(
    IConnectionMultiplexer? redis,
    IServiceScopeFactory scopeFactory,
    ILogger<RolePermissionInvalidationRelay> logger) : IHostedService, IRolePermissionInvalidationPublisher
{
    private static readonly RedisChannel InvalidationChannel =
        RedisChannel.Literal("recordroom:role-permissions-invalidated");
    private readonly SemaphoreSlim subscriptionGate = new(1, 1);
    private ISubscriber? subscriber;
    private volatile bool started;
    private volatile bool subscribed;

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (redis is null)
        {
            logger.LogInformation("Redis is not configured; cross-node role permission cleanup is unavailable.");
            return;
        }

        subscriber = redis.GetSubscriber();
        redis.ConnectionRestored += OnConnectionRestored;
        redis.ConnectionFailed += OnConnectionFailed;
        started = true;
        await EnsureSubscribedAsync();
    }

    public async Task StopAsync(CancellationToken cancellationToken)
    {
        started = false;
        if (redis is not null)
        {
            redis.ConnectionRestored -= OnConnectionRestored;
            redis.ConnectionFailed -= OnConnectionFailed;
        }
        if (subscriber is null) return;
        try
        {
            await subscriber.UnsubscribeAsync(InvalidationChannel, OnMessage);
        }
        catch (Exception ex)
        {
            logger.LogDebug(ex, "Could not unsubscribe from role permission invalidations during shutdown.");
        }
    }

    public async Task PublishAsync(string role)
    {
        if (!RolePermissionInvalidation.TryNormalizeRole(role, out var normalizedRole)) return;
        if (redis is null)
        {
            logger.LogWarning("Cross-node role permission cleanup unavailable because Redis is not configured.");
            return;
        }
        if (!redis.IsConnected)
        {
            logger.LogWarning("Cross-node role permission cleanup unavailable because Redis is disconnected.");
            return;
        }

        try
        {
            await redis.GetSubscriber().PublishAsync(InvalidationChannel, normalizedRole);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not relay role permission invalidation across API nodes.");
        }
    }

    private void OnConnectionRestored(object? sender, ConnectionFailedEventArgs args)
    {
        if (started) _ = RestoreSubscriptionAsync();
    }

    private void OnConnectionFailed(object? sender, ConnectionFailedEventArgs args)
    {
        subscribed = false;
        logger.LogWarning("Redis connection was lost; cross-node role permission invalidations are unavailable.");
    }

    private async Task EnsureSubscribedAsync()
    {
        if (!started || subscriber is null || redis is null) return;
        var restored = false;
        await subscriptionGate.WaitAsync();
        try
        {
            if (!started) return;
            if (!redis.IsConnected)
            {
                subscribed = false;
                return;
            }
            if (subscribed) return;
            await subscriber.SubscribeAsync(InvalidationChannel, OnMessage);
            subscribed = true;
            restored = true;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not subscribe to cross-node role permission invalidations.");
        }
        finally
        {
            subscriptionGate.Release();
        }

        if (restored) await ReconcileTrackedRolesAsync();
    }

    private async Task RestoreSubscriptionAsync()
    {
        try
        {
            await EnsureSubscribedAsync();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not restore cross-node role permission invalidations.");
        }
    }

    private async Task ReconcileTrackedRolesAsync()
    {
        string[] roles;
        try
        {
            using var scope = scopeFactory.CreateScope();
            var registry = scope.ServiceProvider.GetRequiredService<RealtimeSubscriptionRegistry>();
            roles = registry.TrackedRoles();
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not list local SignalR roles after Redis reconnection.");
            return;
        }

        foreach (var role in roles)
            await ReconcileLocalAsync(role);
    }

    private void OnMessage(RedisChannel channel, RedisValue message)
    {
        // The complete payload is a normalized role name. No permissions,
        // user details, or caller-supplied grant state crosses Redis.
        if (!RolePermissionInvalidation.TryNormalizeRole(message.ToString(), out var role)
            || !string.Equals(role, message.ToString(), StringComparison.Ordinal)) return;
        _ = ReconcileLocalAsync(role);
    }

    private async Task ReconcileLocalAsync(string role)
    {
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var reconciler = scope.ServiceProvider.GetRequiredService<RoleRealtimePermissionReconciler>();
            await reconciler.ReconcileAsync(role, CancellationToken.None);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not reconcile local SignalR subscriptions for role {Role}.", role);
        }
    }
}
