using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Application.Services;

/// <summary>
/// Serializes file placement with location status changes. SQL Server uses a
/// transaction-owned application lock; SQLite test transactions use serializable
/// isolation and need no provider-specific command.
/// </summary>
internal static class LocationHierarchyLock
{
    private const string ResourceName = "RecordRoom:LocationHierarchy";

    public static Task<IDbContextTransaction> BeginAsync(AppDbContext db, CancellationToken ct) =>
        db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);

    public static async Task<bool> AcquireAsync(AppDbContext db, CancellationToken ct)
    {
        if (!db.Database.IsSqlServer()) return true;

        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction()
            ?? throw new InvalidOperationException("The location hierarchy lock requires an active transaction.");
        command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
        var resource = command.CreateParameter();
        resource.ParameterName = "@resource";
        resource.Value = ResourceName;
        command.Parameters.Add(resource);

        return Convert.ToInt32(await command.ExecuteScalarAsync(ct)) >= 0;
    }
}
