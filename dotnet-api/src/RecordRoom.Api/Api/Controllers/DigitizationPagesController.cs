using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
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
public sealed class DigitizationPagesController(IFileScansService scans) : ControllerBase
{
    /// <summary>Filtered worklist page; counts and file identity are projected in SQL.</summary>
    [Authorize(Policy = "perm:digitization.view")]
    [HttpGet("worklist")]
    public async Task<IResult> Worklist(
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<PagedResult<DigitizationProgressDto>>.Ok(
            await scans.ProgressPageAsync(search, page, pageSize, ct)));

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
}
