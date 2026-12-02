using Docnet.Core;
using Docnet.Core.Models;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using RecordRoom.Api.Infrastructure.Ocr;

namespace RecordRoom.Api.Tests;

/// <summary>Deterministic OCR baseline for multipage attachment reruns, independent of native OCR binaries.</summary>
public sealed class OcrBaselineTests
{
    private static readonly string?[] PageContent =
    [
        null,
        "English records office",
        null,
        "Embedded PDF text for page four",
        null,
        null,
        "Page seven archive index",
        "Page eight final note",
    ];

    private sealed class DeterministicOcrEngine : IOcrEngine, IOcrEngineSelector
    {
        private int _calls;
        public int Calls => Volatile.Read(ref _calls);
        public int? PauseAtPage { get; init; }
        public int? FailAtPage { get; init; }
        public TaskCompletionSource Paused { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Resume { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public string Name => OcrEngineNames.Paddle;
        public string Languages => "hin+eng";
        public bool IsAvailable => true;

        public OcrEngineStatus Describe() => new(true, true, null, [], "Deterministic test engine.");
        public Task<IOcrEngine> GetAsync(CancellationToken ct = default) => Task.FromResult<IOcrEngine>(this);

        public async Task<string?> RunAsync(byte[] imageBytes, CancellationToken ct = default)
        {
            var call = Interlocked.Increment(ref _calls);
            var page = (call - 1) % PageContent.Length + 1;
            var pass = (call - 1) / PageContent.Length + 1;
            if (PauseAtPage == page)
            {
                Paused.TrySetResult();
                await Resume.Task.WaitAsync(ct);
            }
            if (FailAtPage == page) throw new OcrEngineException($"Synthetic failure on page {page}.");
            if (page is 3 or 6) return "";
            return $"Recognized page {page}, pass {pass}: भारत records";
        }
    }

    private static byte[] EightPagePdf()
    {
        QuestPDF.Settings.License = LicenseType.Community;
        var mixedScriptArtwork = File.ReadAllBytes(Path.Combine(
            AppContext.BaseDirectory, "Fixtures", "mixed-hindi-english.png"));
        return Document.Create(document =>
        {
            for (var index = 0; index < PageContent.Length; index++)
            {
                var content = PageContent[index];
                document.Page(page =>
                {
                    page.Size(PageSizes.A5);
                    if (index is 0 or 4) page.Content().Image(mixedScriptArtwork).FitArea();
                    else if (content is not null) page.Content().Text(content);
                });
            }
        }).GeneratePdf();
    }

    private static OcrTextExtractor Extractor(DeterministicOcrEngine engine) =>
        new(engine, new ConfigurationBuilder().Build(), NullLogger<OcrTextExtractor>.Instance);

    [Fact]
    public async Task Eight_page_pdf_reruns_return_ordered_results_with_blank_pages_omitted_and_new_text()
    {
        var pdf = EightPagePdf();
        using (var document = DocLib.Instance.GetDocReader(pdf, new PageDimensions(1)))
        {
            Assert.Equal(8, document.GetPageCount());
            using var typedPage = document.GetPageReader(3);
            Assert.Contains("Embedded PDF text for page four", typedPage.GetText());
            using var blankPage = document.GetPageReader(2);
            Assert.True(string.IsNullOrWhiteSpace(blankPage.GetText()));
        }

        var engine = new DeterministicOcrEngine();
        var extractor = Extractor(engine);
        var first = await extractor.ExtractAsync(pdf, "application/pdf");
        Assert.Equal(8, engine.Calls);
        Assert.DoesNotContain("page 3,", first.Text);
        Assert.DoesNotContain("page 6,", first.Text);
        Assert.True(first.Text.IndexOf("page 1, pass 1", StringComparison.Ordinal)
            < first.Text.IndexOf("page 8, pass 1", StringComparison.Ordinal));

        var rerun = await extractor.ExtractAsync(pdf, "application/pdf");
        Assert.Equal(16, engine.Calls);
        Assert.NotEqual(first.Text, rerun.Text);
        Assert.Contains("page 1, pass 2", rerun.Text);
        Assert.Contains("page 8, pass 2", rerun.Text);
    }

    [Fact]
    public async Task Eight_page_rerun_can_pause_at_a_selected_page_and_resume()
    {
        var engine = new DeterministicOcrEngine { PauseAtPage = 4 };
        var extractionTask = Extractor(engine).ExtractAsync(EightPagePdf(), "application/pdf");

        await engine.Paused.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.False(extractionTask.IsCompleted);
        Assert.Equal(4, engine.Calls);

        engine.Resume.TrySetResult();
        var extraction = await extractionTask;
        Assert.Contains("page 8, pass 1", extraction.Text);
        Assert.Equal(8, engine.Calls);
    }

    [Fact]
    public async Task Eight_page_rerun_can_fail_on_a_selected_page()
    {
        var engine = new DeterministicOcrEngine { FailAtPage = 5 };

        var failure = await Assert.ThrowsAsync<OcrEngineException>(() =>
            Extractor(engine).ExtractAsync(EightPagePdf(), "application/pdf"));

        Assert.Contains("page 5", failure.Message);
        Assert.Equal(5, engine.Calls);
    }
}
