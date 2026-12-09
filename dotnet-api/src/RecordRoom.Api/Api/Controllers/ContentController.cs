using Microsoft.AspNetCore.Authorization;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Features;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Api.Controllers;

[ApiController]
[Route("api/digitization")]
[Authorize]
[Produces("application/json")]
[Tags("Digitization")]
public class DigitizationController(IFileScansService scans, IPermissionService permissions) : ControllerBase
{
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("progress")]
    public async Task<IResult> Progress([FromQuery] string? search, CancellationToken ct)
    {
        var rows = await scans.ProgressAsync(search, ct);
        if (!await CanViewAttachmentsAsync(ct)) rows = rows.Select(HideAttachmentJobCounts).ToArray();
        return Results.Ok(ApiResponse<DigitizationProgressDto[]>.Ok(rows));
    }

    /// <summary>How many scan pages are waiting for review (dashboard badge).</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("pending-review-count")]
    public async Task<IResult> Pending(CancellationToken ct) =>
        Results.Ok(ApiResponse<int>.Ok(await scans.PendingReviewCountAsync(ct)));

    /// <summary>The pending-review queue across files — the Digitization section itself.</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("pending")]
    public async Task<IResult> Queue([FromQuery] string? search, CancellationToken ct) =>
        Results.Ok(ApiResponse<FileScanPageDto[]>.Ok(await scans.PendingAsync(search, ct)));

    private async Task<bool> CanViewAttachmentsAsync(CancellationToken ct)
    {
        var role = User.FindFirst(ClaimTypes.Role)?.Value;
        return role is not null && await permissions.HasAsync(role, "files.view", ct);
    }

    private static DigitizationProgressDto HideAttachmentJobCounts(DigitizationProgressDto row) => row with
    {
        StudioImportsRequested = 0,
        StudioImportsQueued = 0,
        StudioImportsRunning = 0,
        StudioImportsFailed = 0,
        StudioImportsCompleted = 0,
        AttachmentOcrQueued = 0,
        AttachmentOcrRunning = 0,
        AttachmentOcrFailed = 0,
    };

    /// <summary>The pending deliverable PDFs across files awaiting review.</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("pending-pdfs")]
    public async Task<IResult> PendingPdfs([FromQuery] string? search, [FromServices] IScanStudioService studio, CancellationToken ct) =>
        Results.Ok(ApiResponse<DocumentDerivativeDto[]>.Ok(await studio.PendingPdfsAsync(search, ct)));
}

[ApiController]
[Route("api/files/{fileId:int}/scans")]
[Authorize]
[Produces("application/json")]
[Tags("Files")]
public class FileScansController(IFileScansService scans, IScanStudioService studio) : ControllerBase
{
    /// <summary>All scan and deliverable review rows for one file from one database snapshot.</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [Authorize(Policy = "perm:files.view")]
    [HttpGet("/api/files/{fileId:int}/review-state")]
    public async Task<IResult> ReviewState(int fileId, CancellationToken ct) =>
        Results.Ok(ApiResponse<FileReviewStateDto>.Ok(await scans.ReviewStateAsync(fileId, ct)));

    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet]
    public async Task<IResult> List(int fileId, CancellationToken ct) =>
        Results.Ok(ApiResponse<FileScanPageDto[]>.Ok(await scans.ListByFileAsync(fileId, ct)));

    [Authorize(Policy = "perm:studio.use")]
    [HttpPost]
    public async Task<IResult> Add(int fileId, ScanAddInput input, CancellationToken ct) =>
        ApiResults.FromResult(await scans.AddAsync(fileId, input, ct));

    [Authorize(Policy = "perm:digitization.review")]
    [HttpPost("review-all")]
    public async Task<IResult> ReviewAll(int fileId, PageReviewInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return Results.BadRequest(ApiResponse<ScanReviewConflict>.Fail(
                [new("Reload the workspace before deciding pages.", "expectedWorkspaceRevision")]));
        var result = await scans.ReviewAllAsync(fileId, input, ct);
        return await ScanReviewHttpResults.FromResult(result, fileId, scans, ct);
    }

    /// <summary>
    /// Decides a chosen selection of this file's pages in one call — the review
    /// screen works on a selection, and one request per page would turn a
    /// 30-page decision into 30 round trips.
    /// </summary>
    [Authorize(Policy = "perm:digitization.review")]
    [HttpPost("review-set")]
    public async Task<IResult> ReviewSet(int fileId, PageSetReviewInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return Results.BadRequest(ApiResponse<ScanReviewConflict>.Fail(
                [new("Reload the workspace before deciding pages.", "expectedWorkspaceRevision")]));
        var result = await scans.ReviewSetAsync(
            fileId, input.ScanIds ?? [],
            new PageReviewInput(input.Decision, input.Note, input.ExpectedWorkspaceRevision), ct);
        return await ScanReviewHttpResults.FromResult(result, fileId, scans, ct);
    }

    /// <summary>Scan studio (§3.4): persists the composition order of the file's pages.</summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpPut("order")]
    public async Task<IResult> Order(int fileId, ScanOrderInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedOrderRevision))
            return ApiResults.FromResult(Result<FileScanPageDto[]>.Fail(
                "Reload the workspace before saving its order.", "expectedOrderRevision"));
        var result = await studio.ReorderAsync(fileId, input, ct);
        if (!result.IsSuccess && result.Errors.Any(error => error.Field == "expectedOrderRevision"))
        {
            var latest = await scans.ListByFileAsync(fileId, ct);
            var revision = latest.FirstOrDefault()?.OrderRevision;
            return Results.Conflict(new ApiResponse<ScanOrderConflict>(false, new(revision), result.Errors));
        }
        return ApiResults.FromResult(result);
    }

    [Authorize(Policy = "perm:studio.use")]
    [Authorize(Policy = "perm:digitization.review")]
    [HttpPost("replace-workspace")]
    public async Task<IResult> ReplaceWorkspace(int fileId, ScanWorkspaceReplaceInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return ApiResults.FromResult(Result<FileScanPageDto[]>.Fail(
                "Reload the workspace before replacing its pages.", "expectedWorkspaceRevision"));
        var result = await studio.ReplaceWorkspaceAsync(
            fileId, input.PreviousScanIds ?? [], input.StagedScanIds ?? [], input.ExpectedWorkspaceRevision, ct);
        if (!result.IsSuccess && result.Errors.Any(error => error.Field == "expectedWorkspaceRevision"))
        {
            var latest = await scans.ListByFileAsync(fileId, ct);
            return Results.Conflict(new ApiResponse<ScanRevisionConflict>(false,
                new(latest.FirstOrDefault()?.WorkspaceRevision), result.Errors));
        }
        return ApiResults.FromResult(result);
    }

    [Authorize(Policy = "perm:digitization.review")]
    [HttpPost("reset-workspace")]
    public async Task<IResult> ResetWorkspace(int fileId, ScanWorkspaceResetInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return ApiResults.FromResult(Result<FileScanPageDto[]>.Fail(
                "Reload the workspace before resetting it.", "expectedWorkspaceRevision"));
        var result = await studio.ResetWorkspaceAsync(
            fileId, input.EligibleScanIds ?? [], input.ExpectedWorkspaceRevision, ct);
        if (!result.IsSuccess && result.Errors.Any(error => error.Field == "expectedWorkspaceRevision"))
        {
            var latest = await scans.ListByFileAsync(fileId, ct);
            return Results.Conflict(new ApiResponse<ScanWorkspaceResetConflict>(false,
                new(latest.FirstOrDefault()?.WorkspaceRevision, latest.Select(page => page.Id).ToArray()),
                result.Errors));
        }
        return ApiResults.FromResult(result);
    }
}

[ApiController]
[Route("api/scans")]
[Authorize]
[Produces("application/json")]
[Tags("Digitization")]
public class ScansController(IFileScansService scans, IScanStudioService studio, IOcrService ocr,
    RecordRoom.Api.Infrastructure.Data.AppDbContext db, IScanOcrJobService scanOcrJobs,
    IDocumentAccessAudit accessAudit) : ControllerBase
{
    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPut("{scanId:long}/ocr/text")]
    public async Task<IResult> SaveOcrText(long scanId, [FromBody] ScanOcrTextInput input, CancellationToken ct)
    {
        if (input.Text is null)
            return ApiResults.FromResult(Result<FileScanPageDto>.Fail(
                "Send the OCR text, or an empty string to deliberately clear it.", "text"));
        if (input.ExpectedRevision is null || input.ExpectedRevision < 0)
            return ApiResults.FromResult(Result<FileScanPageDto>.Fail(
                "Reload the saved OCR before editing.", "expectedRevision"));
        if (string.IsNullOrWhiteSpace(input.ExpectedSourceRevision))
            return ApiResults.FromResult(Result<FileScanPageDto>.Fail(
                "Reload the scan source before editing.", "expectedSourceRevision"));

        var result = await scans.SaveOcrTextAsync(
            scanId, input.Text, input.ExpectedRevision.Value, input.ExpectedSourceRevision, ct);
        if (!result.IsSuccess && result.Errors.Any(error =>
            error.Field is "expectedRevision" or "expectedSourceRevision"))
        {
            var latest = await db.ScanPages.AsNoTracking().SingleOrDefaultAsync(page => page.Id == scanId, ct);
            if (latest is null) return Results.NotFound();
            return Results.Conflict(new ApiResponse<ScanOcrRevisionConflict>(false,
                new(latest.OcrRevision, latest.OcrText, latest.OcrTextSource, ScanRevision.Source(latest),
                    Display.Page(latest.Status), await CurrentWorkspaceRevisionAsync(latest.Barcode, ct)), result.Errors));
        }
        return ApiResults.FromResult(result);
    }

    [Authorize(Policy = "perm:studio.use")]
    [HttpPost("{scanId:long}/document")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(50331648)]
    [RequestFormLimits(MultipartBodyLengthLimit = 50331648)]
    public async Task<IResult> UploadDocument(long scanId, [FromForm] IFormFile? document,
        [FromForm] Guid? uploadOperationId, CancellationToken ct)
    {
        var result = await scans.AddDocumentAsync(scanId, document, ct, uploadOperationId);
        if (!result.IsSuccess && result.Errors.Any(error => error.Field == "uploadOperationId"))
            return Results.Conflict(ApiResponse<FileScanPageDto>.Fail(result.Errors));
        return ApiResults.FromResult(result);
    }

    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("{scanId:long}/content")]
    public async Task<IActionResult> Content(
        long scanId, [FromQuery] bool download = false,
        [FromQuery(Name = "variant")] string? variant = null, CancellationToken ct = default)
    {
        var processed = string.Equals(variant, "processed", StringComparison.OrdinalIgnoreCase);
        var item = await (processed ? studio.OpenDocumentAsync(scanId, true, ct) : scans.OpenDocumentAsync(scanId, ct));
        if (item is null) return NotFound();
        var sourcePage = await db.ScanPages.AsNoTracking().SingleOrDefaultAsync(page => page.Id == scanId, ct);
        if (sourcePage is not null)
        {
            var sourceVersion = ScanRevision.Source(sourcePage);
            await accessAudit.RecordAsync($"scan:{scanId}:{(processed ? "processed" : "original")}:{sourceVersion}", download, ct);
        }
        Response.Headers["Cache-Control"] = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["Content-Disposition"] = DocumentHttpHeaders.BuildDisposition(item.FileName, download);
        return File(item.Stream, item.ContentType, enableRangeProcessing: true);
    }

    [Authorize(Policy = "perm:digitization.review")]
    [HttpDelete("{scanId:long}")]
    public async Task<IResult> Remove(long scanId, CancellationToken ct) =>
        ApiResults.FromResult(await scans.RemoveAsync(scanId, ct));

    [Authorize(Policy = "perm:digitization.review")]
    [HttpPost("{scanId:long}/review")]
    public async Task<IResult> Review(long scanId, PageReviewInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return Results.BadRequest(ApiResponse<ScanReviewConflict>.Fail(
                [new("Reload the workspace before deciding this page.", "expectedWorkspaceRevision")]));
        var result = await scans.ReviewAsync(scanId, input, ct);
        if (result.IsSuccess || result.Errors.All(error => error.Field != "expectedWorkspaceRevision"))
            return ApiResults.FromResult(result);
        var fileId = await db.ScanPages.AsNoTracking().Where(page => page.Id == scanId)
            .Join(db.Files.AsNoTracking(), page => page.Barcode, file => file.Barcode,
                (_, file) => (int?)file.Id).FirstOrDefaultAsync(ct);
        return fileId is null
            ? ApiResults.FromResult(result)
            : await ScanReviewHttpResults.FromResult(result, fileId.Value, scans, ct);
    }

    // ------------------------------------------------------------ scan studio

    /// <summary>Writes a rotated processed copy; the original blob is never touched.</summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpPost("{scanId:long}/rotate")]
    public async Task<IResult> Rotate(long scanId, ScanRotateInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedSourceRevision))
            return ApiResults.FromResult(Result<FileScanPageDto>.Fail(
                "Reload the page before changing its processed image.", "expectedSourceRevision"));
        var result = await studio.RotateAsync(scanId, input, ct);
        return await SourceConflictOrResult(scanId, result, ct);
    }

    /// <summary>Applies deskew / despeckle / binarize / crop / contrast as the processed copy.</summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpPost("{scanId:long}/enhance")]
    public async Task<IResult> Enhance(long scanId, ScanEnhanceInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedSourceRevision))
            return ApiResults.FromResult(Result<FileScanPageDto>.Fail(
                "Reload the page before changing its processed image.", "expectedSourceRevision"));
        var result = await studio.EnhanceAsync(scanId, input, ct);
        return await SourceConflictOrResult(scanId, result, ct);
    }

    /// <summary>Drops the processed copy and serves the original again.</summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpDelete("{scanId:long}/enhancement")]
    public async Task<IResult> Revert(long scanId, [FromQuery] string? expectedSourceRevision, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(expectedSourceRevision))
            return ApiResults.FromResult(Result<FileScanPageDto>.Fail(
                "Reload the page before reverting its processed image.", "expectedSourceRevision"));
        var result = await studio.RevertAsync(scanId, expectedSourceRevision, ct);
        return await SourceConflictOrResult(scanId, result, ct);
    }

    private async Task<IResult> SourceConflictOrResult(
        long scanId, Result<FileScanPageDto> result, CancellationToken ct)
    {
        if (!result.IsSuccess && result.Errors.Any(error => error.Field == "expectedSourceRevision"))
        {
            var page = await db.ScanPages.AsNoTracking().SingleOrDefaultAsync(scan => scan.Id == scanId, ct);
            if (page is null) return Results.NotFound();
            return Results.Conflict(new ApiResponse<ScanRevisionConflict>(false,
                new(ScanRevision.Source(page), Display.Page(page.Status),
                    await CurrentWorkspaceRevisionAsync(page.Barcode, ct)), result.Errors));
        }
        return ApiResults.FromResult(result);
    }

    private async Task<IResult> OcrTextConflictOrResult(
        long scanId, Result<ScanOcrDto> result, CancellationToken ct)
    {
        if (!result.IsSuccess && result.Errors.Any(error =>
            error.Field is "expectedTextRevision" or "expectedSourceRevision"))
        {
            var page = await db.ScanPages.AsNoTracking().SingleOrDefaultAsync(scan => scan.Id == scanId, ct);
            if (page is null) return Results.NotFound();
            return Results.Conflict(new ApiResponse<ScanOcrRevisionConflict>(false,
                new(page.OcrRevision, page.OcrText, page.OcrTextSource, ScanRevision.Source(page),
                    Display.Page(page.Status), await CurrentWorkspaceRevisionAsync(page.Barcode, ct)), result.Errors));
        }
        return ApiResults.FromResult(result);
    }

    /// <summary>Duplicates a page as its next version (insert-after semantics).</summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpPost("{scanId:long}/duplicate")]
    public async Task<IResult> Duplicate(long scanId, CancellationToken ct) =>
        ApiResults.FromResult(await studio.DuplicateAsync(scanId, ct));

    /// <summary>
    /// Re-runs OCR for one page — the PDF text layer for typed documents, a
    /// raster + tesseract pass (hin+eng) for scans. Runs automatically on
    /// upload; this is the explicit, audited re-run.
    /// </summary>
    [Authorize(Policy = "perm:studio.use")]
    [HttpPost("{scanId:long}/ocr")]
    public async Task<IResult> RunOcr(long scanId, CancellationToken ct) =>
        await OcrTextConflictOrResult(scanId, await ocr.RunAsync(scanId, ct), ct);

    [Authorize(Policy = "perm:studio.use")]
    [HttpPost("{scanId:long}/ocr/jobs")]
    public async Task<IResult> QueueScanOcr(long scanId, ScanOcrJobInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedSourceRevision))
            return ApiResults.FromResult(Result<ScanOcrJobDto>.Fail(
                "Reload the scan before requesting OCR.", "expectedSourceRevision"));
        var result = await scanOcrJobs.QueueAsync(scanId, input, ct);
        if (!result.IsSuccess && result.Errors.Any(error => error.Field == "expectedSourceRevision"))
        {
            var page = await db.ScanPages.AsNoTracking().SingleOrDefaultAsync(row => row.Id == scanId, ct);
            if (page is null) return Results.NotFound();
            return Results.Conflict(new ApiResponse<ScanOcrRevisionConflict>(false,
                new(page.OcrRevision, page.OcrText, page.OcrTextSource, ScanRevision.Source(page),
                    Display.Page(page.Status), await CurrentWorkspaceRevisionAsync(page.Barcode, ct)), result.Errors));
        }
        if (!result.IsSuccess) return ApiResults.FromResult(result);
        return Results.Accepted($"/api/scans/{scanId}/ocr/jobs/{result.Value.Id}",
            ApiResponse<ScanOcrJobDto>.Ok(result.Value));
    }

    private async Task<string> CurrentWorkspaceRevisionAsync(string barcode, CancellationToken ct)
    {
        var pages = await db.ScanPages.AsNoTracking().Where(page => page.Barcode == barcode)
            .OrderBy(page => page.OrderIndex).ThenBy(page => page.Id).ToListAsync(ct);
        return ScanRevision.Workspace(pages);
    }

    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("{scanId:long}/ocr/jobs/latest")]
    public async Task<IResult> LatestScanOcrJob(long scanId, [FromQuery] string? sourceRevision = null,
        [FromQuery] string? sourceVariant = null, CancellationToken ct = default)
    {
        var job = await scanOcrJobs.LatestAsync(scanId, sourceRevision, sourceVariant, ct);
        return Results.Ok(ApiResponse<ScanOcrJobDto?>.Ok(job));
    }

    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("{scanId:long}/ocr/jobs/{jobId:guid}")]
    public async Task<IResult> ScanOcrJob(long scanId, Guid jobId, CancellationToken ct)
    {
        var job = await scanOcrJobs.GetAsync(scanId, jobId, ct);
        return job is null
            ? Results.NotFound()
            : Results.Ok(ApiResponse<ScanOcrJobDto>.Ok(job));
    }
}

public sealed record ScanRevisionConflict(
    string? CurrentRevision, string? CurrentStatus = null, string? CurrentWorkspaceRevision = null);
public sealed record ScanOrderConflict(string? CurrentOrderRevision);
public sealed record ScanWorkspaceResetConflict(string? CurrentRevision, long[] CurrentScanIds);
public sealed record ScanOcrRevisionConflict(
    int CurrentRevision, string? CurrentText, string CurrentTextSource, string CurrentSourceRevision,
    string? CurrentStatus = null, string? CurrentWorkspaceRevision = null);

public sealed record ScanOcrTextInput(string? Text, int? ExpectedRevision, string? ExpectedSourceRevision);

internal static class ScanReviewHttpResults
{
    public static async Task<IResult> FromResult<T>(
        Result<T> result, int fileId, IFileScansService scans, CancellationToken ct)
    {
        if (result.IsSuccess || result.Errors.All(error => error.Field != "expectedWorkspaceRevision"))
            return ApiResults.FromResult(result);

        var pages = await scans.ListByFileAsync(fileId, ct);
        var conflict = new ScanReviewConflict(
            fileId,
            pages.FirstOrDefault()?.WorkspaceRevision ?? ScanRevision.Workspace([]),
            pages.Select(page => new ScanReviewPageState(page.Id, page.Status)).ToArray(),
            pages.Where(page => page.Status == "Pending review").Select(page => page.Id).ToArray());
        return Results.Conflict(new ApiResponse<ScanReviewConflict>(false, conflict, result.Errors));
    }
}

internal static class DocumentHttpHeaders
{
    public static string BuildDisposition(string fileName, bool download)
    {
        var disposition = new Microsoft.Net.Http.Headers.ContentDispositionHeaderValue(download ? "attachment" : "inline")
        {
            FileNameStar = fileName
        };
        return disposition.ToString();
    }
}

[ApiController]
[Route("api/uploads")]
[RequireFeature("maps")]
[Authorize]
[Produces("application/json")]
[Tags("Uploads")]
public class UploadsController(IUploadsService uploads, IDocumentAccessAudit accessAudit) : ControllerBase
{
    [Authorize(Policy = "perm:files.view")]
    [HttpGet("maps")]
    public async Task<IResult> Maps(
        [FromQuery] string? fileBarcode, [FromQuery] string? search, CancellationToken ct) =>
        Results.Ok(ApiResponse<MapUploadDto[]>.Ok(await uploads.MapsAsync(fileBarcode, search, ct)));

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("maps")]
    public async Task<IResult> AddMap(MapUploadInput input, CancellationToken ct) =>
        ApiResults.FromResult(await uploads.AddMapAsync(input, ct));

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("maps/{id:long}/document")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(50331648)]
    [RequestFormLimits(MultipartBodyLengthLimit = 50331648)]
    public async Task<IResult> UploadMapDocument(long id, [FromForm] IFormFile? document, CancellationToken ct) =>
        ApiResults.FromResult(await uploads.UploadMapDocumentAsync(id, document, ct));

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("maps/{id:long}/content")]
    public async Task<IActionResult> MapContent(long id, [FromQuery] bool download = false, CancellationToken ct = default)
    {
        var item = await uploads.OpenMapDocumentAsync(id, ct);
        if (item is null) return NotFound();
        await accessAudit.RecordAsync($"map:{id}", download, ct);
        Response.Headers["Cache-Control"] = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        Response.Headers["Content-Disposition"] = DocumentHttpHeaders.BuildDisposition(item.FileName, download);
        return File(item.Stream, item.ContentType, enableRangeProcessing: true);
    }

    [Authorize(Policy = "perm:files.edit")]
    [HttpDelete("maps/{id:long}")]
    public async Task<IResult> RemoveMap(long id, CancellationToken ct) =>
        ApiResults.FromResult(await uploads.RemoveMapAsync(id, ct));
}

[ApiController]
[Route("api/bulk")]
[Authorize]
[Produces("application/json")]
[Tags("Bulk")]
public class BulkController(IBulkService bulk) : ControllerBase
{
    [Authorize(Policy = "perm:files.bulkImport")]
    [HttpGet("jobs")]
    public async Task<IResult> Jobs([FromQuery] int page = 1, [FromQuery] int pageSize = 25, CancellationToken ct = default) =>
        Results.Ok(ApiResponse<PagedResult<BulkJobSummaryDto>>.Ok(await bulk.JobsAsync(page, pageSize, ct)));

    [Authorize(Policy = "perm:files.bulkImport")]
    [HttpGet("jobs/{id:long}")]
    public async Task<IResult> Job(long id, CancellationToken ct)
    {
        var job = await bulk.JobAsync(id, ct);
        return job is null ? Results.NotFound() : Results.Ok(ApiResponse<BulkJobDto>.Ok(job));
    }

    [Authorize(Policy = "perm:files.bulkImport")]
    [HttpGet("jobs/{id:long}/rows")]
    public async Task<IResult> JobRows(long id, [FromQuery] int page = 1, [FromQuery] int pageSize = 100, CancellationToken ct = default)
    {
        var rows = await bulk.JobRowsAsync(id, page, pageSize, ct);
        return rows is null ? Results.NotFound() : Results.Ok(ApiResponse<PagedResult<BulkRowDto>>.Ok(rows));
    }

    [Authorize(Policy = "perm:files.bulkImport")]
    [HttpPost("validate")]
    public async Task<IResult> Validate(BulkValidateInput input, CancellationToken ct) =>
        ApiResults.FromResult(await bulk.ValidateAsync(input, ct));

    [Authorize(Policy = "perm:files.bulkImport")]
    [HttpPost("jobs/{id:long}/commit")]
    public async Task<IResult> Commit(long id, CancellationToken ct) =>
        ApiResults.FromResult(await bulk.CommitAsync(id, ct));
}

[ApiController]
[Route("api/barcodes")]
[RequireBarcodeFeature]
[Authorize(Policy = "perm:barcodes.print")]
[Produces("application/json")]
[Tags("Barcodes")]
public class BarcodesController(IBarcodeService barcodes) : ControllerBase
{
    [HttpGet("payload/{subject}/{targetId}")]
    public async Task<IResult> Payload(string subject, string targetId, CancellationToken ct)
    {
        if (!Enum.TryParse<Domain.BarcodeSubject>(subject, true, out var parsed))
            return Results.BadRequest(ApiResponse<object>.Fail([new FieldError("Unknown subject.", "subject")]));

        var payload = await barcodes.PayloadFor(parsed, targetId, ct);
        return payload is null
            ? Results.NotFound()
            : Results.Ok(ApiResponse<BarcodePayloadDto>.Ok(payload));
    }

    [HttpPost("validate")]
    public async Task<IResult> Validate(BarcodeValidateInput input, CancellationToken ct) =>
        Results.Ok(ApiResponse<BarcodeValidateResponse>.Ok(await barcodes.Validate(input, ct)));

    [HttpGet("qr")]
    public IResult Qr([FromQuery] string value) =>
        Results.Ok(ApiResponse<string>.Ok(barcodes.BuildQrUrl(value)));

    [HttpGet("jobs")]
    public async Task<IResult> Jobs(CancellationToken ct) =>
        Results.Ok(ApiResponse<BarcodeJobDto[]>.Ok(await barcodes.JobsAsync(ct)));

    [Authorize(Policy = "perm:barcodes.print")]
    [HttpPost("jobs")]
    public async Task<IResult> CreateJob(BarcodeJobInput input, CancellationToken ct) =>
        ApiResults.FromResult(await barcodes.CreateJobAsync(input, ct));

    [HttpDelete("jobs/{id:long}")]
    public async Task<IResult> CancelJob(long id, CancellationToken ct) =>
        ApiResults.FromResult(await barcodes.CancelJobAsync(id, ct));
}

[ApiController]
[Route("api/reports")]
[Authorize]
[Produces("application/json")]
[Tags("Reports")]
public class ReportsController(IReportsService reports) : ControllerBase
{
    [HttpGet]
    [Authorize(Policy = "perm:reports.view")]
    public IResult Definitions() =>
        Results.Ok(ApiResponse<ReportDefinitionDto[]>.Ok(reports.Definitions()));

    [HttpGet("{key}")]
    [Authorize(Policy = "perm:reports.view")]
    public IResult Build(string key)
    {
        try
        {
            return Results.Ok(ApiResponse<ReportScopeResult>.Ok(reports.BuildScoped(key)));
        }
        catch (ArgumentException ex)
        {
            return Results.BadRequest(ApiResponse<ReportScopeResult>.Fail([new FieldError(ex.Message, "key")]));
        }
    }

    /// <summary>
    /// Builds a CSV from the same bounded report scope shown in the preview.
    /// Large async exports remain a separate job workflow.
    /// </summary>
    [Authorize(Policy = "perm:reports.export")]
    [HttpGet("{key}/export")]
    public IResult Export(string key)
    {
        try
        {
            var csv = reports.BuildCsv(key, out var rows, out var totalRows);
            Response.Headers["X-Report-Row-Count"] = rows.ToString(System.Globalization.CultureInfo.InvariantCulture);
            Response.Headers["X-Report-Total-Row-Count"] = totalRows.ToString(System.Globalization.CultureInfo.InvariantCulture);
            Response.Headers["X-Report-Truncated"] = (rows < totalRows).ToString();
            var safe = key.Replace('/', '-');
            return Results.File(
                System.Text.Encoding.UTF8.GetBytes(csv),
                "text/csv; charset=utf-8",
                $"{safe}-{DateTime.UtcNow:yyyy-MM-dd}.csv");
        }
        catch (ArgumentException ex)
        {
            return Results.BadRequest(ApiResponse<object>.Fail([new FieldError(ex.Message, "key")]));
        }
    }
}
