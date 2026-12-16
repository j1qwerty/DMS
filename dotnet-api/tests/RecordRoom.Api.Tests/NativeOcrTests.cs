using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RecordRoom.Api.Infrastructure.Ocr;
using System.Diagnostics;
using System.Text.Json;
using Xunit.Abstractions;

namespace RecordRoom.Api.Tests;

public sealed class NativeOcrTests
{
    private static readonly string MixedImage = Path.Combine(AppContext.BaseDirectory, "Fixtures", "mixed-hindi-english.png");
    private readonly ITestOutputHelper output;

    public NativeOcrTests(ITestOutputHelper output) => this.output = output;

    [TesseractFact]
    public async Task Tesseract_recognizes_mixed_Hindi_and_English()
    {
        var settings = new Dictionary<string, string?>
        {
            ["Ocr:TesseractPath"] = Environment.GetEnvironmentVariable("RR_TEST_TESSERACT") ?? "tesseract",
            ["Ocr:Languages"] = "hin+eng"
        };
        var engine = new TesseractOcrEngine(Config(settings), NullLogger<TesseractOcrEngine>.Instance);
        var status = engine.Describe();
        Assert.True(status.Available, status.Note);
        await RecordBaselineAsync(
            engine, $"Tesseract traineddata ({status.TessDataPath ?? "resolved"})", "hin+eng",
            await File.ReadAllBytesAsync(MixedImage));
    }

    [PaddleFact]
    public async Task Paddle_recognizes_mixed_text_and_recovers_from_an_invalid_image()
    {
        var settings = new Dictionary<string, string?>
        {
            ["Ocr:Paddle:PythonPath"] = Environment.GetEnvironmentVariable("RR_TEST_PADDLE_PYTHON"),
            ["Ocr:Paddle:ModelDirectory"] = Environment.GetEnvironmentVariable("RR_TEST_PADDLE_MODELS")
        };
        using var engine = new PaddleOcrEngine(Config(settings), NullLogger<PaddleOcrEngine>.Instance);
        Assert.True(engine.Describe().Available, engine.Describe().Note);
        var image = await File.ReadAllBytesAsync(MixedImage);
        var first = await RecordBaselineAsync(
            engine, $"PP-OCRv5 Mobile Hindi+English ({Environment.GetEnvironmentVariable("RR_TEST_PADDLE_MODELS")})",
            engine.Languages, image);
        Assert.Equal(first, await engine.RunAsync(image));
        await Assert.ThrowsAsync<OcrEngineException>(() => engine.RunAsync("not an image"u8.ToArray()));
        Assert.False(engine.Describe().Available);
        Assert.Equal(first, await engine.RunAsync(image));
        Assert.True(engine.Describe().Available);
    }

    [Fact]
    public async Task Paddle_reports_an_unconfigured_worker_as_a_recoverable_engine_failure()
    {
        using var engine = new PaddleOcrEngine(Config(new()), NullLogger<PaddleOcrEngine>.Instance);
        Assert.False(engine.Describe().Available);
        await Assert.ThrowsAsync<OcrEngineException>(() => engine.RunAsync([1]));
    }

    private static IConfiguration Config(Dictionary<string, string?> values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values).Build();

    private async Task<string?> RecordBaselineAsync(
        IOcrEngine engine, string model, string languages, byte[] image)
    {
        var timer = Stopwatch.StartNew();
        string? text;
        try
        {
            text = await engine.RunAsync(image, languages);
        }
        catch (Exception ex)
        {
            timer.Stop();
            output.WriteLine(JsonSerializer.Serialize(new
            {
                engine = engine.Name,
                model,
                languages,
                elapsed_ms = timer.ElapsedMilliseconds,
                outcome = ex is OcrEngineTimeoutException ? "timeout" : "failed",
                expected_markers = new[] { "भारत", "Audit Report" },
                error = ex.GetType().Name
            }));
            throw;
        }

        timer.Stop();
        var markers = new Dictionary<string, bool>
        {
            ["भारत"] = text?.Contains("भारत", StringComparison.Ordinal) == true,
            ["Audit Report"] = text?.Contains("Audit Report", StringComparison.OrdinalIgnoreCase) == true
        };
        var outcome = text is null ? "failed" : string.IsNullOrWhiteSpace(text) ? "blank" : "recognized";
        output.WriteLine(JsonSerializer.Serialize(new
        {
            engine = engine.Name,
            model,
            languages,
            elapsed_ms = timer.ElapsedMilliseconds,
            outcome,
            expected_markers = markers
        }));
        Assert.Equal("recognized", outcome);
        Assert.All(markers.Values, marker => Assert.True(marker));
        return text;
    }

    private static void AssertMixed(string? text)
    {
        Assert.NotNull(text);
        Assert.Contains("भारत", text);
        Assert.Contains("Audit Report", text, StringComparison.OrdinalIgnoreCase);
    }
}

public sealed class TesseractFactAttribute : FactAttribute
{
    public TesseractFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RR_TEST_TESSERACT")))
            Skip = "Set RR_TEST_TESSERACT to exercise the installed Tesseract CLI.";
    }
}

public sealed class PaddleFactAttribute : FactAttribute
{
    public PaddleFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RR_TEST_PADDLE_PYTHON"))
            || string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("RR_TEST_PADDLE_MODELS")))
            Skip = "Set RR_TEST_PADDLE_PYTHON and RR_TEST_PADDLE_MODELS to exercise local PP-OCRv5 models offline.";
    }
}
