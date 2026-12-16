using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;

namespace RecordRoom.Api.Api.Controllers;

/// <summary>
/// Bounded file-level pages for the Digitization worklist and review queue.
/// Existing array endpoints remain available for current clients during migration.
/// </summary>
[ApiController]
[Route("api/digitization")]
[Authorize]
[Produces("application/json")]
[Tags("Digitization")]
public sealed class DigitizationPagesController(IFileScansService scans, IPermissionService permissions) : ControllerBase
{
    /// <summary>Filtered worklist page; counts and file identity are projected in SQL.</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("worklist")]
    public async Task<IResult> Worklist(
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default)
    {
        var result = await scans.ProgressPageAsync(search, page, pageSize, ct);
        if (!await CanViewAttachmentsAsync(ct))
            result = result with { Items = result.Items.Select(HideAttachmentJobCounts).ToArray() };
        return Results.Ok(ApiResponse<PagedResult<DigitizationProgressDto>>.Ok(result));
    }

    /// <summary>Review queue page with one bounded summary row per file.</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("review-queue")]
    public async Task<IResult> ReviewQueue(
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<PagedResult<DigitizationReviewQueueDto>>.Ok(
            await scans.ReviewQueuePageAsync(search, page, pageSize, ct)));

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
}
