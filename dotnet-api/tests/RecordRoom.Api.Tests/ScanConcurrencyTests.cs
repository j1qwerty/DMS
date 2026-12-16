using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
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
    public async Task Adding_a_scan_page_appends_membership_and_allocates_the_next_version()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();

        var file = new RecordFile { Barcode = "RR-ADD-1", FileNumber = "1", Subject = "Add page" };
        var first = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "one.png", PageNo = 1, Version = 1, OrderIndex = 1,
        };
        db.AddRange(file, first);
        await db.SaveChangesAsync();

        var service = CreateFileScans(db);
        var added = await service.AddAsync(file.Id, new ScanAddInput("two.png", 1, "A4"), CancellationToken.None);

        Assert.True(added.IsSuccess, string.Join("; ", added.Errors.Select(error => error.Message)));
        Assert.Equal(2, added.Value.Version);
        Assert.Equal(2, added.Value.OrderIndex);
        Assert.Equal(new[] { 1, 2 }, await db.ScanPages.OrderBy(page => page.OrderIndex)
            .Select(page => page.Version).ToArrayAsync());
    }

    [Fact]
    public async Task Reorder_ignores_status_only_changes_and_requires_the_current_order_revision()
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
        var currentRevision = OrderRevision([first, second]);
        var stale = await studio.ReorderAsync(file.Id,
            new ScanOrderInput([second.Id, first.Id], "stale"), CancellationToken.None);
        Assert.False(stale.IsSuccess);
        Assert.Equal("expectedOrderRevision", stale.Errors[0].Field);
        Assert.Equal(new[] { first.Id, second.Id }, await db.ScanPages.OrderBy(page => page.OrderIndex)
            .Select(page => page.Id).ToArrayAsync());

        first.Status = PageStatus.Processing;
        await db.SaveChangesAsync();
        var saved = await studio.ReorderAsync(file.Id,
            new ScanOrderInput([second.Id, first.Id], currentRevision), CancellationToken.None);
        Assert.True(saved.IsSuccess, string.Join("; ", saved.Errors.Select(error => error.Message)));
        Assert.Equal(new[] { second.Id, first.Id }, saved.Value.Select(page => page.Id));
        Assert.NotEqual(currentRevision, saved.Value[0].OrderRevision);
        Assert.Equal(saved.Value[0].OrderRevision, saved.Value[1].OrderRevision);

        var staleOrder = await studio.ReorderAsync(file.Id,
            new ScanOrderInput([first.Id, second.Id], currentRevision), CancellationToken.None);
        Assert.False(staleOrder.IsSuccess);
        Assert.Equal("expectedOrderRevision", staleOrder.Errors[0].Field);

        var third = new FileScanPage { Barcode = file.Barcode, FileName = "three.png", PageNo = 3, OrderIndex = 3 };
        db.Add(third);
        await db.SaveChangesAsync();
        var staleMembership = await studio.ReorderAsync(file.Id,
            new ScanOrderInput([second.Id, first.Id, third.Id], saved.Value[0].OrderRevision), CancellationToken.None);
        Assert.False(staleMembership.IsSuccess);
        Assert.Equal("expectedOrderRevision", staleMembership.Errors[0].Field);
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

    [Fact]
    public async Task Source_edit_cannot_change_an_approved_scan()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();

        var file = new RecordFile { Barcode = "RR-REVISION-3", FileNumber = "3", Subject = "Approved source" };
        var page = new FileScanPage
        {
            Barcode = file.Barcode,
            FileName = "approved.png",
            PageNo = 1,
            Status = PageStatus.Approved,
            StorageKey = "original-key",
            Sha256 = "original-hash",
        };
        db.AddRange(file, page);
        await db.SaveChangesAsync();

        var expectedSourceRevision = Convert.ToHexString(SHA256.HashData(
            Encoding.UTF8.GetBytes($"{page.Sha256}|{page.StorageKey}|{page.ProcessedStorageKey}")));
        var result = await CreateStudio(db).EnhanceAsync(page.Id,
            new ScanEnhanceInput("deskew", expectedSourceRevision), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal("expectedSourceRevision", result.Errors[0].Field);
        Assert.Contains("Approved scans cannot be edited", result.Errors[0].Message);
        Assert.Equal(PageStatus.Approved, (await db.ScanPages.SingleAsync()).Status);
        Assert.Null((await db.ScanPages.SingleAsync()).ProcessedStorageKey);
    }

    private static ScanStudioService CreateStudio(AppDbContext db) => new(
        db, new NoopAudit(), new TestUser(), null!, null!, new PassthroughFileRefs(),
        new StudioPdfBuildConcurrencyGate(), NullLogger<ScanStudioService>.Instance);

    private static FileScansService CreateFileScans(AppDbContext db) => new(
        db, new NoopAudit(), new TestUser(), null!, new PassthroughFileRefs(),
        new ConfigurationBuilder().Build(), NullLogger<FileScansService>.Instance, null!);

    private static string OrderRevision(IEnumerable<FileScanPage> pages)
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
