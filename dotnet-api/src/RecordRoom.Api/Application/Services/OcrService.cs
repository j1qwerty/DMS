using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Ocr;
using RecordRoom.Api.Infrastructure.Auth;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// OCR as a stored, re-runnable step. Uploads queue background extraction.
/// This service handles the explicit re-run, with an audit row
/// each time so the trail says whose text the register is searching.
/// </summary>
public interface IOcrService
{
    /// <summary>Reads a stored blob and extracts its text with the selected engine.</summary>
    Task<OcrExtraction> ExtractAsync(string storageKey, string contentType, CancellationToken ct = default);

    /// <summary>Re-runs OCR for one scan page and stores the result.</summary>
    Task<Result<ScanOcrDto>> RunAsync(long scanId, CancellationToken ct = default);
}

public sealed class OcrService(
    AppDbContext db,
    IAuditWriter audit,
    ICurrentUserAccessor current,
    IPrivateDocumentStore documentStore,
    OcrTextExtractor extractor) : IOcrService
{
    public async Task<OcrExtraction> ExtractAsync(string storageKey, string contentType, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(storageKey)) return new OcrExtraction("", "none");
        await using var stream = await documentStore.OpenReadAsync(storageKey, ct);
        if (stream is null) return new OcrExtraction("", "none");

        var bytes = await OcrTextExtractor.ReadBoundedInputAsync(stream, ct);
        return await extractor.ExtractAsync(bytes, contentType, ct);
    }

    public async Task<Result<ScanOcrDto>> RunAsync(long scanId, CancellationToken ct = default)
    {
        var page = await db.ScanPages.FirstOrDefaultAsync(p => p.Id == scanId, ct);
        if (page is null) return Result<ScanOcrDto>.Fail("Scan page not found.", "scanId");
        var fileId = await db.Files.AsNoTracking().Where(file => file.Barcode == page.Barcode)
            .Select(file => (int?)file.Id).FirstOrDefaultAsync(ct);
        if (fileId is null) return Result<ScanOcrDto>.Fail("File not found.", "fileId");
        if (page.Status is PageStatus.Approved or PageStatus.Active)
            return Result<ScanOcrDto>.Fail("Approved scan text cannot be changed.", "expectedSourceRevision");
        if (HasProtectedText(page))
            return Result<ScanOcrDto>.Fail(
                "Existing manual or legacy OCR text is protected. Review and explicitly save a correction before replacing it.",
                "expectedTextRevision");
        var sourceStorageKey = string.IsNullOrWhiteSpace(page.ProcessedStorageKey)
            ? page.StorageKey
            : page.ProcessedStorageKey;
        if (string.IsNullOrWhiteSpace(sourceStorageKey))
            return Result<ScanOcrDto>.Fail("This page has no stored scan to read.", "document");

        var originalText = page.OcrText;
        var originalStorageKey = page.StorageKey;
        var originalProcessedStorageKey = page.ProcessedStorageKey;
        var originalVersion = page.Version;
        var originalOcrRevision = page.OcrRevision;
        OcrExtraction extraction;
        string? failure = null;
        try
        {
            await using var stream = await documentStore.OpenReadAsync(sourceStorageKey, ct);
            if (stream is null)
                return Result<ScanOcrDto>.Fail("The selected scan could not be opened.", "document");
            var bytes = await OcrTextExtractor.ReadBoundedInputAsync(stream, ct);
            var sourceIsProcessed = sourceStorageKey == page.ProcessedStorageKey;
            extraction = await extractor.ExtractAsync(
                bytes,
                sourceIsProcessed ? "image/png" : page.ContentType ?? "application/octet-stream",
                ct,
                sourceIsProcessed ? null : page.PageIndex);
        }
        catch (OcrEngineException ex)
        {
            extraction = new OcrExtraction("", "none");
            failure = ex.Message;
        }
        catch (OcrResourceLimitException ex)
        {
            extraction = new OcrExtraction("", "none");
            failure = ex.Message;
        }

        await using var transaction = await ScanRevision.BeginSourceWriteAsync(db, ct);
        if (!await ScanRevision.LockWorkspaceAndSourceAsync(db, fileId.Value, scanId, ct))
        {
            await transaction.RollbackAsync(ct);
            return Result<ScanOcrDto>.Fail(
                "The workspace or scan is being updated. Reload before requesting OCR.", "expectedSourceRevision");
        }
        await db.Entry(page).ReloadAsync(ct);
        if (db.Entry(page).State == EntityState.Detached)
            return Result<ScanOcrDto>.Fail("Scan page not found.", "scanId");
        if (page.Status is PageStatus.Approved or PageStatus.Active)
            return Result<ScanOcrDto>.Fail("Approved scan text cannot be changed.", "expectedSourceRevision");
        if (page.StorageKey != originalStorageKey || page.ProcessedStorageKey != originalProcessedStorageKey
            || page.Version != originalVersion)
            return Result<ScanOcrDto>.Fail(
                "The scan changed during recognition. The current scan was kept.", "expectedSourceRevision");
        if (page.OcrRevision != originalOcrRevision || (extraction.Found && page.OcrText != originalText))
            return Result<ScanOcrDto>.Fail("OCR text changed during recognition. The current text was kept.", "expectedTextRevision");
        if (HasProtectedText(page))
            return Result<ScanOcrDto>.Fail(
                "Existing manual or legacy OCR text is protected. The current text was kept.",
                "expectedTextRevision");

        var before = string.IsNullOrWhiteSpace(page.OcrText) ? "no text" : $"{page.OcrText.Length} characters";
        if (extraction.Found && !string.Equals(page.OcrText, extraction.Text, StringComparison.Ordinal))
        {
            page.OcrText = extraction.Text;
            page.OcrRevision++;
            page.OcrTextSource = "machine";
        }
        if (page.Status == PageStatus.Processing && failure is null)
        {
            var activeSibling = await db.ScanPages.AnyAsync(p =>
                p.Barcode == page.Barcode && p.PageNo == page.PageNo &&
                p.Id != page.Id && p.Status == PageStatus.Active, ct);
            page.Status = activeSibling ? PageStatus.Duplicate : PageStatus.PendingReview;
        }

        var actor = current.User?.DisplayName ?? current.UserName;
        await audit.LogAsync(
            db, AuditAction.Update, "FileScanPage", page.Id.ToString(), before,
            failure is not null ? "OCR failed; saved text kept" :
                extraction.Found ? $"{extraction.Text.Length} characters via {extraction.Method}" : "no text found; saved text kept",
            $"OCR re-run for page {page.PageNo} of {page.Barcode} by {actor}: {extraction.Method}.", ct);
        try
        {
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            return Result<ScanOcrDto>.Fail(
                "OCR text changed during recognition. The current text was kept.", "expectedTextRevision");
        }
        await audit.AnnounceAsync(RealtimeChannels.Digitization, "page.processed", page.Id.ToString(),
            $"OCR updated for page {page.PageNo} of {page.Barcode}");
        if (failure is not null) return Result<ScanOcrDto>.Fail(failure, "ocr");

        return Result<ScanOcrDto>.Ok(new ScanOcrDto(
            page.Id, page.Barcode, page.PageNo, page.Version,
            extraction.Text, extraction.Method, DateTime.UtcNow));
    }

    private static bool HasProtectedText(FileScanPage page) =>
        page.OcrTextSource == "manual"
        || (page.OcrTextSource == "legacy_unknown" && !string.IsNullOrWhiteSpace(page.OcrText));
}
