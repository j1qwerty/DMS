using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.Net.Http.Headers;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Auth;

namespace RecordRoom.Api.Api.Controllers;

[ApiController]
[Route("api/files/{fileId:int}/documents")]
[Authorize]
[Produces("application/json")]
[Tags("Record file documents")]
public sealed class RecordFileDocumentsController(
    IRecordFileDocumentsService documents,
    IStudioPdfImportJobService studioImports,
    IDocumentAccessAudit accessAudit) : ControllerBase
{
    [Authorize(Policy = "perm:files.view")]
    [HttpGet]
    public async Task<IResult> List(int fileId, CancellationToken ct)
    {
        var rows = await documents.ListAsync(fileId, ct);
        return rows is null ? Results.NotFound() : Results.Ok(ApiResponse<RecordFileDocumentDto[]>.Ok(rows));
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("studio-import/jobs/failed")]
    public async Task<IResult> LatestFailedStudioImports(int fileId, CancellationToken ct)
    {
        var failures = await studioImports.LatestFailuresForFileAsync(fileId, ct);
        return failures is null
            ? Results.NotFound()
            : Results.Ok(ApiResponse<StudioPdfImportFailureDto[]>.Ok(failures));
    }

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(50331648)]
    [RequestFormLimits(MultipartBodyLengthLimit = 50331648)]
    public async Task<IResult> Upload(int fileId, [FromForm] IFormFile? document, CancellationToken ct,
        [FromQuery] bool importToStudio = false, [FromForm] Guid? uploadOperationId = null) =>
        ApiResults.FromResult(await documents.UploadAsync(fileId, document, ct, importToStudio, uploadOperationId));

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("{documentId:long}/studio-import/jobs")]
    public async Task<IResult> RequestStudioImport(int fileId, long documentId,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] StudioPdfImportRequest? input, CancellationToken ct)
    {
        var result = await studioImports.RequestAsync(fileId, documentId, input ?? new(), ct);
        return result.IsSuccess
            ? Results.Accepted(
                $"/api/files/{fileId}/documents/{documentId}/studio-import/jobs/{result.Value.Id}",
                ApiResponse<StudioPdfImportJobDto>.Ok(result.Value))
            : ApiResults.FromResult(result);
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/studio-import/jobs/latest")]
    public async Task<IResult> LatestStudioImport(int fileId, long documentId, CancellationToken ct)
    {
        if (!await DocumentBelongsToFileAsync(fileId, documentId, ct)) return Results.NotFound();

        var job = await studioImports.LatestAsync(fileId, documentId, ct);
        return job is null
            ? Results.Ok(ApiResponse<StudioPdfImportJobDto?>.Ok(null))
            : Results.Ok(ApiResponse<StudioPdfImportJobDto?>.Ok(job));
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/studio-import/jobs/{jobId:guid}")]
    public async Task<IResult> StudioImport(int fileId, long documentId, Guid jobId, CancellationToken ct)
    {
        if (!await DocumentBelongsToFileAsync(fileId, documentId, ct)) return Results.NotFound();

        var job = await studioImports.GetAsync(fileId, documentId, jobId, ct);
        return job is null
            ? Results.Ok(ApiResponse<StudioPdfImportJobDto?>.Ok(null))
            : Results.Ok(ApiResponse<StudioPdfImportJobDto?>.Ok(job));
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/content")]
    public async Task<IActionResult> Content(int fileId, long documentId, [FromQuery] bool download = false, CancellationToken ct = default)
    {
        var item = await documents.OpenAsync(fileId, documentId, ct);
        if (item is null) return NotFound();
        await accessAudit.RecordAsync($"attachment:{fileId}:{documentId}", download, ct);
        Response.Headers["Cache-Control"] = "private, no-store";
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        var disposition = new ContentDispositionHeaderValue(download ? "attachment" : "inline") { FileNameStar = item.FileName };
        Response.Headers["Content-Disposition"] = disposition.ToString();
        return File(item.Stream, item.ContentType, enableRangeProcessing: true);
    }

    /// <summary>
    /// Removing a stored scan version is destructive and gated by files.edit:
    /// Admin and Supervisor (who hold that cell) can delete, Operator and
    /// Employee cannot.
    /// </summary>
    [Authorize(Policy = "perm:files.edit")]
    [HttpDelete("{documentId:long}")]
    public async Task<IResult> Delete(int fileId, long documentId, CancellationToken ct) =>
        ApiResults.FromResult(await documents.DeleteAsync(fileId, documentId, ct));

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/ocr")]
    public async Task<IResult> Ocr(int fileId, long documentId, CancellationToken ct)
    {
        var map = await documents.GetOcrAsync(fileId, documentId, ct);
        return map is null ? Results.NotFound() : Results.Ok(ApiResponse<Dictionary<int, string>>.Ok(map));
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/ocr/snapshot")]
    public async Task<IResult> OcrSnapshot(int fileId, long documentId, CancellationToken ct)
    {
        var snapshot = await documents.GetOcrSnapshotAsync(fileId, documentId, ct);
        return snapshot is null ? Results.NotFound() : Results.Ok(ApiResponse<DocumentOcrSnapshotDto>.Ok(snapshot));
    }

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("{documentId:long}/ocr")]
    public async Task<IResult> QueueOcr(int fileId, long documentId, CancellationToken ct) =>
        ApiResults.FromResult(await documents.QueueOcrAsync(fileId, documentId, ct));

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPost("{documentId:long}/ocr/jobs")]
    public async Task<IResult> QueueOcrJob(int fileId, long documentId, CancellationToken ct)
    {
        var result = await documents.QueueOcrJobAsync(fileId, documentId, ct);
        return result.IsSuccess
            ? Results.Accepted(
                $"/api/files/{fileId}/documents/{documentId}/ocr/jobs/{result.Value.Id}",
                ApiResponse<DocumentOcrJobDto>.Ok(result.Value))
            : ApiResults.FromResult(result);
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/ocr/jobs/latest")]
    public async Task<IResult> LatestOcrJob(int fileId, long documentId, CancellationToken ct)
    {
        var job = await documents.GetLatestOcrJobAsync(fileId, documentId, ct);
        return job is null
            ? Results.Ok(ApiResponse<DocumentOcrJobDto?>.Ok(null))
            : Results.Ok(ApiResponse<DocumentOcrJobDto?>.Ok(job));
    }

    [Authorize(Policy = "perm:files.view")]
    [HttpGet("{documentId:long}/ocr/jobs/{jobId:guid}")]
    public async Task<IResult> OcrJob(int fileId, long documentId, Guid jobId, CancellationToken ct)
    {
        var job = await documents.GetOcrJobAsync(fileId, documentId, jobId, ct);
        return job is null
            ? Results.Ok(ApiResponse<DocumentOcrJobDto?>.Ok(null))
            : Results.Ok(ApiResponse<DocumentOcrJobDto?>.Ok(job));
    }

    [Authorize(Policy = "perm:digitization.upload")]
    [HttpPut("{documentId:long}/ocr/{pageNo:int}")]
    public async Task<IResult> SaveOcrPage(int fileId, long documentId, int pageNo,
        [FromBody] DocumentOcrUpdateInput input, CancellationToken ct)
    {
        if (input.ExpectedRevision is null)
            return ApiResults.FromResult(Result<bool>.Fail("Load the saved OCR before editing.", "expectedRevision"));
        if (input.Text is null)
            return ApiResults.FromResult(Result<bool>.Fail("Send the correction text, or an empty string to clear it.", "text"));

        var result = await documents.SaveOcrPageAsync(fileId, documentId, pageNo, input.Text, input.ExpectedRevision.Value, ct);
        if (!result.IsSuccess) return ApiResults.FromResult(Result<bool>.Fail(result.Errors));
        if (result.Value.Applied) return Results.Ok(ApiResponse<bool>.Ok(true));

        return Results.Conflict(new ApiResponse<DocumentOcrConflict>(false, new(result.Value.Revision),
            [new("Saved OCR changed while you were editing. Review the latest text before saving again.", "expectedRevision")]));
    }

    private async Task<bool> DocumentBelongsToFileAsync(int fileId, long documentId, CancellationToken ct)
    {
        var rows = await documents.ListAsync(fileId, ct);
        return rows?.Any(document => document.Id == documentId) is true;
    }
}

public sealed record DocumentOcrUpdateInput(string? Text, int? ExpectedRevision);
public sealed record DocumentOcrConflict(int CurrentRevision);
