using System.Text.RegularExpressions;
using System.Globalization;
public static class Registry
{
    public record Draft(Guid Request, int Version, string Title, int Department, int Institution, int Kind, int Affiliation, int Size,
        string? Legacy, string? Label, Dictionary<string, JsonElement>? Fields);
    public record SearchHit(int EntryId, int AssetId, int Page, string Name, int Edition, int MatchingPages);
    public record Decision(int Version, string? Reason, bool Quality = false, bool Metadata = false, bool Pages = false);
    public record Filter(string? Q, string? Number, string? Status, int? Department, int? Institution, int? Kind, int? Affiliation, int? Size,
        int? Batch, int? CapturedBy, int? VerifiedBy, string? Field, string? Value, DateTimeOffset? From, DateTimeOffset? To, string? Date,
        string? Category, bool? Review, int? Page, int? Take, string? Sort, int? Maker, int? Shelf);
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/dashboard", Dashboard).Gate("dashboard.view");
        api.MapGet("/records", Search).Gate("records.view").WithSummary("Search accessible records and every retained document page");
        api.MapGet("/records/{id:int}", Detail).Gate("records.view");
        api.MapPost("/records", async (Work w, Draft b) => await Save(w, b, 0)).Gate("records.create");
        api.MapPut("/records/{id:int}", async (Work w, int id, Draft b) => await Save(w, b, id)).Gate("records.edit");
        foreach (var (action, key) in new Dictionary<string, string>
        {
            ["start"] = "records.edit",
            ["capture"] = "documents.capture",
            ["index"] = "records.index",
            ["submit"] = "records.submit",
            ["approve"] = "review.approve",
            ["reject"] = "review.reject",
            ["rework"] = "review.rework",
            ["reopen"] = "records.restore",
            ["archive"] = "records.archive",
            ["restore"] = "records.restore",
            ["delete"] = "records.delete"
        })
        {
            api.MapPost("/records/{id:int}/" + action, async (Work w, int id, Decision b) => await Move(w, id, action, b)).Gate(key).WithSummary("Record transition · " + action);
        }
    }
    static async Task<object> Dashboard(Work w)
    {
        var q = w.Visible;
        return new
        {
            total = await q.CountAsync(),
            counts = await q.GroupBy(x => x.Status).Select(x => new { status = x.Key, count = x.Count() }).ToListAsync(),
            batches = await w.Db.Set<Batch>().CountAsync(x => (w.Dept == null || x.Department == w.Dept) && x.Status != "Completed" && x.Status != "Cancelled" && x.Operator != null),
            activity = await (from e in w.Db.Set<Change>()
                              join r in q on e.EntryId equals r.Id
                              orderby e.Id descending
                              select new { e.EntryId, r.Number, e.Actor, e.At, e.Action, e.After }).Take(10).ToListAsync(),
            queued = await q.SelectMany(x => x.Files).CountAsync(a => a.State == "Queued" || a.State == "Running"),
            failed = await q.SelectMany(x => x.Files).CountAsync(a => a.State == "Failed")
        };
    }
    public static IQueryable<Entry> Query(Work w, Filter f)
    {
        var q = w.Visible;
        if (f.Review == true) { w.Need(w.Can("verification.view")); q = q.Where(r => r.Status == "Indexed" || r.Status == "Pending Verification"); }
        if (f.Category != null)
        {
            Check(f.Category is "maps" or "documents" && (f.Category != "maps" || w.C.Maps), "Unavailable", 404);
            var a0 = w.Db.Masters.Where(m => m.Group == "Size" && m.Code == "A0").Select(m => m.Id);
            q = f.Category == "maps"
                ? q.Where(r => r.Files.Any(a => a.Current && a0.Contains(a.Size)))
                : q.Where(r => r.Files.Any(a => a.Current && !a0.Contains(a.Size)));
        }
        if (f.Number != null) q = q.Where(r => r.Number.StartsWith(f.Number));
        if (f.Status != null) { var statuses = f.Status.Split(','); q = q.Where(r => statuses.Contains(r.Status)); }
        if (f.Department != null) q = q.Where(r => r.Department == f.Department);
        if (f.Institution != null) q = q.Where(r => r.Institution == f.Institution);
        if (f.Kind != null) q = q.Where(r => r.Kind == f.Kind);
        if (f.Affiliation != null) q = q.Where(r => r.Affiliation == f.Affiliation);
        if (f.Size != null) q = q.Where(r => r.Size == f.Size || r.Files.Any(a => a.Current && a.Size == f.Size));
        if (f.Batch != null) q = q.Where(r => r.BatchId == f.Batch);
        if (f.Shelf != null) { Check(w.C.Physical, "Unavailable", 404); q = q.Where(r => r.Shelf == f.Shelf); }
        if (f.Maker != null) q = q.Where(r => r.Maker == f.Maker);
        if (f.CapturedBy != null) q = q.Where(r => r.Files.Any(a => a.ActorId == f.CapturedBy));
        if (f.VerifiedBy != null) q = q.Where(r => r.Events.Any(e => e.Action == "approve" && e.ActorId == f.VerifiedBy));
        if (f.Field != null) q = q.Where(r => r.Fields.Any(v => v.Key == f.Field && (f.Value == null || v.Value.Contains(f.Value))));
        if (f.From != null || f.To != null)
        {
            Check(f.From == null || f.To == null || f.From < f.To);
            if (f.Date is null or "created") q = q.Where(r => (f.From == null || r.At >= f.From) && (f.To == null || r.At < f.To));
            else
            {
                var action = f.Date switch { "captured" => "capture", "verified" => "approve", "uploaded" => "confirm", _ => throw new Problem("Unknown date") };
                q = q.Where(r => r.Events.Any(e => e.Action == action && (f.From == null || e.At >= f.From) && (f.To == null || e.At < f.To)));
            }
        }
        var s = f.Q?.Trim();
        if (!string.IsNullOrEmpty(s))
        {
            Check(s.Length <= 250);
            var textEntries = from leaf in Documents.TextMatches(w.Db, s)
                              join file in w.Db.Assets.Where(a => !a.SourceOnly) on leaf.AssetId equals file.Id
                              select file.EntryId;
            var masters = w.Db.Masters.Where(m => m.En.Contains(s) || m.Hi.Contains(s) || m.Code.Contains(s)).Select(m => m.Id);
            q = q.Where(r => r.Number.Contains(s) || r.Title.Contains(s) || (r.Legacy != null && r.Legacy.Contains(s)) || (w.C.Barcode && r.Label != null && r.Label.Contains(s))
                || masters.Contains(r.Department) || masters.Contains(r.Institution) || masters.Contains(r.Kind) || masters.Contains(r.Affiliation)
                || r.Fields.Any(v => v.Value.Contains(s)) || w.Db.Set<Delivery>().Any(d => d.EntryId == r.Id && d.Receipt.Contains(s))
                || textEntries.Contains(r.Id) || r.Files.Any(a => !a.SourceOnly && a.Name.Contains(s)));
        }
        return q;
    }
    static async Task<object> Search(Work w, [AsParameters] Filter f)
    {
        var q = Query(w, f); var s = f.Q?.Trim() ?? "";
        var sorted = f.Sort switch
        {
            "number" => q.OrderBy(r => r.Number),
            "title" => q.OrderBy(r => r.Title).ThenBy(r => r.Id),
            _ => q.OrderByDescending(r => r.Number.StartsWith(s)).ThenByDescending(r => r.Id)
        };
        int n = Math.Clamp(f.Take ?? 20, 1, 100), page = Math.Clamp(f.Page ?? 1, 1, 10000000);
        var mapSize = await w.Db.Masters.Where(m => m.Group == "Size" && m.Code == "A0").Select(m => m.Id).SingleAsync();
        var delivery = w.C.Delivery;
        var rows = await sorted.Skip((page - 1) * n).Take(n).Select(r => new
        {
            r.Id,
            r.Number,
            r.Title,
            r.Department,
            r.Institution,
            r.Size,
            r.Kind,
            r.Status,
            r.Maker,
            r.Updated,
            r.At,
            r.Version,
            r.Revision,
            r.BatchId,
            r.Reason,
            r.Legacy,
            label = w.C.Barcode ? r.Label : null,
            physical = w.C.Physical ? r.Physical : null,
            files = r.Files.Count(a => a.Current),
            documentPages = r.Files.Where(a => a.Current && a.Size != mapSize).Sum(a => a.Count ?? 0),
            mapPages = r.Files.Where(a => a.Current && a.Size == mapSize).Sum(a => a.Count ?? 0),
            documents = r.Files.Count(a => a.Current && a.Size != mapSize),
            maps = r.Files.Count(a => a.Current && a.Size == mapSize),
            firstMap = r.Files.Where(a => a.Current && a.Size == mapSize).OrderByDescending(a => a.Id).Select(a => (int?)a.Id).FirstOrDefault(),
            first = r.Files.Where(a => a.Current).OrderBy(a => a.Size == mapSize).ThenByDescending(a => a.Id).Select(a => (int?)a.Id).FirstOrDefault(),
            office = w.Db.Set<Delivery>().Where(d => delivery && d.EntryId == r.Id && d.Revision == r.Revision)
                .Select(d => new { d.Status, d.Receipt }).FirstOrDefault()
        }).ToListAsync();
        var ids = rows.Select(x => x.Id).ToArray();
        // Return an entry point for every matching edition, even if a prior file has thousands of hits.
        var hits = new List<SearchHit>();
        if (s.Length > 0 && ids.Length > 0 && w.Can("documents.preview"))
        {
            var files = w.Db.Assets.Where(a => !a.SourceOnly && ids.Contains(a.EntryId));
            var pageHits = await (from p in Documents.TextMatches(w.Db, s)
                                  join a in files on p.AssetId equals a.Id
                                  group p by new { a.EntryId, a.Id, a.Current, a.Name, a.Edition } into g
                                  orderby g.Key.Current descending, g.Key.Id descending
                                  select new SearchHit(g.Key.EntryId, g.Key.Id, g.Min(p => p.Page), g.Key.Name, g.Key.Edition, g.Count()))
                .ToListAsync();
            hits.AddRange(pageHits);
            var matchedIds = pageHits.Select(h => h.AssetId).ToArray();
            hits.AddRange(await files.Where(a => a.Name.Contains(s) && !matchedIds.Contains(a.Id))
                .OrderByDescending(a => a.Current).ThenByDescending(a => a.Id)
                .Select(a => new SearchHit(a.EntryId, a.Id, 1, a.Name, a.Edition, 0))
                .ToListAsync());
        }
        return new { items = rows, hits, total = await q.CountAsync(), page, take = n };
    }
    static async Task<object> Detail(Work w, int id)
    {
        var r = await w.Record(id);
        return new
        {
            r.Id,
            r.Number,
            r.At,
            r.Title,
            r.Department,
            r.Institution,
            r.Kind,
            r.Size,
            r.Affiliation,
            r.Revision,
            r.Version,
            r.Maker,
            r.Status,
            r.Reason,
            r.TemplateId,
            r.Metadata,
            r.BatchId,
            r.Legacy,
            label = w.C.Barcode ? r.Label : null,
            physical = w.C.Physical ? new { r.Shelf, r.Physical, r.Position } : null,
            files = await w.Db.Assets.Where(a => a.EntryId == id).OrderByDescending(a => a.Id).Select(a => new
            {
                a.Id,
                a.Name,
                a.Edition,
                a.Current,
                a.Sha,
                a.Bytes,
                a.Count,
                a.State,
                a.Progress,
                a.Error,
                a.Version,
                a.At,
                a.ActorId,
                a.Mime,
                a.ParentId,
                a.SourceOnly,
                a.Size,
                a.Review,
                a.Provenance
            }).ToListAsync(),
            events = await w.Db.Set<Change>().Where(e => e.EntryId == id).OrderByDescending(e => e.Id)
                .Select(e => new { e.Revision, e.At, e.Action, e.Actor, e.Before, e.After, e.Reason }).ToListAsync(),
            deliveries = await w.Db.Set<Delivery>().Where(d => d.EntryId == id).Select(d => new { d.Revision, d.Mode, d.Status, d.Receipt, d.Updated }).ToListAsync()
        };
    }
    public static async Task<string> Number(Work w)
    {
        long n = (await w.Db.Database.SqlQueryRaw<long>("SELECT NEXT VALUE FOR RecordSerial AS [Value]").ToListAsync()).Single();
        return Regex.Replace(w.C.Prefix.Replace("{YYYY}", Now.Year.ToString()), @"\{SEQ:(\d+)\}", m => n.ToString("D" + m.Groups[1].Value));
    }
    public static async Task<object> Save(Work w, Draft b, int id)
    {
        Check(!string.IsNullOrWhiteSpace(b.Title) && b.Title.Length <= 500 && b.Request != Guid.Empty);
        if (id == 0)
        {
            var existing = await w.Visible.FirstOrDefaultAsync(x => x.Request == b.Request && x.Maker == w.User.Id);
            if (existing != null) return new { existing.Id, existing.Number };
        }
        var r = id == 0 ? new Entry { Number = await Number(w), Request = b.Request, Maker = w.User.Id } : await w.Record(id);
        if (id != 0) { Match(r, b.Version); await Editable(w, r); Check(r.Department == b.Department && r.Institution == b.Institution && r.Kind == b.Kind && r.Affiliation == b.Affiliation && r.Size == b.Size, "Record classification is fixed"); }
        else
        {
            await Admin.Ref(w, "Department", b.Department); await Admin.Ref(w, "Institution", b.Institution);
            await Admin.Ref(w, "Kind", b.Kind); await Admin.Ref(w, "Affiliation", b.Affiliation);
            var size = await Admin.Ref(w, "Size", b.Size); Check(size.Code != "A0", "Choose a document size, then attach an A0 map to the record");
            r.Department = b.Department; r.Institution = b.Institution; r.Kind = b.Kind; r.Affiliation = b.Affiliation; r.Size = b.Size;
            r.TemplateId = await w.Db.Set<Template>().Where(t => t.Active && t.Kind == b.Kind && (t.Affiliation == null || t.Affiliation == b.Affiliation))
                .OrderByDescending(t => t.Affiliation.HasValue).Select(t => (int?)t.Id).FirstOrDefaultAsync();
            w.Db.Add(r);
        }
        w.Subject = r; w.TargetDept = r.Department; r.Title = b.Title.Trim(); r.Legacy = Clean(b.Legacy);
        if (w.C.Barcode) r.Label = Clean(b.Label); else Check(string.IsNullOrEmpty(b.Label), "Unavailable", 404);
        r.Metadata = Pack(b.Fields ?? []); await Validate(w, r, false);
        await w.Db.SaveChangesAsync();
        if (id != 0) await w.Db.Set<IndexedValue>().Where(v => v.EntryId == id).ExecuteDeleteAsync();
        foreach (var (k, v) in b.Fields ?? [])
        {
            var value = v.ValueKind == JsonValueKind.Array ? string.Join(" ", v.EnumerateArray().Select(x => x.ToString())) : v.ToString();
            w.Db.Add(new IndexedValue
            {
                EntryId = r.Id,
                Key = k,
                Value = value,
                Numeric = v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : null,
                Date = DateOnly.TryParseExact(value, "yyyy-MM-dd", out var d) ? d : null
            });
        }
        Track(w, r, id == 0 ? "create" : "edit", r.Status, "", id != 0); return new { r.Id, r.Number };
    }
    static string? Clean(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();
    public static async Task Editable(Work w, Entry r, bool capture = false)
    {
        Check(r.Status is "Draft" or "In Progress" or "Captured" or "Rework", "Revision is locked", 409);
        if (r.BatchId != null)
        {
            var b = Found(await w.Db.Set<Batch>().FindAsync(r.BatchId)); Check(b.Status is not ("On Hold" or "Cancelled" or "Completed"), "Batch is closed", 409);
            if (capture) w.Need(b.Operator == w.User.Id);
        }
    }
    public static async Task Validate(Work w, Entry r, bool required)
    {
        var values = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(r.Metadata, Json)!;
        var fields = r.TemplateId == null ? Array.Empty<Field>() : JsonSerializer.Deserialize<Field[]>(Found(await w.Db.Set<Template>().FindAsync(r.TemplateId)).Schema, Json)!;
        Check(values.Keys.All(k => fields.Any(f => f.Key == k)), "Unknown metadata field");
        foreach (var f in fields)
        {
            var message = (f.Error ?? "Check field") + " · " + f.En + " / " + (f.ErrorHi ?? f.Hi);
            if (!values.TryGetValue(f.Key, out var v) || v.ValueKind == JsonValueKind.Null || string.IsNullOrWhiteSpace(v.ToString()) || v.ValueKind == JsonValueKind.Array && v.GetArrayLength() == 0)
            {
                Check(!required || !f.Required, message); continue;
            }
            bool Range(decimal n) => (f.Min == null || n >= f.Min) && (f.Max == null || n <= f.Max);
            bool Choice(JsonElement e) => e.ValueKind == JsonValueKind.String && f.Options!.Any(o => o.Code == e.GetString());
            var s = v.ToString(); Check(s.Length <= 20000, message);
            Check(f.Type switch
            {
                "text" => v.ValueKind == JsonValueKind.String && Range(s.Length) && (f.Pattern == null || Regex.IsMatch(s, f.Pattern, RegexOptions.None, TimeSpan.FromMilliseconds(100))),
                "number" => v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var n) && Range(n),
                "date" => DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _),
                "boolean" => v.ValueKind is JsonValueKind.True or JsonValueKind.False,
                "dropdown" => Choice(v),
                "multiselect" => v.ValueKind == JsonValueKind.Array && v.EnumerateArray().All(Choice),
                _ => false
            }, message);
        }
    }
    public static void Track(Work w, Entry r, string action, string to, string reason = "", bool revision = false)
    {
        w.Subject = r;
        if (revision) r.Revision++;
        w.Db.Add(new Change
        {
            EntryId = r.Id,
            ActorId = w.User.Id,
            Actor = w.User.Name,
            Revision = r.Revision,
            Action = action,
            Before = action == "create" ? "" : r.Status,
            After = to,
            Reason = reason,
            Snapshot = Pack(new { r.Title, r.Metadata, r.Legacy, r.TemplateId })
        });
        w.Detail = Pack(new { r.Number, r.Revision, action, from = r.Status, to, reason }); r.Updated = Now; r.Version++; r.Status = to;
        if (action is not ("delete" or "recover") && (reason != "" || action is "approve" or "submit")) r.Reason = reason;
    }
    static async Task Move(Work w, int id, string action, Decision b)
    {
        var r = await w.Record(id); Match(r, b.Version); var reason = b.Reason?.Trim() ?? "";
        var next = (r.Status, action) switch
        {
            ("Draft" or "Rework", "start") => "In Progress",
            ("In Progress", "capture") => "Captured",
            ("Captured", "index") => "Indexed",
            ("Indexed", "submit") => "Pending Verification",
            ("Pending Verification", "approve") => "Verified",
            ("Pending Verification", "reject") => "Rejected",
            ("Pending Verification", "rework") => "Rework",
            ("Rejected" or "Verified" or "Indexed", "reopen") when w.C.Reopen => "Draft",
            ("Uploaded", "archive") => "Archived",
            ("Archived", "restore") => "Uploaded",
            (_, "delete") => r.Status,
            _ => throw new Problem("Transition unavailable", 409)
        };
        if (action is "reject" or "rework" or "reopen" or "restore" or "delete") Check(reason != "", "A reason is required");
        if (action is "start" or "capture" or "index") await Editable(w, r, action == "capture");
        if (action is "capture" or "index" or "submit" or "approve")
        {
            var files = w.Db.Assets.Where(x => x.EntryId == id && x.Current);
            Check(await files.AnyAsync() && !await files.AnyAsync(a => a.State != "Completed" || a.Count == null || a.Count == 0), "Wait for document processing");
            if (action != "capture") await Validate(w, r, true);
            if (action == "submit") Check(!await files.AnyAsync(a => a.Review == "Rejected"), "Rework the rejected PDF before submitting");
            if (action == "approve") Check(!await files.AnyAsync(a => a.Review != "Original" && a.Review != "Approved"), "Review the published PDF before record verification");
            if (action == "approve") Check(b.Quality && b.Metadata && b.Pages && !await files.AnyAsync(a => a.Pages.Any(p => p.Review == "Rejected")), "Complete the review checklist");
        }
        if (action is "approve" or "reject" or "rework")
        {
            w.Need(r.Maker != w.User.Id && !await w.Db.Set<Change>().AnyAsync(x => x.EntryId == id && x.ActorId == w.User.Id &&
                (x.Action == "publish" || x.Action == "edit" || x.Action == "upload" || x.Action == "index" || x.Action == "submit" || x.Action == "correct")));
            w.Db.Add(new Notice { StaffId = r.Maker, EntryId = id, Message = r.Number + " · " + next + " " + reason });
        }
        if (action == "delete")
        {
            Check(reason.Length <= 1000, "Use a reason of at most 1000 characters");
            Check(r.Physical == "Available", "Return the issued record before deleting it", 409);
            Check(!await w.Db.Set<Delivery>().AnyAsync(d => d.EntryId == id && d.Status == "In Progress"),
                "Finish the active e-Office upload before deleting this record", 409);
            r.Deleted = true;
            r.DeletedAt = Now;
        }
        Track(w, r, action, next, reason, action is "reopen" or "start");
        await w.Db.SaveChangesAsync(); await Operations.Progress(w, r);
    }
}
