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
        Assert.Equal($"#{approved.Id}:v1", build.Value.SourceVersions);
        Assert.Equal(PageStatus.PendingReview,
            (await h.Db.ScanPages.SingleAsync(page => page.Id == pending.Id)).Status);
        await using var pdf = await h.Store.OpenReadAsync(
            (await h.Db.Derivatives.SingleAsync()).StorageKey!, CancellationToken.None);
        Assert.NotNull(pdf);
        var header = new byte[4];
        Assert.Equal(4, await pdf!.ReadAsync(header));
        Assert.Equal("%PDF", System.Text.Encoding.ASCII.GetString(header));
    }

    private sealed class Harness : IDisposable
    {
        private readonly SqliteConnection connection = new("DataSource=:memory:");
        private readonly string root = Path.Combine(Path.GetTempPath(), "rr-studio-build-" + Guid.NewGuid().ToString("N"));
        public AppDbContext Db { get; }
        public PrivateDocumentStore Store { get; }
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
            Studio = new ScanStudioService(Db, audit, user, Store, null!, null!, NullLogger<ScanStudioService>.Instance);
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
