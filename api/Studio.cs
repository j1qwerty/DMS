using ImageMagick;
using PdfSharp.Drawing;
using PdfSharp.Pdf;
using PdfSharp.Pdf.IO;
using PDFtoImage;

public static class Studio
{
    public record Sheet(string Key, int File, int Page, int Turn = 0, string Mode = "original", bool Edited = false);
    static bool IsEdited(int baseAssetId, int fileId, int turn, string mode) =>
        fileId != baseAssetId || turn != 0 || mode != "original";
    public record Edit(int Version, int RecordVersion, string Action, int Index = 0, int To = 0,
        int? Source = null, int First = 1, int? Last = null, string? Mode = null);
    public record Publish(int Version, int RecordVersion, Guid Request, bool Compress, string Reason);
    public record Review(int Version, int RecordVersion, string Decision, string? Reason);
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/files/{id:int}/studio", Read).Gate("studio.edit").WithSummary("Load the saved layout of this file edition");
        api.MapPut("/files/{id:int}/studio", Change).Gate("studio.edit").WithSummary("Edit page order, replace, insert, remove, duplicate, rotate, enhance, undo, redo or reset");
        api.MapPost("/files/{id:int}/publish", Build).Gate("studio.publish").WithSummary("Publish a new PDF from the saved layout, retaining every prior edition");
        api.MapPost("/files/{id:int}/review", Decide).Gate("documents.review").WithSummary("Review a published PDF independently of record verification");
        api.MapGet("/files/{id:int}/render/{page:int}", async (Work w, int id, int page, int? width, string? mode) =>
        {
            var a = Found(await w.Db.Assets.FindAsync(id)); await w.Record(a.EntryId);
            Check(page >= 1 && page <= a.Count);
            var bytes = Raster(w, a, page, Math.Clamp(width ?? 300, 100, 2200), mode ?? "original", 84,
                await PdfOcr.Preview(w, a));
            return Results.File(bytes, "image/jpeg");
        }).Gate("documents.preview").Produces(200, typeof(Stream), "image/jpeg");
    }
    static async Task<(Asset, Entry, LayoutDraft?)> Open(Work w, int id)
    {
        w.Need(w.Can("documents.preview") && w.Can("studio.edit"));
        var a = Found(await w.Db.Assets.FindAsync(id)); var r = await w.Record(a.EntryId);
        await Registry.Editable(w, r, true);
        if (!w.C.Maps) Check(!await w.Db.Masters.AnyAsync(m => m.Id == a.Size && m.Code == "A0"), "Unavailable", 404);
        Check(a.Current && a.Count > 0 && a.State == "Completed", "Open a current, processed edition", 409);
        return (a, r, await w.Db.Set<LayoutDraft>().SingleOrDefaultAsync(x => x.AssetId == id));
    }
    static List<Sheet> Initial(Asset a) => Enumerable.Range(1, a.Count!.Value).Select(i => new Sheet($"{a.Id}.{i}", a.Id, i)).ToList();
    static List<Sheet> Layout(Asset a, LayoutDraft? draft) => draft == null ? Initial(a) : JsonSerializer.Deserialize<List<Sheet>>(draft.Layout, Json)!;
    static object Result(Asset a, LayoutDraft? draft)
    {
        var pages = Layout(a, draft);
        return new { version = draft?.Version ?? 0, pages, undo = draft?.Undo.Length > 0, redo = draft?.Redo.Length > 0, dirty = !pages.SequenceEqual(Initial(a)) };
    }
    static async Task Protect(Work w, Asset a, List<Sheet> pages)
    {
        var approved = await w.Db.Set<Leaf>().Where(x => x.AssetId == a.Id && x.Review == "Approved").Select(x => x.Page).ToArrayAsync();
        Check(approved.All(n => pages.Contains(new Sheet($"{a.Id}.{n}", a.Id, n))), "Approved pages must remain unchanged", 409);
    }
    internal static async Task<object> Read(Work w, int id)
    {
        var (a, _, draft) = await Open(w, id);
        return Result(a, draft);
    }
    internal static async Task<object> Change(Work w, int id, Edit e)
    {
        var (a, r, existing) = await Open(w, id); Match(r, e.RecordVersion);
        Check((existing?.Version ?? 0) == e.Version, "Layout changed. Reload.", 409);
        var d = existing ?? new LayoutDraft { AssetId = id, Version = 0, Layout = Pack(Initial(a)) };
        var pages = Layout(a, d); Check(e.Index >= 0 && e.Index < pages.Count);
        var current = pages[e.Index];
        switch (e.Action)
        {
            case "move":
                Check(e.To >= 0 && e.To < pages.Count); pages.RemoveAt(e.Index); pages.Insert(e.To, current); break;
            case "duplicate":
                pages.Insert(e.Index + 1, current with { Key = Guid.NewGuid().ToString("N") }); break;
            case "rotate":
                var turn = (current.Turn + 90) % 360;
                pages[e.Index] = current with { Turn = turn, Edited = IsEdited(a.Id, current.File, turn, current.Mode) };
                break;
            case "enhance":
                Check(e.Mode is "original" or "contrast" or "gray" or "bw");
                pages[e.Index] = current with { Mode = e.Mode!, Edited = IsEdited(a.Id, current.File, current.Turn, e.Mode!) };
                break;
            case "remove":
                Check(pages.Count > 1, "Keep at least one page"); pages.RemoveAt(e.Index); break;
            case "insert" or "append" or "replace":
                var src = Found(await w.Db.Assets.SingleOrDefaultAsync(x => x.EntryId == a.EntryId && x.Id == e.Source));
                var mapSize = await w.Db.Masters.Where(m => m.Group == "Size" && m.Code == "A0").Select(m => m.Id).SingleAsync();
                Check((src.Size == mapSize) == (a.Size == mapSize), "Keep A0 maps as separate attachments on the same record");
                var end = e.Last ?? src.Count ?? 0; Check(e.First > 0 && end >= e.First && end <= src.Count);
                if (e.Action == "replace") pages.RemoveAt(e.Index);
                var pos = e.Action == "append" ? pages.Count : e.Index;
                pages.InsertRange(pos, Enumerable.Range(e.First, end - e.First + 1).Select(p =>
                    new Sheet(Guid.NewGuid().ToString("N"), src.Id, p, Edited: src.Id != a.Id)));
                break;
            case "reset": pages = Initial(a); break;
            case "undo" or "redo":
                var target = e.Action == "undo" ? d.Undo : d.Redo;
                Check(target != "", "No saved change"); pages = JsonSerializer.Deserialize<List<Sheet>>(target, Json)!; break;
            default: throw new Problem("Unknown layout action");
        }
        Check(pages.Count is > 0 and <= 3000);
        await Protect(w, a, pages);
        var next = Pack(pages);
        if (next == d.Layout) return Result(a, existing);
        if (e.Action == "undo") { d.Redo = d.Layout; d.Undo = ""; }
        else { d.Undo = d.Layout; d.Redo = ""; }
        d.Layout = next; d.Version++; d.Editor = w.User.Id;
        if (existing == null) w.Db.Add(d);
        // A concurrent publish must see either this complete layout or a conflict.
        a.Version++; r.Version++;
        w.Detail = Pack(new { r.Number, a.Edition, file = id, operation = e.Action, from = e.Index + 1, to = e.To + 1, e.Source, e.First, e.Last, e.Mode, pages = pages.Count, d.Version });
        w.Edition = a.Edition; w.EventName = "studio." + e.Action;
        return Result(a, d);
    }
    static async Task Decide(Work w, int id, Review b)
    {
        var a = Found(await w.Db.Assets.FindAsync(id)); var r = await w.Record(a.EntryId);
        Match(a, b.Version); Match(r, b.RecordVersion);
        w.Need(w.Can("documents.preview") && a.ActorId != w.User.Id && r.Maker != w.User.Id);
        Check(r.Status is "Captured" or "Indexed" or "Pending Verification");
        Check(a.Current && a.State == "Completed" && a.Review == "Pending" && b.Decision is "Approved" or "Rejected");
        if (b.Decision == "Rejected") Check(!string.IsNullOrWhiteSpace(b.Reason), "A reason is required");
        a.Review = b.Decision; a.Version++;
        Registry.Track(w, r, "PDF " + b.Decision, r.Status, b.Reason ?? "");
        w.Edition = a.Edition; w.EventName = "studio.review." + b.Decision;
    }
    static async Task<object> Build(Work w, int id, Publish b)
    {
        Check(b.Request != Guid.Empty && !string.IsNullOrWhiteSpace(b.Reason), "Describe the changes");
        var replay = await w.Db.Assets.SingleOrDefaultAsync(a => a.Request == b.Request && a.ParentId == id && a.ActorId == w.User.Id);
        if (replay != null) { await w.Record(replay.EntryId); return new { replay.Id, replay.Edition }; }
        var (original, r, draft) = await Open(w, id); Match(r, b.RecordVersion);
        Check((draft?.Version ?? 0) == b.Version, "Layout changed. Reload.", 409);
        var pages = Layout(original, draft);
        Check(w.C.Types.Split(',').Contains("pdf"), "PDF is disabled");
        Check(b.Compress || original.Mime != "application/pdf" || !pages.SequenceEqual(Initial(original)), "No page changes to publish");
        await Protect(w, original, pages);
        var ids = pages.Select(p => p.File).Distinct().ToArray();
        var sources = await w.Db.Assets.Where(a => a.EntryId == r.Id && ids.Contains(a.Id)).ToDictionaryAsync(a => a.Id);
        Check(sources.Count == ids.Length && sources.Values.All(a => a.State == "Completed" ||
            a.SourceOnly && a.State == "Failed" && a.Progress == a.Count), "Wait for page processing to finish");
        var mapId = await w.Db.Masters.Where(m => m.Group == "Size" && m.Code == "A0").Select(m => m.Id).SingleAsync();
        Check(sources.Values.All(a => (a.Size == mapId) == (original.Size == mapId)), "Publish maps and documents separately");
        foreach (var src in sources.Values) Check(await Documents.Hash(Documents.PathOf(w.Env, src)) == src.Sha, "Source checksum changed");
        var leaves = await w.Db.Set<Leaf>().Where(x => ids.Contains(x.AssetId)).ToDictionaryAsync(x => (x.AssetId, x.Page));
        Check(pages.All(p => leaves.TryGetValue((p.File, p.Page), out var l) && l.Review != "Rejected"), "Replace rejected or missing pages");
        if (b.Compress) Check(pages.All(p => leaves[(p.File, p.Page)].Review != "Approved"), "Approved pages cannot be recompressed");
        var file = new Asset
        {
            EntryId = r.Id,
            ParentId = id,
            Size = original.Size,
            Request = b.Request,
            ActorId = w.User.Id,
            Name = Path.GetFileNameWithoutExtension(original.Name) + ".pdf",
            Edition = original.Edition + 1,
            Review = "Pending",
            Mime = "application/pdf",
            Count = pages.Count,
            Path = Path.Combine(w.C.Folder, Guid.NewGuid().ToString("N") + ".pdf"),
            Provenance = Pack(new { parent = id, layout = b.Version, b.Compress, invisibleOcr = true, pages })
        };
        var path = Documents.PathOf(w.Env, file);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        w.AfterRollback = () => File.Delete(path);
        var imports = new Dictionary<int, PdfDocument>();
        var previews = new Dictionary<int, byte[]?>();
        var pendingPages = new List<int>();
        try
        {
            using var output = new PdfDocument();
            foreach (var sheet in pages)
            {
                var src = sources[sheet.File]; var leaf = leaves[(sheet.File, sheet.Page)];
                if (!previews.TryGetValue(src.Id, out var preview))
                    previews[src.Id] = preview = await PdfOcr.Preview(w, src);
                PdfPage page;
                if (src.Mime == "application/pdf" && sheet.Mode == "original" && !b.Compress)
                {
                    if (!imports.TryGetValue(src.Id, out var doc))
                    {
                        doc = preview == null
                            ? PdfReader.Open(Documents.PathOf(w.Env, src), PdfDocumentOpenMode.Import)
                            : PdfReader.Open(new MemoryStream(preview, false), PdfDocumentOpenMode.Import);
                        imports.Add(src.Id, doc);
                    }
                    page = output.AddPage(doc.Pages[sheet.Page - 1]);
                    if (leaf.Native.Length == 0 && page.Rotate == 0) TextLayer(page, leaf);
                }
                else
                {
                    var bytes = Raster(w, src, sheet.Page, b.Compress ? 1500 : 2600, sheet.Mode, b.Compress ? 65u : 93u, preview);
                    using var stream = new MemoryStream(bytes, 0, bytes.Length, false, true); using var image = XImage.FromStream(stream);
                    page = output.AddPage();
                    page.Width = XUnit.FromPoint(image.PixelWidth * .4); page.Height = XUnit.FromPoint(image.PixelHeight * .4);
                    using (var graphics = XGraphics.FromPdfPage(page)) graphics.DrawImage(image, 0, 0, page.Width.Point, page.Height.Point);
                    TextLayer(page, leaf);
                }
                page.Rotate = (page.Rotate + sheet.Turn) % 360;
                bool needsReprocess = sheet.Edited || IsEdited(original.Id, sheet.File, sheet.Turn, sheet.Mode);
                if (needsReprocess)
                {
                    pendingPages.Add(output.PageCount);
                    // Corrections follow their source page identity, independent of its new ordinal.
                    if (leaf.Correction != null) file.Pages.Add(new Leaf { Page = output.PageCount, Correction = leaf.Correction });
                }
                else
                {
                    file.Pages.Add(new Leaf
                    {
                        Page = output.PageCount,
                        Native = leaf.Native,
                        NativeBoxes = leaf.NativeBoxes,
                        Machine = leaf.Machine,
                        Boxes = leaf.Boxes,
                        Confidence = leaf.Confidence,
                        Correction = leaf.Correction,
                        CorrectionBoxes = leaf.CorrectionBoxes,
                        RecognitionFailed = leaf.RecognitionFailed,
                        Review = "Pending"
                    });
                }
            }
            output.Save(path);
        }
        finally { foreach (var doc in imports.Values) doc.Dispose(); }
        file.Bytes = new FileInfo(path).Length; Check(file.Bytes > 0 && file.Bytes <= w.C.MaxBytes, "PDF exceeds the upload limit");
        using (var check = UglyToad.PdfPig.PdfDocument.Open(path))
            Check(check.NumberOfPages == pages.Count, "The saved PDF is incomplete. Your previous edition is unchanged.", 409);
        file.Sha = await Documents.Hash(path);
        Check(file.Sha != original.Sha, "Identical edition", 409);
        if (pendingPages.Count > 0)
        {
            file.PendingPages = Pack(pendingPages);
            file.Progress = pages.Count - pendingPages.Count;
            file.State = "Queued";
        }
        else
        {
            file.PendingPages = "";
            file.Progress = pages.Count;
            var missing = file.Pages.Any(p => p.RecognitionFailed && p.Native == "" && p.Machine == "" && p.Correction == null);
            file.State = missing ? "Failed" : "Completed";
        }
        original.Current = false; original.Version++;
        w.Db.Add(file);
        Registry.Track(w, r, "publish", "In Progress", b.Reason, true);
        await w.Db.SaveChangesAsync();
        foreach (var p in file.Pages)
        {
            if (p.Correction != null) Documents.Remember(w, file, p, "Inherited", p.Correction, p.CorrectionBoxes ?? "[]");
            if (p.Native.Length > 0) Documents.Remember(w, file, p, "Inherited PDF", p.Native, p.NativeBoxes);
            if (p.Machine.Length > 0) Documents.Remember(w, file, p, "Inherited OCR", p.Machine, p.Boxes);
        }
        await Operations.Progress(w, r);
        w.Edition = file.Edition; w.EventName = "studio.publish";
        w.Detail = Pack(new { r.Number, r.Revision, previous = id, file.Id, file.Edition, file.Count, file.Sha, b.Compress, b.Reason, reprocessedPages = pendingPages });
        return new { file.Id, file.Edition };
    }
    static void TextLayer(PdfPage page, Leaf leaf)
    {
        if (!OperatingSystem.IsWindows()) return;
        var words = JsonSerializer.Deserialize<ReaderWorker.Word[]>(leaf.Machine.Length > 0 ? leaf.Boxes : leaf.NativeBoxes, Json) ?? [];
        if (words.Length == 0) return;
        var previous = page.Contents.Elements.Count;
        using (var graphics = XGraphics.FromPdfPage(page, XGraphicsPdfPageOptions.Append))
        {
            foreach (var word in words)
            {
                var font = new XFont("Arial", Math.Max(1, word.H * page.Height.Point), XFontStyleEx.Regular, XPdfFontOptions.UnicodeDefault);
                graphics.DrawString(word.Text, font, XBrushes.Black, word.X * page.Width.Point, (word.Y + word.H) * page.Height.Point);
            }
        }
        var streams = page.Contents.Elements;
        Check(streams.Count > previous, "Missing OCR layer");
        PdfOcr.MakeInvisible(Found(streams.GetDictionary(streams.Count - 1)));
    }
    static byte[] Raster(Work w, Asset a, int page, int width, string mode, uint quality, byte[]? preview)
    {
        var path = Documents.PathOf(w.Env, a);
        using var frames = new MagickImageCollection();
        if (a.Mime == "application/pdf")
        {
            using Stream src = preview == null ? File.OpenRead(path) : new MemoryStream(preview, false);
            using var output = new MemoryStream();
            Conversion.SavePng(output, src, page: page - 1, options: new RenderOptions(Width: width, WithAspectRatio: true));
            frames.Read(output.ToArray());
        }
        else frames.Read(path);
        var image = frames[a.Mime == "application/pdf" ? 0 : page - 1];
        image.AutoOrient();
        if (image.Width > width) image.Resize((uint)width, 0);
        if (mode == "gray") image.ColorSpace = ColorSpace.Gray;
        if (mode == "bw") image.Threshold(new Percentage(58));
        if (mode == "contrast") image.Contrast();
        image.Quality = quality;
        return image.ToByteArray(MagickFormat.Jpeg);
    }
}
