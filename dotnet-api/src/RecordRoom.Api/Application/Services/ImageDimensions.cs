using System.Buffers.Binary;

namespace RecordRoom.Api.Application.Services;

/// <summary>Reads raster dimensions from common image headers without decoding pixels.</summary>
public static class ImageDimensions
{
    /// <summary>Header-only dimension probe; null means the format/header is unknown or incomplete.</summary>
    public static (int Width, int Height)? Read(ReadOnlySpan<byte> head, string contentType)
    {
        if (contentType == "image/png" && head.Length >= 24 && head[..8].SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }))
        {
            var width = BinaryPrimitives.ReadUInt32BigEndian(head.Slice(16, 4));
            var height = BinaryPrimitives.ReadUInt32BigEndian(head.Slice(20, 4));
            return width is > 0 and <= int.MaxValue && height is > 0 and <= int.MaxValue
                ? ((int)width, (int)height) : null;
        }

        if (contentType == "image/gif" && head.Length >= 10 &&
            (head[..6].SequenceEqual("GIF87a"u8) || head[..6].SequenceEqual("GIF89a"u8)))
        {
            var width = BinaryPrimitives.ReadUInt16LittleEndian(head.Slice(6, 2));
            var height = BinaryPrimitives.ReadUInt16LittleEndian(head.Slice(8, 2));
            return width > 0 && height > 0 ? (width, height) : null;
        }

        if (contentType != "image/jpeg" || head.Length < 4 || head[0] != 0xFF || head[1] != 0xD8)
            return null;

        var i = 2;
        while (i + 4 <= head.Length)
        {
            if (head[i] != 0xFF) { i++; continue; }
            var marker = head[i + 1];
            if (marker is 0xD8 or 0x01 or (>= 0xD0 and <= 0xD7)) { i += 2; continue; }
            var length = BinaryPrimitives.ReadUInt16BigEndian(head.Slice(i + 2, 2));
            if (length < 2 || i + 2 + length > head.Length) return null;
            if (marker is 0xC0 or 0xC1 or 0xC2 or 0xC3 or 0xC5 or 0xC6 or 0xC7 or 0xC9 or 0xCA or 0xCB or 0xCD or 0xCE or 0xCF)
            {
                if (length < 7) return null;
                var height = BinaryPrimitives.ReadUInt16BigEndian(head.Slice(i + 5, 2));
                var width = BinaryPrimitives.ReadUInt16BigEndian(head.Slice(i + 7, 2));
                return width > 0 && height > 0 ? (width, height) : null;
            }
            i += 2 + length;
        }
        return null;
    }
}
