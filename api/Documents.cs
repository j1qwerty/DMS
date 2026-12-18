using ImageMagick;
using System.Text.RegularExpressions;
using UglyToad.PdfPig;

public static class Documents
{
    public record Finish(string Name, string Mime, string Sha, long Bytes, int Version, int? Replaces, int? BatchId, string? Provenance, bool SourceOnly = false, int? StudioFile = null, Studio.Edit? Edit = null, int? Size = null);
    public record PageEdit(int Version, int RecordVersion, string? Text, string? Review);
    public record Retry(int Version, int RecordVersion, int? Page = null);
    public static void Remember(Work w, Asset asset, Leaf leaf, string origin, string text, string boxes)
    {
        w.Db.Add(new TextRevision
        {
            AssetId = asset.Id,
            Page = leaf.Page,
            Origin = origin,
            Text = text,
            Boxes = boxes,
            ActorId = w.User?.Id ?? asset.RequestedBy ?? asset.ActorId,
            Actor = w.User?.Name ?? "OCR"
        });
    }
    public static string Root(IConfiguration env) => Path.GetFullPath(env["Vault"] ?? ".vault");
    static string Part(Work w, int id, Guid key) => Path.Combine(Root(w.Env), "staging", $"{w.User.Id}-{id}-{key:N}.part");
    public static string PathOf(IConfiguration env, Asset a) => Path.Combine(Root(env), a.Path);
    public static async Task<string> Hash(string path)
    {
        await using var file = File.OpenRead(path); return Convert.ToHexString(await SHA256.HashDataAsync(file));
    }
    public static IQueryable<Leaf> TextMatches(Db db, string query)
    {
        var phrase = Regex.Replace(query.Trim(), @"\s+", " ");
        var pages = db.Set<Leaf>();
        if (!phrase.Contains(' '))
            return pages.Where(p => p.Native.Contains(phrase) || p.Machine.Contains(phrase) ||
                (p.Correction != null && p.Correction.Contains(phrase)));

        // Normalize separators in SQL for earlier PDF indexes and multiline manual corrections.
        return pages.Where(p =>
            p.Native.Replace("\t", " ").Replace("\r", " ").Replace("\n", " ").Replace("\u00a0", " ")
                .Replace("  ", " ").Replace("  ", " ").Replace("  ", " ").Replace("  ", " ").Contains(phrase) ||
            p.Machine.Replace("\t", " ").Replace("\r", " ").Replace("\n", " ").Replace("\u00a0", " ")
                .Replace("  ", " ").Replace("  ", " ").Replace("  ", " ").Replace("  ", " ").Contains(phrase) ||
            (p.Correction != null && p.Correction.Replace("\t", " ").Replace("\r", " ").Replace("\n", " ").Replace("\u00a0", " ")
                .Replace("  ", " ").Replace("  ", " ").Replace("  ", " ").Replace("  ", " ").Contains(phrase)));
    }
    public static void Map(RouteGroupBuilder api)
    {
        const string upload = "/records/{id:int}/uploads/{key:guid}";
        api.MapGet(upload, async (Work w, int id, Guid key) =>
        {
            await w.Record(id); var file = new FileInfo(Part(w, id, key));
            return new { offset = file.Exists ? file.Length : 0, complete = await w.Db.Assets.AnyAsync(a => a.EntryId == id && a.ActorId == w.User.Id && a.Request == key) };
        }).Gate("documents.capture");
        api.MapPut(upload, Chunk).Accepts<Stream>("application/octet-stream").Gate("documents.capture").WithSummary("Append up to 2 MiB at an exact byte offset");
        api.MapDelete(upload, async (Work w, int id, Guid key) => { await w.Record(id); File.Delete(Part(w, id, key)); }).Gate("documents.capture");
        api.MapPost(upload + "/finish", Complete).Gate("documents.capture");
        api.MapGet("/files/{id:int}/preview", async (Work w, int id) => await Content(w, id, false)).Gate("documents.preview").Produces(200, typeof(Stream), "application/octet-stream");
        api.MapGet("/files/{id:int}/download", async (Work w, int id) => await Content(w, id, true)).Gate("documents.download").Produces(200, typeof(Stream), "application/octet-stream");
        api.MapGet("/files/{id:int}/pages/{page:int}", async (Work w, int id, int page) =>
        {
            await Get(w, id); return Found(await w.Db.Set<Leaf>().SingleOrDefaultAsync(p => p.AssetId == id && p.Page == page));
        }).Gate("documents.preview");
        api.MapGet("/files/{id:int}/pages/{page:int}/history", async (Work w, int id, int page) =>
        {
            await Get(w, id);
            return await w.Db.Set<TextRevision>().Where(x => x.AssetId == id && x.Page == page).OrderByDescending(x => x.Id)
                .Select(x => new { x.Id, x.ActorId, x.Actor, x.At, x.Origin, x.Text }).ToListAsync();
        }).Gate("documents.preview").WithSummary("Read immutable page text revisions");
        api.MapGet("/files/{id:int}/matches", async (Work w, int id, string q) =>
        {
            await Get(w, id); Check(!string.IsNullOrWhiteSpace(q) && q.Length <= 250);
            return await TextMatches(w.Db, q).Where(p => p.AssetId == id).OrderBy(p => p.Page).Select(p => p.Page).ToArrayAsync();
        }).Gate("documents.preview");
        api.MapGet("/files/{id:int}/image/{page:int}", async (Work w, int id, int page) =>
        {
            var (a, _) = await Get(w, id); Check(a.Mime == "image/tiff" && page > 0 && page <= a.Count);
            using var frames = new MagickImageCollection(PathOf(w.Env, a));
            return Results.File(frames[page - 1].ToByteArray(MagickFormat.Png), "image/png");
        }).Gate("documents.preview");
        api.MapPut("/files/{id:int}/pages/{page:int}", async (Work w, int id, int page, PageEdit b) =>
        {
            var (a, r) = await Get(w, id); Match(r, b.RecordVersion); Check(a.Current && a.State == "Completed");
            var p = Found(await w.Db.Set<Leaf>().SingleOrDefaultAsync(p => p.AssetId == id && p.Page == page)); Match(p, b.Version);
            w.EventName = b.Review == null ? "ocr.correct" : "review.page";
            if (b.Review != null)
            {
                w.Need(w.Can("documents.review") && r.Maker != w.User.Id && a.ActorId != w.User.Id);
                Check(r.Status is "Captured" or "Indexed" or "Pending Verification" && b.Review is "Approved" or "Rejected");
                p.Review = b.Review; Registry.Track(w, r, "page " + b.Review, r.Status);
            }
            else
            {
                w.Need(w.Can("documents.correct")); await Registry.Editable(w, r);
                Check(p.Review != "Approved" && !string.IsNullOrWhiteSpace(b.Text) && b.Text.Length <= 200000, "Enter page text");
                if (b.Text == (p.Correction ?? (p.Machine.Length > 0 ? p.Machine : p.Native)))
                {
                    w.Detail = Pack(new { id, page, result = "unchanged" }); return;
                }
                p.Correction = b.Text; p.CorrectionBoxes = p.Machine.Length > 0 ? p.Boxes : p.NativeBoxes; p.Review = "Pending";
                Remember(w, a, p, "Manual", b.Text!, p.Machine.Length > 0 ? p.Boxes : p.NativeBoxes);
                Registry.Track(w, r, "correct", r.Status, "", true);
            }
            p.Version++;
        }).Gate("documents.preview");
        api.MapPost("/files/{id:int}/retry", async (Work w, int id, Retry b) =>
        {
            var (a, r) = await Get(w, id); Match(r, b.RecordVersion); Match(a, b.Version); await Registry.Editable(w, r, true);
            Check((a.Current || a.SourceOnly) && a.State is "Completed" or "Failed" && !await w.Db.Set<Leaf>().AnyAsync(p => p.AssetId == id && (b.Page == null || p.Page == b.Page) && p.Review == "Approved"));
            Check(b.Page == null || (a.State == "Completed" || a.Progress == a.Count) && b.Page >= 1 && b.Page <= a.Count);
            a.RetryPage = b.Page; if (b.Page == null) a.PendingPages = ""; a.RequestedBy = w.User.Id;
            a.State = "Queued"; a.Progress = 0; a.Version++; a.Error = "";
            w.EventName = b.Page == null ? "ocr.retry-file" : "ocr.retry-page"; w.Detail = Pack(new { r.Number, a.Id, a.Edition, b.Page, result = "queued" });
            r.Version++;
        }).Gate("documents.retry");
    }
    static async Task<(Asset, Entry)> Get(Work w, int id)
    {
        var a = Found(await w.Db.Assets.FindAsync(id)); w.Edition = a.Edition; return (a, await w.Record(a.EntryId));
    }
    static async Task<IResult> Content(Work w, int id, bool download)
    {
        var (a, r) = await Get(w, id);
        w.Detail = Pack(new { r.Number, a.Edition, a.Sha });
        if (!download && (await PdfOcr.Preview(w, a)) is byte[] preview)
            return Results.File(preview, a.Mime, enableRangeProcessing: true);
        return Results.File(PathOf(w.Env, a), a.Mime, download ? a.Name : null, enableRangeProcessing: true);
    }
    static async Task<object> Chunk(Work w, int id, Guid key, long offset, HttpRequest request)
    {
        var r = await w.Record(id); await Registry.Editable(w, r, true);
        Check(request.ContentType == "application/octet-stream" && request.ContentLength is > 0 and <= 2097152 && offset >= 0 && offset + request.ContentLength <= w.C.MaxBytes, "Invalid chunk size");
        var path = Part(w, id, key); Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await using var file = new FileStream(path, FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, 81920, true);
        Check(file.Length == offset, "Offset changed", 409); file.Position = offset;
        try { await request.Body.CopyToAsync(file, request.HttpContext.RequestAborted); }
        catch { file.SetLength(offset); throw; }
        return new { offset = file.Position };
    }
    static async Task<object> Complete(Work w, int id, Guid key, Finish b)
    {
        var r = await w.Record(id);
        var prior = await w.Db.Assets.FirstOrDefaultAsync(x => x.Request == key && x.EntryId == id && x.ActorId == w.User.Id);
        if (prior != null)
        {
            if (b.StudioFile is int target)
            {
                Check(prior.SourceOnly && await w.Db.Assets.AnyAsync(x => x.Id == target && x.EntryId == id));
                return await Studio.Read(w, target);
            }
            return new { prior.Id, r.Version, prior.Count };
        }
        Check((b.StudioFile == null && b.Edit == null) ||
            (b.SourceOnly && b.StudioFile != null && b.Edit?.Action is "insert" or "append" or "replace"), "Invalid layout import");
        Match(r, b.Version); Check(r.BatchId == b.BatchId, "Assignment changed", 409); await Registry.Editable(w, r, true);
        Check(key != Guid.Empty && b.Bytes > 0 && b.Bytes <= w.C.MaxBytes && b.Name == Path.GetFileName(b.Name) && b.Name.Length is > 0 and <= 200 && !b.Name.Any(char.IsControl));
        var ext = Path.GetExtension(b.Name).TrimStart('.').ToLowerInvariant();
        Check(w.C.Types.Split(',').Contains(ext), "Unsupported file type");
        var path = Part(w, id, key);
        Check(File.Exists(path) && new FileInfo(path).Length == b.Bytes, "Incomplete upload");
        var sha = await Hash(path); Check(sha.Equals(b.Sha, StringComparison.OrdinalIgnoreCase), "Checksum mismatch");
        var mime = ext switch { "pdf" => "application/pdf", "jpg" or "jpeg" => "image/jpeg", "png" => "image/png", _ => "image/tiff" };
        Check(b.Mime == mime || string.IsNullOrEmpty(b.Mime), "File type mismatch");
        int count;
        try
        {
            using var stream = File.OpenRead(path); var header = new byte[8]; stream.ReadExactly(header);
            if (ext == "pdf")
            {
                Check(header.AsSpan().StartsWith("%PDF-"u8)); using var doc = PdfDocument.Open(path); count = doc.NumberOfPages;
            }
            else
            {
                Check(mime switch
                {
                    "image/png" => header.SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }),
                    "image/jpeg" => header[0] == 255 && header[1] == 216 && header[2] == 255,
                    _ => header.AsSpan().StartsWith("II*\0"u8) || header.AsSpan().StartsWith("MM\0*"u8)
                });
                using var frames = new MagickImageCollection(path); count = frames.Count;
                Check(frames.All(i => (long)i.Width * i.Height <= 120000000));
            }
            Check(count is > 0 and <= 3000);
        }
        catch (Exception) { throw new Problem("Unreadable or invalid document"); }
        if (b.SourceOnly) { w.Need(w.Can("studio.edit")); Check(b.Replaces == null); }
        var size = b.Size ?? r.Size;
        if (b.StudioFile is int studioId)
            size = Found(await w.Db.Assets.SingleOrDefaultAsync(a => a.Id == studioId && a.EntryId == id)).Size;
        int edition = 1;
        if (b.Replaces != null)
        {
            var prev = Found(await w.Db.Assets.Include(x => x.Pages).SingleOrDefaultAsync(a => a.Id == b.Replaces && a.EntryId == id && a.Current));
            Check(prev.Pages.All(p => p.Review != "Approved") && prev.State is not ("Queued" or "Running"), "Version locked");
            Check(prev.Sha != sha, "This version is identical", 409);
            Check(b.Size == null || b.Size == prev.Size, "A replacement must keep its paper size");
            size = prev.Size;
            prev.Current = false; prev.Version++; edition = prev.Edition + 1;
        }
        var paper = await Admin.Ref(w, "Size", size);
        Check(paper.Code != "A0" || w.C.Maps, "Map uploads are disabled", 404);
        Check((b.Provenance?.Length ?? 0) <= 64000);
        var a = new Asset
        {
            Request = key,
            EntryId = id,
            ActorId = w.User.Id,
            Edition = edition,
            Size = size,
            ParentId = b.Replaces,
            SourceOnly = b.SourceOnly,
            Current = !b.SourceOnly,
            Review = b.Replaces != null && mime == "application/pdf" ? "Pending" : "Original",
            Bytes = b.Bytes,
            Sha = sha,
            Count = count,
            Name = b.Name,
            Mime = mime,
            Path = Path.Combine(w.C.Folder, Guid.NewGuid().ToString("N") + "." + ext),
            Provenance = b.Provenance ?? ""
        };
        var dest = PathOf(w.Env, a); Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
        File.Copy(path, dest); w.AfterRollback = () => File.Delete(dest);
        try
        {
            Check(await Hash(dest) == sha, "Checksum mismatch");
            w.Db.Add(a);
            if (!b.SourceOnly) Registry.Track(w, r, "upload", "In Progress", "", true);
            await w.Db.SaveChangesAsync(); if (!b.SourceOnly) await Operations.Progress(w, r);
        }
        catch { File.Delete(dest); throw; }
        w.Edition = a.Edition; w.EventName = b.SourceOnly ? "studio.import" : b.Replaces == null ? "documents.upload" : "documents.replace";
        w.Detail = Pack(new { r.Number, a.Id, a.Sha, a.Edition, paper = paper.Code }); w.AfterCommit = () => File.Delete(path);
        if (b.StudioFile is int file)
        {
            Check(await w.Db.Assets.AnyAsync(x => x.Id == file && x.EntryId == id), "Choose a file in this record");
            w.Log("studio.import", $"/files/{a.Id}", 200, key.ToString());
            return await Studio.Change(w, file, b.Edit! with { Source = a.Id });
        }
        return new { a.Id, r.Version, a.Count };
    }
}
