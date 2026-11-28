using Docnet.Core;
using Docnet.Core.Models;
using OpenCvSharp;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using RecordRoom.Api.Infrastructure.Imaging;

namespace RecordRoom.Api.Tests;

public sealed class PdfCompressionPipelineTests
{
    [Fact]
    public void Compression_preserves_page_count_dimensions_and_extractable_text()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        var source = CreateScannedPdf();

        var result = PdfCompressionPipeline.Compress(source, "strong");

        Assert.True(result.IsSuccess);
        Assert.True(result.Value.Bytes.Length < source.Length,
            $"compressed bytes {result.Value.Bytes.Length}; source bytes {source.Length}");
        Assert.Equal(2, result.Value.PageCount);
        Assert.True(result.Value.IncludesText);
        using var sourceDocument = DocLib.Instance.GetDocReader(source, new PageDimensions(1));
        using var compressedDocument = DocLib.Instance.GetDocReader(result.Value.Bytes, new PageDimensions(1));
        Assert.Equal(sourceDocument.GetPageCount(), compressedDocument.GetPageCount());
        for (var index = 0; index < sourceDocument.GetPageCount(); index++)
        {
            using var sourcePage = sourceDocument.GetPageReader(index);
            using var compressedPage = compressedDocument.GetPageReader(index);
            Assert.Equal(sourcePage.GetPageWidth(), compressedPage.GetPageWidth());
            Assert.Equal(sourcePage.GetPageHeight(), compressedPage.GetPageHeight());
            Assert.Contains($"SEARCHABLE PAGE {index + 1}", compressedPage.GetText());
        }
    }

    [Fact]
    public void Compression_rejects_unknown_levels_before_rendering()
    {
        var result = PdfCompressionPipeline.Compress("%PDF-placeholder"u8.ToArray(), "maximum");

        Assert.False(result.IsSuccess);
        Assert.Contains(result.Errors, error => error.Field == "level");
    }

    private static byte[] CreateScannedPdf()
    {
        var first = NoisePng(300, 420, 1);
        var second = NoisePng(360, 480, 2);
        return Document.Create(document =>
        {
            AddPage(document, first, 300, 420, "SEARCHABLE PAGE 1");
            AddPage(document, second, 360, 480, "SEARCHABLE PAGE 2");
        }).GeneratePdf();
    }

    private static byte[] NoisePng(int width, int height, int seed)
    {
        using var image = new Mat(height, width, MatType.CV_8UC3);
        Cv2.Randu(image, Scalar.All(0), Scalar.All(256));
        Cv2.PutText(image, $"SCAN {seed}", new Point(18, height / 2), HersheyFonts.HersheySimplex,
            1.2, Scalar.All(255), 2);
        Cv2.ImEncode(".png", image, out var bytes);
        return bytes;
    }

    private static void AddPage(IDocumentContainer document, byte[] image, float width, float height, string text)
    {
        document.Page(page =>
        {
            page.Size(new PageSize(width, height, Unit.Point));
            page.Margin(0);
            page.Content().Layers(layers =>
            {
                layers.Layer().Text(text).FontSize(4);
                layers.PrimaryLayer().Image(image).FitArea();
            });
        });
    }
}
