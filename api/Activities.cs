public static class Activities
{
    public record Filters(string? Q, string? Tab, int? Actor, int? Department, int? Record, string? Action, string? Result,
        string? Method, string? Channel, DateTimeOffset? From, DateTimeOffset? To, int? Page, int? Take, long? Before);
    public record CaptureEvent(Guid Key, int Owner, string Action, int Position, int? Destination, int Count, DateTimeOffset Occurred);

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/audit", List).Gate("audit.view").WithSummary("Search immutable activities by category, actor, date, outcome and resource");
        api.MapPost("/records/{id:int}/capture-events", async (Work w, int id, CaptureEvent body) =>
        {
            var r = await w.Record(id);
            w.Need(body.Owner == w.User.Id);
            Check(body.Key != Guid.Empty && body.Position >= 0 && body.Count >= 0 && body.Action is "import" or "insert" or "replace" or "move" or "rotate" or "enhance" or "duplicate" or "remove" or "crop" or "reset" or "compose" or "cancel");
            w.Channel = "Capture"; w.EventName = "capture." + body.Action;
            w.Detail = Pack(new { r.Number, body.Key, body.Position, body.Destination, body.Count, body.Occurred });
            return Results.NoContent();
        }).Gate("documents.capture").WithSummary("Record a client-reported capture edit without sending page content");
    }

    public static string Describe(HttpRequest req, Access gate)
    {
        var parts = req.Path.Value!.Trim('/').Split('/');
        var area = parts.ElementAtOrDefault(1) ?? "system";
        var tail = parts.Last();
        var name = area switch
        {
            "login" or "logout" or "password" or "refresh" or "activity" or "me" => "session." + area,
            "files" when tail == "matches" => "documents.find",
            "files" when parts.Contains("pages") => tail == "history" ? "ocr.history" : req.Method == "GET" ? "ocr.view" : "ocr.edit",
            "files" when parts.Contains("render") => "studio.preview",
            "files" when tail == "retry" => "ocr.retry",
            "files" when tail == "publish" || tail == "studio" || tail == "review" => "studio." + tail,
            "files" => "documents." + tail,
            "records" when parts.Contains("uploads") => req.Method == "DELETE" ? "documents.cancel" : req.Method == "GET" ? "documents.offset" : tail == "finish" ? "documents.upload" : "documents.chunk",
            "records" when parts.Length == 2 && req.Method == "GET" => req.Query.Count > 0 ? "records.search" : "records.list",
            "records" when parts.Length == 4 => "records." + tail,
            "reports" => req.Query.ContainsKey("format") ? "reports.export." + tail : "reports.view." + tail,
            "users" when parts.Length > 3 => "users." + tail,
            "users" or "roles" or "masters" or "templates" or "settings" or "employees" => area + (req.Method == "GET" ? ".view" : ".save"),
            "deliveries" when parts.Length > 3 => "delivery." + tail,
            "catalog" or "notices" or "dashboard" or "audit" => area + (req.Method == "GET" ? ".view" : ".read"),
            "receipts" when tail == "return" => "issue.return",
            "history" => parts[2] + ".history",
            _ => gate.Key == "signed" ? area + ".view" : gate.Key
        };
        return name.Length <= 100 ? name : "system.request";
    }
    public static string Category(string action, string target)
    {
        if (action.StartsWith("session.")) return "access";
        if (action.StartsWith("ocr.") || action.StartsWith("index.")) return "ocr";
        if (action.StartsWith("studio.") || action.StartsWith("capture.")) return "studio";
        if (action.StartsWith("documents.")) return "files";
        if (action.StartsWith("review.") || action is "records.approve" or "records.reject" or "records.rework" or "records.submit") return "review";
        if (action.StartsWith("delivery.") || action == "records.deliver" || target.Contains("/history/Delivery")) return "delivery";
        if (action.StartsWith("records.") || action.StartsWith("batches.") || target.Contains("/history/Batch")) return "records";
        if (action.StartsWith("reports.") || action.StartsWith("audit.")) return "reports";
        if (action.Split('.')[0] is "issue" or "locations" or "custody" or "barcode" or "employees" || target.Contains("/history/")) return "physical";
        if (action.Split('.')[0] is "roles" or "users" or "masters" or "templates" or "settings") return "admin";
        return "system";
    }
    static async Task<object> List(Work w, [AsParameters] Filters f)
    {
        var q = w.Db.Logs.AsNoTracking().Where(a => w.Dept == null || a.Department == w.Dept);
        Check(f.From == null || f.To == null || f.From < f.To, "Invalid date range");
        if (f.Tab == "failures") q = q.Where(a => !a.Result.StartsWith("2"));
        else if (!string.IsNullOrEmpty(f.Tab) && f.Tab != "all") q = q.Where(a => a.Category == f.Tab);
        if (f.Actor != null) q = q.Where(a => a.ActorId == f.Actor);
        if (f.Department != null) q = q.Where(a => a.Department == f.Department);
        if (f.Record != null) q = q.Where(a => a.EntryId == f.Record);
        if (f.Action != null) q = q.Where(a => a.Action.Contains(f.Action));
        if (f.Method != null) q = q.Where(a => a.Method == f.Method);
        if (f.Channel != null) q = q.Where(a => a.Channel == f.Channel);
        if (f.Result == "success") q = q.Where(a => a.Result.StartsWith("2"));
        else if (f.Result == "failure") q = q.Where(a => !a.Result.StartsWith("2"));
        else if (f.Result != null) q = q.Where(a => a.Result == f.Result);
        if (f.From != null) q = q.Where(a => a.At >= f.From);
        if (f.To != null) q = q.Where(a => a.At < f.To);
        if (!string.IsNullOrWhiteSpace(f.Q))
        {
            var s = f.Q.Trim(); Check(s.Length <= 150);
            q = q.Where(a => a.Action.Contains(s) || a.Actor.Contains(s) || a.Role.Contains(s) || a.Target.Contains(s) ||
                a.Correlation.Contains(s) || (a.RecordNumber != null && a.RecordNumber.Contains(s)));
        }
        var before = f.Before ?? await q.MaxAsync(a => (long?)a.Id) ?? 0;
        q = q.Where(a => a.Id <= before);
        int take = Math.Clamp(f.Take ?? 20, 1, 100), page = Math.Clamp(f.Page ?? 1, 1, 10000000);
        var items = await q.OrderByDescending(a => a.Id).Skip((page - 1) * take).Take(take).ToListAsync();
        return new { items, total = await q.CountAsync(), page, take, before };
    }
}
