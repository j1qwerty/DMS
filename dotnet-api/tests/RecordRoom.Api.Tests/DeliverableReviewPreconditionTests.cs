using System.Reflection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Api.Controllers;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Tests;

public sealed class DeliverableReviewPreconditionTests
{
    [Fact]
    public async Task ReviewRejectsStaleStatusAfterAnotherDecisionWins()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options;
        await using var db = new AppDbContext(options);
        await db.Database.EnsureCreatedAsync();

        var file = new RecordFile
        {
            Barcode = "RF-REVIEW-RACE",
            FileNumber = "RR-REVIEW-RACE",
            Subject = "Review race fixture",
        };
        var derivative = new DocumentDerivative
        {
            Barcode = file.Barcode,
            FileName = "review-race.pdf",
            CreatedBy = "tester",
            Status = "Pending approval",
        };
        db.Files.Add(file);
        db.Derivatives.Add(derivative);
        await db.SaveChangesAsync();

        var proxy = DispatchProxy.Create<IScanStudioService, ReviewStudioProxy>();
        var studioProxy = (ReviewStudioProxy)(object)proxy;
        studioProxy.Db = db;
        var controller = new DeliverablesController(proxy, db);

        var winner = await controller.Review(
            0, derivative.Id, new DeliverableReviewInput("Approved", ExpectedStatus: "Pending approval"),
            CancellationToken.None);
        Assert.Equal(200, Assert.IsAssignableFrom<IStatusCodeHttpResult>(winner).StatusCode);
        Assert.Equal("Approved", (await db.Derivatives.SingleAsync()).Status);

        var stale = await controller.Review(
            0, derivative.Id, new DeliverableReviewInput("Rejected", "stale decision", "Pending approval"),
            CancellationToken.None);

        Assert.Equal(409, Assert.IsAssignableFrom<IStatusCodeHttpResult>(stale).StatusCode);
        Assert.Equal(1, studioProxy.ReviewCalls);
        Assert.Equal("Approved", (await db.Derivatives.SingleAsync()).Status);
    }

    [Fact]
    public async Task ReviewRequiresTheStatusSeenByTheReviewer()
    {
        await using var connection = new SqliteConnection("Data Source=:memory:");
        await connection.OpenAsync();
        var options = new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options;
        await using var db = new AppDbContext(options);
        await db.Database.EnsureCreatedAsync();

        var proxy = DispatchProxy.Create<IScanStudioService, ReviewStudioProxy>();
        var studioProxy = (ReviewStudioProxy)(object)proxy;
        studioProxy.Db = db;
        var controller = new DeliverablesController(proxy, db);

        var missing = await controller.Review(
            0, 1, new DeliverableReviewInput("Approved"), CancellationToken.None);

        Assert.Equal(400, Assert.IsAssignableFrom<IStatusCodeHttpResult>(missing).StatusCode);
        Assert.Equal(0, studioProxy.ReviewCalls);
    }

    public class ReviewStudioProxy : DispatchProxy
    {
        public AppDbContext Db { get; set; } = null!;
        public int ReviewCalls { get; private set; }

        protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
        {
            if (targetMethod?.Name != nameof(IScanStudioService.ReviewPdfAsync))
                throw new NotSupportedException($"Unexpected studio call: {targetMethod?.Name}");

            return ReviewAsync((long)args![0]!, (DeliverableReviewInput)args[1]!, (CancellationToken)args[2]!);
        }

        private async Task<Result<DocumentDerivativeDto>> ReviewAsync(
            long derivativeId, DeliverableReviewInput input, CancellationToken ct)
        {
            ReviewCalls++;
            var row = await Db.Derivatives.SingleAsync(d => d.Id == derivativeId, ct);
            row.Status = input.Decision;
            row.ReviewedBy = "reviewer";
            row.ReviewedAt = DateTime.UtcNow;
            await Db.SaveChangesAsync(ct);

            var file = await Db.Files.SingleAsync(f => f.Barcode == row.Barcode, ct);
            return Result<DocumentDerivativeDto>.Ok(new(
                row.Id, file.Id, file.Barcode, row.Kind, row.FileName, row.SizeBytes, row.Sha256,
                row.PageCount, row.SourceVersions, row.IncludesOcrText, row.CreatedAt, row.CreatedBy,
                file.FileNumber, row.Status, row.ReviewedBy, row.ReviewedAt, row.ReviewNote));
        }
    }
}
