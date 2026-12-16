using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi;
using Scalar.AspNetCore;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.HttpOverrides;

LoadLocalEnvironment();
if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT")) &&
    string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("DOTNET_ENVIRONMENT")))
    Environment.SetEnvironmentVariable("ASPNETCORE_ENVIRONMENT", "Development");

var builder = WebApplication.CreateBuilder(args);
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownProxies.Add(System.Net.IPAddress.Loopback);
});
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Warning);
var cs = builder.Configuration.GetConnectionString("Dms") ?? @"Server=localhost;Database=FreshDms;Integrated Security=true;TrustServerCertificate=true";
builder.Services.AddDbContext<Db>(o => o.UseSqlServer(cs));
builder.Services.AddScoped<Work>();
builder.Services.AddSingleton<DemoAccess>();
builder.Services.AddSignalR();
var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
var allowAnyOrigin = builder.Configuration.GetValue<bool>("Cors:AllowAnyOrigin");
builder.Services.AddCors(options => options.AddPolicy("web", policy =>
{
    if (allowAnyOrigin)
        policy.SetIsOriginAllowed(_ => true).AllowAnyHeader().AllowAnyMethod().AllowCredentials();
    else if (allowedOrigins.Length > 0)
        policy.WithOrigins(allowedOrigins).AllowAnyHeader().AllowAnyMethod().AllowCredentials();
}));
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "local",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 30, Window = TimeSpan.FromMinutes(1) }));
});
var secret = builder.Configuration["SigningKey"] ?? "";
if (secret.Length < 40 && builder.Environment.IsDevelopment())
    secret = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48));
if (secret.Length < 40) throw new InvalidOperationException("Provision a random SigningKey of at least 40 characters outside Development.");
builder.Configuration["SigningKey"] = secret;
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidIssuer = "fresh",
        ValidAudience = "fresh-web",
        ValidateLifetime = true,
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret)),
        ClockSkew = TimeSpan.Zero
    };
});
builder.Services.AddAuthorization();
builder.Services.AddOpenApi(o => o.AddDocumentTransformer((doc, _, _) =>
{
    doc.Info.Title = "Record Room · DMS"; doc.Info.Description = "Bearer access token from /api/login or /api/refresh. Use X-Dms: 1 on writes. Supply the last read version for updates. All dates UTC.";
    doc.Components ??= new(); doc.Components.SecuritySchemes = new Dictionary<string, IOpenApiSecurityScheme>
    {
        ["Bearer"] = new OpenApiSecurityScheme { Type = SecuritySchemeType.Http, Scheme = "bearer", BearerFormat = "JWT" }
    };
    foreach (var path in doc.Paths) foreach (var op in path.Value.Operations!.Values)
    {
        if (path.Key is not ("/api/login" or "/api/refresh" or "/api/demo-accounts" or "/health"))
            op.Security = [new OpenApiSecurityRequirement { [new OpenApiSecuritySchemeReference("Bearer", doc)] = [] }];
        op.Responses ??= new();
        foreach (var (code, text) in new[] { ("400", "Invalid data"), ("401", "Sign in again"), ("403", "Permission denied"), ("404", "Unavailable"), ("409", "Stale revision or duplicate") })
            op.Responses.TryAdd(code, new OpenApiResponse { Description = text });
        if (!path.Value.Operations.TryGetValue(HttpMethod.Get, out var get) || op != get)
        {
            op.Parameters ??= []; op.Parameters.Add(new OpenApiParameter { Name = "X-Dms", In = ParameterLocation.Header, Required = true, Schema = new OpenApiSchema { Type = JsonSchemaType.String, Default = System.Text.Json.Nodes.JsonValue.Create("1") } });
        }
    }
    return Task.CompletedTask;
}));
builder.Services.AddHostedService<ReaderWorker>();
builder.Services.AddHostedService<Retention>();
var app = builder.Build();
app.UseForwardedHeaders();
if (OperatingSystem.IsWindows()) PdfSharp.Fonts.GlobalFontSettings.UseWindowsFontsUnderWindows = true;
if (args.Contains("--init"))
{
    await using var scope = app.Services.CreateAsyncScope();
    await Setup.Install(scope.ServiceProvider.GetRequiredService<Db>(), builder.Configuration);
    return;
}
if (args.Contains("--upgrade") || app.Environment.IsDevelopment())
{
    await using var scope = app.Services.CreateAsyncScope();
    await Setup.Upgrade(scope.ServiceProvider.GetRequiredService<Db>());
    if (args.Contains("--upgrade")) return;
}
var demo = app.Services.GetRequiredService<DemoAccess>();
if (demo.Enabled)
{
    await using var scope = app.Services.CreateAsyncScope();
    await demo.Seed(scope.ServiceProvider.GetRequiredService<Db>());
}
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.Use(async (ctx, next) =>
{
    if (!ctx.Request.IsHttps && !app.Environment.IsDevelopment()) { ctx.Response.StatusCode = 400; return; }
    ctx.Response.Headers.XContentTypeOptions = "nosniff";
    if (ctx.Request.Path.StartsWithSegments("/api")) ctx.Response.Headers.CacheControl = "private,no-store";
    await next();
});
app.UseDefaultFiles(); app.UseStaticFiles();
app.UseRouting();
app.UseCors("web");
app.Use(async (ctx, next) =>
{
    try { await next(); }
    finally
    {
        // Binding errors and throttled requests can terminate before the endpoint filter runs.
        if (ctx.Request.Path.StartsWithSegments("/api") && !ctx.Items.ContainsKey("audited") && ctx.Response.StatusCode >= 400)
        {
            var work = ctx.RequestServices.GetRequiredService<Work>();
            work.Method = ctx.Request.Method; work.Channel = "API"; work.Address = ctx.Connection.RemoteIpAddress?.ToString();
            work.Log("system.denied", ctx.Request.Path.Value!, ctx.Response.StatusCode, ctx.TraceIdentifier);
            await work.Db.SaveChangesAsync();
        }
    }
});
app.UseRateLimiter(); app.UseAuthentication(); app.UseAuthorization();
app.MapOpenApi();
app.MapScalarApiReference();
app.MapGet("/health", async (Db db) => await db.Database.CanConnectAsync() ? Results.Ok() : Results.StatusCode(503));
app.MapGet("/api/demo-accounts", async (DemoAccess access, Db db, HttpContext context) =>
    access.Enabled && access.AllowsFrom(context)
        ? Results.Ok(await access.Accounts(db))
        : Results.NotFound()).AllowAnonymous();
app.MapHub<Pulse>("/pulse").RequireAuthorization();
var api = app.MapGroup("/api").AddEndpointFilter(Work.Handle);
Identity.Map(api); Admin.Map(api); Activities.Map(api); Registry.Map(api); Retention.Map(api); Documents.Map(api); Studio.Map(api); Operations.Map(api); Physical.Map(api); Reports.Map(api);
app.MapFallbackToFile("index.html");
app.Run();

static void LoadLocalEnvironment()
{
    var currentDirectory = Directory.GetCurrentDirectory();
    var candidates = new[] { Path.Combine(currentDirectory, ".env"), Path.Combine(currentDirectory, "api", ".env") };
    var path = candidates.FirstOrDefault(File.Exists);
    if (path == null) return;

    foreach (var raw in File.ReadLines(path))
    {
        var line = raw.Trim();
        if (line.Length == 0 || line.StartsWith('#')) continue;
        var separator = line.IndexOf('=');
        if (separator < 1) continue;
        var key = line[..separator].Trim();
        if (key.Length == 0 || Environment.GetEnvironmentVariable(key) != null) continue;
        var value = line[(separator + 1)..].Trim();
        if (value.Length >= 2 && ((value[0] == '"' && value[^1] == '"') || (value[0] == '\'' && value[^1] == '\'')))
            value = value[1..^1];
        Environment.SetEnvironmentVariable(key, value);
    }
}

public class Pulse(Work work) : Hub
{
    public override async Task OnConnectedAsync()
    {
        try { await work.Connect(Context.User!, false); await base.OnConnectedAsync(); }
        catch { Context.Abort(); }
    }
}
public record Access(string Key, string? Flag);
public class Problem(string message, int status = 400) : Exception(message) { public int Status => status; }
public static class Rules
{
    public static DateTimeOffset Now => DateTimeOffset.UtcNow;
    public static JsonSerializerOptions Json => JsonSerializerOptions.Web;
    public static string Pack(object data) => JsonSerializer.Serialize(data, Json);
    public static void Check(bool valid, string message = "Invalid data", int code = 400) { if (!valid) throw new Problem(message, code); }
    public static T Found<T>(T? value) where T : class => value ?? throw new Problem("Unavailable", 404);
    public static void Match(Versioned row, int version) => Check(row.Version == version, "Changed by another user. Reload.", 409);
    public static RouteHandlerBuilder Gate(this RouteHandlerBuilder b, string key, string? flag = null) =>
        b.WithMetadata(new Access(key, flag)).WithTags(key.Split('.')[0]).WithDescription($"Requires {key}. {flag}").ProducesProblem(400);
    public static async Task<object> Paged<T>(IQueryable<T> q, int? page, int? take)
    {
        int n = Math.Clamp(take ?? 20, 1, 100), p = Math.Clamp(page ?? 1, 1, 10000000);
        return new { items = await q.Skip((p - 1) * n).Take(n).ToListAsync(), total = await q.CountAsync(), page = p, take = n };
    }
}
public class Work(Db db, IConfiguration env, IHubContext<Pulse> pulse, DemoAccess demo)
{
    public Db Db => db;
    public DemoAccess Demo => demo;
    public IConfiguration Env => env;
    public Config C = null!;
    public Staff User = null!;
    public LoginSession Session = null!;
    public int? Dept => User.Department;
    public bool Root => User.Role.BuiltIn == "root";
    public bool Can(string key) => User.Role.Grants.Any(x => x.Code == key);
    public void Need(bool allowed) => Check(allowed, "Permission denied", 403);
    public void Scope(int department) => Check(Dept == null || Dept == department, "Unavailable", 404);
    public IQueryable<Entry> Visible => db.Records.Where(x => !x.Deleted && (Dept == null || x.Department == Dept));
    public int? TargetDept;
    public Entry? Subject;
    public int? Edition;
    public string Method = "WORKER";
    public string Channel = "Worker";
    public string? Address;
    public string? Category;
    public string Detail = "";
    public string? EventName;
    public Action? AfterCommit;
    public Action? AfterRollback;
    public bool Forced => User.First || (C.ExpiryDays > 0 && User.Changed.AddDays(C.ExpiryDays) <= Now);
    public async Task<Entry> Record(int id)
    {
        var r = Found(await Visible.SingleOrDefaultAsync(x => x.Id == id)); TargetDept = r.Department; Subject = r; return r;
    }
    public async Task Connect(System.Security.Claims.ClaimsPrincipal principal, bool limited)
    {
        C ??= await db.Set<Config>().SingleAsync();
        Check(int.TryParse(principal.FindFirst("sid")?.Value, out var id), "Session expired", 401);
        Session = (await Sessions.SingleOrDefaultAsync(x => x.Id == id))!;
        Check(Session != null, "Session expired", 401); Validate();
        Need(limited || !Forced);
    }
    public IQueryable<LoginSession> Sessions => db.Set<LoginSession>().Include(x => x.Staff).ThenInclude(x => x.Role).ThenInclude(x => x.Grants);
    public void Validate()
    {
        User = Session.Staff;
        Check(Valid(), "Session expired", 401);
    }
    public bool Valid() => (Demo.Enabled || !DemoAccess.IsDemo(User)) && !Session.Revoked && User.Active && !User.Locked && (User.Until == null || User.Until <= Now) && User.Role.Active && Session.Revision == User.Version && Session.RoleVersion == User.Role.Version && Session.At.AddHours(C.SessionHours) > Now && Session.Seen.AddMinutes(C.IdleMinutes) > Now;
    public void Log(string action, string target, int result, string correlation, string? detail = null)
    {
        db.Logs.Add(new Audit
        {
            Category = Category ?? Activities.Category(action, target),
            RecordNumber = Subject?.Number,
            EntryId = Subject?.Id,
            Revision = Subject?.Revision,
            Edition = Edition,
            Method = Method,
            Channel = Channel,
            ClientAddress = Address,
            ActorId = User?.Id,
            Actor = User?.Name ?? "Anonymous",
            Role = User?.Role?.Name ?? "",
            Department = TargetDept ?? User?.Department,
            Action = action,
            Target = target,
            Result = result.ToString(),
            Correlation = correlation,
            Detail = detail ?? Detail
        });
    }
    public static async ValueTask<object?> Handle(EndpointFilterInvocationContext call, EndpointFilterDelegate next)
    {
        var ctx = call.HttpContext; var w = ctx.RequestServices.GetRequiredService<Work>(); var db = w.Db;
        ctx.Items["audited"] = true;
        var gate = Found(ctx.GetEndpoint()?.Metadata.GetMetadata<Access>());
        var req = ctx.Request; bool write = req.Method != "GET";
        string target = req.Path.Value!, action = Activities.Describe(req, gate);
        w.Method = req.Method; w.Channel = req.Headers["X-Dms-Client"] == "web" ? "Web" : "API";
        w.Address = ctx.Connection.RemoteIpAddress?.ToString();
        await using var tx = await db.Database.BeginTransactionAsync();
        try
        {
            w.C = await db.Set<Config>().SingleAsync();
            if (write) w.Need(req.Headers["X-Dms"] == "1");
            if (gate.Key != "public")
            {
                await w.Connect(ctx.User, gate.Key == "session");
                if (DemoAccess.IsDemo(w.User)) w.Need(w.Demo.AllowsFrom(ctx));
                Check(gate.Flag switch { "maps" => w.C.Maps, "physical" => w.C.Physical, "barcode" => w.C.Barcode, "delivery" => w.C.Delivery, _ => true }, "Unavailable", 404);
                w.Need(gate.Key is "session" or "signed" || w.Can(gate.Key));
            }
            var response = await next(call);
            var code = (response as IStatusCodeHttpResult)?.StatusCode ?? 200;
            w.Log(w.EventName ?? action, target, code, ctx.TraceIdentifier);
            await db.SaveChangesAsync(); await tx.CommitAsync();
            try { w.AfterCommit?.Invoke(); } catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
            if (write && code < 400 && gate.Key is not ("session" or "public" or "signed") && w.Channel != "Capture")
                await w.Notify();
            return response;
        }
        catch (Exception ex)
        {
            await tx.RollbackAsync(); db.ChangeTracker.Clear();
            try { w.AfterRollback?.Invoke(); } catch (IOException) { }
            var p = ex switch
            {
                Problem problem => problem,
                DbUpdateException => new Problem("Conflict. Reload and retry.", 409),
                FormatException or JsonException or ArgumentException => new Problem("Invalid data"),
                _ => new Problem("Operation failed", 500)
            };
            if (p.Status == 500) ctx.RequestServices.GetRequiredService<ILogger<Work>>().LogError("Request {Trace} failed: {Kind} {Location}", ctx.TraceIdentifier, ex.GetType().Name, ex.StackTrace);
            w.Log(w.EventName ?? action, target, p.Status, ctx.TraceIdentifier, p.Message);
            await db.SaveChangesAsync();
            return Results.Problem(statusCode: p.Status, detail: p.Message);
        }
    }
    public async Task Notify() { try { await pulse.Clients.All.SendAsync("invalidate"); } catch (Exception) { /* polling fallback */ } }
}
