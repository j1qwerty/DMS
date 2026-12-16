public sealed class Retention(IServiceScopeFactory factory, ILogger<Retention> logger) : BackgroundService
{
    public static async Task Install(Db db)
    {
        // Text history is protected while recoverable. Only an expired, claimed record can lose it.
        await db.Database.ExecuteSqlRawAsync("""
            CREATE OR ALTER TRIGGER dbo.protect_TextRevisions ON dbo.TextRevisions
            INSTEAD OF UPDATE, DELETE AS
            BEGIN
                SET NOCOUNT ON;
                IF EXISTS (SELECT 1 FROM inserted) OR EXISTS (
                    SELECT 1 FROM deleted d
                    JOIN dbo.Assets a ON a.Id = d.AssetId
                    JOIN dbo.Records r ON r.Id = a.EntryId
                    WHERE r.Deleted = 0 OR r.PurgeStartedAt IS NULL OR r.PurgedAt IS NOT NULL
                       OR r.DeletedAt IS NULL OR r.PurgeStartedAt < DATEADD(day, 1, r.DeletedAt))
                    THROW 51000, 'Append only', 1;
                DELETE t FROM dbo.TextRevisions t JOIN deleted d ON t.Id = d.Id;
            END
            """);
        await db.Database.ExecuteSqlRawAsync("""
            CREATE OR ALTER PROCEDURE dbo.PurgeRecordText @entry int AS
            BEGIN
                SET NOCOUNT ON;
                DELETE t FROM dbo.TextRevisions t JOIN dbo.Assets a ON t.AssetId = a.Id
                JOIN dbo.Records r ON r.Id = a.EntryId
                WHERE r.Id = @entry AND r.Deleted = 1 AND r.PurgeStartedAt IS NOT NULL AND r.PurgedAt IS NULL;
            END
            """);
    }

    static IQueryable<Entry> Bin(Work w) => w.Db.Records.Where(r => r.Deleted && r.PurgeStartedAt == null &&
        r.DeletedAt != null && (w.Dept == null || r.Department == w.Dept));

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/records/deleted", async (Work w, int? page, int? take, string? q) =>
        {
            w.Need(w.Can("records.delete") || w.Can("records.restore"));
            var days = w.C.RetentionDays;
            return await Paged(Bin(w).Where(r => q == null || r.Number.Contains(q) || r.Title.Contains(q))
                .OrderByDescending(r => r.DeletedAt).ThenByDescending(r => r.Id).Select(r => new
                {
                    r.Id, r.Number, r.Title, r.Status, r.Version, r.DeletedAt,
                    expires = r.DeletedAt!.Value.AddDays(days),
                    deletion = r.Events.Where(e => e.Action == "delete").OrderByDescending(e => e.Id)
                        .Select(e => new { e.Actor, e.Reason }).FirstOrDefault()
                }), page, take);
        }).Gate("records.view").WithSummary("List recoverable documents within your department");

        api.MapPost("/records/{id:int}/recover", async (Work w, int id, Registry.Decision b) =>
        {
            w.Need(w.Can("records.view"));
            var r = Found(await Bin(w).SingleOrDefaultAsync(x => x.Id == id));
            w.TargetDept = r.Department; w.Subject = r;
            Match(r, b.Version);
            Check(r.DeletedAt!.Value.AddDays(w.C.RetentionDays) > Now, "The recovery period has expired", 409);
            var reason = b.Reason?.Trim();
            Check(reason?.Length is > 0 and <= 1000, "Enter a reason for restoring this document");
            if (r.BatchId != null && await w.Db.Set<Batch>().AnyAsync(x => x.Id == r.BatchId && x.Status == "Cancelled"))
                r.BatchId = null;
            r.Deleted = false; r.DeletedAt = null;
            Registry.Track(w, r, "recover", r.Status, reason!);
            await w.Db.SaveChangesAsync();
            await Operations.Progress(w, r);
        }).Gate("records.restore").WithSummary("Restore a deleted document and its files before expiry");
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var scope = factory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<Db>();
                var days = await db.Set<Config>().Select(c => c.RetentionDays).SingleAsync(stop);
                var cutoff = Now.AddDays(-days);
                var due = await db.Records.Where(r => r.Deleted && r.PurgedAt == null &&
                    (r.PurgeStartedAt != null || r.DeletedAt <= cutoff))
                    .OrderBy(r => r.DeletedAt).Select(r => r.Id).Take(100).ToListAsync(stop);
                foreach (var id in due)
                {
                    try { await Purge(id, stop); }
                    catch (Exception ex) when (!stop.IsCancellationRequested)
                    {
                        logger.LogError("Retention failed for {Record} ({Error}). Will retry.", id, ex.GetType().Name);
                        using var auditScope = factory.CreateScope();
                        var audit = auditScope.ServiceProvider.GetRequiredService<Db>();
                        var record = await audit.Records.FindAsync([id], stop);
                        if (record != null) await Log(audit, record, "500", stop);
                    }
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested) { break; }
            catch (Exception ex) { logger.LogError("Retention worker unavailable ({Error})", ex.GetType().Name); }
            await Task.Delay(TimeSpan.FromMinutes(5), stop);
        }
    }

    static async Task Log(Db db, Entry r, string result, CancellationToken stop)
    {
        db.Logs.Add(new Audit
        {
            EntryId = r.Id, RecordNumber = r.Number, Department = r.Department, Revision = r.Revision,
            Category = "records", Channel = "Worker", Method = "DELETE", Actor = "Document retention",
            Action = "records.purge", Target = $"/records/{r.Id}", Correlation = Guid.NewGuid().ToString(),
            Result = result, Detail = Pack(new { r.DeletedAt, r.PurgeStartedAt })
        });
        await db.SaveChangesAsync(stop);
    }

    async Task Purge(int id, CancellationToken stop)
    {
        using var scope = factory.CreateScope();
        var w = scope.ServiceProvider.GetRequiredService<Work>();
        var db = w.Db;
        // Persist the claim before touching storage. Restore uses the same concurrency token.
        var r = await db.Records.SingleOrDefaultAsync(x => x.Id == id && x.Deleted && x.PurgedAt == null, stop);
        if (r == null) return;
        if (r.PurgeStartedAt == null)
        {
            var days = await db.Set<Config>().Select(c => c.RetentionDays).SingleAsync(stop);
            if (days < 1 || r.DeletedAt == null || r.DeletedAt.Value.AddDays(days) > Now) return;
            r.PurgeStartedAt = Now; r.Version++;
            await db.SaveChangesAsync(stop);
        }
        var assets = db.Assets.Where(a => a.EntryId == id);
        var root = Path.TrimEndingDirectorySeparator(Documents.Root(w.Env)) + Path.DirectorySeparatorChar;
        foreach (var path in await assets.Select(a => a.Path).ToListAsync(stop))
        {
            var full = Path.GetFullPath(path, root);
            Check(!Path.IsPathRooted(path) && full.StartsWith(root, OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal));
            File.Delete(full);
        }
        var staging = Path.Combine(root, "staging");
        if (Directory.Exists(staging))
            foreach (var part in Directory.EnumerateFiles(staging, $"*-{id}-*.part")) File.Delete(part);

        await using var tx = await db.Database.BeginTransactionAsync(stop);
        var ids = assets.Select(a => a.Id);
        await db.Set<LayoutDraft>().Where(d => ids.Contains(d.AssetId)).ExecuteDeleteAsync(stop);
        await db.Set<Leaf>().Where(p => ids.Contains(p.AssetId)).ExecuteDeleteAsync(stop);
        await db.Database.ExecuteSqlInterpolatedAsync($"EXEC dbo.PurgeRecordText {id}", stop);
        await assets.ExecuteDeleteAsync(stop);
        await db.Set<IndexedValue>().Where(x => x.EntryId == id).ExecuteDeleteAsync(stop);
        await db.Set<Notice>().Where(x => x.EntryId == id).ExecuteDeleteAsync(stop);
        // A minimal identity remains for immutable change, custody and receipt references.
        r.PurgedAt = Now; r.Version++;
        r.Title = ""; r.Metadata = "{}"; r.Legacy = null; r.Label = null; r.Shelf = null;
        r.Reason = ""; r.Position = ""; r.BatchId = null;
        await Log(db, r, "200", stop);
        await tx.CommitAsync(stop);
        await w.Notify();
    }
}
