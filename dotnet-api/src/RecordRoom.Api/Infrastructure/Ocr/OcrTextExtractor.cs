using Docnet.Core;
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
    private const long MaxInputBytes = 48L * 1024 * 1024;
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

    public async Task<OcrExtraction> ExtractAsync(
        byte[] blob, string contentType, CancellationToken ct = default, int? pageIndex = null,
        string? engineName = null, string? languages = null)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(MaxProcessingSeconds));
        ct = timeout.Token;
        if (!Enabled || blob.Length == 0) return new OcrExtraction("", "none");
        if (blob.LongLength > MaxInputBytes)
            throw new OcrResourceLimitException($"OCR input exceeds the {MaxInputBytes / (1024 * 1024)} MiB processing limit.");
        EnsureImagePixelLimit(blob, contentType);
        if (contentType != "application/pdf" && !contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            return new OcrExtraction("", "none");
        var engine = engineName is null
            ? await engines.GetAsync(ct)
            : await engines.GetAsync(engineName, ct);

        if (contentType == "application/pdf")
        {
            if (!engine.IsAvailable && engine.Name == OcrEngineNames.Tesseract) return new OcrExtraction("", "none");

            var texts = new List<string>();
            foreach (var png in RenderPdfPages(blob, pageIndex))
            {
                ct.ThrowIfCancellationRequested();
                var text = await engine.RunAsync(png, languages ?? engine.Languages, ct);
                if (!string.IsNullOrWhiteSpace(text)) texts.Add(text.Trim());
            }
            return texts.Count == 0
                ? new OcrExtraction("", "none")
                : new OcrExtraction(string.Join("\n\n", texts), $"{engine.Name} {engine.Languages}");
        }

        if (engine.IsAvailable || engine.Name == OcrEngineNames.Paddle)
        {
            var text = await engine.RunAsync(blob, languages ?? engine.Languages, ct);
            return new OcrExtraction(text ?? "", text is null ? "none" : $"{engine.Name} {engine.Languages}");
        }

        return new OcrExtraction("", "none");
    }

    internal async Task<(Dictionary<int, string> Pages, Exception? Error)> ExtractPagesAsync(
        byte[] blob, string contentType, CancellationToken ct = default,
        IReadOnlyDictionary<int, string>? saved = null,
        Func<int, string, CancellationToken, Task>? savePage = null,
        int resumeAfterPage = 0)
    {
        var result = new Dictionary<int, string>();
        if (!Enabled || blob.Length == 0) return (result, null);
        if (blob.LongLength > MaxInputBytes)
            return (result, new OcrResourceLimitException($"OCR input exceeds the {MaxInputBytes / (1024 * 1024)} MiB processing limit."));
        try { EnsureImagePixelLimit(blob, contentType); }
        catch (OcrResourceLimitException ex) { return (result, ex); }

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(MaxProcessingSeconds));
        ct = timeout.Token;

        try
        {
            var engine = await engines.GetAsync(ct);
            if (contentType == "application/pdf")
            {
                foreach (var (pageNo, image) in RasterizePdf(blob, MaxPdfPages, page =>
                    page <= resumeAfterPage || saved?.ContainsKey(page) == true))
                {
                    ct.ThrowIfCancellationRequested();
                    await ReadAndRecordPageAsync(pageNo, image);
                }
            }
            else if (contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)
                && resumeAfterPage == 0 && saved?.ContainsKey(1) != true)
            {
                await ReadAndRecordPageAsync(1, blob);
            }

            async Task ReadAndRecordPageAsync(int page, byte[] image)
            {
                if (!engine.IsAvailable) throw new OcrEngineException(engine.Describe().Note);
                var text = (await engine.RunAsync(image, ct))?.Trim() ?? "";
                if (savePage is not null) await savePage(page, text, ct);
                result[page] = text;
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return (result, ex);
        }

        return (result, null);
    }

    /// <summary>Each page as PNG bytes at the OCR render size; empty when PDFium cannot open the bytes.</summary>
    private List<byte[]> RenderPdfPages(byte[] pdf, int? pageIndex = null)
    {
        try
        {
            return RasterizePdf(pdf, MaxPdfPages, page => pageIndex is not null && page != pageIndex)
                .Select(page => page.Image).ToList();
        }
        catch (OcrResourceLimitException)
        {
            // Resource limits are actionable job failures, not a valid empty OCR result.
            throw;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "PDFium could not rasterize this document for OCR.");
            return [];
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

    private static void EnsureImagePixelLimit(byte[] blob, string contentType)
    {
        if (!contentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) return;
        var dimensions = ImageDimensions.Read(blob, contentType);
        if (dimensions is not { } size)
            throw new OcrResourceLimitException("Image dimensions could not be read safely for OCR processing.");
        if ((long)size.Width * size.Height > MaxImagePixels)
            throw new OcrResourceLimitException($"Image exceeds the {MaxImagePixels:N0}-pixel OCR limit.");
    }

    private sealed class OcrResourceLimitException(string message) : Exception(message);
}
