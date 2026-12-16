using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Infrastructure.Features;

/// <summary>
/// Durable fallback for missed feature update events. Each pass loads the
/// complete set of known switches before applying it, and reconciles local
/// SignalR subscriptions after a change. Passes run sequentially.
/// </summary>
public sealed class FeatureFlagSnapshotPoller(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    IFeatureFlags flags,
    FeatureFlagSnapshotGate snapshotGate,
    RealtimeSubscriptionRegistry subscriptions,
    ILogger<FeatureFlagSnapshotPoller> logger) : BackgroundService
{
    private const int DefaultPollIntervalSeconds = 5;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Share the permissions polling cadence so deployments have one
        // documented setting for durable permission and feature convergence.
        var intervalSeconds = Math.Clamp(
            configuration.GetValue("Permissions:RevisionPollIntervalSeconds", DefaultPollIntervalSeconds),
            1,
            300);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(intervalSeconds));
        Dictionary<string, bool>? reconciledSnapshot = null;

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                Dictionary<string, bool> snapshot;
                bool changed;
                using (await snapshotGate.EnterAsync(stoppingToken))
                {
                    snapshot = await ReadSnapshotAsync(stoppingToken);
                    changed = reconciledSnapshot is null || !SnapshotsEqual(reconciledSnapshot, snapshot);

                    if (changed) flags.Apply(snapshot);
                }

                if (changed)
                {
                    foreach (var role in subscriptions.TrackedRoles())
                        await ReconcileAsync(role, stoppingToken);

                    // Advance only after every tracked role has reconciled.
                    // A failure leaves the prior snapshot in place, so the
                    // next pass retries even though the flags were applied.
                    reconciledSnapshot = snapshot;
                    logger.LogInformation(
                        "Feature flag snapshot reconciled for {FeatureCount} features at {IntervalSeconds}s.",
                        snapshot.Count, intervalSeconds);
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                // The reconciled snapshot remains unchanged after a failure,
                // so the next pass retries reconciliation.
                logger.LogWarning(ex, "Feature flag snapshot polling failed; the next pass will retry.");
            }

            try
            {
                if (!await timer.WaitForNextTickAsync(stoppingToken)) break;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }

    private async Task<Dictionary<string, bool>> ReadSnapshotAsync(CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var rows = await db.FeatureSettings.AsNoTracking()
            .Where(setting => FeatureFlags.KnownKeys.Contains(setting.FeatureKey))
            .ToDictionaryAsync(setting => setting.FeatureKey, setting => setting.Enabled,
                StringComparer.OrdinalIgnoreCase, ct);

        // Build every key before returning. Missing rows retain the same
        // Features:{key}Enabled fallback used by FeatureFlags at startup.
        return FeatureFlags.KnownKeys.ToDictionary(
            key => key,
            key => rows.TryGetValue(key, out var enabled)
                ? enabled
                : FeatureFlags.Parse(configuration[$"Features:{key}Enabled"], fallback: false),
            StringComparer.OrdinalIgnoreCase);
    }

    private async Task ReconcileAsync(string role, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var reconciler = scope.ServiceProvider.GetRequiredService<RoleRealtimePermissionReconciler>();
        await reconciler.ReconcileAsync(role, ct);
    }

    private static bool SnapshotsEqual(
        IReadOnlyDictionary<string, bool> left,
        IReadOnlyDictionary<string, bool> right) =>
        left.Count == right.Count
        && right.All(pair => left.TryGetValue(pair.Key, out var value) && value == pair.Value);
}
