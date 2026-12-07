using Microsoft.EntityFrameworkCore;
using Hangfire;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;

namespace RecordRoom.Api.Application.Services;

public interface IStudioPdfImportJobService
{
    Task<Result<StudioPdfImportJobDto>> RequestAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<StudioPdfImportJobDto?> LatestAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<StudioPdfImportJobDto?> GetAsync(int fileId, long documentId, Guid jobId, CancellationToken ct = default);
}

/// <summary>
/// Stores an import request independently of OCR jobs and scan review state.
/// Requests are persisted before dispatch so startup and recurring recovery can
/// retry a failed Hangfire enqueue.
/// </summary>
public sealed class StudioPdfImportJobService(
    AppDbContext db,
    IBackgroundJobClient backgroundJobs,
    ILogger<StudioPdfImportJobService> logger) : IStudioPdfImportJobService
{
    private static StudioPdfImportJobDto ToDto(StudioPdfImportJob job) => new(
        job.Id, job.RecordFileId, job.DocumentId, job.SourceVersion, job.SourceSha256,
        job.Status, job.Stage, job.RequestedAt, job.StartedAt, job.FinishedAt,
        job.TotalPages, job.PagesImported, job.FailureCode);

    public async Task<Result<StudioPdfImportJobDto>> RequestAsync(
        int fileId, long documentId, CancellationToken ct = default)
    {
        var document = await db.FileDocuments.AsNoTracking()
            .FirstOrDefaultAsync(row => row.Id == documentId && row.RecordFileId == fileId, ct);
        if (document is null)
            return Result<StudioPdfImportJobDto>.Fail("Document not found.", "documentId");
        if (!string.Equals(document.ContentType, "application/pdf", StringComparison.OrdinalIgnoreCase))
            return Result<StudioPdfImportJobDto>.Fail("Only PDF attachments can be imported into Studio.", "documentId");

        var active = await db.StudioPdfImportJobs.AsNoTracking()
            .Where(job => job.RecordFileId == fileId && job.DocumentId == documentId
                && (job.Status == "Requested" || job.Status == "Queued" || job.Status == "Running"))
            .OrderByDescending(job => job.RequestedAt)
            .FirstOrDefaultAsync(ct);
        if (active is not null)
        {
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
}
