using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using OpenCvSharp;
using RecordRoom.Api.Infrastructure.Imaging;
using RecordRoom.Api.Infrastructure.Ocr;

namespace RecordRoom.Api.Tests;

/// <summary>
/// The OCR orchestration behind the round-3 Hindi pipeline: images go straight
/// to the engine, PDFs are rasterized page by page, and a missing or failing
/// engine never breaks an upload — it reports "none". The engine itself is a
/// fake; the real tesseract pass is verified end-to-end against the sandbox
/// binary and by the harness on a deployment.
/// </summary>
public sealed class OcrTextExtractorTests
{
    private sealed class FakeEngine(bool available, params string[] results) : IOcrEngine
    {
        public int Calls { get; private set; }
        public byte[]? LastImage { get; private set; }
        public bool IsAvailable { get; } = available;
        public string Languages { get; } = "hin+eng";

        public Task<string?> RunAsync(byte[] imageBytes, CancellationToken ct = default)
        {
            LastImage = imageBytes;
            var result = Calls < results.Length ? results[Calls] : null;
            Calls++;
            return Task.FromResult(string.IsNullOrWhiteSpace(result) || result.Length < 4 ? null : result);
        }

        public OcrEngineStatus Describe() =>
            new(IsAvailable, IsAvailable, null, [], IsAvailable ? "Fake engine ready (hin+eng)." : "Fake engine is not available.");
    }

    private static OcrTextExtractor Extractor(IOcrEngine engine) =>
        new(new FixedEngine(engine), new ConfigurationBuilder().Build(), NullLogger<OcrTextExtractor>.Instance);

    private sealed class FixedEngine(IOcrEngine engine) : IOcrEngineSelector
    {
        public Task<IOcrEngine> GetAsync(CancellationToken ct = default) => Task.FromResult(engine);
    }

    private static byte[] TinyPng() =>
        Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");

    /// <summary>A real one-page PDF, the way QuestPDF writes the deliverables.</summary>
    private static byte[] OnePagePdf()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        return Document
            .Create(container =>
            {
                container.Page(page =>
                {
                    page.Size(PageSizes.A5);
                    page.Content().Text("Page one");
                });
            })
            .GeneratePdf();
    }

    private static byte[] TransparentArtworkPdf()
    {
        using var artwork = new Mat(600, 400, MatType.CV_8UC4, Scalar.All(0));
        Cv2.Rectangle(artwork, new Rect(70, 100, 150, 300), new Scalar(0, 0, 0, 255), -1);
        Cv2.Rectangle(artwork, new Rect(250, 100, 100, 300), new Scalar(255, 0, 0, 128), -1);
        Cv2.ImEncode(".png", artwork, out var png);

        QuestPDF.Settings.License = LicenseType.Community;
        return Document.Create(document => document.Page(page =>
            {
                page.Size(new PageSize(400, 600, Unit.Point));
                page.Margin(0);
                page.Content().Image(png).FitArea();
            }))
            .GeneratePdf();
    }

    [Fact]
    public async Task An_image_goes_straight_to_the_engine()
    {
        var engine = new FakeEngine(true, "नमस्ते office");
        var extraction = await Extractor(engine).ExtractAsync(TinyPng(), "image/png");
        Assert.True(extraction.Found);
        Assert.Equal("नमस्ते office", extraction.Text);
        Assert.Equal("tesseract hin+eng", extraction.Method);
        Assert.Equal(1, engine.Calls);
    }

    [Fact]
    public async Task A_pdf_is_rasterized_and_read_page_by_page()
    {
        var engine = new FakeEngine(true, "page one text");
        var extraction = await Extractor(engine).ExtractAsync(OnePagePdf(), "application/pdf");
        Assert.True(extraction.Found);
        Assert.Equal("page one text", extraction.Text);
        Assert.Equal(1, engine.Calls);
    }

    [Fact]
    public async Task Pdfium_raster_paths_composite_transparent_paper_onto_white_and_keep_artwork()
    {
        var pdf = TransparentArtworkPdf();
        var engine = new FakeEngine(true, "fixture text");

        await Extractor(engine).ExtractAsync(pdf, "application/pdf");

        Assert.NotNull(engine.LastImage);
        using var ocrPage = Cv2.ImDecode(engine.LastImage, ImreadModes.Color);
        Assert.True(ocrPage.At<Vec3b>(100, 100).Item0 > 240, "unpainted paper should render white");
        Assert.True(ocrPage.At<Vec3b>(1170, 500).Item0 < 16, "the dark shape should remain visible");
        var blended = ocrPage.At<Vec3b>(1170, 1220);
        Assert.True(blended.Item0 > 220 && blended.Item1 is > 90 and < 180 && blended.Item2 is > 90 and < 180,
            $"semi-transparent color should blend against white; got BGR ({blended.Item0}, {blended.Item1}, {blended.Item2})");

        var enhanced = await new ScanEnhancer().EnhanceAsync(
            pdf, "application/pdf", "rotate", pageIndex: 0, degrees: 180);
        Assert.True(enhanced.IsSuccess);
        var (enhancedBytes, _) = enhanced.Value;
        using var enhancedPage = Cv2.ImDecode(enhancedBytes, ImreadModes.Color);
        Assert.True(enhancedPage.At<Vec3b>(100, 100).Item0 > 240,
            "enhancement should preserve white paper after rotation");
        Assert.True(enhancedPage.At<Vec3b>(1365, 1033).Item0 < 16,
            "enhancement should preserve dark page content after rotation");
    }

    [Fact]
    public async Task A_unreadable_pdf_reports_none_without_calling_the_engine()
    {
        var engine = new FakeEngine(true, "never");
        var extraction = await Extractor(engine).ExtractAsync("not a pdf"u8.ToArray(), "application/pdf");
        Assert.False(extraction.Found);
        Assert.Equal("none", extraction.Method);
        Assert.Equal(0, engine.Calls);
    }

    [Fact]
    public async Task A_missing_engine_reports_none()
    {
        var engine = new FakeEngine(false, "never");
        var extraction = await Extractor(engine).ExtractAsync(TinyPng(), "image/png");
        Assert.False(extraction.Found);
        Assert.Equal("none", extraction.Method);
        Assert.Equal(0, engine.Calls);
    }

    [Fact]
    public async Task An_unrecognized_content_type_reports_none()
    {
        var engine = new FakeEngine(true, "never");
        var extraction = await Extractor(engine).ExtractAsync(TinyPng(), "application/zip");
        Assert.False(extraction.Found);
        Assert.Equal(0, engine.Calls);
    }

    [Fact]
    public async Task A_multi_page_pdf_joins_each_page_text()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        var pdf = Document
            .Create(container =>
            {
                container.Page(page =>
                {
                    page.Size(PageSizes.A5);
                    page.Content().Text("Page one");
                });
                container.Page(page =>
                {
                    page.Size(PageSizes.A5);
                    page.Content().Text("Page two");
                });
            })
            .GeneratePdf();

        var engine = new FakeEngine(true, "first page", "second page");
        var extraction = await Extractor(engine).ExtractAsync(pdf, "application/pdf");
        Assert.Equal("first page\n\nsecond page", extraction.Text);
        Assert.Equal(2, engine.Calls);
    }

    [Fact]
    public async Task A_pdf_scan_with_page_index_extracts_only_its_represented_page()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        var pdf = Document
            .Create(container =>
            {
                container.Page(page =>
                {
                    page.Size(PageSizes.A5);
                    page.Content().Text("Page one");
                });
                container.Page(page =>
                {
                    page.Size(PageSizes.A5);
                    page.Content().Text("Page two");
                });
            })
            .GeneratePdf();
        var engine = new FakeEngine(true, "selected page text");

        var extraction = await Extractor(engine).ExtractAsync(pdf, "application/pdf", pageIndex: 2);

        Assert.Equal("selected page text", extraction.Text);
        Assert.Equal(1, engine.Calls);
    }

    [Fact]
    public void TesseractOcrEngine_resolves_standard_installation_path()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Ocr:TesseractPath"] = "tesseract",
                ["Ocr:TessDataPath"] = "tessdata",
                ["Ocr:Languages"] = "hin+eng"
            })
            .Build();

        var engine = new TesseractOcrEngine(config, NullLogger<TesseractOcrEngine>.Instance);
        if (File.Exists(@"C:\Program Files\Tesseract-OCR\tesseract.exe"))
        {
            Assert.Equal(@"C:\Program Files\Tesseract-OCR\tesseract.exe", engine.ResolvedBinaryPath);
            Assert.True(engine.IsAvailable);
            var status = engine.Describe();
            Assert.True(status.BinaryFound);
            Assert.True(status.TessDataFound);
            Assert.Contains("Tesseract ready", status.Note);
        }
    }
}
