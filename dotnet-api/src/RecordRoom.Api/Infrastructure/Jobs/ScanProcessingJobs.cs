using System.Text.Json;
using System.Text;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Data;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Ocr;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Infrastructure.Jobs;

/// <summary>
/// Background scan processing: the OCR pass that used to run inside the upload
/// request. A multi-page Hindi scan can take minutes through tesseract, so the
/// upload now stores the document, marks the page "Processing" and returns
/// immediately; this job rasterizes and OCRs the stored bytes, writes the text
/// and moves the page to its real status. The frontend hears the
/// "page.processed" announcement on the digitization channel and refreshes.
///
/// In-memory Hangfire storage (the default) loses enqueued jobs on restart; a
/// page stuck on "Processing" after a crash is recovered by re-running OCR from
/// the studio or the OCR screen (both set the text and status directly).
/// </summary>
public class ScanProcessingJobs(
    IServiceProvider services,
    ILogger<ScanProcessingJobs> logger)
{
    // Keep orphan reconciliation bounded even if persisted PDF metadata is invalid.
    // This matches OcrTextExtractor's hard PDF page ceiling.
    private const int MaxStudioImportPagesForCleanup = 100;
    private const int StudioImportCleanupJobsPerReconcile = 1;
    private const int MaxStudioImportCleanupAttempts = 5;
    private const int StudioImportCleanupLeaseMinutes = 30;
    private static readonly TimeSpan StudioImportCleanupInitialBackoff = TimeSpan.FromMinutes(2);
    private const int ProcessedScanBlobCleanupLeaseMinutes = 30;
    private const int MaxOcrJobAttempts = 3;
    private const int OcrRecoveryBatchSize = 100;
    private const string InterruptedAttemptsExhausted = "interrupted_attempts_exhausted";
    private sealed record DocumentOcrPassOutcome(
        int? TotalPages, int PagesCompleted, int ResultRevision, string? FailureCode, int PagesFailed = 0);

    /// <summary>
    /// Extracts the text of one stored scan page. The status the page lands on
    /// follows the same rule as the upload path: a duplicate when an active
    /// version of the same page exists, pending review otherwise — recomputed
    /// here so the job is self-contained.
    /// </summary>
    [Hangfire.DisableConcurrentExecution(timeoutInSeconds: 600)]
    public async Task ExtractOcrAsync(long scanId, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var ocr = scope.ServiceProvider.GetRequiredService<IOcrService>();
        var audit = scope.ServiceProvider.GetRequiredService<IAuditWriter>();
        var configuration = scope.ServiceProvider
            .GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>();

        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        // Gone, or already finished by another path (manual re-run): nothing to do.
        if (page is null || page.StorageKey is null || page.Status != PageStatus.Processing) return;

        var originalOcrText = page.OcrText;
        var originalOcrRevision = page.OcrRevision;
        var text = "";
        if (configuration.GetValue("Ocr:Enabled", true))
        {
            try
            {
                var extraction = await ocr.ExtractAsync(
                    page.StorageKey, page.ContentType ?? "application/octet-stream", ct);
                text = extraction.Text;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Best effort, exactly like the old inline pass: an OCR failure
                // must never leave the page stuck or the job retrying forever.
                logger.LogWarning("Background OCR failed for scan {ScanId} with category {FailureCategory}.",
                    scanId, ClassifyOcrFailure(ex));
            }
        }

        await db.Entry(page).ReloadAsync(ct);
        if (db.Entry(page).State == EntityState.Detached || page.Status != PageStatus.Processing) return;
        if (!string.IsNullOrWhiteSpace(text)
            && string.IsNullOrWhiteSpace(page.OcrText)
            && page.OcrText == originalOcrText
            && page.OcrRevision == originalOcrRevision
            && page.OcrTextSource != "manual")
        {
            page.OcrText = text;
            page.OcrRevision++;
            page.OcrTextSource = "machine";
        }

        // Recheck after OCR and the page reload: a reviewer may have approved
        // or retired a sibling while recognition was running.
        var hasActiveSibling = await db.ScanPages.AnyAsync(
            p => p.Barcode == page.Barcode && p.PageNo == page.PageNo
                && p.Status == PageStatus.Active && p.Id != page.Id, ct);
        page.Status = hasActiveSibling ? PageStatus.Duplicate : PageStatus.PendingReview;
        await db.SaveChangesAsync(ct);

        try
        {
            await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.processed",
                page.Id.ToString(), $"Scan processed: {page.FileName}");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not announce OCR completion for scan {ScanId}.", scanId);
        }

        logger.LogInformation("Background OCR finished for scan {ScanId} ({Status}, {Chars} characters).",
            scanId, page.Status, text.Length);
    }

    /// <summary>Queues unfinished attachments, including those created before database OCR.</summary>
    public async Task QueueUnprocessedDocumentsAsync(long afterId, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var jobs = scope.ServiceProvider.GetRequiredService<IBackgroundJobClient>();
        var selector = scope.ServiceProvider.GetRequiredService<IOcrEngineSelector>();
        var documents = await db.FileDocuments.AsNoTracking()
            .Where(d => d.Id > afterId && (d.OcrProcessedAt == null || d.ImportToStudio))
            .OrderBy(d => d.Id).Take(100)
            .Select(d => new
            {
                d.Id,
                d.RecordFileId,
                d.Version,
                d.PageCount,
                d.ContentType,
                d.OcrProcessedAt,
                d.ImportToStudio,
            }).ToArrayAsync(ct);
        foreach (var candidate in documents)
        {
            // Keep Studio imports on the existing importer path, which also creates scan pages.
            if (candidate.ImportToStudio)
            {
                jobs.Enqueue<ScanProcessingJobs>(job => job.ExtractDocumentOcrAsync(
                    candidate.Id, CancellationToken.None));
                continue;
            }

            if (candidate.OcrProcessedAt is not null) continue;

            // A fresh successful legacy Hangfire pass can finish between startup's keyset
            // read and this materialization. Recheck before creating durable intent.
            var source = await db.FileDocuments.AsNoTracking()
                .Where(d => d.Id == candidate.Id && d.OcrProcessedAt == null && !d.ImportToStudio)
                .Select(d => new { d.RecordFileId, d.Version, d.PageCount, d.ContentType })
                .SingleOrDefaultAsync(ct);
            if (source is null) continue;

            if (await db.DocumentOcrJobs.AsNoTracking()
                    .AnyAsync(job => job.DocumentId == candidate.Id, ct))
                continue;

            IOcrEngine? engine = null;
            try
            {
                engine = await selector.GetAsync(ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Match upload behavior: retain a durable job even if the engine cannot
                // currently be selected; the worker/reconciler will expose its outcome.
                logger.LogWarning(ex,
                    "Could not snapshot the OCR engine for backfilled document {DocumentId}.", candidate.Id);
            }

            var requestedAt = DateTime.UtcNow;
            var engineName = engine?.Name;
            var documentJob = new DocumentOcrJob
            {
                Id = CreateBackfillOcrJobId(candidate.Id, source.Version),
                RecordFileId = source.RecordFileId,
                DocumentId = candidate.Id,
                SourceVersion = source.Version,
                Engine = engineName,
                Languages = engine?.Languages,
                Model = engineName is null ? null : OcrEngineNames.ModelLabel(engineName),
                RequestedAt = requestedAt,
                TotalPages = source.PageCount ?? (source.ContentType.StartsWith(
                    "image/", StringComparison.OrdinalIgnoreCase) ? 1 : null),
            };
            db.DocumentOcrJobs.Add(documentJob);
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException)
            {
                db.Entry(documentJob).State = EntityState.Detached;
                // The filtered active-job index cannot catch a very fast completed winner.
                // Suppress only when the deterministic ID or any history row is now visible.
                if (await db.DocumentOcrJobs.AsNoTracking()
                        .AnyAsync(job => job.DocumentId == candidate.Id, ct))
                    continue;
                throw;
            }

            try
            {
                jobs.Enqueue<ScanProcessingJobs>(job => job.ReextractDocumentOcrJobAsync(
                    candidate.Id, documentJob.Id, CancellationToken.None));
                documentJob.LastEnqueuedAt = DateTime.UtcNow;
                await db.SaveChangesAsync(ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                documentJob.Stage = "Dispatch pending";
                documentJob.FailureCode = "dispatch_pending";
                await db.SaveChangesAsync(CancellationToken.None);
                logger.LogWarning(ex,
                    "Could not dispatch backfilled OCR job {JobId}; category {FailureCategory}.",
                    documentJob.Id, "dispatch_failed");
            }
        }

        if (documents.Length == 100)
        {
            var lastId = documents[^1].Id;
            jobs.Enqueue<ScanProcessingJobs>(job => job.QueueUnprocessedDocumentsAsync(lastId, CancellationToken.None));
        }
    }

    private static Guid CreateBackfillOcrJobId(long documentId, int version)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(
            $"recordroom-attachment-ocr-backfill:{documentId}:{version}"));
        return new Guid(bytes.AsSpan(0, 16));
    }

    [DisableConcurrentExecution("recordroom-document-ocr", 600)]
    [AutomaticRetry(Attempts = 2)]
    public async Task ExtractDocumentOcrAsync(long documentId, CancellationToken ct = default)
    {
        var outcome = await ProcessDocumentAsync(documentId, rerun: false, ct);
        if (outcome.FailureCode is not null)
            throw new InvalidOperationException($"Document OCR processing failed ({outcome.FailureCode}).");
    }

    [DisableConcurrentExecution("recordroom-document-ocr", 600)]
    [AutomaticRetry(Attempts = 2)]
    public async Task ReextractDocumentOcrAsync(long documentId, CancellationToken ct = default)
    {
        var outcome = await ProcessDocumentAsync(documentId, rerun: true, ct);
        if (outcome.FailureCode is not null)
            throw new InvalidOperationException($"Document OCR processing failed ({outcome.FailureCode}).");
    }

    [DisableConcurrentExecution("recordroom-document-ocr", 600)]
    [AutomaticRetry(Attempts = 0)]
    public async Task ReextractDocumentOcrJobAsync(
        long documentId, Guid jobId, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var job = await db.DocumentOcrJobs.FirstOrDefaultAsync(candidate =>
            candidate.Id == jobId && candidate.DocumentId == documentId, ct);
        // A recovered invocation can continue an interrupted attempt, while a
        // duplicate that acquires the lock after completion sees the terminal
        // state and exits. The conditional update is the authoritative claim:
        // multiple Hangfire servers cannot all start the same queued or stale
        // attempt based on the same earlier read.
        if (job is null) return;
        var configuration = scope.ServiceProvider
            .GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>();
        var staleMinutes = Math.Clamp(configuration.GetValue("Ocr:JobStaleMinutes", 15), 2, 1440);
        var now = DateTime.UtcNow;
        var staleBefore = now.AddMinutes(-staleMinutes);
        var claimed = await db.DocumentOcrJobs
            .Where(candidate => candidate.Id == jobId && candidate.DocumentId == documentId
                && candidate.AttemptCount < MaxOcrJobAttempts
                && ((candidate.Status == "Queued"
                        && (candidate.NextAttemptAt == null || candidate.NextAttemptAt <= now))
                    || (candidate.Status == "Running"
                        && (candidate.HeartbeatAt == null || candidate.HeartbeatAt <= staleBefore))))
            .ExecuteUpdateAsync(update => update
                .SetProperty(candidate => candidate.Status, "Running")
                .SetProperty(candidate => candidate.Stage, "Processing")
                .SetProperty(candidate => candidate.StartedAt, candidate => candidate.StartedAt ?? now)
                .SetProperty(candidate => candidate.AttemptCount, candidate => candidate.AttemptCount + 1)
                .SetProperty(candidate => candidate.HeartbeatAt, now)
                .SetProperty(candidate => candidate.LastEnqueuedAt, (DateTime?)null)
                .SetProperty(candidate => candidate.NextAttemptAt, (DateTime?)null)
                .SetProperty(candidate => candidate.FailureCode, (string?)null), ct);
        if (claimed != 1) return;

        await db.Entry(job).ReloadAsync(ct);
        var startedAt = DateTime.UtcNow;
        var queueAgeMs = Math.Max(0, (startedAt - job.RequestedAt).TotalMilliseconds);
        var timer = Stopwatch.StartNew();

        DocumentOcrPassOutcome? outcome = null;
        string? failureCode = null;
        try
        {
            outcome = await ProcessTrackedDocumentOcrAsync(db, job, scope.ServiceProvider, ct);
            failureCode = outcome.FailureCode;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var category = ClassifyOcrFailure(ex);
            logger.LogWarning("OCR job {JobId} attempt failed with category {FailureCategory}.", jobId, category);
            await db.Entry(job).ReloadAsync(CancellationToken.None);
            if (job.AttemptCount < MaxOcrJobAttempts)
            {
                var delay = TimeSpan.FromSeconds(15 * Math.Pow(2, job.AttemptCount - 1));
                job.Status = "Queued";
                job.Stage = "Retry scheduled";
                job.FailureCode = category;
                job.HeartbeatAt = null;
                job.NextAttemptAt = DateTime.UtcNow + delay;
                job.FinishedAt = null;
                await db.SaveChangesAsync(CancellationToken.None);
                logger.LogInformation(
                    "OCR job {JobId} retry scheduled with category {FailureCategory} (attempt {Attempt}/3, delaySeconds {DelaySeconds}, queueAgeMs {QueueAgeMs}, durationMs {DurationMs}).",
                    jobId, category, job.AttemptCount, delay.TotalSeconds, queueAgeMs, timer.Elapsed.TotalMilliseconds);
                return;
            }
            failureCode = category;
        }
        catch (OperationCanceledException)
        {
            logger.LogWarning("OCR job {JobId} was interrupted; recovery will use its persisted checkpoint.", jobId);
            // A canceled worker is known to have stopped, unlike a fresh heartbeat
            // from a worker that may still be processing. Clear the lease so a
            // recovered invocation can claim it immediately and resume from the
            // last page outcome committed by RecordPageAsync.
            await db.Entry(job).ReloadAsync(CancellationToken.None);
            if (job.Status == "Running")
            {
                job.HeartbeatAt = null;
                await db.SaveChangesAsync(CancellationToken.None);
            }
            throw;
        }

        job.Status = failureCode is null ? "Completed" : "Failed";
        job.Stage = failureCode is null && outcome?.PagesFailed > 0
            ? "Completed with page failures"
            : job.Status;
        job.FailureCode = failureCode;
        job.FinishedAt = DateTime.UtcNow;
        job.HeartbeatAt = DateTime.UtcNow;
        job.NextAttemptAt = null;
        if (outcome is not null)
        {
            job.TotalPages = outcome.TotalPages ?? job.TotalPages;
            job.PagesCompleted = outcome.PagesCompleted;
            job.ResultRevision = outcome.ResultRevision;
        }
        await db.SaveChangesAsync(CancellationToken.None);
        await PublishDocumentOcrRefreshHintAsync(
            scope.ServiceProvider, job.RecordFileId, "document.ocr.job.updated");
        timer.Stop();
        logger.LogInformation(
            "OCR job {JobId} completed lifecycle with status {Status}, category {FailureCategory}, queueAgeMs {QueueAgeMs}, durationMs {DurationMs}, attempt {Attempt}, pagesCompleted {PagesCompleted}.",
            jobId, job.Status, job.FailureCode ?? "none", queueAgeMs, timer.Elapsed.TotalMilliseconds,
            job.AttemptCount, job.PagesCompleted);
    }

    public async Task RecoverAttachmentOcrJobsAsync(CancellationToken ct = default)
    {
        await ReconcileAttachmentOcrJobsAsync(startupRecovery: true, ct);
    }

    public async Task ReconcileAttachmentOcrJobsAsync(CancellationToken ct = default) =>
        await ReconcileAttachmentOcrJobsAsync(startupRecovery: false, ct);

    private async Task ReconcileAttachmentOcrJobsAsync(bool startupRecovery, CancellationToken ct)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var queue = scope.ServiceProvider.GetRequiredService<IBackgroundJobClient>();
        var configuration = scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>();
        var now = DateTime.UtcNow;
        var staleMinutes = Math.Clamp(configuration.GetValue("Ocr:JobStaleMinutes", 15), 2, 1440);
        var dispatchMinutes = Math.Clamp(configuration.GetValue("Ocr:JobDispatchRetryMinutes", 2), 1, 60);
        var staleBefore = now.AddMinutes(-staleMinutes);
        var dispatchBefore = now.AddMinutes(-dispatchMinutes);
        await db.DocumentOcrJobs
            .Where(job => job.AttemptCount >= MaxOcrJobAttempts
                && ((job.Status == "Running" && (job.HeartbeatAt == null || job.HeartbeatAt <= staleBefore))
                    || (job.Status == "Queued" && (job.NextAttemptAt == null || job.NextAttemptAt <= now))))
            .ExecuteUpdateAsync(update => update
                .SetProperty(job => job.Status, "Failed")
                .SetProperty(job => job.Stage, "Failed")
                .SetProperty(job => job.FailureCode, InterruptedAttemptsExhausted)
                .SetProperty(job => job.FinishedAt, now)
                .SetProperty(job => job.HeartbeatAt, now)
                .SetProperty(job => job.NextAttemptAt, (DateTime?)null)
                .SetProperty(job => job.LastEnqueuedAt, (DateTime?)null), ct);
        var pending = db.DocumentOcrJobs.AsNoTracking()
            .Where(job =>
                (job.Status == "Queued" && (job.NextAttemptAt == null || job.NextAttemptAt <= now)
                    && job.AttemptCount < MaxOcrJobAttempts
                    && (startupRecovery || job.LastEnqueuedAt == null || job.LastEnqueuedAt <= dispatchBefore))
                || (job.Status == "Running" && job.AttemptCount < MaxOcrJobAttempts
                    && (job.HeartbeatAt == null || job.HeartbeatAt <= staleBefore)
                    && (startupRecovery || job.LastEnqueuedAt == null || job.LastEnqueuedAt <= dispatchBefore)))
            .OrderBy(job => job.RequestedAt)
            .Take(OcrRecoveryBatchSize)
            .Select(job => new { job.Id, job.DocumentId });
        await foreach (var job in pending.AsAsyncEnumerable().WithCancellation(ct))
        {
            try
            {
                var reserved = await db.DocumentOcrJobs.Where(row => row.Id == job.Id
                        && row.AttemptCount < MaxOcrJobAttempts
                        && ((row.Status == "Queued" && (row.NextAttemptAt == null || row.NextAttemptAt <= now))
                            || (row.Status == "Running" && (row.HeartbeatAt == null || row.HeartbeatAt <= staleBefore)))
                        && (row.LastEnqueuedAt == null || row.LastEnqueuedAt <= dispatchBefore))
                    .ExecuteUpdateAsync(update => update.SetProperty(row => row.LastEnqueuedAt, now), ct);
                if (reserved == 0) continue;
                queue.Enqueue<ScanProcessingJobs>(worker =>
                    worker.ReextractDocumentOcrJobAsync(job.DocumentId, job.Id, CancellationToken.None));
            }
            catch (Exception)
            {
                await db.DocumentOcrJobs.Where(row => row.Id == job.Id && row.LastEnqueuedAt == now)
                    .ExecuteUpdateAsync(update => update.SetProperty(row => row.LastEnqueuedAt, (DateTime?)null), ct);
                logger.LogWarning("Could not dispatch OCR job {JobId}; category {FailureCategory}.",
                    job.Id, "dispatch_failed");
                db.ChangeTracker.Clear();
            }
        }
    }

    [Hangfire.DisableConcurrentExecution("recordroom-scan-ocr-jobs", 600)]
    [AutomaticRetry(Attempts = 0)]
    public async Task ProcessScanOcrJobAsync(long scanId, Guid jobId, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var job = await db.ScanOcrJobs.FirstOrDefaultAsync(
            candidate => candidate.Id == jobId && candidate.ScanId == scanId, ct);
        if (job is null) return;

        var configuration = scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>();
        var now = DateTime.UtcNow;
        var staleMinutes = Math.Clamp(configuration.GetValue("Ocr:JobStaleMinutes", 15), 2, 1440);
        var staleBefore = now.AddMinutes(-staleMinutes);
        var claimed = await db.ScanOcrJobs.Where(candidate => candidate.Id == jobId
                && candidate.ScanId == scanId && candidate.AttemptCount < MaxOcrJobAttempts
                && ((candidate.Status == "Queued"
                        && (candidate.NextAttemptAt == null || candidate.NextAttemptAt <= now))
                    || (candidate.Status == "Running"
                        && (candidate.HeartbeatAt == null || candidate.HeartbeatAt <= staleBefore))))
            .ExecuteUpdateAsync(update => update
                .SetProperty(candidate => candidate.Status, "Running")
                .SetProperty(candidate => candidate.Stage, "Recognizing")
                .SetProperty(candidate => candidate.StartedAt, candidate => candidate.StartedAt ?? now)
                .SetProperty(candidate => candidate.AttemptCount, candidate => candidate.AttemptCount + 1)
                .SetProperty(candidate => candidate.HeartbeatAt, now)
                .SetProperty(candidate => candidate.LastEnqueuedAt, (DateTime?)null)
                .SetProperty(candidate => candidate.NextAttemptAt, (DateTime?)null)
                .SetProperty(candidate => candidate.FailureCode, (string?)null), ct);
        if (claimed != 1) return;
        await db.Entry(job).ReloadAsync(ct);

        try
        {
        var requestedAt = job.RequestedAt;
        var startedAt = DateTime.UtcNow;
        var queueAgeMs = Math.Max(0, (startedAt - requestedAt).TotalMilliseconds);
        var timer = Stopwatch.StartNew();
        var page = await db.ScanPages.AsNoTracking().SingleOrDefaultAsync(row => row.Id == scanId, ct);
        string? failureCode = null;
        OcrExtraction? extraction = null;
        if (page is null)
        {
            failureCode = "source_missing";
        }
        else
        {
            var sourceKey = job.SourceVariant == "processed" ? page.ProcessedStorageKey : page.StorageKey;
            if (!string.Equals(ScanRevision.Source(page), job.SourceRevision, StringComparison.Ordinal)
                || !string.Equals(sourceKey, job.SourceStorageKey, StringComparison.Ordinal))
            {
                failureCode = "source_changed";
            }
            else if (!scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>()
                         .GetValue("Ocr:Enabled", true))
            {
                failureCode = "engine_disabled";
            }
            else
            {
                var selector = scope.ServiceProvider.GetRequiredService<IOcrEngineSelector>();
                var engine = await selector.GetAsync(job.Engine, ct);
                if (!engine.Describe().Available)
                {
                    failureCode = "engine_unavailable";
                }
                else
                {
                    var store = scope.ServiceProvider.GetRequiredService<IPrivateDocumentStore>();
                    await using var stream = await store.OpenReadAsync(job.SourceStorageKey, ct);
                    if (stream is null)
                    {
                        failureCode = "source_missing";
                    }
                    else
                    {
                        try
                        {
                            var bytes = await OcrTextExtractor.ReadBoundedInputAsync(stream, ct);
                            var extractor = scope.ServiceProvider.GetRequiredService<OcrTextExtractor>();
                            extraction = await extractor.ExtractAsync(bytes,
                                job.SourceVariant == "processed" ? "image/png" : page.ContentType ?? "application/octet-stream",
                                ct, job.SourceVariant == "processed" ? null : page.PageIndex,
                                job.Engine, job.Languages);
                        }
                        catch (OcrEngineTimeoutException)
                        {
                            logger.LogWarning("Scan OCR job {JobId} failed with category {FailureCategory}.", jobId, "engine_timeout");
                            failureCode = "engine_timeout";
                        }
                        catch (OcrEngineDisabledException)
                        {
                            logger.LogWarning("Scan OCR job {JobId} failed with category {FailureCategory}.", jobId, "engine_disabled");
                            failureCode = "engine_disabled";
                        }
                        catch (OcrEngineException)
                        {
                            logger.LogWarning("Scan OCR job {JobId} failed with category {FailureCategory}.", jobId, "engine_failed");
                            failureCode = "engine_failed";
                        }
                        catch (OcrFormatException)
                        {
                            logger.LogWarning("Scan OCR job {JobId} failed with category {FailureCategory}.", jobId, "format_invalid");
                            failureCode = "format_invalid";
                        }
                        catch (OcrResourceLimitException)
                        {
                            logger.LogWarning("Scan OCR job {JobId} failed with category {FailureCategory}.", jobId, "resource_limit");
                            failureCode = "resource_limit";
                        }
                        catch (Exception ex) when (ex is not OperationCanceledException)
                        {
                            logger.LogWarning("Scan OCR job {JobId} failed with category {FailureCategory}.", jobId, "recognition_failed");
                            failureCode = "recognition_failed";
                        }
                    }
                }
            }
        }

        if (failureCode is not null)
        {
            var terminal = await FinishScanOcrFailureAsync(db, job, failureCode);
            timer.Stop();
            logger.LogWarning(
                "Scan OCR job {JobId} ended with status {Status}, category {FailureCategory}, attempt {Attempt}, queueAgeMs {QueueAgeMs}, durationMs {DurationMs}.",
                jobId, terminal ? "Failed" : "Queued", failureCode, job.AttemptCount, queueAgeMs,
                timer.Elapsed.TotalMilliseconds);
            return;
        }

        var fileId = page is null ? null : await db.Files.AsNoTracking()
            .Where(file => file.Barcode == page.Barcode).Select(file => (int?)file.Id).FirstOrDefaultAsync(ct);
        if (fileId is null)
        {
            await FinishScanOcrFailureAsync(db, job, "source_missing");
            return;
        }

        await using var tx = await ScanRevision.BeginSourceWriteAsync(db, ct);
        if (!await ScanRevision.LockWorkspaceAndSourceAsync(db, fileId.Value, scanId, ct))
        {
            await tx.RollbackAsync(ct);
            await FinishScanOcrFailureAsync(db, job, "source_busy");
            return;
        }

        var currentPage = await db.ScanPages.FirstOrDefaultAsync(row => row.Id == scanId, ct);
        if (currentPage is null
            || !string.Equals(ScanRevision.Source(currentPage), job.SourceRevision, StringComparison.Ordinal)
            || !string.Equals(job.SourceVariant == "processed" ? currentPage.ProcessedStorageKey : currentPage.StorageKey,
                job.SourceStorageKey, StringComparison.Ordinal))
        {
            await tx.RollbackAsync(ct);
            db.ChangeTracker.Clear();
            job = await db.ScanOcrJobs.SingleAsync(row => row.Id == jobId, ct);
            await FinishScanOcrFailureAsync(db, job, "source_changed");
            return;
        }

        if (currentPage.Status is PageStatus.Approved or PageStatus.Active)
        {
            job.Status = "Failed";
            job.Stage = "Failed";
            job.FailureCode = "page_approved";
            job.PagesCompleted = 1;
            job.FailedPages = 1;
            job.ResultRevision = currentPage.OcrRevision;
            job.FinishedAt = DateTime.UtcNow;
            job.HeartbeatAt = job.FinishedAt;
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return;
        }

        job.PagesCompleted = 1;
        job.ResultRevision = currentPage.OcrRevision;
        var protectedExistingText = currentPage.OcrTextSource == "manual"
            || (currentPage.OcrTextSource == "legacy_unknown"
                && !string.IsNullOrWhiteSpace(currentPage.OcrText));
        if (currentPage.OcrRevision != job.ExpectedTextRevision || protectedExistingText)
        {
            job.SkippedCorrections = 1;
            await scope.ServiceProvider.GetRequiredService<IAuditWriter>().LogAsync(
                db, AuditAction.Update, "FileScanPage", scanId.ToString(),
                $"revision={currentPage.OcrRevision}; source={currentPage.OcrTextSource}",
                $"OCR job {jobId} skipped; existing text was protected",
                $"Scan OCR job preserved current text for page {currentPage.PageNo} of {currentPage.Barcode}", ct);
        }
        else if (extraction!.Found)
        {
            if (!string.Equals(currentPage.OcrText, extraction.Text, StringComparison.Ordinal))
            {
                var before = string.IsNullOrWhiteSpace(currentPage.OcrText)
                    ? "no text"
                    : $"{currentPage.OcrText.Length} characters";
                currentPage.OcrText = extraction.Text;
                currentPage.OcrRevision++;
                currentPage.OcrTextSource = "machine";
                await scope.ServiceProvider.GetRequiredService<IAuditWriter>().LogAsync(
                    db, AuditAction.Update, "FileScanPage", scanId.ToString(), before,
                    $"{extraction.Text.Length} characters; revision={currentPage.OcrRevision}",
                    $"OCR job {jobId} saved {job.SourceVariant} text for page {currentPage.PageNo} of {currentPage.Barcode}", ct);
            }
            job.SavedPages = 1;
            job.ResultRevision = currentPage.OcrRevision;
        }
        else
        {
            job.BlankPages = 1;
        }

        job.Status = "Completed";
        job.Stage = "Completed";
        job.FinishedAt = DateTime.UtcNow;
        job.HeartbeatAt = job.FinishedAt;
        job.NextAttemptAt = null;
        job.LastEnqueuedAt = null;
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        timer.Stop();
        logger.LogInformation(
            "Scan OCR job {JobId} completed with queueAgeMs {QueueAgeMs}, durationMs {DurationMs}, pagesCompleted {PagesCompleted}, savedPages {SavedPages}, blankPages {BlankPages}, failedPages {FailedPages}.",
            jobId, queueAgeMs, timer.Elapsed.TotalMilliseconds, job.PagesCompleted, job.SavedPages,
            job.BlankPages, job.FailedPages);
        try
        {
            await scope.ServiceProvider.GetRequiredService<IAuditWriter>().AnnounceAsync(
                RealtimeChannels.Digitization, "scan.ocr.job.updated", job.Id.ToString(),
                $"Scan OCR job completed for scan {scanId}.");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not announce scan OCR job {JobId} completion.", jobId);
        }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            var category = ClassifyOcrFailure(ex);
            logger.LogWarning("Scan OCR job {JobId} attempt failed with category {FailureCategory}.", jobId, category);
            await db.Entry(job).ReloadAsync(CancellationToken.None);
            await FinishScanOcrFailureAsync(db, job, category);
        }
    }

    public async Task RecoverScanOcrJobsAsync(CancellationToken ct = default) =>
        await ReconcileScanOcrJobsAsync(startupRecovery: true, ct);

    public async Task ReconcileScanOcrJobsAsync(CancellationToken ct = default) =>
        await ReconcileScanOcrJobsAsync(startupRecovery: false, ct);

    /// <summary>Dispatches durable Studio PDF imports left requested or interrupted by a restart.</summary>
    public async Task ReconcileStudioPdfImportJobsAsync(CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var queue = scope.ServiceProvider.GetRequiredService<IBackgroundJobClient>();
        var now = DateTime.UtcNow;
        var staleBefore = now.AddMinutes(-15);
        await db.StudioPdfImportJobs
            .Where(job => job.Status == "Running"
                && ((job.HeartbeatAt != null && job.HeartbeatAt <= staleBefore)
                    || (job.HeartbeatAt == null
                        && (job.StartedAt == null || job.StartedAt <= staleBefore))))
            .ExecuteUpdateAsync(update => update
                .SetProperty(job => job.Status, "Queued")
                .SetProperty(job => job.Stage, "Recovery queued")
                .SetProperty(job => job.StartedAt, (DateTime?)null)
                .SetProperty(job => job.HeartbeatAt, (DateTime?)null), ct);
        var pending = await db.StudioPdfImportJobs.AsNoTracking()
            .Where(job => job.Status == "Requested" || job.Status == "Queued")
            .OrderBy(job => job.RequestedAt)
            .Take(100)
            .Select(job => new { job.Id, job.DocumentId })
            .ToArrayAsync(ct);
        foreach (var job in pending)
        {
            try
            {
                queue.Enqueue<ScanProcessingJobs>(worker =>
                    worker.ImportStudioPdfAsync(job.DocumentId, job.Id, CancellationToken.None));
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not redispatch Studio PDF import job {JobId}.", job.Id);
            }
        }

        // Reconcile one ordered failed job per tick so no pass checks more than 100
        // deterministic keys. Failed attempts move into the future, allowing later
        // failed jobs to be selected on following ticks.
        var cleanupJobs = await db.StudioPdfImportJobs.AsNoTracking()
            .Where(job => job.Status == "Failed" && job.RasterCleanupPending
                && (job.TotalPages > 0 || db.StudioPdfImportStagedPages.Any(page => page.JobId == job.Id)
                    || db.StudioPdfImportBlobKeys.Any(key => key.JobId == job.Id))
                && job.RasterCleanupAttempts < MaxStudioImportCleanupAttempts
                && job.RasterCleanupNextAttemptAt <= DateTime.UtcNow
                && (job.RasterCleanupLeaseUntil == null || job.RasterCleanupLeaseUntil <= DateTime.UtcNow))
            .OrderBy(job => job.RasterCleanupNextAttemptAt)
            .ThenBy(job => job.FinishedAt)
            .ThenBy(job => job.Id)
            .Take(StudioImportCleanupJobsPerReconcile)
            .Select(job => job.Id)
            .ToArrayAsync(ct);
        var store = scope.ServiceProvider.GetRequiredService<IPrivateDocumentStore>();
        foreach (var cleanupJobId in cleanupJobs)
            await CleanupFailedStudioImportBlobsAsync(db, store, cleanupJobId);
    }

    /// <summary>Retries exact superseded scan-blob keys recorded by Studio replacement or revert.</summary>
    [DisableConcurrentExecution("recordroom-processed-scan-blob-cleanup", 1800)]
    [AutomaticRetry(Attempts = 0)]
    public async Task ReconcileProcessedScanBlobCleanupsAsync(CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var now = DateTime.UtcNow;
        var candidate = await db.ProcessedScanBlobCleanups.AsNoTracking()
            .Where(row => row.NextAttemptAt <= now && (row.LeaseUntil == null || row.LeaseUntil <= now))
            .OrderBy(row => row.NextAttemptAt)
            .ThenBy(row => row.Id)
            .Select(row => new { row.Id, row.StorageKey, row.Attempts })
            .FirstOrDefaultAsync(ct);
        if (candidate is null) return;

        var leaseUntil = now.AddMinutes(ProcessedScanBlobCleanupLeaseMinutes);
        var claimed = await db.ProcessedScanBlobCleanups
            .Where(row => row.Id == candidate.Id && row.Attempts == candidate.Attempts
                && row.NextAttemptAt <= now && (row.LeaseUntil == null || row.LeaseUntil <= now))
            .ExecuteUpdateAsync(update => update.SetProperty(row => row.LeaseUntil, leaseUntil), ct);
        if (claimed == 0) return;

        var referenced = await db.ScanPages.AsNoTracking().AnyAsync(row =>
                row.StorageKey == candidate.StorageKey || row.ProcessedStorageKey == candidate.StorageKey, ct)
            || await db.FileDocuments.AsNoTracking().AnyAsync(row => row.StorageKey == candidate.StorageKey, ct)
            || await db.Maps.AsNoTracking().AnyAsync(row => row.StorageKey == candidate.StorageKey, ct)
            || await db.Derivatives.AsNoTracking().AnyAsync(row => row.StorageKey == candidate.StorageKey, ct)
            || await db.StudioPdfImportStagedPages.AsNoTracking()
                .AnyAsync(row => row.StorageKey == candidate.StorageKey, ct)
            || await db.StudioPdfImportBlobKeys.AsNoTracking()
                .AnyAsync(row => row.StorageKey == candidate.StorageKey, ct)
            // Active OCR jobs pin their immutable source until processing is terminal.
            || await db.ScanOcrJobs.AsNoTracking().AnyAsync(row =>
                row.SourceStorageKey == candidate.StorageKey && row.Status != "Completed" && row.Status != "Failed", ct);
        if (referenced)
        {
            await db.ProcessedScanBlobCleanups
                .Where(row => row.Id == candidate.Id && row.LeaseUntil == leaseUntil)
                .ExecuteUpdateAsync(update => update
                    .SetProperty(row => row.NextAttemptAt, DateTime.UtcNow.AddHours(1))
                    .SetProperty(row => row.LeaseUntil, (DateTime?)null), ct);
            return;
        }

        var store = scope.ServiceProvider.GetRequiredService<IPrivateDocumentStore>();
        try
        {
            await store.DeleteAsync(candidate.StorageKey, ct);
            await db.ProcessedScanBlobCleanups
                .Where(row => row.Id == candidate.Id && row.LeaseUntil == leaseUntil)
                .ExecuteDeleteAsync(ct);
        }
        catch (Exception ex)
        {
            var attempts = candidate.Attempts == int.MaxValue ? int.MaxValue : candidate.Attempts + 1;
            var retryMinutes = Math.Min(60, 1 << Math.Clamp(attempts - 1, 0, 6));
            await db.ProcessedScanBlobCleanups
                .Where(row => row.Id == candidate.Id && row.LeaseUntil == leaseUntil)
                .ExecuteUpdateAsync(update => update
                    .SetProperty(row => row.Attempts, attempts)
                    .SetProperty(row => row.NextAttemptAt, DateTime.UtcNow.AddMinutes(retryMinutes))
                    .SetProperty(row => row.LeaseUntil, (DateTime?)null), ct);
            logger.LogWarning(ex,
                "Could not remove superseded processed scan blob for cleanup intent {CleanupId}; retry scheduled.",
                candidate.Id);
        }
    }

    [DisableConcurrentExecution("recordroom-studio-pdf-import", 1800)]
    [AutomaticRetry(Attempts = 0)]
    public async Task ImportStudioPdfAsync(long documentId, Guid jobId, CancellationToken ct = default)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IPrivateDocumentStore>();
        var job = await db.StudioPdfImportJobs.FirstOrDefaultAsync(row => row.Id == jobId
            && row.DocumentId == documentId, ct);
        if (job is null || job.Status is "Completed" or "Failed") return;

        var now = DateTime.UtcNow;
        var claimed = await db.StudioPdfImportJobs
            .Where(row => row.Id == jobId && (row.Status == "Requested" || row.Status == "Queued"))
            .ExecuteUpdateAsync(update => update
                .SetProperty(row => row.Status, "Running")
                .SetProperty(row => row.Stage, "Preparing")
                .SetProperty(row => row.StartedAt, now)
                .SetProperty(row => row.HeartbeatAt, now)
                .SetProperty(row => row.FinishedAt, (DateTime?)null)
                .SetProperty(row => row.FailureCode, (string?)null), ct);
        if (claimed == 0) return;
        job.Status = "Running";
        job.Stage = "Preparing";
        job.StartedAt = now;
        job.HeartbeatAt = now;
        db.Entry(job).State = EntityState.Detached;

        using var heartbeatStop = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var heartbeatTask = MaintainStudioImportHeartbeatAsync(jobId, heartbeatStop.Token);
        try
        {
            var outcome = await ProcessDocumentAsync(documentId, rerun: false, ct, jobId);
            if (outcome.FailureCode is not null)
                await FinishStudioImportFailureAsync(db, jobId, outcome.FailureCode, store);
            else if (job.Mode == "Replace")
            {
                var publicationJob = await db.StudioPdfImportJobs.AsNoTracking()
                    .FirstOrDefaultAsync(row => row.Id == jobId, ct);
                var failure = publicationJob is null
                    ? "job_missing"
                    : await PublishStagedStudioReplacementAsync(db, publicationJob, store, ct);
                if (failure is not null)
                    await FinishStudioImportFailureAsync(db, jobId, failure, store);
            }
        }
        catch (OperationCanceledException)
        {
            logger.LogWarning("Studio PDF import job {JobId} was interrupted; reconciliation will resume it.", jobId);
            throw;
        }
        catch (Exception ex)
        {
            var category = ClassifyOcrFailure(ex);
            logger.LogWarning("Studio PDF import job {JobId} failed with category {FailureCategory}.", jobId, category);
            await FinishStudioImportFailureAsync(db, jobId, category, store);
        }
        finally
        {
            await heartbeatStop.CancelAsync();
            try { await heartbeatTask; }
            catch (OperationCanceledException) when (heartbeatStop.IsCancellationRequested) { }
        }
    }

    private async Task MaintainStudioImportHeartbeatAsync(Guid jobId, CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(ct))
            {
                try
                {
                    using var scope = services.CreateScope();
                    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                    var now = DateTime.UtcNow;
                    await db.StudioPdfImportJobs
                        .Where(row => row.Id == jobId && row.Status == "Running")
                        .ExecuteUpdateAsync(update => update.SetProperty(row => row.HeartbeatAt, now), ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    logger.LogWarning(ex,
                        "Could not refresh the heartbeat for Studio PDF import job {JobId}.", jobId);
                }
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
    }

    private async Task FinishStudioImportFailureAsync(
        AppDbContext db, Guid jobId, string failureCode, IPrivateDocumentStore store)
    {
        var hasStagedKeys = await db.StudioPdfImportStagedPages.AsNoTracking()
            .AnyAsync(row => row.JobId == jobId, CancellationToken.None)
            || await db.StudioPdfImportBlobKeys.AsNoTracking()
                .AnyAsync(row => row.JobId == jobId, CancellationToken.None);
        var finishedAt = DateTime.UtcNow;
        var failed = await db.StudioPdfImportJobs.Where(row => row.Id == jobId && row.Status == "Running")
            .ExecuteUpdateAsync(update => update
                .SetProperty(row => row.Status, "Failed")
                .SetProperty(row => row.Stage, "Failed")
                .SetProperty(row => row.FailureCode, failureCode)
                .SetProperty(row => row.FinishedAt, finishedAt)
                .SetProperty(row => row.HeartbeatAt, finishedAt)
                .SetProperty(row => row.RasterCleanupPending,
                    row => hasStagedKeys || row.TotalPages.HasValue && row.TotalPages.Value > 0)
                .SetProperty(row => row.RasterCleanupAttempts, 0)
                .SetProperty(row => row.RasterCleanupNextAttemptAt,
                    row => hasStagedKeys || row.TotalPages.HasValue && row.TotalPages.Value > 0
                        ? DateTime.UtcNow : (DateTime?)null)
                .SetProperty(row => row.RasterCleanupLeaseUntil, (DateTime?)null), CancellationToken.None);
        if (failed > 0)
            await CleanupFailedStudioImportBlobsAsync(db, store, jobId);
    }

    /// <summary>
    /// Removes deterministic raster keys left before a scan-row checkpoint committed.
    /// This only runs after the durable job is Failed, and only within its known source
    /// page bound. Every candidate is checked against all scan rows before deletion.
    /// </summary>
    private async Task CleanupFailedStudioImportBlobsAsync(
        AppDbContext db, IPrivateDocumentStore store, Guid jobId)
    {
        var now = DateTime.UtcNow;
        var candidate = await db.StudioPdfImportJobs.AsNoTracking()
            .Where(row => row.Id == jobId && row.Status == "Failed" && row.RasterCleanupPending
                && (row.TotalPages > 0 || db.StudioPdfImportStagedPages.Any(page => page.JobId == row.Id)
                    || db.StudioPdfImportBlobKeys.Any(key => key.JobId == row.Id))
                && row.RasterCleanupAttempts < MaxStudioImportCleanupAttempts
                && row.RasterCleanupNextAttemptAt <= now
                && (row.RasterCleanupLeaseUntil == null || row.RasterCleanupLeaseUntil <= now))
            .Select(row => new { row.Id, row.RasterCleanupAttempts, row.TotalPages, row.Mode })
            .FirstOrDefaultAsync();
        if (candidate is null) return;

        var leaseUntil = now.AddMinutes(StudioImportCleanupLeaseMinutes);
        var claimed = await db.StudioPdfImportJobs
            .Where(row => row.Id == candidate.Id && row.Status == "Failed" && row.RasterCleanupPending
                && row.RasterCleanupAttempts == candidate.RasterCleanupAttempts
                && row.RasterCleanupNextAttemptAt <= now
                && (row.RasterCleanupLeaseUntil == null || row.RasterCleanupLeaseUntil <= now))
            .ExecuteUpdateAsync(update => update
                .SetProperty(row => row.RasterCleanupLeaseUntil, leaseUntil));
        if (claimed == 0) return;

        if (await db.StudioPdfImportBlobKeys.AsNoTracking().AnyAsync(row => row.JobId == candidate.Id))
        {
            await CleanupFailedStudioImportKeysAsync(db, store, candidate.Id, leaseUntil);
            return;
        }

        var totalPages = Math.Min(candidate.TotalPages ?? 0, MaxStudioImportPagesForCleanup);
        List<string> candidateKeys = [];
        if (candidate.Mode == "Replace")
            candidateKeys = await db.StudioPdfImportStagedPages.AsNoTracking()
                .Where(page => page.JobId == candidate.Id).OrderBy(page => page.Id)
                .Select(page => page.StorageKey)
                .Take(MaxStudioImportPagesForCleanup).ToListAsync();
        var deterministicKeys = Enumerable.Range(1, totalPages)
            .Select(pageIndex => PrivateDocumentStore.ImportedPdfPageStorageKey(candidate.Id, pageIndex));
        var keysToClean = candidateKeys.Concat(deterministicKeys)
            .Distinct(StringComparer.Ordinal).Take(MaxStudioImportPagesForCleanup);
        var deleteFailed = false;
        foreach (var (key, index) in keysToClean.Select((key, index) => (key, index)))
        {
            var referenced = await db.ScanPages.AsNoTracking().AnyAsync(row =>
                    row.StorageKey == key || row.ProcessedStorageKey == key)
                || await db.FileDocuments.AsNoTracking().AnyAsync(row => row.StorageKey == key)
                || await db.Maps.AsNoTracking().AnyAsync(row => row.StorageKey == key)
                || await db.Derivatives.AsNoTracking().AnyAsync(row => row.StorageKey == key)
                || await db.StudioPdfImportStagedPages.AsNoTracking().AnyAsync(row =>
                    row.JobId != candidate.Id && row.StorageKey == key);
            if (referenced)
            {
                await db.StudioPdfImportStagedPages
                    .Where(row => row.JobId == candidate.Id && row.StorageKey == key).ExecuteDeleteAsync();
                continue;
            }
            try
            {
                await store.DeleteAsync(key, CancellationToken.None);
                await db.StudioPdfImportStagedPages
                    .Where(row => row.JobId == candidate.Id && row.StorageKey == key).ExecuteDeleteAsync();
            }
            catch (Exception ex)
            {
                deleteFailed = true;
                logger.LogWarning(ex,
                    "Could not remove unreferenced Studio PDF import blob for job {JobId}, cleanup item {CleanupIndex}.",
                    candidate.Id, index + 1);
            }
        }

        var remainingStagedPages = candidate.Mode == "Replace"
            && await db.StudioPdfImportStagedPages.AsNoTracking()
                .AnyAsync(page => page.JobId == candidate.Id);
        var attemptsAfterPass = candidate.RasterCleanupAttempts + (deleteFailed ? 1 : 0);
        var exhausted = deleteFailed && attemptsAfterPass >= MaxStudioImportCleanupAttempts;
        var pendingMore = remainingStagedPages || deleteFailed && !exhausted;
        var nextAttemptAt = !pendingMore
            ? (DateTime?)null
            : DateTime.UtcNow.Add(deleteFailed
                ? StudioImportCleanupBackoff(attemptsAfterPass)
                : TimeSpan.FromSeconds(1));
        await db.StudioPdfImportJobs
            .Where(row => row.Id == candidate.Id && row.Status == "Failed" && row.RasterCleanupPending
                && row.RasterCleanupLeaseUntil == leaseUntil)
            .ExecuteUpdateAsync(update => update
                .SetProperty(row => row.RasterCleanupPending, pendingMore)
                .SetProperty(row => row.RasterCleanupAttempts, attemptsAfterPass)
                .SetProperty(row => row.RasterCleanupNextAttemptAt, nextAttemptAt)
                .SetProperty(row => row.RasterCleanupLeaseUntil, (DateTime?)null));
        if (exhausted)
            logger.LogError("Studio PDF import raster cleanup exhausted retries for job {JobId}.", candidate.Id);
    }

    private async Task CleanupFailedStudioImportKeysAsync(
        AppDbContext db, IPrivateDocumentStore store, Guid jobId, DateTime leaseUntil)
    {
        var now = DateTime.UtcNow;
        var candidates = await db.StudioPdfImportBlobKeys.AsNoTracking()
            .Where(row => row.JobId == jobId && row.CleanupAttempts < MaxStudioImportCleanupAttempts
                && row.CleanupNextAttemptAt <= now)
            .OrderBy(row => row.CleanupNextAttemptAt).ThenBy(row => row.Id)
            .Take(MaxStudioImportPagesForCleanup)
            .ToListAsync();
        foreach (var candidate in candidates)
        {
            var referenced = await db.ScanPages.AsNoTracking().AnyAsync(row =>
                    row.StorageKey == candidate.StorageKey || row.ProcessedStorageKey == candidate.StorageKey)
                || await db.FileDocuments.AsNoTracking().AnyAsync(row => row.StorageKey == candidate.StorageKey)
                || await db.Maps.AsNoTracking().AnyAsync(row => row.StorageKey == candidate.StorageKey)
                || await db.Derivatives.AsNoTracking().AnyAsync(row => row.StorageKey == candidate.StorageKey)
                || await db.StudioPdfImportStagedPages.AsNoTracking().AnyAsync(row =>
                    row.JobId != jobId && row.StorageKey == candidate.StorageKey)
                || await db.StudioPdfImportBlobKeys.AsNoTracking().AnyAsync(row =>
                    row.JobId != jobId && row.StorageKey == candidate.StorageKey);
            if (referenced)
            {
                await db.StudioPdfImportStagedPages
                    .Where(row => row.JobId == jobId && row.StorageKey == candidate.StorageKey).ExecuteDeleteAsync();
                await db.StudioPdfImportBlobKeys.Where(row => row.Id == candidate.Id).ExecuteDeleteAsync();
                continue;
            }

            try
            {
                await store.DeleteAsync(candidate.StorageKey, CancellationToken.None);
                await db.StudioPdfImportStagedPages
                    .Where(row => row.JobId == jobId && row.StorageKey == candidate.StorageKey).ExecuteDeleteAsync();
                await db.StudioPdfImportBlobKeys.Where(row => row.Id == candidate.Id).ExecuteDeleteAsync();
            }
            catch (Exception ex)
            {
                var attempts = candidate.CleanupAttempts + 1;
                var nextAttemptAt = attempts >= MaxStudioImportCleanupAttempts
                    ? DateTime.MaxValue
                    : DateTime.UtcNow.Add(StudioImportCleanupBackoff(attempts));
                await db.StudioPdfImportBlobKeys.Where(row => row.Id == candidate.Id)
                    .ExecuteUpdateAsync(update => update
                        .SetProperty(row => row.CleanupAttempts, attempts)
                        .SetProperty(row => row.CleanupNextAttemptAt, nextAttemptAt));
                logger.LogWarning(ex,
                    "Could not remove unreferenced staged PDF key for job {JobId}, page {PageIndex}; retry scheduled.",
                    jobId, candidate.SourcePageIndex);
            }
        }

        var retryable = db.StudioPdfImportBlobKeys.AsNoTracking()
            .Where(row => row.JobId == jobId && row.CleanupAttempts < MaxStudioImportCleanupAttempts);
        var nextEligible = await retryable.MinAsync(row => (DateTime?)row.CleanupNextAttemptAt);
        var pending = nextEligible is not null;
        var nextAttempt = nextEligible is null
            ? (DateTime?)null
            : nextEligible <= DateTime.UtcNow
                ? DateTime.UtcNow.AddSeconds(1)
                : nextEligible;
        await db.StudioPdfImportJobs
            .Where(row => row.Id == jobId && row.Status == "Failed" && row.RasterCleanupLeaseUntil == leaseUntil)
            .ExecuteUpdateAsync(update => update
                .SetProperty(row => row.RasterCleanupPending, pending)
                .SetProperty(row => row.RasterCleanupNextAttemptAt, nextAttempt)
                .SetProperty(row => row.RasterCleanupLeaseUntil, (DateTime?)null));
        if (!pending && await db.StudioPdfImportBlobKeys.AsNoTracking().AnyAsync(row => row.JobId == jobId))
            logger.LogError("Studio PDF replacement cleanup exhausted retries for job {JobId}; keys remain recorded.", jobId);
    }

    /// <summary>Publishes a fully checkpointed replacement under the same lock used by Studio mutations.</summary>
    private async Task<string?> PublishStagedStudioReplacementAsync(
        AppDbContext db, StudioPdfImportJob job, IPrivateDocumentStore store, CancellationToken ct)
    {
        using var scope = services.CreateScope();
        if (job.Status != "Running" || job.Mode != "Replace") return "job_state_invalid";
        if (string.IsNullOrWhiteSpace(job.ExpectedWorkspaceRevision)
            || string.IsNullOrWhiteSpace(job.CapturedScanIdsJson)
            || job.RequestedByUserId is null)
            return "replace_snapshot_missing";

        long[] capturedIds;
        try { capturedIds = JsonSerializer.Deserialize<long[]>(job.CapturedScanIdsJson) ?? []; }
        catch (JsonException) { return "replace_snapshot_invalid"; }
        if (capturedIds.Distinct().Count() != capturedIds.Length) return "replace_snapshot_invalid";

        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(row => row.Id == job.RecordFileId, ct);
        if (file is null) return "source_missing";
        var sourceDocument = await db.FileDocuments.AsNoTracking()
            .FirstOrDefaultAsync(row => row.Id == job.DocumentId && row.RecordFileId == job.RecordFileId, ct);
        if (sourceDocument is null || sourceDocument.Version != job.SourceVersion
            || !string.Equals(sourceDocument.Sha256, job.SourceSha256, StringComparison.OrdinalIgnoreCase))
            return "source_changed";
        var staged = await db.StudioPdfImportStagedPages.AsNoTracking()
            .Where(row => row.JobId == job.Id).OrderBy(row => row.SourcePageIndex).ToListAsync(ct);
        if (staged.Count == 0 || job.TotalPages != staged.Count
            || !staged.Select(row => row.SourcePageIndex).SequenceEqual(Enumerable.Range(1, staged.Count)))
            return "staged_pages_incomplete";

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, job.RecordFileId, ct))
            return "workspace_lock_timeout";
        var currentPages = await db.ScanPages.Where(page => page.Barcode == file.Barcode)
            .OrderBy(page => page.OrderIndex).ThenBy(page => page.Id).ToListAsync(ct);
        var revision = ScanRevision.Workspace(currentPages);
        if (!string.Equals(revision, job.ExpectedWorkspaceRevision, StringComparison.Ordinal)
            || !currentPages.Select(page => page.Id).ToHashSet().SetEquals(capturedIds))
            return "workspace_conflict";

        var requester = await db.Users.AsNoTracking()
            .FirstOrDefaultAsync(user => user.Id == job.RequestedByUserId && user.Active, ct);
        if (requester is null) return "requester_inactive";
        var permissions = scope.ServiceProvider.GetRequiredService<IPermissionService>();
        if (!await permissions.HasAsync(requester.Role.ToString(), "digitization.upload", ct))
            return "requester_permission_revoked";
        if (currentPages.Any(page => page.Status == PageStatus.Approved) && requester.Role != Role.Admin)
            return "approved_pages_require_admin";

        foreach (var page in staged)
        {
            if (string.IsNullOrWhiteSpace(page.StorageKey) || page.SizeBytes <= 0)
                return "staged_content_missing";
            await using var content = await store.OpenReadAsync(page.StorageKey, ct);
            if (content is null) return "staged_content_missing";
            var hash = Convert.ToHexString(await SHA256.HashDataAsync(content, ct)).ToLowerInvariant();
            if (!string.Equals(hash, page.Sha256, StringComparison.OrdinalIgnoreCase))
                return "staged_content_changed";
        }

        var nextPage = currentPages.Select(page => page.PageNo).DefaultIfEmpty(0).Max();
        var oldCount = currentPages.Count;
        var obsoleteKeys = currentPages
            .SelectMany(page => new[] { page.StorageKey, page.ProcessedStorageKey })
            .Where(key => !string.IsNullOrWhiteSpace(key)).Cast<string>()
            .Distinct(StringComparer.Ordinal).ToArray();
        // Delete attempts must survive a worker/process crash after the replacement commits.
        // The reconciler waits until every durable file-reference table releases the exact key.
        db.ProcessedScanBlobCleanups.AddRange(obsoleteKeys.Select(key => new ProcessedScanBlobCleanup
        {
            StorageKey = key,
        }));
        foreach (var page in staged)
        {
            db.ScanPages.Add(new FileScanPage
            {
                Barcode = file.Barcode,
                FileName = page.FileName,
                PageNo = ++nextPage,
                Version = 1,
                OrderIndex = page.SourcePageIndex,
                DocumentSize = page.DocumentSize,
                PageCount = staged.Count,
                PageIndex = page.SourcePageIndex,
                StudioPdfImportJobId = job.Id,
                Status = PageStatus.PendingReview,
                Note = page.Note,
                UploadedAt = page.UploadedAt,
                UploadedBy = page.UploadedBy,
                StorageKey = page.StorageKey,
                ContentType = page.ContentType,
                SizeBytes = page.SizeBytes,
                Sha256 = page.Sha256,
                OcrText = page.OcrText,
                OcrTextSource = page.OcrTextSource,
            });
        }
        db.ScanPages.RemoveRange(currentPages);
        await db.StudioPdfImportStagedPages.Where(row => row.JobId == job.Id).ExecuteDeleteAsync(ct);
        await db.StudioPdfImportBlobKeys.Where(row => row.JobId == job.Id).ExecuteDeleteAsync(ct);
        var runningJob = await db.StudioPdfImportJobs.FirstAsync(row => row.Id == job.Id, ct);
        runningJob.Status = "Completed";
        runningJob.Stage = "Completed";
        runningJob.PagesImported = staged.Count;
        runningJob.FailureCode = null;
        runningJob.FinishedAt = DateTime.UtcNow;
        runningJob.HeartbeatAt = runningJob.FinishedAt;
        var audit = scope.ServiceProvider.GetRequiredService<IAuditWriter>();
        await audit.LogAsync(db, AuditAction.Update, "StudioPdfImportJob", job.Id.ToString(),
            $"{oldCount} workspace pages", $"{staged.Count} replacement pages",
            $"Studio workspace replaced for {file.Barcode} from document {job.DocumentId} v{job.SourceVersion} by {job.RequestedBy}", ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        try
        {
            await audit.AnnounceAsync(RealtimeChannels.Digitization, "studio.workspace.replaced",
                file.Id.ToString(), $"{file.Barcode}: replacement published from stored PDF v{job.SourceVersion}");
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not announce Studio PDF replacement for job {JobId}.", job.Id);
        }
        return null;
    }

    private static TimeSpan StudioImportCleanupBackoff(int failedPasses)
    {
        var multiplier = 1 << Math.Clamp(failedPasses - 1, 0, 4);
        return TimeSpan.FromTicks(StudioImportCleanupInitialBackoff.Ticks * multiplier);
    }

    private async Task ReconcileScanOcrJobsAsync(bool startupRecovery, CancellationToken ct)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var queue = scope.ServiceProvider.GetRequiredService<IBackgroundJobClient>();
        var configuration = scope.ServiceProvider.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>();
        var now = DateTime.UtcNow;
        var staleMinutes = Math.Clamp(configuration.GetValue("Ocr:JobStaleMinutes", 15), 2, 1440);
        var dispatchMinutes = Math.Clamp(configuration.GetValue("Ocr:JobDispatchRetryMinutes", 2), 1, 60);
        var staleBefore = now.AddMinutes(-staleMinutes);
        var dispatchBefore = now.AddMinutes(-dispatchMinutes);
        await RecoverLegacyProcessingScansAsync(db, scope.ServiceProvider, now, ct);
        await db.ScanOcrJobs
            .Where(job => job.AttemptCount >= MaxOcrJobAttempts
                && ((job.Status == "Running" && (job.HeartbeatAt == null || job.HeartbeatAt <= staleBefore))
                    || (job.Status == "Queued" && (job.NextAttemptAt == null || job.NextAttemptAt <= now))))
            .ExecuteUpdateAsync(update => update
                .SetProperty(job => job.Status, "Failed")
                .SetProperty(job => job.Stage, "Failed")
                .SetProperty(job => job.FailureCode, InterruptedAttemptsExhausted)
                .SetProperty(job => job.FinishedAt, now)
                .SetProperty(job => job.HeartbeatAt, now)
                .SetProperty(job => job.NextAttemptAt, (DateTime?)null)
                .SetProperty(job => job.LastEnqueuedAt, (DateTime?)null), ct);
        var pending = db.ScanOcrJobs.AsNoTracking()
            .Where(job =>
                (job.Status == "Queued" && (job.NextAttemptAt == null || job.NextAttemptAt <= now)
                    && job.AttemptCount < MaxOcrJobAttempts
                    && (startupRecovery || job.LastEnqueuedAt == null || job.LastEnqueuedAt <= dispatchBefore))
                || (job.Status == "Running" && job.AttemptCount < MaxOcrJobAttempts
                    && (job.HeartbeatAt == null || job.HeartbeatAt <= staleBefore)
                    && (startupRecovery || job.LastEnqueuedAt == null || job.LastEnqueuedAt <= dispatchBefore)))
            .OrderBy(job => job.RequestedAt)
            .Take(OcrRecoveryBatchSize)
            .Select(job => new { job.Id, job.ScanId });
        await foreach (var job in pending.AsAsyncEnumerable().WithCancellation(ct))
        {
            try
            {
                var reserved = await db.ScanOcrJobs.Where(row => row.Id == job.Id
                        && row.AttemptCount < MaxOcrJobAttempts
                        && ((row.Status == "Queued" && (row.NextAttemptAt == null || row.NextAttemptAt <= now))
                            || (row.Status == "Running" && (row.HeartbeatAt == null || row.HeartbeatAt <= staleBefore)))
                        && (row.LastEnqueuedAt == null || row.LastEnqueuedAt <= dispatchBefore))
                    .ExecuteUpdateAsync(update => update.SetProperty(row => row.LastEnqueuedAt, now), ct);
                if (reserved == 0) continue;
                queue.Enqueue<ScanProcessingJobs>(worker =>
                    worker.ProcessScanOcrJobAsync(job.ScanId, job.Id, CancellationToken.None));
            }
            catch (Exception ex)
            {
                await db.ScanOcrJobs.Where(row => row.Id == job.Id && row.LastEnqueuedAt == now)
                    .ExecuteUpdateAsync(update => update.SetProperty(row => row.LastEnqueuedAt, (DateTime?)null), ct);
                logger.LogWarning(ex, "Could not dispatch scan OCR job {JobId}.", job.Id);
            }
        }
    }

    private async Task RecoverLegacyProcessingScansAsync(
        AppDbContext db, IServiceProvider scopedServices, DateTime now, CancellationToken ct)
    {
        var ids = await db.ScanPages.AsNoTracking()
            .Where(page => page.Status == PageStatus.Processing)
            .OrderBy(page => page.Id).Select(page => page.Id).Take(100).ToArrayAsync(ct);
        var selector = scopedServices.GetRequiredService<IOcrEngineSelector>();
        var configuration = scopedServices.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>();
        foreach (var scanId in ids)
        {
            try
            {
                var page = await db.ScanPages.SingleOrDefaultAsync(row => row.Id == scanId, ct);
                if (page is null || page.Status != PageStatus.Processing) continue;
                var revision = ScanRevision.Source(page);
                var job = page.StorageKey is null ? null : await db.ScanOcrJobs.FirstOrDefaultAsync(candidate => candidate.ScanId == scanId
                    && candidate.SourceRevision == revision && candidate.SourceVariant == "original"
                    && (candidate.Status == "Queued" || candidate.Status == "Running"), ct);
                if (page.StorageKey is not null && job is null)
                {
                    var engine = await selector.GetAsync(ct);
                    var model = OcrEngineNames.ModelLabel(engine.Name);
                    job = new ScanOcrJob
                    {
                        Id = Guid.NewGuid(), ScanId = scanId, SourceRevision = revision,
                        SourceVariant = "original", SourceStorageKey = page.StorageKey,
                        Engine = engine.Name, Languages = engine.Languages, Model = model,
                        ExpectedTextRevision = page.OcrRevision, ResultRevision = page.OcrRevision,
                        RequestedAt = now, TotalPages = 1,
                    };
                    db.ScanOcrJobs.Add(job);
                }
                else if (page.StorageKey is null && job is null)
                {
                    db.ScanOcrJobs.Add(new ScanOcrJob
                    {
                        Id = Guid.NewGuid(), ScanId = scanId, SourceRevision = revision,
                        SourceVariant = "original", SourceStorageKey = string.Empty,
                        Engine = "unknown", Languages = string.Empty, Model = "unknown",
                        ExpectedTextRevision = page.OcrRevision, ResultRevision = page.OcrRevision,
                        RequestedAt = now, TotalPages = 1, Status = "Failed", Stage = "Failed",
                        FailureCode = "source_missing", FailedPages = 1,
                        FinishedAt = now, HeartbeatAt = now,
                    });
                }

                // Processing was historically overloaded as an OCR flag. Restore a
                // reviewable state and keep progress on the durable OCR job row.
                var activeDuplicate = await db.ScanPages.AnyAsync(sibling => sibling.Id != scanId
                    && sibling.Barcode == page.Barcode && sibling.PageNo == page.PageNo
                    && sibling.Status == PageStatus.Active, ct);
                page.Status = activeDuplicate ? PageStatus.Duplicate : PageStatus.PendingReview;
                await db.SaveChangesAsync(ct);
                if (page.StorageKey is null)
                    logger.LogWarning("Recovered legacy processing scan {ScanId} as failed because stored source bytes are missing.", scanId);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not recover legacy processing scan {ScanId}.", scanId);
                db.ChangeTracker.Clear();
            }
        }
    }

    private static async Task<bool> FinishScanOcrFailureAsync(AppDbContext db, ScanOcrJob job, string failureCode)
    {
        var retryable = failureCode is "engine_timeout" or "engine_failed" or "recognition_failed"
            or "source_unreadable" or "source_busy";
        if (retryable && job.AttemptCount < MaxOcrJobAttempts)
        {
            var delay = TimeSpan.FromSeconds(15 * Math.Pow(2, job.AttemptCount - 1));
            job.Status = "Queued";
            job.Stage = "Retry scheduled";
            job.NextAttemptAt = DateTime.UtcNow + delay;
            job.HeartbeatAt = null;
            job.FinishedAt = null;
            job.FailureCode = failureCode;
            await db.SaveChangesAsync(CancellationToken.None);
            return false;
        }
        job.Status = "Failed";
        job.Stage = "Failed";
        job.FailureCode = failureCode;
        job.FailedPages = 1;
        job.FinishedAt = DateTime.UtcNow;
        job.HeartbeatAt = job.FinishedAt;
        job.NextAttemptAt = null;
        await db.SaveChangesAsync(CancellationToken.None);
        return true;
    }

    private async Task<DocumentOcrPassOutcome> ProcessTrackedDocumentOcrAsync(
        AppDbContext db, DocumentOcrJob job, IServiceProvider scopedServices, CancellationToken ct)
    {
        var store = scopedServices.GetRequiredService<IPrivateDocumentStore>();
        var extractor = scopedServices.GetRequiredService<OcrTextExtractor>();
        var doc = await db.FileDocuments.FirstOrDefaultAsync(row =>
            row.Id == job.DocumentId && row.RecordFileId == job.RecordFileId
            && row.Version == job.SourceVersion, ct);
        if (doc is null)
            return new(job.TotalPages, job.PagesCompleted, job.ResultRevision ?? 0, "source_missing");
        await using var stream = await store.OpenReadAsync(doc.StorageKey, ct);
        if (stream is null)
            return new(job.TotalPages, job.PagesCompleted, doc.OcrRevision, "source_missing");

        TemporaryOcrInput? tempPdf = null;
        byte[] sourceBytes = [];
        try
        {
            if (doc.ContentType == "application/pdf")
                tempPdf = await OcrTextExtractor.CopyBoundedInputToTempFileAsync(stream, store.RootPath, ct);
            else
                sourceBytes = await OcrTextExtractor.ReadBoundedInputAsync(stream, ct);
        }
        catch (OcrResourceLimitException ex)
        {
            logger.LogWarning("OCR pass ended early for job {JobId} with category {FailureCategory}.",
                job.Id, ClassifyOcrFailure(ex));
            return new(job.TotalPages, job.PagesCompleted, job.ResultRevision ?? doc.OcrRevision, "resource_limit");
        }
        await using var cleanupTempPdf = tempPdf;
        await stream.DisposeAsync();
        if (!scopedServices.GetRequiredService<Microsoft.Extensions.Configuration.IConfiguration>()
                .GetValue("Ocr:Enabled", true))
            return new(job.TotalPages, job.PagesCompleted, doc.OcrRevision, "engine_disabled");

        var priorOutcomes = ReadDocumentPageOutcomes(job.PageOutcomesJson);
        if (priorOutcomes.Count == 0 && string.IsNullOrWhiteSpace(job.PageOutcomesJson)
            && job.PagesCompleted > 0)
        {
            var savedPages = await RecordFileDocumentsService.ReadSavedOcrAsync(doc, store, logger, ct);
            var legacyCorrectedPages = RecordFileDocumentsService.ReadCorrectedOcrPages(doc);
            var legacySources = RecordFileDocumentsService.ReadPageSources(doc, savedPages);
            for (var page = 1; page <= job.PagesCompleted; page++)
            {
                var outcome = legacyCorrectedPages.Contains(page) || legacySources.GetValueOrDefault(page) == "manual"
                    ? "skipped_correction"
                    : legacySources.GetValueOrDefault(page) == "legacy_unknown"
                        ? "preserved_legacy"
                        : !string.IsNullOrWhiteSpace(savedPages.GetValueOrDefault(page)) ? "success" : "blank";
                priorOutcomes[page] = new DocumentOcrPageOutcome(page, outcome, null);
            }
            job.PageOutcomesJson = JsonSerializer.Serialize(priorOutcomes.Values.OrderBy(item => item.Page).ToArray());
            job.PagesSucceeded = priorOutcomes.Values.Count(item => item.Outcome == "success");
            job.PagesBlank = priorOutcomes.Values.Count(item => item.Outcome == "blank");
            job.PagesFailed = 0;
            job.PagesSkippedCorrections = priorOutcomes.Values.Count(item => item.Outcome == "skipped_correction");
            job.PagesPreservedLegacy = priorOutcomes.Values.Count(item => item.Outcome == "preserved_legacy");
            job.PagesCompleted = priorOutcomes.Count;
            await db.SaveChangesAsync(ct);
        }

        // Existing manual and unknown-provenance pages are terminal for this pass.
        // Persist outcomes before extraction so no old text (including blanks) is rewritten.
        var correctedPages = RecordFileDocumentsService.ReadCorrectedOcrPages(doc);
        var savedOcrPages = await RecordFileDocumentsService.ReadSavedOcrAsync(doc, store, logger, ct);
        var pageSources = RecordFileDocumentsService.ReadPageSources(doc, savedOcrPages);
        var outcomesChanged = false;
        var verifiedCorrectedPages = job.TotalPages is { } totalPages
            ? correctedPages.Where(page => page >= 1 && page <= totalPages)
            : correctedPages.Where(page => page > 0);
        foreach (var page in verifiedCorrectedPages)
        {
            if (priorOutcomes.GetValueOrDefault(page)?.Outcome != "skipped_correction")
            {
                priorOutcomes[page] = new DocumentOcrPageOutcome(page, "skipped_correction", null);
                outcomesChanged = true;
            }
        }
        var verifiedLegacyPages = job.TotalPages is { } legacyTotalPages
            ? savedOcrPages.Keys.Where(page => page >= 1 && page <= legacyTotalPages
                && pageSources.GetValueOrDefault(page) == "legacy_unknown")
            : savedOcrPages.Keys.Where(page => page > 0
                && pageSources.GetValueOrDefault(page) == "legacy_unknown");
        foreach (var page in verifiedLegacyPages)
        {
            if (priorOutcomes.GetValueOrDefault(page)?.Outcome != "preserved_legacy")
            {
                priorOutcomes[page] = new DocumentOcrPageOutcome(page, "preserved_legacy", null);
                outcomesChanged = true;
            }
        }
        if (outcomesChanged)
        {
            job.PageOutcomesJson = JsonSerializer.Serialize(priorOutcomes.Values.OrderBy(item => item.Page).ToArray());
            job.PagesSucceeded = priorOutcomes.Values.Count(item => item.Outcome == "success");
            job.PagesBlank = priorOutcomes.Values.Count(item => item.Outcome == "blank");
            job.PagesFailed = priorOutcomes.Values.Count(item => item.Outcome == "failure");
            job.PagesSkippedCorrections = priorOutcomes.Values.Count(item => item.Outcome == "skipped_correction");
            job.PagesPreservedLegacy = priorOutcomes.Values.Count(item => item.Outcome == "preserved_legacy");
            job.PagesCompleted = priorOutcomes.Count;
            await db.SaveChangesAsync(ct);
        }
        var completedPages = priorOutcomes.Count == 0 && string.IsNullOrWhiteSpace(job.PageOutcomesJson)
            ? null
            : priorOutcomes.Values
                .Where(outcome => outcome.Outcome is "success" or "blank" or "skipped_correction" or "preserved_legacy")
                .Select(outcome => outcome.Page).ToArray();
        var (_, error) = await extractor.ExtractPagesAsync(
            sourceBytes, doc.ContentType, ct,
            resumeAfterPage: completedPages is null ? job.PagesCompleted : 0,
            completedPages: completedPages,
            recordPageOutcome: RecordPageAsync,
            engineName: job.Engine,
            languages: job.Languages,
            pdfPath: tempPdf?.Path,
            pdfLength: tempPdf?.Length);
        if (error is not null)
            logger.LogWarning("OCR pass ended early for job {JobId} with category {FailureCategory}.",
                job.Id, ClassifyOcrFailure(error));
        var complete = error is null && job.PagesCompleted > 0
            && (job.TotalPages is null || job.PagesCompleted == job.TotalPages);
        var failureCode = error switch
        {
            OcrEngineTimeoutException => "engine_timeout",
            OcrEngineDisabledException => "engine_disabled",
            OcrEngineException => "engine_unavailable",
            OcrFormatException => "format_invalid",
            OcrResourceLimitException => "resource_limit",
            null when job.PagesFailed > 0 => "ocr_failed",
            null when complete => null,
            null => "source_unreadable",
            _ => "ocr_failed",
        };
        return new(complete ? job.TotalPages ?? job.PagesCompleted : job.TotalPages,
            job.PagesCompleted, job.ResultRevision ?? doc.OcrRevision, failureCode, job.PagesFailed);

        async Task RecordPageAsync(
            int page, string? text, string outcome, string? pageFailureCode, CancellationToken cancellationToken)
        {
            var previousPage = job.PagesCompleted;
            var previousRevision = job.ResultRevision;
            var previousSucceeded = job.PagesSucceeded;
            var previousBlank = job.PagesBlank;
            var previousFailed = job.PagesFailed;
            var previousSkippedCorrections = job.PagesSkippedCorrections;
            var previousPreservedLegacy = job.PagesPreservedLegacy;
            var previousOutcomes = job.PageOutcomesJson;
            for (var attempt = 1; attempt <= 3; attempt++)
            {
                await db.Entry(doc).ReloadAsync(cancellationToken);
                if (db.Entry(doc).State == EntityState.Detached)
                    throw new IOException("The OCR source was removed before the page could be saved.");

                var pages = await RecordFileDocumentsService.ReadSavedOcrAsync(doc, store, logger, cancellationToken);
                var sources = RecordFileDocumentsService.ReadPageSources(doc, pages);
                var source = sources.GetValueOrDefault(page);
                var isCorrected = RecordFileDocumentsService.ReadCorrectedOcrPages(doc).Contains(page)
                    || source == "manual";
                var isLegacy = pages.ContainsKey(page) && source == "legacy_unknown";
                if (!string.IsNullOrWhiteSpace(text) && !isCorrected && !isLegacy)
                {
                    if (pages.GetValueOrDefault(page) != text)
                    {
                        pages[page] = text!;
                        sources[page] = "machine";
                        doc.OcrPagesJson = JsonSerializer.Serialize(pages);
                        doc.OcrPageSourcesJson = JsonSerializer.Serialize(sources);
                        doc.OcrRevision++;
                    }
                }

                var outcomes = ReadDocumentPageOutcomes(job.PageOutcomesJson);
                outcomes[page] = new DocumentOcrPageOutcome(
                    page, isCorrected ? "skipped_correction" : isLegacy ? "preserved_legacy" : outcome,
                    isCorrected || isLegacy ? null : pageFailureCode);
                job.PageOutcomesJson = JsonSerializer.Serialize(outcomes.Values.OrderBy(item => item.Page).ToArray());
                job.PagesSucceeded = outcomes.Values.Count(item => item.Outcome == "success");
                job.PagesBlank = outcomes.Values.Count(item => item.Outcome == "blank");
                job.PagesFailed = outcomes.Values.Count(item => item.Outcome == "failure");
                job.PagesSkippedCorrections = outcomes.Values.Count(item => item.Outcome == "skipped_correction");
                job.PagesPreservedLegacy = outcomes.Values.Count(item => item.Outcome == "preserved_legacy");
                job.PagesCompleted = outcomes.Count;
                job.ResultRevision = doc.OcrRevision;
                job.HeartbeatAt = DateTime.UtcNow;
                try
                {
                    await db.SaveChangesAsync(cancellationToken);
                    await PublishDocumentOcrRefreshHintAsync(
                        scopedServices, doc.RecordFileId, "document.ocr.page.updated");
                    return;
                }
                catch (DbUpdateConcurrencyException)
                {
                    job.PagesCompleted = previousPage;
                    job.ResultRevision = previousRevision;
                    job.PagesSucceeded = previousSucceeded;
                    job.PagesBlank = previousBlank;
                    job.PagesFailed = previousFailed;
                    job.PagesSkippedCorrections = previousSkippedCorrections;
                    job.PagesPreservedLegacy = previousPreservedLegacy;
                    job.PageOutcomesJson = previousOutcomes;
                    if (attempt == 3)
                    {
                        await db.Entry(doc).ReloadAsync(cancellationToken);
                        throw;
                    }
                }
            }
        }
    }

    private async Task PublishDocumentOcrRefreshHintAsync(
        IServiceProvider scopedServices, int recordFileId, string action)
    {
        try
        {
            await scopedServices.GetRequiredService<IRealtimePublisher>().PublishAsync(
                RealtimeChannels.Digitization, action, recordFileId.ToString(),
                "Attachment OCR data was updated.", string.Empty);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex,
                "Realtime refresh hint {Action} failed for record file {RecordFileId}; committed OCR data remains available.",
                action, recordFileId);
        }
    }

    private static Dictionary<int, DocumentOcrPageOutcome> ReadDocumentPageOutcomes(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            var outcomes = JsonSerializer.Deserialize<DocumentOcrPageOutcome[]>(json) ?? [];
            return outcomes.Where(outcome => outcome.Page > 0)
                .GroupBy(outcome => outcome.Page)
                .ToDictionary(group => group.Key, group => group.Last());
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static string ClassifyOcrFailure(Exception exception) => exception switch
    {
        OcrEngineTimeoutException => "engine_timeout",
        OcrEngineDisabledException => "engine_disabled",
        OcrEngineException => "engine_unavailable",
        OcrFormatException => "format_invalid",
        OcrResourceLimitException => "resource_limit",
        IOException => "source_unreadable",
        _ => "processing_failed",
    };

    private async Task<DocumentOcrPassOutcome> ProcessDocumentAsync(
        long documentId, bool rerun, CancellationToken ct, Guid? studioImportJobId = null)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IPrivateDocumentStore>();
        var extractor = scope.ServiceProvider.GetRequiredService<OcrTextExtractor>();
        var audit = scope.ServiceProvider.GetRequiredService<IAuditWriter>();
        var doc = await db.FileDocuments.Include(d => d.RecordFile).FirstOrDefaultAsync(d => d.Id == documentId, ct);
        if (doc?.RecordFile is not { } file)
            return new(null, 0, 0, "source_missing");
        StudioPdfImportJob? studioJob = null;
        if (studioImportJobId is not null)
        {
            studioJob = await db.StudioPdfImportJobs.FirstOrDefaultAsync(row => row.Id == studioImportJobId
                && row.DocumentId == documentId, ct);
            if (studioJob is null || studioJob.Status != "Running") return new(doc.PageCount, 0, doc.OcrRevision, null);
            if (studioJob.RecordFileId != doc.RecordFileId || studioJob.SourceVersion != doc.Version
                || !string.Equals(studioJob.SourceSha256, doc.Sha256, StringComparison.OrdinalIgnoreCase))
                return new(doc.PageCount, 0, doc.OcrRevision, "source_changed");
        }
        var importToStudio = doc.ImportToStudio || studioJob is not null;
        if (!rerun && doc.OcrProcessedAt is not null && !importToStudio)
            return new(doc.PageCount, 0, doc.OcrRevision, null);

        var saved = await RecordFileDocumentsService.ReadSavedOcrAsync(doc, store, logger, ct);
        await using var stream = await store.OpenReadAsync(doc.StorageKey, ct);
        if (stream is null)
        {
            logger.LogWarning("Stored content is missing for document {DocumentId}.", documentId);
            return new(doc.PageCount, 0, doc.OcrRevision, "source_missing");
        }
        TemporaryOcrInput? tempPdf = null;
        byte[] bytes = [];
        try
        {
            if (doc.ContentType == "application/pdf")
                tempPdf = await OcrTextExtractor.CopyBoundedInputToTempFileAsync(stream, store.RootPath, ct);
            else
                bytes = await OcrTextExtractor.ReadBoundedInputAsync(stream, ct);
        }
        catch (OcrResourceLimitException ex)
        {
            logger.LogWarning("Document processing for {DocumentId} ended with category {FailureCategory}.",
                documentId, ClassifyOcrFailure(ex));
            return new(doc.PageCount, 0, doc.OcrRevision, "resource_limit");
        }
        await using var cleanupTempPdf = tempPdf;
        await stream.DisposeAsync();
        if (studioJob is not null)
        {
            var contentHash = tempPdf?.Sha256 ?? Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
            if (!string.Equals(contentHash, studioJob.SourceSha256, StringComparison.OrdinalIgnoreCase))
                return new(doc.PageCount, 0, doc.OcrRevision, "source_hash_mismatch");
        }

        Dictionary<int, string>? extracted = null;
        Exception? extractionError = null;
        var ocrPagePersisted = false;
        if (rerun || doc.OcrProcessedAt is null)
        {
            (extracted, extractionError) = await extractor.ExtractPagesAsync(
                bytes, doc.ContentType, ct, rerun ? null : saved,
                savePage: PersistOcrPageAsync,
                pdfPath: tempPdf?.Path, pdfLength: tempPdf?.Length);
            if (extractionError is not null)
                logger.LogWarning("OCR failed for document {DocumentId} with category {FailureCategory}.",
                    documentId, ClassifyOcrFailure(extractionError));
        }

        var studioPages = new List<(int Page, StoredDocument Document)>();
        var committedStudioPageKeys = new HashSet<string>(StringComparer.Ordinal);
        var sourcePageCount = 0;
        var committed = false;
        try
        {
            if (importToStudio)
            {
                var importedPageIndexes = studioJob is null
                    ? new HashSet<int>()
                    : studioJob.Mode == "Replace"
                        ? await db.StudioPdfImportStagedPages.AsNoTracking()
                            .Where(page => page.JobId == studioJob.Id)
                            .Select(page => page.SourcePageIndex).ToHashSetAsync(ct)
                        : await db.ScanPages.AsNoTracking()
                            .Where(page => page.StudioPdfImportJobId == studioJob.Id && page.PageIndex != null)
                            .Select(page => page.PageIndex!.Value).ToHashSetAsync(ct);
                sourcePageCount = importedPageIndexes.DefaultIfEmpty(0).Max();
                if (studioJob is not null)
                    studioJob.PagesImported = importedPageIndexes.Count;
                if (studioJob is not null)
                    await db.StudioPdfImportJobs.Where(row => row.Id == studioJob.Id && row.Status == "Running")
                        .ExecuteUpdateAsync(update => update
                            .SetProperty(row => row.Stage, "Importing pages")
                            .SetProperty(row => row.PagesImported, importedPageIndexes.Count)
                            .SetProperty(row => row.HeartbeatAt, DateTime.UtcNow), ct);
                var renderedPages = tempPdf is null
                    ? OcrTextExtractor.RasterizePdf(
                        bytes, skip: page => studioJob is not null && importedPageIndexes.Contains(page))
                    : OcrTextExtractor.RasterizePdf(
                        tempPdf.Path, skip: page => studioJob is not null && importedPageIndexes.Contains(page));
                foreach (var (page, image) in renderedPages)
                {
                    ct.ThrowIfCancellationRequested();
                    sourcePageCount = Math.Max(sourcePageCount, page);
                    if (studioJob is not null && (studioJob.TotalPages is null || studioJob.TotalPages < sourcePageCount))
                    {
                        studioJob.TotalPages = sourcePageCount;
                        await db.StudioPdfImportJobs.Where(row => row.Id == studioJob.Id && row.Status == "Running")
                            .ExecuteUpdateAsync(update => update
                                .SetProperty(row => row.TotalPages, sourcePageCount), ct);
                    }
                    // A durable row is the checkpoint. Keep its blob and avoid
                    // rendering/storing that page again on a recovered job. If a
                    // crash happened after publication but before the row commit,
                    // the durable job/page key lets the retry safely reuse its blob.
                    var name = $"{Path.GetFileNameWithoutExtension(doc.OriginalFileName)}-page-{page}.png";
                    string? plannedImportKey = null;
                    if (studioJob is not null)
                    {
                        plannedImportKey = PrivateDocumentStore.ImportedPdfPageStorageKey(studioJob.Id, page);
                        var keyIntent = await db.StudioPdfImportBlobKeys.FirstOrDefaultAsync(row =>
                            row.JobId == studioJob.Id && row.SourcePageIndex == page, ct);
                        if (keyIntent is null)
                        {
                            db.StudioPdfImportBlobKeys.Add(new StudioPdfImportBlobKey
                            {
                                JobId = studioJob.Id,
                                SourcePageIndex = page,
                                StorageKey = plannedImportKey,
                            });
                            await db.SaveChangesAsync(ct);
                        }
                        else if (!string.Equals(keyIntent.StorageKey, plannedImportKey, StringComparison.Ordinal))
                        {
                            throw new IOException($"The staged blob key for source page {page} changed.");
                        }
                    }
                    var result = studioJob is null
                        ? await store.SaveBytesAsync(image, name, "image/png", ct)
                        : await store.SaveImportedPdfPageAsync(studioJob.Id, page, image, name, ct);
                    if (!result.IsSuccess) throw new IOException($"Could not store page {page} of document {documentId}.");
                    if (plannedImportKey is not null
                        && !string.Equals(result.Value.StorageKey, plannedImportKey, StringComparison.Ordinal))
                        throw new IOException($"The stored key for source page {page} did not match its cleanup intent.");
                    studioPages.Add((page, result.Value));
                }
                if (studioPages.Count == 0 && importedPageIndexes.Count == 0)
                    throw new IOException($"Document {documentId} has no readable pages.");
            }

            while (db.Entry(doc).State != EntityState.Detached)
            {
                var pages = await RecordFileDocumentsService.ReadSavedOcrAsync(doc, store, logger, ct);
                var sources = RecordFileDocumentsService.ReadPageSources(doc, pages);
                if (extracted is not null)
                    foreach (var (page, text) in extracted)
                    {
                        var source = sources.GetValueOrDefault(page);
                        var isManual = RecordFileDocumentsService.ReadCorrectedOcrPages(doc).Contains(page)
                            || source == "manual";
                        var isLegacy = pages.ContainsKey(page) && source == "legacy_unknown";
                        var hasPriorText = pages.TryGetValue(page, out var priorText);
                        if (!isManual && !isLegacy && ((!hasPriorText)
                            || (!string.IsNullOrWhiteSpace(text) && rerun && source == "machine"
                                && priorText == saved.GetValueOrDefault(page))))
                        {
                            pages[page] = text;
                            sources[page] = "machine";
                        }
                    }

                if (importToStudio && studioPages.Count > 0)
                {
                    var pendingStudioPages = studioPages
                        .Where(item => !committedStudioPageKeys.Contains(item.Document.StorageKey))
                        .ToList();
                    if (pendingStudioPages.Count > 0 && studioJob?.Mode != "Replace")
                    {
                        var siblings = db.ScanPages.Where(d => d.Barcode == file.Barcode);
                        var nextPage = await siblings.MaxAsync(row => (int?)row.PageNo, ct) ?? 0;
                        var order = await siblings.MaxAsync(row => (int?)row.OrderIndex, ct) ?? 0;
                        foreach (var (page, stored) in pendingStudioPages)
                        {
                            var importedPage = new FileScanPage
                            {
                                Barcode = file.Barcode, FileName = stored.OriginalFileName,
                                PageNo = ++nextPage, OrderIndex = ++order, DocumentSize = file.DocumentSize,
                                PageCount = studioJob?.TotalPages ?? sourcePageCount,
                                PageIndex = page, StudioPdfImportJobId = studioJob?.Id,
                                Status = PageStatus.PendingReview, Note = $"Imported from {doc.OriginalFileName}",
                                UploadedAt = doc.UploadedAt, UploadedBy = doc.UploadedBy,
                                StorageKey = stored.StorageKey, ContentType = stored.ContentType,
                                SizeBytes = stored.SizeBytes, Sha256 = stored.Sha256,
                                OcrText = pages.GetValueOrDefault(page),
                                OcrTextSource = sources.GetValueOrDefault(page) ?? "legacy_unknown",
                            };
                            db.ScanPages.Add(importedPage);
                            if (studioJob is not null)
                            {
                                // Save each page row and its durable progress count in
                                // one EF transaction. A restart can then skip exactly
                                // the pages whose blobs and rows committed together.
                                studioJob.PagesImported++;
                                studioJob.HeartbeatAt = DateTime.UtcNow;
                                await db.SaveChangesAsync(ct);
                                committedStudioPageKeys.Add(stored.StorageKey);
                            }
                        }
                    }
                    else if (pendingStudioPages.Count > 0 && studioJob?.Mode == "Replace")
                    {
                        foreach (var (page, stored) in pendingStudioPages)
                        {
                            db.StudioPdfImportStagedPages.Add(new StudioPdfImportStagedPage
                            {
                                JobId = studioJob.Id,
                                SourcePageIndex = page,
                                FileName = stored.OriginalFileName,
                                DocumentSize = file.DocumentSize,
                                Note = $"Imported from {doc.OriginalFileName}",
                                UploadedAt = doc.UploadedAt,
                                UploadedBy = doc.UploadedBy,
                                StorageKey = stored.StorageKey,
                                ContentType = stored.ContentType,
                                SizeBytes = stored.SizeBytes,
                                Sha256 = stored.Sha256,
                                OcrText = pages.GetValueOrDefault(page),
                                OcrTextSource = sources.GetValueOrDefault(page) ?? "legacy_unknown",
                            });
                            studioJob.PagesImported++;
                            studioJob.HeartbeatAt = DateTime.UtcNow;
                            await db.SaveChangesAsync(ct);
                            committedStudioPageKeys.Add(stored.StorageKey);
                        }
                    }
                    await audit.LogAsync(db, AuditAction.Create, "FileScanPage", doc.Id.ToString(),
                        "-", $"{(studioJob is null ? studioPages.Count : committedStudioPageKeys.Count)} pages from {doc.OriginalFileName}",
                        $"{(studioJob?.Mode == "Replace" ? "Staged" : "Imported")} PDF pages uploaded by {doc.UploadedBy} for Studio on {file.Barcode}", ct);
                    if (doc.ImportToStudio) doc.ImportToStudio = false;
                }

                doc.OcrPagesJson = JsonSerializer.Serialize(pages);
                doc.OcrPageSourcesJson = JsonSerializer.Serialize(sources);
                if (extracted is not null && extractionError is null) doc.OcrProcessedAt = DateTime.UtcNow;
                if (!ocrPagePersisted) doc.OcrRevision++;
                if (studioJob is not null)
                {
                    if (studioJob.Mode == "Replace")
                    {
                        studioJob.Stage = "Publishing replacement";
                        studioJob.PagesImported = await db.StudioPdfImportStagedPages.CountAsync(
                            row => row.JobId == studioJob.Id, ct);
                        studioJob.HeartbeatAt = DateTime.UtcNow;
                    }
                    else
                    {
                        studioJob.Status = "Completed";
                        studioJob.Stage = extractionError is null ? "Completed" : "Imported; OCR failed";
                        studioJob.PagesImported = await db.ScanPages.CountAsync(
                            row => row.StudioPdfImportJobId == studioJob.Id, ct);
                        await db.StudioPdfImportBlobKeys.Where(row => row.JobId == studioJob.Id)
                            .ExecuteDeleteAsync(ct);
                    }
                    studioJob.TotalPages = doc.PageCount ?? sourcePageCount;
                    if (studioJob.Mode != "Replace")
                    {
                        studioJob.FailureCode = null;
                        studioJob.FinishedAt = DateTime.UtcNow;
                        studioJob.HeartbeatAt = studioJob.FinishedAt;
                    }
                }
                try
                {
                    await db.SaveChangesAsync(ct);
                    committed = true;
                    break;
                }
                catch (DbUpdateConcurrencyException)
                {
                    foreach (var entry in db.ChangeTracker.Entries().Where(e => e.State == EntityState.Added).ToList())
                        entry.State = EntityState.Detached;
                    await db.Entry(doc).ReloadAsync(ct);
                }
            }
        }
        finally
        {
            if (!committed)
            {
                foreach (var (_, stored) in studioPages)
                    if (!committedStudioPageKeys.Contains(stored.StorageKey))
                        await store.DeleteAsync(stored.StorageKey, CancellationToken.None);
            }
        }

        if (committed)
        {
            try
            {
                await audit.AnnounceAsync(RealtimeChannels.Digitization, "document.ocr.processed",
                    doc.Id.ToString(), $"Document processed: {doc.OriginalFileName}");
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not announce processing for document {DocumentId}.", documentId);
            }
        }

        var failure = studioImportJobId is not null && committed
            ? null
            : extractionError is null ? null : "ocr_failed";
        if (!committed) failure ??= "source_missing";
        return new(doc.PageCount, extracted?.Count ?? 0, doc.OcrRevision, failure);

        async Task PersistOcrPageAsync(int page, string text, CancellationToken cancellationToken)
        {
            for (var attempt = 1; attempt <= 3; attempt++)
            {
                await db.Entry(doc).ReloadAsync(cancellationToken);
                if (db.Entry(doc).State == EntityState.Detached)
                    throw new IOException("The OCR source was removed before the page could be saved.");

                var pages = await RecordFileDocumentsService.ReadSavedOcrAsync(
                    doc, store, logger, cancellationToken);
                var sources = RecordFileDocumentsService.ReadPageSources(doc, pages);
                var source = sources.GetValueOrDefault(page);
                var isManual = RecordFileDocumentsService.ReadCorrectedOcrPages(doc).Contains(page)
                    || source == "manual";
                var isLegacy = pages.ContainsKey(page) && source == "legacy_unknown";
                var hasPriorText = pages.TryGetValue(page, out var priorText);
                var canWrite = !isManual && !isLegacy && (!hasPriorText
                    || (!string.IsNullOrWhiteSpace(text) && rerun && source == "machine"
                        && priorText == saved.GetValueOrDefault(page)));
                if (!canWrite || (hasPriorText && source == "machine" && priorText == text))
                {
                    await RefreshStudioImportHeartbeatCheckpointAsync(studioJob, cancellationToken);
                    return;
                }

                pages[page] = text;
                sources[page] = "machine";
                doc.OcrPagesJson = JsonSerializer.Serialize(pages);
                doc.OcrPageSourcesJson = JsonSerializer.Serialize(sources);
                doc.OcrRevision++;
                try
                {
                    await RefreshStudioImportHeartbeatCheckpointAsync(studioJob, cancellationToken);
                    await db.SaveChangesAsync(cancellationToken);
                    ocrPagePersisted = true;
                    await PublishDocumentOcrRefreshHintAsync(
                        scope.ServiceProvider, doc.RecordFileId, "document.ocr.page.updated");
                    return;
                }
                catch (DbUpdateConcurrencyException)
                {
                    if (attempt == 3)
                    {
                        await db.Entry(doc).ReloadAsync(cancellationToken);
                        throw;
                    }
                }
            }
        }

        async Task RefreshStudioImportHeartbeatCheckpointAsync(
            StudioPdfImportJob? importJob, CancellationToken cancellationToken)
        {
            if (importJob is null) return;
            importJob.HeartbeatAt = DateTime.UtcNow;
            await db.StudioPdfImportJobs
                .Where(row => row.Id == importJob.Id && row.Status == "Running")
                .ExecuteUpdateAsync(update => update
                    .SetProperty(row => row.HeartbeatAt, importJob.HeartbeatAt), cancellationToken);
        }
    }
}
