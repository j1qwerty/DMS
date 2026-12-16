using Microsoft.EntityFrameworkCore;
using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Storage;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Application.Services;

public interface IIssuesService
{
    Task<PagedResult<IssueDto>> ListAsync(string? status, string? borrower, int? fileId, bool? open, int page, int pageSize, CancellationToken ct = default);
    Task<IssueDto?> GetAsync(long id, CancellationToken ct = default);
    Task<PagedResult<BorrowerDto>> BorrowersAsync(int page, int pageSize, CancellationToken ct = default);
    Task<string> NextReceiptNumberAsync(CancellationToken ct = default);
    Task<Result<IssueDto>> IssueAsync(IssueInput input, CancellationToken ct = default);
    Task<Result<IssueDto>> ReturnAsync(long id, ReturnInput input, CancellationToken ct = default);
    Task<IssueDto[]> OverdueAsync(CancellationToken ct = default);
}

public sealed class IssuesService(AppDbContext db, IAuditWriter audit, ICurrentUserAccessor current, IFileRefs fileRefs) : IIssuesService
{
    private static IssueDto ToDto(IssueReceipt i) => new(
        i.Id, i.ReceiptNumber, i.BorrowerIsEmployee ? "Employee" : "Depositor",
        i.BorrowerName, i.BorrowerEmployeeCode, i.Department, i.Purpose,
        i.Lines.Select(l => new IssueLineDto(l.Id, l.RecordFileId, l.Barcode, l.ReturnedAt, l.ReturnCondition)).ToArray(),
        i.IssuedAt, i.DueAt, i.ReturnedAt, Display.Issue(i.Status), i.Remark, i.IssuedBy);

    private static string BorrowerLabel(IssueReceipt issue) =>
        issue.BorrowerIsEmployee
            ? $"{issue.BorrowerName} - {issue.Department}"
            : $"{issue.BorrowerName} (depositor {issue.BorrowerEmployeeCode})";

    /// <summary>
    /// Part-return aware. Legacy <c>issue_file_tbl</c> had one row per file and
    /// could not express a receipt that came back in pieces.
    /// </summary>
    private static IssueStatus DeriveStatus(IssueReceipt issue, DateTime now)
    {
        var openLines = issue.Lines.Count(l => l.ReturnedAt is null);
        if (openLines == 0) return IssueStatus.Returned;
        if (openLines < issue.Lines.Count) return IssueStatus.PartiallyReturned;
        return issue.DueAt < now ? IssueStatus.Overdue : IssueStatus.Issued;
    }

    public async Task<PagedResult<IssueDto>> ListAsync(
        string? status, string? borrower, int? fileId, bool? open, int page, int pageSize, CancellationToken ct = default)
    {
        var query = db.Issues.AsNoTracking().Include(i => i.Lines).AsQueryable();

        if (Display.ParseIssue(status) is { } target)
            query = query.Where(i => i.Status == target);

        var onlyOpen = open == true;
        if (onlyOpen) query = query.Where(i => i.Status != IssueStatus.Returned);
        if (fileId is { } id)
            query = query.Where(i => i.Lines.Any(line =>
                line.RecordFileId == id && (!onlyOpen || line.ReturnedAt == null)));
        if (!string.IsNullOrWhiteSpace(borrower))
        {
            // D1: no LOWER(column) in the predicate — see FilesService for the
            // reasoning. Receipt/employee-code/barcode tokens match as a
            // prefix (seekable); free-text fields stay substring.
            var needle = borrower.Trim();
            query = query.Where(i =>
                i.BorrowerName.Contains(needle)
                || i.BorrowerEmployeeCode.StartsWith(needle)
                || i.Department.Contains(needle)
                || i.Purpose.Contains(needle)
                || i.ReceiptNumber.StartsWith(needle)
                || i.Lines.Any(line =>
                    line.Barcode.StartsWith(needle)
                    || (line.RecordFile != null && line.RecordFile.Subject.Contains(needle))
                    || (line.RecordFile != null && line.RecordFile.EOfficeReference != null
                        && line.RecordFile.EOfficeReference.StartsWith(needle))));
        }

        var total = await query.CountAsync(ct);
        var p = Math.Max(1, page);
        var size = Math.Clamp(pageSize, 1, 200);
        var rows = await query.OrderByDescending(i => i.IssuedAt)
            .Skip((p - 1) * size).Take(size).ToListAsync(ct);

        var items = await fileRefs.EnrichAsync(rows.Select(ToDto).ToArray(), ct);
        return new PagedResult<IssueDto>(items, total, p, size, total);
    }

    public async Task<IssueDto?> GetAsync(long id, CancellationToken ct = default)
    {
        var issue = await db.Issues.AsNoTracking().Include(i => i.Lines)
            .FirstOrDefaultAsync(i => i.Id == id, ct);
        return issue is null ? null : (await fileRefs.EnrichAsync(new[] { ToDto(issue) }, ct))[0];
    }

    public async Task<PagedResult<BorrowerDto>> BorrowersAsync(int page, int pageSize, CancellationToken ct = default)
    {
        var activeReceipts = db.Issues.AsNoTracking()
            .Where(receipt => receipt.Status != IssueStatus.Returned
                && receipt.Lines.Any(line => line.ReturnedAt == null));
        var borrowerCodes = activeReceipts
            .Select(receipt => receipt.BorrowerEmployeeCode)
            .Distinct();
        var borrowers = borrowerCodes.Select(employeeCode => new
        {
            EmployeeCode = employeeCode,
            Name = activeReceipts
                .Where(receipt => receipt.BorrowerEmployeeCode == employeeCode)
                .Max(receipt => receipt.BorrowerName) ?? string.Empty,
            Department = activeReceipts
                .Where(receipt => receipt.BorrowerEmployeeCode == employeeCode)
                .Max(receipt => receipt.Department) ?? string.Empty,
            OpenFiles = db.IssueLines.AsNoTracking().Count(line => line.ReturnedAt == null
                && db.Issues.AsNoTracking().Any(receipt => receipt.Id == line.IssueReceiptId
                    && receipt.Status != IssueStatus.Returned
                    && receipt.BorrowerEmployeeCode == employeeCode)),
            OldestDue = activeReceipts
                .Where(receipt => receipt.BorrowerEmployeeCode == employeeCode)
                .Min(receipt => receipt.DueAt),
            Overdue = activeReceipts.Any(receipt => receipt.BorrowerEmployeeCode == employeeCode
                && receipt.Status == IssueStatus.Overdue),
        });

        var total = await borrowers.CountAsync(ct);
        var size = Math.Clamp(pageSize, 1, 200);
        var lastPage = Math.Max(1, (total - 1) / size + 1);
        var p = Math.Clamp(page, 1, lastPage);
        var rows = await borrowers
            .OrderByDescending(b => b.Overdue)
            .ThenBy(b => b.OldestDue)
            .ThenBy(b => b.EmployeeCode)
            .Skip((p - 1) * size)
            .Take(size)
            .Select(b => new BorrowerDto(
                b.EmployeeCode, b.Name, b.Department, b.OpenFiles, b.OldestDue, b.Overdue))
            .ToArrayAsync(ct);

        return new PagedResult<BorrowerDto>(rows, total, p, size, total);
    }

    public Task<string> NextReceiptNumberAsync(CancellationToken ct = default) =>
        NextReceiptNumberAsync(DateTime.UtcNow.Year, ct);

    private async Task<string> NextReceiptNumberAsync(int year, CancellationToken ct)
    {
        var prefix = $"ISS-{year}-";
        var rows = await db.Issues.AsNoTracking()
            .Where(i => i.ReceiptNumber.StartsWith(prefix))
            .Select(i => i.ReceiptNumber)
            .ToListAsync(ct);

        var highest = rows
            .Select(r => int.TryParse(r[prefix.Length..], out var n) ? n : 0)
            .DefaultIfEmpty(0)
            .Max();
        return $"{prefix}{highest + 1:D4}";
    }

    public async Task<Result<IssueDto>> IssueAsync(IssueInput input, CancellationToken ct)
    {
        if (input.RequestId == Guid.Empty)
            return Result<IssueDto>.Fail("An issue request ID is required.", "requestId");
        var issuerUserId = current.Require().Id;
        var now = DateTime.UtcNow;
        var receiptYear = now.Year;
        var fingerprint = RequestFingerprint(input);
        // Claim files and allocate the receipt in the same serializable commit;
        // the filtered IssueLines index is the final database-level claim guard.
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);

        if (db.Database.IsSqlServer())
        {
            await using var command = db.Database.GetDbConnection().CreateCommand();
            command.Transaction = db.Database.CurrentTransaction!.GetDbTransaction();
            command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
            var resource = command.CreateParameter();
            resource.ParameterName = "@resource";
            resource.Value = $"RecordRoom:IssueRequest:{issuerUserId}:{input.RequestId:N}";
            command.Parameters.Add(resource);
            var lockStatus = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
            if (lockStatus < 0)
            {
                await tx.RollbackAsync(ct);
                return Result<IssueDto>.Fail("This issue request is still being processed. Retry with the same request ID.", "issueRequestConflict");
            }
        }

        var priorRequest = await db.IssueCreateOperations.AsNoTracking()
            .SingleOrDefaultAsync(operation => operation.IssuerUserId == issuerUserId && operation.RequestId == input.RequestId, ct);
        if (priorRequest is not null)
        {
            await tx.RollbackAsync(ct);
            if (!string.Equals(priorRequest.RequestFingerprint, fingerprint, StringComparison.Ordinal))
                return Result<IssueDto>.Fail("This issue request ID was already used with a different payload.", "issueRequestConflict");
            var previousReceipt = await db.Issues.AsNoTracking().Include(issue => issue.Lines)
                .SingleOrDefaultAsync(issue => issue.Id == priorRequest.IssueReceiptId, ct);
            if (previousReceipt is null)
                return Result<IssueDto>.Fail("The issue receipt for this request could not be found.", "issueRequestConflict");
            return Result<IssueDto>.Ok((await fileRefs.EnrichAsync(new[] { ToDto(previousReceipt) }, ct))[0]);
        }

        if (input.FileIds.Length == 0) return Result<IssueDto>.Fail("Scan at least one file before issuing.", "fileIds");
        if (input.FileIds.Distinct().Count() != input.FileIds.Length)
            return Result<IssueDto>.Fail("The same file was scanned twice in one receipt.", "fileIds");

        var isEmployee = string.Equals(input.BorrowerType, "Employee", StringComparison.OrdinalIgnoreCase);
        var code = input.BorrowerEmployeeCode?.Trim() ?? string.Empty;
        if (code.Length == 0)
        {
            return Result<IssueDto>.Fail(
                isEmployee
                    ? "Select the employee receiving the files."
                    : "Enter the depositor code for a walk-in borrower.",
                "borrowerEmployeeCode");
        }
        if (input.DueAt == default) return Result<IssueDto>.Fail("Set a due date for the receipt.", "dueAt");

        var label = isEmployee
            ? $"{(string.IsNullOrWhiteSpace(input.BorrowerName) ? code : input.BorrowerName.Trim())} - {input.Department?.Trim() ?? string.Empty}"
            : $"{(string.IsNullOrWhiteSpace(input.BorrowerName) ? code : input.BorrowerName.Trim())} (depositor {code})";

        if (db.Database.IsSqlServer())
        {
            // Take the receipt allocation lock before claiming file rows so
            // competing issue requests acquire locks in a consistent order.
            await using var command = db.Database.GetDbConnection().CreateCommand();
            command.Transaction = db.Database.CurrentTransaction!.GetDbTransaction();
            command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
            var resource = command.CreateParameter();
            resource.ParameterName = "@resource";
            resource.Value = $"RecordRoom:IssueReceiptNumber:{receiptYear}";
            command.Parameters.Add(resource);
            var lockStatus = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
            if (lockStatus < 0)
            {
                await tx.RollbackAsync(ct);
                return Result<IssueDto>.Fail("Receipt numbering is busy. Refresh and retry the issue.", "issueConflict");
            }
        }

        var files = await db.Files.AsNoTracking().Where(f => input.FileIds.Contains(f.Id)).ToListAsync(ct);
        if (files.Count != input.FileIds.Length)
            return Result<IssueDto>.Fail("One of the scanned files is not in the registry.", "fileIds");

        var activeClaims = await db.IssueLines.AsNoTracking()
            .Where(line => input.FileIds.Contains(line.RecordFileId) && line.ReturnedAt == null)
            .Select(line => line.RecordFileId)
            .Distinct()
            .ToListAsync(ct);
        if (activeClaims.Count > 0)
            return Result<IssueDto>.Fail("One or more files already have an active issue receipt.", "issueConflict");

        var blocked = files.FirstOrDefault(f => f.Status != RecordStatus.Available);
        if (blocked is not null)
            return Result<IssueDto>.Fail(
                $"{blocked.Barcode} is {blocked.Status.ToString().ToLower()} and cannot be issued.", "fileIds");

        var claimed = await db.Files.Where(f => input.FileIds.Contains(f.Id) && f.Status == RecordStatus.Available)
            .ExecuteUpdateAsync(update => update
                .SetProperty(f => f.Status, RecordStatus.Issued)
                .SetProperty(f => f.Holder, label)
                .SetProperty(f => f.HolderEmployeeCode, code)
                .SetProperty(f => f.LastMovementAt, now)
                .SetProperty(f => f.UpdatedAt, now)
                .SetProperty(f => f.UpdatedBy, current.UserName), ct);
        if (claimed != input.FileIds.Length)
        {
            await tx.RollbackAsync(ct);
            var currentFiles = await db.Files.AsNoTracking()
                .Where(f => input.FileIds.Contains(f.Id)).ToListAsync(ct);
            if (currentFiles.Count != input.FileIds.Length)
                return Result<IssueDto>.Fail("One of the scanned files is not in the registry.", "fileIds");

            var currentlyBlocked = currentFiles.FirstOrDefault(f => f.Status != RecordStatus.Available);
            if (currentlyBlocked is not null)
                return Result<IssueDto>.Fail(
                    $"{currentlyBlocked.Barcode} is {currentlyBlocked.Status.ToString().ToLower()} and cannot be issued.", "fileIds");

            return Result<IssueDto>.Fail("One or more files were claimed by another issue request. Refresh and try again.", "issueConflict");
        }

        db.ChangeTracker.Clear();
        files = await db.Files.Where(f => input.FileIds.Contains(f.Id)).ToListAsync(ct);

        var receipt = new IssueReceipt
        {
            ReceiptNumber = await NextReceiptNumberAsync(receiptYear, ct),
            BorrowerIsEmployee = isEmployee,
            BorrowerName = string.IsNullOrWhiteSpace(input.BorrowerName) ? code : input.BorrowerName.Trim(),
            BorrowerEmployeeCode = code,
            Department = input.Department?.Trim() ?? string.Empty,
            Purpose = input.Purpose?.Trim() ?? string.Empty,
            IssuedAt = now,
            DueAt = input.DueAt,
            IssuedBy = current.UserName,
            CreatedAt = now,
            Remark = input.Remark?.Trim() ?? string.Empty,
            Status = input.DueAt < now ? IssueStatus.Overdue : IssueStatus.Issued,
        };

        foreach (var file in files)
        {
            receipt.Lines.Add(new IssueLine
            {
                RecordFileId = file.Id,
                Barcode = file.Barcode,
                ReturnedAt = null,
            });
        }

        db.Issues.Add(receipt);
        await db.SaveChangesAsync(ct);

        foreach (var file in files)
        {
            file.Status = RecordStatus.Issued;
            file.Holder = label;
            file.HolderEmployeeCode = code;
            file.LastMovementAt = now;
            file.UpdatedAt = now;
            file.UpdatedBy = current.UserName;

            await audit.RecordMovementAsync(db, MovementKind.Issue, file, file.LocationDisplay, label,
                $"Issued on receipt {receipt.ReceiptNumber} ({files.Count} file(s)).", receipt.Id);
        }

        await audit.LogAsync(db, AuditAction.Issue, "IssueRecord", receipt.Id.ToString(),
            "status=Available",
            $"status=Issued, files={files.Count}",
            $"Issued {files.Count} file(s) to {label} on {receipt.ReceiptNumber}");
        await db.SaveChangesAsync(ct);
        var response = (await fileRefs.EnrichAsync(new[] { ToDto(receipt) }, ct))[0];
        db.IssueCreateOperations.Add(new IssueCreateOperation
        {
            IssuerUserId = issuerUserId,
            RequestId = input.RequestId,
            RequestFingerprint = fingerprint,
            IssueReceiptId = receipt.Id,
            CreatedAt = now,
        });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        await audit.AnnounceAsync(RealtimeChannels.Issues, "issue.created", receipt.Id.ToString(),
            $"Receipt {receipt.ReceiptNumber}: {files.Count} file(s) issued to {label}");

        return Result<IssueDto>.Ok(response);
    }

    private static string RequestFingerprint(IssueInput input)
    {
        var canonical = JsonSerializer.Serialize(new
        {
            input.BorrowerType,
            input.BorrowerEmployeeCode,
            input.BorrowerName,
            input.Department,
            input.Purpose,
            input.FileIds,
            DueAt = input.DueAt.ToUniversalTime().Ticks,
            input.Remark,
        });
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    public async Task<Result<IssueDto>> ReturnAsync(long id, ReturnInput input, CancellationToken ct)
    {
        if (input.FileIds.Length == 0) return Result<IssueDto>.Fail("Select at least one file to return.", "fileIds");

        var now = DateTime.UtcNow;
        var condition = input.Condition?.Trim() ?? string.Empty;
        var requestedFileIds = input.FileIds.Distinct().ToArray();
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);

        if (db.Database.IsSqlServer())
        {
            // Serialize return batches for this receipt before reading lines.
            // The transaction lock remains held through the audit and state commit.
            await using var command = db.Database.GetDbConnection().CreateCommand();
            command.Transaction = db.Database.CurrentTransaction!.GetDbTransaction();
            command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
            var resource = command.CreateParameter();
            resource.ParameterName = "@resource";
            resource.Value = $"RecordRoom:IssueReturn:{id}";
            command.Parameters.Add(resource);
            var lockStatus = Convert.ToInt32(await command.ExecuteScalarAsync(ct));
            if (lockStatus < 0)
            {
                await tx.RollbackAsync(ct);
                return Result<IssueDto>.Fail("This receipt is being returned by another request. Refresh and retry.", "returnConflict");
            }
        }

        var receipt = await db.Issues.Include(i => i.Lines).FirstOrDefaultAsync(i => i.Id == id, ct);
        if (receipt is null) return Result<IssueDto>.Fail("Receipt not found.", "id");

        var owned = receipt.Lines.Select(l => l.RecordFileId).ToHashSet();
        if (requestedFileIds.Any(fileId => !owned.Contains(fileId)))
            return Result<IssueDto>.Fail("A selected file does not belong to this receipt.", "fileIds");

        // A replay only acknowledges lines already returned. Preserve their
        // original return timestamps/conditions and avoid touching the file,
        // which may since have been issued on a newer receipt.
        var returningLines = receipt.Lines
            .Where(line => requestedFileIds.Contains(line.RecordFileId) && line.ReturnedAt is null)
            .ToArray();
        if (returningLines.Length == 0)
        {
            await tx.CommitAsync(ct);
            return Result<IssueDto>.Ok((await fileRefs.EnrichAsync(new[] { ToDto(receipt) }, ct))[0]);
        }

        var priorStatus = receipt.Status;
        var openBefore = receipt.Lines.Count(line => line.ReturnedAt is null);
        var returningIds = returningLines.Select(line => line.RecordFileId).ToArray();
        var returning = await db.Files.Where(f => returningIds.Contains(f.Id)).ToListAsync(ct);

        // Stamp only lines that were still open when the receipt lock was acquired.
        foreach (var line in returningLines)
        {
            line.ReturnedAt = now;
            line.ReturnCondition = condition;
        }

        foreach (var file in returning)
        {
            file.Status = RecordStatus.Available;
            file.Holder = null;
            file.HolderEmployeeCode = null;
            file.LastMovementAt = now;
            file.UpdatedAt = now;
            file.UpdatedBy = current.UserName;

            var detail = string.IsNullOrWhiteSpace(condition)
                ? $"Returned against {receipt.ReceiptNumber}."
                : $"Returned against {receipt.ReceiptNumber} - condition: {condition}.";
            await audit.RecordMovementAsync(db, MovementKind.Return, file, BorrowerLabel(receipt),
                file.LocationDisplay, detail, receipt.Id);
        }

        receipt.Status = DeriveStatus(receipt, now);
        if (receipt.Status == IssueStatus.Returned) receipt.ReturnedAt = now;

        var returnedCount = returningLines.Length;
        var openAfter = receipt.Lines.Count(l => l.ReturnedAt is null);
        await audit.LogAsync(db, AuditAction.Return, "IssueRecord", id.ToString(),
            $"status={priorStatus}, open={openBefore}",
            $"status={receipt.Status}, open={openAfter}",
            $"{returnedCount} file(s) returned against {receipt.ReceiptNumber}");
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        await audit.AnnounceAsync(RealtimeChannels.Issues, "issue.returned", id.ToString(),
            $"{returnedCount} file(s) returned against {receipt.ReceiptNumber}");

        return Result<IssueDto>.Ok((await fileRefs.EnrichAsync(new[] { ToDto(receipt) }, ct))[0]);
    }

    public async Task<IssueDto[]> OverdueAsync(CancellationToken ct = default)
    {
        var rows = await db.Issues.AsNoTracking().Include(i => i.Lines)
            .Where(i => i.Status == IssueStatus.Overdue)
            .OrderBy(i => i.DueAt)
            .ToListAsync(ct);
        return await fileRefs.EnrichAsync(rows.Select(ToDto).ToArray(), ct);
    }
}
