using Docnet.Core;
using Docnet.Core.Models;
using OpenCvSharp;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using RecordRoom.Api.Application;

namespace RecordRoom.Api.Infrastructure.Imaging;

public sealed record PdfCompressionPageTextResult(int OutputPage, string TextSource, string TextOutcome);
public sealed record PdfCompressionResult(
    byte[] Bytes,
    int PageCount,
    bool IncludesText,
    IReadOnlyList<PdfCompressionPageTextResult> Pages,
    string TextLayerOutcome);

/// <summary>
/// Raster compression for scanned PDFs. Each image is re-encoded as JPEG and
/// reassembled at the source page's point dimensions. Any extractable PDF text
/// is placed beneath the scan image so the visual page remains unchanged while
/// search and copy continue to work where the source contains text.
/// </summary>
public static class PdfCompressionPipeline
{
    private sealed record Level(double Scale, int JpegQuality);
    private sealed record PageImage(
        byte[] Jpeg, float WidthPoints, float HeightPoints, string? Text, string TextSource);

    static PdfCompressionPipeline()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        QuestPDF.Settings.UseSystemFonts = true;
        QuestPDF.Settings.ThrowOnMissingFontFamilies = false;
    }

    public static Result<PdfCompressionResult> Compress(
        byte[] source,
        string levelName,
        IReadOnlyDictionary<int, string>? savedText = null,
        CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        if (!TryGetLevel(levelName, out var level))
            return Result<PdfCompressionResult>.Fail(
                "Compression level must be light, balanced, or strong.", "level");
        if (source.Length == 0 || !source.AsSpan().StartsWith("%PDF-"u8))
            return Result<PdfCompressionResult>.Fail("The source is not a readable PDF.", "document");

        try
        {
            var pages = Render(source, level, savedText, ct);
            if (pages.Count == 0)
                return Result<PdfCompressionResult>.Fail("The PDF contains no readable pages.", "document");

            var includesText = pages.Any(page => !string.IsNullOrWhiteSpace(page.Text));
            try
            {
                var pageResults = TextResults(pages, glyphFallback: false);
                return Result<PdfCompressionResult>.Ok(
                    new PdfCompressionResult(Compose(pages), pages.Count, includesText,
                        pageResults, SummarizeTextOutcome(pageResults)));
            }
            catch (Exception ex) when (
                includesText && ex.Message.Contains("glyph", StringComparison.OrdinalIgnoreCase))
            {
                // Some deployments do not have a font for the source's script.
                // Keep the compressed scan and report the lost text layer honestly.
                var pageResults = TextResults(pages, glyphFallback: true);
                return Result<PdfCompressionResult>.Ok(
                    new PdfCompressionResult(Compose(pages, includeText: false), pages.Count, false,
                        pageResults, SummarizeTextOutcome(pageResults)));
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return Result<PdfCompressionResult>.Fail("The PDF could not be compressed.", "document");
        }
    }

    private static List<PageImage> Render(
        byte[] source,
        Level level,
        IReadOnlyDictionary<int, string>? savedText,
        CancellationToken ct)
    {
        using var document = DocLib.Instance.GetDocReader(source, new PageDimensions(level.Scale));
        var pageCount = document.GetPageCount();
        if (pageCount <= 0) throw new InvalidDataException("The PDF has no pages.");
        var pages = new List<PageImage>(pageCount);
        for (var index = 0; index < pageCount; index++)
        {
            ct.ThrowIfCancellationRequested();
            using var reader = document.GetPageReader(index);
            var width = reader.GetPageWidth();
            var height = reader.GetPageHeight();
            if (width <= 0 || height <= 0)
                throw new InvalidDataException($"PDF page {index + 1} has invalid dimensions.");

            var pixels = reader.GetImage();
            var bgrPixels = PdfiumRasterizer.CompositeWhiteBackground(pixels, width, height);
            using var bgr = Mat.FromPixelData(height, width, MatType.CV_8UC3, bgrPixels);
            if (!Cv2.ImEncode(
                ".jpg",
                bgr,
                out var jpeg,
                [new ImageEncodingParam(ImwriteFlags.JpegQuality, level.JpegQuality)]) || jpeg.Length == 0)
                throw new InvalidDataException($"PDF page {index + 1} could not be encoded.");

            string? text;
            var textSource = "none";
            try
            {
                text = reader.GetText()?.Trim();
                if (!string.IsNullOrWhiteSpace(text)) textSource = "embedded_pdf";
            }
            catch
            {
                text = null;
            }
            if (string.IsNullOrWhiteSpace(text)
                && savedText is not null
                && savedText.TryGetValue(index + 1, out var fallbackText))
            {
                text = string.IsNullOrWhiteSpace(fallbackText) ? null : fallbackText.Trim();
                if (text is not null) textSource = "saved_attachment_ocr";
            }

            pages.Add(new PageImage(
                jpeg,
                (float)(width / level.Scale),
                (float)(height / level.Scale),
                string.IsNullOrWhiteSpace(text) ? null : text,
                string.IsNullOrWhiteSpace(text) ? "none" : textSource));
        }
        if (pages.Count != pageCount)
            throw new InvalidDataException("The compression pass did not preserve every page.");
        return pages;
    }

    private static byte[] Compose(IReadOnlyList<PageImage> pages, bool includeText = true) =>
        Document.Create(document =>
        {
            foreach (var pageImage in pages)
            {
                document.Page(page =>
                {
                    page.Size(new PageSize(pageImage.WidthPoints, pageImage.HeightPoints, Unit.Point));
                    page.Margin(0);
                    page.Content().Layers(layers =>
                    {
                        if (includeText && !string.IsNullOrWhiteSpace(pageImage.Text))
                            layers.Layer().Text(pageImage.Text.Trim().ReplaceLineEndings(" ")).FontSize(4);
                        layers.PrimaryLayer().Image(pageImage.Jpeg).UseOriginalImage().FitArea();
                    });
                });
            }
        }).GeneratePdf();

    private static IReadOnlyList<PdfCompressionPageTextResult> TextResults(
        IReadOnlyList<PageImage> pages, bool glyphFallback) => pages.Select((page, index) =>
            new PdfCompressionPageTextResult(
                index + 1,
                page.TextSource,
                page.TextSource == "none" ? "no_text" : glyphFallback ? "glyph_fallback" : "included"))
        .ToArray();

    private static string SummarizeTextOutcome(IReadOnlyList<PdfCompressionPageTextResult> pages)
    {
        var included = pages.Count(page => page.TextOutcome == "included");
        var hasText = pages.Any(page => page.TextSource != "none");
        if (included == pages.Count && included > 0) return "searchable";
        if (included > 0) return "partially_searchable";
        return hasText ? "image_only_glyph_fallback" : "image_only_no_text";
    }

    private static bool TryGetLevel(string? name, out Level level)
    {
        level = name?.Trim().ToLowerInvariant() switch
        {
            "light" => new Level(2, 82),
            "balanced" => new Level(1.5, 65),
            "strong" => new Level(1, 45),
            _ => null!,
        };
        return level is not null;
    }
}
