public static class Physical
{
    public record Placement(int Version, int Shelf, string Position);
    public record Issue(int? EmployeeId, int[] Records, DateOnly Due, string Purpose, string? Borrower, int? Department);
    public record Return(int Version, int[] Records, string Condition);
    public record Intake(int Department, string Reference, int Expected, int? EmployeeId, string? Holder);
    public record Reconcile(int Version, string Action, int Count, string Note);
    public record Import(Registry.Draft[] Rows, string? Digest);
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/locations", async (Work w) =>
        {
            var places = await w.Db.Set<Place>()
                .Where(p => w.Dept == null || p.Department == w.Dept)
                .OrderBy(p => p.Level).ThenBy(p => p.Name)
                .ToListAsync();
            var shelfCounts = await w.Db.Records
                .Where(r => !r.Deleted && r.Shelf != null && (w.Dept == null || r.Department == w.Dept))
                .GroupBy(r => r.Shelf!.Value)
                .Select(g => new { id = g.Key, count = g.Count() })
                .ToDictionaryAsync(x => x.id, x => x.count);
            var occupiedMap = new Dictionary<int, int>();
            var capacityMap = new Dictionary<int, int>();
            foreach (var p in places.OrderByDescending(p => p.Level))
            {
                var direct = shelfCounts.GetValueOrDefault(p.Id, 0);
                var children = places.Where(c => c.Parent == p.Id).ToList();
                var childOccupied = children.Sum(c => occupiedMap.GetValueOrDefault(c.Id, 0));
                var childCapacity = children.Sum(c => capacityMap.GetValueOrDefault(c.Id, 0));
                occupiedMap[p.Id] = direct + childOccupied;
                capacityMap[p.Id] = childCapacity > 0 ? childCapacity : Math.Max(p.Capacity, 0);
            }
            return places.Select(p =>
            {
                var direct = shelfCounts.GetValueOrDefault(p.Id, 0);
                var occupied = occupiedMap.GetValueOrDefault(p.Id, direct);
                var capacity = capacityMap.GetValueOrDefault(p.Id, Math.Max(p.Capacity, 0));
                return new { place = p, count = occupied, directCount = direct, occupied, capacity };
            });
        }).Gate("locations.view", "physical");
        static async Task SaveLocation(Work w, Place b)
        {
            await Admin.Ref(w, "Department", b.Department);
            b.Name = (b.Name ?? "").Trim();
            b.Code = (b.Code ?? "").Trim();
            b.Layout = (b.Layout ?? "").Trim();
            Check(!string.IsNullOrWhiteSpace(b.Name) && b.Level is >= 0 and <= 3 && b.Capacity >= 0
                && b.State is "Active" or "Restricted" or "Maintenance" or "Inactive" or "Decommissioned");
            if (b.Parent != null) await Path(w, b.Parent.Value, b.Department, b.Level - 1); else Check(b.Level == 0);
            Check(!await w.Db.Set<Place>().AnyAsync(p => p.Id != b.Id && p.Parent == b.Parent && p.Department == b.Department && p.Name == b.Name), "Duplicate location");
            if (b.Id == 0) { b.Version = 1; b.At = Now; w.Db.Add(b); }
            else
            {
                var p = Found(await w.Db.Set<Place>().FindAsync(b.Id)); Match(p, b.Version);
                Check(b.Department == p.Department && b.Parent == p.Parent && b.Level == p.Level);
                if (b.State != "Active") Check(!await w.Db.Records.AnyAsync(x => x.Shelf == b.Id) && !await w.Db.Set<Place>().AnyAsync(x => x.Parent == b.Id && x.State == "Active"), "Location in use");
                b.At = p.At; b.Version++; w.Db.Entry(p).CurrentValues.SetValues(b);
            }
            await w.Db.SaveChangesAsync(); Operations.Event(w, "Location", b.Id, b.Department, b.State, Pack(b));
        }
        api.MapPost("/locations", (Work w, Place b) => SaveLocation(w, b)).Gate("locations.manage", "physical");
        api.MapPut("/locations/{id:int}", (Work w, int id, Place b) => { b.Id = id; return SaveLocation(w, b); }).Gate("locations.manage", "physical");
        api.MapDelete("/locations/{id:int}", async (Work w, int id) =>
        {
            var p = Found(await w.Db.Set<Place>().FindAsync(id)); w.Scope(p.Department);
            if (await w.Db.Set<Place>().AnyAsync(x => x.Parent == id)) throw new Problem("Remove child locations before deleting", 409);
            if (await w.Db.Records.AnyAsync(r => r.Shelf == id)) throw new Problem("Location has assigned records", 409);
            w.Db.Remove(p);
            await w.Db.SaveChangesAsync();
            Operations.Event(w, "Location", id, p.Department, "Deleted", Pack(p));
        }).Gate("locations.manage", "physical");
        api.MapPost("/records/{id:int}/place", async (Work w, int id, Placement b) =>
        {
            var r = await w.Record(id); Match(r, b.Version); Check(r.Physical == "Available"); await Path(w, b.Shelf, r.Department, 3);
            r.Shelf = b.Shelf; r.Position = b.Position; r.Version++; Operations.Event(w, "Record", id, r.Department, "Relocation", Pack(b));
        }).Gate("locations.manage", "physical");
        api.MapGet("/employees", async (Work w, string? q) =>
        {
            w.Need(w.Can("employees.manage") || w.Can("issue.issue") || w.Can("issue.view"));
            return await w.Db.Set<Employee>().Where(e => w.Dept == null || e.Department == w.Dept)
                .Where(e => q == null || e.Name.Contains(q)).OrderBy(e => e.Name).ToListAsync();
        }).Gate("signed", "physical");
        api.MapPost("/employees", async (Work w, Employee b) =>
        {
            await Admin.Ref(w, "Department", b.Department); Check(b.State is "Active" or "Inactive" or "Retired" && !string.IsNullOrWhiteSpace(b.Name));
            if (b.Id == 0) { b.Version = 1; b.At = Now; w.Db.Add(b); }
            else { var e = Found(await w.Db.Set<Employee>().FindAsync(b.Id)); Match(e, b.Version); Check(e.Department == b.Department); e.Name = b.Name; e.State = b.State; e.Version++; }
        }).Gate("employees.manage", "physical");
        api.MapDelete("/employees/{id:int}", async (Work w, int id) =>
        {
            var e = Found(await w.Db.Set<Employee>().FindAsync(id)); w.Scope(e.Department);
            Check(!await w.Db.Set<Receipt>().AnyAsync(r => r.EmployeeId == id), "Borrower has issue receipts and cannot be deleted", 409);
            w.Db.Remove(e);
            await w.Db.SaveChangesAsync();
            Operations.Event(w, "Employee", id, e.Department, "Deleted", Pack(e));
        }).Gate("employees.manage", "physical");
        api.MapGet("/receipts", async (Work w, int? page, int? take, bool? open, string? state) =>
        {
            var today = DateOnly.FromDateTime(Now.UtcDateTime);
            var query = w.Db.Set<Receipt>()
                .Where(x => w.Dept == null || x.Department == w.Dept)
                .Where(x => open != true || x.Lines.Any(l => l.Returned == null));
            if (state != null)
                query = query.Where(x => state == (x.Lines.All(l => l.Returned != null) ? "Returned" : x.Due < today ? "Overdue" : x.Lines.Any(l => l.Returned != null) ? "Partially returned" : "Issued"));
            return await Paged(query.OrderByDescending(x => x.Id).Select(x => new
            {
                x.Id,
                x.Version,
                x.Due,
                x.Purpose,
                x.At,
                x.EmployeeId,
                borrower = x.Borrower != "" ? x.Borrower : w.Db.Set<Employee>().Where(e => e.Id == x.EmployeeId).Select(e => e.Name).FirstOrDefault(),
                state = x.Lines.All(l => l.Returned != null) ? "Returned" : x.Due < today ? "Overdue" : x.Lines.Any(l => l.Returned != null) ? "Partially returned" : "Issued",
                lines = x.Lines.Select(l => new { l.EntryId, l.Condition, l.Returned, number = w.Db.Records.Where(r => r.Id == l.EntryId).Select(r => r.Number).First() })
            }), page, take);
        }).Gate("issue.view", "physical");
        api.MapGet("/receipts/summary", async (Work w) =>
        {
            var today = DateOnly.FromDateTime(Now.UtcDateTime);
            var all = w.Db.Set<Receipt>().Where(x => w.Dept == null || x.Department == w.Dept);
            var open = all.Where(x => x.Lines.Any(l => l.Returned == null));
            return new
            {
                open = await open.CountAsync(),
                issued = await open.Where(x => x.Due >= today).CountAsync(),
                overdue = await open.Where(x => x.Due < today).CountAsync(),
                partial = await all.Where(x => x.Lines.Any(l => l.Returned != null) && x.Lines.Any(l => l.Returned == null)).CountAsync(),
                returned = await all.Where(x => x.Lines.Any() && x.Lines.All(l => l.Returned != null)).CountAsync()
            };
        }).Gate("issue.view", "physical");
        api.MapPost("/receipts", async (Work w, Issue b) =>
        {
            Employee? e = b.EmployeeId is int employeeId ? Found(await w.Db.Set<Employee>().FindAsync(employeeId)) : null;
            var custom = b.Borrower?.Trim();
            Check(e != null || (!string.IsNullOrEmpty(custom) && custom.Length <= 160 && b.Department is int), "Choose a registered borrower or provide a name and department");
            var department = e?.Department ?? b.Department!.Value;
            await Admin.Ref(w, "Department", department); w.Scope(department);
            Check((e == null || e.State == "Active") && b.Records.Length > 0 && b.Due >= DateOnly.FromDateTime(Now.UtcDateTime) && !string.IsNullOrWhiteSpace(b.Purpose));
            var who = e?.Name ?? custom!;
            var receipt = new Receipt { Department = department, EmployeeId = e?.Id, Borrower = e != null ? "" : who, Due = b.Due, Purpose = b.Purpose };
            w.Db.Add(receipt); await w.Db.SaveChangesAsync();
            foreach (var id in b.Records.Distinct())
            {
                var r = await w.Record(id);
                Check(r.Physical == "Available", $"File {r.Number} is currently {r.Physical} and cannot be issued");
                if (r.Shelf != null) await Path(w, r.Shelf!.Value, r.Department, 3); r.Physical = "Issued"; r.Version++; receipt.Lines.Add(new Line { EntryId = id });
                Operations.Event(w, "Record", id, r.Department, "Issue", "#" + receipt.Id + " " + r.Number + " · " + who);
            }
            return new { receipt.Id };
        }).Gate("issue.issue", "physical");
        api.MapPost("/receipts/{id:int}/return", async (Work w, int id, Return b) =>
        {
            var receipt = Found(await w.Db.Set<Receipt>().Include(x => x.Lines).SingleOrDefaultAsync(x => x.Id == id));
            w.Scope(receipt.Department); Match(receipt, b.Version); Check(b.Records.Length > 0 && !string.IsNullOrWhiteSpace(b.Condition));
            foreach (var rid in b.Records.Distinct())
            {
                var l = Found(receipt.Lines.SingleOrDefault(l => l.EntryId == rid && l.Returned == null)); var r = await w.Record(rid);
                l.Returned = Now; l.Condition = b.Condition; r.Physical = "Available"; r.Version++;
                Operations.Event(w, "Record", rid, r.Department, "Return", "#" + id + " " + r.Number + " · " + b.Condition);
            }
            receipt.Version++;
        }).Gate("issue.return", "physical");
        api.MapGet("/movements", async (Work w, int? page, int? take) => await Paged(w.Db.Set<Operation>().Where(o => (w.Dept == null || w.Dept == o.Department) && o.Area == "Record").OrderByDescending(x => x.Id), page, take)).Gate("issue.view", "physical");
        api.MapGet("/custody", async (Work w, int? page, int? take) => await Paged(w.Db.Set<Lot>().Where(l => w.Dept == null || w.Dept == l.Department).OrderByDescending(x => x.Id)
            .Select(l => new
            {
                l.Id,
                l.Version,
                l.Department,
                l.Reference,
                l.Expected,
                l.Actual,
                l.Returned,
                l.Signed,
                l.EmployeeId,
                holder = l.Holder != "" ? l.Holder : w.Db.Set<Employee>().Where(e => e.Id == l.EmployeeId).Select(e => e.Name).FirstOrDefault()
            }), page, take)).Gate("custody.manage", "physical");
        api.MapPost("/custody", async (Work w, Intake b) =>
        {
            Employee? e = b.EmployeeId is int employeeId ? Found(await w.Db.Set<Employee>().FindAsync(employeeId)) : null;
            var custom = b.Holder?.Trim();
            var department = e?.Department ?? b.Department;
            await Admin.Ref(w, "Department", department); w.Scope(department);
            Check(b.Expected > 0 && !string.IsNullOrWhiteSpace(b.Reference) && b.Reference.Length <= 160);
            var holder = e?.Name ?? custom;
            Check(!string.IsNullOrEmpty(holder) && holder.Length <= 160, "Choose a registered holder or provide a name");
            var lot = new Lot { Department = department, Expected = b.Expected, Reference = b.Reference, EmployeeId = e?.Id, Holder = e != null ? "" : holder };
            w.Db.Add(lot); await w.Db.SaveChangesAsync();
            Operations.Event(w, "Custody", lot.Id, department, "Intake", Pack(new { b.Reference, holder, b.Expected }));
        }).Gate("custody.manage", "physical");
        api.MapPut("/custody/{id:int}", async (Work w, int id, Reconcile b) =>
        {
            var lot = Found(await w.Db.Set<Lot>().FindAsync(id)); w.Scope(lot.Department); Match(lot, b.Version); Check(!lot.Signed);
            switch (b.Action)
            {
                case "Reconcile": Check(lot.Actual == null && b.Count >= 0 && (b.Count == lot.Expected || !string.IsNullOrWhiteSpace(b.Note))); lot.Actual = b.Count; break;
                case "Return": Check(b.Count > 0 && b.Count <= lot.Actual - lot.Returned); lot.Returned += b.Count; break;
                case "Sign": Check(lot.Returned == lot.Actual && !string.IsNullOrWhiteSpace(b.Note)); lot.Signed = true; break;
                default: throw new Problem("Invalid action");
            }
            lot.Version++; Operations.Event(w, "Custody", id, lot.Department, b.Action, Pack(b));
        }).Gate("custody.manage", "physical");
        api.MapGet("/labels/{id:int}", async (Work w, int id) => { var r = await w.Record(id); return new { r.Number, value = r.Label ?? r.Number }; }).Gate("barcode.view", "barcode");
        api.MapPost("/labels/{id:int}/print", async (Work w, int id) => { var r = await w.Record(id); return new { r.Number, value = r.Label ?? r.Number }; }).Gate("barcode.print", "barcode");
        api.MapPost("/import", ImportRows).Gate("records.import");
    }
    static async Task Path(Work w, int id, int dept, int level)
    {
        Check(level >= 0);
        var p = Found(await w.Db.Set<Place>().FindAsync(id));
        Check(p.Department == dept && p.Level == level && p.State == "Active", "Inactive or invalid location");
        if (level > 0) await Path(w, p.Parent ?? 0, dept, level - 1);
    }
    static async Task<object> ImportRows(Work w, Import b)
    {
        w.Need(w.Can("records.create")); Check(b.Rows.Length is > 0 and <= 500);
        var digest = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Pack(b.Rows))));
        var errors = new List<object>(); var result = new List<object>();
        var refs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (row, index) in b.Rows.Select((r, i) => (r, i)))
        {
            try
            {
                Check(row.Request != Guid.Empty && !string.IsNullOrWhiteSpace(row.Title) && refs.Add(row.Request.ToString()), "Duplicate request or missing title");
                await Admin.Ref(w, "Department", row.Department); await Admin.Ref(w, "Institution", row.Institution); await Admin.Ref(w, "Kind", row.Kind);
                await Admin.Ref(w, "Affiliation", row.Affiliation); var size = await Admin.Ref(w, "Size", row.Size);
                Check(size.Code != "A0", "Attach A0 maps to documents after import"); Check(w.C.Barcode || string.IsNullOrEmpty(row.Label));
                if (!string.IsNullOrWhiteSpace(row.Legacy)) Check(refs.Add("legacy:" + row.Legacy.Trim()) && !await w.Db.Records.AnyAsync(r => r.Legacy == row.Legacy && r.Request != row.Request), "Duplicate reference");
                if (!string.IsNullOrWhiteSpace(row.Label)) Check(refs.Add("label:" + row.Label.Trim()) && !await w.Db.Records.AnyAsync(r => r.Label == row.Label && r.Request != row.Request), "Duplicate identifier");
                var template = await w.Db.Set<Template>().Where(t => t.Active && t.Kind == row.Kind && (t.Affiliation == null || t.Affiliation == row.Affiliation)).OrderByDescending(t => t.Affiliation.HasValue).FirstOrDefaultAsync();
                await Registry.Validate(w, new Entry { TemplateId = template?.Id, Metadata = Pack(row.Fields ?? []) }, false);
            }
            catch (Problem p) { errors.Add(new { row = index + 1, error = p.Message }); }
        }
        if (b.Digest != null) { Check(b.Digest == digest && errors.Count == 0, "Validate again"); foreach (var row in b.Rows) result.Add(await Registry.Save(w, row, 0)); }
        return new { digest, errors, result };
    }
}
