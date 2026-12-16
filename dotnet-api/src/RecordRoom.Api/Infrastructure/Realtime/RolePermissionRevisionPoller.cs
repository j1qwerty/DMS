using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>
/// Durable fallback for Redis Pub/Sub: each API node compares the small set of
/// known role revisions and reloads changed roles into its local cache/session
/// registry. Polling is sequential, so a slow database or reconciliation can
/// never create overlapping passes.
/// </summary>
public sealed class RolePermissionRevisionPoller(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    ILogger<RolePermissionRevisionPoller> logger) : BackgroundService
{
    private const int DefaultPollIntervalSeconds = 5;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var intervalSeconds = Math.Clamp(
            configuration.GetValue("Permissions:RevisionPollIntervalSeconds", DefaultPollIntervalSeconds),
            1,
            300);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(intervalSeconds));
        var observed = new Dictionary<string, long>(StringComparer.Ordinal);
        var initialized = false;

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var current = await ReadRevisionsAsync(stoppingToken);
                if (!initialized)
                {
                    // Snapshot first, then reconcile every role. A concurrent
                    // write either appears in this snapshot and is reflected by
                    // the authoritative reload, or advances beyond it and is
                    // picked up by the next pass.
                    foreach (var role in PermissionService.Roles)
                        await ReconcileAsync(role, stoppingToken);
                    observed = current;
                    initialized = true;
                    logger.LogInformation(
                        "Role permission revision polling initialized for {RoleCount} roles at {IntervalSeconds}s.",
                        PermissionService.Roles.Length,
                        intervalSeconds);
                }
                else
                {
                    foreach (var role in PermissionService.Roles)
                    {
                        if (!current.TryGetValue(role, out var revision))
                            throw new InvalidOperationException($"Missing permission revision row for role {role}.");

                        if (observed.TryGetValue(role, out var previous) && previous == revision) continue;

                        await ReconcileAsync(role, stoppingToken);
                        observed[role] = revision;
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Role permission revision polling failed; the next pass will retry.");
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

    private async Task<Dictionary<string, long>> ReadRevisionsAsync(CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var rows = await db.RolePermissionRevisions.AsNoTracking()
            .Where(item => PermissionService.Roles.Contains(item.Role))
            .Select(item => new { item.Role, item.Revision })
            .ToListAsync(ct);

        var revisions = rows.ToDictionary(row => row.Role, row => row.Revision, StringComparer.Ordinal);
        if (PermissionService.Roles.Any(role => !revisions.ContainsKey(role)))
            throw new InvalidOperationException("Role permission revision rows are incomplete; apply database migrations.");
        return revisions;
    }

    private async Task ReconcileAsync(string role, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var reconciler = scope.ServiceProvider.GetRequiredService<RoleRealtimePermissionReconciler>();
        await reconciler.ReconcileAsync(role, ct);
    }
}
