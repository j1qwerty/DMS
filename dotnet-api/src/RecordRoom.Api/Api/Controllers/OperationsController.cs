using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Auth;

namespace RecordRoom.Api.Api.Controllers;

[ApiController]
[Route("api/issues")]
[Authorize]
[Produces("application/json")]
[Tags("Issues")]
public class IssuesController(IIssuesService issues) : ControllerBase
{
    private static IResult IssueResult(Result<IssueDto> result)
    {
        if (result.IsSuccess) return Results.Ok(ApiResponse<IssueDto>.Ok(result.Value));

        var isConflict = result.Errors.Any(error =>
            error.Field is "issueConflict" or "returnConflict" or "issueRequestConflict");
        var response = ApiResponse<IssueDto>.Fail(result.Errors);
        return isConflict ? Results.Conflict(response) : Results.BadRequest(response);
    }

    [HttpGet]
    public async Task<IResult> List(
        [FromQuery] string? status,
        [FromQuery] string? borrower,
        [FromQuery] int? fileId,
        [FromQuery] bool? open,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<PagedResult<IssueDto>>.Ok(
            await issues.ListAsync(status, borrower, fileId, open, page, pageSize, ct)));

    [HttpGet("borrowers")]
    public async Task<IResult> Borrowers(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<PagedResult<BorrowerDto>>.Ok(await issues.BorrowersAsync(page, pageSize, ct)));

    [HttpGet("overdue")]
    public async Task<IResult> Overdue(CancellationToken ct) =>
        Results.Ok(ApiResponse<IssueDto[]>.Ok(await issues.OverdueAsync(ct)));

    [HttpGet("next-receipt-number")]
    public async Task<IResult> NextReceipt(CancellationToken ct) =>
        Results.Ok(ApiResponse<string>.Ok(await issues.NextReceiptNumberAsync(ct)));

    [HttpGet("{id:long}")]
    public async Task<IResult> Get(long id, CancellationToken ct)
    {
        var issue = await issues.GetAsync(id, ct);
        return issue is null ? Results.NotFound() : Results.Ok(ApiResponse<IssueDto>.Ok(issue));
    }

    /// <summary>Multi-file issue: several files against one receipt.</summary>
    [Authorize(Policy = "perm:issue.issue")]
    [HttpPost]
    public async Task<IResult> Issue(IssueInput input, CancellationToken ct) =>
        IssueResult(await issues.IssueAsync(input, ct));

    /// <summary>Partial return: the receipt settles when every line is back.</summary>
    [Authorize(Policy = "perm:issue.return")]
    [HttpPost("{id:long}/return")]
    public async Task<IResult> Return(long id, ReturnInput input, CancellationToken ct) =>
        IssueResult(await issues.ReturnAsync(id, input, ct));
}

[ApiController]
[Route("api/movements")]
[Authorize]
[Produces("application/json")]
[Tags("Movements")]
public class MovementsController(IReadService read) : ControllerBase
{
    [HttpGet]
    public async Task<IResult> List(
        [FromQuery] string? kind,
        [FromQuery] string? search,
        [FromQuery] int limit = 200,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<MovementDto[]>.Ok(await read.MovementsAsync(kind, search, limit, ct)));

    [HttpGet("page")]
    public async Task<IResult> Page(
        [FromQuery] string? kind,
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<PagedResult<MovementDto>>.Ok(
            await read.MovementsPageAsync(kind, search, page, pageSize, ct)));

    [HttpGet("file/{fileId:int}")]
    [Authorize(Policy = "perm:files.view")]
    public async Task<IResult> ForFile(int fileId, CancellationToken ct) =>
        Results.Ok(ApiResponse<MovementDto[]>.Ok(await read.FileMovementsAsync(fileId, ct)));
}

[ApiController]
[Route("api/dashboard")]
[Authorize]
[Produces("application/json")]
[Tags("Dashboard")]
public class DashboardController(IReadService read) : ControllerBase
{
    [HttpGet("stats")]
    public async Task<IResult> Stats(CancellationToken ct) =>
        Results.Ok(ApiResponse<DashboardStatsDto>.Ok(await read.DashboardStatsAsync(ct)));

    [HttpGet("activity")]
    public async Task<IResult> Activity([FromQuery] int limit = 6, CancellationToken ct = default) =>
        Results.Ok(ApiResponse<ActivityDto[]>.Ok(await read.ActivityAsync(limit, ct)));
}

/// <summary>
/// The audit trail is granted to Admin and Supervisor only. Enforced here rather
/// than by hiding the nav item: the API is the authorization boundary, and the
/// frontend capability matrix is only UX gating.
/// </summary>
[ApiController]
[Route("api/audit")]
[Authorize(Policy = "perm:audit.view")]
[Produces("application/json")]
[Tags("Audit")]
public class AuditController(IReadService read) : ControllerBase
{
    [HttpGet]
    public async Task<IResult> List(
        [FromQuery] string? action,
        [FromQuery] string? actor,
        [FromQuery] string? entity,
        [FromQuery] string? group,
        [FromQuery] string? search,
        [FromQuery] int limit = 200,
        CancellationToken ct = default) =>
        Results.Ok(ApiResponse<object>.Ok(new
        {
            entries = await read.AuditAsync(action, actor, entity, group, search, limit, ct),
        }));

    /// <summary>
    /// The file-view trail: who opened which record, when. A separate
    /// permission so the admin can hand just this view to a supervisor.
    /// </summary>
    [HttpGet("file-views")]
    [Authorize(Policy = "perm:audit.fileViews")]
    public async Task<IResult> FileViews(
        [FromQuery] string? search, [FromQuery] int limit = 200, CancellationToken ct = default) =>
        Results.Ok(ApiResponse<object>.Ok(new
        {
            entries = await read.FileViewsAsync(search, limit, ct),
        }));

    [HttpGet("login-history")]
    public async Task<IResult> LoginHistory(
        [FromQuery] string? outcome, [FromQuery] string? search, CancellationToken ct) =>
        Results.Ok(ApiResponse<object>.Ok(new
        {
            entries = await read.LoginHistoryAsync(outcome, search, ct),
        }));

    [HttpGet("actors")]
    public async Task<IResult> Actors(CancellationToken ct) =>
        Results.Ok(ApiResponse<string[]>.Ok(await read.AuditActorsAsync(ct)));
}
