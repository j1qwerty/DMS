using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.IdentityModel.Tokens;

public static class Identity
{
    public record Credentials(string Login, string Password);
    public record ChangePassword(string Current, string Password);
    public static void Map(RouteGroupBuilder api)
    {
        api.MapPost("/login", Login).Gate("public").RequireRateLimiting("auth").WithSummary("Start a session and issue an access token");
        api.MapPost("/refresh", Refresh).Gate("public").RequireRateLimiting("auth").WithSummary("Rotate the HttpOnly session cookie once");
        api.MapPost("/logout", (Work w, HttpResponse response) =>
        {
            w.Session.Revoked = true; w.Session.Version++; response.Cookies.Delete("fresh", Cookie(response.HttpContext)); return Results.NoContent();
        }).Gate("session");
        api.MapPost("/activity", (Work w) => { w.Session.Seen = Now; return Results.NoContent(); }).Gate("signed");
        api.MapGet("/me", (Work w) => Profile(w)).Gate("session");
        api.MapPost("/password", (Work w, ChangePassword body, HttpResponse response) =>
        {
            Check(Verify(body.Current, w.User.Hash), "Current password is incorrect");
            Reset(w.C, w.User, body.Password, false); response.Cookies.Delete("fresh", Cookie(response.HttpContext));
            return Results.NoContent();
        }).Gate("session").RequireRateLimiting("auth");
    }
    static byte[] Derive(string p, byte[] salt) => Rfc2898DeriveBytes.Pbkdf2(p, salt, 600000, HashAlgorithmName.SHA256, 32);
    public static string Hash(string p)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        return Convert.ToBase64String(salt.Concat(Derive(p, salt)).ToArray());
    }
    internal static bool Verify(string p, string hash)
    {
        var data = Convert.FromBase64String(DemoAccess.Unmark(hash));
        return p.Length <= 256 && CryptographicOperations.FixedTimeEquals(data[16..], Derive(p, data[..16]));
    }
    public static void Policy(Config c, string p)
    {
        Check(!string.IsNullOrWhiteSpace(p) && p.Length >= c.MinLength && p.Length <= 256, "Password length does not meet policy");
        Check(!c.Complex || p.Any(char.IsLower) && p.Any(char.IsUpper) && p.Any(char.IsDigit) && p.Any(x => !char.IsLetterOrDigit(x)), "Use uppercase, lowercase, a digit and a symbol");
    }
    public static void Reset(Config c, Staff u, string p, bool first)
    {
        Policy(c, p);
        Check(!u.History.Prepend(u.Hash).Take(c.History + 1).Any(h => Verify(p, h)), "Choose a new password");
        u.History = u.History.Prepend(u.Hash).Take(c.History).ToList();
        u.Hash = DemoAccess.IsDemo(u) ? DemoAccess.Mark(Hash(p)) : Hash(p); u.First = first; u.Changed = Now; u.Version++; u.Failures = 0; u.Until = null;
    }
    static IResult Deny() => Results.Problem(statusCode: 401, detail: "Sign in again or contact your administrator");
    static async Task<IResult> Login(Work w, Credentials body, HttpContext ctx)
    {
        var u = await w.Db.Users.Include(x => x.Role).ThenInclude(x => x.Grants).SingleOrDefaultAsync(x => x.Login == (body.Login ?? "").Trim());
        if (u == null) { _ = Hash("unknown"); return Deny(); }
        w.User = u;
        if (!w.Demo.Allows(u, body.Password, ctx)) return Deny();
        if (!u.Active || u.Locked || !u.Role.Active || u.Until > Now) return Deny();
        if (string.IsNullOrEmpty(body.Password) || !Verify(body.Password, u.Hash))
        {
            if (++u.Failures >= w.C.FailLimit) { u.Version++; u.Until = Now.AddMinutes(w.C.LockMinutes); u.Failures = 0; w.Detail = "Temporary lock"; w.Log("session.lock", "/api/login", 403, ctx.TraceIdentifier); }
            return Deny();
        }
        if (u.Failures > 0 || u.Until != null) { u.Failures = 0; u.Until = null; }
        w.Session = new LoginSession { Staff = u, Revision = u.Version, RoleVersion = u.Role.Version };
        w.Db.Add(w.Session); await w.Db.SaveChangesAsync();
        return Issue(w, ctx);
    }
    static string Digest(string raw) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)));
    static async Task<IResult> Refresh(Work w, HttpContext ctx)
    {
        var raw = ctx.Request.Cookies["fresh"]; if (string.IsNullOrEmpty(raw)) return Deny();
        var digest = Digest(raw);
        var token = await w.Db.Set<Rotation>().SingleOrDefaultAsync(x => x.Digest == digest);
        if (token == null) return Deny();
        w.Session = await w.Sessions.SingleAsync(x => x.Id == token.SessionId);
        w.User = w.Session.Staff;
        if (token.Spent || !w.Valid() || (DemoAccess.IsDemo(w.User) && !w.Demo.AllowsFrom(ctx)))
        {
            w.Session.Revoked = true; w.EventName = token.Spent ? "session.replay" : "session.expired"; w.Detail = token.Spent ? "Refresh reuse" : "Expired session"; return Deny();
        }
        token.Spent = true; w.Session.Version++;
        return Issue(w, ctx);
    }
    static CookieOptions Cookie(HttpContext ctx)
    {
        var development = ctx.RequestServices.GetRequiredService<IHostEnvironment>().IsDevelopment();
        return new CookieOptions
        {
            HttpOnly = true,
            SameSite = development ? SameSiteMode.Strict : SameSiteMode.None,
            Secure = ctx.Request.IsHttps || !development,
            Path = "/api"
        };
    }
    static IResult Issue(Work w, HttpContext ctx)
    {
        var raw = Convert.ToHexString(RandomNumberGenerator.GetBytes(48));
        w.Db.Add(new Rotation { Digest = Digest(raw), Session = w.Session });
        var cookie = Cookie(ctx); cookie.Expires = w.Session.At.AddHours(w.C.SessionHours);
        ctx.Response.Cookies.Append("fresh", raw, cookie);
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(w.Env["SigningKey"]!));
        var token = new JwtSecurityToken("fresh", "fresh-web", [new Claim("sid", w.Session.Id.ToString())],
            expires: Now.AddMinutes(w.C.JwtMinutes).UtcDateTime, signingCredentials: new SigningCredentials(key, SecurityAlgorithms.HmacSha256));
        return Results.Ok(new { token = new JwtSecurityTokenHandler().WriteToken(token), profile = Profile(w) });
    }
    static object Profile(Work w) => new
    {
        w.User.Id,
        w.User.Name,
        w.User.Login,
        w.User.Department,
        role = w.User.Role.Name,
        w.Forced,
        w.C.MinLength,
        w.C.Complex,
        w.C.IdleMinutes,
        w.C.Language,
        w.C.MaxBytes,
        w.C.RetentionDays,
        w.C.Types,
        w.Session.Seen,
        flags = new { w.C.Physical, w.C.Barcode, w.C.Maps, w.C.Delivery },
        rights = w.Forced ? [] : w.User.Role.Grants.Where(g => w.C.Barcode || !g.Code.StartsWith("barcode.")).Select(x => x.Code).ToArray()
    };
}
