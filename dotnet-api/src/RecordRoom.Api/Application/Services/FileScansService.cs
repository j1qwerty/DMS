using Hangfire;
using Microsoft.EntityFrameworkCore;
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
    /// <summary>All scan pages of one file, every status, newest version last per page.</summary>
    Task<FileScanPageDto[]> ListByFileAsync(int fileId, CancellationToken ct = default);

    /// <summary>Registers a scanned page (metadata first; the scan image follows).</summary>
    Task<Result<FileScanPageDto>> AddAsync(int fileId, ScanAddInput input, CancellationToken ct = default);

    /// <summary>Attaches the scanned image/PDF as the next version of a page row.</summary>
    Task<Result<FileScanPageDto>> AddDocumentAsync(long scanId, Microsoft.AspNetCore.Http.IFormFile? document, CancellationToken ct = default);

    /// <summary>Saves a human correction to a scan page's OCR text, including an intentional clear.</summary>
    Task<Result<FileScanPageDto>> SaveOcrTextAsync(long scanId, string text, CancellationToken ct = default);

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
    private static readonly string[] DocumentSizes = ["A0", "A1", "A2", "A3", "A4", "Other"];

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
        SourceRevision: ScanRevision.Source(p));

    public async Task<FileScanPageDto[]> ListByFileAsync(int fileId, CancellationToken ct = default)
    {
        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return [];

        var rows = await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == file.Barcode)
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.PageNo).ThenBy(p => p.Version)
            .ToListAsync(ct);
        var revision = ScanRevision.Workspace(rows);
        return await fileRefs.EnrichAsync(rows.Select(p => ToPage(p, fileId) with
        {
            WorkspaceRevision = revision,
        }).ToArray(), ct);
    }

    public async Task<DigitizationProgressDto[]> ProgressAsync(string? search, CancellationToken ct = default)
    {
        var files = db.Files.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLowerInvariant();
            files = files.Where(f => f.Barcode.ToLower().Contains(term) || f.FileNumber.ToLower().Contains(term)
                || f.Subject.ToLower().Contains(term) || f.Department.ToLower().Contains(term));
        }

        var pageTotals = db.ScanPages.AsNoTracking().GroupBy(page => page.Barcode).Select(group => new
        {
            Barcode = group.Key,
            Total = (int?)group.Count(),
            Approved = (int?)group.Count(p => p.Status == PageStatus.Approved || p.Status == PageStatus.Active),
            Processing = (int?)group.Count(p => p.Status == PageStatus.Processing),
            Pending = (int?)group.Count(p => p.Status == PageStatus.PendingReview),
            Rejected = (int?)group.Count(p => p.Status == PageStatus.Rejected),
            Duplicate = (int?)group.Count(p => p.Status == PageStatus.Duplicate),
            Latest = group.Max(p => (DateTime?)p.UploadedAt),
        });
        var pdfTotals = db.Derivatives.AsNoTracking().GroupBy(pdf => pdf.Barcode).Select(group => new
        {
            Barcode = group.Key,
            Total = (int?)group.Count(),
            Pending = (int?)group.Count(d => d.Status == "Pending approval"),
            Latest = group.Max(d => (DateTime?)d.CreatedAt),
        });
        var imports = db.FileDocuments.AsNoTracking().Where(d => d.ImportToStudio)
            .GroupBy(d => d.RecordFileId).Select(group => new
            {
                FileId = group.Key,
                Total = (int?)group.Count(),
                Latest = group.Max(d => (DateTime?)d.UploadedAt),
            });

        var rows = await (from file in files
                          join pageTotal in pageTotals on file.Barcode equals pageTotal.Barcode into pageGroup
                          from pages in pageGroup.DefaultIfEmpty()
                          join pdfTotal in pdfTotals on file.Barcode equals pdfTotal.Barcode into pdfGroup
                          from pdfs in pdfGroup.DefaultIfEmpty()
                          join importTotal in imports on file.Id equals importTotal.FileId into importGroup
                          from import in importGroup.DefaultIfEmpty()
                          where pages.Total > 0 || pdfs.Total > 0 || import.Total > 0
                              || file.Status == RecordStatus.UnderDigitization
                          select new
                          {
                              file.Id, file.Barcode, file.FileNumber, file.Subject, file.Department, file.Status,
                              PagesTotal = pages.Total ?? 0,
                              Approved = pages.Approved ?? 0,
                              Processing = pages.Processing ?? 0,
                              Pending = pages.Pending ?? 0,
                              Rejected = pages.Rejected ?? 0,
                              Duplicate = pages.Duplicate ?? 0,
                              ImportsPending = import.Total ?? 0,
                              Pdfs = pdfs.Total ?? 0,
                              PdfsPending = pdfs.Pending ?? 0,
                              LastScan = pages.Latest,
                              LastPdf = pdfs.Latest,
                              LastImport = import.Latest,
                          }).ToArrayAsync(ct);
        return rows.Select(row => new DigitizationProgressDto(
                row.Id, row.Barcode, row.FileNumber, row.Subject, row.Department, Display.Record(row.Status),
                row.PagesTotal, row.Approved, row.Processing, row.Pending, row.Rejected, row.Duplicate,
                row.ImportsPending, row.Pdfs, row.PdfsPending,
                new[] { row.LastScan, row.LastPdf, row.LastImport }.Max()))
            .OrderByDescending(row => row.LastActivityAt).ThenBy(row => row.FileNumber, StringComparer.OrdinalIgnoreCase)
            .ToArray();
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
        long scanId, Microsoft.AspNetCore.Http.IFormFile? document, CancellationToken ct = default)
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
            await audit.LogAsync(db, AuditAction.Update, "FileScanPage", page.Id.ToString(),
                beforeFile,
                $"{stored.OriginalFileName}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
                $"Attached scan for page {page.PageNo} of {page.Barcode}", ct);
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException ex)
            {
                logger.LogWarning(ex, "Could not attach document to scan {ScanId}.", scanId);
                await TryDeleteAsync(stored.StorageKey);
                return Result<FileScanPageDto>.Fail("This page was updated by another upload. Please retry.", "document");
            }
            catch { await TryDeleteAsync(stored.StorageKey); throw; }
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
        await audit.LogAsync(db, AuditAction.Create, "FileScanPage", "pending",
            $"page={page.PageNo}; version={version - 1}",
            $"{stored.OriginalFileName}; version={version}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
            $"Uploaded {stored.OriginalFileName} as version {version} for {page.Barcode}", ct);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex)
        {
            logger.LogWarning(ex, "Could not register document version {Version} for scan {ScanId}.", version, scanId);
            await TryDeleteAsync(stored.StorageKey);
            return Result<FileScanPageDto>.Fail("This page was updated by another upload. Please retry.", "document");
        }
        catch { await TryDeleteAsync(stored.StorageKey); throw; }
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.added", rescan.Id.ToString(),
            $"{stored.OriginalFileName} added as version {version}");
        QueueOcr(rescan);
        var fileId = await db.Files.AsNoTracking().Where(f => f.Barcode == page.Barcode)
            .Select(f => (int?)f.Id).FirstOrDefaultAsync(ct) ?? 0;
        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync(new[] { ToPage(rescan, fileId) }, ct))[0]);
    }

    public async Task<PrivateDocumentContent?> OpenDocumentAsync(long scanId, CancellationToken ct = default)
    {
        var page = await db.ScanPages.AsNoTracking().FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page?.StorageKey is null || page.ContentType is null || page.Sha256 is null) return null;
        var stream = await documentStore.OpenReadAsync(page.StorageKey, ct);
        return stream is null ? null : new PrivateDocumentContent(page.FileName, page.ContentType, page.SizeBytes ?? 0, page.Sha256, stream);
    }

    public async Task<Result<FileScanPageDto>> SaveOcrTextAsync(long scanId, string text, CancellationToken ct = default)
    {
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");

        var before = string.IsNullOrWhiteSpace(page.OcrText) ? "no text" : $"{page.OcrText.Length} characters";
        page.OcrText = text ?? string.Empty;
        page.OcrRevision++;
        var after = string.IsNullOrWhiteSpace(page.OcrText) ? "cleared" : $"{page.OcrText.Length} characters";
        await audit.LogAsync(db, AuditAction.Update, "FileScanPage", page.Id.ToString(), before, after,
            $"OCR text corrected by {current.User?.DisplayName ?? current.UserName} for page {page.PageNo} of {page.Barcode}", ct);
        await db.SaveChangesAsync(ct);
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
        db.ScanPages.Remove(page);
        await audit.LogAsync(db, AuditAction.Delete, "FileScanPage", scanId.ToString(),
            $"{page.FileName} v{page.Version}", "deleted",
            $"Page {page.PageNo} scan removed from {page.Barcode}");
        await db.SaveChangesAsync(ct);
        if (!string.IsNullOrWhiteSpace(storageKey)) await TryDeleteAsync(storageKey);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.removed", scanId.ToString(),
            $"{page.FileName} removed from {page.Barcode}");
        return Result<bool>.Ok(true);
    }

    public async Task<Result<FileScanPageDto>> ReviewAsync(long scanId, PageReviewInput input, CancellationToken ct)
    {
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");

        // A decision on a page whose OCR pass is still running would approve a
        // page the reviewer has not seen finished processing.
        if (page.Status == PageStatus.Processing)
            return Result<FileScanPageDto>.Fail(
                "This page is still processing its scan — try again in a moment.", "scanId");

        var approve = string.Equals(input.Decision, "Approved", StringComparison.OrdinalIgnoreCase);
        if (!approve && string.IsNullOrWhiteSpace(input.Note))
            return Result<FileScanPageDto>.Fail("A rejection reason is required.", "note");

        var before = Display.Page(page.Status);
        page.Status = approve ? PageStatus.Approved : PageStatus.Rejected;
        if (!string.IsNullOrWhiteSpace(input.Note)) page.Note = input.Note.Trim();

        var fileId = await db.Files.Where(f => f.Barcode == page.Barcode).Select(f => (int?)f.Id).FirstOrDefaultAsync(ct) ?? 0;
        await audit.LogAsync(db, approve ? AuditAction.Approve : AuditAction.Reject,
            "FileScanPage", scanId.ToString(), $"status={before}", $"status={Display.Page(page.Status)}",
            $"{page.FileName} {Display.Page(page.Status).ToLower()}");
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization,
            approve ? "page.approved" : "page.rejected", scanId.ToString(),
            $"{page.FileName} {Display.Page(page.Status).ToLower()}");

        return Result<FileScanPageDto>.Ok((await fileRefs.EnrichAsync(new[] { ToPage(page, fileId) }, ct))[0]);
    }

    public async Task<Result<int>> ReviewAllAsync(int fileId, PageReviewInput input, CancellationToken ct)
    {
        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return Result<int>.Fail("File not found.", "fileId");

        var approve = string.Equals(input.Decision, "Approved", StringComparison.OrdinalIgnoreCase);
        if (!approve && string.IsNullOrWhiteSpace(input.Note))
            return Result<int>.Fail("A rejection reason is required.", "note");

        var pending = await db.ScanPages
            .Where(p => p.Barcode == file.Barcode && p.Status == PageStatus.PendingReview)
            .ToListAsync(ct);
        if (pending.Count == 0)
            return Result<int>.Fail("No pages are awaiting review.", "fileId");

        foreach (var page in pending)
        {
            page.Status = approve ? PageStatus.Approved : PageStatus.Rejected;
            if (!string.IsNullOrWhiteSpace(input.Note)) page.Note = input.Note.Trim();
        }

        await audit.LogAsync(db, approve ? AuditAction.Approve : AuditAction.Reject,
            "FileScanPage", file.Id.ToString(),
            $"pending={pending.Count}",
            $"{(approve ? "approved" : "rejected")}={pending.Count}",
            $"{file.Barcode}: {pending.Count} page(s) {(approve ? "approved" : "rejected")}");
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization,
            approve ? "page.approved" : "page.rejected", file.Id.ToString(),
            $"{file.Barcode}: {pending.Count} page(s) {(approve ? "approved" : "rejected")}");

        return Result<int>.Ok(pending.Count);
    }

    public async Task<Result<int>> ReviewSetAsync(int fileId, long[] scanIds, PageReviewInput input, CancellationToken ct)
    {
        var file = await db.Files.FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return Result<int>.Fail("File not found.", "fileId");
        if (scanIds.Length == 0) return Result<int>.Fail("Select at least one page.", "scanIds");

        var approve = string.Equals(input.Decision, "Approved", StringComparison.OrdinalIgnoreCase);
        if (!approve && string.IsNullOrWhiteSpace(input.Note))
            return Result<int>.Fail("A rejection reason is required.", "note");

        // The ids must belong to this file's pages; anything else is ignored so
        // a stale review screen cannot decide on rows that moved elsewhere.
        // Pages still running their background OCR pass are skipped for the
        // same reason as the single-page review.
        var pages = (await db.ScanPages
                .Where(p => p.Barcode == file.Barcode && scanIds.Contains(p.Id))
                .ToListAsync(ct))
            .Where(p => p.Status != PageStatus.Processing)
            .ToList();
        if (pages.Count == 0)
            return Result<int>.Fail(
                "None of the selected pages are ready to review (they may still be processing).",
                "scanIds");

        foreach (var page in pages)
        {
            page.Status = approve ? PageStatus.Approved : PageStatus.Rejected;
            if (!string.IsNullOrWhiteSpace(input.Note)) page.Note = input.Note.Trim();
        }

        await audit.LogAsync(db, approve ? AuditAction.Approve : AuditAction.Reject,
            "FileScanPage", file.Id.ToString(),
            $"selected={pages.Count}",
            $"{(approve ? "approved" : "rejected")}={pages.Count}",
            $"{file.Barcode}: {pages.Count} selected page(s) {(approve ? "approved" : "rejected")}");
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization,
            approve ? "page.approved" : "page.rejected", file.Id.ToString(),
            $"{file.Barcode}: {pages.Count} selected page(s) {(approve ? "approved" : "rejected")}");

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
