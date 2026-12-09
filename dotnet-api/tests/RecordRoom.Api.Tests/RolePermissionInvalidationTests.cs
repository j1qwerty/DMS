using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Tests;

public sealed class RolePermissionInvalidationTests
{
    [Theory]
    [InlineData("Operator", "Operator")]
    [InlineData(" supervisor ", "Supervisor")]
    [InlineData("EMPLOYEE", "Employee")]
    public void Payload_roles_are_normalized_to_the_canonical_role(string payload, string expected)
    {
        Assert.True(RolePermissionInvalidation.TryNormalizeRole(payload, out var normalized));
        Assert.Equal(expected, normalized);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Admin:files.view")]
    [InlineData("Operator\nfiles.view")]
    [InlineData("Unknown")]
    public void Payload_rejects_values_that_are_not_a_single_known_role(string payload)
    {
        Assert.False(RolePermissionInvalidation.TryNormalizeRole(payload, out _));
    }

    [Fact]
    public async Task Reconcile_preserves_current_feature_flags_and_invalidates_role_cache()
    {
        await using var connection = new Microsoft.Data.Sqlite.SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options;
        await using var db = new AppDbContext(options);
        await db.Database.EnsureCreatedAsync();
        db.FeatureSettings.Add(new FeatureSetting
        {
            FeatureKey = "recordRoom",
            Enabled = false,
        });
        db.RolePermissions.Add(new RolePermission
        {
            Role = "Operator",
            Permission = "files.view",
        });
        await db.SaveChangesAsync();

        var flags = new FeatureFlags(new ConfigurationBuilder().Build());
        flags.Apply(new Dictionary<string, bool> { ["recordRoom"] = true });
        var registry = new RealtimeSubscriptionRegistry(
            null!, NullLogger<RealtimeSubscriptionRegistry>.Instance);
        var cache = new MemoryCacheService(new MemoryCache(new MemoryCacheOptions()));
        await cache.SetAsync("perms:Operator", new[] { "stale.permission" }, TimeSpan.FromMinutes(1));
        var reconciler = new RoleRealtimePermissionReconciler(
            db, cache, flags, registry);

        await reconciler.ReconcileAsync("Operator");

        Assert.True(flags.RecordRoomEnabled);
        Assert.Null(cache.Get<string[]>("perms:Operator"));
    }

    [Fact]
    public void Tracked_roles_are_distinct_and_exclude_untracked_connections()
    {
        var registry = new RealtimeSubscriptionRegistry(
            null!, NullLogger<RealtimeSubscriptionRegistry>.Instance);
        registry.TrackConnection("one", Guid.NewGuid().ToString("N"), "1", "operator", "Operator");
        registry.TrackConnection("two", Guid.NewGuid().ToString("N"), "1", "operator", "Operator");
        registry.Add("untracked", "Supervisor", "files");

        Assert.Equal(new[] { "Operator" }, registry.TrackedRoles());
    }
}
