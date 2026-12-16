namespace RecordRoom.Api.Domain;

/// <summary>
/// Physical file master. <see cref="Barcode"/> is the permanent identity and is
/// unique and immutable; location is separate and changes without touching it.
/// </summary>
public class RecordFile
{
    public int Id { get; set; }
    public required string Barcode { get; set; }
    public required string FileNumber { get; set; }
    public required string Subject { get; set; }
    public string Department { get; set; } = string.Empty;
    public int Year { get; set; }
    public FileKind FileKind { get; set; } = FileKind.File;
    public string RecordKind { get; set; } = "File";
    public string DocumentSize { get; set; } = "Other";
    public string? EOfficeReference { get; set; }
    public RecordStatus Status { get; set; } = RecordStatus.Available;

    /// <summary>Derived display string: room / section / almirah / shelf codes.</summary>
    public string LocationDisplay { get; set; } = string.Empty;

    public int? RoomId { get; set; }
    public int? SectionId { get; set; }
    public int? AlmirahId { get; set; }
    public int? ShelfId { get; set; }
    public string ShelfBarcode { get; set; } = string.Empty;
    public int ApproxPosition { get; set; }

    public string Pincode { get; set; } = string.Empty;
    public string Area { get; set; } = string.Empty;
    public string PropertyNo { get; set; } = string.Empty;
    public string PropertyArea { get; set; } = string.Empty;
    public string Dealer { get; set; } = string.Empty;
    public string CodalLife { get; set; } = string.Empty;

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string CreatedBy { get; set; } = string.Empty;
    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    public string UpdatedBy { get; set; } = string.Empty;
    public DateTime LastMovementAt { get; set; } = DateTime.UtcNow;

    public string? Holder { get; set; }
    public string? HolderEmployeeCode { get; set; }
    public string Description { get; set; } = string.Empty;

    public Shelf? Shelf { get; set; }
    public List<IssueLine> IssueLines { get; set; } = [];
    public List<FileScanPage> ScanPages { get; set; } = [];
    public List<MapUpload> Maps { get; set; } = [];
    public List<RecordFileDocument> Documents { get; set; } = [];
}

/// <summary>
/// An immutable version of a document attached directly to a registry record.
/// Bytes are stored in private persistent storage; SQL contains version metadata.
/// </summary>
public class RecordFileDocument
{
    public long Id { get; set; }
    public int RecordFileId { get; set; }
    public int Version { get; set; }
    /// <summary>Stable client operation key used to make one attachment upload retry safe.</summary>
    public Guid? UploadOperationId { get; set; }
    public required string OriginalFileName { get; set; }
    public required string StorageKey { get; set; }
    public required string ContentType { get; set; }
    public long SizeBytes { get; set; }
    public required string Sha256 { get; set; }
    /// <summary>Pages in the stored PDF; null for images or an unreadable page tree.</summary>
    public int? PageCount { get; set; }
    public string? OcrPagesJson { get; set; }
    public string? OcrCorrectedPagesJson { get; set; }
    public string? OcrPageSourcesJson { get; set; }
    public DateTime? OcrProcessedAt { get; set; }
    public int OcrRevision { get; set; }
    public bool ImportToStudio { get; set; }
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public required string UploadedBy { get; set; }
    public RecordFile? RecordFile { get; set; }
}

/// <summary>Durable lifecycle snapshot for a manual OCR pass over one immutable attachment version.</summary>
public class DocumentOcrJob
{
    public Guid Id { get; set; }
    public int RecordFileId { get; set; }
    public long DocumentId { get; set; }
    public int SourceVersion { get; set; }
    public string? Engine { get; set; }
    public string? Languages { get; set; }
    public string? Model { get; set; }
    public string Status { get; set; } = "Queued";
    public string Stage { get; set; } = "Queued";
    public DateTime RequestedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? HeartbeatAt { get; set; }
    public DateTime? LastEnqueuedAt { get; set; }
    public DateTime? NextAttemptAt { get; set; }
    public int AttemptCount { get; set; }
    public DateTime? FinishedAt { get; set; }
    public int? TotalPages { get; set; }
    public int PagesCompleted { get; set; }
    public int PagesSucceeded { get; set; }
    public int PagesBlank { get; set; }
    public int PagesFailed { get; set; }
    public int PagesSkippedCorrections { get; set; }
    public int PagesPreservedLegacy { get; set; }
    public string? PageOutcomesJson { get; set; }
    public int? ResultRevision { get; set; }
    public string? FailureCode { get; set; }
}

public sealed record DocumentOcrPageOutcome(int Page, string Outcome, string? FailureCode);

/// <summary>Durable Studio PDF import request for one immutable attachment version.</summary>
public class StudioPdfImportJob
{
    public Guid Id { get; set; }
    public int RecordFileId { get; set; }
    public long DocumentId { get; set; }
    public int SourceVersion { get; set; }
    public string SourceSha256 { get; set; } = string.Empty;
    /// <summary>Append is the legacy behavior; Replace keeps its pages outside the live scan table until publication.</summary>
    public string Mode { get; set; } = "Append";
    public string? ExpectedWorkspaceRevision { get; set; }
    /// <summary>Exact live scan membership captured when a replace was requested.</summary>
    public string? CapturedScanIdsJson { get; set; }
    public int? RequestedByUserId { get; set; }
    public string RequestedBy { get; set; } = string.Empty;
    public string Status { get; set; } = "Queued";
    public string Stage { get; set; } = "Queued";
    public DateTime RequestedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? HeartbeatAt { get; set; }
    public DateTime? FinishedAt { get; set; }
    public int? TotalPages { get; set; }
    public int PagesImported { get; set; }
    public string? FailureCode { get; set; }
    /// <summary>Whether deterministic raster keys from a failed import still need cleanup.</summary>
    public bool RasterCleanupPending { get; set; }
    /// <summary>Count of completed cleanup passes that encountered a storage delete failure.</summary>
    public int RasterCleanupAttempts { get; set; }
    public DateTime? RasterCleanupNextAttemptAt { get; set; }
    /// <summary>Short claim lease preventing concurrent cleanup passes for the same import.</summary>
    public DateTime? RasterCleanupLeaseUntil { get; set; }
}

/// <summary>A durable private raster checkpoint for a replace import, invisible to all scan workspace readers.</summary>
public class StudioPdfImportStagedPage
{
    public long Id { get; set; }
    public Guid JobId { get; set; }
    public int SourcePageIndex { get; set; }
    public required string FileName { get; set; }
    public string DocumentSize { get; set; } = "Other";
    public string Note { get; set; } = string.Empty;
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public string UploadedBy { get; set; } = string.Empty;
    public required string StorageKey { get; set; }
    public required string ContentType { get; set; }
    public long SizeBytes { get; set; }
    public required string Sha256 { get; set; }
    public string? OcrText { get; set; }
    public string OcrTextSource { get; set; } = "legacy_unknown";
}

/// <summary>Durable ownership/cleanup intent recorded before a replacement raster blob is written.</summary>
public class StudioPdfImportBlobKey
{
    public long Id { get; set; }
    public Guid JobId { get; set; }
    public int SourcePageIndex { get; set; }
    public required string StorageKey { get; set; }
    public int CleanupAttempts { get; set; }
    public DateTime CleanupNextAttemptAt { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// One receipt can carry many files. Legacy <c>issue_file_tbl</c> was one row per
/// file, which cannot express a part return; this shape can.
/// </summary>
public class IssueReceipt
{
    public long Id { get; set; }
    public required string ReceiptNumber { get; set; }
    public bool BorrowerIsEmployee { get; set; }
    public required string BorrowerName { get; set; }
    public required string BorrowerEmployeeCode { get; set; }
    public string Department { get; set; } = string.Empty;
    public string Purpose { get; set; } = string.Empty;
    public DateTime IssuedAt { get; set; } = DateTime.UtcNow;
    public DateTime DueAt { get; set; }
    public DateTime? ReturnedAt { get; set; }
    public IssueStatus Status { get; set; } = IssueStatus.Issued;
    public string Remark { get; set; } = string.Empty;
    public string IssuedBy { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<IssueLine> Lines { get; set; } = [];
}

/// <summary>Successful issue-create operation, scoped to its authenticated issuer.</summary>
public class IssueCreateOperation
{
    public int IssuerUserId { get; set; }
    public Guid RequestId { get; set; }
    public required string RequestFingerprint { get; set; }
    public long IssueReceiptId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

public class IssueLine
{
    public long Id { get; set; }
    public long IssueReceiptId { get; set; }
    public int RecordFileId { get; set; }
    public string Barcode { get; set; } = string.Empty;
    public DateTime? ReturnedAt { get; set; }
    public string ReturnCondition { get; set; } = string.Empty;

    public IssueReceipt? IssueReceipt { get; set; }
    public RecordFile? RecordFile { get; set; }
}

public class MovementEvent
{
    public long Id { get; set; }
    public MovementKind Kind { get; set; }
    public int RecordFileId { get; set; }
    public string Barcode { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string From { get; set; } = string.Empty;
    public string To { get; set; } = string.Empty;
    public string Actor { get; set; } = string.Empty;
    public DateTime At { get; set; } = DateTime.UtcNow;
    public string Detail { get; set; } = string.Empty;
    public long? IssueReceiptId { get; set; }
}

public class AuditEntry
{
    public long Id { get; set; }
    public AuditAction Action { get; set; }
    public required string Entity { get; set; }
    public required string EntityId { get; set; }
    public required string Actor { get; set; }
    public required string Role { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public required string Ip { get; set; }
    public string Before { get; set; } = string.Empty;
    public string After { get; set; } = string.Empty;
    public string Summary { get; set; } = string.Empty;
}
