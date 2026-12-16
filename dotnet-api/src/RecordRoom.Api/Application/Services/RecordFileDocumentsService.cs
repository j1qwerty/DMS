using Hangfire;
using Docnet.Core;
using Docnet.Core.Models;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;
using RecordRoom.Api.Infrastructure.Realtime;
using RecordRoom.Api.Infrastructure.Ocr;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// Serializes attachment creation with registry deletion while the owning record
/// and its attachment rows are being reconciled. SQLite relies on the caller's
/// serializable transaction; SQL Server also needs a transaction-owned app lock.
/// </summary>
internal static class FileDocumentUploadLock
{
    public static async Task AcquireAsync(AppDbContext db, int fileId, CancellationToken ct)
    {
        if (!db.Database.IsSqlServer()) return;

        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction()
            ?? throw new InvalidOperationException("The attachment lock requires an active transaction.");
        command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, "
            + "@LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000; SELECT @result;";
        var resource = command.CreateParameter();
        resource.ParameterName = "@resource";
        resource.Value = $"RecordRoom:FileDocumentUpload:{fileId}";
        command.Parameters.Add(resource);
        var lockResult = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
        if (lockResult < 0)
            throw new InvalidOperationException(
                $"Could not acquire the SQL Server attachment lock for record {fileId} (code {lockResult}).");
    }
}

public interface IRecordFileDocumentsService
{
    Task<RecordFileDocumentDto[]?> ListAsync(int fileId, CancellationToken ct = default);
    Task<Result<RecordFileDocumentDto>> UploadAsync(int fileId, IFormFile? document, CancellationToken ct = default,
        bool importToStudio = false, Guid? uploadOperationId = null);
    Task<PrivateDocumentContent?> OpenAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<Result<bool>> DeleteAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<Dictionary<int, string>?> GetOcrAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<DocumentOcrSnapshotDto?> GetOcrSnapshotAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<AttachmentOcrSidecarBackfillResult> BackfillOcrSidecarsAsync(
        long? afterDocumentId, int batchSize, CancellationToken ct = default);
    Task<Result<DocumentOcrJobDto>> QueueOcrJobAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<DocumentOcrJobDto?> GetLatestOcrJobAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<DocumentOcrJobDto?> GetOcrJobAsync(int fileId, long documentId, Guid jobId, CancellationToken ct = default);
    Task<Result<bool>> QueueOcrAsync(int fileId, long documentId, CancellationToken ct = default);
    Task<Result<DocumentOcrCorrectionOutcome>> SaveOcrPageAsync(int fileId, long documentId, int pageNo,
        string text, int expectedRevision, CancellationToken ct = default);
}

public sealed record DocumentOcrSnapshotDto(Dictionary<int, string> Pages, int[] CorrectedPages, int Revision);
public sealed record DocumentOcrCorrectionOutcome(bool Applied, int Revision);
public sealed record AttachmentOcrSidecarBackfillResult(
    int Scanned, int Materialized, int Skipped, long? NextAfterDocumentId, bool HasMore);

/// <summary>File-level attachments, versioned independently from page-by-page digitization.</summary>
public sealed class RecordFileDocumentsService(
    AppDbContext db, IPrivateDocumentStore documentStore, IAuditWriter audit,
    ICurrentUserAccessor current, ILogger<RecordFileDocumentsService> logger,
    IBackgroundJobClient backgroundJobs, IOcrEngineSelector? engines = null) : IRecordFileDocumentsService
{
    // Keep manual OCR corrections bounded when a PDF page count could not be read.
    // This is the hard ceiling used by OCR extraction, independent of its lower configurable limit.
    private const int MaxOcrPageWhenPdfPageCountUnknown = 100;
    private const int MaxOcrSidecarBackfillBatchSize = 100;

    private static RecordFileDocumentDto ToDto(RecordFileDocument d, string barcode) =>
        new(
            d.Id,
            d.RecordFileId,
            barcode,
            d.Version,
            d.OriginalFileName,
            d.ContentType,
            d.SizeBytes,
            d.Sha256,
            d.UploadedAt,
            d.UploadedBy,
            d.PageCount,
            d.ImportToStudio,
            d.UploadOperationId);

    private static DocumentOcrJobDto ToJobDto(DocumentOcrJob job) =>
        new(job.Id, job.RecordFileId, job.DocumentId, job.SourceVersion, job.Engine, job.Languages,
            job.Model, job.Status, job.Stage,
            job.RequestedAt, job.StartedAt, job.FinishedAt, job.TotalPages, job.PagesCompleted,
            job.PagesSucceeded, job.PagesBlank, job.PagesFailed, job.PagesSkippedCorrections,
            ReadPageOutcomes(job.PageOutcomesJson), job.ResultRevision, job.FailureCode,
            job.PagesPreservedLegacy);

    private static DocumentOcrPageOutcomeDto[] ReadPageOutcomes(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return [];
        try
        {
            return (JsonSerializer.Deserialize<DocumentOcrPageOutcome[]>(json) ?? [])
                .OrderBy(outcome => outcome.Page)
                .Select(outcome => new DocumentOcrPageOutcomeDto(
                    outcome.Page, outcome.Outcome, outcome.FailureCode))
                .ToArray();
        }
        catch (JsonException)
        {
            return [];
        }
    }

    public async Task<RecordFileDocumentDto[]?> ListAsync(int fileId, CancellationToken ct = default)
    {
        var file = await db.Files.AsNoTracking().Where(f => f.Id == fileId)
            .Select(f => new { f.Id, f.Barcode }).FirstOrDefaultAsync(ct);
        if (file is null) return null;
        var rows = await db.FileDocuments.AsNoTracking().Where(d => d.RecordFileId == fileId)
            .OrderByDescending(d => d.Version).ToListAsync(ct);
        return rows.Select(d => ToDto(d, file.Barcode)).ToArray();
    }

    public async Task<Result<RecordFileDocumentDto>> UploadAsync(int fileId, IFormFile? document,
        CancellationToken ct = default, bool importToStudio = false, Guid? uploadOperationId = null)
    {
        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return Result<RecordFileDocumentDto>.Fail("Record not found.", "fileId");
        var storedResult = await documentStore.SaveAsync(document, ct);
        if (!storedResult.IsSuccess) return Result<RecordFileDocumentDto>.Fail(storedResult.Errors);
        var stored = storedResult.Value;
        var requestedImportToStudio = importToStudio && stored.ContentType == "application/pdf";

        // Resolve a completed operation before allocating another version. This is the common
        // path after the server committed an upload but the client lost its response.
        if (uploadOperationId is { } existingOperationId)
        {
            RecordFileDocument? committed;
            try
            {
                committed = await db.FileDocuments.AsNoTracking()
                    .FirstOrDefaultAsync(candidate => candidate.RecordFileId == fileId
                        && candidate.UploadOperationId == existingOperationId, ct);
            }
            catch
            {
                await TryDeleteAsync(stored.StorageKey);
                throw;
            }

            if (committed is not null)
            {
                await TryDeleteAsync(stored.StorageKey);
                if (committed.Sha256 == stored.Sha256
                    && committed.SizeBytes == stored.SizeBytes
                    && committed.OriginalFileName == stored.OriginalFileName
                    && committed.ContentType == stored.ContentType
                    && committed.ImportToStudio == requestedImportToStudio)
                {
                    return Result<RecordFileDocumentDto>.Ok(ToDto(committed, file.Barcode));
                }
                return Result<RecordFileDocumentDto>.Fail(
                    "This upload operation was already used for different file content. Start a new upload.",
                    "uploadOperationId");
            }
        }

        IOcrEngine? uploadOcrEngine = null;
        if (!requestedImportToStudio && engines is not null)
        {
            try
            {
                uploadOcrEngine = await engines.GetAsync(ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // OCR selection must not make a successfully uploaded attachment fail.
                logger.LogWarning(ex, "Could not snapshot the OCR engine for an uploaded document.");
            }
        }

        IDbContextTransaction uploadTransaction;
        try { uploadTransaction = await db.Database.BeginTransactionAsync(ct); }
        catch { await TryDeleteAsync(stored.StorageKey); throw; }
        await using (uploadTransaction)
        {
            var uploadCommitted = false;
            try
            {
                await FileDocumentUploadLock.AcquireAsync(db, fileId, ct);

                // The early lookup above handles ordinary retries. Recheck after the
                // per-record lock so concurrent retries resolve to the same committed
                // version, while distinct operation IDs allocate successive versions.
                if (uploadOperationId is { } waitingOperationId)
                {
                    var raced = await db.FileDocuments.AsNoTracking()
                        .FirstOrDefaultAsync(candidate => candidate.RecordFileId == fileId
                            && candidate.UploadOperationId == waitingOperationId, ct);
                    if (raced is not null)
                    {
                        await uploadTransaction.RollbackAsync(ct);
                        db.ChangeTracker.Clear();
                        await TryDeleteAsync(stored.StorageKey);
                        return ResolveUploadReplay(raced, file.Barcode, stored, requestedImportToStudio);
                    }
                }

                var version = (await db.FileDocuments.AsNoTracking().Where(d => d.RecordFileId == fileId)
                    .Select(d => (int?)d.Version).MaxAsync(ct) ?? 0) + 1;
                var row = new RecordFileDocument
                {
                    RecordFileId = fileId, Version = version, UploadOperationId = uploadOperationId,
                    OriginalFileName = stored.OriginalFileName,
                    StorageKey = stored.StorageKey, ContentType = stored.ContentType, SizeBytes = stored.SizeBytes,
                    Sha256 = stored.Sha256, UploadedAt = DateTime.UtcNow, UploadedBy = current.UserName,
                    PageCount = stored.PageCount,
                    ImportToStudio = requestedImportToStudio
                };
                db.FileDocuments.Add(row);
                DocumentOcrJob? uploadOcrJob = null;
                await audit.LogAsync(db, AuditAction.Create, "RecordFileDocument", "pending", "-",
                    $"{stored.OriginalFileName} v{version}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
                    $"Uploaded attachment {stored.OriginalFileName} v{version} for {file.Barcode}", ct);
                await db.SaveChangesAsync(ct);

                // The upload row and its OCR intent commit together. Studio imports
                // retain their existing import worker because it also creates scan pages.
                if (!requestedImportToStudio)
                {
                    var engineName = uploadOcrEngine?.Name;
                    uploadOcrJob = new DocumentOcrJob
                    {
                        Id = Guid.NewGuid(),
                        RecordFileId = fileId,
                        DocumentId = row.Id,
                        SourceVersion = row.Version,
                        Engine = engineName,
                        Languages = uploadOcrEngine?.Languages,
                        Model = engineName is null ? null : OcrEngineNames.ModelLabel(engineName),
                        RequestedAt = DateTime.UtcNow,
                        TotalPages = row.PageCount ?? (row.ContentType.StartsWith(
                            "image/", StringComparison.OrdinalIgnoreCase) ? 1 : null),
                    };
                    db.DocumentOcrJobs.Add(uploadOcrJob);
                    await db.SaveChangesAsync(ct);
                }

                await uploadTransaction.CommitAsync(ct);
                uploadCommitted = true;

                if (uploadOcrJob is not null)
                {
                    var durableJob = uploadOcrJob;
                    try
                    {
                        backgroundJobs.Enqueue<ScanProcessingJobs>(worker =>
                            worker.ReextractDocumentOcrJobAsync(row.Id, durableJob.Id, CancellationToken.None));
                        durableJob.LastEnqueuedAt = DateTime.UtcNow;
                        await db.SaveChangesAsync(ct);
                    }
                    catch (Exception ex)
                    {
                        logger.LogError(ex,
                            "Could not queue durable OCR job {JobId} for uploaded document {DocumentId}.",
                            durableJob.Id, row.Id);
                        durableJob.LastEnqueuedAt = null;
                        durableJob.Stage = "Dispatch pending";
                        durableJob.FailureCode = "dispatch_pending";
                        try { await db.SaveChangesAsync(CancellationToken.None); }
                        catch (Exception persistException)
                        {
                            logger.LogWarning(persistException,
                                "Could not save dispatch status for OCR job {JobId}; its queued row remains recoverable.",
                                durableJob.Id);
                        }
                    }
                }
                else
                {
                    try
                    {
                        backgroundJobs.Enqueue<ScanProcessingJobs>(job =>
                            job.ExtractDocumentOcrAsync(row.Id, CancellationToken.None));
                    }
                    catch (Exception ex)
                    {
                        logger.LogError(ex, "Could not queue processing for document {DocumentId}.", row.Id);
                    }
                }
                await audit.AnnounceAsync(RealtimeChannels.Files, "file.document.uploaded", fileId.ToString(),
                    $"{stored.OriginalFileName} uploaded as version {version}");
                return Result<RecordFileDocumentDto>.Ok(ToDto(row, file.Barcode));
            }
            catch (DbUpdateException ex)
            {
                logger.LogWarning(ex, "Could not register file attachment for record {FileId}.", fileId);
                var rollbackConfirmed = await TryRollbackAsync(uploadTransaction);
                db.ChangeTracker.Clear();
                var recovered = await TryResolveCommittedUploadAsync(
                    fileId, uploadOperationId, stored, requestedImportToStudio, file.Barcode);
                if (recovered.HasValue) return recovered.Value;
                if (rollbackConfirmed)
                {
                    await TryDeleteAsync(stored.StorageKey);
                }
                return Result<RecordFileDocumentDto>.Fail(
                    "This record was updated by another upload. Please retry.", "document");
            }
            catch
            {
                if (!uploadCommitted)
                {
                    var rollbackConfirmed = await TryRollbackAsync(uploadTransaction);
                    db.ChangeTracker.Clear();
                    var recovered = await TryResolveCommittedUploadAsync(
                        fileId, uploadOperationId, stored, requestedImportToStudio, file.Barcode);
                    if (recovered.HasValue) return recovered.Value;
                    if (rollbackConfirmed) await TryDeleteAsync(stored.StorageKey);
                }
                throw;
            }
        }
    }

    private static Result<RecordFileDocumentDto> ResolveUploadReplay(
        RecordFileDocument committed, string barcode, StoredDocument stored, bool requestedImportToStudio)
    {
        if (committed.Sha256 == stored.Sha256
            && committed.SizeBytes == stored.SizeBytes
            && committed.OriginalFileName == stored.OriginalFileName
            && committed.ContentType == stored.ContentType
            && committed.ImportToStudio == requestedImportToStudio)
        {
            return Result<RecordFileDocumentDto>.Ok(ToDto(committed, barcode));
        }
        return Result<RecordFileDocumentDto>.Fail(
            "This upload operation was already used for different file content. Start a new upload.",
            "uploadOperationId");
    }

    private async Task<Result<RecordFileDocumentDto>?> TryResolveCommittedUploadAsync(
        int fileId, Guid? operationId, StoredDocument stored, bool requestedImportToStudio, string barcode)
    {
        if (operationId is not { } id) return null;
        try
        {
            var committed = await db.FileDocuments.AsNoTracking()
                .FirstOrDefaultAsync(candidate => candidate.RecordFileId == fileId
                    && candidate.UploadOperationId == id, CancellationToken.None);
            if (committed is null) return null;

            // A commit response can be lost after SQL Server has committed. Keep
            // the blob if that exact committed row references it.
            if (!string.Equals(committed.StorageKey, stored.StorageKey, StringComparison.Ordinal))
                await TryDeleteAsync(stored.StorageKey);
            return ResolveUploadReplay(committed, barcode, stored, requestedImportToStudio);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not confirm document upload operation {OperationId} after a write error.", id);
            return null;
        }
    }

    private async Task<bool> TryRollbackAsync(IDbContextTransaction transaction)
    {
        try
        {
            await transaction.RollbackAsync(CancellationToken.None);
            return true;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not confirm rollback of a document upload transaction.");
            return false;
        }
    }

    public async Task<Dictionary<int, string>?> GetOcrAsync(int fileId, long documentId, CancellationToken ct = default)
        => (await GetOcrSnapshotAsync(fileId, documentId, ct))?.Pages;

    public async Task<DocumentOcrSnapshotDto?> GetOcrSnapshotAsync(int fileId, long documentId,
        CancellationToken ct = default)
    {
        var row = await db.FileDocuments.AsNoTracking()
            .FirstOrDefaultAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (row is null) return null;

        var pages = await ReadSavedOcrAsync(row, documentStore, logger, ct);
        if (row.OcrPagesJson is null && HasNonEmptyOcrText(pages))
        {
            // Older attachment OCR lives in a private <GUID>.ocr.json sidecar.
            // Materialize it into the indexed SQL column on first read so registry
            // search can find it. A conditional update leaves concurrent corrections
            // or another migration attempt untouched; this is storage migration, not
            // a new OCR result, so the visible OCR revision does not change.
            var json = JsonSerializer.Serialize(pages);
            await db.FileDocuments
                .Where(d => d.Id == documentId && d.RecordFileId == fileId && d.OcrPagesJson == null)
                .ExecuteUpdateAsync(update => update.SetProperty(d => d.OcrPagesJson, json), ct);
        }

        return new DocumentOcrSnapshotDto(pages,
            ReadCorrectedOcrPages(row).Order().ToArray(), row.OcrRevision);
    }

    /// <summary>
    /// Explicit Admin maintenance continuation for legacy attachment OCR sidecars.
    /// Every call examines at most 100 rows and never runs during API startup.
    /// </summary>
    public async Task<AttachmentOcrSidecarBackfillResult> BackfillOcrSidecarsAsync(
        long? afterDocumentId, int batchSize, CancellationToken ct = default)
    {
        var size = Math.Clamp(batchSize, 1, MaxOcrSidecarBackfillBatchSize);
        var candidates = await db.FileDocuments.AsNoTracking()
            .Where(document => document.OcrPagesJson == null
                && (afterDocumentId == null || document.Id > afterDocumentId.Value))
            .OrderBy(document => document.Id)
            .Take(size + 1)
            .ToListAsync(ct);
        var hasMore = candidates.Count > size;
        var batch = candidates.Take(size).ToArray();
        var materialized = 0;

        foreach (var document in batch)
        {
            try
            {
                var pages = await ReadSavedOcrAsync(document, documentStore, logger, ct);
                if (!HasNonEmptyOcrText(pages)) continue;

                var json = JsonSerializer.Serialize(pages);
                materialized += await db.FileDocuments
                    .Where(candidate => candidate.Id == document.Id
                        && candidate.RecordFileId == document.RecordFileId
                        && candidate.OcrPagesJson == null)
                    .ExecuteUpdateAsync(update => update.SetProperty(candidate => candidate.OcrPagesJson, json), ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not materialize legacy OCR sidecar for document {DocumentId}.", document.Id);
            }
        }

        var nextCursor = batch.Length > 0 ? batch[^1].Id : afterDocumentId;
        return new AttachmentOcrSidecarBackfillResult(
            batch.Length, materialized, batch.Length - materialized, nextCursor, hasMore);
    }

    private static bool HasNonEmptyOcrText(IReadOnlyDictionary<int, string> pages) =>
        pages.Values.Any(text => !string.IsNullOrWhiteSpace(text));

    public async Task<Result<DocumentOcrJobDto>> QueueOcrJobAsync(
        int fileId, long documentId, CancellationToken ct = default)
    {
        var document = await db.FileDocuments.AsNoTracking()
            .FirstOrDefaultAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (document is null)
            return Result<DocumentOcrJobDto>.Fail("Document not found.", "documentId");

        var active = await db.DocumentOcrJobs
            .Where(job => job.RecordFileId == fileId && job.DocumentId == documentId
                && (job.Status == "Queued" || job.Status == "Running"))
            .OrderByDescending(job => job.RequestedAt)
            .ThenByDescending(job => job.Id)
            .FirstOrDefaultAsync(ct);
        if (active is not null) return Result<DocumentOcrJobDto>.Ok(ToJobDto(active));

        var engine = engines is null ? null : await engines.GetAsync(ct);
        var model = engine is null ? null : OcrEngineNames.ModelLabel(engine.Name);

        var now = DateTime.UtcNow;
        var job = new DocumentOcrJob
        {
            Id = Guid.NewGuid(),
            RecordFileId = fileId,
            DocumentId = documentId,
            SourceVersion = document.Version,
            Engine = engine?.Name,
            Languages = engine?.Languages,
            Model = model,
            RequestedAt = now,
            TotalPages = document.PageCount ?? (document.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase) ? 1 : null),
        };
        db.DocumentOcrJobs.Add(job);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.Entry(job).State = EntityState.Detached;
            active = await db.DocumentOcrJobs
                .AsNoTracking()
                .Where(candidate => candidate.RecordFileId == fileId && candidate.DocumentId == documentId
                    && (candidate.Status == "Queued" || candidate.Status == "Running"))
                .OrderByDescending(candidate => candidate.RequestedAt)
                .ThenByDescending(candidate => candidate.Id)
                .FirstOrDefaultAsync(ct);
            if (active is not null) return Result<DocumentOcrJobDto>.Ok(ToJobDto(active));
            return Result<DocumentOcrJobDto>.Fail("OCR could not be queued. Try again.", "ocr");
        }

        try
        {
            backgroundJobs.Enqueue<ScanProcessingJobs>(worker =>
                worker.ReextractDocumentOcrJobAsync(documentId, job.Id, CancellationToken.None));
            job.LastEnqueuedAt = DateTime.UtcNow;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not queue OCR job {JobId} for document {DocumentId}.", job.Id, documentId);
            job.Stage = "Dispatch pending";
            job.FailureCode = "dispatch_pending";
        }

        await audit.LogAsync(db, AuditAction.Update, "RecordFileDocument", document.Id.ToString(),
            "-", "OCR re-run queued", $"Queued OCR job {job.Id} for {document.OriginalFileName}", ct);
        await db.SaveChangesAsync(ct);
        return Result<DocumentOcrJobDto>.Ok(ToJobDto(job));
    }

    public async Task<DocumentOcrJobDto?> GetLatestOcrJobAsync(
        int fileId, long documentId, CancellationToken ct = default)
    {
        var documentExists = await db.FileDocuments.AsNoTracking()
            .AnyAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (!documentExists) return null;
        var job = await db.DocumentOcrJobs.AsNoTracking()
            .Where(candidate => candidate.RecordFileId == fileId && candidate.DocumentId == documentId)
            .OrderByDescending(candidate => candidate.RequestedAt)
            .ThenByDescending(candidate => candidate.Id)
            .FirstOrDefaultAsync(ct);
        return job is null ? null : ToJobDto(job);
    }

    public async Task<DocumentOcrJobDto?> GetOcrJobAsync(
        int fileId, long documentId, Guid jobId, CancellationToken ct = default)
    {
        var documentExists = await db.FileDocuments.AsNoTracking()
            .AnyAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (!documentExists) return null;
        var job = await db.DocumentOcrJobs.AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.Id == jobId && candidate.RecordFileId == fileId
                && candidate.DocumentId == documentId, ct);
        return job is null ? null : ToJobDto(job);
    }

    public async Task<Result<bool>> QueueOcrAsync(int fileId, long documentId, CancellationToken ct = default)
    {
        var result = await QueueOcrJobAsync(fileId, documentId, ct);
        return result.IsSuccess
            ? Result<bool>.Ok(true)
            : Result<bool>.Fail(result.Errors);
    }

    public async Task<Result<DocumentOcrCorrectionOutcome>> SaveOcrPageAsync(int fileId, long documentId,
        int pageNo, string text, int expectedRevision, CancellationToken ct = default)
    {
        var row = await db.FileDocuments
            .FirstOrDefaultAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (row is null) return Result<DocumentOcrCorrectionOutcome>.Fail("Document not found.", "documentId");
        if (expectedRevision < 0)
            return Result<DocumentOcrCorrectionOutcome>.Fail("An OCR revision is required.", "expectedRevision");
        var maxPage = row.PageCount;
        if (maxPage is null && row.ContentType == "application/pdf")
            maxPage = await TryReadPdfPageCountAsync(row, documentStore, ct)
                ?? MaxOcrPageWhenPdfPageCountUnknown;
        maxPage ??= 1;
        if (pageNo < 1 || pageNo > maxPage)
            return Result<DocumentOcrCorrectionOutcome>.Fail("Page is outside this document.", "pageNo");
        if (row.OcrRevision != expectedRevision)
            return Result<DocumentOcrCorrectionOutcome>.Ok(new(false, row.OcrRevision));

        var pages = await ReadSavedOcrAsync(row, documentStore, logger, ct);
        var corrected = ReadCorrectedOcrPages(row);
        var sources = ReadPageSources(row, pages);
        var hadText = pages.TryGetValue(pageNo, out var previous);
        var before = $"page={pageNo}; revision={row.OcrRevision}; saved={hadText}; manual={corrected.Contains(pageNo)}; characters={previous?.Length ?? 0}";
        pages[pageNo] = text;
        corrected.Add(pageNo);
        sources[pageNo] = "manual";
        row.OcrPagesJson = JsonSerializer.Serialize(pages);
        row.OcrCorrectedPagesJson = JsonSerializer.Serialize(corrected);
        row.OcrPageSourcesJson = JsonSerializer.Serialize(sources);
        row.OcrRevision++;

        await audit.LogAsync(db, AuditAction.Update, "RecordFileDocument", row.Id.ToString(), before,
            $"page={pageNo}; revision={row.OcrRevision}; saved=True; manual=True; characters={text.Length}",
            $"Saved OCR correction for attachment v{row.Version}, page {pageNo}", ct);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            var currentRevision = await db.FileDocuments.AsNoTracking()
                .Where(d => d.Id == documentId && d.RecordFileId == fileId)
                .Select(d => (int?)d.OcrRevision).FirstOrDefaultAsync(ct);
            return currentRevision is { } revision
                ? Result<DocumentOcrCorrectionOutcome>.Ok(new(false, revision))
                : Result<DocumentOcrCorrectionOutcome>.Fail("Document not found.", "documentId");
        }

        await audit.AnnounceAsync(RealtimeChannels.Digitization, "document.ocr.updated",
            row.Id.ToString(), "An attachment OCR correction was saved.");
        return Result<DocumentOcrCorrectionOutcome>.Ok(new(true, row.OcrRevision));
    }

    private static async Task<int?> TryReadPdfPageCountAsync(
        RecordFileDocument row, IPrivateDocumentStore store, CancellationToken ct)
    {
        if (row.SizeBytes <= 0 || row.SizeBytes > store.MaxUploadBytes || row.SizeBytes > int.MaxValue)
            return null;

        await using var source = await store.OpenReadAsync(row.StorageKey, ct);
        if (source is null) return null;

        var content = new byte[(int)row.SizeBytes];
        var offset = 0;
        while (offset < content.Length)
        {
            var read = await source.ReadAsync(content.AsMemory(offset), ct);
            if (read == 0) return null;
            offset += read;
        }
        if (await source.ReadAsync(new byte[1].AsMemory(), ct) != 0) return null;

        try
        {
            using var document = DocLib.Instance.GetDocReader(
                content, new PageDimensions(1, 1));
            var pageCount = document.GetPageCount();
            return pageCount > 0 ? pageCount : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Retain the existing bounded fallback for PDFs PDFium cannot inspect.
            return null;
        }
    }

    internal static async Task<Dictionary<int, string>> ReadSavedOcrAsync(
        RecordFileDocument row, IPrivateDocumentStore store, ILogger logger, CancellationToken ct)
    {
        if (row.OcrPagesJson is { } json)
            return JsonSerializer.Deserialize<Dictionary<int, string>>(json) ?? [];

        try
        {
            var legacy = await store.ReadOcrAsync(row.StorageKey, ct);
            return legacy is null ? [] : JsonSerializer.Deserialize<Dictionary<int, string>>(legacy) ?? [];
        }
        catch (Exception ex) when (ex is JsonException or IOException)
        {
            logger.LogWarning(ex, "Could not read legacy OCR for document {DocumentId}.", row.Id);
            return [];
        }
    }

    internal static HashSet<int> ReadCorrectedOcrPages(RecordFileDocument document) =>
        document.OcrCorrectedPagesJson is { } json
            ? JsonSerializer.Deserialize<HashSet<int>>(json) ?? []
            : [];

    internal static Dictionary<int, string> ReadPageSources(
        RecordFileDocument document, IReadOnlyDictionary<int, string> pages)
    {
        Dictionary<int, string> sources = [];
        if (document.OcrPageSourcesJson is { } json)
        {
            try
            {
                sources = JsonSerializer.Deserialize<Dictionary<int, string>>(json) ?? [];
            }
            catch (JsonException)
            {
                sources = [];
            }
        }

        var corrected = ReadCorrectedOcrPages(document);
        foreach (var page in pages.Keys)
        {
            // Corrected markers remain authoritative for pre-provenance manual edits.
            if (corrected.Contains(page)) sources[page] = "manual";
            // Page-level provenance was added after attachment OCR was already
            // persisted. OcrProcessedAt proves those older saved pages came from
            // an OCR pass, so do not classify them as unknown and block reruns.
            else if (document.OcrProcessedAt is not null
                && sources.GetValueOrDefault(page) != "manual")
                sources[page] = "machine";
            else if (!sources.TryGetValue(page, out var source)
                || source is not ("machine" or "manual" or "legacy_unknown"))
                sources[page] = "legacy_unknown";
        }
        foreach (var page in corrected)
            sources[page] = "manual";
        return sources;
    }

    public async Task<PrivateDocumentContent?> OpenAsync(int fileId, long documentId, CancellationToken ct = default)
    {
        var row = await db.FileDocuments.AsNoTracking().Include(d => d.RecordFile)
            .FirstOrDefaultAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (row?.RecordFile is null) return null;
        var stream = await documentStore.OpenReadAsync(row.StorageKey, ct);
        return stream is null ? null : new PrivateDocumentContent(row.OriginalFileName, row.ContentType, row.SizeBytes, row.Sha256, stream);
    }

    /// <summary>Removes one stored scan version. Admin-only (enforced by the controller).</summary>
    public async Task<Result<bool>> DeleteAsync(int fileId, long documentId, CancellationToken ct = default)
    {
        var row = await db.FileDocuments.Include(d => d.RecordFile)
            .FirstOrDefaultAsync(d => d.Id == documentId && d.RecordFileId == fileId, ct);
        if (row?.RecordFile is null) return Result<bool>.Fail("Scan version not found.", "documentId");

        var barcode = row.RecordFile.Barcode;
        var key = row.StorageKey;
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        db.FileDocuments.Remove(row);
        db.ProcessedScanBlobCleanups.Add(new ProcessedScanBlobCleanup { StorageKey = key });
        await db.SaveChangesAsync(ct);
        await audit.LogAsync(db, AuditAction.Delete, "RecordFileDocument", row.Id.ToString(),
            $"{row.OriginalFileName} v{row.Version}; bytes={row.SizeBytes}; sha256={row.Sha256}", "deleted",
            $"Deleted scan {row.OriginalFileName} v{row.Version} from {barcode}", ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        // The durable intent commits with the row removal and audit. The shared
        // cleanup worker protects keys still referenced elsewhere and retries
        // transient storage failures.
        await audit.AnnounceAsync(RealtimeChannels.Files, "file.document.deleted", fileId.ToString(),
            $"{row.OriginalFileName} v{row.Version} removed from {barcode}");
        return Result<bool>.Ok(true);
    }

    private async Task TryDeleteAsync(string key)
    {
        try { await documentStore.DeleteAsync(key, CancellationToken.None); }
        catch (Exception ex) { logger.LogError(ex, "Could not clean up document key {StorageKey}.", key); }
    }
}
