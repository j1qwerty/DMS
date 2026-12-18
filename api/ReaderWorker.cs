using System.Diagnostics;
using System.Globalization;
using ImageMagick;
using UglyToad.PdfPig;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;
using PDFtoImage;

public sealed class ReaderWorker(IServiceScopeFactory factory, ILogger<ReaderWorker> log) : BackgroundService
{
    public record Word(string Text, double X, double Y, double W, double H);
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var scope = factory.CreateScope();
                if (await Run(scope.ServiceProvider.GetRequiredService<Work>(), stop)) continue;
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
            catch (Exception e) { log.LogError("Index worker unavailable: {Kind}", e.GetType().Name); }
            await Task.Delay(2500, stop);
        }
    }
    async Task<bool> Run(Work w, CancellationToken stop)
    {
        var db = w.Db; var stale = Now.AddMinutes(-10);
        var a = await db.Assets.Where(x => (x.State == "Queued" || x.State == "Running" && x.Heartbeat < stale)
            && db.Records.Any(r => r.Id == x.EntryId && !r.Deleted)).OrderBy(x => x.Id).FirstOrDefaultAsync(stop);
        if (a == null) return false;
        a.Version++; a.State = "Running"; a.Heartbeat = Now; await db.SaveChangesAsync(stop);
        var entry = await db.Records.SingleAsync(e => e.Id == a.EntryId, stop);
        w.TargetDept = entry.Department; w.Subject = entry; w.Edition = a.Edition; w.Category = "ocr"; w.C = await db.Set<Config>().SingleAsync(stop);
        var path = Documents.PathOf(w.Env, a);
        var actorId = a.RequestedBy ?? a.ActorId;
        w.User = await db.Users.Include(u => u.Role).SingleAsync(u => u.Id == actorId, stop);
        var isRetry = a.RequestedBy != null;
        try
        {
            Check(await Documents.Hash(path) == a.Sha, "Checksum mismatch");
            var preview = await PdfOcr.Preview(w, a);
            using var pdf = a.Mime == "application/pdf" ? PdfDocument.Open(path) : null;
            using var frames = pdf == null ? new MagickImageCollection(path) : null;
            var pending = a.RetryPage == null && !string.IsNullOrEmpty(a.PendingPages)
                ? (JsonSerializer.Deserialize<List<int>>(a.PendingPages, Json) ?? []).Where(p => p >= 1 && p <= (a.Count ?? 0)).Distinct().OrderBy(p => p).ToList()
                : null;
            var targets = a.RetryPage is int retryPage
                ? new List<int> { retryPage }
                : pending != null
                    ? pending.ToList()
                    : Enumerable.Range(a.Progress + 1, Math.Max(0, (a.Count ?? 0) - a.Progress)).ToList();
            foreach (var i in targets)
            {
                stop.ThrowIfCancellationRequested();
                var leaf = await db.Set<Leaf>().FirstOrDefaultAsync(p => p.AssetId == a.Id && p.Page == i, stop);
                bool isNew = leaf == null;
                if (leaf == null) { leaf = new Leaf { AssetId = a.Id, Page = i }; db.Add(leaf); }
                string outcome = "unchanged";
                bool changed = false;
                var tmp = Path.Combine(Documents.Root(w.Env), Guid.NewGuid() + ".png");
                try
                {
                    try
                    {
                        if (pdf != null)
                        {
                            var page = pdf.GetPage(i);
                            var words = page.GetWords(NearestNeighbourWordExtractor.Instance).Where(w => !string.IsNullOrWhiteSpace(w.Text)).OrderByDescending(x => Math.Round(x.BoundingBox.Bottom / 4)).ThenBy(x => x.BoundingBox.Left)
                                .Select(x => new Word(x.Text, x.BoundingBox.Left / page.Width, 1 - x.BoundingBox.Top / page.Height, x.BoundingBox.Width / page.Width, x.BoundingBox.Height / page.Height)).ToArray();
                            if (words.Length != 0 && leaf.Native.Length == 0)
                            {
                                leaf.Native = FormatLines(words); leaf.NativeBoxes = Pack(words);
                                Documents.Remember(w, a, leaf, "PDF", leaf.Native, leaf.NativeBoxes); changed = true;
                            }
                            using Stream src = preview == null ? File.OpenRead(path) : new MemoryStream(preview, false);
                            var dpi = Math.Clamp((int)(3000 * 72 / Math.Max(1, Math.Max(page.Width, page.Height))), 10, 220);
                            Conversion.SavePng(tmp, src, page: i - 1, options: new RenderOptions(Dpi: dpi));
                        }
                        else
                        {
                            var frame = frames![i - 1]; frame.AutoOrient(); frame.Write(tmp, MagickFormat.Png);
                        }
                        var (boxes, confidence, warn) = await Recognize(w, tmp, stop);
                        leaf.RecognitionFailed = false;
                        var candidate = FormatLines(boxes);
                        if (candidate.Length > 0 && !string.Equals(candidate, leaf.Machine, StringComparison.Ordinal))
                        {
                            leaf.Machine = candidate; leaf.Boxes = Pack(boxes); leaf.Confidence = confidence;
                            Documents.Remember(w, a, leaf, w.C.Engine, candidate, leaf.Boxes);
                            changed = true;
                            outcome = leaf.Correction != null ? "manual retained" : isNew ? "recognized" : "updated";
                        }
                        else if (candidate.Length == 0) outcome = "empty result retained prior text";
                        if (warn != "") a.Error = warn;
                        if (boxes.Length == 0 && leaf.Native == "") a.Error = "No text detected. Review required.";
                    }
                    catch (Exception e) when (!stop.IsCancellationRequested)
                    {
                        outcome = "failed retained prior text"; a.Error = "Recognition unavailable. Review or retry.";
                        log.LogWarning("OCR file {File} page {Page}: {Error}", a.Id, i, e.GetType().Name);
                        leaf.RecognitionFailed = true;
                    }
                    if (changed && !isNew) leaf.Version++;
                    if (isRetry && changed && leaf.Correction == null) leaf.Review = "Pending";
                    w.Log("ocr." + outcome, $"/files/{a.Id}/pages/{i}", outcome.StartsWith("failed") ? 500 : 200, a.Request.ToString(),
                        Pack(new { entry.Number, a.Edition, page = i, leaf.Version, source = w.C.Engine }));
                    if (pending != null)
                    {
                        pending.Remove(i);
                        a.PendingPages = pending.Count > 0 ? Pack(pending) : "";
                        a.Progress = (a.Count ?? 0) - pending.Count;
                    }
                    else
                    {
                        a.Progress = i;
                    }
                    a.Heartbeat = Now; a.Version++; await db.SaveChangesAsync(stop);
                }
                finally { File.Delete(tmp); }
                // Keep the worker's tracked graph bounded on long files.
                foreach (var tracked in db.ChangeTracker.Entries().Where(x => x.Entity is Leaf or TextRevision or Audit).ToArray())
                    tracked.State = EntityState.Detached;
            }
            var missing = await db.Set<Leaf>().AnyAsync(p => p.AssetId == a.Id && p.RecognitionFailed && p.Native == "" && p.Machine == "" && p.Correction == null, stop);
            a.State = missing ? "Failed" : "Completed"; a.Progress = a.Count ?? a.Progress;
        }
        catch (Exception e) when (!stop.IsCancellationRequested)
        {
            a.State = "Failed"; a.Error = e is Problem p ? p.Message : "Recognition failed. Check the OCR service and retry.";
            log.LogWarning("Index file {Id} failed: {Kind}", a.Id, e.GetType().Name);
        }
        a.RetryPage = null; a.PendingPages = ""; a.RequestedBy = null; a.Version++; w.Log("index." + a.State, "/files/" + a.Id, a.State == "Completed" ? 200 : 500, a.Request.ToString());
        await db.SaveChangesAsync(stop); await w.Notify(); return true;
    }
    static async Task<(Word[], double, string)> Recognize(Work w, string image, CancellationToken stop)
    {
        var info = new MagickImageInfo(image); var lang = w.C.Ocr;
        var exe = w.C.Engine == "PaddleOCR" ? w.Env["PaddleBridge"] ?? throw new Problem("Configure the OCR bridge") :
            w.Env["Tesseract"] ?? (OperatingSystem.IsWindows() ? @"C:\Program Files\Tesseract-OCR\tesseract.exe" : "tesseract");
        using var proc = new Process
        {
            StartInfo = new ProcessStartInfo(exe)
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardError = true,
                RedirectStandardOutput = true,
                StandardOutputEncoding = Encoding.UTF8,
                ArgumentList = { image, "stdout", "-l", lang }
            }
        };
        if (w.C.Engine == "Tesseract")
        {
            // Set the data directory explicitly. Avoid relying on a machine-wide configs/tsv file.
            var args = proc.StartInfo.ArgumentList;
            args.Add("--tessdata-dir"); args.Add(w.Env["Tessdata"] ?? Path.Combine(AppContext.BaseDirectory, "tessdata"));
            args.Add("-c"); args.Add("tessedit_create_tsv=1");
        }
        else proc.StartInfo.ArgumentList.Add("tsv");
        proc.Start();
        var output = proc.StandardOutput.ReadToEndAsync(stop); var errors = proc.StandardError.ReadToEndAsync(stop);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop); timeout.CancelAfter(TimeSpan.FromMinutes(3));
        try { await proc.WaitForExitAsync(timeout.Token); } catch { proc.Kill(true); throw; }
        var warning = (await errors).Contains("Failed loading language") ? "Some recognition languages are missing." : "";
        Check(proc.ExitCode == 0, "Recognition unavailable");
        var words = new List<Word>(); double confidence = 0;
        foreach (var row in (await output).Split('\n'))
        {
            var v = row.Split('\t', 12); if (v.Length != 12 || v[0] != "5" || string.IsNullOrWhiteSpace(v[11])) continue;
            double Num(int i) => double.Parse(v[i], CultureInfo.InvariantCulture);
            words.Add(new Word(v[11].Trim(), Num(6) / info.Width, Num(7) / info.Height, Num(8) / info.Width, Num(9) / info.Height)); confidence += Num(10);
        }
        return (words.ToArray(), confidence / Math.Max(1, words.Count), warning);
    }
    static string FormatLines(Word[] words)
    {
        if (words.Length == 0) return "";
        var heights = words.Where(w => w.H > 0).Select(w => w.H).OrderBy(h => h).ToArray();
        var medianH = heights.Length > 0 ? heights[heights.Length / 2] : 0.016;
        var lineTol = Math.Max(0.006, medianH * 0.6);
        var lines = new List<string>();
        var current = new List<string> { words[0].Text.Trim() };
        double anchorCy = words[0].Y + words[0].H / 2.0, avgH = Math.Max(words[0].H, 0.004), lineBottom = words[0].Y + words[0].H, prevLeft = words[0].X;
        for (int i = 1; i < words.Length; i++)
        {
            var w = words[i];
            var cy = w.Y + w.H / 2.0;
            var h = Math.Max(w.H, 0.004);
            var tol = Math.Max(lineTol, Math.Max(avgH * 0.58, h * 0.58));
            bool sameRow = Math.Abs(cy - anchorCy) <= tol;
            bool wrappedLeft = w.X + 0.01 < prevLeft && Math.Abs(cy - anchorCy) > tol * 0.45;
            bool colJump = cy < anchorCy - tol * 1.8;
            if (sameRow && !wrappedLeft && !colJump)
            {
                current.Add(w.Text.Trim());
                int n = current.Count;
                anchorCy = (anchorCy * (n - 1) + cy) / n;
                avgH = (avgH * (n - 1) + h) / n;
                lineBottom = Math.Max(lineBottom, w.Y + h);
                prevLeft = w.X;
            }
            else
            {
                lines.Add(string.Join(" ", current));
                var gap = w.Y - lineBottom;
                var stepH = Math.Max(medianH, Math.Max(avgH, h));
                if (!colJump && gap > stepH * 1.35) lines.Add("");
                current.Clear();
                current.Add(w.Text.Trim());
                anchorCy = cy; avgH = h; lineBottom = w.Y + h; prevLeft = w.X;
            }
        }
        if (current.Count > 0) lines.Add(string.Join(" ", current));
        return string.Join("\n", lines);
    }
}
