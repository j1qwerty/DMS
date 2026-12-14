using System.Text.RegularExpressions;
public static class Admin
{
    public record Account(int Id, int Version, string Login, string Name, int RoleId, int? Department, bool Active, string? Password, string Reason);
    public record Security(int Version, string Reason, string? Password);
    public record Matrix(int Id, int Version, string Name, bool Active, string[] Grants);
    public record Definition(int Kind, int? Affiliation, Field[] Fields, int? Previous);
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/catalog", async (Work w) => new
        {
            masters = await w.Db.Masters.Where(m => m.Group != "Department" || w.Dept == null || m.Id == w.Dept).OrderBy(m => m.Sort).ToListAsync(),
            templates = await w.Db.Set<Template>().ToListAsync(),
            people = await w.Db.Users.Where(u => w.Dept == null || u.Department == w.Dept || u.Id == w.User.Id)
                .Select(u => new { u.Id, u.Name, u.Department, capture = u.Active && !u.Locked && u.Role.Active && u.Role.Grants.Any(g => g.Code == "documents.capture") }).ToArrayAsync(),
            notices = await w.Db.Set<Notice>().Where(n => n.StaffId == w.User.Id && !n.Read).OrderByDescending(n => n.Id).Take(20).ToListAsync()
        }).Gate("signed");
        api.MapPost("/notices/{id:int}", async (Work w, int id) => { Found(await w.Db.Set<Notice>().FirstOrDefaultAsync(n => n.Id == id && n.StaffId == w.User.Id)).Read = true; }).Gate("signed");
        api.MapGet("/users", async (Work w, string? q, int? page, int? take) => await Paged(w.Db.Users.Where(x =>
            (w.Dept == null || x.Department == w.Dept) && (q == null || x.Name.Contains(q) || x.Login.Contains(q))).OrderBy(x => x.Id)
            .Select(x => new { x.Id, x.Version, x.Name, x.Login, x.RoleId, role = x.Role.Name, x.Active, x.Locked, x.First, x.Until, x.Department }), page, take)).Gate("users.view");
        api.MapPost("/users", SaveUser).Gate("users.manage");
        foreach (var op in new[] { "lock", "unlock", "reset" })
        {
            api.MapPost("/users/{id:int}/" + op, async (Work w, int id, Security body) =>
            {
                var u = await Target(w, id, body.Version, body.Reason);
                if (op == "reset") Identity.Reset(w.C, u, body.Password ?? "", true);
                else { u.Locked = op == "lock"; u.Until = null; u.Failures = 0; u.Version++; }
            }).Gate(op == "reset" ? "users.reset" : "users.lock");
        }
        api.MapGet("/roles", async (Work w) =>
        {
            w.Need(w.Can("users.view") || w.Root);
            var roles = await w.Db.Set<Role>().Include(x => x.Grants).ToListAsync();
            return new
            {
                roles = roles.Select(r => new { r.Id, r.Name, r.BuiltIn, r.Version, r.Active, grants = r.Grants.Where(g => w.C.Barcode || !g.Code.StartsWith("barcode.")).Select(g => g.Code) }),
                permissions = await w.Db.Set<Permission>().Where(p => w.C.Barcode || !p.Code.StartsWith("barcode.")).Select(p => p.Code).ToArrayAsync()
            };
        }).Gate("signed");
        api.MapPost("/roles", SaveMatrix).Gate("roles.manage");
        api.MapGet("/settings", (Work w) => { w.Need(w.Root); return w.C; }).Gate("settings.manage");
        api.MapPut("/settings", Settings).Gate("settings.manage");
        api.MapPost("/masters", SaveMaster).Gate("masters.manage");
        api.MapPost("/templates", SaveTemplate).Gate("templates.manage");
        api.MapGet("/audit", async (Work w, string? q, int? actor, DateTimeOffset? from, DateTimeOffset? to, int? page, int? take) =>
            await Paged(w.Db.Logs.Where(a => (w.Dept == null || a.Department == w.Dept) && (actor == null || a.ActorId == actor)
            && (from == null || a.At >= from) && (to == null || a.At < to) && (q == null || a.Action.Contains(q) || a.Actor.Contains(q) || a.Target.Contains(q) || a.Correlation.Contains(q)))
            .OrderByDescending(a => a.Id), page, take)).Gate("audit.view");
    }
    public static async Task<Master> Ref(Work w, string group, int id)
    {
        var m = Found(await w.Db.Masters.FirstOrDefaultAsync(x => x.Id == id && x.Group == group && x.Active));
        if (group == "Department") w.Scope(id); return m;
    }
    static void Delegate(Work w, Role role, int? dept)
    {
        w.Need(w.Root || (role.BuiltIn != "root" && role.Grants.All(x => w.Can(x.Code)) && (w.Dept == null || w.Dept == dept)));
    }
    static async Task<Staff> Target(Work w, int id, int version, string reason)
    {
        Check(!string.IsNullOrWhiteSpace(reason), "A reason is required");
        var u = Found(await w.Db.Users.Include(x => x.Role).ThenInclude(x => x.Grants).FirstOrDefaultAsync(x => x.Id == id));
        w.Need(u.Id != w.User.Id); Delegate(w, u.Role, u.Department); Match(u, version);
        w.TargetDept = u.Department; w.Detail = Pack(new { u.Login, u.Active, u.RoleId, u.Department, reason }); return u;
    }
    static async Task SaveUser(Work w, Account body)
    {
        var role = Found(await w.Db.Set<Role>().Include(x => x.Grants).FirstOrDefaultAsync(x => x.Id == body.RoleId && x.Active));
        Delegate(w, role, body.Department);
        if (body.Department != null) await Ref(w, "Department", body.Department.Value);
        Check(role.BuiltIn != "root" || body.Department == null);
        Check(!string.IsNullOrWhiteSpace(body.Name) && Regex.IsMatch(body.Login, @"^[\w.@-]{2,80}$"));
        Staff u;
        if (body.Id == 0)
        {
            Identity.Policy(w.C, body.Password ?? "");
            u = new Staff { Login = body.Login, Hash = Identity.Hash(body.Password!) }; w.Db.Add(u);
        }
        else
        {
            u = await Target(w, body.Id, body.Version, body.Reason); u.Version++;
        }
        u.Name = body.Name; u.Role = role; u.Department = body.Department; u.Active = body.Active;
        w.TargetDept = u.Department; w.Detail += " → " + Pack(new { u.Login, u.Active, body.RoleId, u.Department });
    }
    static async Task SaveMatrix(Work w, Matrix b)
    {
        w.Need(w.Root); Check(!string.IsNullOrWhiteSpace(b.Name) && b.Name.Length <= 80);
        var r = b.Id == 0 ? new Role { Name = b.Name } : Found(await w.Db.Set<Role>().Include(x => x.Grants).FirstOrDefaultAsync(x => x.Id == b.Id));
        w.Need(r.BuiltIn != "root");
        if (b.Id > 0) { Match(r, b.Version); r.Version++; } else w.Db.Add(r);
        Check(r.BuiltIn == null || (b.Active && b.Name == r.Name), "Protected role");
        var codes = b.Grants.ToHashSet();
        w.Need(codes.All(c => w.Can(c) && c is not ("roles.manage" or "settings.manage") && (w.C.Barcode || !c.StartsWith("barcode."))));
        w.Detail = Pack(new { r.Name, r.Active, before = r.Grants.Select(g => g.Code), after = b });
        r.Name = b.Name.Trim(); r.Active = b.Active;
        foreach (var g in r.Grants.ToArray()) if (!codes.Remove(g.Code) && (w.C.Barcode || !g.Code.StartsWith("barcode."))) w.Db.Remove(g);
        foreach (var code in codes) r.Grants.Add(new Grant { Code = code });
    }
    static void Settings(Work w, Config b)
    {
        w.Need(w.Root); Match(w.C, b.Version);
        Check(b.MinLength is >= 8 and <= 128 && b.ExpiryDays is >= 0 and <= 3650 && b.History is >= 0 and <= 20 && b.FailLimit is >= 2 and <= 50
            && b.LockMinutes is >= 1 and <= 1440 && b.IdleMinutes is >= 2 and <= 1440 && b.JwtMinutes is >= 1 and <= 60 && b.SessionHours is >= 1 and <= 720
            && b.Timeout is >= 5 and <= 600 && b.Attempts is >= 1 and <= 20 && b.ReportRows is >= 100 and <= 50000 && b.BackupHour is >= 0 and <= 23);
        Check(Regex.IsMatch(b.Prefix, @"^[A-Za-z0-9_-]{0,30}(\{YYYY\}[-_]?)?\{SEQ:([1-9]|1[0-8])\}$"), "Use REC-{YYYY}-{SEQ:8} format");
        Check(b.MaxBytes is >= 1024 and <= 500000000 && b.Types.Split(',').All(x => x is "pdf" or "jpg" or "jpeg" or "png" or "tiff" or "tif"));
        Check(b.Language is "en" or "hi" && b.Ocr is "eng" or "hin" or "eng+hin" && b.Engine is "Tesseract" or "PaddleOCR");
        Check(Regex.IsMatch(b.Folder, "^[a-zA-Z0-9_-]{1,40}$") && b.Folder != "staging");
        Check(b.Mode is "Manual" or "File Export" or "REST API" or "SFTP");
        if (b.Mode is "REST API" or "SFTP") Check(Regex.IsMatch(b.Destination, "^[a-zA-Z0-9_-]{1,40}$") && w.Env[$"Destinations:{b.Destination}:Host"] != null, "Unknown destination profile");
        b.Id = w.C.Id; b.At = w.C.At; b.Version++; w.Detail = Pack(new { before = w.C, after = b }); w.Db.Entry(w.C).CurrentValues.SetValues(b);
    }
    static async Task SaveMaster(Work w, Master b)
    {
        w.Need(w.Dept == null); Check(b.Group is "Department" or "Institution" or "Affiliation" or "Kind" or "Status" or "Size");
        Check(!string.IsNullOrWhiteSpace(b.En) && !string.IsNullOrWhiteSpace(b.Hi) && !string.IsNullOrWhiteSpace(b.Code));
        Check(b.Color is "neutral" or "success" or "warning" or "danger" or "primary");
        if (b.Id == 0) { Check(b.Group is not ("Status" or "Size")); b.Version = 1; b.At = Now; w.Db.Add(b); w.Detail = Pack(b); return; }
        var m = Found(await w.Db.Masters.FindAsync(b.Id)); Match(m, b.Version);
        Check(m.Group == b.Group && m.Code == b.Code && (b.Active || b.Group is not ("Status" or "Size")));
        w.Detail = Pack(new { before = m, after = b }); b.At = m.At; b.Version++; w.Db.Entry(m).CurrentValues.SetValues(b);
    }
    static async Task SaveTemplate(Work w, Definition b)
    {
        w.Need(w.Dept == null); await Ref(w, "Kind", b.Kind); if (b.Affiliation != null) await Ref(w, "Affiliation", b.Affiliation.Value);
        var old = await w.Db.Set<Template>().SingleOrDefaultAsync(t => t.Active && t.Kind == b.Kind && t.Affiliation == b.Affiliation);
        Check(old?.Id == b.Previous, "Template changed", 409);
        Check(b.Fields.Length <= 100 && b.Fields.Select(f => f.Key).Distinct(StringComparer.OrdinalIgnoreCase).Count() == b.Fields.Length);
        foreach (var f in b.Fields)
        {
            Check(Regex.IsMatch(f.Key, "^[A-Za-z][A-Za-z0-9_]{0,60}$") && f.En.Length > 0 && f.Hi.Length > 0);
            Check(f.Type is "text" or "number" or "date" or "dropdown" or "multiselect" or "boolean");
            if (f.Type is "dropdown" or "multiselect") Check(f.Options is { Length: > 0 } && f.Options.All(o => o.Code.Length > 0 && o.En.Length > 0 && o.Hi.Length > 0));
            if (f.Pattern != null) _ = new Regex(f.Pattern, RegexOptions.None, TimeSpan.FromMilliseconds(100));
        }
        if (old != null) old.Active = false;
        w.Db.Add(new Template { Kind = b.Kind, Affiliation = b.Affiliation, Revision = (old?.Revision ?? 0) + 1, Schema = Pack(b.Fields) });
        w.Detail = Pack(b);
    }
}
