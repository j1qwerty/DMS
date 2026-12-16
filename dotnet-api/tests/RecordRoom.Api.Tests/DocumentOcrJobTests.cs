using Hangfire;
using Hangfire.MemoryStorage;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using System.Text.Json;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;
using RecordRoom.Api.Infrastructure.Ocr;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Tests;

public sealed class DocumentOcrJobTests
{
    private sealed class TestUser : ICurrentUserAccessor
    {
        public CurrentUser? User => new(1, "ocr.test", "OCR Test", "Admin", "EMP-001");
        public string UserName => "ocr.test";
        public string Role => "Admin";
        public string Ip => "127.0.0.1";
        public bool IsInRole(Role role) => role == Domain.Role.Admin;
    }

    private sealed class NoopRealtime : IRealtimePublisher
    {
        public Task PublishAsync(string channel, string action, string? entityId, string summary, string actor) =>
            Task.CompletedTask;
    }

    private sealed class FakeEngine(bool fail = false) : IOcrEngine, IOcrEngineSelector
    {
        public int Calls { get; private set; }
        public Func<int, CancellationToken, Task>? BeforePage { get; set; }
        public string Name => OcrEngineNames.Paddle;
        public string Languages => "hin+eng";
        public bool IsAvailable => true;
        public OcrEngineStatus Describe() => new(true, true, null, [], "Job test engine.");
        public Task<IOcrEngine> GetAsync(CancellationToken ct = default) => Task.FromResult<IOcrEngine>(this);

        public async Task<string?> RunAsync(byte[] imageBytes, CancellationToken ct = default)
        {
            Calls++;
            if (BeforePage is not null) await BeforePage(Calls, ct);
            if (fail) throw new OcrEngineException("Synthetic OCR provider failure.");
            return "Recognized attachment page";
        }
    }

    private sealed class TestEnvironment(string contentRoot) : IHostEnvironment
    {
        public string ApplicationName { get; set; } = "RecordRoom.Api.Tests";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class Harness : IAsyncDisposable
    {
        private readonly SqliteConnection _connection = new("Data Source=:memory:");
        private readonly ServiceProvider _provider;
        public AppDbContext Db { get; }
        public PrivateDocumentStore Store { get; }
        public ScanProcessingJobs Worker { get; }
        public RecordFileDocumentsService Documents { get; }
        public int FileId { get; private set; }
        public long DocumentId { get; private set; }
        public string StorageKey { get; private set; } = string.Empty;
        public FakeEngine Engine { get; }
        private string Root { get; } = Path.Combine(Path.GetTempPath(), "rr-ocr-job-" + Guid.NewGuid().ToString("N"));

        private Harness(bool fail)
        {
            _connection.Open();
            Db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(_connection).Options);
            Db.Database.EnsureCreated();

            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["FileStorage:RootPath"] = Root,
                ["Ocr:Enabled"] = "true",
                ["Search:UseFullText"] = "false",
            }).Build();
            Store = new PrivateDocumentStore(configuration, new TestEnvironment(Root), NullLogger<PrivateDocumentStore>.Instance);
            var user = new TestUser();
            var audit = new AuditWriter(user, new NoopRealtime(),
                new MemoryCacheService(new Microsoft.Extensions.Caching.Memory.MemoryCache(
                    new Microsoft.Extensions.Caching.Memory.MemoryCacheOptions())));
            Engine = new FakeEngine(fail);
            var extractor = new OcrTextExtractor(Engine, configuration, NullLogger<OcrTextExtractor>.Instance);
            _provider = new ServiceCollection()
                .AddSingleton<AppDbContext>(Db)
                .AddSingleton<IPrivateDocumentStore>(Store)
                .AddSingleton<IAuditWriter>(audit)
                .AddSingleton(extractor)
                .AddSingleton<IConfiguration>(configuration)
                .BuildServiceProvider();
            Worker = new ScanProcessingJobs(_provider, NullLogger<ScanProcessingJobs>.Instance);
            Documents = new RecordFileDocumentsService(Db, Store, audit, user,
                NullLogger<RecordFileDocumentsService>.Instance, new BackgroundJobClient(new MemoryStorage()));
        }

        public static async Task<Harness> CreateAsync(bool fail = false, int pageCount = 1,
            bool unknownPageCount = false)
        {
            QuestPDF.Settings.License = LicenseType.Community;
            var harness = new Harness(fail);
            var file = new RecordFile
            {
                Barcode = "OCR-JOB-0001",
                FileNumber = "OCR-JOB-0001",
                Subject = "OCR job fixture",
                CreatedBy = "ocr.test",
                UpdatedBy = "ocr.test",
            };
            harness.Db.Files.Add(file);
            await harness.Db.SaveChangesAsync();
            harness.FileId = file.Id;

            var pdf = Document.Create(document =>
            {
                for (var index = 0; index < pageCount; index++)
                    document.Page(page =>
                    {
                        page.Size(PageSizes.A5);
                        page.Content().Text("English OCR job fixture");
                    });
            }).GeneratePdf();
            var stored = await harness.Store.SaveBytesAsync(pdf, "ocr-job.pdf", "application/pdf");
            Assert.True(stored.IsSuccess);
            harness.StorageKey = stored.Value.StorageKey;
            var row = new RecordFileDocument
            {
                RecordFileId = file.Id,
                Version = 1,
                OriginalFileName = stored.Value.OriginalFileName,
                StorageKey = stored.Value.StorageKey,
                ContentType = stored.Value.ContentType,
                SizeBytes = stored.Value.SizeBytes,
                Sha256 = stored.Value.Sha256,
                PageCount = unknownPageCount ? null : stored.Value.PageCount,
                UploadedBy = "ocr.test",
            };
            harness.Db.FileDocuments.Add(row);
            await harness.Db.SaveChangesAsync();
            harness.DocumentId = row.Id;
            return harness;
        }

        public async ValueTask DisposeAsync()
        {
            await _provider.DisposeAsync();
            await Db.DisposeAsync();
            await _connection.DisposeAsync();
            try { Directory.Delete(Root, recursive: true); } catch (DirectoryNotFoundException) { }
        }
    }

    [Fact]
    public async Task Attachment_correction_conflicts_without_overwriting_the_saved_blank()
    {
        await using var h = await Harness.CreateAsync(pageCount: 2);
        var initial = Assert.IsType<DocumentOcrSnapshotDto>(await h.Documents.GetOcrSnapshotAsync(h.FileId, h.DocumentId));
        Assert.Empty(initial.Pages);

        var saved = await h.Documents.SaveOcrPageAsync(h.FileId, h.DocumentId, 1, "", initial.Revision);
        Assert.True(saved.ValueOrThrow().Applied);
        var stale = await h.Documents.SaveOcrPageAsync(h.FileId, h.DocumentId, 1, "Another editor", initial.Revision);
        Assert.False(stale.ValueOrThrow().Applied);
        Assert.Equal(saved.Value.Revision, stale.Value.Revision);

        var after = Assert.IsType<DocumentOcrSnapshotDto>(await h.Documents.GetOcrSnapshotAsync(h.FileId, h.DocumentId));
        Assert.Equal("", after.Pages[1]);
        Assert.Equal(new[] { 1 }, after.CorrectedPages);
        var audit = Assert.Single(await h.Db.Audit.Where(entry => entry.Entity == "RecordFileDocument").ToListAsync());
        Assert.Contains("page=1", audit.After);
        Assert.Contains("characters=0", audit.After);
    }

    [Fact]
    public async Task Attachment_correction_checks_source_pdf_when_stored_page_count_is_unknown()
    {
        await using var known = await Harness.CreateAsync(pageCount: 2);
        var outsideKnownCount = await known.Documents.SaveOcrPageAsync(
            known.FileId, known.DocumentId, 3, "out of range", 0);
        Assert.False(outsideKnownCount.IsSuccess);
        Assert.Contains(outsideKnownCount.Errors, error => error.Field == "pageNo");

        await using var unknown = await Harness.CreateAsync(pageCount: 2, unknownPageCount: true);
        var inSourceRange = await unknown.Documents.SaveOcrPageAsync(
            unknown.FileId, unknown.DocumentId, 2, "page two", 0);
        Assert.True(inSourceRange.ValueOrThrow().Applied);

        var beyondSourceCount = await unknown.Documents.SaveOcrPageAsync(
            unknown.FileId, unknown.DocumentId, 3, "must not be saved", 1);
        Assert.False(beyondSourceCount.IsSuccess);
        Assert.Contains(beyondSourceCount.Errors, error => error.Field == "pageNo");

        var saved = await unknown.Documents.GetOcrSnapshotAsync(unknown.FileId, unknown.DocumentId);
        Assert.NotNull(saved);
        Assert.Equal(1, saved.Revision);
        Assert.Equal("page two", saved.Pages[2]);
        Assert.DoesNotContain(3, saved.Pages.Keys);
    }

    [Fact]
    public async Task Attachment_job_saves_pages_before_completion_and_preserves_manual_corrections()
    {
        await using var h = await Harness.CreateAsync(pageCount: 3);
        Assert.True((await h.Documents.SaveOcrPageAsync(
            h.FileId, h.DocumentId, 2, "Operator correction", 0)).ValueOrThrow().Applied);
        var paused = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        h.Engine.BeforePage = async (page, ct) =>
        {
            // The engine sees only pages sent for recognition, so the corrected
            // page 2 is skipped and the third PDF page is the second engine call.
            if (page != 2) return;
            paused.TrySetResult();
            await release.Task.WaitAsync(ct);
        };
        var queued = await h.Documents.QueueOcrJobAsync(h.FileId, h.DocumentId);
        var run = h.Worker.ReextractDocumentOcrJobAsync(h.DocumentId, queued.Value.Id);
        try
        {
            await paused.Task.WaitAsync(TimeSpan.FromSeconds(20));
            var status = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, queued.Value.Id);
            Assert.NotNull(status);
            Assert.Equal("Running", status.Status);
            Assert.Equal(2, status.PagesCompleted);
            Assert.Equal(1, status.PagesSucceeded);
            Assert.Equal(1, status.PagesSkippedCorrections);
            Assert.Equal(2, status.ResultRevision);
            var saved = await h.Documents.GetOcrAsync(h.FileId, h.DocumentId);
            Assert.Equal("Recognized attachment page", saved![1]);
            Assert.Equal("Operator correction", saved[2]);
            Assert.False(saved.ContainsKey(3));
        }
        finally
        {
            release.TrySetResult();
            await run;
        }

        var final = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, queued.Value.Id);
        Assert.NotNull(final);
        Assert.Equal("Completed", final.Status);
        Assert.Equal(3, final.PagesCompleted);
        Assert.Equal(2, final.PagesSucceeded);
        Assert.Equal(0, final.PagesBlank);
        Assert.Equal(0, final.PagesFailed);
        Assert.Equal(1, final.PagesSkippedCorrections);
        Assert.Equal(final.PagesCompleted,
            final.PagesSucceeded + final.PagesBlank + final.PagesFailed + final.PagesSkippedCorrections);
        var skipped = Assert.Single(final.PageOutcomes, outcome => outcome.Page == 2);
        Assert.Equal("skipped_correction", skipped.Outcome);
        Assert.Equal(2, h.Engine.Calls);

        var finalText = await h.Documents.GetOcrAsync(h.FileId, h.DocumentId);
        Assert.Equal("Operator correction", finalText![2]);
        Assert.Equal(new[] { 2 }, (await h.Documents.GetOcrSnapshotAsync(h.FileId, h.DocumentId))!.CorrectedPages);
        Assert.Equal("Recognized attachment page", finalText[3]);
    }

    [Fact]
    public async Task Attachment_job_deduplicates_while_active_and_persists_completed_lifecycle()
    {
        await using var h = await Harness.CreateAsync();
        var first = await h.Documents.QueueOcrJobAsync(h.FileId, h.DocumentId);
        var duplicate = await h.Documents.QueueOcrJobAsync(h.FileId, h.DocumentId);

        Assert.True(first.IsSuccess);
        Assert.True(duplicate.IsSuccess);
        Assert.Equal(first.Value.Id, duplicate.Value.Id);
        Assert.Equal("Queued", duplicate.Value.Status);
        Assert.Equal(1, await h.Db.DocumentOcrJobs.CountAsync());
        Assert.Equal(first.Value.Id,
            (await h.Documents.GetLatestOcrJobAsync(h.FileId, h.DocumentId))?.Id);
        Assert.Null(await h.Documents.GetOcrJobAsync(h.FileId + 1, h.DocumentId, first.Value.Id));

        await h.Worker.ReextractDocumentOcrJobAsync(h.DocumentId, first.Value.Id);
        h.Db.ChangeTracker.Clear();
        var completed = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, first.Value.Id);

        Assert.NotNull(completed);
        Assert.Equal("Completed", completed.Status);
        Assert.Equal("Completed", completed.Stage);
        Assert.NotNull(completed.StartedAt);
        Assert.NotNull(completed.FinishedAt);
        Assert.Equal(1, completed.TotalPages);
        Assert.Equal(1, completed.PagesCompleted);
        Assert.Equal(1, completed.ResultRevision);
        Assert.Null(completed.FailureCode);
        Assert.Equal(1, h.Engine.Calls);
    }

    [Fact]
    public async Task Interrupted_attachment_job_resumes_at_the_next_uncommitted_page()
    {
        await using var h = await Harness.CreateAsync(pageCount: 3);
        using var cancellation = new CancellationTokenSource();
        h.Engine.BeforePage = (page, ct) =>
        {
            if (page == 2) cancellation.Cancel();
            ct.ThrowIfCancellationRequested();
            return Task.CompletedTask;
        };
        var queued = await h.Documents.QueueOcrJobAsync(h.FileId, h.DocumentId);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            h.Worker.ReextractDocumentOcrJobAsync(h.DocumentId, queued.Value.Id, cancellation.Token));

        var interrupted = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, queued.Value.Id);
        Assert.NotNull(interrupted);
        Assert.Equal("Running", interrupted.Status);
        Assert.Equal(1, interrupted.PagesCompleted);

        await h.Worker.ReextractDocumentOcrJobAsync(h.DocumentId, queued.Value.Id);
        var recovered = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, queued.Value.Id);
        Assert.NotNull(recovered);
        Assert.Equal("Completed", recovered.Status);
        Assert.Equal(3, recovered.PagesCompleted);
        Assert.Equal(4, h.Engine.Calls);
    }

    [Fact]
    public async Task Attachment_job_reports_provider_failure_without_marking_it_completed()
    {
        await using var h = await Harness.CreateAsync(fail: true);
        var queued = await h.Documents.QueueOcrJobAsync(h.FileId, h.DocumentId);
        Assert.True(queued.IsSuccess);

        await h.Worker.ReextractDocumentOcrJobAsync(h.DocumentId, queued.Value.Id);
        h.Db.ChangeTracker.Clear();
        var failed = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, queued.Value.Id);

        Assert.NotNull(failed);
        Assert.Equal("Failed", failed.Status);
        Assert.Equal("ocr_failed", failed.FailureCode);
        Assert.NotNull(failed.FinishedAt);
        Assert.NotEqual("Completed", failed.Status);
    }

    [Fact]
    public async Task Attachment_job_reports_missing_source_as_a_safe_terminal_failure()
    {
        await using var h = await Harness.CreateAsync();
        var queued = await h.Documents.QueueOcrJobAsync(h.FileId, h.DocumentId);
        Assert.True(queued.IsSuccess);
        await h.Store.DeleteAsync(h.StorageKey);

        await h.Worker.ReextractDocumentOcrJobAsync(h.DocumentId, queued.Value.Id);
        h.Db.ChangeTracker.Clear();
        var failed = await h.Documents.GetOcrJobAsync(h.FileId, h.DocumentId, queued.Value.Id);

        Assert.NotNull(failed);
        Assert.Equal("Failed", failed.Status);
        Assert.Equal("source_missing", failed.FailureCode);
    }

    [Fact]
    public async Task Legacy_queued_and_rerun_jobs_do_not_acknowledge_missing_source_as_success()
    {
        await using var h = await Harness.CreateAsync();
        await h.Store.DeleteAsync(h.StorageKey);

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => h.Worker.ExtractDocumentOcrAsync(h.DocumentId));
        await Assert.ThrowsAsync<InvalidOperationException>(
            () => h.Worker.ReextractDocumentOcrAsync(h.DocumentId));

        var initialRetryPolicy = typeof(ScanProcessingJobs)
            .GetMethod(nameof(ScanProcessingJobs.ExtractDocumentOcrAsync))!
            .GetCustomAttributes(typeof(AutomaticRetryAttribute), inherit: true)
            .Cast<AutomaticRetryAttribute>().Single();
        var rerunRetryPolicy = typeof(ScanProcessingJobs)
            .GetMethod(nameof(ScanProcessingJobs.ReextractDocumentOcrAsync))!
            .GetCustomAttributes(typeof(AutomaticRetryAttribute), inherit: true)
            .Cast<AutomaticRetryAttribute>().Single();
        Assert.Equal(2, initialRetryPolicy.Attempts);
        Assert.Equal(2, rerunRetryPolicy.Attempts);
    }

    [Fact]
    public async Task Legacy_initial_processing_accepts_pages_intentionally_skipped_from_saved_text()
    {
        await using var h = await Harness.CreateAsync();
        var document = await h.Db.FileDocuments.SingleAsync(row => row.Id == h.DocumentId);
        document.OcrPagesJson = JsonSerializer.Serialize(new Dictionary<int, string>
        {
            [1] = "Operator saved correction",
        });
        await h.Db.SaveChangesAsync();

        await h.Worker.ExtractDocumentOcrAsync(h.DocumentId);

        var saved = await h.Documents.GetOcrAsync(h.FileId, h.DocumentId);
        Assert.Equal("Operator saved correction", saved![1]);
        Assert.Equal(0, h.Engine.Calls);
    }
}
