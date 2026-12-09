using Microsoft.EntityFrameworkCore;
using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Imaging;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// The scan composition studio (work plan §3.4) plus the deliverable PDF
/// builder (§3.5). The studio owns everything that turns "stored scans" into
/// "digitized properly": persisted page order, replace/duplicate, rotate and
/// enhancement (the original blob is never modified — the processed copy is a
/// separate key), and the generated PDF deliverable with an invisible OCR text
/// layer where page text exists.
/// </summary>
public interface IScanStudioService
{
    /// <summary>Persists the composition order: OrderIndex follows the given scan-id sequence.</summary>
    Task<Result<FileScanPageDto[]>> ReorderAsync(int fileId, ScanOrderInput input, CancellationToken ct = default);

    /// <summary>Atomically replaces a workspace with validated, already-staged pages.</summary>
    Task<Result<FileScanPageDto[]>> ReplaceWorkspaceAsync(
        int fileId, long[] previousScanIds, long[] stagedScanIds,
        string? expectedWorkspaceRevision = null, CancellationToken ct = default);

    /// <summary>Atomically removes the explicitly eligible pages from a revision-guarded workspace.</summary>
    Task<Result<FileScanPageDto[]>> ResetWorkspaceAsync(
        int fileId, long[] eligibleScanIds, string? expectedWorkspaceRevision = null, CancellationToken ct = default);

    /// <summary>Writes a rotated processed copy (quarter turns).</summary>
    Task<Result<FileScanPageDto>> RotateAsync(long scanId, ScanRotateInput input, CancellationToken ct = default);

    /// <summary>Applies one enhancement operation as the processed copy.</summary>
    Task<Result<FileScanPageDto>> EnhanceAsync(long scanId, ScanEnhanceInput input, CancellationToken ct = default);

    /// <summary>Drops the processed copy; the original scan becomes current again.</summary>
    Task<Result<FileScanPageDto>> RevertAsync(long scanId, string? expectedSourceRevision, CancellationToken ct = default);

    /// <summary>Streams the stored bytes: the processed copy when asked for and present.</summary>
    Task<PrivateDocumentContent?> OpenDocumentAsync(long scanId, bool processed, CancellationToken ct = default);

    /// <summary>Duplicates a page (same content, next version) for insert-before style composition.</summary>
    Task<Result<FileScanPageDto>> DuplicateAsync(long scanId, CancellationToken ct = default);

    /// <summary>Generated PDF deliverables of one file, newest first.</summary>
    Task<DocumentDerivativeDto[]> ListPdfsAsync(int fileId, CancellationToken ct = default);

    /// <summary>Checks the current approved source order and byte availability before a build.</summary>
    Task<Result<DeliverablePdfBuildPreflightDto>> PdfBuildPreflightAsync(int fileId, CancellationToken ct = default);

    /// <summary>Builds the PDF from the file's approved pages, in composition order.</summary>
    Task<Result<DocumentDerivativeDto>> BuildPdfAsync(int fileId, DeliverablePdfInput input, CancellationToken ct = default);

    /// <summary>
    /// Round 4: reviewer sign-off on a freshly built PDF — approve the final
    /// composition, or reject it with a reason. The row and its bytes stay in
    /// the history either way.
    /// </summary>
    Task<Result<DocumentDerivativeDto>> ReviewPdfAsync(long derivativeId, DeliverableReviewInput input, CancellationToken ct = default);

    Task<PrivateDocumentContent?> OpenPdfAsync(long derivativeId, CancellationToken ct = default);

    /// <summary>Opens a deliverable only when it belongs to the requested file.</summary>
    Task<PrivateDocumentContent?> OpenPdfAsync(int fileId, long derivativeId, CancellationToken ct = default);

    /// <summary>
    /// Removes one deliverable build — the row and its stored bytes. Rejected
    /// builds and superseded compressed copies are the usual targets; deleting
    /// is destructive and the controller gates it on the studio permission.
    /// </summary>
    Task<Result<bool>> DeletePdfAsync(long derivativeId, CancellationToken ct = default);

    /// <summary>Generated PDF deliverables across all files awaiting review ("Pending approval").</summary>
    Task<DocumentDerivativeDto[]> PendingPdfsAsync(string? search = null, CancellationToken ct = default);
}

public sealed class ScanStudioService(
    AppDbContext db,
    IAuditWriter audit,
    ICurrentUserAccessor current,
    IPrivateDocumentStore documentStore,
    IScanEnhancer enhancer,
    IFileRefs fileRefs,
    StudioPdfBuildConcurrencyGate pdfBuildGate,
    ILogger<ScanStudioService> logger) : IScanStudioService
{
    // Individual scans are capped by the document store, but a build retains every
    // selected source in memory until composition finishes. Keep the aggregate input
    // set bounded as well so a large approved workspace cannot consume unbounded RAM.
    private const long MaxPdfBuildSourceBytes = 192L * 1024 * 1024;

    private sealed class StoredContentTooLargeException(long maxBytes)
        : Exception($"Stored scan content exceeds the {maxBytes / (1024 * 1024)} MiB document limit.");

    private static readonly JsonSerializerOptions ProvenanceJsonOptions = new(JsonSerializerDefaults.Web);

    private async Task<byte[]> ReadStoredContentAsync(Stream source, CancellationToken ct)
    {
        var maxBytes = documentStore.MaxUploadBytes;
        if (source.CanSeek && source.Length > maxBytes)
            throw new StoredContentTooLargeException(maxBytes);

        using var memory = new MemoryStream();
        var buffer = new byte[81920];
        while (true)
        {
            var read = await source.ReadAsync(buffer.AsMemory(), ct);
            if (read == 0) break;
            if (memory.Length + read > maxBytes)
                throw new StoredContentTooLargeException(maxBytes);
            await memory.WriteAsync(buffer.AsMemory(0, read), ct);
        }
        return memory.ToArray();
    }

    private static async Task<long> CountStagedContentAsync(
        Stream source, long maxBytes, CancellationToken ct)
    {
        var total = 0L;
        var buffer = new byte[81920];
        while (true)
        {
            var remaining = maxBytes - total;
            var readLimit = (int)Math.Min(buffer.Length, remaining + 1);
            var read = await source.ReadAsync(buffer.AsMemory(0, readLimit), ct);
            if (read == 0) return total;
            total += read;
            if (total > maxBytes) return total;
        }
    }

    static ScanStudioService()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        // QuestPDF 2026.9 stopped reading system fonts by default, which made
        // every "Build deliverable PDF" fail on a missing "Segoe UI" family —
        // on Windows too. The deliverable's text is metadata (header, footer,
        // OCR layer), so it must render on every machine: use the deployment's
        // fonts and fall back to the first available family instead of throwing.
        QuestPDF.Settings.UseSystemFonts = true;
        QuestPDF.Settings.ThrowOnMissingFontFamilies = false;
    }

    private async Task<RecordFile?> FileByBarcodeAsync(string barcode, CancellationToken ct) =>
        await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Barcode == barcode, ct);

    private async Task<RecordFile?> FileByIdAsync(int fileId, CancellationToken ct) =>
        await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == fileId, ct);

    private FileScanPageDto ToDto(FileScanPage p, RecordFile file) => new(
        p.Id, file.Id, p.Barcode, p.FileName, p.PageNo, p.Version, p.DocumentSize,
        Display.Page(p.Status), p.Note, p.UploadedAt, p.UploadedBy,
        !string.IsNullOrWhiteSpace(p.StorageKey), p.ContentType, p.SizeBytes, p.Sha256,
        p.PageCount, p.PageIndex,
        file.FileNumber,
        p.OrderIndex, p.Dpi, p.Enhancement,
        !string.IsNullOrWhiteSpace(p.ProcessedStorageKey), p.OcrText,
        SourceRevision: ScanRevision.Source(p));

    private async Task<FileScanPageDto> EnrichedAsync(FileScanPage p, CancellationToken ct)
    {
        var file = await FileByBarcodeAsync(p.Barcode, ct)
            ?? new RecordFile { Barcode = p.Barcode, FileNumber = p.Barcode, Subject = string.Empty };
        return (await fileRefs.EnrichAsync(new[] { ToDto(p, file) }, ct))[0];
    }

    public async Task<Result<FileScanPageDto[]>> ReorderAsync(int fileId, ScanOrderInput input, CancellationToken ct)
    {
        var file = await FileByIdAsync(fileId, ct);
        if (file is null) return Result<FileScanPageDto[]>.Fail("File not found.", "fileId");
        if (input.ScanIds is null || input.ScanIds.Length == 0)
            return Result<FileScanPageDto[]>.Fail("Give the page order as a list of scan ids.", "scanIds");
        if (string.IsNullOrWhiteSpace(input.ExpectedOrderRevision))
            return Result<FileScanPageDto[]>.Fail("Reload the workspace before saving its order.", "expectedOrderRevision");

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, fileId, ct))
            return Result<FileScanPageDto[]>.Fail("A workspace update is in progress. Reload and retry.", "expectedOrderRevision");
        var pages = await db.ScanPages
            .Where(p => p.Barcode == file.Barcode)
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.Id)
            .ToListAsync(ct);
        var currentRevision = ScanRevision.Order(pages);
        if (!string.Equals(currentRevision, input.ExpectedOrderRevision, StringComparison.Ordinal))
            return Result<FileScanPageDto[]>.Fail(
                $"The page order or membership changed (current revision {currentRevision}). Reload before saving order.",
                "expectedOrderRevision");

        if (input.ScanIds.Distinct().Count() != input.ScanIds.Length
            || !pages.Select(page => page.Id).ToHashSet().SetEquals(input.ScanIds))
            return Result<FileScanPageDto[]>.Fail(
                "The order must include every current page exactly once. Reload the workspace and retry.", "scanIds");

        // The order revision intentionally excludes OCR status and source edits.
        // The lock, revision, and full ordered permutation protect membership and
        // composition while allowing unrelated page updates to proceed.
        var order = 0;
        foreach (var id in input.ScanIds)
        {
            var page = pages.Single(p => p.Id == id);
            page.OrderIndex = ++order;
        }

        await audit.LogAsync(db, AuditAction.Update, "FileScanPage", file.Id.ToString(),
            "composition order", $"{input.ScanIds.Length} page(s) reordered",
            $"{file.Barcode}: studio page order saved ({input.ScanIds.Length} pages)", ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "studio.reordered", file.Id.ToString(),
            $"{file.Barcode}: page order updated");

        var rows = await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == file.Barcode)
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.PageNo).ThenBy(p => p.Version)
            .ToListAsync(ct);
        var revision = ScanRevision.Workspace(rows);
        var orderRevision = ScanRevision.Order(rows);
        return Result<FileScanPageDto[]>.Ok(
            await fileRefs.EnrichAsync(rows.Select(p => ToDto(p, file) with
            {
                WorkspaceRevision = revision,
                OrderRevision = orderRevision,
            }).ToArray(), ct));
    }

    public async Task<Result<FileScanPageDto[]>> ReplaceWorkspaceAsync(
        int fileId, long[] previousScanIds, long[] stagedScanIds,
        string? expectedWorkspaceRevision, CancellationToken ct)
    {
        if (previousScanIds is null || stagedScanIds is null || stagedScanIds.Length == 0)
            return Result<FileScanPageDto[]>.Fail("Give the current and staged scan ids; staged pages cannot be empty.", "scanIds");
        if (previousScanIds.Distinct().Count() != previousScanIds.Length
            || stagedScanIds.Distinct().Count() != stagedScanIds.Length)
            return Result<FileScanPageDto[]>.Fail("Scan ids must not contain duplicates.", "scanIds");
        if (previousScanIds.Intersect(stagedScanIds).Any())
            return Result<FileScanPageDto[]>.Fail("Current and staged scan ids must be separate.", "scanIds");
        if (string.IsNullOrWhiteSpace(expectedWorkspaceRevision))
            return Result<FileScanPageDto[]>.Fail("Reload the workspace before replacing its pages.", "expectedWorkspaceRevision");

        var file = await FileByIdAsync(fileId, ct);
        if (file is null) return Result<FileScanPageDto[]>.Fail("File not found.", "fileId");

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, fileId, ct))
            return Result<FileScanPageDto[]>.Fail("A workspace update is in progress. Reload and retry.", "expectedWorkspaceRevision");
        var allFilePages = await db.ScanPages
            .Where(p => p.Barcode == file.Barcode)
            .ToListAsync(ct);
        var currentWorkspaceRevision = ScanRevision.Workspace(allFilePages);
        if (!string.Equals(currentWorkspaceRevision, expectedWorkspaceRevision, StringComparison.Ordinal))
            return Result<FileScanPageDto[]>.Fail(
                $"The workspace changed (current revision {currentWorkspaceRevision}). Reload before replacing it.",
                "expectedWorkspaceRevision");
        var allIds = allFilePages.Select(p => p.Id).ToHashSet();
        var previousIds = previousScanIds.ToHashSet();
        var stagedIds = stagedScanIds.ToHashSet();
        var requestedIds = previousIds.Concat(stagedIds).ToArray();
        var foundRows = await db.ScanPages.AsNoTracking()
            .Where(p => requestedIds.Contains(p.Id))
            .Select(p => new { p.Id, p.Barcode })
            .ToListAsync(ct);
        var foundIds = foundRows.Select(p => p.Id).ToHashSet();
        var missing = requestedIds.Where(id => !foundIds.Contains(id)).ToArray();
        if (missing.Length > 0)
            return Result<FileScanPageDto[]>.Fail(
                $"Scan id(s) {string.Join(", ", missing)} no longer exist.", "scanIds");
        if (foundRows.Any(row => row.Barcode != file.Barcode))
            return Result<FileScanPageDto[]>.Fail("Every scan id must belong to this file.", "scanIds");
        if (!allIds.SetEquals(requestedIds))
            return Result<FileScanPageDto[]>.Fail(
                "The workspace changed after it was loaded. Refresh and review the current pages before replacing it.", "previousScanIds");

        var oldPages = allFilePages.Where(page => previousIds.Contains(page.Id)).ToArray();
        var stagedPages = allFilePages.Where(page => stagedIds.Contains(page.Id)).ToArray();
        if (oldPages.Any(page => page.Status == PageStatus.Approved && !current.IsInRole(Role.Admin)))
            return Result<FileScanPageDto[]>.Fail(
                "Approved scans can only be removed by an admin.", "previousScanIds");
        if (stagedPages.Any(page => string.IsNullOrWhiteSpace(page.StorageKey)))
            return Result<FileScanPageDto[]>.Fail(
                "Every staged page must have saved scan content before the workspace can be replaced.", "stagedScanIds");
        foreach (var stagedPage in stagedPages)
        {
            await using var content = await documentStore.OpenReadAsync(stagedPage.StorageKey!, ct);
            if (content is null)
                return Result<FileScanPageDto[]>.Fail(
                    "Every staged page must have saved scan content before the workspace can be replaced.", "stagedScanIds");
            var stagedBytes = await CountStagedContentAsync(
                content, documentStore.MaxUploadBytes, ct);
            if (stagedBytes == 0)
                return Result<FileScanPageDto[]>.Fail(
                    "Every staged page must have saved scan content before the workspace can be replaced.", "stagedScanIds");
            if (stagedBytes > documentStore.MaxUploadBytes)
                return Result<FileScanPageDto[]>.Fail(
                    $"Stored scan content exceeds the {documentStore.MaxUploadBytes / (1024 * 1024)} MiB document limit.", "stagedScanIds");
        }

        var oldKeys = oldPages.SelectMany(page => new[] { page.StorageKey, page.ProcessedStorageKey })
            .Where(key => !string.IsNullOrWhiteSpace(key)).Cast<string>()
            .Distinct(StringComparer.Ordinal).ToArray();
        db.ScanPages.RemoveRange(oldPages);
        db.ProcessedScanBlobCleanups.AddRange(oldKeys.Select(key =>
            new ProcessedScanBlobCleanup { StorageKey = key }));
        await audit.LogAsync(db, AuditAction.Delete, "FileScanPage", file.Id.ToString(),
            $"{oldPages.Length} existing page(s)", $"replaced with {stagedPages.Length} staged page(s)",
            $"Studio workspace replaced for {file.Barcode}; removed {oldPages.Length} page(s), kept {stagedPages.Length} staged page(s)", ct);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch
        {
            await tx.RollbackAsync(CancellationToken.None);
            throw;
        }

        await audit.AnnounceAsync(RealtimeChannels.Digitization, "studio.workspace.replaced", file.Id.ToString(),
            $"{file.Barcode}: workspace replaced with {stagedPages.Length} page(s)");

        var currentPages = await db.ScanPages.AsNoTracking()
            .Where(page => page.Barcode == file.Barcode)
            .OrderBy(page => page.OrderIndex).ThenBy(page => page.PageNo).ThenBy(page => page.Version)
            .ToListAsync(ct);
        var workspaceRevision = ScanRevision.Workspace(currentPages);
        var orderRevision = ScanRevision.Order(currentPages);
        return Result<FileScanPageDto[]>.Ok(
            await fileRefs.EnrichAsync(currentPages.Select(page => ToDto(page, file) with
            {
                WorkspaceRevision = workspaceRevision,
                OrderRevision = orderRevision,
            }).ToArray(), ct));
    }

    public async Task<Result<FileScanPageDto[]>> ResetWorkspaceAsync(
        int fileId, long[] eligibleScanIds, string? expectedWorkspaceRevision, CancellationToken ct)
    {
        if (eligibleScanIds is null || eligibleScanIds.Distinct().Count() != eligibleScanIds.Length)
            return Result<FileScanPageDto[]>.Fail("Eligible scan ids must not contain duplicates.", "eligibleScanIds");
        if (string.IsNullOrWhiteSpace(expectedWorkspaceRevision))
            return Result<FileScanPageDto[]>.Fail("Reload the workspace before resetting it.", "expectedWorkspaceRevision");

        var file = await FileByIdAsync(fileId, ct);
        if (file is null) return Result<FileScanPageDto[]>.Fail("File not found.", "fileId");

        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        if (!await ScanRevision.LockWorkspaceAsync(db, fileId, ct))
            return Result<FileScanPageDto[]>.Fail("A workspace update is in progress. Reload and retry.", "expectedWorkspaceRevision");

        var pages = await db.ScanPages
            .Where(page => page.Barcode == file.Barcode)
            .OrderBy(page => page.OrderIndex).ThenBy(page => page.Id)
            .ToListAsync(ct);
        var revision = ScanRevision.Workspace(pages);
        if (!string.Equals(revision, expectedWorkspaceRevision, StringComparison.Ordinal))
            return Result<FileScanPageDto[]>.Fail(
                $"The workspace changed (current revision {revision}). Reload before resetting it.",
                "expectedWorkspaceRevision");

        var eligibleIds = eligibleScanIds.ToHashSet();
        if (pages.Any(page => eligibleIds.Contains(page.Id) && page.Status == PageStatus.Approved
            && !current.IsInRole(Role.Admin)))
            return Result<FileScanPageDto[]>.Fail("Approved scans can only be removed by an admin.", "eligibleScanIds");
        if (pages.Count(page => eligibleIds.Contains(page.Id)) != eligibleIds.Count)
            return Result<FileScanPageDto[]>.Fail(
                "Every eligible scan id must belong to the current workspace. Reload and retry.", "eligibleScanIds");

        var removed = pages.Where(page => eligibleIds.Contains(page.Id)).ToArray();
        if (removed.Length > 0)
        {
            var storageKeys = removed
                .SelectMany(page => new[] { page.StorageKey, page.ProcessedStorageKey })
                .Where(key => !string.IsNullOrWhiteSpace(key)).Cast<string>().Distinct().ToArray();
            db.ScanPages.RemoveRange(removed);
            db.ProcessedScanBlobCleanups.AddRange(storageKeys.Select(key =>
                new ProcessedScanBlobCleanup { StorageKey = key }));
            foreach (var page in removed)
                await audit.LogAsync(db, AuditAction.Delete, "FileScanPage", page.Id.ToString(),
                    $"{page.FileName} v{page.Version}", "removed by Studio workspace reset",
                    $"Studio reset removed page {page.PageNo} v{page.Version} from {file.Barcode}", ct);
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.CommitAsync(ct);
            }
            catch
            {
                await tx.RollbackAsync(CancellationToken.None);
                throw;
            }
        }

        var remaining = await db.ScanPages.AsNoTracking()
            .Where(page => page.Barcode == file.Barcode)
            .OrderBy(page => page.OrderIndex).ThenBy(page => page.PageNo).ThenBy(page => page.Version)
            .ToListAsync(ct);
        var workspaceRevision = ScanRevision.Workspace(remaining);
        var orderRevision = ScanRevision.Order(remaining);
        return Result<FileScanPageDto[]>.Ok(
            await fileRefs.EnrichAsync(remaining.Select(page => ToDto(page, file) with
            {
                WorkspaceRevision = workspaceRevision,
                OrderRevision = orderRevision,
            }).ToArray(), ct));
    }

    public async Task<Result<FileScanPageDto>> RotateAsync(long scanId, ScanRotateInput input, CancellationToken ct) =>
        await ProcessAsync(scanId, "rotate", input.Degrees, input.ExpectedSourceRevision, ct);

    public async Task<Result<FileScanPageDto>> EnhanceAsync(long scanId, ScanEnhanceInput input, CancellationToken ct) =>
        await ProcessAsync(scanId, input.Operation, null, input.ExpectedSourceRevision, ct);

    private async Task<Result<FileScanPageDto>> ProcessAsync(
        long scanId, string operation, int? degrees, string? expectedSourceRevision, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(expectedSourceRevision))
            return Result<FileScanPageDto>.Fail("Reload the page before changing its processed image.", "expectedSourceRevision");

        var identity = await db.ScanPages.AsNoTracking().Where(page => page.Id == scanId)
            .Select(page => new { page.Barcode }).FirstOrDefaultAsync(ct);
        if (identity is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        var fileId = await db.Files.AsNoTracking().Where(file => file.Barcode == identity.Barcode)
            .Select(file => (int?)file.Id).FirstOrDefaultAsync(ct);
        if (fileId is null) return Result<FileScanPageDto>.Fail("File not found.", "fileId");

        await using var tx = await ScanRevision.BeginSourceWriteAsync(db, ct);
        if (!await ScanRevision.LockWorkspaceAndSourceAsync(db, fileId.Value, scanId, ct))
            return Result<FileScanPageDto>.Fail("The workspace or page is being updated. Reload and retry.", "expectedSourceRevision");

        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        if (page.Status is PageStatus.Approved or PageStatus.Active)
            return Result<FileScanPageDto>.Fail(
                "Approved scans cannot be edited. Ask an Admin to remove the approved page and add a corrected version.",
                "expectedSourceRevision");
        if (!string.Equals(ScanRevision.Source(page), expectedSourceRevision, StringComparison.Ordinal))
            return Result<FileScanPageDto>.Fail(
                $"The source changed (current revision {ScanRevision.Source(page)}). Reload before editing.",
                "expectedSourceRevision");
        if (string.IsNullOrWhiteSpace(page.StorageKey))
            return Result<FileScanPageDto>.Fail("This page has no stored scan yet.", "scanId");

        await using var source = await documentStore.OpenReadAsync(page.StorageKey, ct);
        if (source is null) return Result<FileScanPageDto>.Fail("The stored scan could not be opened.", "scanId");
        byte[] bytes;
        try
        {
            bytes = await ReadStoredContentAsync(source, ct);
        }
        catch (StoredContentTooLargeException ex)
        {
            return Result<FileScanPageDto>.Fail(ex.Message, "scanId");
        }
        if (bytes.Length == 0)
            return Result<FileScanPageDto>.Fail("The stored scan has no content to process.", "scanId");

        var label = degrees is { } d ? $"rotated {d}°" : null;
        var result = await enhancer.EnhanceAsync(
            bytes, page.ContentType ?? "application/octet-stream", operation,
            (page.PageIndex ?? 1) - 1, degrees ?? 90, ct);
        if (!result.IsSuccess) return Result<FileScanPageDto>.Fail(result.Errors);
        var (processed, operationLabel) = result.Value;
        label ??= operationLabel;

        // The previous processed copy (if any) is superseded: it derives from
        // the same original, and keeping a stack of intermediates serves no
        // archival rule — the original is the provenance.
        var previousProcessed = page.ProcessedStorageKey;
        var stored = await documentStore.SaveBytesAsync(
            processed, Path.ChangeExtension(page.FileName, ".png"), "image/png", ct);
        if (!stored.IsSuccess) return Result<FileScanPageDto>.Fail(stored.Errors);

        var previousLabel = page.Enhancement;
        page.ProcessedStorageKey = stored.Value.StorageKey;
        page.Enhancement = label;
        page.ProcessedAt = DateTime.UtcNow;
        page.ProcessedBy = current.User?.DisplayName ?? current.UserName;

        await audit.LogAsync(db, AuditAction.Update, "FileScanPage", page.Id.ToString(),
            previousLabel is null ? "original" : previousLabel, label,
            $"Page {page.PageNo} of {page.Barcode}: {label} (original kept)", ct);
        if (!string.IsNullOrWhiteSpace(previousProcessed) && previousProcessed != page.ProcessedStorageKey)
            db.ProcessedScanBlobCleanups.Add(new ProcessedScanBlobCleanup { StorageKey = previousProcessed });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "studio.enhanced", page.Id.ToString(),
            $"{page.FileName}: {label}");
        return Result<FileScanPageDto>.Ok(await EnrichedAsync(page, ct));
    }

    public async Task<Result<FileScanPageDto>> RevertAsync(long scanId, string? expectedSourceRevision, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(expectedSourceRevision))
            return Result<FileScanPageDto>.Fail("Reload the page before reverting its processed image.", "expectedSourceRevision");

        var identity = await db.ScanPages.AsNoTracking().Where(page => page.Id == scanId)
            .Select(page => new { page.Barcode }).FirstOrDefaultAsync(ct);
        if (identity is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        var fileId = await db.Files.AsNoTracking().Where(file => file.Barcode == identity.Barcode)
            .Select(file => (int?)file.Id).FirstOrDefaultAsync(ct);
        if (fileId is null) return Result<FileScanPageDto>.Fail("File not found.", "fileId");

        await using var tx = await ScanRevision.BeginSourceWriteAsync(db, ct);
        if (!await ScanRevision.LockWorkspaceAndSourceAsync(db, fileId.Value, scanId, ct))
            return Result<FileScanPageDto>.Fail("The workspace or page is being updated. Reload and retry.", "expectedSourceRevision");

        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");
        if (page.Status is PageStatus.Approved or PageStatus.Active)
            return Result<FileScanPageDto>.Fail(
                "Approved scans cannot be edited. Ask an Admin to remove the approved page and add a corrected version.",
                "expectedSourceRevision");
        if (!string.Equals(ScanRevision.Source(page), expectedSourceRevision, StringComparison.Ordinal))
            return Result<FileScanPageDto>.Fail(
                $"The source changed (current revision {ScanRevision.Source(page)}). Reload before editing.",
                "expectedSourceRevision");
        if (string.IsNullOrWhiteSpace(page.ProcessedStorageKey))
            return Result<FileScanPageDto>.Fail("This page has no processed copy to revert.", "scanId");

        var processedKey = page.ProcessedStorageKey;
        page.ProcessedStorageKey = null;
        page.Enhancement = null;
        page.ProcessedAt = null;
        page.ProcessedBy = string.Empty;

        await audit.LogAsync(db, AuditAction.Update, "FileScanPage", page.Id.ToString(),
            page.Enhancement ?? "processed", "original",
            $"Page {page.PageNo} of {page.Barcode} reverted to the original scan", ct);
        db.ProcessedScanBlobCleanups.Add(new ProcessedScanBlobCleanup { StorageKey = processedKey });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "studio.reverted", page.Id.ToString(),
            $"{page.FileName}: back to the original scan");
        return Result<FileScanPageDto>.Ok(await EnrichedAsync(page, ct));
    }

    public async Task<PrivateDocumentContent?> OpenDocumentAsync(long scanId, bool processed, CancellationToken ct)
    {
        var page = await db.ScanPages.AsNoTracking().FirstOrDefaultAsync(p => p.Id == scanId, ct);
        var key = (processed && !string.IsNullOrWhiteSpace(page?.ProcessedStorageKey))
            ? page.ProcessedStorageKey
            : page?.StorageKey;
        if (page is null || key is null || page.ContentType is null || page.Sha256 is null) return null;

        // Served as an image when the processed copy is requested, whatever the
        // original format was — the enhancer always writes PNG.
        var contentType = processed && key != page.StorageKey ? "image/png" : page.ContentType;
        var fileName = contentType == "image/png" && !page.FileName.EndsWith(".png", StringComparison.OrdinalIgnoreCase)
            ? Path.ChangeExtension(page.FileName, ".png")
            : page.FileName;
        var stream = await documentStore.OpenReadAsync(key, ct);
        return stream is null ? null
            : new PrivateDocumentContent(fileName, contentType, stream.Length, page.Sha256, stream);
    }

    public async Task<Result<FileScanPageDto>> DuplicateAsync(long scanId, CancellationToken ct)
    {
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<FileScanPageDto>.Fail("Scan page not found.", "scanId");

        var nextVersion = (await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == page.Barcode && p.PageNo == page.PageNo)
            .Select(p => (int?)p.Version).MaxAsync(ct) ?? 0) + 1;

        string? copiedKey = null;
        if (!string.IsNullOrWhiteSpace(page.StorageKey))
        {
            await using var source = await documentStore.OpenReadAsync(page.StorageKey, ct);
            if (source is null) return Result<FileScanPageDto>.Fail("The stored scan could not be opened.", "scanId");
            byte[] bytes;
            try
            {
                bytes = await ReadStoredContentAsync(source, ct);
            }
            catch (StoredContentTooLargeException ex)
            {
                return Result<FileScanPageDto>.Fail(ex.Message, "scanId");
            }
            if (bytes.Length == 0)
                return Result<FileScanPageDto>.Fail("The stored scan has no content to duplicate.", "scanId");
            var stored = await documentStore.SaveBytesAsync(
                bytes, page.FileName, page.ContentType ?? "application/octet-stream", ct);
            if (!stored.IsSuccess) return Result<FileScanPageDto>.Fail(stored.Errors);
            copiedKey = stored.Value.StorageKey;
        }

        // The duplicate takes the next composition slot so it lands "after",
        // matching the studio's insert semantics.
        var nextOrder = (await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == page.Barcode)
            .Select(p => (int?)p.OrderIndex).MaxAsync(ct) ?? 0) + 1;

        var copy = new FileScanPage
        {
            Barcode = page.Barcode,
            FileName = page.FileName,
            PageNo = page.PageNo,
            Version = nextVersion,
            DocumentSize = page.DocumentSize,
            Status = PageStatus.PendingReview,
            Note = $"Duplicated from version {page.Version}.",
            UploadedAt = DateTime.UtcNow,
            UploadedBy = current.User?.DisplayName ?? current.UserName,
            StorageKey = copiedKey,
            ContentType = page.ContentType,
            SizeBytes = page.SizeBytes,
            Sha256 = page.Sha256,
            PageCount = page.PageCount,
            PageIndex = page.PageIndex,
            OrderIndex = nextOrder,
            Dpi = page.Dpi,
            OcrText = page.OcrText,
            OcrTextSource = page.OcrTextSource,
        };
        db.ScanPages.Add(copy);
        await audit.LogAsync(db, AuditAction.Create, "FileScanPage", "pending",
            "-", $"duplicate of v{page.Version}",
            $"Page {page.PageNo} of {page.Barcode} duplicated as version {nextVersion}", ct);
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "studio.duplicated", copy.Id.ToString(),
            $"{copy.FileName} duplicated as version {nextVersion}");
        return Result<FileScanPageDto>.Ok(await EnrichedAsync(copy, ct));
    }

    public async Task<DocumentDerivativeDto[]> ListPdfsAsync(int fileId, CancellationToken ct)
    {
        var file = await FileByIdAsync(fileId, ct);
        if (file is null) return [];

        var rows = await db.Derivatives.AsNoTracking()
            .Where(d => d.Barcode == file.Barcode)
            .OrderByDescending(d => d.CreatedAt).ThenByDescending(d => d.Id)
            .ToListAsync(ct);
        return rows.Select(d => ToDto(d, file)).ToArray();
    }

    public async Task<Result<DeliverablePdfBuildPreflightDto>> PdfBuildPreflightAsync(
        int fileId, CancellationToken ct)
    {
        var file = await FileByIdAsync(fileId, ct);
        if (file is null)
            return Result<DeliverablePdfBuildPreflightDto>.Fail("File not found.", "fileId");

        var sources = await ApprovedBuildSourcesAsync(file.Barcode, ct);
        var blockers = sources.Count == 0
            ? new List<string> { "No approved scan pages are available to build from." }
            : new List<string>();
        var sourceResults = new List<DeliverablePdfBuildSourceDto>(sources.Count);
        long checkedSourceBytes = 0;

        for (var index = 0; index < sources.Count; index++)
        {
            var page = sources[index];
            var key = page.ProcessedStorageKey ?? page.StorageKey;
            var sourceVariant = !string.IsNullOrWhiteSpace(page.ProcessedStorageKey)
                && string.Equals(key, page.ProcessedStorageKey, StringComparison.Ordinal)
                    ? "processed"
                    : "original";
            string? blocker = null;
            long? sizeBytes = null;

            if (string.IsNullOrWhiteSpace(key))
            {
                blocker = "No stored scan is registered.";
            }
            else
            {
                var remainingBudget = MaxPdfBuildSourceBytes - checkedSourceBytes;
                if (remainingBudget <= 0)
                {
                    blocker = $"The ordered source set exceeds the {MaxPdfBuildSourceBytes / (1024 * 1024)} MiB build limit.";
                }
                else
                {
                    var countLimit = Math.Min(documentStore.MaxUploadBytes, remainingBudget);
                    try
                    {
                        await using var stream = await documentStore.OpenReadAsync(key, ct);
                        if (stream is null)
                        {
                            blocker = "Stored scan bytes are missing.";
                        }
                        else
                        {
                            var countedBytes = await CountStagedContentAsync(stream, countLimit, ct);
                            if (countedBytes == 0)
                            {
                                sizeBytes = 0;
                                blocker = "Stored scan bytes are empty.";
                            }
                            else if (countedBytes > countLimit && countLimit == documentStore.MaxUploadBytes)
                            {
                                sizeBytes = countedBytes;
                                blocker = $"This scan exceeds the {documentStore.MaxUploadBytes / (1024 * 1024)} MiB per-file limit.";
                            }
                            else if (countedBytes > countLimit)
                            {
                                sizeBytes = countedBytes;
                                blocker = $"The ordered source set exceeds the {MaxPdfBuildSourceBytes / (1024 * 1024)} MiB build limit.";
                            }
                            else
                            {
                                sizeBytes = countedBytes;
                                checkedSourceBytes += countedBytes;
                            }
                        }
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        logger.LogWarning(ex,
                            "Could not inspect approved Studio source {ScanId} for {Barcode} preflight.",
                            page.Id, page.Barcode);
                        blocker = "Stored scan bytes could not be read.";
                    }
                }
            }

            if (blocker is not null)
                blockers.Add($"Page {page.PageNo}, version {page.Version}: {blocker}");

            sourceResults.Add(new DeliverablePdfBuildSourceDto(
                page.Id,
                index + 1,
                page.PageNo,
                page.Version,
                page.FileName,
                sourceVariant,
                blocker is null,
                sizeBytes,
                !string.IsNullOrWhiteSpace(page.OcrText),
                blocker));
        }

        return Result<DeliverablePdfBuildPreflightDto>.Ok(new(
            fileId,
            sources.Count,
            sources.Count > 0 && sourceResults.All(source => source.SourceBytesAvailable),
            checkedSourceBytes,
            "This is an advisory storage and size check. The build will reselect approved pages and revalidate bytes.",
            blockers.ToArray(),
            sourceResults.ToArray()));
    }

    public async Task<DocumentDerivativeDto[]> PendingPdfsAsync(string? search = null, CancellationToken ct = default)
    {
        var query = db.Derivatives.AsNoTracking()
            .Where(d => d.Status == "Pending approval");

        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim().ToLower();
            query = query.Where(d => d.Barcode.ToLower().Contains(term) || d.FileName.ToLower().Contains(term));
        }

        var rows = await query
            .OrderByDescending(d => d.CreatedAt)
            .Take(100)
            .ToListAsync(ct);

        if (rows.Count == 0) return [];

        var barcodes = rows.Select(r => r.Barcode).Distinct().ToList();
        var files = await db.Files.AsNoTracking()
            .Where(f => barcodes.Contains(f.Barcode))
            .ToDictionaryAsync(f => f.Barcode, ct);

        return rows.Select(d =>
        {
            files.TryGetValue(d.Barcode, out var file);
            return ToDto(d, file ?? new RecordFile { Barcode = d.Barcode, FileNumber = d.Barcode, Subject = d.Barcode });
        }).ToArray();
    }

    internal static DocumentDerivativeDto ToDto(DocumentDerivative d, RecordFile file) => new(
        d.Id, file.Id, d.Barcode, d.Kind, d.FileName, d.SizeBytes, d.Sha256,
        d.PageCount, d.SourceVersions, d.IncludesOcrText, d.CreatedAt, d.CreatedBy, file.FileNumber,
        d.Status, d.ReviewedBy, d.ReviewedAt, d.ReviewNote,
        d.CompressedFrom, d.CompressionLevel, d.SavedPercent,
        ReadProvenance(d.SourceLineageJson), d.TextLayerOutcome, d.BuildOperationId);

    internal static PdfDerivativeProvenanceDto? ReadProvenance(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try { return JsonSerializer.Deserialize<PdfDerivativeProvenanceDto>(json, ProvenanceJsonOptions); }
        catch (JsonException) { return null; }
    }

    public async Task<Result<DocumentDerivativeDto>> BuildPdfAsync(int fileId, DeliverablePdfInput input, CancellationToken ct)
    {
        if (input.OperationId == Guid.Empty)
            return Result<DocumentDerivativeDto>.Fail("Operation ID must be a non-empty GUID.", "operationId");
        var operationId = input.OperationId ?? Guid.NewGuid();
        var requestHash = BuildRequestHash(input);

        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(f => f.Id == fileId, ct);
        if (file is null) return Result<DocumentDerivativeDto>.Fail("File not found.", "fileId");

        var replay = await db.Derivatives.AsNoTracking()
            .FirstOrDefaultAsync(d => d.Barcode == file.Barcode && d.BuildOperationId == operationId, ct);
        if (replay is not null)
            return ReplayBuild(replay, file, requestHash);

        // The source-byte budget is 192 MiB per build, before QuestPDF's working and
        // output buffers. Reject competing requests immediately instead of queueing them.
        // The singleton gate is per process; multiple API nodes each admit one build.
        using var pdfBuildPermit = pdfBuildGate.TryEnter();
        if (pdfBuildPermit is null)
            return Result<DocumentDerivativeDto>.Fail(
                "Another Studio PDF build is active on this API process. Retry with the same operation ID.",
                "build");

        // PDF generation is not scan review. Use the latest approved revision of each
        // physical sheet; pending replacements remain pending and do not displace an
        // already-approved source. This is the source set described by the review contract.
        var sources = await ApprovedBuildSourcesAsync(file.Barcode, ct);
        if (sources.Count == 0)
            return Result<DocumentDerivativeDto>.Fail(
                "No approved scan pages are available to build from. Review the Studio pages first.", "fileId");

        var sheets = new List<(byte[] Bytes, string? Text, string Size)>();
        var provenancePages = new List<PdfPageProvenanceDto>(sources.Count);
        var blockers = new List<string>();
        long aggregateSourceBytes = 0;
        foreach (var page in sources)
        {
            var key = page.ProcessedStorageKey ?? page.StorageKey;
            if (string.IsNullOrWhiteSpace(key))
            {
                blockers.Add(BuildSourceBlocker(page, "has no stored scan."));
                continue;
            }

            try
            {
                await using var stream = await documentStore.OpenReadAsync(key, ct);
                if (stream is null)
                {
                    blockers.Add(BuildSourceBlocker(page, "has missing scan bytes."));
                    continue;
                }
                var bytes = await ReadStoredContentAsync(stream, ct);
                if (bytes.Length == 0)
                {
                    blockers.Add(BuildSourceBlocker(page, "has empty scan bytes."));
                    continue;
                }
                if (aggregateSourceBytes + bytes.LongLength > MaxPdfBuildSourceBytes)
                {
                    blockers.Add(BuildSourceBlocker(page,
                        $"would take the PDF build source total over {MaxPdfBuildSourceBytes / (1024 * 1024)} MiB."));
                    break;
                }
                var sourceVariant = !string.IsNullOrWhiteSpace(page.ProcessedStorageKey)
                    && string.Equals(key, page.ProcessedStorageKey, StringComparison.Ordinal)
                        ? "processed"
                        : "original";
                var text = string.IsNullOrWhiteSpace(page.OcrText) ? null : page.OcrText;
                sheets.Add((bytes, text, page.DocumentSize));
                aggregateSourceBytes += bytes.LongLength;
                provenancePages.Add(new(
                    sheets.Count, page.Id, page.PageNo, page.Version, sourceVariant,
                    Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant(),
                    $"size={page.DocumentSize};dpi={page.Dpi?.ToString() ?? "unknown"};enhancement={page.Enhancement ?? "none"}",
                    page.OcrRevision,
                    text is null ? "none" : "saved_scan_ocr", text is null ? "no_text" : "pending"));
            }
            catch (StoredContentTooLargeException)
            {
                blockers.Add(BuildSourceBlocker(page,
                    $"exceeds the {documentStore.MaxUploadBytes / (1024 * 1024)} MiB document limit."));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex, "Could not read approved Studio source {ScanId} for {Barcode}.", page.Id, file.Barcode);
                blockers.Add(BuildSourceBlocker(page, "could not be read."));
            }
        }
        if (blockers.Count > 0)
            return Result<DocumentDerivativeDto>.Fail(string.Join(" ", blockers), "fileId");

        var includesOcr = sheets.Any(s => !string.IsNullOrWhiteSpace(s.Text));
        var textOutcome = "image_only_no_text";
        byte[] pdf;
        try
        {
            pdf = Compose(sheets);
            provenancePages = provenancePages.Select(page => page with
            {
                TextOutcome = page.TextSource == "none" ? "no_text" : "included",
            }).ToList();
            textOutcome = SummarizeTextOutcome(provenancePages);
        }
        catch (Exception ex) when (ex.Message.Contains("glyph", StringComparison.OrdinalIgnoreCase))
        {
            // The OCR text layer is invisible (the scan image covers it), so a
            // glyph gap — Hindi text on a machine without a Devanagari font —
            // must not lose the deliverable. Rebuild without the layer and
            // report it honestly instead of claiming a searchable PDF.
            logger.LogWarning(ex,
                "OCR text could not be shaped for {Barcode}; building without the text layer.", file.Barcode);
            try
            {
                pdf = Compose(sheets, includeText: false);
            }
            catch (Exception fallbackException)
            {
                logger.LogError(fallbackException,
                    "PDF composition failed for {Barcode}.", file.Barcode);
                return Result<DocumentDerivativeDto>.Fail(
                    "The deliverable PDF could not be composed.", "fileId");
            }

            includesOcr = false;
            provenancePages = provenancePages.Select(page => page with
            {
                TextOutcome = page.TextSource == "none" ? "no_text" : "glyph_fallback",
            }).ToList();
            textOutcome = SummarizeTextOutcome(provenancePages);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "PDF composition failed for {Barcode}.", file.Barcode);
            return Result<DocumentDerivativeDto>.Fail("The deliverable PDF could not be composed.", "fileId");
        }

        string fileName;
        if (!string.IsNullOrWhiteSpace(input.FileName))
        {
            fileName = input.FileName.Trim();
        }
        else
        {
            var latestDoc = await db.FileDocuments.AsNoTracking()
                .Where(d => d.RecordFileId == file.Id)
                .OrderByDescending(d => d.UploadedAt)
                .Select(d => d.OriginalFileName)
                .FirstOrDefaultAsync(ct);
            var latestDeriv = await db.Derivatives.AsNoTracking()
                .Where(d => d.Barcode == file.Barcode)
                .OrderByDescending(d => d.CreatedAt)
                .Select(d => d.FileName)
                .FirstOrDefaultAsync(ct);

            var baseOriginal = latestDoc ?? latestDeriv;
            if (!string.IsNullOrWhiteSpace(baseOriginal))
            {
                var clean = Path.GetFileNameWithoutExtension(baseOriginal);
                clean = System.Text.RegularExpressions.Regex.Replace(clean, @"[_-]v\d+$", "", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                var existingCount = await db.Derivatives.CountAsync(d => d.Barcode == file.Barcode, ct);
                fileName = $"{clean}_v{existingCount + 2}.pdf";
            }
            else
            {
                fileName = $"{file.FileNumber}_v1.pdf";
            }
        }
        if (!fileName.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase)) fileName += ".pdf";

        var stored = await documentStore.SaveBytesAsync(pdf, fileName, "application/pdf", ct);
        if (!stored.IsSuccess) return Result<DocumentDerivativeDto>.Fail(stored.Errors);

        DocumentDerivative derivative;
        try
        {
            // Hold a serializable check-and-persist section so the built bytes cannot
            // be registered against a source set that changed during composition.
            await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var concurrentReplay = await db.Derivatives.AsNoTracking()
                .FirstOrDefaultAsync(d => d.Barcode == file.Barcode && d.BuildOperationId == operationId, ct);
            if (concurrentReplay is not null)
            {
                await tx.RollbackAsync(ct);
                await TryDeleteAsync(stored.Value.StorageKey);
                return ReplayBuild(concurrentReplay, file, requestHash);
            }

            var currentSources = await ApprovedBuildSourcesAsync(file.Barcode, ct);
            if (!SameBuildSources(sources, currentSources)
                || !await BuildSourceContentMatchesAsync(currentSources, provenancePages, ct))
            {
                await tx.RollbackAsync(ct);
                await TryDeleteAsync(stored.Value.StorageKey);
                return Result<DocumentDerivativeDto>.Fail(
                    "Approved Studio pages or their stored bytes changed during PDF generation. Review the latest source set and retry.", "fileId");
            }

            derivative = new DocumentDerivative
            {
                Barcode = file.Barcode,
                Kind = "Pdf",
                FileName = stored.Value.OriginalFileName,
                StorageKey = stored.Value.StorageKey,
                ContentType = stored.Value.ContentType,
                SizeBytes = stored.Value.SizeBytes,
                Sha256 = stored.Value.Sha256,
                PageCount = stored.Value.PageCount ?? sheets.Count,
                // provenancePages is appended in the same order and only when a sheet is
                // added to the render list, so saved lineage matches the exact PDF inputs.
                SourceVersions = $"Structured lineage v1; pages={provenancePages.Count}",
                IncludesOcrText = includesOcr,
                SourceLineageJson = JsonSerializer.Serialize(new PdfDerivativeProvenanceDto(
                    1, "studio_build", "approved_scan_pages", null, null, null, null, null, null, provenancePages),
                    ProvenanceJsonOptions),
                TextLayerOutcome = textOutcome,
                BuildOperationId = operationId,
                BuildRequestHash = requestHash,
                CreatedAt = DateTime.UtcNow,
                CreatedBy = current.User?.DisplayName ?? current.UserName,
                Status = "Pending approval",
                ReviewNote = string.IsNullOrWhiteSpace(input.Remarks) ? null : input.Remarks.Trim(),
            };
            db.Derivatives.Add(derivative);
            await audit.LogAsync(db, AuditAction.Create, "DocumentDerivative", "pending", "-",
                $"{derivative.FileName}; pages={derivative.PageCount}; sha256={derivative.Sha256}; status=pending approval",
                $"Deliverable PDF built for {file.Barcode} from {sources.Count} approved page(s)", ct);
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch
        {
            var concurrentWinner = await db.Derivatives.AsNoTracking()
                .FirstOrDefaultAsync(d => d.Barcode == file.Barcode && d.BuildOperationId == operationId, CancellationToken.None);
            if (concurrentWinner is not null)
            {
                // A commit error can be ambiguous. Keep the blob if this exact row
                // committed, but remove this request's bytes when another request won.
                if (!string.Equals(concurrentWinner.StorageKey, stored.Value.StorageKey, StringComparison.Ordinal))
                    await TryDeleteAsync(stored.Value.StorageKey);
                return ReplayBuild(concurrentWinner, file, requestHash);
            }
            await TryDeleteAsync(stored.Value.StorageKey);
            throw;
        }
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "deliverable.built", derivative.Id.ToString(),
            $"{derivative.FileName} built for {file.Barcode}");
        return Result<DocumentDerivativeDto>.Ok(ToDto(derivative, file));
    }

    private static Result<DocumentDerivativeDto> ReplayBuild(
        DocumentDerivative derivative, RecordFile file, string requestHash) =>
        string.Equals(derivative.BuildRequestHash, requestHash, StringComparison.Ordinal)
            ? Result<DocumentDerivativeDto>.Ok(ToDto(derivative, file))
            : Result<DocumentDerivativeDto>.Fail(
                "This operation ID was already used with a different filename or remarks. Start a new build operation.",
                "operationId");

    private static string BuildRequestHash(DeliverablePdfInput input)
    {
        var filename = string.IsNullOrWhiteSpace(input.FileName) ? null : input.FileName.Trim();
        var remarks = string.IsNullOrWhiteSpace(input.Remarks) ? null : input.Remarks.Trim();
        var canonical = JsonSerializer.Serialize(new { FileName = filename, Remarks = remarks });
        return Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(canonical)))
            .ToLowerInvariant();
    }

    private async Task<List<FileScanPage>> ApprovedBuildSourcesAsync(string barcode, CancellationToken ct)
    {
        var approved = await db.ScanPages.AsNoTracking()
            .Where(p => p.Barcode == barcode && p.Status == PageStatus.Approved)
            .ToListAsync(ct);
        return approved
            .GroupBy(p => p.PageNo)
            .Select(group => group.OrderByDescending(p => p.Version).ThenByDescending(p => p.Id).First())
            .OrderBy(p => p.OrderIndex).ThenBy(p => p.PageNo).ThenBy(p => p.Version)
            .ToList();
    }

    private static bool SameBuildSources(IReadOnlyList<FileScanPage> before, IReadOnlyList<FileScanPage> after) =>
        before.Count == after.Count && before.Zip(after).All(pair =>
            pair.First.Id == pair.Second.Id
            && pair.First.Barcode == pair.Second.Barcode
            && pair.First.PageNo == pair.Second.PageNo
            && pair.First.Version == pair.Second.Version
            && pair.First.Status == pair.Second.Status
            && pair.First.OrderIndex == pair.Second.OrderIndex
            && pair.First.ProcessedStorageKey == pair.Second.ProcessedStorageKey
            && pair.First.StorageKey == pair.Second.StorageKey
            && pair.First.Sha256 == pair.Second.Sha256
            && pair.First.OcrText == pair.Second.OcrText
            && pair.First.OcrRevision == pair.Second.OcrRevision
            && pair.First.Dpi == pair.Second.Dpi
            && pair.First.Enhancement == pair.Second.Enhancement
            && pair.First.DocumentSize == pair.Second.DocumentSize);

    private async Task<bool> BuildSourceContentMatchesAsync(
        IReadOnlyList<FileScanPage> sources,
        IReadOnlyList<PdfPageProvenanceDto> provenancePages,
        CancellationToken ct)
    {
        var hashesByScanId = provenancePages
            .Where(page => page.ScanId.HasValue && !string.IsNullOrWhiteSpace(page.SourceSha256))
            .ToDictionary(page => page.ScanId!.Value, page => page.SourceSha256!, EqualityComparer<long>.Default);
        foreach (var page in sources)
        {
            if (!hashesByScanId.TryGetValue(page.Id, out var expectedHash)) return false;
            var key = page.ProcessedStorageKey ?? page.StorageKey;
            if (string.IsNullOrWhiteSpace(key)) return false;
            try
            {
                await using var stream = await documentStore.OpenReadAsync(key, ct);
                if (stream is null) return false;
                var bytes = await ReadStoredContentAsync(stream, ct);
                var currentHash = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
                if (!string.Equals(currentHash, expectedHash, StringComparison.Ordinal)) return false;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogWarning(ex,
                    "Could not revalidate approved Studio source {ScanId} for {Barcode} before PDF registration.",
                    page.Id, page.Barcode);
                return false;
            }
        }

        return sources.Count == hashesByScanId.Count;
    }

    private static string BuildSourceBlocker(FileScanPage page, string blocker) =>
        $"Cannot build PDF: approved scan #{page.Id} (sheet {page.PageNo}, version {page.Version}) {blocker}";

    private static string SummarizeTextOutcome(IReadOnlyList<PdfPageProvenanceDto> pages)
    {
        var included = pages.Count(page => page.TextOutcome == "included");
        var hasText = pages.Any(page => page.TextSource != "none");
        if (included == pages.Count && included > 0) return "searchable";
        if (included > 0) return "partially_searchable";
        return hasText ? "image_only_glyph_fallback" : "image_only_no_text";
    }

    public async Task<Result<DocumentDerivativeDto>> ReviewPdfAsync(
        long derivativeId, DeliverableReviewInput input, CancellationToken ct)
    {
        var row = await db.Derivatives.FirstOrDefaultAsync(d => d.Id == derivativeId, ct);
        if (row is null) return Result<DocumentDerivativeDto>.Fail("Deliverable PDF not found.", "derivativeId");

        var decision = input.Decision?.Trim();
        if (!string.Equals(decision, "Approved", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(decision, "Rejected", StringComparison.OrdinalIgnoreCase))
            return Result<DocumentDerivativeDto>.Fail("Decision must be Approved or Rejected.", "decision");
        var normalized = string.Equals(decision, "Approved", StringComparison.OrdinalIgnoreCase)
            ? "Approved" : "Rejected";

        if (row.Status != "Pending approval")
            return Result<DocumentDerivativeDto>.Fail(
                $"This PDF was already {row.Status.ToLowerInvariant()}.", "derivativeId");

        var note = input.Note?.Trim();
        if (normalized == "Rejected" && string.IsNullOrWhiteSpace(note))
            return Result<DocumentDerivativeDto>.Fail("A rejection reason is required.", "note");

        var file = await FileByBarcodeAsync(row.Barcode, ct);
        row.Status = normalized;
        row.ReviewedBy = current.User?.DisplayName ?? current.UserName;
        row.ReviewedAt = DateTime.UtcNow;
        row.ReviewNote = string.IsNullOrWhiteSpace(note) ? null : note;

        var action = normalized == "Approved" ? AuditAction.Approve : AuditAction.Reject;
        await audit.LogAsync(db, action, "DocumentDerivative", row.Id.ToString(),
            "pending approval", normalized.ToLowerInvariant(),
            $"{row.FileName} {normalized.ToLowerInvariant()} by {row.ReviewedBy}"
                + (row.ReviewNote is null ? "" : $" — {row.ReviewNote}"), ct);
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "deliverable.reviewed", row.Id.ToString(),
            $"{row.FileName} {normalized.ToLowerInvariant()} for {row.Barcode}");
        return Result<DocumentDerivativeDto>.Ok(ToDto(row, file ?? new RecordFile { Barcode = row.Barcode, FileNumber = row.Barcode, Subject = string.Empty }));
    }

    public async Task<PrivateDocumentContent?> OpenPdfAsync(long derivativeId, CancellationToken ct)
    {
        var row = await db.Derivatives.AsNoTracking().FirstOrDefaultAsync(d => d.Id == derivativeId, ct);
        return await OpenPdfAsync(row, ct);
    }

    public async Task<PrivateDocumentContent?> OpenPdfAsync(int fileId, long derivativeId, CancellationToken ct)
    {
        // DocumentDerivative stores the owning barcode rather than a foreign
        // key, so constrain the exact derivative by the exact parent in SQL.
        // This avoids loading a file's full deliverable history just to check
        // membership, and treats a missing parent the same as no match.
        var row = await db.Derivatives.AsNoTracking()
            .Where(d => d.Id == derivativeId
                && db.Files.Any(f => f.Id == fileId && f.Barcode == d.Barcode))
            .FirstOrDefaultAsync(ct);
        return await OpenPdfAsync(row, ct);
    }

    private async Task<PrivateDocumentContent?> OpenPdfAsync(DocumentDerivative? row, CancellationToken ct)
    {
        if (row?.StorageKey is null || row.Sha256 is null) return null;
        var stream = await documentStore.OpenReadAsync(row.StorageKey, ct);
        return stream is null ? null
            : new PrivateDocumentContent(row.FileName, row.ContentType ?? "application/pdf", row.SizeBytes ?? 0, row.Sha256, stream);
    }

    public async Task<Result<bool>> DeletePdfAsync(long derivativeId, CancellationToken ct)
    {
        var row = await db.Derivatives.FirstOrDefaultAsync(d => d.Id == derivativeId, ct);
        if (row is null) return Result<bool>.Fail("Deliverable PDF not found.", "derivativeId");

        var storageKey = row.StorageKey;
        var label = $"{row.FileName} ({row.Status}) for {row.Barcode}";

        db.Derivatives.Remove(row);
        await audit.LogAsync(db, AuditAction.Delete, "DocumentDerivative", row.Id.ToString(),
            row.Status.ToLowerInvariant(), "deleted", $"Removed deliverable build {label}", ct);
        await db.SaveChangesAsync(ct);

        if (storageKey is not null)
        {
            try { await documentStore.DeleteAsync(storageKey, CancellationToken.None); }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Could not remove deliverable content {StorageKey}; the row is gone.", storageKey);
            }
        }

        await audit.AnnounceAsync(RealtimeChannels.Digitization, "deliverable.deleted", row.Id.ToString(),
            $"Deliverable build {row.FileName} removed for {row.Barcode}");
        return Result<bool>.Ok(true);
    }

    /// <summary>
    /// QuestPDF composition: one page per sheet. The scanned sheet image fills the full area
    /// cleanly without any added headers, footers, or margins.
    /// Where OCR text exists it is laid down *under* the image — fully covered, so the output reads
    /// as a scan while the text stays selectable and searchable (§3.5's invisible text layer).
    /// `includeText: false` drops that layer when the available fonts cannot shape it.
    /// </summary>
    private static byte[] Compose(
        IReadOnlyList<(byte[] Bytes, string? Text, string Size)> sheets,
        bool includeText = true)
    {
        return Document.Create(container =>
        {
            foreach (var (sheet, _) in sheets.Select((s, i) => (s, i)))
            {
                container.Page(page =>
                {
                    page.Size(PageSize(sheet.Size));
                    page.Margin(0);

                    page.Content().Layers(layers =>
                    {
                        // The invisible layer first (behind), the image over it.
                        if (includeText && !string.IsNullOrWhiteSpace(sheet.Text))
                        {
                            layers.Layer().Text(sheet.Text.Trim().ReplaceLineEndings(" ")).FontSize(4);
                        }
                        layers.PrimaryLayer().Image(sheet.Bytes).FitArea();
                    });
                });
            }
        }).GeneratePdf();
    }

    /// <summary>The deliverable page matches the scanned sheet size (§1.2: A4/Legal, A3, A0/A1/A2).</summary>
    private static PageSize PageSize(string documentSize) => documentSize?.Trim().ToUpperInvariant() switch
    {
        "A3" => PageSizes.A3,
        "A2" => new PageSize(420, 594, Unit.Millimetre),
        "A1" => new PageSize(594, 841, Unit.Millimetre),
        "A0" => new PageSize(841, 1189, Unit.Millimetre),
        _ => PageSizes.A4,
    };

    private async Task TryDeleteAsync(string storageKey)
    {
        try { await documentStore.DeleteAsync(storageKey, CancellationToken.None); }
        catch (Exception ex) { logger.LogError(ex, "Could not clean up document key {StorageKey}.", storageKey); }
    }
}
