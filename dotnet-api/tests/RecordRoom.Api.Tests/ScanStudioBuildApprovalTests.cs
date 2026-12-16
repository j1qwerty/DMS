using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Tests;

public sealed class ScanStudioBuildApprovalTests
{
    private static readonly byte[] Png = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    [Fact]
    public async Task Build_requires_approved_sources_and_does_not_change_page_review_state()
    {
        using var h = new Harness();
        var file = new RecordFile { Barcode = "RR-BUILD-1", FileNumber = "1", Subject = "Build test" };
        h.Db.Files.Add(file);
        await h.Db.SaveChangesAsync();
        var pendingKey = await h.StorePngAsync("pending.png");
        var pending = new FileScanPage
        {
            Barcode = file.Barcode,
            FileName = "pending.png",
            PageNo = 1,
            Version = 1,
            OrderIndex = 1,
            Status = PageStatus.PendingReview,
            StorageKey = pendingKey,
            DocumentSize = "A4",
        };
        h.Db.ScanPages.Add(pending);
        await h.Db.SaveChangesAsync();

        var noApproved = await h.Studio.BuildPdfAsync(
            file.Id, new DeliverablePdfInput(null), CancellationToken.None);

        Assert.False(noApproved.IsSuccess);
        Assert.Equal(PageStatus.PendingReview, (await h.Db.ScanPages.SingleAsync()).Status);
        Assert.Empty(await h.Db.Derivatives.ToListAsync());

        var approvedKey = await h.StorePngAsync("approved.png");
        var approved = new FileScanPage
        {
            Barcode = file.Barcode,
            FileName = "approved.png",
            PageNo = 2,
            Version = 1,
            OrderIndex = 2,
            Status = PageStatus.Approved,
            StorageKey = approvedKey,
            DocumentSize = "A4",
        };
        h.Db.ScanPages.Add(approved);
        await h.Db.SaveChangesAsync();

        var build = await h.Studio.BuildPdfAsync(
            file.Id, new DeliverablePdfInput(null), CancellationToken.None);

        Assert.True(build.IsSuccess, string.Join("; ", build.Errors.Select(error => error.Message)));
        Assert.Equal("Pending approval", build.Value.Status);
        Assert.Equal(1, build.Value.PageCount);
        Assert.Equal("Structured lineage v1; pages=1", build.Value.SourceVersions);
        Assert.Equal(PageStatus.PendingReview,
            (await h.Db.ScanPages.SingleAsync(page => page.Id == pending.Id)).Status);
        await using var pdf = await h.Store.OpenReadAsync(
            (await h.Db.Derivatives.SingleAsync()).StorageKey!, CancellationToken.None);
        Assert.NotNull(pdf);
        var header = new byte[4];
        Assert.Equal(4, await pdf!.ReadAsync(header));
        Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(header));
    }

    [Fact]
    public async Task Build_operation_replay_returns_original_and_rejects_changed_request_payload()
    {
        using var h = new Harness();
        var file = new RecordFile { Barcode = "RR-BUILD-REPLAY", FileNumber = "2", Subject = "Replay test" };
        h.Db.Files.Add(file);
        await h.Db.SaveChangesAsync();
        var scan = new FileScanPage
        {
            Barcode = file.Barcode,
            FileName = "approved.png",
            PageNo = 1,
            Version = 1,
            OrderIndex = 1,
            Status = PageStatus.Approved,
            StorageKey = await h.StorePngAsync("approved-replay.png"),
            DocumentSize = "A4",
        };
        h.Db.ScanPages.Add(scan);
        await h.Db.SaveChangesAsync();

        var operationId = Guid.NewGuid();
        var first = await h.Studio.BuildPdfAsync(file.Id,
            new DeliverablePdfInput(" final.pdf ", " first build ", operationId), CancellationToken.None);
        Assert.True(first.IsSuccess, string.Join("; ", first.Errors.Select(error => error.Message)));

        var changedSource = await h.Db.ScanPages.SingleAsync(page => page.Id == scan.Id);
        changedSource.OrderIndex = 3;
        changedSource.OcrText = "new source text";
        changedSource.OcrRevision = 1;
        await h.Db.SaveChangesAsync();

        var replay = await h.Studio.BuildPdfAsync(file.Id,
            new DeliverablePdfInput("final.pdf", "first build", operationId), CancellationToken.None);
        Assert.True(replay.IsSuccess, string.Join("; ", replay.Errors.Select(error => error.Message)));
        Assert.Equal(first.Value.Id, replay.Value.Id);
        Assert.Equal(first.Value.Sha256, replay.Value.Sha256);
        Assert.Equal(first.Value.Provenance?.Pages.Single().ScanId, replay.Value.Provenance?.Pages.Single().ScanId);
        Assert.Equal(first.Value.Provenance?.Pages.Single().SourceSha256,
            replay.Value.Provenance?.Pages.Single().SourceSha256);
        Assert.Equal("Pending approval", replay.Value.Status);
        Assert.Single(await h.Db.Derivatives.ToListAsync());

        var approved = await h.Studio.ReviewPdfAsync(first.Value.Id,
            new DeliverableReviewInput("Approved", null, "Pending approval"), CancellationToken.None);
        Assert.True(approved.IsSuccess);
        var reviewedReplay = await h.Studio.BuildPdfAsync(file.Id,
            new DeliverablePdfInput("final.pdf", "first build", operationId), CancellationToken.None);
        Assert.True(reviewedReplay.IsSuccess);
        Assert.Equal("Approved", reviewedReplay.Value.Status);

        var mismatched = await h.Studio.BuildPdfAsync(file.Id,
            new DeliverablePdfInput("different.pdf", "first build", operationId), CancellationToken.None);
        Assert.False(mismatched.IsSuccess);
        Assert.Contains(mismatched.Errors, error => error.Field == "operationId");
        Assert.Single(await h.Db.Derivatives.ToListAsync());
    }

    [Fact]
    public async Task Build_rejects_when_process_gate_is_busy_then_allows_retry_with_same_operation_id()
    {
        using var h = new Harness();
        var file = new RecordFile { Barcode = "RR-BUILD-GATE", FileNumber = "3", Subject = "Gate test" };
        h.Db.Files.Add(file);
        await h.Db.SaveChangesAsync();
        h.Db.ScanPages.Add(new FileScanPage
        {
            Barcode = file.Barcode,
            FileName = "approved.png",
            PageNo = 1,
            Version = 1,
            OrderIndex = 1,
            Status = PageStatus.Approved,
            StorageKey = await h.StorePngAsync("approved-gate.png"),
            DocumentSize = "A4",
        });
        await h.Db.SaveChangesAsync();

        var operationId = Guid.NewGuid();
        using (h.PdfBuildGate.TryEnter())
        {
            var rejected = await h.Studio.BuildPdfAsync(file.Id,
                new DeliverablePdfInput("gate.pdf", null, operationId), CancellationToken.None);

            Assert.False(rejected.IsSuccess);
            Assert.Contains(rejected.Errors, error => error.Field == "build");
            Assert.Empty(await h.Db.Derivatives.ToListAsync());
        }

        var retry = await h.Studio.BuildPdfAsync(file.Id,
            new DeliverablePdfInput("gate.pdf", null, operationId), CancellationToken.None);

        Assert.True(retry.IsSuccess, string.Join("; ", retry.Errors.Select(error => error.Message)));
        Assert.Single(await h.Db.Derivatives.ToListAsync());
    }

    private sealed class Harness : IDisposable
    {
        private readonly SqliteConnection connection = new("DataSource=:memory:");
        private readonly string root = Path.Combine(Path.GetTempPath(), "rr-studio-build-" + Guid.NewGuid().ToString("N"));
        public AppDbContext Db { get; }
        public PrivateDocumentStore Store { get; }
        public StudioPdfBuildConcurrencyGate PdfBuildGate { get; } = new();
        public ScanStudioService Studio { get; }

        public Harness()
        {
            connection.Open();
            Db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
            Db.Database.EnsureCreated();
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["FileStorage:RootPath"] = root,
            }).Build();
            Store = new PrivateDocumentStore(config, new TestEnvironment(root), NullLogger<PrivateDocumentStore>.Instance);
            var user = new TestUser();
            var audit = new AuditWriter(user, new NoopRealtime(), new MemoryCacheService(new MemoryCache(new MemoryCacheOptions())));
            Studio = new ScanStudioService(Db, audit, user, Store, null!, null!, PdfBuildGate,
                NullLogger<ScanStudioService>.Instance);
        }

        public async Task<string> StorePngAsync(string name)
        {
            var result = await Store.SaveBytesAsync(Png, name, "image/png");
            Assert.True(result.IsSuccess, string.Join("; ", result.Errors.Select(error => error.Message)));
            return result.Value.StorageKey;
        }

        public void Dispose()
        {
            Db.Dispose();
            connection.Dispose();
            try { Directory.Delete(root, recursive: true); } catch { }
        }
    }

    private sealed class TestUser : ICurrentUserAccessor
    {
        public CurrentUser? User => new(7, "reviewer", "Build Reviewer", "Supervisor", "EMP-7");
        public string UserName => "reviewer";
        public string Role => "Supervisor";
        public string Ip => "127.0.0.1";
        public bool IsInRole(RecordRoom.Api.Domain.Role role) =>
            role == RecordRoom.Api.Domain.Role.Supervisor;
    }

    private sealed class NoopRealtime : IRealtimePublisher
    {
        public Task PublishAsync(string channel, string action, string? entityId, string summary, string actor) =>
            Task.CompletedTask;
    }

    private sealed class TestEnvironment(string contentRoot) : IHostEnvironment
    {
        public string ApplicationName { get; set; } = "RecordRoom.Api.Tests";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
