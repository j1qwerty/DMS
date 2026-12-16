using System.Buffers;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Http;
using RecordRoom.Api.Application;

namespace RecordRoom.Api.Application.Services;

public sealed record StoredDocument(
    string StorageKey,
    string OriginalFileName,
    string ContentType,
    long SizeBytes,
    string Sha256,
    /// <summary>Pages in the stored PDF, or null when it is an image or the count is unknown.</summary>
    int? PageCount = null,
    /// <summary>Horizontal resolution encoded in the image header; null for PDFs and unknown encodings.</summary>
    int? Dpi = null);
public sealed record PrivateDocumentContent(string FileName, string ContentType, long SizeBytes, string Sha256, Stream Stream);

public interface IPrivateDocumentStore
{
    long MaxUploadBytes { get; }
    /// <summary>The resolved directory all document bytes live under (logged at startup).</summary>
    string RootPath { get; }
    /// <summary>Checks that the configured private volume currently accepts a tiny write.</summary>
    bool ProbeWritable();
    /// <summary>Removes old, exclusively-available temporary upload writes. Published blobs are never candidates.</summary>
    int CleanupAbandonedPendingWrites();
    Task<Result<StoredDocument>> SaveAsync(IFormFile? upload, CancellationToken ct = default);
    /// <summary>Stores bytes the API itself produced (generated deliverables), under the same rules as uploads.</summary>
    Task<Result<StoredDocument>> SaveBytesAsync(byte[] bytes, string fileName, string contentType, CancellationToken ct = default);
    /// <summary>Stores or reuses a raster page for a durable Studio PDF import checkpoint.</summary>
    Task<Result<StoredDocument>> SaveImportedPdfPageAsync(
        Guid jobId, int pageIndex, byte[] bytes, string fileName, CancellationToken ct = default);
    Task<Stream?> OpenReadAsync(string storageKey, CancellationToken ct = default);
    Task DeleteAsync(string storageKey, CancellationToken ct = default);
    Task<string?> ReadOcrAsync(string storageKey, CancellationToken ct = default);
    Task SaveOcrAsync(string storageKey, string ocrJson, CancellationToken ct = default);
}

/// <summary>Private filesystem storage; generated keys mean uploaded names are never filesystem paths.</summary>
public sealed class PrivateDocumentStore : IPrivateDocumentStore
{
    /// <summary>
    /// 48 MiB. The reverse proxy in front of this API allows 50M, so this leaves
    /// headroom for the multipart envelope and keeps the rejection message coming
    /// from here rather than an opaque 413 from nginx.
    /// </summary>
    public const long DefaultMaxUploadBytes = 48L * 1024 * 1024;
    private static readonly TimeSpan AbandonedWriteAge = TimeSpan.FromHours(24);
    private readonly string _rootPath;
    private readonly ILogger<PrivateDocumentStore> _logger;
    public long MaxUploadBytes { get; }

    /// <summary>Returns the stable storage key for exactly one Studio import job and source page.</summary>
    public static string ImportedPdfPageStorageKey(Guid jobId, int pageIndex)
    {
        if (jobId == Guid.Empty || pageIndex < 1)
            throw new ArgumentOutOfRangeException(nameof(pageIndex), "A valid import job and source page are required.");
        var keyMaterial = System.Text.Encoding.UTF8.GetBytes($"{jobId:N}:{pageIndex}");
        return Convert.ToHexString(SHA256.HashData(keyMaterial).AsSpan(0, 16)).ToLowerInvariant() + ".png";
    }

    /// <summary>
    /// The resolved directory every document byte is written under. Logged at
    /// startup so the effective location (default, appsettings or
    /// <c>FileStorage__RootPath</c> override) is always visible in the console.
    /// </summary>
    public string RootPath => _rootPath;

    public bool ProbeWritable()
    {
        string? probePath = null;
        try
        {
            Directory.CreateDirectory(_rootPath);
            probePath = Path.Combine(_rootPath, $".recordroom-health-{Guid.NewGuid():N}.tmp");
            using (var probe = new FileStream(probePath, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                probe.WriteByte(0);
                probe.Flush(flushToDisk: true);
            }
            File.Delete(probePath);
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or NotSupportedException or ArgumentException)
        {
            if (probePath is not null) TryRemove(probePath);
            return false;
        }
    }

    public PrivateDocumentStore(
        IConfiguration configuration,
        IHostEnvironment environment,
        ILogger<PrivateDocumentStore> logger)
    {
        _logger = logger;
        var configuredRoot = configuration["FileStorage:RootPath"];
        _rootPath = string.IsNullOrWhiteSpace(configuredRoot)
            ? Path.Combine(environment.ContentRootPath, "App_Data", "documents")
            : Path.IsPathRooted(configuredRoot)
                ? Path.GetFullPath(configuredRoot)
                : Path.GetFullPath(Path.Combine(environment.ContentRootPath, configuredRoot));
        var configuredMax = configuration.GetValue<long?>("FileStorage:MaxUploadBytes") ?? DefaultMaxUploadBytes;
        MaxUploadBytes = Math.Clamp(configuredMax, 1L, DefaultMaxUploadBytes);
        CleanupAbandonedPendingWrites();
    }

    public async Task<Result<StoredDocument>> SaveAsync(IFormFile? upload, CancellationToken ct = default)
    {
        if (upload is null || upload.Length <= 0)
            return Result<StoredDocument>.Fail("Choose a non-empty PDF or image file.", "document");
        if (upload.Length > MaxUploadBytes)
            return Result<StoredDocument>.Fail($"Documents must be {MaxUploadBytes / (1024 * 1024)} MiB or smaller.", "document");

        var extension = Path.GetExtension(Path.GetFileName(upload.FileName)).ToLowerInvariant();
        var type = extension switch
        {
            ".pdf" => "application/pdf",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".png" => "image/png",
            ".gif" => "image/gif",
            _ => ""
        };
        if (type.Length == 0)
            return Result<StoredDocument>.Fail("Only PDF, JPG, JPEG, PNG and GIF documents are supported.", "document");
        if (!await HasValidSignatureAsync(upload, type, ct))
            return Result<StoredDocument>.Fail("The file content does not match a supported PDF or image format.", "document");

        var name = SafeFileName(upload.FileName, extension);
        var key = Guid.NewGuid().ToString("N") + extension;
        var path = GetPath(key);
        var pendingPath = Path.Combine(_rootPath, $".recordroom-write-{Guid.NewGuid():N}.tmp");
        Directory.CreateDirectory(_rootPath);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = ArrayPool<byte>.Shared.Rent(81920);
        long size = 0;
        try
        {
            await using (var input = upload.OpenReadStream())
            {
                await using (var output = new FileStream(pendingPath, FileMode.CreateNew, FileAccess.Write,
                    FileShare.None, 81920, FileOptions.Asynchronous | FileOptions.SequentialScan))
                {
                    while (true)
                    {
                        var read = await input.ReadAsync(buffer.AsMemory(0, buffer.Length), ct);
                        if (read == 0) break;
                        size += read;
                        if (size > MaxUploadBytes) throw new DocumentTooLargeException();
                        hash.AppendData(buffer.AsSpan(0, read));
                        await output.WriteAsync(buffer.AsMemory(0, read), ct);
                    }
                    await output.FlushAsync(ct);
                }
            }

            // The page tree can sit anywhere in the file, so it is read back from the
            // completed write rather than from a truncated header. The write handle is
            // closed first because Windows will not reopen the file while it is held.
            int? pageCount = null;
            int? dpi = null;
            await using (var written = new FileStream(pendingPath, FileMode.Open, FileAccess.Read, FileShare.Read,
                81920, FileOptions.Asynchronous | FileOptions.SequentialScan))
            {
                if (type == "application/pdf")
                {
                    pageCount = await PdfPageCounter.TryCountAsync(written, ct);
                }
                else
                {
                    // §3.2 quality gate input: the DPI the scanner wrote into the
                    // header. Only the head is needed; EXIF IFDs sit near the start.
                    var head = new byte[64 * 1024];
                    var read = await written.ReadAsync(head.AsMemory(), ct);
                    dpi = ImageDpi.Read(head.AsSpan(0, read), type);
                }
            }

            // Only publish a complete, hashed and inspected blob. A crash during
            // upload leaves a recognizable pending file instead of a valid-looking
            // storage key that readers could mistake for a complete document.
            File.Move(pendingPath, path);

            return Result<StoredDocument>.Ok(new StoredDocument(
                key, name, type, size, Convert.ToHexString(hash.GetHashAndReset()), pageCount, dpi));
        }
        catch (DocumentTooLargeException)
        {
            TryRemove(pendingPath);
            return Result<StoredDocument>.Fail($"Documents must be {MaxUploadBytes / (1024 * 1024)} MiB or smaller.", "document");
        }
        catch
        {
            TryRemove(pendingPath);
            throw;
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }

    public async Task<Result<StoredDocument>> SaveBytesAsync(
        byte[] bytes, string fileName, string contentType, CancellationToken ct = default)
    {
        if (bytes.Length == 0)
            return Result<StoredDocument>.Fail("Nothing to store.", "document");
        if (bytes.Length > MaxUploadBytes)
            return Result<StoredDocument>.Fail($"Documents must be {MaxUploadBytes / (1024 * 1024)} MiB or smaller.", "document");

        var extension = contentType switch
        {
            "application/pdf" => ".pdf",
            "image/jpeg" => ".jpg",
            "image/png" => ".png",
            _ => "",
        };
        if (extension.Length == 0)
            return Result<StoredDocument>.Fail("Only PDF, JPG and PNG documents are supported.", "document");

        var name = SafeFileName(fileName, extension);
        var key = Guid.NewGuid().ToString("N") + extension;
        var path = GetPath(key);
        var pendingPath = Path.Combine(_rootPath, $".recordroom-write-{Guid.NewGuid():N}.tmp");
        Directory.CreateDirectory(_rootPath);
        try
        {
            await File.WriteAllBytesAsync(pendingPath, bytes, ct);

            int? pageCount = null;
            if (contentType == "application/pdf")
            {
                await using var written = new FileStream(pendingPath, FileMode.Open, FileAccess.Read, FileShare.Read,
                    81920, FileOptions.Asynchronous | FileOptions.SequentialScan);
                pageCount = await PdfPageCounter.TryCountAsync(written, ct);
            }

            File.Move(pendingPath, path);

            return Result<StoredDocument>.Ok(new StoredDocument(
                key, name, contentType, bytes.Length,
                Convert.ToHexString(SHA256.HashData(bytes)), pageCount));
        }
        catch
        {
            TryRemove(pendingPath);
            throw;
        }
    }

    public async Task<Result<StoredDocument>> SaveImportedPdfPageAsync(
        Guid jobId, int pageIndex, byte[] bytes, string fileName, CancellationToken ct = default)
    {
        if (jobId == Guid.Empty || pageIndex < 1)
            return Result<StoredDocument>.Fail("A valid import job and source page are required.", "pageIndex");
        if (bytes.Length == 0)
            return Result<StoredDocument>.Fail("Nothing to store.", "document");
        if (bytes.Length > MaxUploadBytes)
            return Result<StoredDocument>.Fail($"Documents must be {MaxUploadBytes / (1024 * 1024)} MiB or smaller.", "document");

        var contentType = "image/png";
        var key = ImportedPdfPageStorageKey(jobId, pageIndex);
        var path = GetPath(key);
        var name = SafeFileName(fileName, ".png");
        var expectedHash = Convert.ToHexString(SHA256.HashData(bytes));
        Directory.CreateDirectory(_rootPath);

        if (File.Exists(path))
            return await ResolveExistingImportedPageAsync(path, bytes, name, contentType, expectedHash, ct);

        var pendingPath = Path.Combine(_rootPath, $".recordroom-write-{Guid.NewGuid():N}.tmp");
        try
        {
            await File.WriteAllBytesAsync(pendingPath, bytes, ct);
            try
            {
                // File.Move without overwrite makes publication atomic and prevents
                // a retry from changing content that a committed row already names.
                File.Move(pendingPath, path);
            }
            catch (IOException) when (File.Exists(path))
            {
                TryRemove(pendingPath);
                return await ResolveExistingImportedPageAsync(path, bytes, name, contentType, expectedHash, ct);
            }

            return Result<StoredDocument>.Ok(new StoredDocument(
                key, name, contentType, bytes.Length, expectedHash));
        }
        catch
        {
            TryRemove(pendingPath);
            throw;
        }
    }

    private static async Task<Result<StoredDocument>> ResolveExistingImportedPageAsync(
        string path, byte[] expectedBytes, string name, string contentType, string expectedHash,
        CancellationToken ct)
    {
        var existing = await File.ReadAllBytesAsync(path, ct);
        if (!existing.AsSpan().SequenceEqual(expectedBytes))
            return Result<StoredDocument>.Fail(
                "This import page key already contains different content; the page was not overwritten.", "document");
        var key = Path.GetFileName(path);
        return Result<StoredDocument>.Ok(new StoredDocument(
            key, name, contentType, existing.LongLength, expectedHash));
    }

    public Task<Stream?> OpenReadAsync(string storageKey, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        var path = GetPath(storageKey);
        // Let an in-flight OCR job or download finish after the version is deleted.
        Stream? stream = File.Exists(path)
            ? new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete, 81920,
                FileOptions.Asynchronous | FileOptions.SequentialScan)
            : null;
        return Task.FromResult(stream);
    }

    public Task DeleteAsync(string storageKey, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        File.Delete(GetPath(storageKey));
        TryRemove(GetOcrPath(storageKey));
        return Task.CompletedTask;
    }

    public async Task<string?> ReadOcrAsync(string storageKey, CancellationToken ct = default)
    {
        var path = GetOcrPath(storageKey);
        if (!File.Exists(path)) return null;
        return await File.ReadAllTextAsync(path, System.Text.Encoding.UTF8, ct);
    }

    public async Task SaveOcrAsync(string storageKey, string ocrJson, CancellationToken ct = default)
    {
        var path = GetOcrPath(storageKey);
        await File.WriteAllTextAsync(path, ocrJson, System.Text.Encoding.UTF8, ct);
    }

    private string GetOcrPath(string key)
    {
        var id = Path.GetFileNameWithoutExtension(key);
        if (!Guid.TryParseExact(id, "N", out _))
            throw new ArgumentException("Invalid private document storage key.", nameof(key));
        return Path.Combine(_rootPath, id + ".ocr.json");
    }

    private string GetPath(string key)
    {
        var ext = Path.GetExtension(key);
        var id = Path.GetFileNameWithoutExtension(key);
        if (ext is not (".pdf" or ".jpg" or ".jpeg" or ".png" or ".gif") || !Guid.TryParseExact(id, "N", out _))
            throw new ArgumentException("Invalid private document storage key.", nameof(key));
        return Path.Combine(_rootPath, key);
    }

    public int CleanupAbandonedPendingWrites()
    {
        if (!Directory.Exists(_rootPath)) return 0;

        var cutoffUtc = DateTime.UtcNow - AbandonedWriteAge;
        IEnumerable<string> pendingFiles;
        try
        {
            pendingFiles = Directory.EnumerateFiles(_rootPath, ".recordroom-write-*.tmp", SearchOption.TopDirectoryOnly).ToArray();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger.LogWarning(ex, "Could not enumerate abandoned document writes under {RootPath}.", _rootPath);
            return 0;
        }

        var removed = 0;
        foreach (var path in pendingFiles)
        {
            var name = Path.GetFileName(path);
            const string prefix = ".recordroom-write-";
            const string suffix = ".tmp";
            if (!name.StartsWith(prefix, StringComparison.Ordinal) || !name.EndsWith(suffix, StringComparison.Ordinal)) continue;

            var id = name[prefix.Length..^suffix.Length];
            if (!Guid.TryParseExact(id, "N", out _)) continue;

            try
            {
                if (File.GetLastWriteTimeUtc(path) > cutoffUtc) continue;

                // Writers hold this file exclusively. Do not remove a pending
                // write that still belongs to a live upload in another process.
                using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    if (File.GetLastWriteTimeUtc(path) > cutoffUtc) continue;
                }

                File.Delete(path);
                removed++;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // A concurrent writer or restricted volume is retried on the
                // next sweep; cleanup must not block API startup.
                _logger.LogWarning(ex, "Could not remove abandoned document write {PendingPath}.", path);
            }
        }

        IEnumerable<string> pendingOcrFiles;
        try
        {
            pendingOcrFiles = Directory.EnumerateFiles(
                _rootPath, ".recordroom-ocr-*.pdf", SearchOption.TopDirectoryOnly).ToArray();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            _logger.LogWarning(ex, "Could not enumerate abandoned OCR files under {RootPath}.", _rootPath);
            return removed;
        }

        foreach (var path in pendingOcrFiles)
        {
            var name = Path.GetFileName(path);
            const string prefix = ".recordroom-ocr-";
            const string suffix = ".pdf";
            if (!name.StartsWith(prefix, StringComparison.Ordinal) || !name.EndsWith(suffix, StringComparison.Ordinal)) continue;

            var id = name[prefix.Length..^suffix.Length];
            if (!Guid.TryParseExact(id, "N", out _)) continue;

            try
            {
                if (File.GetLastWriteTimeUtc(path) > cutoffUtc) continue;

                // OCR jobs hold the PDFium source open while a document is active.
                // The exclusive open protects those files from a concurrent sweep.
                using (new FileStream(path, FileMode.Open, FileAccess.ReadWrite, FileShare.None))
                {
                    if (File.GetLastWriteTimeUtc(path) > cutoffUtc) continue;
                }

                File.Delete(path);
                removed++;
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                _logger.LogWarning(ex, "Could not remove abandoned OCR file {PendingPath}.", path);
            }
        }

        return removed;
    }

    private static string SafeFileName(string? supplied, string extension)
    {
        var name = Path.GetFileName(supplied ?? "");
        name = new string(name.Where(ch => !char.IsControl(ch) && ch is not '\\' and not '/').ToArray()).Trim();
        if (string.IsNullOrWhiteSpace(name)) name = "scan" + extension;
        return name.Length <= 255 ? name : name[..(255 - extension.Length)] + extension;
    }

    private static async Task<bool> HasValidSignatureAsync(IFormFile upload, string type, CancellationToken ct)
    {
        await using var stream = upload.OpenReadStream();
        var prefix = new byte[8];
        var count = await stream.ReadAsync(prefix.AsMemory(), ct);
        return type switch
        {
            "application/pdf" => count >= 5 && prefix.AsSpan(0, 5).SequenceEqual("%PDF-"u8),
            "image/jpeg" => count >= 3 && prefix[0] == 0xFF && prefix[1] == 0xD8 && prefix[2] == 0xFF,
            "image/png" => count >= 8 && prefix.AsSpan(0, 8).SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A }),
            "image/gif" => count >= 6 && (prefix.AsSpan(0, 6).SequenceEqual("GIF87a"u8) || prefix.AsSpan(0, 6).SequenceEqual("GIF89a"u8)),
            _ => false
        };
    }

    private static void TryRemove(string path)
    {
        try { File.Delete(path); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    private sealed class DocumentTooLargeException : Exception { }
}
