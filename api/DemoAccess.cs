using System.Net;

public sealed class DemoAccess(IHostEnvironment host, IConfiguration config)
{
    public record Account(string Login, string Password, string Role, string Name, string BuiltIn);
    public record Shortcut(string Login, string Password, string Role);

    static readonly Account[] Defaults =
    [
        new("demo-superadmin", "SuperAdmin@123", "Super Admin", "Demo Super Admin", "root"),
        new("demo-admin", "Admin@123", "Administrator", "Demo Administrator", "admin"),
        new("maker", "Maker@123", "Data Entry Operator", "Demo Maker", "maker"),
        new("reviewer", "Reviewer@123", "Verifier", "Demo Verifier", "checker"),
        new("uploader", "Uploader@123", "Upload Operator", "Demo Upload Operator", "delivery"),
        new("viewer", "Viewer@123", "Viewer", "Demo Viewer", "viewer"),
        new("auditor", "Auditor@123", "Auditor", "Demo Auditor", "audit")
    ];
    const string Marker = "demo:";
    readonly Dictionary<string, string> defaultHashes = new(StringComparer.OrdinalIgnoreCase);

    public bool Enabled => config.GetValue("EnableDemoAccounts", host.IsDevelopment());
    public static bool IsDemo(Staff user) => user.Hash.StartsWith(Marker, StringComparison.Ordinal);
    public static string Mark(string hash) => Marker + hash;
    public static string Unmark(string hash) => hash.StartsWith(Marker, StringComparison.Ordinal) ? hash[Marker.Length..] : hash;
    public static bool Local(HttpContext context) =>
        context.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4() : ip)
        && (context.Request.Host.Host == "localhost" || IPAddress.TryParse(context.Request.Host.Host.Trim('[', ']'), out var address) && IPAddress.IsLoopback(address));
    public bool AllowsFrom(HttpContext context) => Local(context) || config.GetValue<bool>("EnableRemoteDemoAccounts");

    public bool Allows(Staff user, string password, HttpContext context)
    {
        var demoLogin = Defaults.Any(a => string.Equals(a.Login, user.Login, StringComparison.OrdinalIgnoreCase) && a.Password == password);
        return !(IsDemo(user) || demoLogin) || (Enabled && AllowsFrom(context));
    }

    public async Task<Shortcut[]> Accounts(Db db)
    {
        var logins = defaultHashes.Keys.ToArray();
        var users = await db.Users.AsNoTracking().Where(u => logins.Contains(u.Login) && u.Active && !u.Locked &&
            (u.Until == null || u.Until <= Now) && u.Role.Active)
            .Select(u => new { u.Login, u.Hash, u.First, u.Role.BuiltIn, Role = u.Role.Name }).ToArrayAsync();
        return Defaults.Select(a => (a, user: users.FirstOrDefault(u => u.Login.Equals(a.Login, StringComparison.OrdinalIgnoreCase))))
            .Where(pair => pair.user is { First: false } user && user.BuiltIn == pair.a.BuiltIn &&
                defaultHashes.TryGetValue(user.Login, out var hash) && hash == user.Hash)
            .Select(pair => new Shortcut(pair.user!.Login, pair.a.Password, pair.user.Role)).ToArray();
    }

    public async Task Seed(Db db)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        var roles = await db.Set<Role>().Where(r => r.BuiltIn != null).ToDictionaryAsync(r => r.BuiltIn!);
        var ready = new Dictionary<string, Staff>();
        foreach (var account in Defaults)
        {
            if (!roles.TryGetValue(account.BuiltIn, out var role)) continue;
            var user = await db.Users.SingleOrDefaultAsync(u => u.Login == account.Login);
            if (user == null)
            {
                user = new Staff
                {
                    Name = account.Name, Login = account.Login, Role = role,
                    Hash = Mark(Identity.Hash(account.Password)), First = false
                };
                db.Users.Add(user);
            }
            else
            {
                if (user.RoleId != role.Id || (!IsDemo(user) && user.Name != account.Name)) continue;
                if (!Identity.Verify(account.Password, user.Hash))
                {
                    if (IsDemo(user)) ready[account.BuiltIn] = user;
                    continue;
                }
                // Adopt default-password accounts created by the previous development seeder.
                if (!IsDemo(user) || user.First)
                {
                    user.Hash = Mark(Unmark(user.Hash));
                    user.First = false;
                    user.Version++;
                }
            }
            defaultHashes[user.Login] = user.Hash;
            ready[account.BuiltIn] = user;
        }
        await db.SaveChangesAsync();
        if (ready.TryGetValue("maker", out var maker) && ready.TryGetValue("checker", out var reviewer) &&
            ready.TryGetValue("delivery", out var uploader))
            await DemoRecords.Seed(db, config, maker, reviewer, uploader);
        await transaction.CommitAsync();
    }
}
