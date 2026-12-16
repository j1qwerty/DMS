using System.IO.Compression;
using System.Net.Http.Headers;
using Renci.SshNet;
public static class Operations
{
    public record BatchData(string Name, int Department, int Institution, string Source, string Priority, DateOnly? Due, string Remarks);
    public record Assign(int Version, int? Operator, int[] Add, int[] Remove, string Reason, string? Status);
    public record Job(int Version, string? Reference);
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/batches", async (Work w, int? page, int? take, bool? mine, string? q, string? status) =>
        {
            var query = w.Db.Set<Batch>().Where(b => (w.Dept == null || b.Department == w.Dept) && (q == null || b.Name.Contains(q)) && (status == null || b.Status == status));
            if (mine == true || !w.Can("batches.manage") && !w.Can("batches.assign") && !w.Can("reports.view"))
                query = query.Where(b => b.Operator == w.User.Id && b.Status != "Cancelled" && b.Status != "Completed" && b.Status != "On Hold");
            var records = w.Visible;
            return await Paged(query.OrderByDescending(b => b.Id).Select(b => new
            {
                batch = b,
                records = records.Count(r => r.BatchId == b.Id),
                files = records.Where(r => r.BatchId == b.Id).SelectMany(r => r.Files).Count(a => a.Current),
                pages = records.Where(r => r.BatchId == b.Id).SelectMany(r => r.Files).Where(a => a.Current).Sum(a => a.Count ?? 0),
                failed = records.Where(r => r.BatchId == b.Id).SelectMany(r => r.Files).Count(a => a.Current && a.State == "Failed"),
                captured = records.Count(r => r.BatchId == b.Id && r.Files.Any(a => a.Current && a.State == "Completed")),
                indexed = records.Count(r => r.BatchId == b.Id && r.Events.Any(e => e.Action == "index")),
                verified = records.Count(r => r.BatchId == b.Id && (r.Status == "Verified" || r.Status == "Uploaded" || r.Status == "Upload Pending" || r.Status == "Archived")),
                rejected = records.Count(r => r.BatchId == b.Id && r.Status == "Rejected"),
                rework = records.Count(r => r.BatchId == b.Id && r.Status == "Rework"),
                uploaded = records.Count(r => r.BatchId == b.Id && (r.Status == "Uploaded" || r.Status == "Archived"))
            }), page, take);
        }).Gate("batches.view");
        api.MapPost("/batches", async (Work w, BatchData b) =>
        {
            await Admin.Ref(w, "Department", b.Department); await Admin.Ref(w, "Institution", b.Institution);
            Check(!string.IsNullOrWhiteSpace(b.Name) && !string.IsNullOrWhiteSpace(b.Source));
            var row = new Batch { Name = b.Name, Department = b.Department, Institution = b.Institution, Priority = b.Priority, Source = b.Source, Due = b.Due, Remarks = b.Remarks };
            w.Db.Add(row); await w.Db.SaveChangesAsync(); Event(w, "Batch", row.Id, row.Department, "Created", row.Name); return row;
        }).Gate("batches.manage");
        api.MapPut("/batches/{id:int}", Update).Gate("batches.assign");
        api.MapGet("/history/{area}/{id:int}", async (Work w, string area, int id) =>
        {
            w.Need(area switch
            {
                "Batch" => w.Can("batches.view"),
                "Delivery" => w.Can("delivery.view") && w.C.Delivery,
                "Record" => w.C.Physical && w.Can("issue.view"),
                "Custody" => w.C.Physical && w.Can("custody.manage"),
                _ => false
            });
            return await w.Db.Set<Operation>().Where(o => o.Area == area && o.Target == id && (w.Dept == null || o.Department == w.Dept)).OrderByDescending(o => o.Id).ToListAsync();
        }).Gate("signed");
        api.MapGet("/deliveries", async (Work w, string? status, string? q, int? page, int? take) =>
        {
            var query = from d in w.Db.Set<Delivery>()
                        join r in w.Visible on d.EntryId equals r.Id
                        where q == null || r.Number.Contains(q) || r.Title.Contains(q)
                        select new { job = d, r.Number, r.Title };
            return new
            {
                counts = await query.GroupBy(x => x.job.Status).Select(g => new { status = g.Key, count = g.Count() }).ToListAsync(),
                results = await Paged(query.Where(x => status == null || x.job.Status == status).OrderByDescending(x => x.job.Id), page, take)
            };
        }).Gate("delivery.view", "delivery");
        api.MapPost("/records/{id:int}/deliver", Enqueue).Gate("delivery.queue", "delivery");
        foreach (var op in new[] { "run", "retry", "confirm", "fail" })
        {
            api.MapPost("/deliveries/{id:int}/" + op, async (Work w, int id, Job b) => await Advance(w, id, b, op))
                .Gate("delivery." + (op == "fail" ? "run" : op), "delivery");
        }
        api.MapGet("/deliveries/{id:int}/package", async (Work w, int id) =>
        {
            var (d, r) = await Load(w, id); Check(d.Status == "In Progress" && d.Mode == "File Export"); w.Need(w.Can("documents.download"));
            return Results.Stream(await Package(w, d, r), "application/zip", r.Number + ".zip");
        }).Gate("delivery.run", "delivery");
    }
    public static void Event(Work w, string area, int id, int department, string action, string note)
    {
        w.TargetDept = department; w.Db.Add(new Operation { Department = department, ActorId = w.User.Id, Actor = w.User.Name, Area = area, Target = id, Action = action, Note = note });
        w.Detail = Pack(new { area, id, action, note });
    }
    static async Task Update(Work w, int id, Assign body)
    {
        var b = Found(await w.Db.Set<Batch>().FindAsync(id)); w.Scope(b.Department); Match(b, body.Version);
        Check(b.Status is not ("Completed" or "Cancelled") && !string.IsNullOrWhiteSpace(body.Reason), "Open batch and reason required");
        if (body.Operator != null) Check(await w.Db.Users.AnyAsync(u => u.Id == body.Operator && u.Active && !u.Locked && u.Role.Active && (u.Department == null || u.Department == b.Department) && u.Role.Grants.Any(g => g.Code == "documents.capture")), "Choose a capture operator");
        if (body.Add.Length + body.Remove.Length > 0) w.Need(w.Can("batches.manage"));
        foreach (var rid in body.Add.Concat(body.Remove).Distinct())
        {
            var r = await w.Record(rid);
            Check(r.Department == b.Department && r.Institution == b.Institution && r.Status is "Draft" or "In Progress" or "Captured" or "Rework"
                && (body.Add.Contains(rid) ? r.BatchId == null : r.BatchId == id), "Ineligible record " + r.Number, 409);
            r.BatchId = body.Add.Contains(rid) ? id : null; r.Version++;
        }
        await w.Db.SaveChangesAsync();
        var members = w.Visible.Where(r => r.BatchId == id);
        if (body.Operator != null) Check(await members.AnyAsync(), "Add records first");
        if (body.Operator != null && b.Operator != body.Operator) w.Db.Add(new Notice { StaffId = body.Operator.Value, Message = "Batch #" + id + " · " + b.Name });
        b.Operator = body.Operator; b.Version++;
        b.Status = body.Status switch { "On Hold" => "On Hold", "Cancelled" => "Cancelled", _ => b.Operator == null ? "Draft" : "Assigned" };
        if (b.Status == "Cancelled") await members.ExecuteUpdateAsync(x => x.SetProperty(r => r.BatchId, (int?)null).SetProperty(r => r.Version, r => r.Version + 1));
        Event(w, "Batch", id, b.Department, b.Status, Pack(body));
    }
    public static async Task Progress(Work w, Entry r)
    {
        if (r.BatchId == null) return;
        var b = Found(await w.Db.Set<Batch>().FindAsync(r.BatchId));
        if (b.Status is "Cancelled" or "On Hold") return;
        var states = await w.Db.Records.Where(x => x.BatchId == b.Id && !x.Deleted).Select(x => x.Status).ToListAsync();
        var next = states.Count == 0 ? "In Progress" : states.All(s => s is "Verified" or "Upload Pending" or "Uploaded" or "Archived") ? "Completed" :
            states.All(s => s is "Pending Verification" or "Verified" or "Upload Pending" or "Uploaded" or "Archived") ? "Ready for Review" : "In Progress";
        if (next != b.Status) { b.Status = next; Event(w, "Batch", b.Id, b.Department, next, r.Number); }
        b.Version++;
    }
    static async Task Enqueue(Work w, int id, Job b)
    {
        var r = await w.Record(id); Match(r, b.Version); Check(r.Status == "Verified", "Verification required");
        var files = await w.Db.Assets.Where(x => x.EntryId == id && x.Current && x.State == "Completed").Select(x => new { x.Id, x.Sha, x.Edition, x.Size }).ToListAsync();
        Check(files.Count != 0);
        var d = new Delivery
        {
            EntryId = id,
            ActorId = w.User.Id,
            Revision = r.Revision,
            Manifest = Pack(files),
            Mode = w.C.Mode,
            Destination = w.C.Destination,
            ConfigVersion = w.C.Version,
            Timeout = w.C.Timeout,
            Limit = w.C.Attempts
        };
        w.Db.Add(d); Registry.Track(w, r, "enqueue", "Upload Pending"); await w.Db.SaveChangesAsync(); Event(w, "Delivery", d.Id, r.Department, "Pending", d.Mode);
    }
    static async Task<(Delivery, Entry)> Load(Work w, int id)
    {
        var d = Found(await w.Db.Set<Delivery>().FindAsync(id)); var r = await w.Record(d.EntryId);
        Check(r.Status == "Upload Pending" && r.Revision == d.Revision, "Revision changed", 409); return (d, r);
    }
    static async Task Advance(Work w, int id, Job b, string op)
    {
        var (d, r) = await Load(w, id); Match(d, b.Version);
        if (op == "retry")
        {
            Check(d.Status == "Failed" && d.Attempts < d.Limit && d.Updated.AddSeconds(Math.Pow(2, Math.Min(8, d.Attempts))) <= Now, "Check destination and wait before retry");
            Check(!string.IsNullOrWhiteSpace(b.Reference), "Confirm reconciliation before retry");
            d.Status = "Pending"; d.Error = "";
        }
        else if (op == "confirm")
        {
            Check(d.Status is "In Progress" or "Failed" && !string.IsNullOrWhiteSpace(b.Reference), "Receipt required");
            d.Receipt = b.Reference!.Trim(); d.Status = "Succeeded"; d.Error = "";
            Registry.Track(w, r, "confirm", "Uploaded", d.Receipt);
        }
        else if (op == "fail")
        {
            Check(d.Status == "In Progress" && !string.IsNullOrWhiteSpace(b.Reference)); d.Status = "Failed"; d.Error = b.Reference!;
        }
        else
        {
            Check(d.Status == "Pending"); d.Status = "In Progress"; d.Attempts++; d.Version++; r.Version++;
            await w.Db.SaveChangesAsync();
            if (d.Mode is "REST API" or "SFTP")
            {
                try { await Send(w, d, r); } catch (Exception) { d.Status = "Failed"; d.Error = "Delivery uncertain. Reconcile before retry."; }
            }
        }
        if (op is "retry" or "fail") r.Version++;
        d.Updated = Now; d.Version++; Event(w, "Delivery", id, r.Department, d.Status, Pack(new { d.Attempts, d.Error, b.Reference }));
    }
    static async Task<FileStream> Package(Work w, Delivery d, Entry r)
    {
        var output = new FileStream(Path.Combine(Documents.Root(w.Env), Guid.NewGuid() + ".tmp"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose);
        try
        {
            using (var zip = new ZipArchive(output, ZipArchiveMode.Create, true))
            {
                var assets = await w.Db.Assets.Where(a => a.EntryId == r.Id && a.Current && a.State == "Completed").OrderBy(a => a.Id).ToListAsync();
                foreach (var a in assets)
                {
                    var path = Documents.PathOf(w.Env, a); Check(d.Manifest.Contains(a.Sha) && await Documents.Hash(path) == a.Sha, "Checksum mismatch");
                    await using var item = zip.CreateEntry(a.Id + "-" + a.Name, CompressionLevel.NoCompression).Open();
                    await using var file = File.OpenRead(path); await file.CopyToAsync(item);
                }
                await using var manifest = zip.CreateEntry("manifest.json").Open();
                await JsonSerializer.SerializeAsync(manifest, new { r.Number, r.Title, r.Revision, r.Metadata, d.Manifest });
            }
            output.Position = 0; return output;
        }
        catch { await output.DisposeAsync(); throw; }
    }
    static async Task Send(Work w, Delivery d, Entry r)
    {
        var cfg = w.Env.GetSection("Destinations:" + d.Destination);
        var host = Found(cfg["Host"]); var secret = Found(cfg["Secret"]); var key = $"{r.Number}-v{r.Revision}";
        await using var file = await Package(w, d, r);
        if (d.Mode == "REST API")
        {
            var url = new Uri(host); Check(url.Scheme == "https" && url.UserInfo == "");
            using var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(d.Timeout) };
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", secret);
            client.DefaultRequestHeaders.Add("Idempotency-Key", key);
            using var body = new StreamContent(file); body.Headers.ContentType = new("application/zip");
            using var result = await client.PostAsync(url, body); result.EnsureSuccessStatusCode();
        }
        else
        {
            using var client = new SftpClient(host, Found(cfg["User"]), secret);
            client.HostKeyReceived += (_, e) => e.CanTrust = Convert.ToHexString(SHA256.HashData(e.HostKey)) == cfg["HostKeySha256"];
            client.OperationTimeout = TimeSpan.FromSeconds(d.Timeout); client.Connect();
            client.UploadFile(file, (cfg["Path"] ?? "").TrimEnd('/') + "/" + key + ".zip", false); client.Disconnect();
        }
    }
}
