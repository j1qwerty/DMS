using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// The digitization custody chain (work plan §3.8): an intake register ("In" —
/// a department's files received and counted) and a return / handover sign-off
/// ("Out"), both recorded the same way. Rows are immutable — corrections are
/// new events, never edits — and every write lands in the audit trail.
/// </summary>
public interface ICustodyService
{
    Task<PagedResult<CustodyEventDto>> ListAsync(CustodyQuery query, CancellationToken ct = default);
    Task<Result<CustodyEventDto>> RecordAsync(CustodyRecordInput input, CancellationToken ct = default);
    Task<Result<CustodyEventDto>> ReconcileAsync(long id, CustodyReconcileInput input, CancellationToken ct = default);
    Task<Result<CustodyEventDto>> SignOffAsync(long id, CustodySignOffInput input, CancellationToken ct = default);
    /// <summary>Records a return against a recorded intake: the department's own batch comes back.</summary>
    Task<Result<CustodyEventDto>> ReturnAgainstAsync(long intakeId, CustodyReturnAgainstInput input, CancellationToken ct = default);
    /// <summary>The return events recorded against one intake (the batch's return history).</summary>
    Task<CustodyEventDto[]> ReturnsForAsync(long intakeId, CancellationToken ct = default);
}

public sealed class CustodyService(
    AppDbContext db,
    IAuditWriter audit,
    ICurrentUserAccessor current) : ICustodyService
{
    private const int MaxPageSize = 100;

    private async Task<bool> AcquireIntakeLockAsync(long intakeId, CancellationToken ct)
    {
        if (!db.Database.IsSqlServer()) return true;

        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = db.Database.CurrentTransaction!.GetDbTransaction();
        command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
        var resource = command.CreateParameter();
        resource.ParameterName = "@resource";
        resource.Value = $"RecordRoom:CustodyIntake:{intakeId}";
        command.Parameters.Add(resource);
        return Convert.ToInt32(await command.ExecuteScalarAsync(ct)) >= 0;
    }

    private static CustodyEventDto ToDto(CustodyEvent e, int returnedCount = 0) => new(
        e.Id, Display.Custody(e.Direction), e.BatchRef, e.Department, e.Vendor,
        e.FileCount, e.ReconciledCount, e.ReconciledBy, e.ReconciledAt,
        returnedCount, e.SourceCustodyId, e.RecordedBy, e.RecordedAt,
        e.SignedOffBy, e.SignedOffAt, e.Remarks);

    /// <summary>Returned totals per intake id for a page of rows, in one query.</summary>
    private async Task<Dictionary<long, int>> ReturnedTotalsAsync(IEnumerable<long> intakeIds, CancellationToken ct)
    {
        var ids = intakeIds.ToArray();
        if (ids.Length == 0) return [];

        var sums = await db.CustodyEvents.AsNoTracking()
            .Where(r => r.SourceCustodyId != null && ids.Contains(r.SourceCustodyId.Value))
            .GroupBy(r => r.SourceCustodyId!.Value)
            .Select(g => new { Id = g.Key, Total = g.Sum(r => r.FileCount) })
            .ToListAsync(ct);
        return sums.ToDictionary(s => s.Id, s => s.Total);
    }

    public async Task<PagedResult<CustodyEventDto>> ListAsync(CustodyQuery query, CancellationToken ct = default)
    {
        var pages = db.CustodyEvents.AsNoTracking().AsQueryable();

        if (Display.ParseCustody(query.Direction) is { } direction)
            pages = pages.Where(e => e.Direction == direction);

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var needle = query.Search.Trim();
            pages = pages.Where(e =>
                e.Department.Contains(needle)
                || e.BatchRef.Contains(needle)
                || e.Vendor.Contains(needle)
                || e.RecordedBy.Contains(needle)
                || e.Remarks.Contains(needle));
        }

        var total = await pages.CountAsync(ct);
        var pageSize = Math.Clamp(query.PageSize, 1, MaxPageSize);
        var page = Math.Max(query.Page, 1);
        var items = await pages
            .OrderByDescending(e => e.RecordedAt)
            .ThenByDescending(e => e.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(ct);

        // Intakes carry "x of y returned" so the register shows batch progress.
        var returned = await ReturnedTotalsAsync(
            items.Where(e => e.Direction == CustodyDirection.In).Select(e => e.Id), ct);

        // The register is small, so collectionTotal is the true filtered size —
        // the UI shows "1-N of total" honestly, with no legacy fallback figure.
        return new PagedResult<CustodyEventDto>(
            items.Select(e => ToDto(e, e.Direction == CustodyDirection.In ? returned.GetValueOrDefault(e.Id) : 0)).ToArray(),
            total, page, pageSize, total);
    }

    public async Task<Result<CustodyEventDto>> RecordAsync(CustodyRecordInput input, CancellationToken ct = default)
    {
        var department = input.Department.Trim();
        if (department.Length == 0)
            return Result<CustodyEventDto>.Fail("Department is required.", "department");

        if (input.FileCount < 1)
            return Result<CustodyEventDto>.Fail("File count must be at least 1.", "fileCount");

        if (Display.ParseCustody(input.Direction) is not { } direction)
            return Result<CustodyEventDto>.Fail("Direction must be Intake or Return.", "direction");

        var actor = current.User?.DisplayName ?? current.UserName;
        var custody = new CustodyEvent
        {
            Direction = direction,
            BatchRef = input.BatchRef.Trim(),
            Department = department,
            Vendor = input.Vendor.Trim(),
            FileCount = input.FileCount,
            RecordedBy = actor,
            Remarks = input.Remarks.Trim(),
        };
        db.CustodyEvents.Add(custody);
        await audit.LogAsync(
            db, AuditAction.Create, "CustodyEvent", "pending", "-",
            $"{Display.Custody(direction)} · {department} · {input.FileCount} file(s)",
            $"{actor} recorded {Display.Custody(direction).ToLowerInvariant()} of {input.FileCount} file(s) for {department}.",
            ct);
        await db.SaveChangesAsync(ct);
        await audit.AnnounceAsync(
            RealtimeChannels.Digitization, "custody.recorded", custody.Id.ToString(),
            $"{Display.Custody(direction)} · {department} · {input.FileCount} file(s)");
        return Result<CustodyEventDto>.Ok(ToDto(custody));
    }

    public async Task<Result<CustodyEventDto>> ReconcileAsync(long id, CustodyReconcileInput input, CancellationToken ct = default)
    {
        if (input.RequestId == Guid.Empty)
            return Result<CustodyEventDto>.Fail("A reconciliation request ID is required.", "requestId");

        var actorUserId = current.Require().Id;
        var remarks = input.Remarks?.Trim() ?? string.Empty;
        var fingerprint = ReconcileRequestFingerprint(input.ReconciledCount, remarks);
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable, ct);
        if (!await AcquireIntakeLockAsync(id, ct))
        {
            await tx.RollbackAsync(ct);
            return Result<CustodyEventDto>.Fail("This intake is being updated by another request. Refresh and retry.", "id");
        }

        var custody = await db.CustodyEvents.FirstOrDefaultAsync(e => e.Id == id, ct);
        if (custody is null) return Result<CustodyEventDto>.Fail("Custody event not found.");

        // Resolve a committed request before current-state validation. The intake
        // may have been recounted or signed off after a response was lost; an
        // exact retry returns its original snapshot without restoring old state.
        var priorRequest = await db.CustodyReconcileOperations.AsNoTracking()
            .SingleOrDefaultAsync(operation => operation.ActorUserId == actorUserId
                && operation.IntakeId == id
                && operation.RequestId == input.RequestId, ct);
        if (priorRequest is not null)
        {
            if (!string.Equals(priorRequest.RequestFingerprint, fingerprint, StringComparison.Ordinal))
                return Result<CustodyEventDto>.Fail(
                    "This reconciliation request ID was already used with a different payload.",
                    "custodyReconcileRequestConflict");

            var previousOutcome = JsonSerializer.Deserialize<CustodyEventDto>(priorRequest.OutcomeJson);
            return previousOutcome is null
                ? Result<CustodyEventDto>.Fail(
                    "The outcome for this reconciliation request could not be read.",
                    "custodyReconcileRequestConflict")
                : Result<CustodyEventDto>.Ok(previousOutcome);
        }

        // Counting is the intake step: a return handover leaves the room and is
        // closed by sign-off, not by a recount.
        if (custody.Direction != CustodyDirection.In)
            return Result<CustodyEventDto>.Fail("Only intake events are counted; returns close by sign-off.");

        if (custody.SignedOffAt is not null)
            return Result<CustodyEventDto>.Fail("This event is already signed off and can no longer be changed.");

        if (input.ReconciledCount < 0)
            return Result<CustodyEventDto>.Fail("Reconciled count cannot be negative.", "reconciledCount");

        var alreadyReturned = await db.CustodyEvents.AsNoTracking()
            .Where(e => e.SourceCustodyId == id)
            .SumAsync(e => (int?)e.FileCount, ct) ?? 0;
        if (input.ReconciledCount < alreadyReturned)
            return Result<CustodyEventDto>.Fail(
                $"The reconciled count cannot be less than the {alreadyReturned} file(s) already recorded as returned.",
                "reconciledCount");

        var before = $"counted {(custody.ReconciledCount?.ToString() ?? "not yet")}";
        custody.ReconciledCount = input.ReconciledCount;
        custody.ReconciledBy = current.User?.DisplayName ?? current.UserName;
        custody.ReconciledAt = DateTime.UtcNow;
        if (remarks.Length > 0) custody.Remarks = remarks;

        var outcome = ToDto(custody, alreadyReturned);
        db.CustodyReconcileOperations.Add(new CustodyReconcileOperation
        {
            ActorUserId = actorUserId,
            IntakeId = id,
            RequestId = input.RequestId,
            RequestFingerprint = fingerprint,
            OutcomeJson = JsonSerializer.Serialize(outcome),
        });

        await audit.LogAsync(
            db, AuditAction.Update, "CustodyEvent", custody.Id.ToString(), before,
            $"counted {input.ReconciledCount}",
            $"Intake for {custody.Department} reconciled: declared {custody.FileCount}, counted {input.ReconciledCount}.",
            ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(
            RealtimeChannels.Digitization, "custody.reconciled", custody.Id.ToString(),
            $"Intake · {custody.Department} · counted {input.ReconciledCount} of {custody.FileCount}");
        return Result<CustodyEventDto>.Ok(outcome);
    }

    public async Task<Result<CustodyEventDto>> SignOffAsync(long id, CustodySignOffInput input, CancellationToken ct = default)
    {
        var target = await db.CustodyEvents.AsNoTracking()
            .Where(e => e.Id == id)
            .Select(e => new { e.Direction, e.SourceCustodyId })
            .FirstOrDefaultAsync(ct);
        if (target is null) return Result<CustodyEventDto>.Fail("Custody event not found.");

        var intakeId = target.Direction == CustodyDirection.In
            ? id
            : target.SourceCustodyId ?? id;
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable, ct);
        if (!await AcquireIntakeLockAsync(intakeId, ct))
        {
            await tx.RollbackAsync(ct);
            return Result<CustodyEventDto>.Fail("This intake is being updated by another request. Refresh and retry.", "id");
        }

        var custody = await db.CustodyEvents.FirstOrDefaultAsync(e => e.Id == id, ct);
        if (custody is null) return Result<CustodyEventDto>.Fail("Custody event not found.");

        var signer = string.IsNullOrWhiteSpace(input.SignedOffBy)
            ? current.User?.DisplayName ?? current.UserName
            : input.SignedOffBy.Trim();
        if (custody.SignedOffAt is not null)
        {
            if (string.Equals(custody.SignedOffBy, signer, StringComparison.Ordinal))
            {
                await tx.CommitAsync(ct);
                return Result<CustodyEventDto>.Ok(ToDto(custody));
            }

            return Result<CustodyEventDto>.Fail("This event is already signed off by another signer.", "signedOffBy");
        }

        custody.SignedOffBy = signer;
        custody.SignedOffAt = DateTime.UtcNow;

        await audit.LogAsync(
            db, AuditAction.Approve, "CustodyEvent", custody.Id.ToString(),
            "not signed off", $"signed off by {custody.SignedOffBy}",
            $"{Display.Custody(custody.Direction)} for {custody.Department} signed off by {custody.SignedOffBy}.",
            ct);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(
            RealtimeChannels.Digitization, "custody.signed-off", custody.Id.ToString(),
            $"{Display.Custody(custody.Direction)} · {custody.Department} · signed off");
        return Result<CustodyEventDto>.Ok(ToDto(custody));
    }

    public async Task<Result<CustodyEventDto>> ReturnAgainstAsync(
        long intakeId, CustodyReturnAgainstInput input, CancellationToken ct = default)
    {
        if (input.RequestId == Guid.Empty)
            return Result<CustodyEventDto>.Fail("A return request ID is required.", "requestId");

        var actorUserId = current.Require().Id;
        var remarks = input.Remarks?.Trim() ?? string.Empty;
        var fingerprint = ReturnRequestFingerprint(input.FileCount, remarks);
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable, ct);
        if (!await AcquireIntakeLockAsync(intakeId, ct))
        {
            await tx.RollbackAsync(ct);
            return Result<CustodyEventDto>.Fail("This intake is being updated by another request. Refresh and retry.", "sourceCustodyId");
        }

        var intake = await db.CustodyEvents.FirstOrDefaultAsync(e => e.Id == intakeId, ct);
        if (intake is null) return Result<CustodyEventDto>.Fail("Intake event not found.");

        if (intake.Direction != CustodyDirection.In)
            return Result<CustodyEventDto>.Fail("Returns are recorded against an intake batch.", "sourceCustodyId");

        // Resolve a committed request before current-state validation. The intake
        // may have been signed off or fully returned after the original response
        // was lost; an exact retry still represents that original return.
        var priorRequest = await db.CustodyReturnOperations.AsNoTracking()
            .SingleOrDefaultAsync(operation => operation.ActorUserId == actorUserId
                && operation.IntakeId == intakeId
                && operation.RequestId == input.RequestId, ct);
        if (priorRequest is not null)
        {
            if (!string.Equals(priorRequest.RequestFingerprint, fingerprint, StringComparison.Ordinal))
                return Result<CustodyEventDto>.Fail(
                    "This return request ID was already used with a different payload.",
                    "custodyReturnRequestConflict");

            var previousReturn = await db.CustodyEvents.AsNoTracking()
                .SingleOrDefaultAsync(item => item.Id == priorRequest.ReturnEventId
                    && item.SourceCustodyId == intakeId
                    && item.Direction == CustodyDirection.Out, ct);
            return previousReturn is null
                ? Result<CustodyEventDto>.Fail(
                    "The return receipt for this request could not be found.",
                    "custodyReturnRequestConflict")
                : Result<CustodyEventDto>.Ok(ToDto(previousReturn));
        }

        if (intake.SignedOffAt is not null)
            return Result<CustodyEventDto>.Fail("This intake is already signed off and cannot accept more returns.", "sourceCustodyId");

        if (input.FileCount < 1)
            return Result<CustodyEventDto>.Fail("Returned count must be at least 1.", "fileCount");

        // The expected total is the counted figure when the intake was
        // reconciled, otherwise what the department declared.
        var expected = intake.ReconciledCount ?? intake.FileCount;
        var already = await db.CustodyEvents.AsNoTracking()
            .Where(r => r.SourceCustodyId == intakeId)
            .SumAsync(r => (int?)r.FileCount, ct) ?? 0;
        var remaining = expected - already;

        if (remaining < 1)
            return Result<CustodyEventDto>.Fail(
                $"All {expected} file(s) of this batch are already recorded as returned.", "fileCount");

        if (input.FileCount > remaining)
            return Result<CustodyEventDto>.Fail(
                $"Only {remaining} of {expected} file(s) are still out; the return cannot exceed them.", "fileCount");

        var actor = current.User?.DisplayName ?? current.UserName;
        var handover = new CustodyEvent
        {
            Direction = CustodyDirection.Out,
            SourceCustodyId = intakeId,
            // The batch identity follows the intake; the register stays one story.
            BatchRef = intake.BatchRef,
            Department = intake.Department,
            FileCount = input.FileCount,
            RecordedBy = actor,
            Remarks = remarks,
        };
        db.CustodyEvents.Add(handover);
        await audit.LogAsync(
            db, AuditAction.Create, "CustodyEvent", "pending", "-",
            $"return · {intake.Department} · {input.FileCount} of {remaining} out",
            $"{actor} recorded a return of {input.FileCount} file(s) against the {intake.Department} intake ({input.FileCount + already} of {expected} back).",
            ct);
        await db.SaveChangesAsync(ct);
        db.CustodyReturnOperations.Add(new CustodyReturnOperation
        {
            ActorUserId = actorUserId,
            IntakeId = intakeId,
            RequestId = input.RequestId,
            RequestFingerprint = fingerprint,
            ReturnEventId = handover.Id,
        });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        await audit.AnnounceAsync(
            RealtimeChannels.Digitization, "custody.returned", handover.Id.ToString(),
            $"Return · {intake.Department} · {input.FileCount + already} of {expected} back");
        return Result<CustodyEventDto>.Ok(ToDto(handover));
    }

    private static string ReturnRequestFingerprint(int fileCount, string remarks)
    {
        var canonical = JsonSerializer.Serialize(new { fileCount, remarks });
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    private static string ReconcileRequestFingerprint(int reconciledCount, string remarks)
    {
        var canonical = JsonSerializer.Serialize(new { reconciledCount, remarks });
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
    }

    public async Task<CustodyEventDto[]> ReturnsForAsync(long intakeId, CancellationToken ct = default)
    {
        var rows = await db.CustodyEvents.AsNoTracking()
            .Where(r => r.SourceCustodyId == intakeId)
            .OrderByDescending(r => r.RecordedAt)
            .ToListAsync(ct);
        return [.. rows.Select(r => ToDto(r))];
    }

}
