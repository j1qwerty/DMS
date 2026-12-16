using ClosedXML.Excel;
using Microsoft.Playwright;
using System.Net;

public static class Reports
{
    public record Parameters(int? Department, int? User, string? Status, DateTimeOffset? From, DateTimeOffset? To, string? Format, string? Lang, int? Page, int? Take);
    public class Item { public DateTimeOffset At { get; set; } public int? Dept { get; set; } public int? Actor { get; set; } public string Reference { get; set; } = ""; public string Status { get; set; } = ""; public string Detail { get; set; } = ""; public int Count { get; set; } public int Pages { get; set; } }
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/reports/{name}", Report).Gate("reports.view").WithSummary("Operational summaries · JSON pages, XLSX or PDF");
    }
    static async Task<IResult> Report(Work w, string name, [AsParameters] Parameters f)
    {
        if (f.Department != null) w.Scope(f.Department.Value);
        Check(f.From == null || f.To == null || f.From < f.To);
        if (name is "activity" or "audit") w.Need(w.Can("audit.view"));
        if (name is "movements" or "issues" or "returns" or "overdue" or "occupancy") w.Need(w.C.Physical && w.Can("issue.view"));
        if (name == "uploads") Check(w.C.Delivery, "Unavailable", 404);
        var q = w.Visible;
        var a = from d in w.Db.Set<Delivery>()
                join r in q on d.EntryId equals r.Id
                select new Item { At = d.Updated, Dept = r.Department, Actor = d.ActorId, Reference = r.Number, Status = d.Status, Detail = d.Mode + " · " + d.Receipt, Count = d.Attempts, Pages = 0 };
        var events = from e in w.Db.Set<Change>()
                     join r in q on e.EntryId equals r.Id
                     where e.Action == "reject" || e.Action == "rework" || name == "verification" && e.Action == "approve"
                     select new Item { At = e.At, Dept = r.Department, Actor = e.ActorId, Reference = r.Number, Status = e.After, Detail = e.Reason, Count = 1, Pages = 0 };
        var movement = w.Db.Set<Operation>().Where(o => o.Area == "Record" && (name == "movements" || name == "issues" && o.Action == "Issue" || name == "returns" && o.Action == "Return"));
        var data = name switch
        {
            "registry" => q.Select(r => new Item { At = r.At, Dept = r.Department, Actor = r.Maker, Reference = r.Number, Status = r.Status, Detail = r.Title, Count = r.Files.Count(x => x.Current), Pages = r.Files.Where(x => x.Current).Sum(x => x.Count ?? 0) }),
            "productivity" => from r in q from file in r.Files where file.Current select new Item { At = file.At, Dept = r.Department, Actor = file.ActorId, Reference = r.Number, Status = file.State, Detail = file.Name, Count = 1, Pages = file.Count ?? 0 },
            "batches" => w.Db.Set<Batch>().Select(b => new Item { At = b.At, Dept = b.Department, Actor = b.Operator, Reference = b.Name, Status = b.Status, Detail = b.Source, Count = q.Count(r => r.BatchId == b.Id), Pages = q.Where(r => r.BatchId == b.Id).SelectMany(r => r.Files).Where(x => x.Current).Sum(x => x.Count ?? 0) }),
            "verification" or "rejections" => events,
            "uploads" => a,
            "activity" or "audit" => w.Db.Logs.Select(x => new Item { At = x.At, Dept = x.Department, Actor = x.ActorId, Reference = x.Actor, Status = x.Result, Detail = x.Action + " " + x.Target, Count = 1, Pages = 0 }),
            "movements" or "issues" or "returns" => movement.Select(o => new Item { At = o.At, Dept = o.Department, Actor = o.ActorId, Reference = o.Actor, Status = o.Action, Detail = o.Note, Count = 1, Pages = 0 }),
            "overdue" => w.Db.Set<Receipt>().Where(x => x.Due < DateOnly.FromDateTime(DateTime.UtcNow) && x.Lines.Any(l => l.Returned == null))
                .Select(x => new Item { At = x.At, Dept = x.Department, Actor = null, Reference = x.Id.ToString(), Status = "Overdue", Detail = x.Purpose, Count = x.Lines.Count(l => l.Returned == null), Pages = 0 }),
            "occupancy" => w.Db.Set<Place>().Where(p => p.Level == 3).Select(p => new Item { At = p.At, Dept = p.Department, Actor = null, Reference = p.Code != "" ? p.Code + " · " + p.Name : p.Name, Status = p.State, Detail = p.Capacity > 0 ? (p.Layout != "" ? p.Layout + " · Cap " + p.Capacity : "Cap " + p.Capacity) : p.Layout, Count = q.Count(r => r.Shelf == p.Id), Pages = 0 }),
            _ => throw new Problem("Unknown report", 404)
        };
        if (f.User != null) Check(name is not ("occupancy" or "overdue"), "User filter unavailable");
        var rows = data.Where(x => (w.Dept == null || x.Dept == w.Dept) && (f.Department == null || x.Dept == f.Department) && (f.User == null || x.Actor == f.User)
            && (f.Status == null || x.Status == f.Status) && (f.From == null || x.At >= f.From) && (f.To == null || x.At < f.To)).OrderByDescending(x => x.At).ThenBy(x => x.Reference);
        var total = await rows.CountAsync();
        var summary = await rows.GroupBy(x => x.Status).Select(g => new { status = g.Key, count = g.Count(), distinct = g.Select(x => x.Reference).Distinct().Count(), pages = g.Sum(x => x.Pages) }).ToArrayAsync();
        if (f.Format == null) return Results.Ok(new { summary, results = await Paged(rows, f.Page, f.Take) });
        w.Need(w.Can("reports.export")); Check(f.Format is "pdf" or "xlsx");
        Check(total <= w.C.ReportRows, "Narrow the date range for this export");
        var list = await rows.ToArrayAsync(); w.Detail = Pack(f);
        var title = $"{name} · {w.User.Name} · {Now:u} · {total}";
        var header = f.Lang == "hi" ? new[] { "समय", "विभाग", "उपयोगकर्ता", "संदर्भ", "स्थिति", "विवरण", "संख्या", "पृष्ठ" } :
            new[] { "Time (UTC)", "Department", "User", "Reference", "Status", "Details", "Count", "Pages" };
        var cells = list.Select(x => new[] { x.At.ToString("u"), x.Dept?.ToString() ?? "", x.Actor?.ToString() ?? "", x.Reference, x.Status, x.Detail, x.Count.ToString(), x.Pages.ToString() }).Prepend(header);
        if (f.Format == "xlsx")
        {
            using var book = new XLWorkbook(); var sheet = book.AddWorksheet(name); sheet.Cell(1, 1).Value = title; sheet.Cell(2, 1).Value = Pack(f);
            int i = 3; foreach (var row in cells) { for (int j = 0; j < row.Length; j++) sheet.Cell(i, j + 1).Value = row[j]; i++; }
            sheet.Row(3).Style.Font.Bold = true; sheet.Columns(1, 8).Width = 24; sheet.Column(6).Width = 52; sheet.SheetView.FreezeRows(3);
            using var output = new MemoryStream(); book.SaveAs(output);
            return Results.File(output.ToArray(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name + ".xlsx");
        }
        using var playwright = await Playwright.CreateAsync();
        await using var browser = await playwright.Chromium.LaunchAsync(new() { Channel = w.Env["ReportBrowser"] ?? "msedge", Headless = true });
        var page = await browser.NewPageAsync(new() { JavaScriptEnabled = false });
        var html = new StringBuilder("<meta charset=utf-8><style>body{font:12px 'Nirmala UI',sans-serif}table{border-collapse:collapse;width:100%}td{border:1px solid #aaa;padding:5px;overflow-wrap:anywhere}tr{break-inside:avoid}</style>");
        html.Append("<h2>" + WebUtility.HtmlEncode(title) + "</h2>" + WebUtility.HtmlEncode(Pack(f)) + "<table>");
        foreach (var row in cells) { html.Append("<tr>"); foreach (var val in row) html.Append("<td>" + WebUtility.HtmlEncode(val) + "</td>"); html.Append("</tr>"); }
        await page.SetContentAsync(html.Append("</table>").ToString());
        var bytes = await page.PdfAsync(new() { Format = "A4", Landscape = true, DisplayHeaderFooter = true, HeaderTemplate = "<span></span>", FooterTemplate = "<span style='font-size:9px;margin:auto' class='pageNumber'></span>", Margin = new() { Top = "15mm", Bottom = "15mm", Left = "10mm", Right = "10mm" } });
        return Results.File(bytes, "application/pdf", name + ".pdf");
    }
}
