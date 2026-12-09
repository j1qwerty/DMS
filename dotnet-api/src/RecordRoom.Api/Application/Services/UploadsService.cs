using System.Text;
using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// Legacy <c>upload_map</c> rows and the bulk CSV ingest pipeline.
/// </summary>
public interface IUploadsService
{
    Task<MapUploadDto[]> MapsAsync(string? fileBarcode, string? search, CancellationToken ct = default);
    Task<Result<MapUploadDto>> UploadMapDocumentAsync(long id, Microsoft.AspNetCore.Http.IFormFile? document, CancellationToken ct = default);
    Task<PrivateDocumentContent?> OpenMapDocumentAsync(long id, CancellationToken ct = default);
    Task<Result<MapUploadDto>> AddMapAsync(MapUploadInput input, CancellationToken ct = default);
    Task<Result<bool>> RemoveMapAsync(long id, CancellationToken ct = default);
}

public sealed class UploadsService(AppDbContext db, IAuditWriter audit, ICurrentUserAccessor current, IPrivateDocumentStore documentStore, IFileRefs fileRefs, ILogger<UploadsService> logger) : IUploadsService
{
    private static MapUploadDto ToDto(MapUpload m) => new(
        m.Id, m.Barcode, m.FileName, m.PageNo, m.Version, Display.Page(m.Status),
        m.UploadedAt, m.UploadedBy, m.SizeKb, !string.IsNullOrWhiteSpace(m.StorageKey), m.ContentType, m.SizeBytes, m.Sha256,
        m.PageCount, m.PageIndex);

    public async Task<MapUploadDto[]> MapsAsync(string? fileBarcode, string? search, CancellationToken ct)
    {
        var query = db.Maps.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(fileBarcode))
        {
            var needle = fileBarcode.Trim().ToUpperInvariant();
            query = query.Where(m => m.Barcode.ToUpper() == needle);
        }
        if (!string.IsNullOrWhiteSpace(search))
        {
            var needle = search.Trim().ToLower();
            // Typing a file number must find its maps too, not only the internal id.
            var byNumber = db.Files.Where(f => f.FileNumber.ToLower().Contains(needle)).Select(f => f.Barcode);
            query = query.Where(m =>
                m.Barcode.ToLower().Contains(needle)
                || m.FileName.ToLower().Contains(needle)
                || m.Status.ToString().ToLower().Contains(needle)
                || byNumber.Contains(m.Barcode));
        }
        var rows = (await query.OrderByDescending(m => m.UploadedAt).ToListAsync(ct)).Select(ToDto).ToArray();
        return await fileRefs.EnrichAsync(rows, ct);
    }

    public async Task<Result<MapUploadDto>> AddMapAsync(MapUploadInput input, CancellationToken ct)
    {
        // Accepts the file's barcode or, with barcodes off, its file number.
        var found = await fileRefs.FindAsync(input.FileBarcode, ct);
        if (!found.IsSuccess) return Result<MapUploadDto>.Fail(found.Errors);
        var file = found.Value;
        if (input.PageNo < 1) return Result<MapUploadDto>.Fail("Page number starts at 1.", "pageNo");
        if (string.IsNullOrWhiteSpace(input.FileName)) return Result<MapUploadDto>.Fail("File name is required.", "fileName");
        if (input.SizeKb <= 0) return Result<MapUploadDto>.Fail("Enter the scan size in KB.", "sizeKb");

        // A re-scan of the same file and page becomes the next version, and the
        // previous approved row is retired rather than silently replaced.
        var version = (await db.Maps.Where(m => m.Barcode == file.Barcode && m.PageNo == input.PageNo)
            .Select(m => (int?)m.Version).MaxAsync(ct) ?? 0) + 1;

        var map = new MapUpload
        {
            Barcode = file.Barcode,
            FileName = input.FileName.Trim(),
            PageNo = input.PageNo,
            Version = version,
            Status = PageStatus.PendingReview,
            SizeKb = input.SizeKb,
            UploadedAt = DateTime.UtcNow,
            UploadedBy = current.UserName,
        };

        db.Maps.Add(map);
        if (version > 1)
        {
            var superseded = await db.Maps
                .Where(m => m.Barcode == map.Barcode && m.PageNo == map.PageNo
                            && m.Version < version && m.Status == PageStatus.Approved)
                .ToListAsync(ct);
            foreach (var row in superseded) row.Status = PageStatus.Duplicate;
        }

        await audit.LogAsync(db, AuditAction.Create, "MapUpload", map.Id.ToString(),
            version > 1 ? $"version={version - 1}" : "-", $"{map.FileName} v{version}",
            $"Map page added for {map.Barcode}");
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Uploads, "map.added", map.Id.ToString(),
            $"{map.FileName} stored as version {map.Version}");

        return Result<MapUploadDto>.Ok((await fileRefs.EnrichAsync(new[] { ToDto(map) }, ct))[0]);
    }


    public async Task<Result<MapUploadDto>> UploadMapDocumentAsync(long id, Microsoft.AspNetCore.Http.IFormFile? document, CancellationToken ct = default)
    {
        var original = await db.Maps.FirstOrDefaultAsync(m => m.Id == id, ct);
        if (original is null) return Result<MapUploadDto>.Fail("Map row not found.", "id");
        var storedResult = await documentStore.SaveAsync(document, ct);
        if (!storedResult.IsSuccess) return Result<MapUploadDto>.Fail(storedResult.Errors);
        var stored = storedResult.Value;

        // A page that was registered without a scan (add the page, then upload) is filled
        // in place. Only a page that already holds a scan gets a new version row, so a
        // first upload does not leave an empty "version 1" behind.
        if (string.IsNullOrWhiteSpace(original.StorageKey))
        {
            original.FileName = stored.OriginalFileName;
            original.SizeKb = (int)Math.Ceiling(stored.SizeBytes / 1024d);
            original.UploadedAt = DateTime.UtcNow;
            original.UploadedBy = current.UserName;
            original.StorageKey = stored.StorageKey;
            original.ContentType = stored.ContentType;
            original.SizeBytes = stored.SizeBytes;
            original.Sha256 = stored.Sha256;
            original.PageCount = stored.PageCount;
            original.Status = PageStatus.PendingReview;
            await audit.LogAsync(db, AuditAction.Update, "MapUpload", original.Id.ToString(),
                $"page={original.PageNo}; no scan",
                $"{original.FileName} v{original.Version}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
                $"Attached scan {stored.OriginalFileName} to map page {original.PageNo} of {original.Barcode}", ct);
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException ex)
            {
                logger.LogWarning(ex, "Could not attach a scan to map row {MapId}.", id);
                await TryDeleteAsync(stored.StorageKey);
                return Result<MapUploadDto>.Fail("This map page was updated by another upload. Please retry.", "document");
            }
            catch { await TryDeleteAsync(stored.StorageKey); throw; }
            await audit.AnnounceAsync(RealtimeChannels.Uploads, "map.updated", original.Id.ToString(),
                $"{original.FileName} attached to page {original.PageNo}");
            return Result<MapUploadDto>.Ok((await fileRefs.EnrichAsync(new[] { ToDto(original) }, ct))[0]);
        }

        var version = (await db.Maps.AsNoTracking().Where(m => m.Barcode == original.Barcode && m.PageNo == original.PageNo)
            .Select(m => (int?)m.Version).MaxAsync(ct) ?? 0) + 1;
        var map = new MapUpload
        {
            Barcode = original.Barcode, FileName = stored.OriginalFileName, PageNo = original.PageNo, Version = version,
            Status = PageStatus.PendingReview, SizeKb = (int)Math.Ceiling(stored.SizeBytes / 1024d),
            UploadedAt = DateTime.UtcNow, UploadedBy = current.UserName,
            StorageKey = stored.StorageKey, ContentType = stored.ContentType, SizeBytes = stored.SizeBytes, Sha256 = stored.Sha256,
            PageCount = stored.PageCount
        };
        db.Maps.Add(map);
        if (version > 1)
        {
            var prior = await db.Maps.Where(m => m.Barcode == map.Barcode && m.PageNo == map.PageNo
                && m.Version < version && m.Status == PageStatus.Approved).ToListAsync(ct);
            foreach (var row in prior) row.Status = PageStatus.Duplicate;
        }
        await audit.LogAsync(db, AuditAction.Create, "MapUpload", "pending", $"page={map.PageNo}; version={version - 1}",
            $"{map.FileName} v{version}; bytes={stored.SizeBytes}; sha256={stored.Sha256}",
            $"Uploaded map/copy {stored.OriginalFileName} as version {version} for {map.Barcode}", ct);
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex)
        {
            logger.LogWarning(ex, "Could not register map version {Version} for row {MapId}.", version, id);
            await TryDeleteAsync(stored.StorageKey);
            return Result<MapUploadDto>.Fail("This map page was updated by another upload. Please retry.", "document");
        }
        catch { await TryDeleteAsync(stored.StorageKey); throw; }
        await audit.AnnounceAsync(RealtimeChannels.Uploads, "map.added", map.Id.ToString(), $"{map.FileName} stored as version {version}");
        return Result<MapUploadDto>.Ok((await fileRefs.EnrichAsync(new[] { ToDto(map) }, ct))[0]);
    }

    public async Task<PrivateDocumentContent?> OpenMapDocumentAsync(long id, CancellationToken ct = default)
    {
        var map = await db.Maps.AsNoTracking().FirstOrDefaultAsync(m => m.Id == id, ct);
        if (map?.StorageKey is null || map.ContentType is null || map.Sha256 is null) return null;
        var stream = await documentStore.OpenReadAsync(map.StorageKey, ct);
        return stream is null ? null : new PrivateDocumentContent(map.FileName, map.ContentType, map.SizeBytes ?? 0, map.Sha256, stream);
    }

    private async Task TryDeleteAsync(string storageKey)
    {
        try { await documentStore.DeleteAsync(storageKey, CancellationToken.None); }
        catch (Exception ex) { logger.LogError(ex, "Could not clean up document key {StorageKey}.", storageKey); }
    }

    public async Task<Result<bool>> RemoveMapAsync(long id, CancellationToken ct)
    {
        var map = await db.Maps.FirstOrDefaultAsync(m => m.Id == id, ct);
        if (map is null) return Result<bool>.Fail("Map not found.", "id");
        var storageKey = map.StorageKey;
        db.Maps.Remove(map);
        await audit.LogAsync(db, AuditAction.Delete, "MapUpload", id.ToString(),
            $"{map.FileName} v{map.Version}", "deleted", $"Map page removed for {map.Barcode}");
        await db.SaveChangesAsync(ct);
        if (!string.IsNullOrWhiteSpace(storageKey)) await TryDeleteAsync(storageKey);
        await audit.AnnounceAsync(RealtimeChannels.Uploads, "map.removed", id.ToString(),
            $"{map.FileName} removed");
        return Result<bool>.Ok(true);
    }
}

public interface IBulkService
{
    Task<PagedResult<BulkJobSummaryDto>> JobsAsync(int page = 1, int pageSize = 25, CancellationToken ct = default);
    Task<BulkJobDto?> JobAsync(long id, CancellationToken ct = default);
    Task<PagedResult<BulkRowDto>?> JobRowsAsync(long id, int page = 1, int pageSize = 100, CancellationToken ct = default);
    Task<Result<BulkJobDto>> ValidateAsync(BulkValidateInput input, CancellationToken ct = default);
    Task<Result<BulkJobDto>> CommitAsync(long id, CancellationToken ct = default);
}

/// <summary>
/// Bulk registry ingest, the modern equivalent of <c>bulk_upload</c> +
/// <c>renaming_process</c>. Rows are validated against the unique barcode index
/// and the shelf barcode table, and nothing is written until commit.
/// </summary>
public sealed class BulkService(AppDbContext db, IAuditWriter audit, ICurrentUserAccessor current, IFeatureFlags flags) : IBulkService
{
    private static BulkJobDto ToDto(BulkImportJob j) => new(
        j.Id, j.FileName, j.Folder, j.CreatedAt, j.CreatedBy, j.Status,
        j.Accepted, j.Rejected, j.Duplicates);

    public async Task<PagedResult<BulkJobSummaryDto>> JobsAsync(int page = 1, int pageSize = 25, CancellationToken ct = default)
    {
        pageSize = Math.Clamp(pageSize, 1, 200);
        var query = db.BulkJobs.AsNoTracking();
        var total = await query.CountAsync(ct);
        var pageCount = Math.Max(1, (int)Math.Ceiling(total / (double)pageSize));
        page = Math.Clamp(page, 1, pageCount);
        var items = await query
            .OrderByDescending(j => j.CreatedAt).ThenByDescending(j => j.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(j => new BulkJobSummaryDto(
                j.Id, j.FileName, j.Folder, j.CreatedAt, j.CreatedBy, j.Status,
                j.Accepted, j.Rejected, j.Duplicates))
            .ToArrayAsync(ct);
        return new PagedResult<BulkJobSummaryDto>(items, total, page, pageSize, total);
    }

    public async Task<BulkJobDto?> JobAsync(long id, CancellationToken ct)
    {
        var job = await db.BulkJobs.AsNoTracking().FirstOrDefaultAsync(j => j.Id == id, ct);
        return job is null ? null : ToDto(job);
    }

    public async Task<PagedResult<BulkRowDto>?> JobRowsAsync(long id, int page = 1, int pageSize = 100, CancellationToken ct = default)
    {
        if (!await db.BulkJobs.AsNoTracking().AnyAsync(j => j.Id == id, ct)) return null;
        pageSize = Math.Clamp(pageSize, 1, 200);
        var query = db.Set<BulkImportRow>().AsNoTracking().Where(row => row.JobId == id);
        var total = await query.CountAsync(ct);
        var pageCount = Math.Max(1, (int)Math.Ceiling(total / (double)pageSize));
        page = Math.Clamp(page, 1, pageCount);
        var items = await query
            .OrderBy(row => row.RowNo).ThenBy(row => row.Id)
            .Skip((page - 1) * pageSize).Take(pageSize)
            .Select(row => new BulkRowDto(row.RowNo, row.Barcode, row.Subject, row.ShelfBarcode, row.Result, row.Detail))
            .ToArrayAsync(ct);
        return new PagedResult<BulkRowDto>(items, total, page, pageSize, total);
    }

    private static List<string> SplitCsvLine(string line)
    {
        var cells = new List<string>();
        var current = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < line.Length; i++)
        {
            var ch = line[i];
            if (quoted)
            {
                if (ch == '"')
                {
                    if (i + 1 < line.Length && line[i + 1] == '"') { current.Append('"'); i++; }
                    else quoted = false;
                }
                else current.Append(ch);
                continue;
            }
            if (ch == '"') quoted = true;
            else if (ch == ',') { cells.Add(current.ToString().Trim()); current.Clear(); }
            else current.Append(ch);
        }
        cells.Add(current.ToString().Trim());
        return cells;
    }

    private static int HeaderIndex(string[] header, params string[] names)
    {
        for (var i = 0; i < header.Length; i++)
        {
            var cell = header[i].ToLower().Replace(' ', '_').Replace("-", "_");
            if (names.Contains(cell)) return i;
        }
        return -1;
    }

    public async Task<Result<BulkJobDto>> ValidateAsync(BulkValidateInput input, CancellationToken ct)
    {
        var lines = (input.Csv ?? string.Empty)
            .Split(['\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .Select(l => l.Trim())
            .Where(l => l.Length > 0)
            .ToList();

        if (lines.Count < 2)
            return Result<BulkJobDto>.Fail("Paste a header row plus at least one data row.", "csv");

        var header = SplitCsvLine(lines[0]).ToArray();
        var barcodeIdx = HeaderIndex(header, "barcode", "file_barcode", "rfid", "rf_id");
        var subjectIdx = HeaderIndex(header, "subject", "file_name");
        var shelfIdx = HeaderIndex(header, "shelf", "shelf_barcode");
        if (barcodeIdx < 0 || subjectIdx < 0 || shelfIdx < 0)
        {
            return Result<BulkJobDto>.Fail(
                flags.BarcodeEnabled
                    ? "Header must include barcode (or file_barcode), subject and shelf (or shelf_barcode)."
                    : "Header must include barcode, subject and shelf columns (put each file's and shelf's ID in them).", "csv");
        }

        var existingBarcodes = await db.Files.AsNoTracking()
            .Select(f => f.Barcode.ToUpper()).ToListAsync(ct);
        var known = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var active = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var shelf in await db.Shelves.AsNoTracking().Select(s => new { s.Barcode, s.Status }).ToListAsync(ct))
        {
            known.Add(shelf.Barcode);
            if (shelf.Status == StorageStatus.Active) active.Add(shelf.Barcode);
        }

        var folder = string.IsNullOrWhiteSpace(input.Folder) ? "bulk/" : input.Folder.Trim();
        var fileName = folder.Split('/', StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? "staged.csv";

        var job = new BulkImportJob
        {
            FileName = fileName,
            Folder = folder,
            CreatedAt = DateTime.UtcNow,
            CreatedBy = current.UserName,
            Status = "Validated",
        };

        for (var i = 1; i < lines.Count; i++)
        {
            var cells = SplitCsvLine(lines[i]);
            string Cell(int idx) => idx < cells.Count ? cells[idx] : string.Empty;

            var row = new BulkImportRow
            {
                RowNo = i + 1,
                Barcode = Cell(barcodeIdx),
                Subject = Cell(subjectIdx),
                ShelfBarcode = Cell(shelfIdx),
                Result = "Invalid row",
                Detail = string.Empty,
            };

            var barcode = row.Barcode.Trim().ToUpperInvariant();
            var shelfBarcode = row.ShelfBarcode.Trim().ToUpperInvariant();
            if (barcode.Length == 0 || row.Subject.Trim().Length == 0)
            {
                row.Detail = flags.BarcodeEnabled ? "Barcode and subject are both required." : "File ID and subject are both required.";
            }
            else if (existingBarcodes.Contains(barcode, StringComparer.OrdinalIgnoreCase))
            {
                row.Result = "Duplicate barcode";
                row.Detail = $"{barcode} already exists in the registry.";
            }
            else if (!known.Contains(shelfBarcode))
            {
                row.Result = "Unknown shelf";
                row.Detail = flags.BarcodeEnabled ? $"No shelf carries barcode {shelfBarcode}." : $"No shelf has the ID {shelfBarcode}.";
            }
            else if (!active.Contains(shelfBarcode))
            {
                row.Result = "Inactive shelf";
                row.Detail = $"{shelfBarcode} is not active and cannot accept files.";
            }
            else
            {
                row.Result = "Accepted";
                row.Detail = flags.BarcodeEnabled ? "Barcode is free and the target shelf is active." : "File ID is free and the target shelf is active.";
            }

            job.Rows.Add(row);
        }

        Recount(job);
        db.BulkJobs.Add(job);
        await audit.LogAsync(db, AuditAction.Create, "BulkImportJob", "pending",
            "-", $"accepted={job.Accepted}, rejected={job.Rejected}",
            $"Validated {job.Rows.Count} staged row(s) from {job.FileName}");
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(RealtimeChannels.Files, "bulk.validated", job.Id.ToString(),
            $"{job.FileName}: {job.Accepted} accepted, {job.Rejected} rejected");

        return Result<BulkJobDto>.Ok(ToDto(job));
    }

    private static void Recount(BulkImportJob job)
    {
        job.Accepted = job.Rows.Count(r => r.Result == "Accepted");
        job.Rejected = job.Rows.Count(r => r.Result != "Accepted");
        job.Duplicates = job.Rows.Count(r => r.Result == "Duplicate barcode");
    }

    public async Task<Result<BulkJobDto>> CommitAsync(long id, CancellationToken ct)
    {
        var job = await db.BulkJobs.Include(j => j.Rows).FirstOrDefaultAsync(j => j.Id == id, ct);
        if (job is null) return Result<BulkJobDto>.Fail("Import job not found.", "id");
        if (job.Status == "Committed") return Result<BulkJobDto>.Fail("This job was already committed.", "id");
        if (job.Accepted == 0) return Result<BulkJobDto>.Fail("Nothing to commit: every row was rejected.", "id");

        var now = DateTime.UtcNow;

        await using var tx = await db.Database.BeginTransactionAsync(ct);

        foreach (var row in job.Rows.Where(r => r.Result == "Accepted").ToList())
        {
            var shelf = await db.Shelves.Include(s => s.StorageUnit!).ThenInclude(u => u.Section!)
                .FirstOrDefaultAsync(s => s.Barcode == row.ShelfBarcode.Trim(), ct);
            if (shelf is null)
            {
                // The shelf disappeared between validation and commit.
                row.Result = "Unknown shelf";
                row.Detail = "Shelf disappeared between validation and commit.";
                continue;
            }
            if (shelf.Status != StorageStatus.Active)
            {
                row.Result = "Inactive shelf";
                row.Detail = "Shelf is no longer active.";
                continue;
            }

            var unit = shelf.StorageUnit!;
            var room = await db.Rooms.FirstOrDefaultAsync(r => r.Id == unit.RoomId, ct);
            var barcode = row.Barcode.Trim().ToUpperInvariant();
            // Keep bulk-created public references aligned with manual registration.
            // The entire barcode is backed by the unique Files.Barcode index.
            var fileNumber = barcode;

            db.Files.Add(new RecordFile
            {
                Barcode = barcode,
                FileNumber = fileNumber,
                Subject = row.Subject.Trim(),
                Department = "Unverified",
                Year = now.Year,
                FileKind = FileKind.File,
                Status = RecordStatus.Available,
                RoomId = unit.RoomId,
                SectionId = unit.SectionId,
                AlmirahId = unit.Id,
                ShelfId = shelf.Id,
                ShelfBarcode = shelf.Barcode,
                ApproxPosition = Math.Min(100, shelf.Occupied + 1),
                LocationDisplay = $"{room?.Code} / {unit.Section?.Code} / {unit.Code} / {shelf.Code}",
                CodalLife = "As per department rules",
                CreatedAt = now,
                CreatedBy = current.UserName,
                UpdatedAt = now,
                UpdatedBy = current.UserName,
                LastMovementAt = now,
                Description = "Created by bulk import; department and area need verification.",
            });
            shelf.Occupied += 1;

            await audit.RecordMovementAsync(db, MovementKind.FileCreated,
                new RecordFile
                {
                    Barcode = barcode,
                    FileNumber = fileNumber,
                    Subject = row.Subject.Trim(),
                    LocationDisplay = shelf.Code,
                },
                "bulk staging", shelf.Code, $"Committed from {job.FileName} row {row.RowNo}.");
        }

        job.Status = "Committed";
        Recount(job);
        await audit.LogAsync(db, AuditAction.Create, "BulkImportJob", id.ToString(),
            $"status=Validated, accepted={job.Rows.Count(r => r.Result == "Accepted")}",
            $"status=Committed, accepted={job.Accepted}",
            $"Committed {job.Accepted} row(s) from {job.FileName}");
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        await audit.AnnounceAsync(RealtimeChannels.Files, "bulk.committed", id.ToString(),
            $"{job.Accepted} row(s) committed from {job.FileName}");
        return Result<BulkJobDto>.Ok(ToDto(job));
    }
}
