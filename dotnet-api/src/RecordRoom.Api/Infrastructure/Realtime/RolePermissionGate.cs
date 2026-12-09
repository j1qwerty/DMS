using System.Collections.Concurrent;

namespace RecordRoom.Api.Infrastructure.Realtime;

/// <summary>Serializes permission cache fills and reconciliation for each canonical role.</summary>
public sealed class RolePermissionGate
{
    private readonly ConcurrentDictionary<string, SemaphoreSlim> gates =
        new(StringComparer.OrdinalIgnoreCase);
    private readonly AsyncLocal<HeldRole?> heldRoles = new();

    public string NormalizeRole(string role) =>
        RolePermissionInvalidation.TryNormalizeRole(role, out var normalized)
            ? normalized
            : role.Trim();

    public async Task RunAsync(string role, Func<Task> operation)
    {
        var normalizedRole = NormalizeRole(role);
        if (IsHeld(normalizedRole))
        {
            await operation();
            return;
        }

        var gate = gates.GetOrAdd(normalizedRole, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync();
        var previous = heldRoles.Value;
        heldRoles.Value = new HeldRole(normalizedRole, previous);
        try
        {
            await operation();
        }
        finally
        {
            heldRoles.Value = previous;
            gate.Release();
        }
    }

    private bool IsHeld(string role)
    {
        for (var current = heldRoles.Value; current is not null; current = current.Parent)
            if (string.Equals(current.Role, role, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    private sealed record HeldRole(string Role, HeldRole? Parent);
}
