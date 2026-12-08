namespace RecordRoom.Api.Domain;

/// <summary>
/// A scanned page of a physical file. Keyed by file barcode + page number; a
/// re-scan stores the next <see cref="Version"/> rather than overwriting a
/// possibly-approved page. Review is per page; the Digitization section is the
/// pending-review queue across files (there are no employee batches).
/// </summary>
public class FileScanPage
{
    public long Id { get; set; }
    public required string Barcode { get; set; }
    public required string FileName { get; set; }
    public int PageNo { get; set; }
    public int Version { get; set; } = 1;
    /// <summary>Physical sheet size (A0–A4, Other); same options as the file.</summary>
    public string DocumentSize { get; set; } = "Other";
    public PageStatus Status { get; set; } = PageStatus.PendingReview;
    public string Note { get; set; } = string.Empty;
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public string UploadedBy { get; set; } = string.Empty;
    public string? StorageKey { get; set; }
    public string? ContentType { get; set; }
    public long? SizeBytes { get; set; }
    public string? Sha256 { get; set; }
    /// <summary>Pages in the stored PDF; null for images or an unreadable page tree.</summary>
    public int? PageCount { get; set; }
    /// <summary>1-based page within a multi-page PDF that this row represents.</summary>
    public int? PageIndex { get; set; }
    /// <summary>Durable import attempt that produced this page; PageIndex is its source PDF page.</summary>
    public Guid? StudioPdfImportJobId { get; set; }

    // ------------------------------------------------------------- scan studio
    /// <summary>
    /// Composition order inside the file (§3.4). Distinct from PageNo: the
    /// studio reorders freely while PageNo stays the physical sheet number,
    /// so a reordered page keeps its identity and history.
    /// </summary>
    public int OrderIndex { get; set; }
    /// <summary>Horizontal resolution read from the image at upload; the DPI gate rejects scans below the minimum.</summary>
    public int? Dpi { get; set; }
    /// <summary>Human-readable label of the applied enhancement, e.g. "deskew + despeckle".</summary>
    public string? Enhancement { get; set; }
    /// <summary>
    /// The processed (enhanced / rotated) copy. The original blob is never
    /// touched — archival work must be able to prove what was scanned.
    /// </summary>
    public string? ProcessedStorageKey { get; set; }
    public DateTime? ProcessedAt { get; set; }
    public string ProcessedBy { get; set; } = string.Empty;
    /// <summary>
    /// Extracted text of the page. The OCR extraction pipeline is POC-gated
    /// (§3.3); until it lands this column is filled by manual entry or seed
    /// data, and the registry search already covers it (§3.1).
    /// </summary>
    public string? OcrText { get; set; }
    /// <summary>Optimistic revision for saved scan OCR text and correction writes.</summary>
    public int OcrRevision { get; set; }
    /// <summary>
    /// Provenance of OcrText. Existing rows are conservatively marked
    /// legacy_unknown; machine reruns must not replace unknown non-empty text.
    /// </summary>
    public string OcrTextSource { get; set; } = "legacy_unknown";

    public RecordFile? RecordFile { get; set; }
}

/// <summary>Durable cleanup intent for a superseded processed scan image.</summary>
public class ProcessedScanBlobCleanup
{
    public long Id { get; set; }
    public required string StorageKey { get; set; }
    public DateTime RequestedAt { get; set; } = DateTime.UtcNow;
    public int Attempts { get; set; }
    public DateTime NextAttemptAt { get; set; } = DateTime.UtcNow;
    public DateTime? LeaseUntil { get; set; }
}

/// <summary>Durable idempotency receipt for one page-scan upload operation.</summary>
public class FileScanUploadOperation
{
    public long Id { get; set; }
    public long TargetScanId { get; set; }
    public Guid OperationId { get; set; }
    public long ResultScanId { get; set; }
    public string Sha256 { get; set; } = string.Empty;
    public long SizeBytes { get; set; }
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
}

/// <summary>Durable OCR lifecycle for one immutable scan source and selected variant.</summary>
public class ScanOcrJob
{
    public Guid Id { get; set; }
    public long ScanId { get; set; }
    public string SourceRevision { get; set; } = string.Empty;
    public string SourceVariant { get; set; } = "original";
    public string SourceStorageKey { get; set; } = string.Empty;
    public string Engine { get; set; } = string.Empty;
    public string Languages { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public int ExpectedTextRevision { get; set; }
    public string Status { get; set; } = "Queued";
    public string Stage { get; set; } = "Queued";
    public DateTime RequestedAt { get; set; } = DateTime.UtcNow;
    public DateTime? StartedAt { get; set; }
    public DateTime? HeartbeatAt { get; set; }
    public DateTime? LastEnqueuedAt { get; set; }
    public DateTime? NextAttemptAt { get; set; }
    public int AttemptCount { get; set; }
    public DateTime? FinishedAt { get; set; }
    public int? TotalPages { get; set; } = 1;
    public int PagesCompleted { get; set; }
    public int SavedPages { get; set; }
    public int BlankPages { get; set; }
    public int FailedPages { get; set; }
    public int SkippedCorrections { get; set; }
    public int? ResultRevision { get; set; }
    public string? FailureCode { get; set; }
}

/// <summary>
/// A generated deliverable derived from a file's scan pages (§3.5): today the
/// PDF built from the ordered approved pages, with an invisible OCR text layer
/// where page text exists. The derivative is stored like any other document so
/// the reference copy stays in the application while the PDF goes to e-office.
/// </summary>
public class DocumentDerivative
{
    public long Id { get; set; }
    public required string Barcode { get; set; }
    /// <summary>Deliverable kind; "Pdf" today, room for other formats later.</summary>
    public string Kind { get; set; } = "Pdf";
    public required string FileName { get; set; }
    public string? StorageKey { get; set; }
    public string? ContentType { get; set; }
    public long? SizeBytes { get; set; }
    public string? Sha256 { get; set; }
    public int PageCount { get; set; }
    /// <summary>Compact lineage summary; detailed ordered per-page sources live in SourceLineageJson.</summary>
    public string SourceVersions { get; set; } = string.Empty;
    public bool IncludesOcrText { get; set; }
    /// <summary>Structured immutable source and per-page text-layer provenance for newly built PDFs.</summary>
    public string? SourceLineageJson { get; set; }
    /// <summary>Searchability result for this PDF build; historical rows may be unknown.</summary>
    public string? TextLayerOutcome { get; set; }
    /// <summary>Caller operation identity used to return this build on request replay.</summary>
    public Guid? BuildOperationId { get; set; }
    /// <summary>Canonical hash of the requested filename and remarks for operation ID reuse checks.</summary>
    public string? BuildRequestHash { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string CreatedBy { get; set; } = string.Empty;

    // ------------------------------------------------- review (round 4)
    /// <summary>
    /// "Pending approval" when built; a reviewer verifies the final composition
    /// (added / reordered / removed pages) and sets Approved or Rejected. The
    /// newest Approved build is the file's deliverable; every build stays in the
    /// history for tracking either way.
    /// </summary>
    public string Status { get; set; } = "Pending approval";
    public string? ReviewedBy { get; set; }
    public DateTime? ReviewedAt { get; set; }
    public string? ReviewNote { get; set; }

    // Compression metadata; the original version remains stored unchanged.
    public string? CompressedFrom { get; set; }
    public string? CompressionLevel { get; set; }
    public int? SavedPercent { get; set; }

    public RecordFile? RecordFile { get; set; }
}

/// <summary>Legacy <c>upload_map</c> — scanned maps and file copies.</summary>
public class MapUpload
{
    public long Id { get; set; }
    public required string Barcode { get; set; }
    public required string FileName { get; set; }
    public int PageNo { get; set; }
    public int Version { get; set; } = 1;
    public PageStatus Status { get; set; } = PageStatus.PendingReview;
    public DateTime UploadedAt { get; set; } = DateTime.UtcNow;
    public string UploadedBy { get; set; } = string.Empty;
    public int SizeKb { get; set; }
    public string? StorageKey { get; set; }
    public string? ContentType { get; set; }
    public long? SizeBytes { get; set; }
    public string? Sha256 { get; set; }
    /// <summary>Pages in the stored PDF; null for images or an unreadable page tree.</summary>
    public int? PageCount { get; set; }
    /// <summary>1-based page within a multi-page PDF that this row represents.</summary>
    public int? PageIndex { get; set; }

    public RecordFile? RecordFile { get; set; }
}

public class BulkImportJob
{
    public long Id { get; set; }
    public required string FileName { get; set; }
    public string Folder { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string CreatedBy { get; set; } = string.Empty;
    public string Status { get; set; } = "Validated";
    public int Accepted { get; set; }
    public int Rejected { get; set; }
    public int Duplicates { get; set; }

    public List<BulkImportRow> Rows { get; set; } = [];
}

public class BulkImportRow
{
    public long Id { get; set; }
    public long JobId { get; set; }
    public int RowNo { get; set; }
    public string Barcode { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string ShelfBarcode { get; set; } = string.Empty;
    public required string Result { get; set; }
    public string Detail { get; set; } = string.Empty;

    public BulkImportJob? Job { get; set; }
}

public class BarcodeJob
{
    public long Id { get; set; }
    public required BarcodeSubject Subject { get; set; }
    public required string TargetId { get; set; }
    public required string Label { get; set; }
    public required string Value { get; set; }
    public int Quantity { get; set; }
    public string RequestedBy { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string Status { get; set; } = "Queued";
}

public class Inquiry
{
    public long Id { get; set; }
    public required string Name { get; set; }
    public required string Email { get; set; }
    public string Department { get; set; } = string.Empty;
    public required string Message { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string Source { get; set; } = "record-room-frontend";
}

public class MediaLink
{
    public long Id { get; set; }
    public required string Title { get; set; }
    public required string Url { get; set; }
    public required string Alt { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public string Source { get; set; } = "record-room-frontend";
}

/// <summary>
/// One custody handover in the digitization chain (work plan §3.8): "In" is an
/// intake — a department's files received and counted for digitization; "Out"
/// is the return / digital-handover sign-off back to the department. Rows are
/// immutable: corrections are new events, never edits. The difference between
/// the declared and reconciled count on the intake side is the
/// count-reconciliation the tender's counting step implies.
/// </summary>
public class CustodyEvent
{
    public long Id { get; set; }
    public CustodyDirection Direction { get; set; } = CustodyDirection.In;
    /// <summary>Free-text digitization batch / reference the handover is tied to.</summary>
    public string BatchRef { get; set; } = string.Empty;
    public required string Department { get; set; }
    public string Vendor { get; set; } = string.Empty;
    /// <summary>Files declared by the department (intake) or leaving the room (return).</summary>
    public int FileCount { get; set; }
    /// <summary>Files actually counted; null until the intake side is reconciled.</summary>
    public int? ReconciledCount { get; set; }
    /// <summary>Who ran the reconciliation count, and when.</summary>
    public string? ReconciledBy { get; set; }
    public DateTime? ReconciledAt { get; set; }
    /// <summary>
    /// The intake this return was recorded against. Null on intakes and on
    /// returns recorded standalone. Partial returns are several rows pointing
    /// at the same intake (6 of 10, then 4 of 10).
    /// </summary>
    public long? SourceCustodyId { get; set; }
    public string RecordedBy { get; set; } = string.Empty;
    public DateTime RecordedAt { get; set; } = DateTime.UtcNow;
    public string? SignedOffBy { get; set; }
    public DateTime? SignedOffAt { get; set; }
    public string Remarks { get; set; } = string.Empty;
}

/// <summary>Successful custody return operation receipt, scoped to actor and intake.</summary>
public class CustodyReturnOperation
{
    public int ActorUserId { get; set; }
    public long IntakeId { get; set; }
    public Guid RequestId { get; set; }
    public required string RequestFingerprint { get; set; }
    public long ReturnEventId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>Successful custody reconciliation outcome, scoped to actor and intake.</summary>
public class CustodyReconcileOperation
{
    public int ActorUserId { get; set; }
    public long IntakeId { get; set; }
    public Guid RequestId { get; set; }
    public required string RequestFingerprint { get; set; }
    public required string OutcomeJson { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
