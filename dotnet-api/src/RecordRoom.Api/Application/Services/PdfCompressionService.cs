using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Imaging;

namespace RecordRoom.Api.Application.Services;

public sealed record PdfCompressionInput(string Level, string? Remarks = null);

public interface IPdfCompressionService
{
    Task<Result<DocumentDerivativeDto>> CompressDocumentAsync(
        int fileId, long documentId, PdfCompressionInput input, CancellationToken ct = default);
    Task<Result<DocumentDerivativeDto>> CompressDerivativeAsync(
        long derivativeId, PdfCompressionInput input, CancellationToken ct = default);
}

public sealed class PdfCompressionService(
    AppDbContext db,
    IPrivateDocumentStore documentStore,
    IAuditWriter audit,
    ICurrentUserAccessor current,
    ILogger<PdfCompressionService> logger) : IPdfCompressionService
{
    private static readonly JsonSerializerOptions ProvenanceJsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<Result<DocumentDerivativeDto>> CompressDocumentAsync(
        int fileId, long documentId, PdfCompressionInput input, CancellationToken ct = default)
    {
        var source = await db.FileDocuments.AsNoTracking()
            .FirstOrDefaultAsync(document => document.Id == documentId && document.RecordFileId == fileId, ct);
        if (source is null)
            return Result<DocumentDerivativeDto>.Fail("Document not found for this file.", "documentId");
        if (source.ContentType != "application/pdf")
            return Result<DocumentDerivativeDto>.Fail("Only stored PDF documents can be compressed.", "documentId");

        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(row => row.Id == fileId, ct);
        if (file is null)
            return Result<DocumentDerivativeDto>.Fail("File not found.", "fileId");

        await using var stream = await documentStore.OpenReadAsync(source.StorageKey, ct);
        if (stream is null)
            return Result<DocumentDerivativeDto>.Fail("The source document could not be opened.", "documentId");
        byte[] bytes;
        try
        {
            bytes = await ReadBytesAsync(stream, documentStore.MaxUploadBytes, ct);
        }
        catch (SourceDocumentTooLargeException)
        {
            return SourceTooLargeResult("documentId");
        }
        var sourceHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant();
        if (!string.IsNullOrWhiteSpace(source.Sha256)
            && !string.Equals(sourceHash, source.Sha256, StringComparison.OrdinalIgnoreCase))
            return Result<DocumentDerivativeDto>.Fail(
                "The source document checksum changed; reload the source before compression.", "documentId");
        var savedText = await RecordFileDocumentsService.ReadSavedOcrAsync(source, documentStore, logger, ct);
        return await CompressAsync(file, source.OriginalFileName, bytes.LongLength, source.PageCount,
            bytes, input, savedText, $"document {source.Id} v{source.Version}",
            "attachment", source.Id, source.Version, sourceHash, source.OcrRevision,
            "original", null, null, ct);
    }

    public async Task<Result<DocumentDerivativeDto>> CompressDerivativeAsync(
        long derivativeId, PdfCompressionInput input, CancellationToken ct = default)
    {
        var source = await db.Derivatives.AsNoTracking()
            .FirstOrDefaultAsync(derivative => derivative.Id == derivativeId, ct);
        if (source is null)
            return Result<DocumentDerivativeDto>.Fail("Deliverable not found.", "derivativeId");
        if (source.ContentType != "application/pdf")
            return Result<DocumentDerivativeDto>.Fail("Only stored PDF documents can be compressed.", "derivativeId");

        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(row => row.Barcode == source.Barcode, ct);
        if (file is null)
            return Result<DocumentDerivativeDto>.Fail("The source file no longer exists.", "derivativeId");

        if (string.IsNullOrWhiteSpace(source.StorageKey))
            return Result<DocumentDerivativeDto>.Fail("The source document has no stored content.", "derivativeId");
        await using var stream = await documentStore.OpenReadAsync(source.StorageKey, ct);
        if (stream is null)
            return Result<DocumentDerivativeDto>.Fail("The source document could not be opened.", "derivativeId");
        byte[] bytes;
        try
        {
            bytes = await ReadBytesAsync(stream, documentStore.MaxUploadBytes, ct);
        }
        catch (SourceDocumentTooLargeException)
        {
            return SourceTooLargeResult("derivativeId");
        }
        var sourceHash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(bytes)).ToLowerInvariant();
        if (!string.IsNullOrWhiteSpace(source.Sha256)
            && !string.Equals(sourceHash, source.Sha256, StringComparison.OrdinalIgnoreCase))
            return Result<DocumentDerivativeDto>.Fail(
                "The source PDF checksum changed; reload the source before compression.", "derivativeId");
        return await CompressAsync(file, source.FileName, bytes.LongLength,
            source.PageCount, bytes, input, null, $"derivative {source.Id}",
            "derivative", source.Id, null, sourceHash, null, "pdf", source.Id,
            ScanStudioService.ReadProvenance(source.SourceLineageJson), ct);
    }

    private async Task<Result<DocumentDerivativeDto>> CompressAsync(
        RecordFile file,
        string sourceName,
        long sourceSize,
        int? sourcePageCount,
        byte[] sourceBytes,
        PdfCompressionInput input,
        IReadOnlyDictionary<int, string>? savedText,
        string sourceVersion,
        string sourceKind,
        long sourceId,
        int? sourceVersionNumber,
        string? sourceSha256,
        int? sourceOcrRevision,
        string sourceVariant,
        long? parentDerivativeId,
        PdfDerivativeProvenanceDto? inheritedProvenance,
        CancellationToken ct)
    {
        if (sourceSize <= 0)
            return Result<DocumentDerivativeDto>.Fail("The source document is empty.", "document");
        var level = input.Level?.Trim().ToLowerInvariant() ?? string.Empty;
        var remarks = input.Remarks?.Trim() ?? string.Empty;
        if (remarks.Length > 500)
            return Result<DocumentDerivativeDto>.Fail("Remarks must be 500 characters or fewer.", "remarks");
        var compressed = PdfCompressionPipeline.Compress(sourceBytes, level, savedText, ct);
        if (!compressed.IsSuccess) return Result<DocumentDerivativeDto>.Fail(compressed.Errors);
        if (sourcePageCount is > 0 && compressed.Value.PageCount != sourcePageCount)
            return Result<DocumentDerivativeDto>.Fail(
                "The compressed copy did not preserve the source page count.", "document");
        if (compressed.Value.Bytes.LongLength >= sourceSize)
            return Result<DocumentDerivativeDto>.Fail(
                "Compression would not shrink this file; nothing was saved.", "level");

        var savedPercent = (int)Math.Round((1d - (double)compressed.Value.Bytes.LongLength / sourceSize) * 100);
        var existingNames = await db.Derivatives.AsNoTracking()
            .Where(row => row.Barcode == file.Barcode)
            .Select(row => row.FileName)
            .ToListAsync(ct);
        existingNames.AddRange(await db.FileDocuments.AsNoTracking()
            .Where(row => row.RecordFileId == file.Id)
            .Select(row => row.OriginalFileName)
            .ToListAsync(ct));
        var name = NextCompressionName(sourceName, existingNames);
        var stored = await documentStore.SaveBytesAsync(compressed.Value.Bytes, name, "application/pdf", ct);
        if (!stored.IsSuccess) return Result<DocumentDerivativeDto>.Fail(stored.Errors);

        var derivative = new DocumentDerivative
        {
            Barcode = file.Barcode,
            Kind = "Pdf",
            FileName = stored.Value.OriginalFileName,
            StorageKey = stored.Value.StorageKey,
            ContentType = stored.Value.ContentType,
            SizeBytes = stored.Value.SizeBytes,
            Sha256 = stored.Value.Sha256,
            PageCount = compressed.Value.PageCount,
            SourceVersions = $"compressed from {sourceVersion} ({level})",
            IncludesOcrText = compressed.Value.IncludesText,
            SourceLineageJson = JsonSerializer.Serialize(new PdfDerivativeProvenanceDto(
                1,
                "compression",
                sourceKind,
                sourceId,
                sourceVersionNumber,
                sourceSha256,
                sourceOcrRevision,
                sourceVariant,
                parentDerivativeId,
                compressed.Value.Pages.Select(page =>
                {
                    var origin = inheritedProvenance?.Pages
                        .FirstOrDefault(item => item.OutputPage == page.OutputPage);
                    return new PdfPageProvenanceDto(
                        page.OutputPage,
                        origin?.ScanId,
                        origin?.ScanPageNo,
                        origin?.ScanVersion,
                        origin?.SourceVariant,
                        origin?.SourceSha256,
                        origin?.SourceSettings,
                        origin?.OcrRevision ?? sourceOcrRevision,
                        page.TextSource,
                        page.TextOutcome);
                }).ToArray()), ProvenanceJsonOptions),
            TextLayerOutcome = compressed.Value.TextLayerOutcome,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = current.User?.DisplayName ?? current.UserName,
            CompressedFrom = sourceName,
            CompressionLevel = level,
            SavedPercent = savedPercent,
            Status = "Pending approval",
            ReviewNote = remarks.Length == 0 ? null : remarks,
        };
        db.Derivatives.Add(derivative);
        var summary = $"Compressed {sourceName} into {derivative.FileName} at {level} ({savedPercent}% smaller)";
        if (remarks.Length > 0) summary += $"; {remarks}";
        if (summary.Length > 500) summary = summary[..497] + "...";
        await audit.LogAsync(db, AuditAction.Create, "DocumentDerivative", "pending", "—",
            $"{derivative.FileName}; {savedPercent}% smaller",
            summary, ct);
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch
        {
            await documentStore.DeleteAsync(stored.Value.StorageKey, CancellationToken.None);
            throw;
        }

        await audit.AnnounceAsync(RealtimeChannels.Digitization, "document.compressed", derivative.Id.ToString(),
            $"{derivative.FileName}: {savedPercent}% smaller");
        return Result<DocumentDerivativeDto>.Ok(ScanStudioService.ToDto(derivative, file));
    }

    private async Task<byte[]> ReadBytesAsync(Stream stream, long maxBytes, CancellationToken ct)
    {
        using var memory = new MemoryStream();
        var buffer = new byte[81920];
        while (true)
        {
            var remaining = maxBytes - memory.Length;
            var readLength = (int)Math.Min(buffer.Length, remaining + 1);
            var read = await stream.ReadAsync(buffer.AsMemory(0, readLength), ct);
            if (read == 0) break;
            if (read > remaining) throw new SourceDocumentTooLargeException();
            await memory.WriteAsync(buffer.AsMemory(0, read), ct);
        }
        return memory.ToArray();
    }

    private Result<DocumentDerivativeDto> SourceTooLargeResult(string field) =>
        Result<DocumentDerivativeDto>.Fail(
            $"The source PDF exceeds the compression limit of {documentStore.MaxUploadBytes} bytes; no derivative was created.",
            field);

    private sealed class SourceDocumentTooLargeException : Exception { }

    private static string NextCompressionName(string sourceName, IReadOnlyCollection<string> existingNames)
    {
        var baseName = Path.GetFileNameWithoutExtension(Path.GetFileName(sourceName));
        baseName = System.Text.RegularExpressions.Regex.Replace(
            baseName, @"_compressed(?:-\d+)?$", string.Empty,
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        var used = existingNames.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var candidate = $"{baseName}_compressed.pdf";
        var suffix = 2;
        while (used.Contains(candidate)) candidate = $"{baseName}_compressed-{suffix++}.pdf";
        return candidate;
    }

}
