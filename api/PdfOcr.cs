using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;

internal static class PdfOcr
{
    // PDF text rendering mode 3 means neither fill nor stroke. It survives BT/ET
    // and is scoped by q/Q to the OCR stream, leaving the scan and native text alone.
    public static void MakeInvisible(PdfDictionary layer)
    {
        var stream = layer.Stream ?? throw new Problem("Missing OCR layer");
        var content = stream.UnfilteredValue;
        layer.Elements.Remove("/Filter");
        layer.Elements.Remove("/DecodeParms");
        stream.Value = [.. "q\nBT 3 Tr ET\n"u8, .. content, .. "\nQ\n"u8];
    }

    sealed record LegacyLayout(int Parent, bool Compress, Studio.Sheet[] Pages, bool InvisibleOcr = false);

    // Earlier Studio editions appended a separate transparent Arial stream.
    // Repair the rendering copy only. Stored bytes, checksums and downloads stay immutable.
    public static async Task<byte[]?> Preview(Work w, Asset file)
    {
        if (file.Mime != "application/pdf" || file.ParentId == null ||
            !file.Provenance.StartsWith("{\"parent\":", StringComparison.Ordinal)) return null;
        LegacyLayout? layout;
        try { layout = JsonSerializer.Deserialize<LegacyLayout>(file.Provenance, Json); }
        catch (JsonException) { return null; }
        if (layout == null || layout.InvisibleOcr || layout.Parent != file.ParentId ||
            layout.Pages == null || layout.Pages.Length != file.Count)
            return null;

        // Only repair server publications. Replacement uploads may carry arbitrary provenance.
        if (!await w.Db.Logs.AnyAsync(log => log.EntryId == file.EntryId && log.Action == "studio.publish"
            && log.Result == "200" && log.Edition == file.Edition && log.Detail.Contains(file.Sha))) return null;
        var ids = layout.Pages.Select(s => s.File).Distinct().ToArray();
        var scans = (await (from p in w.Db.Set<Leaf>()
                            join a in w.Db.Assets on p.AssetId equals a.Id
                            where a.EntryId == file.EntryId && ids.Contains(a.Id) && p.Native == "" && p.Machine != ""
                            select new { p.AssetId, p.Page }).ToListAsync())
            .Select(p => (p.AssetId, p.Page)).ToHashSet();
        using var doc = PdfReader.Open(Documents.PathOf(w.Env, file), PdfDocumentOpenMode.Modify);
        var changed = false;
        for (int i = 0; i < layout.Pages.Length; i++)
        {
            var sheet = layout.Pages[i];
            if (!layout.Compress && sheet.Mode == "original" && !scans.Contains((sheet.File, sheet.Page))) continue;
            var streams = doc.Pages[i].Contents.Elements;
            if (streams.Count < 2) continue;
            var last = streams.GetDictionary(streams.Count - 1);
            if (last?.Stream == null) continue;
            var commands = Encoding.ASCII.GetString(last.Stream.UnfilteredValue);
            if (!commands.Contains(" Tf") || !(commands.Contains("Tj") || commands.Contains("TJ")) || commands.Contains(" Do") ||
                commands.Contains("3 Tr")) continue;
            MakeInvisible(last);
            changed = true;
        }
        if (!changed) return null;
        using var copy = new MemoryStream();
        doc.Save(copy, false);
        return copy.ToArray();
    }
}
