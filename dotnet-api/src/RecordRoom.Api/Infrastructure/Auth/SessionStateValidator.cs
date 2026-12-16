using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Infrastructure.Auth;

/// <summary>Checks that a signed JWT still represents an open, current account session.</summary>
public interface ISessionStateValidator
{
    Task<bool> IsCurrentAsync(ClaimsPrincipal? principal, CancellationToken ct = default);
}

public sealed class SessionStateValidator(AppDbContext db) : ISessionStateValidator
{
    public async Task<bool> IsCurrentAsync(ClaimsPrincipal? principal, CancellationToken ct = default)
    {
        var sessionId = principal?.FindFirst("jti")?.Value;
        var subject = principal?.FindFirst("sub")?.Value;
        var userName = principal?.FindFirst("preferred_username")?.Value;
        var roleName = principal?.FindFirst(ClaimTypes.Role)?.Value;

        if (string.IsNullOrWhiteSpace(sessionId)
            || !int.TryParse(subject, out var userId)
            || userId <= 0
            || string.IsNullOrWhiteSpace(userName)
            || !Enum.TryParse<Role>(roleName, ignoreCase: false, out var role)
            || !Enum.IsDefined(role))
            return false;

        // The jti is the SessionId written alongside the successful login. Requiring
        // both the open history row and the current active account makes logout,
        // deactivation and role changes effective on the next authenticated action.
        return await (from session in db.LoginHistory.AsNoTracking()
                      join user in db.Users.AsNoTracking() on session.UserName equals user.UserName
                      where session.SessionId == sessionId
                            && session.Outcome == LoginOutcome.Success
                            && session.LogoutAt == null
                            && user.Id == userId
                            && user.UserName == userName
                            && user.Active
                            && user.Role == role
                      select user.Id).AnyAsync(ct);
    }
}
