namespace RecordRoom.Api.Infrastructure.Features;

/// <summary>Serializes local feature-setting writes with snapshot reads and applies.</summary>
public sealed class FeatureFlagSnapshotGate
{
    private readonly SemaphoreSlim semaphore = new(1, 1);

    public async ValueTask<IDisposable> EnterAsync(CancellationToken ct = default)
    {
        await semaphore.WaitAsync(ct);
        return new Lease(semaphore);
    }

    private sealed class Lease(SemaphoreSlim semaphore) : IDisposable
    {
        private SemaphoreSlim? held = semaphore;

        public void Dispose() => Interlocked.Exchange(ref held, null)?.Release();
    }
}
