using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Data;

namespace RecordRoom.Api.Tests;

public sealed class DemoAuthIsolationTests
{
    [Theory]
    [InlineData("Production", true, false)]
    [InlineData("Staging", true, false)]
    [InlineData("Development", false, false)]
    [InlineData("Development", true, true)]
    public void Demo_auth_requires_development_and_explicit_demo_mode(
        string environmentName, bool demoMode, bool expected) =>
        Assert.Equal(expected, DemoAuthOptions.ForEnvironment(environmentName, demoMode).Enabled);

    [Fact]
    public void Bootstrap_admin_is_one_time_and_requires_no_users_or_business_data()
    {
        var options = new DatabaseSeeder.BootstrapAdminOptions
        {
            UserName = "test-admin",
            DisplayName = "Test Administrator",
            Password = "fake-test-secret-9x",
        };

        Assert.True(options.CanBootstrap(noBusinessData: true, hasUsers: false, demoAuthEnabled: false));
        Assert.False(options.CanBootstrap(noBusinessData: false, hasUsers: false, demoAuthEnabled: false));
        Assert.False(options.CanBootstrap(noBusinessData: true, hasUsers: true, demoAuthEnabled: false));
        Assert.False(options.CanBootstrap(noBusinessData: true, hasUsers: false, demoAuthEnabled: true));
        var demoPasswordOptions = new DatabaseSeeder.BootstrapAdminOptions
        {
            UserName = "test-admin",
            DisplayName = "Test Administrator",
            Password = DatabaseSeeder.DemoPassword,
        };
        Assert.False(demoPasswordOptions.CanBootstrap(
            noBusinessData: true, hasUsers: false, demoAuthEnabled: false));
    }

    [Fact]
    public async Task Non_demo_auth_rejects_code_preview_and_demo_login_flows()
    {
        // These paths must fail before touching any database or cache. No real
        // credentials, users, or delivery services are involved in this test.
        var auth = new AuthService(
            null!,
            Options.Create(new JwtOptions { SigningKey = "test-signing-key-only-not-a-secret" }),
            DemoAuthOptions.ForEnvironment("Production", demoMode: true),
            null!,
            null!,
            null!,
            NullLogger<AuthService>.Instance);

        Assert.False((await auth.RequestOtpAsync(new OtpRequest("fake-user"), "", "")).IsSuccess);
        Assert.False((await auth.SignInWithOtpAsync(new OtpVerifyRequest("fake-user", "000000"), "", "")).IsSuccess);
        Assert.False((await auth.SignInWithPinAsync(new PinLoginRequest("fake-user", "0000"), "", "")).IsSuccess);
        Assert.False((await auth.RequestRecoveryAsync("fake-user")).IsSuccess);
        Assert.False((await auth.RecoverPasswordAsync(
            new PasswordResetRequest("fake-user", "000000", "fake-password-123"))).IsSuccess);
    }

    [Fact]
    public async Task Old_shared_demo_password_is_rejected_but_an_issued_password_still_works()
    {
        await using var connection = new SqliteConnection("DataSource=:memory:");
        await connection.OpenAsync();
        await using var db = new AppDbContext(
            new DbContextOptionsBuilder<AppDbContext>().UseSqlite(connection).Options);
        await db.Database.EnsureCreatedAsync();

        var (demoHash, demoSalt) = PasswordHasher.Create(DatabaseSeeder.DemoPassword);
        var (issuedHash, issuedSalt) = PasswordHasher.Create("fake-issued-secret-2026");
        db.Users.AddRange(
            new AppUser
            {
                UserName = "old-demo-user", DisplayName = "Old Demo User", Role = Role.Admin,
                Active = true, PasswordHash = demoHash, PasswordSalt = demoSalt,
            },
            new AppUser
            {
                UserName = "configured-user", DisplayName = "Configured User", Role = Role.Admin,
                Active = true, PasswordHash = issuedHash, PasswordSalt = issuedSalt,
            });
        await db.SaveChangesAsync();

        var auth = new AuthService(
            db,
            Options.Create(new JwtOptions { SigningKey = "test-only-signing-key-with-no-production-use" }),
            DemoAuthOptions.ForEnvironment("Production", demoMode: true),
            null!,
            new NoopAuditWriter(),
            new NoopPermissions(),
            NullLogger<AuthService>.Instance);

        var shared = await auth.SignInAsync(
            new LoginRequest("old-demo-user", DatabaseSeeder.DemoPassword), "", "");
        var configured = await auth.SignInAsync(
            new LoginRequest("configured-user", "fake-issued-secret-2026"), "", "");

        Assert.False(shared.IsSuccess);
        Assert.True(configured.IsSuccess);
    }

    private sealed class NoopAuditWriter : IAuditWriter
    {
        public Task LogAsync(AppDbContext db, AuditAction action, string entity, string entityId,
            string before, string after, string summary, CancellationToken ct = default) => Task.CompletedTask;

        public Task<MovementEvent> RecordMovementAsync(AppDbContext db, MovementKind kind, RecordFile file,
            string from, string to, string detail, long? issueReceiptId = null, CancellationToken ct = default) =>
            throw new NotSupportedException();

        public Task AnnounceAsync(string channel, string action, string? entityId, string summary) =>
            Task.CompletedTask;
    }

    private sealed class NoopPermissions : IPermissionService
    {
        public Task<string[]> VisibleForAsync(string role, CancellationToken ct = default) =>
            Task.FromResult(Array.Empty<string>());

        public Task<bool> HasAsync(string role, string permission, CancellationToken ct = default) =>
            throw new NotSupportedException();
        public Task<string[]> ForRoleAsync(string role, CancellationToken ct = default) =>
            throw new NotSupportedException();
        public Task<PermissionMatrixDto> MatrixAsync(CancellationToken ct = default) =>
            throw new NotSupportedException();
        public Task<Result<PermissionMatrixDto>> GrantAsync(string role, string permission,
            PermissionGrantInput input, CancellationToken ct = default) => throw new NotSupportedException();
    }
}
