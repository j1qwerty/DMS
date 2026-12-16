using Microsoft.Extensions.Hosting;
using StackExchange.Redis;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>
/// Relays a revoked JWT session ID to every API node through the Redis
/// multiplexer already used by the API. Each receiver cleans only its own
/// SignalR connections; the Redis SignalR backplane still handles client events.
/// </summary>
public sealed class SessionRevocationRelay(
    IConnectionMultiplexer? redis,
    RealtimeSubscriptionRegistry subscriptions,
    ILogger<SessionRevocationRelay> logger) : IHostedService
{
    private static readonly RedisChannel RevocationChannel =
        RedisChannel.Literal("recordroom:session-revoked");
    private readonly SemaphoreSlim subscriptionGate = new(1, 1);
    private ISubscriber? subscriber;
    private volatile bool started;
    private bool subscribed;

    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (redis is null)
        {
            logger.LogInformation(
                "Redis is not configured; cross-node SignalR session cleanup is unavailable.");
            return;
        }

        subscriber = redis.GetSubscriber();
        redis.ConnectionRestored += OnConnectionRestored;
        started = true;
        await EnsureSubscribedAsync();
    }

    public async Task StopAsync(CancellationToken cancellationToken)
    {
        started = false;
        if (redis is not null) redis.ConnectionRestored -= OnConnectionRestored;
        if (subscriber is not null)
        {
            try
            {
                await subscriber.UnsubscribeAsync(RevocationChannel, OnMessage);
            }
            catch (Exception ex)
            {
                logger.LogDebug(ex, "Could not unsubscribe from SignalR session revocations during shutdown.");
            }
        }
    }

    /// <summary>Publishes a jti for local cleanup on every subscribed API node.</summary>
    public async Task PublishAsync(string sessionId)
    {
        if (redis is null)
        {
            logger.LogWarning(
                "Cross-node SignalR session cleanup unavailable because Redis is not configured.");
            return;
        }

        if (SessionGroupNames.For(sessionId) is null) return;

        try
        {
            await redis.GetSubscriber().PublishAsync(RevocationChannel, sessionId);
        }
        catch (Exception ex)
        {
            // Logout still performs local cleanup in its finally path. Session
            // validation continues to deny HTTP and hub calls on other nodes.
            logger.LogWarning(ex, "Could not relay SignalR session revocation across API nodes.");
        }
    }

    private void OnConnectionRestored(object? sender, ConnectionFailedEventArgs args)
    {
        if (started) _ = EnsureSubscribedAsync();
    }

    private async Task EnsureSubscribedAsync()
    {
        if (!started || subscriber is null) return;

        await subscriptionGate.WaitAsync();
        try
        {
            if (!started || subscribed) return;
            await subscriber.SubscribeAsync(RevocationChannel, OnMessage);
            subscribed = true;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not subscribe to cross-node SignalR session revocations.");
        }
        finally
        {
            subscriptionGate.Release();
        }
    }

    private void OnMessage(RedisChannel channel, RedisValue message)
    {
        var sessionId = message.ToString();
        if (SessionGroupNames.For(sessionId) is null) return;
        _ = RevokeLocalSessionAsync(sessionId);
    }

    private async Task RevokeLocalSessionAsync(string sessionId)
    {
        try
        {
            await subscriptions.RevokeSessionAsync(sessionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Could not clean local SignalR connections for a revoked session.");
        }
    }
}
