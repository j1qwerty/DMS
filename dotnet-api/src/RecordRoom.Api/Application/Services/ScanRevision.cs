using System.Security.Cryptography;
using System.Data;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Application.Services;

internal static class ScanRevision
{
    public static string Source(FileScanPage page) => Hash($"{page.Sha256}|{page.StorageKey}|{page.ProcessedStorageKey}");

    public static string Workspace(IEnumerable<FileScanPage> pages) => Hash(string.Join(";",
        pages.OrderBy(page => page.OrderIndex).ThenBy(page => page.Id)
            .Select(page => $"{page.Id}:{page.OrderIndex}:{page.Status}:{Source(page)}")));

    public static string Order(IEnumerable<FileScanPage> pages) => Hash(string.Join(";",
        pages.OrderBy(page => page.OrderIndex).ThenBy(page => page.Id)
            .Select(page => $"{page.Id}:{page.OrderIndex}")));

    private static string Hash(string value) => Convert.ToHexString(
        SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    public static Task<IDbContextTransaction> BeginSourceWriteAsync(
        AppDbContext db, CancellationToken ct) =>
        db.Database.BeginTransactionAsync(IsolationLevel.Serializable, ct);

    public static async Task<bool> LockWorkspaceAsync(
        AppDbContext db, int fileId, CancellationToken ct)
    {
        if (!db.Database.IsSqlServer()) return true;

        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction()
            ?? throw new InvalidOperationException("A workspace write requires an active transaction.");
        command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
        var resource = command.CreateParameter();
        resource.ParameterName = "@resource";
        resource.Value = $"RecordRoom:ScanWorkspace:{fileId}";
        command.Parameters.Add(resource);
        return Convert.ToInt32(await command.ExecuteScalarAsync(ct)) >= 0;
    }

    public static async Task<bool> LockSourceAsync(
        AppDbContext db, long scanId, CancellationToken ct)
    {
        if (!db.Database.IsSqlServer()) return true;

        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction()
            ?? throw new InvalidOperationException("A scan source write requires an active transaction.");
        command.CommandText = "DECLARE @result int; EXEC @result = sys.sp_getapplock @Resource = @resource, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000; SELECT @result;";
        var resource = command.CreateParameter();
        resource.ParameterName = "@resource";
        resource.Value = $"RecordRoom:ScanSource:{scanId}";
        command.Parameters.Add(resource);
        return Convert.ToInt32(await command.ExecuteScalarAsync(ct)) >= 0;
    }

    /// <summary>
    /// Acquires the shared review/workspace lock before the per-scan lock.
    /// All mutations that can change approved page identity use this order so
    /// a review and a source/text edit cannot pass one another unnoticed.
    /// </summary>
    public static async Task<bool> LockWorkspaceAndSourceAsync(
        AppDbContext db, int fileId, long scanId, CancellationToken ct)
    {
        if (!await LockWorkspaceAsync(db, fileId, ct)) return false;
        return await LockSourceAsync(db, scanId, ct);
    }
}
