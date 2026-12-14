public static class Setup
{
    public record DemoAccount(string Login, string Password, string Role, string Name, string BuiltIn);
    public static readonly DemoAccount[] DemoAccounts = [
        new("demo-superadmin", "SuperAdmin@123", "Super Admin", "Demo Super Admin", "root"),
        new("demo-admin", "Admin@123", "Administrator", "Demo Administrator", "admin"),
        new("maker", "Maker@123", "Data Entry Operator", "Demo Maker", "maker"),
        new("reviewer", "Reviewer@123", "Verifier", "Demo Verifier", "checker"),
        new("uploader", "Uploader@123", "Upload Operator", "Demo Upload Operator", "delivery"),
        new("viewer", "Viewer@123", "Viewer", "Demo Viewer", "viewer"),
        new("auditor", "Auditor@123", "Auditor", "Demo Auditor", "audit")];
    public static readonly Dictionary<string, string> Status = new()
    {
        ["Draft"] = "प्रारूप",
        ["In Progress"] = "प्रगति में",
        ["Captured"] = "स्कैन किया गया",
        ["Indexed"] = "अनुक्रमित",
        ["Pending Verification"] = "सत्यापन लंबित",
        ["Verified"] = "सत्यापित",
        ["Rejected"] = "अस्वीकृत",
        ["Rework"] = "पुनः कार्य",
        ["Upload Pending"] = "अपलोड लंबित",
        ["Uploaded"] = "अपलोड किया गया",
        ["Archived"] = "संग्रहित"
    };
    public static async Task Install(Db db, IConfiguration env)
    {
        var password = env["BootstrapPassword"] ?? "";
        var config = new Config(); Identity.Policy(config, password);
        if (!await db.Database.EnsureCreatedAsync()) throw new InvalidOperationException("Use an empty dedicated catalog. Refusing to initialize an existing schema.");
        await using var tx = await db.Database.BeginTransactionAsync();
        foreach (var table in new[] { "Audit", "Changes", "Operations", "TextRevisions" })
            await db.Database.ExecuteSqlRawAsync($"CREATE TRIGGER [protect_{table}] ON [{table}] INSTEAD OF UPDATE, DELETE AS THROW 51000, 'Append only', 1;");
        await db.Database.ExecuteSqlRawAsync("CREATE TRIGGER fixed_number ON Records AFTER UPDATE AS IF UPDATE([Number]) THROW 51001, 'Immutable number', 1;");
        db.Add(config);
        const string read = "dashboard.view records.view documents.preview";
        const string make = " records.create records.edit records.index records.submit documents.capture studio.edit studio.publish documents.correct documents.retry batches.view";
        const string verify = " verification.view review.approve review.reject review.rework documents.review";
        const string deliver = " delivery.view delivery.queue delivery.run delivery.retry delivery.confirm";
        const string manage = " users.view users.manage users.lock users.reset masters.manage templates.manage batches.manage batches.assign records.archive records.restore records.delete records.import reports.view reports.export locations.view locations.manage employees.manage issue.view issue.issue issue.return custody.manage barcode.view barcode.print";
        const string admin = read + make + verify + deliver + manage + " documents.download audit.view";
        var all = (admin + " roles.manage settings.manage").Split(' ', StringSplitOptions.RemoveEmptyEntries).Distinct().ToArray();
        db.AddRange(all.Select(code => new Permission { Code = code })); await db.SaveChangesAsync();
        Role Seed(string key, string name, string rights)
        {
            var role = new Role { BuiltIn = key, Name = name, Grants = rights.Split(' ', StringSplitOptions.RemoveEmptyEntries).Distinct().Select(c => new Grant { Code = c }).ToList() };
            db.Add(role); return role;
        }
        var root = Seed("root", "Super Admin", string.Join(" ", all)); Seed("admin", "Administrator", admin);
        Seed("maker", "Data Entry Operator", read + make); Seed("checker", "Verifier", read + verify);
        Seed("delivery", "Upload Operator", read + deliver); Seed("viewer", "Viewer", read);
        Seed("audit", "Auditor", read + " reports.view reports.export audit.view batches.view verification.view");
        var bootstrapLogin = env["BootstrapLogin"] ?? "admin";
        db.Add(new Staff { Login = bootstrapLogin, Name = "Super Admin", Role = root, Hash = Identity.Hash(password) });
        void Add(string group, string code, string en, string hi, int sort = 0, string color = "neutral") =>
            db.Masters.Add(new Master { Group = group, Code = code, En = en, Hi = hi, Sort = sort, Color = color });
        int i = 0;
        foreach (var item in Status) Add("Status", item.Key, item.Key, item.Value, i++, item.Key switch
        {
            "Rejected" or "Rework" => "danger",
            "Uploaded" or "Verified" => "success",
            "Pending Verification" or "Upload Pending" => "warning",
            _ => "neutral"
        });
        foreach (var size in new[] { "A0", "A1", "A2", "A3", "A4", "Letter" }) Add("Size", size, size, size, i++);
        Add("Department", "GEN", "General", "सामान्य"); Add("Institution", "HQ", "Head office", "मुख्यालय");
        Add("Affiliation", "IN", "Internal", "आंतरिक"); Add("Kind", "FILE", "File", "फ़ाइल");
        await db.SaveChangesAsync(); await tx.CommitAsync();
    }
    public static async Task SeedDemoUsers(Db db, IConfiguration env)
    {
        if (!await db.Database.CanConnectAsync()) return;
        var roles = await db.Set<Role>().ToDictionaryAsync(r => r.BuiltIn!);
        foreach (var item in DemoAccounts)
        {
            var bootstrapLogin = env["BootstrapLogin"] ?? "admin";
            if (string.Equals(item.Login, bootstrapLogin, StringComparison.OrdinalIgnoreCase)) continue;
            if (!roles.TryGetValue(item.BuiltIn, out var role)) continue;
            var user = await db.Users.Include(x => x.Role).SingleOrDefaultAsync(x => x.Login == item.Login);
            if (user == null) { db.Users.Add(new Staff { Login = item.Login, Name = item.Name, Role = role, Hash = Identity.Hash(item.Password), First = true }); }
            else if (user.Role.BuiltIn != item.BuiltIn) throw new InvalidOperationException("A demo username is already assigned to a different role.");
        }
        await db.SaveChangesAsync();
    }
}
