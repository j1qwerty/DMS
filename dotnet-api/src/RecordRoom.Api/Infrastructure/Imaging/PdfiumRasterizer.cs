namespace RecordRoom.Api.Infrastructure.Imaging;

/// <summary>Converts PDFium's tightly packed BGRA page buffer to opaque BGR for image processing.</summary>
internal static class PdfiumRasterizer
{
    public static byte[] CompositeWhiteBackground(byte[] bgra, int width, int height)
    {
        var expected = checked(width * height * 4);
        if (width <= 0 || height <= 0 || bgra.Length != expected)
            throw new InvalidDataException("PDFium returned an incomplete page image.");

        var bgr = new byte[checked(width * height * 3)];
        for (int source = 0, target = 0; source < bgra.Length; source += 4, target += 3)
        {
            var alpha = bgra[source + 3];
            var inverseAlpha = 255 - alpha;
            bgr[target] = (byte)((bgra[source] * alpha + 255 * inverseAlpha + 127) / 255);
            bgr[target + 1] = (byte)((bgra[source + 1] * alpha + 255 * inverseAlpha + 127) / 255);
            bgr[target + 2] = (byte)((bgra[source + 2] * alpha + 255 * inverseAlpha + 127) / 255);
        }
        return bgr;
    }
}
