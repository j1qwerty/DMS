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
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Tests;

public sealed class LocationConcurrencyTests
{
    [Fact]
    public async Task RelocationAndShelfDeactivationRespectEitherSerializedOrder()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options;
        await using var db = new AppDbContext(options);
        await db.Database.EnsureCreatedAsync();

        var room = new Room { Code = "RM-901", Name = "Concurrency room" };
        var section = new Section { Room = room, Code = "SEC-QA", Name = "QA section" };
        var unit = new StorageUnit
        {
            Room = room,
            Section = section,
            Barcode = "ALM-QA",
            Code = "ALM-QA",
            Name = "QA almirah",
        };
        var occupiedShelf = new Shelf
        {
            StorageUnit = unit,
            Barcode = "SH-QA-1",
            Code = "SH-QA-1",
            Name = "Occupied shelf",
        };
        var emptyShelf = new Shelf
        {
            StorageUnit = unit,
            Barcode = "SH-QA-2",
            Code = "SH-QA-2",
            Name = "Empty shelf",
            PositionOrder = 1,
        };
        var file = new RecordFile
        {
            Barcode = "RF-LOCATION-RACE",
            FileNumber = "RR-LOCATION-RACE",
            Subject = "Location race fixture",
        };
        db.AddRange(room, section, unit, occupiedShelf, emptyShelf, file);
        await db.SaveChangesAsync();

        var audit = new TestAuditWriter();
        var current = new TestCurrentUser();
        var flags = new FeatureFlags(new ConfigurationBuilder().Build());
        var files = new FilesService(db, audit, current, null!, flags, new ConfigurationBuilder().Build(),
            NullLogger<FilesService>.Instance);
        var locations = new LocationsService(db, audit, current, flags);

        // Relocation wins the shared lock first. The later deactivation sees
        // the committed file and refuses to orphan it on an inactive shelf.
        var moved = await files.RelocateAsync(file.Id, new RelocateInput(occupiedShelf.Id, 1, "QA"), CancellationToken.None);
        Assert.True(moved.IsSuccess, string.Join("; ", moved.Errors.Select(error => error.Message)));
        var refuseOccupied = await locations.UpdateShelfAsync(occupiedShelf.Id,
            new ShelfInput(occupiedShelf.Code, occupiedShelf.Name, occupiedShelf.Barcode, Status: "Inactive"),
            CancellationToken.None);
        Assert.False(refuseOccupied.IsSuccess);
        Assert.Equal("status", refuseOccupied.Errors[0].Field);
        Assert.Equal(StorageStatus.Active, (await db.Shelves.SingleAsync(s => s.Id == occupiedShelf.Id)).Status);
        Assert.Equal(occupiedShelf.Id, (await db.Files.SingleAsync(f => f.Id == file.Id)).ShelfId);

        var refuseUnit = await locations.UpdateAlmirahAsync(unit.Id,
            new AlmirahInput(string.Empty, string.Empty, Status: "Inactive"), CancellationToken.None);
        Assert.False(refuseUnit.IsSuccess);
        Assert.Equal("status", refuseUnit.Errors[0].Field);
        var savedUnit = await db.StorageUnits.SingleAsync(u => u.Id == unit.Id);
        Assert.Equal(StorageStatus.Active, savedUnit.Status);
        Assert.Equal(unit.Code, savedUnit.Code);
        Assert.Equal(unit.X, savedUnit.X);

        var refuseRoom = await locations.UpdateRoomAsync(room.Id,
            new RoomInput(room.Name, Status: "Maintenance"), CancellationToken.None);
        Assert.False(refuseRoom.IsSuccess);
        Assert.Equal("status", refuseRoom.Errors[0].Field);
        Assert.Equal(RoomStatus.Operational, (await db.Rooms.SingleAsync(r => r.Id == room.Id)).Status);

        // Deactivation wins first on a separate empty shelf. A later relocation
        // reads the locked, current status and refuses the destination.
        var deactivateEmpty = await locations.UpdateShelfAsync(emptyShelf.Id,
            new ShelfInput(emptyShelf.Code, emptyShelf.Name, emptyShelf.Barcode, Status: "Inactive"),
            CancellationToken.None);
        Assert.True(deactivateEmpty.IsSuccess, string.Join("; ", deactivateEmpty.Errors.Select(error => error.Message)));
        var refuseInactive = await files.RelocateAsync(
            file.Id, new RelocateInput(emptyShelf.Id, 2, "QA"), CancellationToken.None);
        Assert.False(refuseInactive.IsSuccess);
        Assert.Equal("shelfId", refuseInactive.Errors[0].Field);
        Assert.Equal(occupiedShelf.Id, (await db.Files.SingleAsync(f => f.Id == file.Id)).ShelfId);
    }

    [Fact]
    public async Task RelocationRejectsActiveShelfUnderInactiveAncestors()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options;
        await using var db = new AppDbContext(options);
        await db.Database.EnsureCreatedAsync();

        var room = new Room { Code = "RM-902", Name = "Inactive ancestry room" };
        var section = new Section
        {
            Room = room,
            Code = "SEC-QA2",
            Name = "Inactive section",
            Status = StorageStatus.Inactive,
        };
        var unit = new StorageUnit
        {
            Room = room,
            Section = section,
            Barcode = "ALM-QA2",
            Code = "ALM-QA2",
            Name = "Almirah",
        };
        var shelf = new Shelf
        {
            StorageUnit = unit,
            Barcode = "SH-QA-3",
            Code = "SH-QA-3",
            Name = "Active child shelf",
        };
        var file = new RecordFile
        {
            Barcode = "RF-LOCATION-PARENT",
            FileNumber = "RR-LOCATION-PARENT",
            Subject = "Inactive ancestor fixture",
        };
        db.AddRange(room, section, unit, shelf, file);
        await db.SaveChangesAsync();

        var files = new FilesService(db, new TestAuditWriter(), new TestCurrentUser(), null!,
            new FeatureFlags(new ConfigurationBuilder().Build()), new ConfigurationBuilder().Build(),
            NullLogger<FilesService>.Instance);

        var result = await files.RelocateAsync(file.Id, new RelocateInput(shelf.Id, 1, "QA"), CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal("shelfId", result.Errors[0].Field);
        Assert.Null((await db.Files.SingleAsync(f => f.Id == file.Id)).ShelfId);
    }

    private sealed class TestCurrentUser : ICurrentUserAccessor
    {
        public CurrentUser? User => new(1, "qa", "Location QA", "Admin", null);
        public string UserName => "qa";
        public string Role => "Admin";
        public string Ip => "127.0.0.1";
        public bool IsInRole(Role role) => role == RecordRoom.Api.Domain.Role.Admin;
    }

    private sealed class TestAuditWriter : IAuditWriter
    {
        public Task LogAsync(
            AppDbContext context, AuditAction action, string entity, string entityId,
            string before, string after, string summary, CancellationToken ct = default) => Task.CompletedTask;

        public Task<MovementEvent> RecordMovementAsync(
            AppDbContext context, MovementKind kind, RecordFile recordFile, string from, string to,
            string detail, long? issueReceiptId = null, CancellationToken ct = default) =>
            Task.FromResult(new MovementEvent
            {
                Kind = kind,
                RecordFileId = recordFile.Id,
                Barcode = recordFile.Barcode,
                Subject = recordFile.Subject,
                From = from,
                To = to,
                Actor = "qa",
                Detail = detail,
                IssueReceiptId = issueReceiptId,
            });

        public Task AnnounceAsync(string channel, string action, string? entityId, string summary) =>
            Task.CompletedTask;
    }
}
