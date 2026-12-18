global using Microsoft.EntityFrameworkCore;
global using System.Text.Json;
global using System.ComponentModel.DataAnnotations;
global using System.Security.Cryptography;
global using System.Text;
global using static Rules;

public abstract class Row
{
    public int Id { get; set; }
    public DateTimeOffset At { get; set; } = Now;
}
public abstract class Versioned : Row
{
    [ConcurrencyCheck] public int Version { get; set; } = 1;
}
[Index(nameof(Name), IsUnique = true)]
public class Role : Versioned
{
    [MaxLength(80)] public string Name { get; set; } = "";
    public string? BuiltIn { get; set; }
    public bool Active { get; set; } = true;
    public List<Grant> Grants { get; set; } = [];
}
public class Permission { [Key, MaxLength(80)] public string Code { get; set; } = ""; }
[PrimaryKey(nameof(RoleId), nameof(Code))]
public class Grant
{
    public int RoleId { get; set; }
    [MaxLength(80)] public string Code { get; set; } = "";
    public Permission Permission { get; set; } = null!;
}
[Index(nameof(Login), IsUnique = true)]
public class Staff : Versioned
{
    [MaxLength(80)] public string Login { get; set; } = "";
    public string Name { get; set; } = "";
    public int RoleId { get; set; }
    public Role Role { get; set; } = null!;
    public int? Department { get; set; }
    public bool Active { get; set; } = true;
    public bool Locked { get; set; }
    [ConcurrencyCheck] public int Failures { get; set; }
    public DateTimeOffset? Until { get; set; }
    public string Hash { get; set; } = "";
    public List<string> History { get; set; } = [];
    public DateTimeOffset Changed { get; set; } = Now;
    public bool First { get; set; } = true;
}
public class LoginSession : Versioned
{
    public int StaffId { get; set; }
    public Staff Staff { get; set; } = null!;
    public int Revision { get; set; }
    public int RoleVersion { get; set; }
    public DateTimeOffset Seen { get; set; } = Now;
    public bool Revoked { get; set; }
}
public class Rotation
{
    [Key, MaxLength(64)] public string Digest { get; set; } = "";
    public int SessionId { get; set; }
    public LoginSession Session { get; set; } = null!;
    public bool Spent { get; set; }
}
[Index(nameof(At)), Index(nameof(Department), nameof(At))]
public class Audit : Row
{
    [MaxLength(32)] public string Category { get; set; } = "";
    [MaxLength(100)] public string? RecordNumber { get; set; }
    public int? EntryId { get; set; }
    public int? Edition { get; set; }
    public int? Revision { get; set; }
    public string Channel { get; set; } = "API";
    public string Method { get; set; } = "";
    public string? ClientAddress { get; set; }
    public int? ActorId { get; set; }
    public string Actor { get; set; } = "";
    public string Role { get; set; } = "";
    public int? Department { get; set; }
    public string Action { get; set; } = "";
    public string Target { get; set; } = "";
    public string Result { get; set; } = "";
    public string Correlation { get; set; } = "";
    public string Detail { get; set; } = "";
}
public class Config : Versioned
{
    public int MinLength { get; set; } = 12;
    public bool Complex { get; set; } = true;
    public int ExpiryDays { get; set; }
    public int History { get; set; } = 5;
    public int FailLimit { get; set; } = 5;
    public int LockMinutes { get; set; } = 15;
    public int JwtMinutes { get; set; } = 10;
    public int IdleMinutes { get; set; } = 30;
    public int SessionHours { get; set; } = 12;
    public string Prefix { get; set; } = "REC-{YYYY}-{SEQ:8}";
    public int MaxBytes { get; set; } = 50000000;
    public string Types { get; set; } = "pdf,jpg,jpeg,png,tif,tiff";
    public int RetentionDays { get; set; } = 30;
    public bool Maps { get; set; } = true;
    public bool Physical { get; set; }
    public bool Barcode { get; set; }
    public bool Delivery { get; set; } = true;
    public string Language { get; set; } = "en";
    public string Ocr { get; set; } = "eng+hin";
    public string Engine { get; set; } = "Tesseract";
    public string Mode { get; set; } = "Manual";
    public string Destination { get; set; } = "";
    public int Timeout { get; set; } = 60;
    public int Attempts { get; set; } = 4;
    public string Folder { get; set; } = "originals";
    public int ReportRows { get; set; } = 5000;
    public int BackupHour { get; set; } = 2;
    public bool Reopen { get; set; } = true;
}
[Index(nameof(Group), nameof(Code), IsUnique = true)]
public class Master : Versioned
{
    [MaxLength(40)] public string Group { get; set; } = "";
    [MaxLength(60)] public string Code { get; set; } = "";
    public string En { get; set; } = "";
    public string Hi { get; set; } = "";
    public string Color { get; set; } = "neutral";
    public int Sort { get; set; }
    public bool Active { get; set; } = true;
}
public record Option(string Code, string En, string Hi);
public record Field(string Key, string En, string Hi, string Type, bool Required = false, decimal? Min = null, decimal? Max = null,
    string? Pattern = null, Option[]? Options = null, string? Help = null, string? HelpHi = null, string? Error = null, string? ErrorHi = null);
[Index(nameof(Kind), nameof(Affiliation), nameof(Revision), IsUnique = true)]
public class Template : Row
{
    public int Kind { get; set; }
    public int? Affiliation { get; set; }
    public int Revision { get; set; }
    public bool Active { get; set; } = true;
    public string Schema { get; set; } = "[]";
}
[Index(nameof(Number), IsUnique = true), Index(nameof(Request), IsUnique = true), Index(nameof(Department), nameof(Status), nameof(Id))]
[Index(nameof(Legacy), IsUnique = true), Index(nameof(Label), IsUnique = true)]
public class Entry : Versioned
{
    [MaxLength(100)] public string Number { get; set; } = "";
    public Guid Request { get; set; }
    [MaxLength(100)] public string? Legacy { get; set; }
    [MaxLength(100)] public string? Label { get; set; }
    public string Title { get; set; } = "";
    public int Department { get; set; }
    public int Institution { get; set; }
    public int Affiliation { get; set; }
    public int Kind { get; set; }
    public int Size { get; set; }
    public int? TemplateId { get; set; }
    public string Metadata { get; set; } = "{}";
    public List<IndexedValue> Fields { get; set; } = [];
    public int Maker { get; set; }
    public int Revision { get; set; } = 1;
    [MaxLength(40)] public string Status { get; set; } = "Draft";
    public string Reason { get; set; } = "";
    public bool Deleted { get; set; }
    public DateTimeOffset? DeletedAt { get; set; }
    public DateTimeOffset? PurgeStartedAt { get; set; }
    public DateTimeOffset? PurgedAt { get; set; }
    public int? BatchId { get; set; }
    public int? Shelf { get; set; }
    public string Position { get; set; } = "";
    public string Physical { get; set; } = "Available";
    public DateTimeOffset Updated { get; set; } = Now;
    public List<Asset> Files { get; set; } = [];
    public List<Change> Events { get; set; } = [];
}
[Index(nameof(Key), nameof(EntryId))]
public class IndexedValue : Row
{
    public int EntryId { get; set; }
    [MaxLength(64)] public string Key { get; set; } = "";
    public string Value { get; set; } = "";
    public decimal? Numeric { get; set; }
    public DateOnly? Date { get; set; }
}
[Index(nameof(EntryId), nameof(Revision))]
public class Change : Row
{
    public int EntryId { get; set; }
    public int Revision { get; set; }
    public int ActorId { get; set; }
    public string Actor { get; set; } = "";
    public string Action { get; set; } = "";
    public string Before { get; set; } = "";
    public string After { get; set; } = "";
    public string Reason { get; set; } = "";
    public string Snapshot { get; set; } = "";
}
public class Notice : Row
{
    public int StaffId { get; set; }
    public string Message { get; set; } = "";
    public int? EntryId { get; set; }
    public bool Read { get; set; }
}
[Index(nameof(Request), IsUnique = true), Index(nameof(State), nameof(Id))]
public class Asset : Versioned
{
    public Guid Request { get; set; }
    public int EntryId { get; set; }
    public int ActorId { get; set; }
    public string Name { get; set; } = "";
    public string Path { get; set; } = "";
    public string Mime { get; set; } = "";
    public int Edition { get; set; } = 1;
    public int? ParentId { get; set; }
    public int Size { get; set; }
    public bool SourceOnly { get; set; }
    public int? RetryPage { get; set; }
    public string PendingPages { get; set; } = "";
    public int? RequestedBy { get; set; }
    public string Review { get; set; } = "Original";
    public bool Current { get; set; } = true;
    public string Sha { get; set; } = "";
    public long Bytes { get; set; }
    public string State { get; set; } = "Queued";
    public int Progress { get; set; }
    public int? Count { get; set; }
    public string Error { get; set; } = "";
    public string Provenance { get; set; } = "";
    public DateTimeOffset Heartbeat { get; set; } = Now;
    public List<Leaf> Pages { get; set; } = [];
}
[Index(nameof(AssetId), nameof(Page), IsUnique = true)]
public class Leaf : Versioned
{
    public int AssetId { get; set; }
    public int Page { get; set; }
    public string Native { get; set; } = "";
    public string Machine { get; set; } = "";
    public string? Correction { get; set; }
    public string? CorrectionBoxes { get; set; }
    public bool RecognitionFailed { get; set; }
    public string Boxes { get; set; } = "[]";
    public string NativeBoxes { get; set; } = "[]";
    public string Review { get; set; } = "Pending";
    public double Confidence { get; set; }
}
[Index(nameof(AssetId), nameof(Page), nameof(Id))]
public class TextRevision : Row
{
    public int AssetId { get; set; }
    public int Page { get; set; }
    public int ActorId { get; set; }
    public string Actor { get; set; } = "";
    public string Origin { get; set; } = "";
    public string Text { get; set; } = "";
    public string Boxes { get; set; } = "[]";
}
[Index(nameof(AssetId), IsUnique = true)]
public class LayoutDraft : Versioned
{
    public int AssetId { get; set; }
    public string Layout { get; set; } = "[]";
    public string Undo { get; set; } = "";
    public string Redo { get; set; } = "";
    public int Editor { get; set; }
}
public class Batch : Versioned
{
    public string Name { get; set; } = "";
    public int Department { get; set; }
    public int Institution { get; set; }
    public int? Operator { get; set; }
    public string Source { get; set; } = "";
    public string Priority { get; set; } = "";
    public DateOnly? Due { get; set; }
    public string Status { get; set; } = "Draft";
    public string Remarks { get; set; } = "";
}
public class Operation : Row
{
    public int Department { get; set; }
    public int ActorId { get; set; }
    public string Actor { get; set; } = "";
    public string Area { get; set; } = "";
    public int Target { get; set; }
    public string Action { get; set; } = "";
    public string Note { get; set; } = "";
}
[Index(nameof(EntryId), nameof(Revision), IsUnique = true)]
public class Delivery : Versioned
{
    public int EntryId { get; set; }
    public int Revision { get; set; }
    public int ActorId { get; set; }
    public string Mode { get; set; } = "";
    public string Destination { get; set; } = "";
    public int ConfigVersion { get; set; }
    public int Timeout { get; set; }
    public int Limit { get; set; }
    public string Manifest { get; set; } = "";
    public string Status { get; set; } = "Pending";
    public int Attempts { get; set; }
    public string Receipt { get; set; } = "";
    public DateTimeOffset Updated { get; set; } = Now;
    public string Error { get; set; } = "";
}
public class Place : Versioned
{
    public int Department { get; set; }
    public int? Parent { get; set; }
    public string Name { get; set; } = "";
    [MaxLength(40)] public string Code { get; set; } = "";
    public int Level { get; set; }
    public string State { get; set; } = "Active";
    public string Layout { get; set; } = "";
    public int Capacity { get; set; }
}
public class Employee : Versioned
{
    public int Department { get; set; }
    public string Name { get; set; } = "";
    public string State { get; set; } = "Active";
}
public class Receipt : Versioned
{
    public int Department { get; set; }
    public int? EmployeeId { get; set; }
    [MaxLength(160)] public string Borrower { get; set; } = "";
    public DateOnly Due { get; set; }
    public string Purpose { get; set; } = "";
    public List<Line> Lines { get; set; } = [];
}
[Index(nameof(EntryId), IsUnique = true)]
public class Line : Row
{
    public int ReceiptId { get; set; }
    public int EntryId { get; set; }
    public DateTimeOffset? Returned { get; set; }
    public string Condition { get; set; } = "";
}
public class Lot : Versioned
{
    public int Department { get; set; }
    public string Reference { get; set; } = "";
    public int? EmployeeId { get; set; }
    [MaxLength(160)] public string Holder { get; set; } = "";
    public int Expected { get; set; }
    public int? Actual { get; set; }
    public int Returned { get; set; }
    public bool Signed { get; set; }
}
public class Db(DbContextOptions<Db> options) : DbContext(options)
{
    public DbSet<Entry> Records => Set<Entry>();
    public DbSet<Staff> Users => Set<Staff>();
    public DbSet<Master> Masters => Set<Master>();
    public DbSet<Audit> Logs => Set<Audit>();
    public DbSet<Asset> Assets => Set<Asset>();
    protected override void OnModelCreating(ModelBuilder b)
    {
        b.HasSequence<long>("RecordSerial");
        b.Entity<Grant>().HasOne(x => x.Permission).WithMany().HasForeignKey(x => x.Code);
        b.Entity<Rotation>(); b.Entity<Config>(); b.Entity<Operation>(); b.Entity<Lot>();
        b.Entity<Line>().HasIndex(x => x.EntryId).IsUnique().HasFilter("[Returned] IS NULL");
        b.Entity<IndexedValue>().Property(x => x.Numeric).HasPrecision(28, 8);
        foreach (var t in new[] { typeof(Staff), typeof(Batch), typeof(Entry), typeof(Place), typeof(Employee), typeof(Receipt), typeof(Lot), typeof(Operation), typeof(Audit) })
            b.Entity(t).HasOne(typeof(Master)).WithMany().HasForeignKey("Department");
        void Link<T, U>(string key) where T : class where U : class => b.Entity<T>().HasOne<U>().WithMany().HasForeignKey(key);
        Link<Entry, Master>("Institution"); Link<Entry, Master>("Kind"); Link<Entry, Master>("Size"); Link<Entry, Master>("Affiliation");
        Link<Template, Master>("Kind"); Link<Template, Master>("Affiliation"); Link<Entry, Template>("TemplateId");
        Link<Entry, Batch>("BatchId"); Link<Entry, Place>("Shelf"); Link<Entry, Staff>("Maker");
        Link<Batch, Staff>("Operator"); Link<Batch, Master>("Institution"); Link<Notice, Staff>("StaffId");
        Link<Place, Place>("Parent"); Link<Receipt, Employee>("EmployeeId"); Link<Line, Entry>("EntryId"); Link<Delivery, Entry>("EntryId");
        Link<Asset, Master>("Size");
        Link<TextRevision, Asset>("AssetId"); Link<Asset, Asset>("ParentId");
        Link<LayoutDraft, Asset>("AssetId");
        foreach (var e in b.Model.GetEntityTypes()) foreach (var fk in e.GetForeignKeys()) fk.DeleteBehavior = DeleteBehavior.NoAction;
        b.Entity<Entry>().HasIndex(x => new { x.Deleted, x.PurgedAt, x.DeletedAt });
        b.Entity<Audit>().HasIndex(x => new { x.Category, x.Id }); b.Entity<Audit>().HasIndex(x => new { x.EntryId, x.Id });
        b.Entity<Audit>().ToTable("Audit", x => x.UseSqlOutputClause(false));
        b.Entity<TextRevision>().ToTable("TextRevisions", x => x.UseSqlOutputClause(false));
        b.Entity<Change>().ToTable("Changes", x => x.UseSqlOutputClause(false));
        b.Entity<Operation>().ToTable("Operations", x => x.UseSqlOutputClause(false));
        b.Entity<Entry>().ToTable("Records", x => x.UseSqlOutputClause(false));
    }
}
