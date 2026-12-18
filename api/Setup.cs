public static class Setup
{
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
        ["Upload Pending"] = "ई-ऑफिस अपलोड लंबित",
        ["Uploaded"] = "अपलोड किया गया",
        ["Archived"] = "संग्रहित"
    };
    // Incremental upgrade from the original fresh schema. Existing A0 scans keep their size.
    public static async Task Upgrade(Db db)
    {
        await using var tx = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlRawAsync("""
            DECLARE @lock int;
            EXEC @lock = sp_getapplock @Resource='FreshDms.Schema', @LockMode='Exclusive', @LockOwner='Transaction';
            IF @lock < 0 THROW 51002, 'Could not acquire schema lock', 1;
            IF OBJECT_ID('dbo.Records') IS NULL OR OBJECT_ID('dbo.LayoutDraft') IS NULL
                THROW 51003, 'Initialize an empty Fresh DMS catalog with --init first.', 1;
            IF COL_LENGTH('dbo.Assets','Size') IS NULL
            BEGIN
                ALTER TABLE dbo.Assets ADD Size int NULL;
                EXEC('UPDATE a SET Size = r.Size FROM dbo.Assets a JOIN dbo.Records r ON r.Id = a.EntryId');
                EXEC('ALTER TABLE dbo.Assets ALTER COLUMN Size int NOT NULL');
                EXEC('ALTER TABLE dbo.Assets ADD CONSTRAINT FK_Assets_Masters_Size FOREIGN KEY (Size) REFERENCES dbo.Masters(Id)');
                EXEC('CREATE INDEX IX_Assets_Size ON dbo.Assets(Size)');
            END
            IF COL_LENGTH('dbo.Config','RetentionDays') IS NULL
                ALTER TABLE dbo.Config ADD RetentionDays int NOT NULL DEFAULT 30;
            IF COL_LENGTH('dbo.Records','DeletedAt') IS NULL
            BEGIN
                ALTER TABLE dbo.Records ADD DeletedAt datetimeoffset NULL, PurgeStartedAt datetimeoffset NULL, PurgedAt datetimeoffset NULL;
                EXEC('UPDATE dbo.Records SET DeletedAt = SYSDATETIMEOFFSET() WHERE Deleted = 1');
                EXEC('CREATE INDEX IX_Records_Deleted_PurgedAt_DeletedAt ON dbo.Records(Deleted, PurgedAt, DeletedAt)');
            END
            IF COL_LENGTH('dbo.Place','Capacity') IS NULL
                ALTER TABLE dbo.Place ADD Capacity int NOT NULL DEFAULT 0;
            IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA='dbo' AND TABLE_NAME='Place' AND COLUMN_NAME='Capacity' AND IS_NULLABLE='YES')
            BEGIN
                UPDATE dbo.Place SET Capacity = 0 WHERE Capacity IS NULL;
                ALTER TABLE dbo.Place ALTER COLUMN Capacity int NOT NULL;
            END
            IF COL_LENGTH('dbo.Place','Code') IS NULL
                ALTER TABLE dbo.Place ADD Code nvarchar(40) NOT NULL DEFAULT '';
            IF COL_LENGTH('dbo.Receipt','Borrower') IS NULL
            BEGIN
                ALTER TABLE dbo.Receipt ALTER COLUMN EmployeeId int NULL;
                ALTER TABLE dbo.Receipt ADD Borrower nvarchar(160) NOT NULL DEFAULT N'';
            END
            IF COL_LENGTH('dbo.Lot','Holder') IS NULL
            BEGIN
                ALTER TABLE dbo.Lot ADD EmployeeId int NULL, Holder nvarchar(160) NOT NULL DEFAULT N'';
                ALTER TABLE dbo.Lot ADD CONSTRAINT FK_Lot_Employee_EmployeeId FOREIGN KEY (EmployeeId) REFERENCES dbo.Employee(Id);
            END
            IF COL_LENGTH('dbo.Assets','PendingPages') IS NULL
                ALTER TABLE dbo.Assets ADD PendingPages nvarchar(max) NOT NULL DEFAULT N'';
            UPDATE dbo.Masters SET En = 'e-Office upload pending', Hi = N'ई-ऑफिस अपलोड लंबित', Version = Version + 1
                WHERE [Group] = 'Status' AND Code = 'Upload Pending' AND En = 'Upload Pending' AND Hi = N'अपलोड लंबित';
            """);
        await Retention.Install(db);
        await tx.CommitAsync();
    }
    public static async Task Install(Db db, IConfiguration env)
    {
        var password = env["BootstrapPassword"];
        if (string.IsNullOrEmpty(password) && string.Equals(env["ASPNETCORE_ENVIRONMENT"], "Development", StringComparison.OrdinalIgnoreCase))
            password = "Bootstrap@123";
        password ??= "";
        var config = new Config(); Identity.Policy(config, password);
        if (!await db.Database.EnsureCreatedAsync()) throw new InvalidOperationException("Use an empty dedicated catalog. Refusing to initialize an existing schema.");
        await using var tx = await db.Database.BeginTransactionAsync();
        foreach (var table in new[] { "Audit", "Changes", "Operations", "TextRevisions" })
            await db.Database.ExecuteSqlRawAsync($"CREATE TRIGGER [protect_{table}] ON [{table}] INSTEAD OF UPDATE, DELETE AS THROW 51000, 'Append only', 1;");
        await db.Database.ExecuteSqlRawAsync("CREATE TRIGGER fixed_number ON Records AFTER UPDATE AS IF UPDATE([Number]) THROW 51001, 'Immutable number', 1;");
        await Retention.Install(db);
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
        foreach (var item in Status) Add("Status", item.Key, item.Key == "Upload Pending" ? "e-Office upload pending" : item.Key, item.Value, i++, item.Key switch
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
}
