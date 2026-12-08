using RecordRoom.Api.Application.Services;

namespace RecordRoom.Api.Infrastructure.Ocr;

public static class OcrEngineNames
{
    public const string Tesseract = "tesseract";
    public const string Paddle = "paddleocr";

    public static string ModelLabel(string engineName) => engineName switch
    {
        Paddle => "PaddleOCR model",
        Tesseract => "Tesseract traineddata",
        _ => "unknown",
    };
}

public interface IOcrEngineSelector
{
    Task<IOcrEngine> GetAsync(CancellationToken ct = default);
    Task<IOcrEngine> GetAsync(string engineName, CancellationToken ct = default) => GetAsync(ct);
}

public sealed class OcrEngineSelector(
    IFeatureSettingsService settings, IOcrEngine tesseract, PaddleOcrEngine paddle) : IOcrEngineSelector
{
    public async Task<IOcrEngine> GetAsync(CancellationToken ct = default) =>
        await GetAsync(await settings.GetOcrEngineAsync(ct), ct);

    public Task<IOcrEngine> GetAsync(string engineName, CancellationToken ct = default) => engineName switch
    {
        OcrEngineNames.Paddle => Task.FromResult((IOcrEngine)paddle),
        OcrEngineNames.Tesseract => Task.FromResult(tesseract),
        _ => Task.FromException<IOcrEngine>(new OcrEngineException("The requested OCR engine is unsupported.")),
    };
}

public class OcrEngineException(string message, Exception? inner = null) : Exception(message, inner);

public sealed class OcrEngineTimeoutException(string message, Exception? inner = null)
    : OcrEngineException(message, inner);

public sealed class OcrEngineDisabledException(string message) : OcrEngineException(message);

public sealed class OcrFormatException(string message, Exception? inner = null) : Exception(message, inner);

public sealed class OcrResourceLimitException(string message, Exception? inner = null)
    : Exception(message, inner);
