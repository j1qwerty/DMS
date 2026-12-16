using System.Security.Claims;
using RecordRoom.Api.Infrastructure.Auth;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>
/// Durable fallback for missed Redis session-revocation events. It checks only
/// authenticated sessions with live connections on this API node.
/// </summary>
public sealed class SessionRevocationFallbackPoller(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    RealtimeSubscriptionRegistry subscriptions,
    ILogger<SessionRevocationFallbackPoller> logger) : BackgroundService
{
    private const int DefaultPollIntervalSeconds = 5;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var intervalSeconds = Math.Clamp(
            configuration.GetValue("Permissions:RevisionPollIntervalSeconds", DefaultPollIntervalSeconds),
            1,
            300);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(intervalSeconds));

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                // Revoked entries are retained when group removal fails. Retry
                // them independently of session validation on every pass.
                await subscriptions.RetryRevokedCleanupAsync(stoppingToken);

                var trackedSessions = subscriptions.TrackedSessions();
                if (trackedSessions.Length > 0)
                {
                    await using var scope = scopeFactory.CreateAsyncScope();
                    var sessions = scope.ServiceProvider.GetRequiredService<ISessionStateValidator>();
                    foreach (var session in trackedSessions)
                    {
                        if (!await sessions.IsCurrentAsync(ToPrincipal(session), stoppingToken))
                            await subscriptions.RevokeSessionAsync(session.SessionId, stoppingToken);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Session revocation fallback polling failed; the next pass will retry.");
            }

            try
            {
                if (!await timer.WaitForNextTickAsync(stoppingToken)) break;
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }

    private static ClaimsPrincipal ToPrincipal(TrackedRealtimeSession session) => new(
        new ClaimsIdentity(
        [
            new Claim("jti", session.SessionId),
            new Claim("sub", session.UserId),
            new Claim("preferred_username", session.UserName),
            new Claim(ClaimTypes.Role, session.Role),
        ],
        authenticationType: "session-revocation-poller"));
}
