using RecordRoom.Api.Application.Services;

namespace RecordRoom.Api.Infrastructure.Jobs;

/// <summary>
/// Reclaims abandoned upload temp files during a long-running API lifetime, not
/// only on process startup. The store checks age and exclusive access before it
/// removes any candidate.
/// </summary>
public sealed class PendingDocumentWriteCleanupService(
    IPrivateDocumentStore documentStore,
    ILogger<PendingDocumentWriteCleanupService> logger) : BackgroundService
{
    private static readonly TimeSpan SweepInterval = TimeSpan.FromMinutes(15);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(SweepInterval);
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    var removed = documentStore.CleanupAbandonedPendingWrites();
                    if (removed > 0)
                        logger.LogInformation("Removed {Count} abandoned document write(s) from {RootPath}.",
                            removed, documentStore.RootPath);
                }
                catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
                {
                    // Keep the API available and retry on the next sweep. Store
                    // cleanup is deliberately best-effort; published blobs are
                    // not candidates for this operation.
                    logger.LogWarning(ex, "Could not clean abandoned document writes under {RootPath}.",
                        documentStore.RootPath);
                }
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal host shutdown.
        }
    }
}
