using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Tests;

public sealed class ScanConcurrencyTests
{
    [Fact]
    public async Task Reorder_requires_the_current_full_workspace_revision()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();

        var file = new RecordFile { Barcode = "RR-REVISION-1", FileNumber = "1", Subject = "Revision" };
        var first = new FileScanPage { Barcode = file.Barcode, FileName = "one.png", PageNo = 1, OrderIndex = 1 };
        var second = new FileScanPage { Barcode = file.Barcode, FileName = "two.png", PageNo = 2, OrderIndex = 2 };
        db.AddRange(file, first, second);
        await db.SaveChangesAsync();

        var studio = CreateStudio(db);
        var currentRevision = WorkspaceRevision([first, second]);
        var stale = await studio.ReorderAsync(file.Id,
            new ScanOrderInput([second.Id, first.Id], "stale"), CancellationToken.None);
        Assert.False(stale.IsSuccess);
        Assert.Equal("expectedWorkspaceRevision", stale.Errors[0].Field);
        Assert.Equal(new[] { first.Id, second.Id }, await db.ScanPages.OrderBy(page => page.OrderIndex)
            .Select(page => page.Id).ToArrayAsync());

        var saved = await studio.ReorderAsync(file.Id,
            new ScanOrderInput([second.Id, first.Id], currentRevision), CancellationToken.None);
        Assert.True(saved.IsSuccess, string.Join("; ", saved.Errors.Select(error => error.Message)));
        Assert.Equal(new[] { second.Id, first.Id }, saved.Value.Select(page => page.Id));
        Assert.NotEqual(currentRevision, saved.Value[0].WorkspaceRevision);
    }

    [Fact]
    public async Task Source_edit_rejects_a_stale_revision_before_reading_or_writing_bytes()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();

        var file = new RecordFile { Barcode = "RR-REVISION-2", FileNumber = "2", Subject = "Source" };
        var page = new FileScanPage
        {
            Barcode = file.Barcode,
            FileName = "source.png",
            PageNo = 1,
            StorageKey = "original-key",
            Sha256 = "original-hash",
        };
        db.AddRange(file, page);
        await db.SaveChangesAsync();

        var result = await CreateStudio(db).EnhanceAsync(page.Id,
            new ScanEnhanceInput("deskew", "stale"), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal("expectedSourceRevision", result.Errors[0].Field);
        Assert.Null((await db.ScanPages.SingleAsync()).ProcessedStorageKey);
    }

    private static ScanStudioService CreateStudio(AppDbContext db) => new(
        db, new NoopAudit(), new TestUser(), null!, null!, new PassthroughFileRefs(),
        NullLogger<ScanStudioService>.Instance);

    private static string WorkspaceRevision(IEnumerable<FileScanPage> pages)
    {
        var snapshot = string.Join(";", pages.OrderBy(page => page.OrderIndex).ThenBy(page => page.Id)
            .Select(page => $"{page.Id}:{page.OrderIndex}"));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(snapshot)));
    }

    private sealed class TestUser : ICurrentUserAccessor
    {
        public CurrentUser? User => new(1, "qa", "QA", "Supervisor", null);
        public string UserName => "qa";
        public string Role => "Supervisor";
        public string Ip => "127.0.0.1";
        public bool IsInRole(Role role) => role == RecordRoom.Api.Domain.Role.Supervisor;
    }

    private sealed class NoopAudit : IAuditWriter
    {
        public Task LogAsync(AppDbContext context, AuditAction action, string entity, string entityId,
            string before, string after, string summary, CancellationToken ct = default) => Task.CompletedTask;

        public Task<MovementEvent> RecordMovementAsync(AppDbContext context, MovementKind kind,
            RecordFile file, string from, string to, string detail, long? issueReceiptId = null,
            CancellationToken ct = default) => throw new NotSupportedException();

        public Task AnnounceAsync(string channel, string action, string? entityId, string summary) => Task.CompletedTask;
    }

    private sealed class PassthroughFileRefs : IFileRefs
    {
        public Task<Result<RecordFile>> FindAsync(string? text, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MapUploadDto[]> EnrichAsync(MapUploadDto[] rows, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<IssueDto[]> EnrichAsync(IssueDto[] rows, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<MovementDto[]> EnrichAsync(MovementDto[] rows, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<FileScanPageDto[]> EnrichAsync(FileScanPageDto[] rows, CancellationToken ct = default) => Task.FromResult(rows);
        public Task<Dictionary<int, string>> NumbersByIdAsync(IEnumerable<int> ids, CancellationToken ct = default) => throw new NotSupportedException();
    }
}
