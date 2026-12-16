using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Application.Services;

/// <summary>Audits successful byte responses without placing document content or storage keys in the audit trail.</summary>
public interface IDocumentAccessAudit
{
    Task RecordAsync(string source, bool download, CancellationToken ct = default);
}

public sealed class DocumentAccessAudit(
    AppDbContext db,
    IAuditWriter audit,
    ICurrentUserAccessor current,
    ILogger<DocumentAccessAudit> logger) : IDocumentAccessAudit
{
    private static readonly TimeSpan DedupeWindow = TimeSpan.FromMinutes(2);

    public async Task RecordAsync(string source, bool download, CancellationToken ct = default)
    {
        if (current.User is null || string.IsNullOrWhiteSpace(source)) return;

        try
        {
            var actor = current.UserName;
            var sessionId = current.SessionId;
            var loginHistoryId = string.IsNullOrWhiteSpace(sessionId)
                ? null
                : await db.LoginHistory.AsNoTracking()
                    .Where(entry => entry.SessionId == sessionId
                        && entry.UserName == actor
                        && entry.Outcome == LoginOutcome.Success
                        && entry.LogoutAt == null)
                    .OrderByDescending(entry => entry.Id)
                    .Select(entry => (long?)entry.Id)
                    .FirstOrDefaultAsync(ct);
            var summary = loginHistoryId is long id
                ? $"Authenticated document bytes accessed; loginHistoryId={id}."
                : "Authenticated document bytes accessed.";
            var since = DateTime.UtcNow - DedupeWindow;
            var recent = await db.Audit.AsNoTracking().AnyAsync(entry =>
                entry.Action == AuditAction.DocumentAccess
                && entry.Entity == "DocumentAccess"
                && entry.EntityId == source
                && entry.Actor == actor
                && entry.After == (download ? "download" : "open")
                && entry.Summary == summary
                && entry.At >= since, ct);
            if (recent) return;

            await audit.LogAsync(db, AuditAction.DocumentAccess, "DocumentAccess", source,
                "-", download ? "download" : "open", summary, ct);
            await db.SaveChangesAsync(ct);
        }
        catch (Exception ex)
        {
            // Audit availability must not turn a successfully opened document into a failed response.
            logger.LogWarning(ex, "Could not record document access for source {Source}.", source);
        }
    }
}
