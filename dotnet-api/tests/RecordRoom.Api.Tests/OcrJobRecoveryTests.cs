using Hangfire;
using Hangfire.Common;
using Hangfire.States;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;
using RecordRoom.Api.Infrastructure.Ocr;

namespace RecordRoom.Api.Tests;

public sealed class OcrJobRecoveryTests
{
    private sealed class RecordingJobClient : IBackgroundJobClient
    {
        public List<Job> Jobs { get; } = [];

        public string Create(Job job, IState state)
        {
            Jobs.Add(job);
            return Jobs.Count.ToString();
        }

        public bool ChangeState(string jobId, IState state, string? expectedState) => true;
    }

    private sealed class UnusedOcrEngineSelector : IOcrEngineSelector
    {
        public Task<IOcrEngine> GetAsync(CancellationToken ct = default) =>
            Task.FromException<IOcrEngine>(new InvalidOperationException(
                "The scan recovery fixture does not run OCR extraction."));
    }

    private sealed class Harness : IAsyncDisposable
    {
        private readonly SqliteConnection connection = new("Data Source=:memory:");
        private readonly ServiceProvider provider;
        public AppDbContext Db { get; }
        public RecordingJobClient Queue { get; } = new();
        public ScanProcessingJobs Worker { get; }

        public Harness()
        {
            connection.Open();
            Db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
            Db.Database.EnsureCreated();
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Ocr:JobStaleMinutes"] = "2",
                ["Ocr:JobDispatchRetryMinutes"] = "2",
            }).Build();
            provider = new ServiceCollection()
                .AddSingleton(Db)
                .AddSingleton<IBackgroundJobClient>(Queue)
                .AddSingleton<IConfiguration>(configuration)
                .AddSingleton<IOcrEngineSelector, UnusedOcrEngineSelector>()
                .BuildServiceProvider();
            Worker = new ScanProcessingJobs(provider, NullLogger<ScanProcessingJobs>.Instance);
        }

        public async ValueTask DisposeAsync()
        {
            await provider.DisposeAsync();
            await Db.DisposeAsync();
            await connection.DisposeAsync();
        }
    }

    [Fact]
    public async Task Attachment_recovery_dispatches_attempt_two_once_and_fails_stale_attempt_three()
    {
        await using var h = new Harness();
        var file = NewFile();
        h.Db.Files.Add(file);
        await h.Db.SaveChangesAsync();
        var firstDocument = NewDocument(file.Id, 1);
        var secondDocument = NewDocument(file.Id, 2);
        h.Db.FileDocuments.AddRange(firstDocument, secondDocument);
        await h.Db.SaveChangesAsync();

        var now = DateTime.UtcNow;
        var resumable = NewAttachmentJob(file.Id, firstDocument.Id, 2, now);
        var exhausted = NewAttachmentJob(file.Id, secondDocument.Id, 3, now);
        h.Db.DocumentOcrJobs.AddRange(resumable, exhausted);
        await h.Db.SaveChangesAsync();

        await h.Worker.ReconcileAttachmentOcrJobsAsync();
        h.Db.ChangeTracker.Clear();
        Assert.Single(h.Queue.Jobs);
        var resumed = await h.Db.DocumentOcrJobs.SingleAsync(job => job.Id == resumable.Id);
        Assert.NotNull(resumed.LastEnqueuedAt);
        Assert.True(resumed.LastEnqueuedAt > now);

        await h.Worker.ReconcileAttachmentOcrJobsAsync();
        h.Db.ChangeTracker.Clear();
        Assert.Single(h.Queue.Jobs);

        var failed = await h.Db.DocumentOcrJobs.SingleAsync(job => job.Id == exhausted.Id);
        Assert.Equal("Failed", failed.Status);
        Assert.Equal("interrupted_attempts_exhausted", failed.FailureCode);
        Assert.NotNull(failed.FinishedAt);
    }

    [Fact]
    public async Task Scan_recovery_dispatches_attempt_two_once_and_fails_stale_attempt_three()
    {
        await using var h = new Harness();
        var file = NewFile();
        h.Db.Files.Add(file);
        await h.Db.SaveChangesAsync();
        var firstPage = NewScan(file.Barcode, 1);
        var secondPage = NewScan(file.Barcode, 2);
        h.Db.ScanPages.AddRange(firstPage, secondPage);
        await h.Db.SaveChangesAsync();

        var now = DateTime.UtcNow;
        var resumable = NewScanJob(firstPage.Id, 2, now);
        var exhausted = NewScanJob(secondPage.Id, 3, now);
        h.Db.ScanOcrJobs.AddRange(resumable, exhausted);
        await h.Db.SaveChangesAsync();

        await h.Worker.ReconcileScanOcrJobsAsync();
        h.Db.ChangeTracker.Clear();
        Assert.Single(h.Queue.Jobs);
        var resumed = await h.Db.ScanOcrJobs.SingleAsync(job => job.Id == resumable.Id);
        Assert.NotNull(resumed.LastEnqueuedAt);
        Assert.True(resumed.LastEnqueuedAt > now);

        await h.Worker.ReconcileScanOcrJobsAsync();
        h.Db.ChangeTracker.Clear();
        Assert.Single(h.Queue.Jobs);

        var failed = await h.Db.ScanOcrJobs.SingleAsync(job => job.Id == exhausted.Id);
        Assert.Equal("Failed", failed.Status);
        Assert.Equal("interrupted_attempts_exhausted", failed.FailureCode);
        Assert.NotNull(failed.FinishedAt);
    }

    private static RecordFile NewFile() => new()
    {
        Barcode = "OCR-RECOVERY-1",
        FileNumber = "OCR-RECOVERY-1",
        Subject = "OCR recovery fixture",
        CreatedBy = "test",
        UpdatedBy = "test",
    };

    private static RecordFileDocument NewDocument(int fileId, int version) => new()
    {
        RecordFileId = fileId,
        Version = version,
        OriginalFileName = $"page-{version}.pdf",
        StorageKey = Guid.NewGuid().ToString("N"),
        ContentType = "application/pdf",
        SizeBytes = 1,
        Sha256 = new string('a', 64),
        UploadedBy = "test",
    };

    private static DocumentOcrJob NewAttachmentJob(int fileId, long documentId, int attempts, DateTime now) => new()
    {
        Id = Guid.NewGuid(),
        RecordFileId = fileId,
        DocumentId = documentId,
        SourceVersion = 1,
        Status = "Running",
        Stage = "Processing",
        RequestedAt = now.AddHours(-1),
        HeartbeatAt = now.AddMinutes(-10),
        LastEnqueuedAt = now.AddMinutes(-10),
        AttemptCount = attempts,
    };

    private static FileScanPage NewScan(string barcode, int pageNo) => new()
    {
        Barcode = barcode,
        FileName = $"scan-{pageNo}.png",
        PageNo = pageNo,
        Status = PageStatus.PendingReview,
        StorageKey = Guid.NewGuid().ToString("N"),
        ContentType = "image/png",
    };

    private static ScanOcrJob NewScanJob(long scanId, int attempts, DateTime now) => new()
    {
        Id = Guid.NewGuid(),
        ScanId = scanId,
        SourceRevision = Guid.NewGuid().ToString("N"),
        SourceVariant = "original",
        SourceStorageKey = Guid.NewGuid().ToString("N"),
        Engine = "tesseract",
        Languages = "eng",
        Model = "tesseract-local",
        Status = "Running",
        Stage = "Recognizing",
        RequestedAt = now.AddHours(-1),
        HeartbeatAt = now.AddMinutes(-10),
        LastEnqueuedAt = now.AddMinutes(-10),
        AttemptCount = attempts,
    };
}
