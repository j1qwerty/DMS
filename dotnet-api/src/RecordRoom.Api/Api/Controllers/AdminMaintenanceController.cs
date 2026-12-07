using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;

namespace RecordRoom.Api.Api.Controllers;

/// <summary>Explicit, bounded maintenance operations that are never run at startup.</summary>
[ApiController]
[Route("api/admin/maintenance")]
[Authorize(Roles = nameof(Role.Admin))]
[Produces("application/json")]
[Tags("Admin maintenance")]
public sealed class AdminMaintenanceController(IRecordFileDocumentsService documents) : ControllerBase
{
    private const int DefaultBatchSize = 50;

    /// <summary>
    /// Materializes legacy private OCR sidecars into the searchable SQL column.
    /// Continue by passing the returned NextAfterDocumentId until HasMore is false.
    /// Each request processes at most 100 attachment rows.
    /// </summary>
    [HttpPost("attachment-ocr-sidecars/backfill")]
    public async Task<IResult> BackfillAttachmentOcrSidecars(
        [FromQuery] long? afterDocumentId,
        [FromQuery] int batchSize = DefaultBatchSize,
        CancellationToken ct = default)
    {
        if (afterDocumentId is <= 0)
        {
            return Results.BadRequest(ApiResponse<AttachmentOcrSidecarBackfillResult>.Fail(
                [new FieldError("The continuation document ID must be positive.", "afterDocumentId")]));
        }

        var result = await documents.BackfillOcrSidecarsAsync(afterDocumentId, batchSize, ct);
        return Results.Ok(ApiResponse<AttachmentOcrSidecarBackfillResult>.Ok(result));
    }
}
