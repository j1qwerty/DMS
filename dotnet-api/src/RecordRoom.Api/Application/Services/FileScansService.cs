using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using System.Data;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Jobs;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// File-centric digitization (user decision 2026-10-28): every file carries its
/// own scan pages — upload a full PDF or add page-by-page scans — and the
/// Digitization section is the pending-review queue across files. The legacy
/// employee/folder batches no longer exist.
/// </summary>
public interface IFileScansService
{
    /// <summary>Reads one file's scan pages and PDF deliverables in one serializable snapshot.</summary>
    Task<FileReviewStateDto> ReviewStateAsync(int fileId, CancellationToken ct = default);

    /// <summary>All scan pages of one file, every status, newest version last per page.</summary>
    Task<FileScanPageDto[]> ListByFileAsync(int fileId, CancellationToken ct = default);

    /// <summary>Registers a scanned page (metadata first; the scan image follows).</summary>
    Task<Result<FileScanPageDto>> AddAsync(int fileId, ScanAddInput input, CancellationToken ct = default);

    /// <summary>Attaches the scanned image/PDF as the next version of a page row.</summary>
    Task<Result<FileScanPageDto>> AddDocumentAsync(long scanId, Microsoft.AspNetCore.Http.IFormFile? document,
        CancellationToken ct = default, Guid? uploadOperationId = null);

    /// <summary>Saves a human correction to a scan page's OCR text, including an intentional clear.</summary>
    Task<Result<FileScanPageDto>> SaveOcrTextAsync(
        long scanId, string text, int expectedRevision, string expectedSourceRevision,
        CancellationToken ct = default);

    Task<PrivateDocumentContent?> OpenDocumentAsync(long scanId, CancellationToken ct = default);

    Task<Result<bool>> RemoveAsync(long scanId, CancellationToken ct = default);

    Task<Result<FileScanPageDto>> ReviewAsync(long scanId, PageReviewInput input, CancellationToken ct = default);

    /// <summary>Reviews every pending page of one file at once; returns how many moved.</summary>
    Task<Result<int>> ReviewAllAsync(int fileId, PageReviewInput input, CancellationToken ct = default);

    /// <summary>
    /// Reviews a chosen set of one file's pages in one request — the review
    /// screen decides on a selection, and one call per page turns a 30-page
    /// decision into 30 round trips.
    /// </summary>
    Task<Result<int>> ReviewSetAsync(int fileId, long[] scanIds, PageReviewInput input, CancellationToken ct = default);

    /// <summary>The pending-review queue across all files.</summary>
    Task<FileScanPageDto[]> PendingAsync(string? search, CancellationToken ct = default);

    Task<DigitizationProgressDto[]> ProgressAsync(string? search, CancellationToken ct = default);

    /// <summary>Returns the filtered digitization worklist as a bounded SQL page.</summary>
    Task<PagedResult<DigitizationProgressDto>> ProgressPageAsync(
        string? search, int page, int pageSize, CancellationToken ct = default);

    /// <summary>One summary row per file with pending scan/PDF review items.</summary>
    Task<PagedResult<DigitizationReviewQueueDto>> ReviewQueuePageAsync(
        string? search, int page, int pageSize, CancellationToken ct = default);

    Task<int> PendingReviewCountAsync(CancellationToken ct = default);
}

public sealed class FileScansService(
    AppDbContext db,
    IAuditWriter audit,
    ICurrentUserAccessor current,
    IPrivateDocumentStore documentStore,
    IFileRefs fileRefs,
    Microsoft.Extensions.Configuration.IConfiguration configuration,
    ILogger<FileScansService> logger,
    Hangfire.IBackgroundJobClient backgroundJobs) : IFileScansService
{
    private const string WorklistSearchCollation = "Latin1_General_100_CI_AS";
    private static readonly string[] DocumentSizes = ["A0", "A1", "A2", "A3", "A4", "Other"];
    private sealed record ProgressRow(
        int FileId, string Barcode, string FileNumber, string Subject, string Department, RecordStatus Status,
        int PagesTotal, int Approved, int Processing, int Pending, int Rejected, int Duplicate,
        int ImportsPending, int Deliverables, int DeliverablesPending, DateTime? LastActivityAt,
        int StudioImportsRequested, int StudioImportsQueued, int StudioImportsRunning,
        int StudioImportsFailed, int StudioImportsCompleted,
        int AttachmentOcrQueued, int AttachmentOcrRunning, int AttachmentOcrFailed);

    private static FileScanPageDto ToPage(FileScanPage p, int fileId) => new(
        p.Id, fileId, p.Barcode, p.FileName, p.PageNo, p.Version, p.DocumentSize,
        Display.Page(p.Status), p.Note, p.UploadedAt, p.UploadedBy,
        !string.IsNullOrWhiteSpace(p.StorageKey), p.ContentType, p.SizeBytes, p.Sha256,
        p.PageCount, p.PageIndex,
        FileNumber: null,
        OrderIndex: p.OrderIndex,
        Dpi: p.Dpi,
        Enhancement: p.Enhancement,
        HasProcessed: !string.IsNullOrWhiteSpace(p.ProcessedStorageKey),
        OcrText: p.OcrText,
        SourceRevision: ScanRevision.Source(p),
        OcrRevision: p.OcrRevision,
        OcrTextSource: p.OcrTextSource);

    public async Task<FileScanPageDto[]> ListByFileAsync(int fileId, CancellationToken ct = default)
    {
        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return [];

        var rows = await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == file.Barcode)
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.PageNo).ThenBy(p => p.Version)
            .ToListAsync(ct);
        var revision = ScanRevision.Workspace(rows);
        var pages = rows.Select(p => ToPage(p, fileId) with
        {
            WorkspaceRevision = revision,
            OrderRevision = ScanRevision.Order(rows),
        }).ToArray();

        var importJobIds = rows
            .Where(p => p.StudioPdfImportJobId.HasValue)
            .Select(p => p.StudioPdfImportJobId!.Value)
            .Distinct()
            .ToArray();
        if (importJobIds.Length > 0)
        {
            var pageImportJobs = rows.ToDictionary(page => page.Id, page => page.StudioPdfImportJobId);
            var sourceAttachments = await (
                from job in db.StudioPdfImportJobs.AsNoTracking()
                join document in db.FileDocuments.AsNoTracking() on job.DocumentId equals document.Id
                where importJobIds.Contains(job.Id)
                select new
                {
                    JobId = job.Id,
                    FileName = document.OriginalFileName,
                    Version = job.SourceVersion,
                    SourceSha256 = job.SourceSha256,
                }).ToDictionaryAsync(source => source.JobId, ct);

            pages = pages.Select(page =>
            {
                var jobId = pageImportJobs[page.Id];
                return jobId.HasValue && sourceAttachments.TryGetValue(jobId.Value, out var source)
                    ? page with
                    {
                        SourceAttachmentFileName = source.FileName,
                        SourceAttachmentVersion = source.Version,
                        StudioPdfImportJobId = source.JobId,
                        SourceSha256 = source.SourceSha256,
                    }
                    : page;
            }).ToArray();
        }

        return await fileRefs.EnrichAsync(pages, ct);
    }

    public async Task<FileReviewStateDto> ReviewStateAsync(int fileId, CancellationToken ct = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(row => row.Id == fileId, ct);
        if (file is null)
        {
            await transaction.CommitAsync(ct);
            return new([], []);
        }

        var scans = await ListByFileAsync(fileId, ct);
        var derivatives = await db.Derivatives.AsNoTracking()
            .Where(row => row.Barcode == file.Barcode)
            .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id)
            .ToListAsync(ct);
        var pdfs = derivatives.Select(row => ScanStudioService.ToDto(row, file)).ToArray();

        await transaction.CommitAsync(ct);
        return new(scans, pdfs);
    }

    public async Task<DigitizationProgressDto[]> ProgressAsync(string? search, CancellationToken ct = default)
    {
        var rows = await BuildProgressQuery(search).ToArrayAsync(ct);
        return rows.Select(ToProgressDto).ToArray();
    }

    public async Task<PagedResult<DigitizationProgressDto>> ProgressPageAsync(
        string? search, int page, int pageSize, CancellationToken ct = default)
    {
        var requestedPage = Math.Max(1, page);
        var size = Math.Clamp(pageSize, 1, 200);
        var query = BuildProgressQuery(search);
        var total = await query.CountAsync(ct);
        var maxPage = Math.Max(1, (int)Math.Ceiling(total / (double)size));
        var p = Math.Min(requestedPage, maxPage);
        var offset = (long)(p - 1) * size;
        var collectionTotal = await BuildProgressQuery(null).CountAsync(ct);
        var rows = await query
            .Skip(offset > int.MaxValue ? int.MaxValue : (int)offset)
            .Take(size)
            .ToArrayAsync(ct);
        return new PagedResult<DigitizationProgressDto>(rows.Select(ToProgressDto).ToArray(), total, p, size, collectionTotal);
    }

    public async Task<PagedResult<DigitizationReviewQueueDto>> ReviewQueuePageAsync(
        string? search, int page, int pageSize, CancellationToken ct = default)
    {
        var requestedPage = Math.Max(1, page);
        var size = Math.Clamp(pageSize, 1, 200);
        var query = BuildReviewQueueQuery(search);
        var total = await query.CountAsync(ct);
        var maxPage = Math.Max(1, (int)Math.Ceiling(total / (double)size));
        var p = Math.Min(requestedPage, maxPage);
        var offset = (long)(p - 1) * size;
        var collectionTotal = await BuildReviewQueueQuery(null).CountAsync(ct);
        var rows = await query
            .OrderByDescending(row => row.LastActivityAt)
            .ThenBy(row => row.FileNumber)
            .ThenBy(row => row.FileId)
            .Skip(offset > int.MaxValue ? int.MaxValue : (int)offset)
            .Take(size)
            .ToArrayAsync(ct);
        return new PagedResult<DigitizationReviewQueueDto>(rows, total, p, size, collectionTotal);
    }

    private static DigitizationProgressDto ToProgressDto(ProgressRow row) => new(
        row.FileId, row.Barcode, row.FileNumber, row.Subject, row.Department, Display.Record(row.Status),
        row.PagesTotal, row.Approved, row.Processing, row.Pending, row.Rejected, row.Duplicate,
        row.ImportsPending, row.Deliverables, row.DeliverablesPending, row.LastActivityAt,
        row.StudioImportsRequested, row.StudioImportsQueued, row.StudioImportsRunning,
        row.StudioImportsFailed, row.StudioImportsCompleted,
        row.AttachmentOcrQueued, row.AttachmentOcrRunning, row.AttachmentOcrFailed);

    private IQueryable<ProgressRow> BuildProgressQuery(string? search)
    {
        var files = db.Files.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            if (db.Database.IsSqlServer())
            {
                // Apply an explicit case-insensitive, accent-sensitive collation
                // so the search contract does not depend on the database default.
                // Keep column expressions free of per-row LOWER() conversions.
                files = files.Where(f => EF.Functions.Collate(f.Barcode, WorklistSearchCollation).Contains(term)
                    || EF.Functions.Collate(f.FileNumber, WorklistSearchCollation).Contains(term)
                    || EF.Functions.Collate(f.Subject, WorklistSearchCollation).Contains(term)
                    || EF.Functions.Collate(f.Department, WorklistSearchCollation).Contains(term));
            }
            else
            {
                var folded = term.ToLowerInvariant();
                files = files.Where(f => f.Barcode.ToLower().Contains(folded) || f.FileNumber.ToLower().Contains(folded)
                    || f.Subject.ToLower().Contains(folded) || f.Department.ToLower().Contains(folded));
            }
        }

        // Count only the latest durable request for each attachment. Historical
        // retries remain in storage but must not inflate the current worklist.
        var studioImportJobs = db.StudioPdfImportJobs.AsNoTracking();
        var latestStudioJobs = studioImportJobs
            .Where(job => job.Id == studioImportJobs
                .Where(candidate => candidate.RecordFileId == job.RecordFileId
                    && candidate.DocumentId == job.DocumentId)
                .OrderByDescending(candidate => candidate.RequestedAt)
                .ThenByDescending(candidate => candidate.Id)
                .Select(candidate => candidate.Id)
                .FirstOrDefault());
        // Count only the latest durable OCR request per attachment. Historical
        // retries stay in storage without inflating the operator worklist.
        var currentDocumentOcrJobs = db.DocumentOcrJobs.AsNoTracking()
            .Where(job => db.FileDocuments.AsNoTracking().Any(document =>
                document.Id == job.DocumentId && document.RecordFileId == job.RecordFileId));
        var latestAttachmentOcrJobs = currentDocumentOcrJobs
            .Where(job => job.Id == currentDocumentOcrJobs
                .Where(candidate => candidate.RecordFileId == job.RecordFileId
                    && candidate.DocumentId == job.DocumentId)
                .OrderByDescending(candidate => candidate.RequestedAt)
                .ThenByDescending(candidate => candidate.Id)
                .Select(candidate => candidate.Id)
                .FirstOrDefault());

        // Keep all aggregation correlated to each file. This translates to
        // scalar subqueries on both SQL Server and SQLite, avoids aggregate
        // left-join translation gaps, and lets the caller page in SQL.
        return from file in files
               let pageTotal = db.ScanPages.Count(page => page.Barcode == file.Barcode)
               let pageApproved = db.ScanPages.Count(page => page.Barcode == file.Barcode
                   && (page.Status == PageStatus.Approved || page.Status == PageStatus.Active))
               let pageProcessing = db.ScanPages.Count(page => page.Barcode == file.Barcode
                   && page.Status == PageStatus.Processing)
               let pagePending = db.ScanPages.Count(page => page.Barcode == file.Barcode
                   && page.Status == PageStatus.PendingReview)
               let pageRejected = db.ScanPages.Count(page => page.Barcode == file.Barcode
                   && page.Status == PageStatus.Rejected)
               let pageDuplicate = db.ScanPages.Count(page => page.Barcode == file.Barcode
                   && page.Status == PageStatus.Duplicate)
               let pageLatest = db.ScanPages.Where(page => page.Barcode == file.Barcode)
                   .Select(page => (DateTime?)page.UploadedAt).Max()
               let pdfTotal = db.Derivatives.Count(pdf => pdf.Barcode == file.Barcode)
               let pdfPending = db.Derivatives.Count(pdf => pdf.Barcode == file.Barcode
                   && pdf.Status == "Pending approval")
               let pdfLatest = db.Derivatives.Where(pdf => pdf.Barcode == file.Barcode)
                   .Select(pdf => (DateTime?)pdf.CreatedAt).Max()
               let importTotal = db.FileDocuments.Count(document => document.RecordFileId == file.Id
                   && document.ImportToStudio)
               let importLatest = db.FileDocuments.Where(document => document.RecordFileId == file.Id
                       && document.ImportToStudio)
                   .Select(document => (DateTime?)document.UploadedAt).Max()
               let studioImportRequested = latestStudioJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Requested")
               let studioImportQueued = latestStudioJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Queued")
               let studioImportRunning = latestStudioJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Running")
               let studioImportFailed = latestStudioJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Failed")
               let studioImportCompleted = latestStudioJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Completed")
               let studioImportLatest = latestStudioJobs.Where(job => job.RecordFileId == file.Id)
                   .Select(job => (DateTime?)(job.FinishedAt ?? job.StartedAt ?? job.RequestedAt)).Max()
               let attachmentOcrQueued = latestAttachmentOcrJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Queued")
               let attachmentOcrRunning = latestAttachmentOcrJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Running")
               let attachmentOcrFailed = latestAttachmentOcrJobs.Count(job => job.RecordFileId == file.Id
                   && job.Status == "Failed")
               let lastActivityAt = pageLatest != null
                   && (pdfLatest == null || pageLatest >= pdfLatest)
                   && (importLatest == null || pageLatest >= importLatest)
                   && (studioImportLatest == null || pageLatest >= studioImportLatest)
                   ? pageLatest
                   : pdfLatest != null
                       && (importLatest == null || pdfLatest >= importLatest)
                       && (studioImportLatest == null || pdfLatest >= studioImportLatest)
                       ? pdfLatest
                       : importLatest != null
                           && (studioImportLatest == null || importLatest >= studioImportLatest)
                           ? importLatest
                           : studioImportLatest
               where pageTotal > 0 || pdfTotal > 0 || importTotal > 0
                   || latestStudioJobs.Any(job => job.RecordFileId == file.Id)
                   || file.Status == RecordStatus.UnderDigitization
               orderby lastActivityAt descending, file.FileNumber, file.Id
               select new ProgressRow(
                   file.Id,
                   file.Barcode,
                   file.FileNumber,
                   file.Subject,
                   file.Department,
                   file.Status,
                   pageTotal,
                   pageApproved,
                   pageProcessing,
                   pagePending,
                   pageRejected,
                   pageDuplicate,
                   importTotal,
                   pdfTotal,
                   pdfPending,
                   lastActivityAt,
                   studioImportRequested,
                   studioImportQueued,
                   studioImportRunning,
                   studioImportFailed,
                   studioImportCompleted,
                   attachmentOcrQueued,
                   attachmentOcrRunning,
                   attachmentOcrFailed);
    }

    private IQueryable<DigitizationReviewQueueDto> BuildReviewQueueQuery(string? search)
    {
        var files = db.Files.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            if (db.Database.IsSqlServer())
            {
                // Keep the Worklist and Review searches aligned even when the
                // database default collation is case-sensitive.
                files = files.Where(file => EF.Functions.Collate(file.Barcode, WorklistSearchCollation).Contains(term)
                    || EF.Functions.Collate(file.FileNumber, WorklistSearchCollation).Contains(term)
                    || EF.Functions.Collate(file.Subject, WorklistSearchCollation).Contains(term)
                    || EF.Functions.Collate(file.Department, WorklistSearchCollation).Contains(term));
            }
            else
            {
                var folded = term.ToLowerInvariant();
                files = files.Where(file => file.Barcode.ToLower().Contains(folded)
                    || file.FileNumber.ToLower().Contains(folded)
                    || file.Subject.ToLower().Contains(folded)
                    || file.Department.ToLower().Contains(folded));
            }
        }

        var scanQueue = db.ScanPages.AsNoTracking()
            .Where(scan => scan.Status == PageStatus.PendingReview)
            .GroupBy(scan => scan.Barcode)
            .Select(group => new
            {
                Barcode = group.Key,
                Count = group.Count(),
                LastActivity = group.Max(scan => (DateTime?)scan.UploadedAt),
            });
        var pdfQueue = db.Derivatives.AsNoTracking()
            .Where(derivative => derivative.Status == "Pending approval")
            .GroupBy(derivative => derivative.Barcode)
            .Select(group => new
            {
                Barcode = group.Key,
                Count = group.Count(),
                LastActivity = group.Max(derivative => (DateTime?)derivative.CreatedAt),
            });

        return from file in files
               join scanGroup in scanQueue on file.Barcode equals scanGroup.Barcode into scanGroups
               from scans in scanGroups.DefaultIfEmpty()
               join pdfGroup in pdfQueue on file.Barcode equals pdfGroup.Barcode into pdfGroups
               from pdfs in pdfGroups.DefaultIfEmpty()
               where (scans != null && scans.Count > 0) || (pdfs != null && pdfs.Count > 0)
               select new DigitizationReviewQueueDto(
                   file.Id,
                   file.Barcode,
                   file.FileNumber,
                   file.Subject,
                   file.Department,
                   scans == null ? 0 : scans.Count,
                   pdfs == null ? 0 : pdfs.Count,
                   scans != null && scans.LastActivity != null
                       && (pdfs == null || pdfs.LastActivity == null || scans.LastActivity >= pdfs.LastActivity)
                       ? scans.LastActivity
                       : pdfs == null ? null : pdfs.LastActivity);
    }

    public async Task<Result<FileScanPageDto>> AddAsync(int fileId, ScanAddInput input, CancellationToken ct)
    {
        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return Result<FileScanPageDto>.Fail("File not found.", "fileId");
        if (input.PageNo < 1) return Result<FileScanPageDto>.Fail("Page number starts at 1.", "pageNo");

        var size = input.DocumentSize is { Length: > 0 } given
            ? given.Trim().ToUpperInvariant()
            : file.DocumentSize;
        if (!DocumentSizes.Contains(size))
            return Result<FileScanPageDto>.Fail("Choose one of A0, A1, A2, A3, A4 or Other.", "documentSize");

        // Page membership, the latest-version decision and the appended order
        // must be one workspace write. Otherwise two concurrent registrations
        // can both allocate the same version/order from the same snapshot, or
        // publish membership while a reorder/review is validating its snapshot.
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, fileId, ct))
            return Result<FileScanPageDto>.Fail(
                "The workspace is being updated. Reload and retry adding this page.", "workspace");

        // Legacy duplicate-page rule, kept per file: the same file and page
        // re-scanned becomes the next version rather than overwriting an
        // approved page.
        var nextVersion = await db.ScanPages
            .Where(p => p.Barcode == file.Barcode && p.PageNo == input.PageNo)
            .Select(p => (int?)p.Version)
            .MaxAsync(ct) ?? 0;
        nextVersion += 1;

        var hasActive = await db.ScanPages.AnyAsync(
            p => p.Barcode == file.Barcode && p.PageNo == input.PageNo && p.Status == PageStatus.Active, ct);

        // §3.4: new pages join the composition after every existing page.
        var nextOrder = await db.ScanPages
            .Where(p => p.Barcode == file.Barcode)
            .Select(p => (int?)p.OrderIndex).MaxAsync(ct) ?? 0;

        var page = new FileScanPage
        {
            OrderIndex = nextOrder + 1,
            Barcode = file.Barcode,
            FileName = string.IsNullOrWhiteSpace(input.FileName)
                ? $"{file.Barcode}-FILE-{input.PageNo}{(nextVersion > 1 ? $"-V{nextVersion}" : string.Empty)}.pdf"
                : input.FileName.Trim(),
            PageNo = input.PageNo,
            Version = nextVersion,
            DocumentSize = size,
            Status = nextVersion > 1 && hasActive ? PageStatus.Duplicate : PageStatus.PendingReview,
            Note = nextVersion > 1 ? $"Rescan of an existing page (previous version {nextVersion - 1})." : string.Empty,
            UploadedAt = DateTime.UtcNow,
            UploadedBy = current.UserName,
        };

        db.ScanPages.Add(page);
        await audit.LogAsync(db, AuditAction.Create, "FileScanPage", "pending",
            "-", $"{page.FileName} v{page.Version}",
            $"Page {page.PageNo} of {file.Barcode} added");
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.added", page.Id.ToString(),
            $"{page.FileName} added to {file.Barcode}");

        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync(new[] { ToPage(page, fileId) }, ct))[0]);
    }

    /// <summary>
    /// OCR moved to the background: a multi-page Hindi scan can take minutes
    /// through tesseract, so the upload request stores the document, marks the
    /// page "Processing" and returns immediately. The job rasterizes and OCRs
    /// the stored bytes, writes the text and lands the page on its real status
    /// (duplicate when an active version of the page exists, pending review
    /// otherwise). The UI hears "page.processed" on the digitization channel
    /// and refreshes.
    /// </summary>
    private void QueueOcr(FileScanPage page) =>
        backgroundJobs.Enqueue<ScanProcessingJobs>(job => job.ExtractOcrAsync(page.Id));

    public async Task<Result<FileScanPageDto>> AddDocumentAsync(
        long scanId, Microsoft.AspNetCore.Http.IFormFile? document, CancellationToken ct = default,
        Guid? uploadOperationId = null)
    {
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");

        var storedResult = await documentStore.SaveAsync(document, ct);
        if (!storedResult.IsSuccess) return Result<FileScanPageDto>.Fail(storedResult.Errors);
        var stored = storedResult.Value;

        // §3.2 DPI gate: a scan below the minimum is rejected with a field-level
        // error before any metadata is written. 0 disables the gate; PDFs carry
        // no DPI and pass (their quality is judged at review).
        var minimumDpi = configuration.GetValue("Quality:MinimumScanDpi", 200);
        if (minimumDpi > 0 && stored.Dpi is int dpi && dpi < minimumDpi)
        {
            await TryDeleteAsync(stored.StorageKey);
            return Result<FileScanPageDto>.Fail(
                $"This scan is {dpi} DPI; the minimum for digitization is {minimumDpi} DPI. Rescan at a higher resolution.",
                "document");
        }

        if (uploadOperationId is { } operationId)
        {
            FileScanUploadOperation? committed;
            try
            {
                committed = await db.ScanUploadOperations.AsNoTracking()
                    .FirstOrDefaultAsync(candidate => candidate.TargetScanId == scanId
                        && candidate.OperationId == operationId, ct);
            }
            catch
            {
                await TryDeleteAsync(stored.StorageKey);
                throw;
            }

            if (committed is not null)
            {
                await TryDeleteAsync(stored.StorageKey);
                return await ResolveUploadReplayAsync(committed, stored, ct);
            }
        }

        // Serialize uploads to the logical page, not just a scan-row ID. A
        // metadata-only row can be filled once; after that, each intentional
        // upload is a new version. Take the workspace lock before the per-page
        // upload lock, matching review/source-edit lock order. This keeps the
        // membership change in the same serialized workspace sequence as a
        // reorder, replacement or review decision.
        await using var uploadTransaction = await db.Database.BeginTransactionAsync(ct);
        try
        {
            var workspaceFileId = await db.Files.AsNoTracking()
                .Where(file => file.Barcode == page.Barcode)
                .Select(file => (int?)file.Id).FirstOrDefaultAsync(ct);
            if (workspaceFileId is null || !await ScanRevision.LockWorkspaceAsync(db, workspaceFileId.Value, ct))
            {
                await uploadTransaction.RollbackAsync(ct);
                await TryDeleteAsync(stored.StorageKey);
                return Result<FileScanPageDto>.Fail(
                    "The workspace is being updated. Reload and retry this upload.", "workspace");
            }
            await AcquirePageUploadLockAsync(page.Barcode, page.PageNo, ct);
            await db.Entry(page).ReloadAsync(ct);
            if (db.Entry(page).State == EntityState.Detached)
            {
                await uploadTransaction.RollbackAsync(ct);
                await TryDeleteAsync(stored.StorageKey);
                return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
            }

            // Another request using this same operation ID may have committed
            // while this request was saving its blob and waiting for the lock.
            if (uploadOperationId is { } waitingOperationId)
            {
                var racedReceipt = await db.ScanUploadOperations.AsNoTracking()
                    .FirstOrDefaultAsync(candidate => candidate.TargetScanId == scanId
                        && candidate.OperationId == waitingOperationId, ct);
                if (racedReceipt is not null)
                {
                    await uploadTransaction.RollbackAsync(ct);
                    db.ChangeTracker.Clear();
                    await TryDeleteAsync(stored.StorageKey);
                    return await ResolveUploadReplayAsync(racedReceipt, stored, ct);
                }
            }
        }
        catch
        {
            await TryRollbackAsync(uploadTransaction);
            db.ChangeTracker.Clear();
            await TryDeleteAsync(stored.StorageKey);
            throw;
        }

        // A metadata-only registration is filled in place: registering the page
        // and attaching its scan is one page, not two versions. Attaching a
        // document to a row that already has one is a rescan and becomes the
        // next version.
        if (page.StorageKey is null)
        {
            var beforeFile = page.FileName;
            page.FileName = stored.OriginalFileName;
            page.StorageKey = stored.StorageKey;
            page.ContentType = stored.ContentType;
            page.SizeBytes = stored.SizeBytes;
            page.Sha256 = stored.Sha256;
            page.PageCount = stored.PageCount;
            page.Dpi = stored.Dpi;
            // "Processing" while the background OCR pass runs; it lands back on
            // the page's real status when the pass finishes.
            page.Status = PageStatus.Processing;
            if (uploadOperationId is { } attachOperationId)
                db.ScanUploadOperations.Add(ToUploadOperation(scanId, attachOperationId, page.Id, stored));
            await audit.LogAsync(db, AuditAction.Update, "FileScanPage", page.Id.ToString(),
                beforeFile,
                $"{stored.OriginalFileName}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
                $"Attached scan for page {page.PageNo} of {page.Barcode}", ct);
            try
            {
                await db.SaveChangesAsync(ct);
                await uploadTransaction.CommitAsync(ct);
            }
            catch (DbUpdateException ex)
            {
                logger.LogWarning(ex, "Could not attach document to scan {ScanId}.", scanId);
                var rollbackConfirmed = await TryRollbackAsync(uploadTransaction);
                db.ChangeTracker.Clear();
                var recovered = await TryResolveCommittedUploadAsync(scanId, page.Id, uploadOperationId, stored);
                if (recovered.HasValue) return recovered.Value;
                if (rollbackConfirmed) await TryDeleteAsync(stored.StorageKey);
                return Result<FileScanPageDto>.Fail("This page was updated by another upload. Please retry.", "document");
            }
            catch
            {
                var rollbackConfirmed = await TryRollbackAsync(uploadTransaction);
                db.ChangeTracker.Clear();
                var recovered = await TryResolveCommittedUploadAsync(scanId, page.Id, uploadOperationId, stored);
                if (recovered.HasValue) return recovered.Value;
                if (rollbackConfirmed) await TryDeleteAsync(stored.StorageKey);
                throw;
            }
            await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.added", page.Id.ToString(),
                $"{stored.OriginalFileName} attached to {page.Barcode} page {page.PageNo}");
            QueueOcr(page);
            var fileForRow = await db.Files.AsNoTracking().FirstAsync(f => f.Barcode == page.Barcode, ct);
            return Result<FileScanPageDto>.Ok(
                (await fileRefs.EnrichAsync(new[] { ToPage(page, fileForRow.Id) }, ct))[0]);
        }

        var version = (await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == page.Barcode && p.PageNo == page.PageNo)
            .Select(p => (int?)p.Version).MaxAsync(ct) ?? 0) + 1;
        var rescan = new FileScanPage
        {
            Barcode = page.Barcode, FileName = stored.OriginalFileName,
            PageNo = page.PageNo, Version = version, DocumentSize = page.DocumentSize,
            // "Processing" until the background OCR pass lands it on targetStatus.
            Status = PageStatus.Processing,
            Note = $"Uploaded document version {version} for page {page.PageNo}.",
            UploadedAt = DateTime.UtcNow, UploadedBy = current.UserName,
            StorageKey = stored.StorageKey, ContentType = stored.ContentType, SizeBytes = stored.SizeBytes, Sha256 = stored.Sha256,
            PageCount = stored.PageCount, Dpi = stored.Dpi
        };
        db.ScanPages.Add(rescan);
        FileScanUploadOperation? rescanReceipt = null;
        if (uploadOperationId is { } rescanOperationId)
        {
            rescanReceipt = ToUploadOperation(scanId, rescanOperationId, rescan.Id, stored);
            db.ScanUploadOperations.Add(rescanReceipt);
        }
        await audit.LogAsync(db, AuditAction.Create, "FileScanPage", "pending",
            $"page={page.PageNo}; version={version - 1}",
            $"{stored.OriginalFileName}; version={version}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
            $"Uploaded {stored.OriginalFileName} as version {version} for {page.Barcode}", ct);
        try
        {
            await db.SaveChangesAsync(ct);
            if (rescanReceipt is not null)
            {
                // The scan row uses a database-generated identity, so its real
                // ID is available only after the first save. Keep the receipt
                // correction inside the same transaction.
                rescanReceipt.ResultScanId = rescan.Id;
                await db.SaveChangesAsync(ct);
            }
            await uploadTransaction.CommitAsync(ct);
        }
        catch (DbUpdateException ex)
        {
            logger.LogWarning(ex, "Could not register document version {Version} for scan {ScanId}.", version, scanId);
            var rollbackConfirmed = await TryRollbackAsync(uploadTransaction);
            db.ChangeTracker.Clear();
            var recovered = await TryResolveCommittedUploadAsync(scanId, rescan.Id, uploadOperationId, stored);
            if (recovered.HasValue) return recovered.Value;
            if (rollbackConfirmed) await TryDeleteAsync(stored.StorageKey);
            return Result<FileScanPageDto>.Fail("This page was updated by another upload. Please retry.", "document");
        }
        catch
        {
            var rollbackConfirmed = await TryRollbackAsync(uploadTransaction);
            db.ChangeTracker.Clear();
            var recovered = await TryResolveCommittedUploadAsync(scanId, rescan.Id, uploadOperationId, stored);
            if (recovered.HasValue) return recovered.Value;
            if (rollbackConfirmed) await TryDeleteAsync(stored.StorageKey);
            throw;
        }
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.added", rescan.Id.ToString(),
            $"{stored.OriginalFileName} added as version {version}");
        QueueOcr(rescan);
        var fileId = await db.Files.AsNoTracking().Where(f => f.Barcode == page.Barcode)
            .Select(f => (int?)f.Id).FirstOrDefaultAsync(ct) ?? 0;
        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync(new[] { ToPage(rescan, fileId) }, ct))[0]);
    }

    private static FileScanUploadOperation ToUploadOperation(
        long targetScanId, Guid operationId, long resultScanId, StoredDocument stored) => new()
    {
        TargetScanId = targetScanId,
        OperationId = operationId,
        ResultScanId = resultScanId,
        Sha256 = stored.Sha256,
        SizeBytes = stored.SizeBytes,
        FileName = stored.OriginalFileName,
        ContentType = stored.ContentType,
    };

    private async Task AcquirePageUploadLockAsync(string barcode, int pageNo, CancellationToken ct)
    {
        // SQLite-backed unit tests and non-SQL Server development providers do
        // not have sp_getapplock. SQL Server is the production concurrency
        // boundary; its unique (Barcode, PageNo, Version) index remains the
        // final integrity guard.
        if (!string.Equals(db.Database.ProviderName,
                "Microsoft.EntityFrameworkCore.SqlServer", StringComparison.Ordinal))
            return;

        var resource = $"FileScanPageUpload:{barcode}:{pageNo}";
        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.CommandText = "DECLARE @lockResult int; "
            + "EXEC @lockResult = sys.sp_getapplock @Resource = @resource, "
            + "@LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 15000; "
            + "SELECT @lockResult;";
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
        var resourceParameter = command.CreateParameter();
        resourceParameter.ParameterName = "@resource";
        resourceParameter.Value = resource;
        command.Parameters.Add(resourceParameter);
        var scalar = await command.ExecuteScalarAsync(ct);
        var result = Convert.ToInt32(scalar);
        if (result < 0)
            throw new InvalidOperationException(
                $"Could not acquire the SQL Server scan upload lock for {barcode} page {pageNo} (code {result}).");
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
            logger.LogWarning(ex, "Could not confirm rollback of a scan upload transaction.");
            return false;
        }
    }

    private async Task<Result<FileScanPageDto>?> TryResolveCommittedUploadAsync(
        long targetScanId, long attemptedResultScanId, Guid? operationId, StoredDocument stored)
    {
        if (operationId is not { } id) return null;
        try
        {
            var operation = await db.ScanUploadOperations.AsNoTracking()
                .FirstOrDefaultAsync(candidate => candidate.TargetScanId == targetScanId
                    && candidate.OperationId == id, CancellationToken.None);
            if (operation is null) return null;

            // A retry that raced another request may resolve to a different
            // result row. Delete this request's blob only when the committed
            // row does not reference it. If the DB outcome cannot be inspected,
            // leave the blob in place so a lost commit response cannot corrupt it.
            var blobIsReferenced = await db.ScanPages.AsNoTracking().AnyAsync(candidate =>
                candidate.Id == attemptedResultScanId && candidate.StorageKey == stored.StorageKey,
                CancellationToken.None);
            if (!blobIsReferenced) await TryDeleteAsync(stored.StorageKey);

            return await ResolveUploadReplayAsync(operation, stored, CancellationToken.None);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not confirm scan upload operation {OperationId} after a write error.", id);
            return null;
        }
    }

    private async Task<Result<FileScanPageDto>> ResolveUploadReplayAsync(
        FileScanUploadOperation operation, StoredDocument stored, CancellationToken ct)
    {
        var page = await db.ScanPages.AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.Id == operation.ResultScanId, ct);
        if (page is null)
            return Result<FileScanPageDto>.Fail("The committed scan for this upload operation is no longer available.", "uploadOperationId");
        if (!string.Equals(operation.Sha256, stored.Sha256, StringComparison.OrdinalIgnoreCase)
            || operation.SizeBytes != stored.SizeBytes
            || !string.Equals(operation.FileName, stored.OriginalFileName, StringComparison.Ordinal)
            || !string.Equals(operation.ContentType, stored.ContentType, StringComparison.OrdinalIgnoreCase))
            return Result<FileScanPageDto>.Fail(
                "This upload operation was already used for different file content. Start a new upload.",
                "uploadOperationId");
        if (page.Status == PageStatus.Processing && page.StorageKey is not null)
        {
            try
            {
                // A lost response can hide a Hangfire enqueue failure after the
                // upload transaction committed. Redispatch only while the exact
                // result page is still processing; the worker rechecks that state.
                QueueOcr(page);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex,
                    "Could not redispatch OCR after replay of scan upload operation {OperationId}.",
                    operation.OperationId);
            }
        }
        var fileId = await db.Files.AsNoTracking().Where(file => file.Barcode == page.Barcode)
            .Select(file => (int?)file.Id).FirstOrDefaultAsync(ct) ?? 0;
        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync([ToPage(page, fileId)], ct))[0]);
    }

    public async Task<PrivateDocumentContent?> OpenDocumentAsync(long scanId, CancellationToken ct = default)
    {
        var page = await db.ScanPages.AsNoTracking().FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page?.StorageKey is null || page.ContentType is null || page.Sha256 is null) return null;
        var stream = await documentStore.OpenReadAsync(page.StorageKey, ct);
        return stream is null ? null : new PrivateDocumentContent(page.FileName, page.ContentType, page.SizeBytes ?? 0, page.Sha256, stream);
    }

    public async Task<Result<FileScanPageDto>> SaveOcrTextAsync(
        long scanId, string text, int expectedRevision, string expectedSourceRevision,
        CancellationToken ct = default)
    {
        var identity = await db.ScanPages.AsNoTracking().Where(scan => scan.Id == scanId)
            .Select(scan => new { scan.Barcode }).FirstOrDefaultAsync(ct);
        if (identity is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        var owningFileId = await db.Files.AsNoTracking().Where(file => file.Barcode == identity.Barcode)
            .Select(file => (int?)file.Id).FirstOrDefaultAsync(ct);
        if (owningFileId is null) return Result<FileScanPageDto>.Fail("File not found.", "fileId");

        await using var transaction = await ScanRevision.BeginSourceWriteAsync(db, ct);
        if (!await ScanRevision.LockWorkspaceAndSourceAsync(db, owningFileId.Value, scanId, ct))
        {
            await transaction.RollbackAsync(ct);
            return Result<FileScanPageDto>.Fail(
                "The workspace or scan is being updated. Reload it and try again.", "expectedSourceRevision");
        }

        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        if (page.Status is PageStatus.Approved or PageStatus.Active)
            return Result<FileScanPageDto>.Fail(
                "Approved scan text cannot be edited. Ask an Admin to remove the approved page and add a corrected version.",
                "expectedSourceRevision");
        if (string.IsNullOrWhiteSpace(expectedSourceRevision)
            || !string.Equals(ScanRevision.Source(page), expectedSourceRevision, StringComparison.Ordinal))
            return Result<FileScanPageDto>.Fail(
                "The scan source changed while you were editing. Reload before saving.",
                "expectedSourceRevision");
        if (expectedRevision < 0 || page.OcrRevision != expectedRevision)
            return Result<FileScanPageDto>.Fail(
                "OCR text changed while you were editing. Reload the current text before saving.",
                "expectedRevision");

        var sourceRevision = ScanRevision.Source(page);
        var before = $"revision={page.OcrRevision}; sourceRevision={sourceRevision}; "
            + $"scanVersion={page.Version}; origin={page.OcrTextSource}; "
            + (string.IsNullOrWhiteSpace(page.OcrText)
                ? "textState=blank; characters=0"
                : $"textState=present; characters={page.OcrText.Length}");
        page.OcrText = text ?? string.Empty;
        page.OcrRevision++;
        page.OcrTextSource = "manual";
        var after = $"revision={page.OcrRevision}; sourceRevision={sourceRevision}; "
            + $"scanVersion={page.Version}; origin=manual; "
            + (string.IsNullOrWhiteSpace(page.OcrText)
                ? "textState=blank; characters=0"
                : $"textState=present; characters={page.OcrText.Length}");
        await audit.LogAsync(db, AuditAction.Update, "FileScanPage", page.Id.ToString(), before, after,
            $"OCR text corrected by {current.User?.DisplayName ?? current.UserName} "
                + $"for page {page.PageNo} version {page.Version} of {page.Barcode}", ct);
        try
        {
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            return Result<FileScanPageDto>.Fail(
                "OCR text changed while you were editing. Reload the current text before saving.",
                "expectedRevision");
        }
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.ocr.updated", page.Id.ToString(),
            $"OCR text updated for page {page.PageNo} of {page.Barcode}");

        var fileId = await db.Files.AsNoTracking()
            .Where(f => f.Barcode == page.Barcode).Select(f => (int?)f.Id).FirstOrDefaultAsync(ct) ?? 0;
        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync(new[] { ToPage(page, fileId) }, ct))[0]);
    }

    private async Task TryDeleteAsync(string storageKey)
    {
        try { await documentStore.DeleteAsync(storageKey, CancellationToken.None); }
        catch (Exception ex) { logger.LogError(ex, "Could not clean up document key {StorageKey}.", storageKey); }
    }

    public async Task<Result<bool>> RemoveAsync(long scanId, CancellationToken ct)
    {
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<bool>.Fail("Scan page not found.", "scanId");
        if (page.Status == PageStatus.Approved && !current.IsInRole(Role.Admin))
            return Result<bool>.Fail("Approved scans can only be removed by an admin.", "scanId");

        var storageKey = page.StorageKey;
        var processedStorageKey = page.ProcessedStorageKey;
        var cleanupKeys = new HashSet<string>(StringComparer.Ordinal);
        if (!string.IsNullOrWhiteSpace(storageKey)) cleanupKeys.Add(storageKey);
        if (!string.IsNullOrWhiteSpace(processedStorageKey)) cleanupKeys.Add(processedStorageKey);

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        db.ScanPages.Remove(page);
        db.ProcessedScanBlobCleanups.AddRange(cleanupKeys.Select(key =>
            new ProcessedScanBlobCleanup { StorageKey = key }));
        await audit.LogAsync(db, AuditAction.Delete, "FileScanPage", scanId.ToString(),
            $"{page.FileName} v{page.Version}", "deleted",
            $"Page {page.PageNo} scan removed from {page.Barcode}");
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.removed", scanId.ToString(),
            $"{page.FileName} removed from {page.Barcode}");
        return Result<bool>.Ok(true);
    }

    public async Task<Result<FileScanPageDto>> ReviewAsync(long scanId, PageReviewInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return Result<FileScanPageDto>.Fail("Reload the workspace before deciding this page.", "expectedWorkspaceRevision");
        var approve = string.Equals(input.Decision, "Approved", StringComparison.OrdinalIgnoreCase);
        if (!approve && string.IsNullOrWhiteSpace(input.Note))
            return Result<FileScanPageDto>.Fail("A rejection reason is required.", "note");

        var barcode = await db.ScanPages.AsNoTracking().Where(p => p.Id == scanId)
            .Select(p => p.Barcode).FirstOrDefaultAsync(ct);
        if (barcode is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        var fileId = await db.Files.AsNoTracking().Where(f => f.Barcode == barcode)
            .Select(f => (int?)f.Id).FirstOrDefaultAsync(ct);
        if (fileId is null) return Result<FileScanPageDto>.Fail("File not found.", "fileId");

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, fileId.Value, ct))
            return Result<FileScanPageDto>.Fail("The workspace is being updated. Reload before deciding.", "expectedWorkspaceRevision");
        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == fileId.Value, ct);
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (file is null || page is null || page.Barcode != file.Barcode)
            return Result<FileScanPageDto>.Fail("The workspace changed. Reload before deciding.", "expectedWorkspaceRevision");

        var workspace = await db.ScanPages.Where(p => p.Barcode == file.Barcode)
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.Id).ToListAsync(ct);
        if (!string.Equals(ScanRevision.Workspace(workspace), input.ExpectedWorkspaceRevision, StringComparison.Ordinal)
            || page.Status != PageStatus.PendingReview)
            return Result<FileScanPageDto>.Fail("The workspace or page status changed. Reload before deciding.", "expectedWorkspaceRevision");

        var before = Display.Page(page.Status);
        page.Status = approve ? PageStatus.Approved : PageStatus.Rejected;
        if (!string.IsNullOrWhiteSpace(input.Note)) page.Note = input.Note.Trim();
        await audit.LogAsync(db, approve ? AuditAction.Approve : AuditAction.Reject,
            "FileScanPage", scanId.ToString(), $"status={before}", $"status={Display.Page(page.Status)}",
            $"{page.FileName} {Display.Page(page.Status).ToLower()}");
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization,
            approve ? "page.approved" : "page.rejected", scanId.ToString(),
            $"{page.FileName} {Display.Page(page.Status).ToLower()}");
        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync(new[] { ToPage(page, file.Id) }, ct))[0]);
    }

    public async Task<Result<int>> ReviewAllAsync(int fileId, PageReviewInput input, CancellationToken ct)
    {
        return await ReviewPagesAsync(fileId, null, input, ct);
    }

    public async Task<Result<int>> ReviewSetAsync(int fileId, long[] scanIds, PageReviewInput input, CancellationToken ct)
    {
        if (scanIds.Length == 0) return Result<int>.Fail("Select at least one page.", "scanIds");
        if (scanIds.Distinct().Count() != scanIds.Length)
            return Result<int>.Fail("Selected page identities must be unique.", "scanIds");
        return await ReviewPagesAsync(fileId, scanIds, input, ct);
    }

    private async Task<Result<int>> ReviewPagesAsync(
        int fileId, long[]? selectedIds, PageReviewInput input, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(input.ExpectedWorkspaceRevision))
            return Result<int>.Fail("Reload the workspace before deciding pages.", "expectedWorkspaceRevision");
        var approve = string.Equals(input.Decision, "Approved", StringComparison.OrdinalIgnoreCase);
        if (!approve && string.IsNullOrWhiteSpace(input.Note))
            return Result<int>.Fail("A rejection reason is required.", "note");
        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return Result<int>.Fail("File not found.", "fileId");

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, fileId, ct))
            return Result<int>.Fail("The workspace is being updated. Reload before deciding.", "expectedWorkspaceRevision");
        var workspace = await db.ScanPages.Where(p => p.Barcode == file.Barcode)
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.Id).ToListAsync(ct);
        if (!string.Equals(ScanRevision.Workspace(workspace), input.ExpectedWorkspaceRevision, StringComparison.Ordinal))
            return Result<int>.Fail("The workspace changed. Reload before deciding pages.", "expectedWorkspaceRevision");

        var pending = workspace.Where(page => page.Status == PageStatus.PendingReview).ToList();
        var pages = selectedIds is null
            ? pending
            : pending.Where(page => selectedIds.Contains(page.Id)).ToList();
        if (selectedIds is null && pages.Count == 0)
            return Result<int>.Fail("No pages are awaiting review.", "fileId");
        if (selectedIds is not null && (pages.Count == 0 || pages.Count != selectedIds.Length))
            return Result<int>.Fail("Selected page membership or status changed. Reload before deciding.", "expectedWorkspaceRevision");

        foreach (var page in pages)
        {
            page.Status = approve ? PageStatus.Approved : PageStatus.Rejected;
            if (!string.IsNullOrWhiteSpace(input.Note)) page.Note = input.Note.Trim();
        }
        var scope = selectedIds is null ? "pending" : "selected";
        await audit.LogAsync(db, approve ? AuditAction.Approve : AuditAction.Reject,
            "FileScanPage", file.Id.ToString(),
            $"{scope}={pages.Count}",
            $"{(approve ? "approved" : "rejected")}={pages.Count}",
            $"{file.Barcode}: {pages.Count} page(s) {(approve ? "approved" : "rejected")}");
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization,
            approve ? "page.approved" : "page.rejected", file.Id.ToString(),
            $"{file.Barcode}: {pages.Count} page(s) {(approve ? "approved" : "rejected")}");
        return Result<int>.Ok(pages.Count);
    }

    public async Task<FileScanPageDto[]> PendingAsync(string? search, CancellationToken ct = default)
    {
        var query = db.ScanPages.AsNoTracking()
            .Where(p => p.Status == PageStatus.PendingReview)
            .OrderByDescending(p => p.UploadedAt).AsQueryable();

        if (!string.IsNullOrWhiteSpace(search))
        {
            // D1: no LOWER(column) in the predicate — identity columns match as
            // a prefix, the free-text subject stays substring.
            var needle = search.Trim();
            var byNumber = db.Files.Where(f => f.FileNumber.StartsWith(needle)).Select(f => f.Barcode);
            query = query.Where(p =>
                p.Barcode.StartsWith(needle)
                || p.FileName.Contains(needle)
                || byNumber.Contains(p.Barcode));
        }

        var rows = await query.Take(200).ToListAsync(ct);
        var fileIds = await db.Files.AsNoTracking()
            .Where(f => rows.Select(r => r.Barcode).Contains(f.Barcode))
            .ToDictionaryAsync(f => f.Barcode, f => f.Id, StringComparer.OrdinalIgnoreCase, ct);
        return await fileRefs.EnrichAsync(
            rows.Select(p => ToPage(p, fileIds.GetValueOrDefault(p.Barcode, 0))).ToArray(), ct);
    }

    public async Task<int> PendingReviewCountAsync(CancellationToken ct = default) =>
        await db.ScanPages.CountAsync(p => p.Status == PageStatus.PendingReview, ct);
}
