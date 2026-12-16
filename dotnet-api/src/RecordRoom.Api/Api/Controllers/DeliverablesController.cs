using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Data;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Api.Controllers;

/// <summary>
/// Generated PDF deliverables (§3.5, scope §1.2): the PDF built from a file's
/// approved scan pages, with header/footer, page numbers and — where OCR text
/// exists — an invisible text layer so the deliverable is searchable. The
/// derivative stays in the application as the reference copy while the PDF is
/// uploaded to e-office.
/// </summary>
[ApiController]
[Route("api/files/{fileId:int}/pdf")]
[Authorize]
[Produces("application/json")]
[Tags("Digitization")]
public class DeliverablesController(IScanStudioService studio, AppDbContext? db = null,
    IDocumentAccessAudit? accessAudit = null) : ControllerBase
{
    [Authorize(Policy = "perm:files.view")]
    [HttpGet]
    public async Task<IResult> List(int fileId, CancellationToken ct) =>
        Results.Ok(ApiResponse<DocumentDerivativeDto[]>.Ok(await studio.ListPdfsAsync(fileId, ct)));

    [Authorize(Policy = "perm:studio.use")]
    [HttpGet("preflight")]
    public async Task<IResult> Preflight(int fileId, CancellationToken ct) =>
        ApiResults.FromResult(await studio.PdfBuildPreflightAsync(fileId, ct));

    [Authorize(Policy = "perm:studio.use")]
    [HttpPost]
    public async Task<IResult> Build(int fileId, DeliverablePdfInput input, CancellationToken ct) =>
        ApiResults.FromResult(await studio.BuildPdfAsync(fileId, input, ct));

    /// <summary>
    /// Round 4: a freshly built PDF is "Pending approval"; a reviewer verifies
    /// the final composition here. Rejections require a reason and keep the
    /// build in the history for tracking.
    /// </summary>
    [Authorize(Policy = "perm:digitization.review")]
    [HttpPost("{derivativeId:long}/review")]
    [HttpPost("/api/derivatives/{derivativeId:long}/review")]
    public async Task<IResult> Review(
        int fileId, long derivativeId, DeliverableReviewInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedStatus))
            return Results.BadRequest(ApiResponse<DocumentDerivativeDto>.Fail(
                [new("The status shown when the review started is required.", "expectedStatus")]));

        // When routed with a positive fileId, verify the derivative belongs to it.
        if (fileId > 0 && db is null)
        {
            var list = await studio.ListPdfsAsync(fileId, ct);
            if (list.All(d => d.Id != derivativeId)) return Results.NotFound();
        }

        // API requests always receive the scoped DbContext from DI. Keeping the
        // fallback permits direct legacy controller construction in content-only
        // tests; production review writes are guarded by a serializable read/write.
        if (db is null)
            return ApiResults.FromResult(await studio.ReviewPdfAsync(derivativeId, input, ct));

        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        DeliverableReviewSnapshot? snapshot;
        if (db.Database.IsSqlServer())
        {
            // Take a single-writer row lock before reading. A shared serializable
            // read followed by two upgrades can deadlock when reviewers race.
            var row = await db.Derivatives
                .FromSqlInterpolated($"SELECT * FROM [DocumentDerivatives] WITH (UPDLOCK, HOLDLOCK) WHERE [Id] = {derivativeId}")
                .AsNoTracking()
                .SingleOrDefaultAsync(ct);
            snapshot = row is null ? null : new(row.Status, row.Barcode);
        }
        else
        {
            snapshot = await db.Derivatives.AsNoTracking()
                .Where(derivative => derivative.Id == derivativeId)
                .Select(derivative => new DeliverableReviewSnapshot(derivative.Status, derivative.Barcode))
                .SingleOrDefaultAsync(ct);
        }

        // Status is the bounded review revision: a pending approval can be
        // decided once. The SQL Server update lock (or SQLite serializable
        // transaction in tests) is held until the service saves and commits.
        if (snapshot is null) return Results.NotFound();
        if (fileId > 0 && !await db.Files.AnyAsync(
                file => file.Id == fileId && file.Barcode == snapshot.Barcode, ct))
            return Results.NotFound();
        if (!string.Equals(snapshot.Status, "Pending approval", StringComparison.Ordinal)
            || !string.Equals(snapshot.Status, input.ExpectedStatus, StringComparison.Ordinal))
        {
            var conflict = new ApiResponse<DeliverableReviewConflict>(false, new(snapshot.Status),
                [new(snapshot.Status == "Pending approval"
                    ? "This deliverable changed while you were reviewing it. Reload the latest status before deciding."
                    : $"This deliverable is already {snapshot.Status.ToLowerInvariant()}. Reload its status before deciding.",
                    "expectedStatus")]);
            return Results.Conflict(conflict);
        }

        var result = await studio.ReviewPdfAsync(derivativeId, input, ct);
        if (!result.IsSuccess)
        {
            await transaction.RollbackAsync(ct);
            return ApiResults.FromResult(result);
        }

        await transaction.CommitAsync(ct);
        return Results.Ok(ApiResponse<DocumentDerivativeDto>.Ok(result.Value));
    }

    /// <summary>
    /// Removes one deliverable build and its stored bytes — the missing delete
    /// for the document version list. Rejected builds and superseded compressed
    /// copies are the usual targets; the action is audited.
    /// </summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpDelete("{derivativeId:long}")]
    [HttpDelete("/api/derivatives/{derivativeId:long}")]
    public async Task<IResult> Delete(int fileId, long derivativeId, CancellationToken ct)
    {
        // When routed with a positive fileId, verify the derivative belongs to it.
        if (fileId > 0)
        {
            var list = await studio.ListPdfsAsync(fileId, ct);
            if (list.All(d => d.Id != derivativeId)) return Results.NotFound();
        }
        return ApiResults.FromResult(await studio.DeletePdfAsync(derivativeId, ct));
    }

    // Keep the established generic derivative route available to signed-in
    // readers who hold files.view, while the nested overload validates parent
    // ownership in ScanStudioService.
    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{derivativeId:long}/content")]
    [HttpGet("/api/derivatives/{derivativeId:long}/content")]
    public async Task<IActionResult> Content(
        int? fileId, long derivativeId, [FromQuery] bool download = true, CancellationToken ct = default)
    {
        // Nested reads must prove that the derivative belongs to this file.
        // Keep the legacy generic derivative route available to authorized
        // readers without weakening the nested route's parent check.
        var item = fileId is int parentFileId
            ? await studio.OpenPdfAsync(parentFileId, derivativeId, ct)
            : await studio.OpenPdfAsync(derivativeId, ct);
        if (item is null) return NotFound();
        if (accessAudit is not null)
            await accessAudit.RecordAsync($"derivative:{derivativeId}", download, ct);
        Response.Headers["Cache-Control"] = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["Content-Disposition"] = DocumentHttpHeaders.BuildDisposition(item.FileName, download);
        return File(item.Stream, item.ContentType, enableRangeProcessing: true);
    }
}

public sealed record DeliverableReviewConflict(string CurrentStatus);
internal sealed record DeliverableReviewSnapshot(string Status, string Barcode);
