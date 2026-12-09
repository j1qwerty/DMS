using Docnet.Core;
using System.Buffers;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using OpenCvSharp;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Imaging;

namespace RecordRoom.Api.Infrastructure.Ocr;

/// <summary>What a pass produced, and how — surfaced in the UI so the reader knows what they are looking at.</summary>
public sealed record OcrExtraction(string Text, string Method)
{
    public bool Found => !string.IsNullOrWhiteSpace(Text);
}

internal sealed class TemporaryOcrInput(string path, long length, string sha256) : IAsyncDisposable
{
    public string Path { get; } = path;
    public long Length { get; } = length;
    public string Sha256 { get; } = sha256;

    public ValueTask DisposeAsync()
    {
        try { File.Delete(Path); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return ValueTask.CompletedTask;
    }
}

/// <summary>
/// Renders PDFs with PDFium and reads each image with the selected OCR engine.
/// </summary>
public sealed class OcrTextExtractor(
    IOcrEngineSelector engines,
    IConfiguration configuration,
    ILogger<OcrTextExtractor> logger)
{
    /// <summary>OCR render size for an A4 page — about 200 DPI, the project's own scan floor.</summary>
    private const int RenderWidth = 1654;
    private const int RenderHeight = 2339;
    private const int DefaultMaxPdfPages = 10;
    private const int HardMaxPdfPages = 100;
    internal const long MaxInputBytes = 48L * 1024 * 1024;
    private const long MaxImagePixels = 25_000_000;
    private const int HardMaxProcessingSeconds = 600;

    /// <summary>
    /// Bound on how many PDF pages one pass will rasterize; a scan row is
    /// normally one page. Configurable via <c>Ocr:MaxPdfPages</c> because the
    /// right ceiling depends on the hardware — each page is a tesseract run.
    /// </summary>
    private int MaxPdfPages => Math.Clamp(configuration.GetValue("Ocr:MaxPdfPages", DefaultMaxPdfPages), 1, HardMaxPdfPages);

    /// <summary>One cancellation budget covers rasterization and OCR provider calls.</summary>
    private int MaxProcessingSeconds => Math.Clamp(configuration.GetValue("Ocr:MaxProcessingSeconds", 120), 5, HardMaxProcessingSeconds);

    private bool Enabled => configuration.GetValue("Ocr:Enabled", true);

    /// <summary>Reads at most the OCR byte budget plus one detection byte from a stored source.</summary>
    internal static async Task<byte[]> ReadBoundedInputAsync(Stream stream, CancellationToken ct)
    {
        using var memory = new MemoryStream();
        var buffer = ArrayPool<byte>.Shared.Rent(81920);
        try
        {
            long total = 0;
            while (true)
            {
                var remaining = MaxInputBytes - total;
                var read = await stream.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining + 1)), ct);
                if (read == 0) break;
                if (read > remaining)
                    throw new OcrResourceLimitException(
                        $"OCR input exceeds the {MaxInputBytes / (1024 * 1024)} MiB processing limit.");
                await memory.WriteAsync(buffer.AsMemory(0, read), ct);
                total += read;
            }

            return memory.ToArray();
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }

    /// <summary>Copies a bounded source to disk so PDFium can open it without retaining source bytes in memory.</summary>
    internal static async Task<TemporaryOcrInput> CopyBoundedInputToTempFileAsync(
        Stream stream, string privateRootPath, CancellationToken ct)
    {
        Directory.CreateDirectory(privateRootPath);
        var path = Path.Combine(privateRootPath, $".recordroom-ocr-{Guid.NewGuid():N}.pdf");
        var buffer = ArrayPool<byte>.Shared.Rent(81920);
        using var hash = System.Security.Cryptography.IncrementalHash.CreateHash(
            System.Security.Cryptography.HashAlgorithmName.SHA256);
        long total = 0;
        try
        {
            await using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                81920, FileOptions.Asynchronous | FileOptions.SequentialScan))
            {
                while (true)
                {
                    var remaining = MaxInputBytes - total;
                    var read = await stream.ReadAsync(buffer.AsMemory(0, (int)Math.Min(buffer.Length, remaining + 1)), ct);
                    if (read == 0) break;
                    if (read > remaining)
                        throw new OcrResourceLimitException(
                            $"OCR input exceeds the {MaxInputBytes / (1024 * 1024)} MiB processing limit.");
                    hash.AppendData(buffer.AsSpan(0, read));
                    await output.WriteAsync(buffer.AsMemory(0, read), ct);
                    total += read;
                }
                await output.FlushAsync(ct);
            }

            return new TemporaryOcrInput(path, total, Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant());
        }
        catch
        {
            try { File.Delete(path); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            throw;
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buffer);
        }
    }

    public async Task<OcrExtraction> ExtractAsync(
        byte[] blob, string contentType, CancellationToken ct = default, int? pageIndex = null,
        string? engineName = null, string? languages = null)
    {
        var callerCancellation = ct;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(MaxProcessingSeconds));
        ct = timeout.Token;
        if (!Enabled) throw new OcrEngineDisabledException("OCR is disabled by configuration.");
        if (blob.Length == 0) throw new OcrFormatException("OCR input is empty.");
        if (blob.LongLength > MaxInputBytes)
            throw new OcrResourceLimitException($"OCR input exceeds the {MaxInputBytes / (1024 * 1024)} MiB processing limit.");
        EnsureImagePixelLimit(blob, contentType);
        if (contentType != "application/pdf" && !contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            throw new OcrFormatException("OCR supports PDF and image input only.");
        var engine = engineName is null
            ? await engines.GetAsync(ct)
            : await engines.GetAsync(engineName, ct);

        if (!engine.Describe().Available)
            throw new OcrEngineException(engine.Describe().Note);

        if (contentType == "application/pdf")
        {
            var texts = new List<string>();
            var pages = RenderPdfPages(blob, pageIndex);
            if (pages.Count == 0) throw new OcrFormatException("The PDF contains no readable pages.");
            foreach (var png in pages)
            {
                ThrowIfProcessingTimedOut(timeout, callerCancellation, engine.Name);
                var text = await RunEngineAsync(
                    token => engine.RunAsync(png, languages ?? engine.Languages, token),
                    callerCancellation, timeout, engine.Name);
                if (text is null) throw new OcrEngineException($"{engine.Name} returned no result for a PDF page.");
                if (!string.IsNullOrWhiteSpace(text)) texts.Add(text.Trim());
            }
            return new OcrExtraction(string.Join("\n\n", texts), $"{engine.Name} {engine.Languages}");
        }

        if (engine.IsAvailable || engine.Name == OcrEngineNames.Paddle)
        {
            var text = await RunEngineAsync(
                token => engine.RunAsync(blob, languages ?? engine.Languages, token),
                callerCancellation, timeout, engine.Name);
            if (text is null) throw new OcrEngineException($"{engine.Name} returned no result for the image.");
            return new OcrExtraction(text, $"{engine.Name} {engine.Languages}");
        }

        throw new OcrEngineException(engine.Describe().Note);
    }

    internal async Task<(Dictionary<int, string> Pages, Exception? Error)> ExtractPagesAsync(
        byte[] blob, string contentType, CancellationToken ct = default,
        IReadOnlyDictionary<int, string>? saved = null,
        Func<int, string, CancellationToken, Task>? savePage = null,
        int resumeAfterPage = 0,
        IReadOnlyCollection<int>? completedPages = null,
        Func<int, string?, string, string?, CancellationToken, Task>? recordPageOutcome = null,
        string? engineName = null,
        string? languages = null,
        string? pdfPath = null,
        long? pdfLength = null)
    {
        var result = new Dictionary<int, string>();
        if (!Enabled) return (result, new OcrEngineDisabledException("OCR is disabled by configuration."));
        if (blob.Length == 0 && pdfPath is null) return (result, new OcrFormatException("OCR input is empty."));
        if (blob.LongLength > MaxInputBytes || (pdfLength is { } length && length > MaxInputBytes))
            return (result, new OcrResourceLimitException($"OCR input exceeds the {MaxInputBytes / (1024 * 1024)} MiB processing limit."));
        try
        {
            if (pdfPath is null) EnsureImagePixelLimit(blob, contentType);
            if (contentType != "application/pdf" && !contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
                throw new OcrFormatException("OCR supports PDF and image input only.");
        }
        catch (OcrResourceLimitException ex) { return (result, ex); }
        catch (OcrFormatException ex) { return (result, ex); }

        var callerCancellation = ct;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(MaxProcessingSeconds));
        ct = timeout.Token;

        try
        {
            var engine = engineName is null
                ? await engines.GetAsync(ct)
                : await engines.GetAsync(engineName, ct);
            var selectedLanguages = languages ?? engine.Languages;
            if (contentType == "application/pdf")
            {
                var pageCount = pdfPath is null ? GetPdfPageCount(blob) : GetPdfPageCount(pdfPath);
                if (pageCount == 0) throw new OcrFormatException("The PDF contains no pages.");
                var pages = pdfPath is null
                    ? RasterizePdf(blob, MaxPdfPages, page =>
                    completedPages?.Contains(page)
                        ?? (page <= resumeAfterPage || saved?.ContainsKey(page) == true))
                    : RasterizePdf(pdfPath, MaxPdfPages, page =>
                    completedPages?.Contains(page)
                        ?? (page <= resumeAfterPage || saved?.ContainsKey(page) == true));
                foreach (var (pageNo, image) in pages)
                {
                    ThrowIfProcessingTimedOut(timeout, callerCancellation, engine.Name);
                    await ReadAndRecordPageAsync(pageNo, image);
                }
            }
            else if (contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)
                && !(completedPages?.Contains(1)
                    ?? (resumeAfterPage > 0 || saved?.ContainsKey(1) == true)))
            {
                await ReadAndRecordPageAsync(1, blob);
            }

            async Task ReadAndRecordPageAsync(int page, byte[] image)
            {
                if (!engine.Describe().Available)
                    throw new OcrEngineException(engine.Describe().Note);
                string? rawText;
                try
                {
                    rawText = await RunEngineAsync(
                        token => engine.RunAsync(image, selectedLanguages, token),
                        callerCancellation, timeout, engine.Name);
                    if (rawText is null)
                        throw new OcrEngineException($"{engine.Name} returned no result for page {page}.");
                }
                catch (OcrEngineTimeoutException) { throw; }
                catch (OcrEngineDisabledException) { throw; }
                catch (OcrFormatException) { throw; }
                catch (OcrResourceLimitException) { throw; }
                catch (OperationCanceledException) { throw; }
                catch (OcrEngineException) when (!engine.Describe().Available) { throw; }
                catch (Exception ex) when (recordPageOutcome is not null && IsRecoverablePageFailure(ex))
                {
                    await recordPageOutcome(page, null, "failure", ClassifyPageFailure(ex), ct);
                    return;
                }
                var text = rawText.Trim();
                if (savePage is not null) await savePage(page, text, ct);
                if (recordPageOutcome is not null)
                    await recordPageOutcome(page, text, string.IsNullOrWhiteSpace(text) ? "blank" : "success", null, ct);
                result[page] = text;
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return (result, ex);
        }
        catch (OperationCanceledException ex) when (!callerCancellation.IsCancellationRequested && timeout.IsCancellationRequested)
        {
            return (result, new OcrEngineTimeoutException("OCR exceeded its configured processing time limit.", ex));
        }

        return (result, null);
    }

    private static string ClassifyPageFailure(Exception exception) => exception switch
    {
        OcrEngineException => "engine_page_failed",
        IOException => "page_read_failed",
        _ => "page_processing_failed",
    };

    private static bool IsRecoverablePageFailure(Exception exception) => exception is
        OcrEngineException or IOException or InvalidOperationException;

    private static async Task<string?> RunEngineAsync(
        Func<CancellationToken, Task<string?>> run, CancellationToken callerCancellation,
        CancellationTokenSource timeout, string engineName)
    {
        try
        {
            return await run(timeout.Token);
        }
        catch (OperationCanceledException ex) when (!callerCancellation.IsCancellationRequested && timeout.IsCancellationRequested)
        {
            throw new OcrEngineTimeoutException($"{engineName} exceeded its configured processing time limit.", ex);
        }
    }

    private static void ThrowIfProcessingTimedOut(
        CancellationTokenSource timeout, CancellationToken callerCancellation, string engineName)
    {
        if (!callerCancellation.IsCancellationRequested && timeout.IsCancellationRequested)
            throw new OcrEngineTimeoutException($"{engineName} exceeded its configured processing time limit.");
        timeout.Token.ThrowIfCancellationRequested();
    }

    /// <summary>Each page as PNG bytes at the OCR render size; empty when PDFium cannot open the bytes.</summary>
    private List<byte[]> RenderPdfPages(byte[] pdf, int? pageIndex = null)
    {
        try
        {
            return RasterizePdf(pdf, MaxPdfPages, page => pageIndex is not null && page != pageIndex)
                .Select(page => page.Image).ToList();
        }
        catch (Exception ex)
        {
            if (ex is OcrResourceLimitException or OcrFormatException) throw;
            logger.LogWarning(ex, "PDFium could not rasterize this document for OCR.");
            throw new OcrFormatException("PDF could not be opened or rasterized for OCR.", ex);
        }
    }

    private static int GetPdfPageCount(byte[] pdf)
    {
        try
        {
            using var doc = DocLib.Instance.GetDocReader(
                pdf, new Docnet.Core.Models.PageDimensions(RenderWidth, RenderHeight));
            if (doc.GetPageCount() > 0) return doc.GetPageCount();
            return 0;
        }
        catch (Exception ex)
        {
            throw new OcrFormatException("PDF could not be opened for OCR.", ex);
        }
    }

    internal static int GetPdfPageCount(string pdfPath)
    {
        try
        {
            using var doc = DocLib.Instance.GetDocReader(
                pdfPath, new Docnet.Core.Models.PageDimensions(RenderWidth, RenderHeight));
            return Math.Max(0, doc.GetPageCount());
        }
        catch (Exception ex)
        {
            throw new OcrFormatException("PDF could not be opened for OCR.", ex);
        }
    }

    internal static IEnumerable<(int PageNo, byte[] Image)> RasterizePdf(
        byte[] pdf, int limit = DefaultMaxPdfPages, Func<int, bool>? skip = null)
    {
        using var doc = DocLib.Instance.GetDocReader(
            pdf, new Docnet.Core.Models.PageDimensions(RenderWidth, RenderHeight));
        if (doc.GetPageCount() > limit)
            throw new OcrResourceLimitException($"PDF has more than the configured {limit}-page OCR limit.");
        for (var i = 0; i < Math.Min(doc.GetPageCount(), limit); i++)
        {
            if (skip?.Invoke(i + 1) == true) continue;
            byte[] bytes;
            using (var reader = doc.GetPageReader(i))
            {
                var raw = reader.GetImage();
                var width = reader.GetPageWidth();
                var height = reader.GetPageHeight();
                var bgrPixels = PdfiumRasterizer.CompositeWhiteBackground(raw, width, height);
                using var wrapped = Mat.FromPixelData(height, width, MatType.CV_8UC3, bgrPixels);
                Cv2.ImEncode(".png", wrapped, out bytes);
            }
            yield return (i + 1, bytes);
        }
    }

    internal static IEnumerable<(int PageNo, byte[] Image)> RasterizePdf(
        string pdfPath, int limit = DefaultMaxPdfPages, Func<int, bool>? skip = null)
    {
        using var doc = DocLib.Instance.GetDocReader(
            pdfPath, new Docnet.Core.Models.PageDimensions(RenderWidth, RenderHeight));
        if (doc.GetPageCount() > limit)
            throw new OcrResourceLimitException($"PDF has more than the configured {limit}-page OCR limit.");
        for (var i = 0; i < Math.Min(doc.GetPageCount(), limit); i++)
        {
            if (skip?.Invoke(i + 1) == true) continue;
            byte[] bytes;
            using (var reader = doc.GetPageReader(i))
            {
                var raw = reader.GetImage();
                var width = reader.GetPageWidth();
                var height = reader.GetPageHeight();
                var bgrPixels = PdfiumRasterizer.CompositeWhiteBackground(raw, width, height);
                using var wrapped = Mat.FromPixelData(height, width, MatType.CV_8UC3, bgrPixels);
                Cv2.ImEncode(".png", wrapped, out bytes);
            }
            yield return (i + 1, bytes);
        }
    }

    private static void EnsureImagePixelLimit(byte[] blob, string contentType)
    {
        if (!contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) return;
        var dimensions = ImageDimensions.Read(blob, contentType);
        if (dimensions is not { } size)
            throw new OcrFormatException("Image dimensions could not be read for OCR processing.");
        if ((long)size.Width * size.Height > MaxImagePixels)
            throw new OcrResourceLimitException($"Image exceeds the {MaxImagePixels:N0}-pixel OCR limit.");
    }
}
