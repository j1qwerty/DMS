using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using System.Reflection;
using Xunit;

public sealed class BackgroundJobApiTests
{
    [RequiresJobSqlFact]
    public async Task RetentionFailureKeepsClaimedRecordAndDoesNotTouchEligibleOrUnrelatedData()
    {
        await using var fixture = await WorkerFixture.CreateAsync();
        int targetId;
        int unrelatedId;
        await using (var db = fixture.CreateDb())
        {
            var target = await db.Records.Include(r => r.Files).OrderBy(r => r.Id).FirstAsync();
            var unrelated = await db.Records.OrderBy(r => r.Id).Skip(1).FirstAsync();
            target.Deleted = true;
            target.DeletedAt = DateTimeOffset.UtcNow.AddDays(-60);
            target.Files.First().Path = Path.Combine(Path.GetTempPath(), "outside-vault.pdf");
            await db.SaveChangesAsync();
            targetId = target.Id;
            unrelatedId = unrelated.Id;
        }

        await Assert.ThrowsAnyAsync<Exception>(() => fixture.PurgeAsync(targetId));
        await using (var db = fixture.CreateDb())
        {
            var target = await db.Records.Include(r => r.Files).SingleAsync(r => r.Id == targetId);
            var unrelated = await db.Records.SingleAsync(r => r.Id == unrelatedId);
            Assert.True(target.Deleted);
            Assert.NotNull(target.PurgeStartedAt);
            Assert.Null(target.PurgedAt);
            Assert.Single(target.Files);
            Assert.False(unrelated.Deleted);
            Assert.Null(unrelated.PurgeStartedAt);
            Assert.Null(unrelated.PurgedAt);
        }
    }

    [RequiresJobSqlFact]
    public async Task ReaderWorkerPersistsChecksumFailureBeforeProgressAndIgnoresCompletedJobOnNextPass()
    {
        await using var fixture = await WorkerFixture.CreateAsync();
        int assetId;
        await using (var db = fixture.CreateDb())
        {
            var asset = await db.Assets.OrderBy(a => a.Id).FirstAsync();
            asset.State = "Queued";
            asset.Progress = 0;
            asset.Path = "missing-job-input.pdf";
            asset.Sha = new string('0', 64);
            asset.Error = "";
            await db.SaveChangesAsync();
            assetId = asset.Id;
        }

        Assert.True(await fixture.RunOneAsync());
        await using (var db = fixture.CreateDb())
        {
            var result = await db.Assets.SingleAsync(a => a.Id == assetId);
            Assert.Equal("Failed", result.State);
            Assert.Equal(0, result.Progress);
            Assert.Contains("Recognition failed", result.Error);
        }

        Assert.False(await fixture.RunOneAsync());
    }
}

public sealed class RequiresJobSqlFactAttribute : FactAttribute
{
    public RequiresJobSqlFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("DMS_JOB_TEST_SQL_CONNECTION")))
            Skip = "Set DMS_JOB_TEST_SQL_CONNECTION to a SQL Server connection for disposable job-test databases.";
    }
}

internal sealed class WorkerFixture : IAsyncDisposable
{
    private readonly string databaseName;
    private readonly string adminConnection;
    private readonly string isolatedConnection;
    private readonly string vault;
    private readonly IConfiguration env;
    private readonly ServiceProvider provider;

    private WorkerFixture(string name, string admin, string connection, string root, IConfiguration config,
        ServiceProvider services)
    {
        databaseName = name; adminConnection = admin; isolatedConnection = connection;
        vault = root; env = config; provider = services;
    }

    public Db CreateDb() => new(new DbContextOptionsBuilder<Db>().UseSqlServer(isolatedConnection).Options);
    public IConfiguration Env => env;
    public string Vault => vault;
    public IServiceScope CreateScope() => provider.CreateScope();

    public static async Task<WorkerFixture> CreateAsync()
    {
        var source = Environment.GetEnvironmentVariable("DMS_JOB_TEST_SQL_CONNECTION");
        if (string.IsNullOrWhiteSpace(source)) throw new InvalidOperationException("Job SQL connection is required.");
        var builder = new SqlConnectionStringBuilder(source);
        var admin = builder.ConnectionString;
        var name = "DmsJobTests_" + Guid.NewGuid().ToString("N");
        await using (var connection = new SqlConnection(admin))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = $"CREATE DATABASE [{name}]";
            await command.ExecuteNonQueryAsync();
        }
        builder.InitialCatalog = name;
        var isolated = builder.ConnectionString;
        var root = Path.Combine(Path.GetTempPath(), "DmsJobTests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Vault"] = root,
                ["ASPNETCORE_ENVIRONMENT"] = "Development",
                ["EnableDemoAccounts"] = "true"
            }).Build();
            var host = new TestHostEnvironment();
            var options = new DbContextOptionsBuilder<Db>().UseSqlServer(isolated).Options;
            await using (var db = new Db(options))
            {
                await Setup.Install(db, config);
                await new DemoAccess(host, config).Seed(db);
            }
            var services = new ServiceCollection();
            services.AddSingleton<IHostEnvironment>(host);
            services.AddSingleton<IConfiguration>(config);
            services.AddSingleton(new DemoAccess(host, config));
            services.AddSingleton<IHubContext<Pulse>>(_ => null!);
            services.AddDbContext<Db>(o => o.UseSqlServer(isolated));
            services.AddScoped<Work>();
            var provider = services.BuildServiceProvider();
            return new WorkerFixture(name, admin, isolated, root, config, provider);
        }
        catch
        {
            await DeleteDatabaseAsync(admin, name);
            if (Directory.Exists(root)) Directory.Delete(root, true);
            throw;
        }
    }

    public async Task<bool> RunOneAsync()
    {
        var worker = new ReaderWorker(provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<ReaderWorker>.Instance);
        var method = typeof(ReaderWorker).GetMethod("Run", BindingFlags.Instance | BindingFlags.NonPublic)!;
        using var scope = provider.CreateScope();
        return await (Task<bool>)method.Invoke(worker, [scope.ServiceProvider.GetRequiredService<Work>(), CancellationToken.None])!;
    }

    public async Task PurgeAsync(int id)
    {
        var worker = new Retention(provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<Retention>.Instance);
        var method = typeof(Retention).GetMethod("Purge", BindingFlags.Instance | BindingFlags.NonPublic)!;
        await (Task)method.Invoke(worker, [id, CancellationToken.None])!;
    }

    public async ValueTask DisposeAsync()
    {
        await provider.DisposeAsync();
        await DeleteDatabaseAsync(adminConnection, databaseName);
        if (Directory.Exists(vault)) Directory.Delete(vault, true);
    }

    private static async Task DeleteDatabaseAsync(string connectionString, string name)
    {
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = $"IF DB_ID(N'{name}') IS NOT NULL BEGIN ALTER DATABASE [{name}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{name}]; END";
        await command.ExecuteNonQueryAsync();
    }
}

internal sealed class TestHostEnvironment : IHostEnvironment
{
    public string EnvironmentName { get; set; } = "Development";
    public string ApplicationName { get; set; } = "Dms.Api.Tests";
    public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
    public Microsoft.Extensions.FileProviders.IFileProvider ContentRootFileProvider { get; set; } =
        new Microsoft.Extensions.FileProviders.PhysicalFileProvider(AppContext.BaseDirectory);
}
