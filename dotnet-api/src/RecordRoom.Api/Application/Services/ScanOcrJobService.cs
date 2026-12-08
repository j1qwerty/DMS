using Hangfire;
using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;
using RecordRoom.Api.Infrastructure.Ocr;

namespace RecordRoom.Api.Application.Services;

public interface IScanOcrJobService
{
    Task<Result<ScanOcrJobDto>> QueueAsync(long scanId, ScanOcrJobInput input, CancellationToken ct = default);
    Task<ScanOcrJobDto?> LatestAsync(long scanId, string? sourceRevision = null,
        string? sourceVariant = null, CancellationToken ct = default);
    Task<ScanOcrJobDto?> GetAsync(long scanId, Guid jobId, CancellationToken ct = default);
}

public sealed class ScanOcrJobService(
    AppDbContext db,
    IOcrEngineSelector engines,
    IBackgroundJobClient backgroundJobs,
    IAuditWriter audit,
    ILogger<ScanOcrJobService> logger) : IScanOcrJobService
{
    private static ScanOcrJobDto ToDto(ScanOcrJob job) => new(
        job.Id, job.ScanId, job.SourceRevision, job.SourceVariant, job.Engine, job.Languages, job.Model,
        job.Status, job.Stage, job.RequestedAt, job.StartedAt, job.FinishedAt, job.TotalPages,
        job.PagesCompleted, job.SavedPages, job.BlankPages, job.FailedPages, job.SkippedCorrections,
        job.ResultRevision, job.FailureCode, Outcome(job));

    private static string Outcome(ScanOcrJob job) => job.Status switch
    {
        "Queued" or "Running" => "pending",
        "Failed" => "failed",
        _ when job.SavedPages > 0 => "recognized",
        _ when job.BlankPages > 0 => "blank",
        _ when job.SkippedCorrections > 0 => "correction_preserved",
        _ => "completed",
    };

    public async Task<Result<ScanOcrJobDto>> QueueAsync(
        long scanId, ScanOcrJobInput input, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedSourceRevision))
            return Result<ScanOcrJobDto>.Fail("Reload the scan before requesting OCR.", "expectedSourceRevision");
        var variant = input.SourceVariant?.Trim().ToLowerInvariant();
        if (variant is not ("original" or "processed"))
            return Result<ScanOcrJobDto>.Fail("Choose the original or processed scan source.", "sourceVariant");

        var page = await db.ScanPages.AsNoTracking().FirstOrDefaultAsync(row => row.Id == scanId, ct);
        if (page is null) return Result<ScanOcrJobDto>.Fail("Scan page not found.", "scanId");
        if (page.Status is PageStatus.Approved or PageStatus.Active)
            return Result<ScanOcrJobDto>.Fail("OCR cannot change the text for an approved scan.", "expectedSourceRevision");
        var sourceKey = variant == "processed" ? page.ProcessedStorageKey : page.StorageKey;
        if (string.IsNullOrWhiteSpace(sourceKey))
            return Result<ScanOcrJobDto>.Fail("The selected source has no stored scan.", "sourceVariant");
        var currentRevision = ScanRevision.Source(page);
        if (!string.Equals(currentRevision, input.ExpectedSourceRevision, StringComparison.Ordinal))
            return Result<ScanOcrJobDto>.Fail(
                $"The scan source changed (current revision {currentRevision}). Reload before requesting OCR.",
                "expectedSourceRevision");

        var active = await db.ScanOcrJobs.AsNoTracking()
            .Where(job => job.ScanId == scanId && job.SourceRevision == currentRevision
                && job.SourceVariant == variant && (job.Status == "Queued" || job.Status == "Running"))
            .OrderByDescending(job => job.RequestedAt).FirstOrDefaultAsync(ct);
        if (active is not null) return Result<ScanOcrJobDto>.Ok(ToDto(active));

        var engine = await engines.GetAsync(ct);
        var model = OcrEngineNames.ModelLabel(engine.Name);
        var job = new ScanOcrJob
        {
            Id = Guid.NewGuid(),
            ScanId = scanId,
            SourceRevision = currentRevision,
            SourceVariant = variant,
            SourceStorageKey = sourceKey,
            Engine = engine.Name,
            Languages = engine.Languages,
            Model = model,
            ExpectedTextRevision = page.OcrRevision,
            ResultRevision = page.OcrRevision,
            RequestedAt = DateTime.UtcNow,
            TotalPages = 1,
        };
        db.ScanOcrJobs.Add(job);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.Entry(job).State = EntityState.Detached;
            active = await db.ScanOcrJobs.AsNoTracking()
                .Where(candidate => candidate.ScanId == scanId && candidate.SourceRevision == currentRevision
                    && candidate.SourceVariant == variant
                    && (candidate.Status == "Queued" || candidate.Status == "Running"))
                .OrderByDescending(candidate => candidate.RequestedAt).FirstOrDefaultAsync(ct);
            if (active is not null) return Result<ScanOcrJobDto>.Ok(ToDto(active));
            return Result<ScanOcrJobDto>.Fail("OCR could not be queued. Try again.", "ocr");
        }

        try
        {
            backgroundJobs.Enqueue<ScanProcessingJobs>(worker =>
                worker.ProcessScanOcrJobAsync(scanId, job.Id, CancellationToken.None));
            job.LastEnqueuedAt = DateTime.UtcNow;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not queue scan OCR job {JobId} for scan {ScanId}.", job.Id, scanId);
            job.FailureCode = "dispatch_failed";
            job.LastEnqueuedAt = DateTime.UtcNow;
        }

        await audit.LogAsync(db, AuditAction.Update, "FileScanPage", scanId.ToString(),
            $"ocrRevision={page.OcrRevision}; source={variant}", "scan OCR queued",
            $"Queued scan OCR job {job.Id} for page {page.PageNo} of {page.Barcode}", ct);
        await db.SaveChangesAsync(ct);
        return Result<ScanOcrJobDto>.Ok(ToDto(job));
    }

    public async Task<ScanOcrJobDto?> LatestAsync(
        long scanId, string? sourceRevision = null, string? sourceVariant = null, CancellationToken ct = default)
    {
        if (!await db.ScanPages.AsNoTracking().AnyAsync(page => page.Id == scanId, ct)) return null;
        var jobs = db.ScanOcrJobs.AsNoTracking().Where(candidate => candidate.ScanId == scanId);
        if (!string.IsNullOrWhiteSpace(sourceRevision) && !string.IsNullOrWhiteSpace(sourceVariant))
            jobs = jobs.Where(candidate => candidate.SourceRevision == sourceRevision
                && candidate.SourceVariant == sourceVariant.Trim().ToLowerInvariant());
        else if (!string.IsNullOrWhiteSpace(sourceRevision) || !string.IsNullOrWhiteSpace(sourceVariant))
            return null;
        var job = await jobs.OrderByDescending(candidate => candidate.RequestedAt)
            .ThenByDescending(candidate => candidate.Id).FirstOrDefaultAsync(ct);
        return job is null ? null : ToDto(job);
    }

    public async Task<ScanOcrJobDto?> GetAsync(long scanId, Guid jobId, CancellationToken ct = default)
    {
        var job = await db.ScanOcrJobs.AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.ScanId == scanId && candidate.Id == jobId, ct);
        return job is null ? null : ToDto(job);
    }
}
