using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Domain;

namespace RecordRoom.Api.Infrastructure.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<Employee> Employees => Set<Employee>();
    public DbSet<LoginHistoryEntry> LoginHistory => Set<LoginHistoryEntry>();

    public DbSet<Room> Rooms => Set<Room>();
    public DbSet<Section> Sections => Set<Section>();
    public DbSet<StorageUnit> StorageUnits => Set<StorageUnit>();
    public DbSet<Shelf> Shelves => Set<Shelf>();
    public DbSet<Area> Areas => Set<Area>();
    public DbSet<LayoutRevision> LayoutRevisions => Set<LayoutRevision>();

    public DbSet<RecordFile> Files => Set<RecordFile>();
    public DbSet<IssueReceipt> Issues => Set<IssueReceipt>();
    public DbSet<IssueLine> IssueLines => Set<IssueLine>();
    public DbSet<IssueCreateOperation> IssueCreateOperations => Set<IssueCreateOperation>();
    public DbSet<MovementEvent> Movements => Set<MovementEvent>();
    public DbSet<AuditEntry> Audit => Set<AuditEntry>();

    public DbSet<FileScanPage> ScanPages => Set<FileScanPage>();
    public DbSet<ProcessedScanBlobCleanup> ProcessedScanBlobCleanups => Set<ProcessedScanBlobCleanup>();
    public DbSet<FileScanUploadOperation> ScanUploadOperations => Set<FileScanUploadOperation>();
    public DbSet<ScanOcrJob> ScanOcrJobs => Set<ScanOcrJob>();
    public DbSet<MapUpload> Maps => Set<MapUpload>();
    public DbSet<DocumentDerivative> Derivatives => Set<DocumentDerivative>();
    public DbSet<RecordFileDocument> FileDocuments => Set<RecordFileDocument>();
    public DbSet<DocumentOcrJob> DocumentOcrJobs => Set<DocumentOcrJob>();
    public DbSet<StudioPdfImportJob> StudioPdfImportJobs => Set<StudioPdfImportJob>();
    public DbSet<StudioPdfImportStagedPage> StudioPdfImportStagedPages => Set<StudioPdfImportStagedPage>();
    public DbSet<StudioPdfImportBlobKey> StudioPdfImportBlobKeys => Set<StudioPdfImportBlobKey>();
    public DbSet<BulkImportJob> BulkJobs => Set<BulkImportJob>();
    public DbSet<BulkImportRow> BulkRows => Set<BulkImportRow>();
    public DbSet<BarcodeJob> BarcodeJobs => Set<BarcodeJob>();

    public DbSet<Inquiry> Inquiries => Set<Inquiry>();
    public DbSet<MediaLink> MediaLinks => Set<MediaLink>();
    public DbSet<CustodyEvent> CustodyEvents => Set<CustodyEvent>();
    public DbSet<CustodyReturnOperation> CustodyReturnOperations => Set<CustodyReturnOperation>();
    public DbSet<CustodyReconcileOperation> CustodyReconcileOperations =>
        Set<CustodyReconcileOperation>();
    public DbSet<Department> Departments => Set<Department>();

    public DbSet<FeatureSetting> FeatureSettings => Set<FeatureSetting>();
    public DbSet<RolePermission> RolePermissions => Set<RolePermission>();
    public DbSet<RolePermissionRevision> RolePermissionRevisions => Set<RolePermissionRevision>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        // ---------------------------------------------------------------- identity
        b.Entity<AppUser>(e =>
        {
            e.ToTable("Users");
            e.HasIndex(x => x.UserName).IsUnique();
            e.HasOne(x => x.Employee).WithMany(x => x.Users).HasForeignKey(x => x.EmployeeCode)
                .HasPrincipalKey(x => x.EmployeeCode).OnDelete(DeleteBehavior.NoAction);
            e.Property(x => x.UserName).HasMaxLength(64);
        });

        b.Entity<Employee>(e =>
        {
            e.ToTable("Employees");
            e.HasIndex(x => x.EmployeeCode).IsUnique();
            e.Property(x => x.EmployeeCode).HasMaxLength(32);
        });

        b.Entity<LoginHistoryEntry>(e =>
        {
            e.ToTable("LoginHistory");
            e.HasIndex(x => x.LoginAt);
            e.Property(x => x.SessionId).HasMaxLength(32);
            e.HasIndex(x => x.SessionId);
        });

        // --------------------------------------------------------------- location
        b.Entity<Room>(e =>
        {
            e.ToTable("Rooms");
            e.HasIndex(x => x.Code).IsUnique();
            e.Property(x => x.Code).HasMaxLength(32);
        });

        b.Entity<Section>(e =>
        {
            e.ToTable("Sections");
            e.HasIndex(x => new { x.RoomId, x.Name }).IsUnique();
            e.Property(x => x.Code).HasMaxLength(64);
            e.HasOne(x => x.Room).WithMany(x => x.Sections).HasForeignKey(x => x.RoomId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<StorageUnit>(e =>
        {
            e.ToTable("StorageUnits");
            e.HasIndex(x => new { x.RoomId, x.Code }).IsUnique();
            e.HasIndex(x => x.Barcode).IsUnique();
            e.Property(x => x.Code).HasMaxLength(32);
            e.Property(x => x.Barcode).HasMaxLength(64);
            // Layout coordinates are percentages; without an explicit precision
            // SQL Server silently truncates them.
            e.Property(x => x.X).HasPrecision(6, 2);
            e.Property(x => x.Y).HasPrecision(6, 2);
            e.Property(x => x.Width).HasPrecision(6, 2);
            e.Property(x => x.Height).HasPrecision(6, 2);
            e.HasOne(x => x.Room).WithMany(x => x.StorageUnits).HasForeignKey(x => x.RoomId)
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne(x => x.Section).WithMany(x => x.StorageUnits).HasForeignKey(x => x.SectionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Shelf>(e =>
        {
            e.ToTable("Shelves");
            e.HasIndex(x => x.Barcode).IsUnique();
            e.Property(x => x.Barcode).HasMaxLength(64);
            e.Property(x => x.Code).HasMaxLength(64);
            e.HasOne(x => x.StorageUnit).WithMany(x => x.Shelves).HasForeignKey(x => x.StorageUnitId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<Area>(e =>
        {
            e.ToTable("Areas");
            e.HasIndex(x => x.Name).IsUnique();
        });

        b.Entity<LayoutRevision>(e =>
        {
            e.ToTable("LayoutRevisions");
            e.HasIndex(x => new { x.RoomId, x.Revision }).IsUnique();
            e.HasOne(x => x.Room).WithMany().HasForeignKey(x => x.RoomId).OnDelete(DeleteBehavior.Cascade);
        });

        // ----------------------------------------------------------------- files
        b.Entity<RecordFile>(e =>
        {
            e.ToTable("Files");
            // The legacy UNIQUE KEY on file_barcode.
            e.HasIndex(x => x.Barcode).IsUnique();
            // D1: the search box seeks into these on prefix matches.
            e.HasIndex(x => x.FileNumber);
            e.HasIndex(x => x.EOfficeReference);
            e.HasIndex(x => new { x.Department, x.Status });
            e.HasIndex(x => x.ShelfId);
            e.Property(x => x.Barcode).HasMaxLength(64);
            e.Property(x => x.FileNumber).HasMaxLength(64);
            e.Property(x => x.Subject).HasMaxLength(400);
            e.Property(x => x.RecordKind).HasMaxLength(8);
            e.Property(x => x.DocumentSize).HasMaxLength(16);
            e.Property(x => x.EOfficeReference).HasMaxLength(200);
            e.Property(x => x.LocationDisplay).HasMaxLength(300);
            e.HasOne(x => x.Shelf).WithMany(x => x.Files).HasForeignKey(x => x.ShelfId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<IssueReceipt>(e =>
        {
            e.ToTable("IssueReceipts");
            e.HasIndex(x => x.ReceiptNumber).IsUnique();
            e.HasIndex(x => x.Status);
            e.Property(x => x.ReceiptNumber).HasMaxLength(32);
            e.HasMany(x => x.Lines).WithOne(x => x.IssueReceipt!).HasForeignKey(x => x.IssueReceiptId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<IssueLine>(e =>
        {
            e.ToTable("IssueLines");
            e.HasIndex(x => new { x.IssueReceiptId, x.RecordFileId }).IsUnique();
            // A file can appear on many historical receipts, but only one line
            // without a return timestamp may claim it at a time.
            e.HasIndex(x => x.RecordFileId, "IX_IssueLines_RecordFileId");
            e.HasIndex(x => x.RecordFileId, "IX_IssueLines_Active_RecordFileId")
                .IsUnique().HasFilter("[ReturnedAt] IS NULL");
            e.HasOne(x => x.RecordFile).WithMany(x => x.IssueLines).HasForeignKey(x => x.RecordFileId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<IssueCreateOperation>(e =>
        {
            e.ToTable("IssueCreateOperations");
            e.HasKey(x => new { x.IssuerUserId, x.RequestId });
            e.Property(x => x.RequestFingerprint).HasMaxLength(64).IsRequired();
            e.HasOne<IssueReceipt>().WithMany().HasForeignKey(x => x.IssueReceiptId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MovementEvent>(e =>
        {
            e.ToTable("Movements");
            e.HasIndex(x => x.At);
            e.HasIndex(x => x.RecordFileId);
        });

        b.Entity<AuditEntry>(e =>
        {
            e.ToTable("AuditLog");
            e.HasIndex(x => x.At);
            e.HasIndex(x => x.Entity);
            e.Property(x => x.Entity).HasMaxLength(64);
        });

        // ---------------------------------------------------------- digitization
        // One scan table per file: pages are keyed by barcode + page no +
        // version and reviewed individually; there are no employee batches.
        b.Entity<FileScanPage>(e =>
        {
            e.ToTable("FileScanPages");
            e.Property(x => x.StorageKey).HasMaxLength(80);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.DocumentSize).HasMaxLength(8);
            e.Property(x => x.Enhancement).HasMaxLength(200);
            e.Property(x => x.ProcessedStorageKey).HasMaxLength(80);
            e.Property(x => x.ProcessedBy).HasMaxLength(64);
            e.Property(x => x.OcrRevision).IsConcurrencyToken();
            e.Property(x => x.OcrTextSource).HasMaxLength(24);
            e.HasIndex(x => new { x.StudioPdfImportJobId, x.PageIndex }).IsUnique()
                .HasFilter("[StudioPdfImportJobId] IS NOT NULL AND [PageIndex] IS NOT NULL");
            e.HasIndex(x => new { x.Barcode, x.PageNo, x.Version }).IsUnique();
            e.HasIndex(x => x.Status);
            // The studio lists pages in composition order.
            e.HasIndex(x => new { x.Barcode, x.OrderIndex });
            e.HasOne(x => x.RecordFile).WithMany(x => x.ScanPages).HasForeignKey(x => x.Barcode)
                .HasPrincipalKey(x => x.Barcode).OnDelete(DeleteBehavior.Restrict);
            e.HasOne<StudioPdfImportJob>().WithMany().HasForeignKey(x => x.StudioPdfImportJobId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<ProcessedScanBlobCleanup>(e =>
        {
            e.ToTable("ProcessedScanBlobCleanups");
            e.Property(x => x.StorageKey).HasMaxLength(80).IsRequired();
            e.HasIndex(x => new { x.NextAttemptAt, x.LeaseUntil });
        });

        b.Entity<FileScanUploadOperation>(e =>
        {
            e.ToTable("FileScanUploadOperations");
            e.HasKey(x => x.Id);
            e.Property(x => x.Sha256).HasMaxLength(64).IsRequired();
            e.Property(x => x.FileName).HasMaxLength(260).IsRequired();
            e.Property(x => x.ContentType).HasMaxLength(100).IsRequired();
            e.HasIndex(x => new { x.TargetScanId, x.OperationId }).IsUnique();
        });

        b.Entity<ScanOcrJob>(e =>
        {
            e.ToTable("ScanOcrJobs");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.SourceRevision).HasMaxLength(64).IsRequired();
            e.Property(x => x.SourceVariant).HasMaxLength(16).IsRequired();
            e.Property(x => x.SourceStorageKey).HasMaxLength(80).IsRequired();
            e.Property(x => x.Engine).HasMaxLength(32).IsRequired();
            e.Property(x => x.Languages).HasMaxLength(64).IsRequired();
            e.Property(x => x.Model).HasMaxLength(256).IsRequired();
            e.Property(x => x.Status).HasMaxLength(24).IsRequired();
            e.Property(x => x.Stage).HasMaxLength(32).IsRequired();
            e.Property(x => x.FailureCode).HasMaxLength(64);
            e.Property(x => x.AttemptCount).HasDefaultValue(0);
            e.HasIndex(x => new { x.Status, x.NextAttemptAt, x.RequestedAt });
            e.HasIndex(x => new { x.Status, x.HeartbeatAt });
            e.HasIndex(x => new { x.ScanId, x.RequestedAt });
            e.HasIndex(x => new { x.ScanId, x.SourceRevision, x.SourceVariant })
                .IsUnique()
                .HasFilter("[Status] IN ('Queued', 'Running')");
            e.HasOne<FileScanPage>().WithMany().HasForeignKey(x => x.ScanId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<DocumentDerivative>(e =>
        {
            e.ToTable("DocumentDerivatives");
            e.Property(x => x.Barcode).HasMaxLength(64);
            e.Property(x => x.FileName).HasMaxLength(255);
            e.Property(x => x.StorageKey).HasMaxLength(80);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.CreatedBy).HasMaxLength(64);
            e.Property(x => x.TextLayerOutcome).HasMaxLength(40);
            e.Property(x => x.BuildRequestHash).HasMaxLength(64);
            e.HasIndex(x => new { x.Barcode, x.BuildOperationId })
                .IsUnique()
                .HasFilter("[BuildOperationId] IS NOT NULL");
            // Round 4: reviewer sign-off on a built deliverable.
            e.Property(x => x.Status).HasMaxLength(32);
            e.Property(x => x.ReviewedBy).HasMaxLength(64);
            e.Property(x => x.ReviewNote).HasMaxLength(500);
            e.Property(x => x.CompressedFrom).HasMaxLength(255);
            e.Property(x => x.CompressionLevel).HasMaxLength(16);
            e.HasIndex(x => x.Barcode);
            e.HasOne(x => x.RecordFile).WithMany().HasForeignKey(x => x.Barcode)
                .HasPrincipalKey(x => x.Barcode).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<MapUpload>(e =>
        {
            e.ToTable("MapUploads");
            e.Property(x => x.StorageKey).HasMaxLength(80);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.HasIndex(x => new { x.Barcode, x.PageNo, x.Version }).IsUnique();
            e.HasOne(x => x.RecordFile).WithMany(x => x.Maps).HasForeignKey(x => x.Barcode)
                .HasPrincipalKey(x => x.Barcode).OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<RecordFileDocument>(e =>
        {
            e.ToTable("RecordFileDocuments");
            e.Property(x => x.OcrRevision).IsConcurrencyToken();
            e.Property(x => x.OcrPageSourcesJson).HasColumnType("nvarchar(max)");
            e.Property(x => x.OriginalFileName).HasMaxLength(255);
            e.Property(x => x.StorageKey).HasMaxLength(80);
            e.Property(x => x.ContentType).HasMaxLength(100);
            e.Property(x => x.Sha256).HasMaxLength(64);
            e.Property(x => x.UploadedBy).HasMaxLength(256);
            e.HasIndex(x => new { x.RecordFileId, x.Version }).IsUnique();
            e.HasIndex(x => new { x.RecordFileId, x.UploadOperationId })
                .IsUnique()
                .HasFilter("[UploadOperationId] IS NOT NULL");
            e.HasOne(x => x.RecordFile).WithMany(x => x.Documents)
                .HasForeignKey(x => x.RecordFileId).OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<DocumentOcrJob>(e =>
        {
            e.ToTable("DocumentOcrJobs");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.Engine).HasMaxLength(32);
            e.Property(x => x.Languages).HasMaxLength(64);
            e.Property(x => x.Model).HasMaxLength(256);
            e.Property(x => x.Status).HasMaxLength(24).IsRequired();
            e.Property(x => x.Stage).HasMaxLength(32).IsRequired();
            e.Property(x => x.FailureCode).HasMaxLength(64);
            e.Property(x => x.AttemptCount).HasDefaultValue(0);
            e.Property(x => x.PagesSucceeded).HasDefaultValue(0);
            e.Property(x => x.PagesBlank).HasDefaultValue(0);
            e.Property(x => x.PagesFailed).HasDefaultValue(0);
            e.Property(x => x.PagesSkippedCorrections).HasDefaultValue(0);
            e.Property(x => x.PagesPreservedLegacy).HasDefaultValue(0);
            e.Property(x => x.PageOutcomesJson).HasColumnType("nvarchar(max)");
            e.HasIndex(x => new { x.RecordFileId, x.DocumentId, x.RequestedAt });
            e.HasIndex(x => new { x.RecordFileId, x.DocumentId })
                .IsUnique()
                .HasFilter("[Status] IN ('Queued', 'Running')");
            e.HasOne<RecordFile>().WithMany().HasForeignKey(x => x.RecordFileId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<StudioPdfImportJob>(e =>
        {
            e.ToTable("StudioPdfImportJobs");
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedNever();
            e.Property(x => x.SourceSha256).HasMaxLength(64).IsRequired();
            e.Property(x => x.Mode).HasMaxLength(16).IsRequired().HasDefaultValue("Append");
            e.Property(x => x.ExpectedWorkspaceRevision).HasMaxLength(64);
            e.Property(x => x.CapturedScanIdsJson).HasColumnType("nvarchar(max)");
            e.Property(x => x.RequestedBy).HasMaxLength(128).IsRequired();
            e.Property(x => x.Status).HasMaxLength(24).IsRequired();
            e.Property(x => x.Stage).HasMaxLength(32).IsRequired();
            e.Property(x => x.FailureCode).HasMaxLength(64);
            e.Property(x => x.HeartbeatAt);
            e.Property(x => x.RasterCleanupPending).HasDefaultValue(false);
            e.Property(x => x.RasterCleanupAttempts).HasDefaultValue(0);
            e.HasIndex(x => new { x.RecordFileId, x.DocumentId, x.RequestedAt });
            e.HasIndex(x => new { x.RasterCleanupPending, x.RasterCleanupNextAttemptAt })
                .HasFilter("[RasterCleanupPending] = 1");
            e.HasIndex(x => new { x.RecordFileId, x.DocumentId })
                .IsUnique()
                .HasFilter("[Status] IN ('Requested', 'Queued', 'Running')");
            e.HasOne<RecordFile>().WithMany().HasForeignKey(x => x.RecordFileId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<StudioPdfImportStagedPage>(e =>
        {
            e.ToTable("StudioPdfImportStagedPages");
            e.HasKey(x => x.Id);
            e.Property(x => x.FileName).HasMaxLength(260).IsRequired();
            e.Property(x => x.DocumentSize).HasMaxLength(8).IsRequired();
            e.Property(x => x.Note).HasMaxLength(500).IsRequired();
            e.Property(x => x.UploadedBy).HasMaxLength(128).IsRequired();
            e.Property(x => x.StorageKey).HasMaxLength(80).IsRequired();
            e.Property(x => x.ContentType).HasMaxLength(100).IsRequired();
            e.Property(x => x.Sha256).HasMaxLength(64).IsRequired();
            e.Property(x => x.OcrTextSource).HasMaxLength(24).IsRequired();
            e.HasIndex(x => new { x.JobId, x.SourcePageIndex }).IsUnique();
            e.HasOne<StudioPdfImportJob>().WithMany().HasForeignKey(x => x.JobId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<StudioPdfImportBlobKey>(e =>
        {
            e.ToTable("StudioPdfImportBlobKeys");
            e.HasKey(x => x.Id);
            e.Property(x => x.StorageKey).HasMaxLength(80).IsRequired();
            e.Property(x => x.CleanupAttempts).HasDefaultValue(0);
            e.HasIndex(x => new { x.JobId, x.SourcePageIndex }).IsUnique();
            e.HasIndex(x => new { x.JobId, x.CleanupNextAttemptAt, x.Id });
            e.HasOne<StudioPdfImportJob>().WithMany().HasForeignKey(x => x.JobId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<BulkImportJob>(e =>
        {
            e.ToTable("BulkImportJobs");
            e.HasMany(x => x.Rows).WithOne(x => x.Job!).HasForeignKey(x => x.JobId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        b.Entity<BulkImportRow>(e =>
        {
            e.ToTable("BulkImportRows");
            e.HasIndex(x => x.JobId);
        });

        b.Entity<BarcodeJob>(e =>
        {
            e.ToTable("BarcodeJobs");
            e.Property(x => x.TargetId).HasMaxLength(64);
            e.Property(x => x.Value).HasMaxLength(200);
        });

        b.Entity<Inquiry>(e => e.ToTable("Inquiries"));
        b.Entity<MediaLink>(e =>
        {
            e.ToTable("MediaLinks");
            e.Property(x => x.Url).HasMaxLength(1000);
        });

        b.Entity<CustodyEvent>(e =>
        {
            e.ToTable("CustodyEvents");
            e.Property(x => x.BatchRef).HasMaxLength(64);
            e.Property(x => x.Department).HasMaxLength(128);
            e.Property(x => x.Vendor).HasMaxLength(128);
            e.Property(x => x.RecordedBy).HasMaxLength(64);
            e.Property(x => x.SignedOffBy).HasMaxLength(64);
            e.Property(x => x.Remarks).HasMaxLength(500);
            e.HasIndex(x => x.RecordedAt);
            e.HasIndex(x => x.Department);
            e.HasIndex(x => x.Direction);
            // Returns point at their intake; the register renders "x of y" per batch.
            e.HasIndex(x => x.SourceCustodyId);
        });

        b.Entity<CustodyReturnOperation>(e =>
        {
            e.ToTable("CustodyReturnOperations");
            e.HasKey(x => new { x.ActorUserId, x.IntakeId, x.RequestId });
            e.Property(x => x.RequestFingerprint).HasMaxLength(64).IsRequired();
            e.HasOne<CustodyEvent>().WithMany().HasForeignKey(x => x.IntakeId)
                .OnDelete(DeleteBehavior.Restrict);
            e.HasOne<CustodyEvent>().WithMany().HasForeignKey(x => x.ReturnEventId)
                .OnDelete(DeleteBehavior.Restrict);
            e.HasIndex(x => x.ReturnEventId).IsUnique();
        });

        b.Entity<CustodyReconcileOperation>(e =>
        {
            e.ToTable("CustodyReconcileOperations");
            e.HasKey(x => new { x.ActorUserId, x.IntakeId, x.RequestId });
            e.Property(x => x.RequestFingerprint).HasMaxLength(64).IsRequired();
            e.Property(x => x.OutcomeJson).HasMaxLength(4000).IsRequired();
            e.HasOne<CustodyEvent>().WithMany().HasForeignKey(x => x.IntakeId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        b.Entity<Department>(e =>
        {
            e.ToTable("Departments");
            e.Property(x => x.Name).HasMaxLength(128);
            e.Property(x => x.Code).HasMaxLength(32);
            e.Property(x => x.Remarks).HasMaxLength(500);
            e.HasIndex(x => x.Name).IsUnique();
            e.HasIndex(x => x.Code).IsUnique();
        });

        // ------------------------------------------------------- configuration
        b.Entity<FeatureSetting>(e =>
        {
            e.ToTable("FeatureSettings");
            e.Property(x => x.FeatureKey).HasMaxLength(32);
            e.Property(x => x.UpdatedBy).HasMaxLength(64);
            // One live row per group: the Admin's choice, not a history.
            e.HasIndex(x => x.FeatureKey).IsUnique();
        });

        b.Entity<RolePermission>(e =>
        {
            e.ToTable("RolePermissions");
            e.Property(x => x.Role).HasMaxLength(32);
            e.Property(x => x.Permission).HasMaxLength(64);
            e.Property(x => x.GrantedBy).HasMaxLength(64);
            // Present-rows semantics: the pair is the grant.
            e.HasIndex(x => new { x.Role, x.Permission }).IsUnique();
            e.HasIndex(x => x.Role);
        });

        b.Entity<RolePermissionRevision>(e =>
        {
            e.ToTable("RolePermissionRevisions");
            e.HasKey(x => x.Role);
            e.Property(x => x.Role).HasMaxLength(32);
            e.Property(x => x.Revision).IsRequired();
            e.Property(x => x.Configured).IsRequired();
            e.HasData(
                new RolePermissionRevision { Role = "Admin", Revision = 0, Configured = false },
                new RolePermissionRevision { Role = "Supervisor", Revision = 0, Configured = false },
                new RolePermissionRevision { Role = "Operator", Revision = 0, Configured = false },
                new RolePermissionRevision { Role = "Employee", Revision = 0, Configured = false });
        });
    }
}
