namespace RecordRoom.Api.Application.Services;

/// <summary>
/// Process-local guard for Studio PDF composition. A build may retain up to 192 MiB
/// of source bytes plus QuestPDF working/output buffers, so only one build is admitted
/// at a time by default. Competing callers are rejected instead of accumulating in a
/// potentially unbounded wait queue.
/// </summary>
public sealed class StudioPdfBuildConcurrencyGate
{
    private readonly SemaphoreSlim semaphore = new(1, 1);

    /// <summary>Returns a disposable permit, or null when another build is active.</summary>
    public IDisposable? TryEnter()
    {
        if (!semaphore.Wait(0)) return null;
        return new Permit(semaphore);
    }

    private sealed class Permit(SemaphoreSlim semaphore) : IDisposable
    {
        private int disposed;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref disposed, 1) == 0)
                semaphore.Release();
        }
    }
}
