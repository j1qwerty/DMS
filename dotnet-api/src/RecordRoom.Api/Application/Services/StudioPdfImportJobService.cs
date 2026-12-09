using Microsoft.EntityFrameworkCore;
using Hangfire;
using System.Data;
using System.Text.Json;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;

namespace RecordRoom.Api.Application.Services;

public interface IStudioPdfImportJobService
{
    Task<Result<StudioPdfImportJobDto>> RequestAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<Result<StudioPdfImportJobDto>> RequestAsync(
        int fileId, long documentId, StudioPdfImportRequest input, CancellationToken ct = default);
    Task<StudioPdfImportJobDto?> LatestAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<StudioPdfImportJobDto?> GetAsync(int fileId, long documentId, Guid jobId, CancellationToken ct = default);
    Task<StudioPdfImportFailureDto[]?> LatestFailuresForFileAsync(int fileId, CancellationToken ct = default);
}

/// <summary>
/// Stores an import request independently of OCR jobs and scan review state.
/// Requests are persisted before dispatch so startup and recurring recovery can
/// retry a failed Hangfire enqueue.
/// </summary>
public sealed class StudioPdfImportJobService(
    AppDbContext db,
    IBackgroundJobClient backgroundJobs,
    ICurrentUserAccessor current,
    IPermissionService permissions,
    ILogger<StudioPdfImportJobService> logger) : IStudioPdfImportJobService
{
    private static StudioPdfImportJobDto ToDto(StudioPdfImportJob job) => new(
        job.Id, job.RecordFileId, job.DocumentId, job.SourceVersion, job.SourceSha256,
        job.Status, job.Stage, job.RequestedAt, job.StartedAt, job.FinishedAt,
        job.TotalPages, job.PagesImported, job.FailureCode, job.Mode, job.ExpectedWorkspaceRevision);

    public async Task<Result<StudioPdfImportJobDto>> RequestAsync(
        int fileId, long documentId, CancellationToken ct = default) =>
        await RequestAsync(fileId, documentId, new StudioPdfImportRequest(), ct);

    public async Task<Result<StudioPdfImportJobDto>> RequestAsync(
        int fileId, long documentId, StudioPdfImportRequest input, CancellationToken ct = default)
    {
        var mode = (input.Mode ?? "Append").Trim();
        if (!mode.Equals("Append", StringComparison.OrdinalIgnoreCase)
            && !mode.Equals("Replace", StringComparison.OrdinalIgnoreCase))
            return Result<StudioPdfImportJobDto>.Fail("Mode must be Append or Replace.", "mode");
        mode = mode.Equals("Replace", StringComparison.OrdinalIgnoreCase) ? "Replace" : "Append";
        var actor = current.Require();
        if (!await permissions.HasAsync(actor.Role, "digitization.upload", ct))
            return Result<StudioPdfImportJobDto>.Fail("You are not allowed to import PDF pages into Studio.", "permission");

        var document = await db.FileDocuments.AsNoTracking()
            .FirstOrDefaultAsync(row => row.Id == documentId && row.RecordFileId == fileId, ct);
        if (document is null)
            return Result<StudioPdfImportJobDto>.Fail("Document not found.", "documentId");
        if (!string.Equals(document.ContentType, "application/pdf", StringComparison.OrdinalIgnoreCase))
            return Result<StudioPdfImportJobDto>.Fail("Only PDF attachments can be imported into Studio.", "documentId");

        string? expectedRevision = null;
        string? capturedIdsJson = null;
        if (mode == "Replace")
        {
            var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(row => row.Id == fileId, ct);
            if (file is null) return Result<StudioPdfImportJobDto>.Fail("File not found.", "fileId");
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            if (!await ScanRevision.LockWorkspaceAsync(db, fileId, ct))
                return Result<StudioPdfImportJobDto>.Fail("The workspace is being updated. Reload and retry.", "expectedWorkspaceRevision");
            var workspace = await db.ScanPages.Where(page => page.Barcode == file.Barcode)
                .OrderBy(page => page.OrderIndex).ThenBy(page => page.Id).ToListAsync(ct);
            var revision = ScanRevision.Workspace(workspace);
            if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision) && workspace.Count > 0)
                return Result<StudioPdfImportJobDto>.Fail(
                    "Reload Studio and provide its current workspace revision before requesting a replacement.",
                    "expectedWorkspaceRevision");
            if (!string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision)
                && !string.Equals(revision, input.ExpectedWorkspaceRevision, StringComparison.Ordinal))
                return Result<StudioPdfImportJobDto>.Fail(
                    $"The workspace changed (current revision {revision}). Reload before replacing it.",
                    "expectedWorkspaceRevision");
            if (workspace.Any(page => page.Status == PageStatus.Approved) && !current.IsInRole(Role.Admin))
                return Result<StudioPdfImportJobDto>.Fail("Approved scans can only be replaced by an admin.", "previousScanIds");
            expectedRevision = revision;
            capturedIdsJson = JsonSerializer.Serialize(workspace.Select(page => page.Id).ToArray());
            await tx.CommitAsync(ct);
        }

        var active = await db.StudioPdfImportJobs.AsNoTracking()
            .Where(job => job.RecordFileId == fileId && job.DocumentId == documentId
                && (job.Status == "Requested" || job.Status == "Queued" || job.Status == "Running"))
            .OrderByDescending(job => job.RequestedAt)
            .FirstOrDefaultAsync(ct);
        if (active is not null)
        {
            if (active.Mode != mode || active.SourceVersion != document.Version
                || !string.Equals(active.SourceSha256, document.Sha256, StringComparison.OrdinalIgnoreCase)
                || mode == "Replace"
                && !string.Equals(active.ExpectedWorkspaceRevision, expectedRevision, StringComparison.Ordinal))
                return Result<StudioPdfImportJobDto>.Fail(
                    "Another import for this attachment is already active with a different mode or workspace revision.",
                    "studioImport");
            if (active.Status is "Requested" or "Queued") TryEnqueue(active.Id, documentId);
            return Result<StudioPdfImportJobDto>.Ok(ToDto(active));
        }

        var job = new StudioPdfImportJob
        {
            Id = Guid.NewGuid(),
            RecordFileId = fileId,
            DocumentId = document.Id,
            SourceVersion = document.Version,
            SourceSha256 = document.Sha256,
            Mode = mode,
            ExpectedWorkspaceRevision = expectedRevision,
            CapturedScanIdsJson = capturedIdsJson,
            RequestedByUserId = actor.Id,
            RequestedBy = actor.UserName,
            Status = "Requested",
            Stage = "AwaitingProcessor",
            RequestedAt = DateTime.UtcNow,
            TotalPages = document.PageCount,
        };
        db.StudioPdfImportJobs.Add(job);
        try
        {
            await db.SaveChangesAsync(ct);
            TryEnqueue(job.Id, documentId);
            return Result<StudioPdfImportJobDto>.Ok(ToDto(job));
        }
        catch (DbUpdateException)
        {
            db.ChangeTracker.Clear();
            active = await db.StudioPdfImportJobs.AsNoTracking()
                .Where(candidate => candidate.RecordFileId == fileId && candidate.DocumentId == documentId
                    && (candidate.Status == "Requested" || candidate.Status == "Queued" || candidate.Status == "Running"))
                .OrderByDescending(candidate => candidate.RequestedAt)
                .FirstOrDefaultAsync(ct);
            if (active is not null)
            {
                if (active.Mode != mode || active.SourceVersion != document.Version
                    || !string.Equals(active.SourceSha256, document.Sha256, StringComparison.OrdinalIgnoreCase)
                    || mode == "Replace"
                    && !string.Equals(active.ExpectedWorkspaceRevision, expectedRevision, StringComparison.Ordinal))
                    return Result<StudioPdfImportJobDto>.Fail(
                        "Another import for this attachment is already active with a different mode or workspace revision.",
                        "studioImport");
                if (active.Status is "Requested" or "Queued") TryEnqueue(active.Id, documentId);
                return Result<StudioPdfImportJobDto>.Ok(ToDto(active));
            }
            return Result<StudioPdfImportJobDto>.Fail("Studio import request could not be saved. Retry the request.", "studioImport");
        }
    }

    private void TryEnqueue(Guid jobId, long documentId)
    {
        try
        {
            backgroundJobs.Enqueue<ScanProcessingJobs>(worker =>
                worker.ImportStudioPdfAsync(documentId, jobId, CancellationToken.None));
        }
        catch (Exception ex)
        {
            // The request row remains the durable source of truth. Startup and
            // recurring reconciliation will dispatch it again.
            logger.LogWarning(ex, "Could not dispatch Studio PDF import job {JobId} for document {DocumentId}.",
                jobId, documentId);
        }
    }

    public async Task<StudioPdfImportJobDto?> LatestAsync(
        int fileId, long documentId, CancellationToken ct = default)
    {
        var job = await db.StudioPdfImportJobs.AsNoTracking()
            .Where(candidate => candidate.RecordFileId == fileId && candidate.DocumentId == documentId)
            .OrderByDescending(candidate => candidate.RequestedAt)
            .FirstOrDefaultAsync(ct);
        return job is null ? null : ToDto(job);
    }

    public async Task<StudioPdfImportJobDto?> GetAsync(
        int fileId, long documentId, Guid jobId, CancellationToken ct = default)
    {
        var job = await db.StudioPdfImportJobs.AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.Id == jobId && candidate.RecordFileId == fileId
                && candidate.DocumentId == documentId, ct);
        return job is null ? null : ToDto(job);
    }

    public async Task<StudioPdfImportFailureDto[]?> LatestFailuresForFileAsync(
        int fileId, CancellationToken ct = default)
    {
        if (!await db.Files.AsNoTracking().AnyAsync(file => file.Id == fileId, ct)) return null;

        var latestJobs = db.StudioPdfImportJobs.AsNoTracking()
            .Where(job => job.RecordFileId == fileId)
            .GroupBy(job => job.DocumentId)
            .Select(group => group.OrderByDescending(job => job.RequestedAt)
                .ThenByDescending(job => job.Id)
                .Select(job => new
                {
                    job.DocumentId,
                    job.Id,
                    job.SourceVersion,
                    job.Status,
                    job.Stage,
                    job.RequestedAt,
                    job.FinishedAt,
                    job.TotalPages,
                    job.PagesImported,
                    job.FailureCode,
                })
                .First());

        return await (from job in latestJobs
                      join document in db.FileDocuments.AsNoTracking()
                          on job.DocumentId equals document.Id
                      where document.RecordFileId == fileId && job.Status == "Failed"
                      orderby job.FinishedAt descending, job.RequestedAt descending, job.Id descending
                      select new StudioPdfImportFailureDto(
                          document.Id,
                          document.OriginalFileName,
                          job.Id,
                          job.SourceVersion,
                          job.Status,
                          job.Stage,
                          job.RequestedAt,
                          job.FinishedAt,
                          job.TotalPages,
                          job.PagesImported,
                          job.FailureCode))
            .ToArrayAsync(ct);
    }
}
