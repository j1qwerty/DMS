using Microsoft.AspNetCore.SignalR;
using RecordRoom.Api.Infrastructure.Auth;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>Rechecks persisted session state before every client hub invocation.</summary>
public sealed class SessionRevocationHubFilter(
    ISessionStateValidator sessions,
    ILogger<SessionRevocationHubFilter> logger) : IHubFilter
{
    public async ValueTask<object?> InvokeMethodAsync(
        HubInvocationContext invocationContext,
        Func<HubInvocationContext, ValueTask<object?>> next)
    {
        bool current;
        try
        {
            current = await sessions.IsCurrentAsync(
                invocationContext.Context.User, invocationContext.Context.ConnectionAborted);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "SignalR session state check failed; invocation denied.");
            invocationContext.Context.Abort();
            throw new HubException("The session could not be verified.");
        }

        if (!current)
        {
            invocationContext.Context.Abort();
            throw new HubException("The session is no longer active.");
        }

        return await next(invocationContext);
    }
}
