using System.IdentityModel.Tokens.Jwt;
using System.Text;
using Hangfire;
using Hangfire.MemoryStorage;
using Hangfire.Storage;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Infrastructure.Configuration;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;
using RecordRoom.Api.Infrastructure.Jobs;
using RecordRoom.Api.Infrastructure.Ocr;
using RecordRoom.Api.Infrastructure.RateLimiting;
using RecordRoom.Api.Infrastructure.Realtime;
using StackExchange.Redis;
using Microsoft.AspNetCore.Authorization;

const string realtimeHubPath = "/hubs/recordroom";
var builder = WebApplication.CreateBuilder(args);

// ---------------------------------------------------------------- configuration
// A .env file next to the app is the one-file deployment story: storage root,
// demo mode, OCR settings, the feature-edit lock — everything an operator
// should not need a redeploy for. Inserted ahead of the environment-variables
// source so a real env var (or the command line) still overrides the file.
var envFilePath = Environment.GetEnvironmentVariable("DOTNET_ENV_FILE")
                  ?? Path.Combine(builder.Environment.ContentRootPath, ".env");
var envSourceIndex = builder.Configuration.Sources.ToList().FindIndex(
    s => s is Microsoft.Extensions.Configuration.EnvironmentVariables.EnvironmentVariablesConfigurationSource);
if (envSourceIndex >= 0)
    builder.Configuration.Sources.Insert(envSourceIndex, new EnvFileConfigurationSource(envFilePath));
else
    builder.Configuration.AddEnvFile(envFilePath);

var connectionString = builder.Configuration.GetConnectionString("Default")
    ?? throw new InvalidOperationException("ConnectionStrings:Default is required.");

// Demo auth includes code previews and a fixed PIN. It is available only in an
// explicitly enabled Development demo, even if production config turns on the
// demo registry for another reason.
var demoMode = builder.Configuration.GetValue("App:DemoMode", false);
var demoAuth = DemoAuthOptions.ForEnvironment(builder.Environment.EnvironmentName, demoMode);
builder.Services.AddSingleton(demoAuth);
var bootstrapAdmin = builder.Environment.IsProduction()
    ? builder.Configuration.GetSection("BootstrapAdmin").Get<DatabaseSeeder.BootstrapAdminOptions>()
    : null;

builder.Services.AddDbContext<AppDbContext>(options =>
{
    // No EnableRetryOnFailure on purpose: the EF Core retrying execution strategy
    // cannot be combined with user-initiated transactions, and this API relies on
    // explicit transactions for issue/return and location writes. Transaction
    // correctness wins over transient-fault resilience.
    options.UseSqlServer(connectionString, sql =>
        sql.MigrationsAssembly(typeof(AppDbContext).Assembly.FullName));

    if (builder.Environment.IsDevelopment())
        options.EnableDetailedErrors().EnableSensitiveDataLogging();
});

// Bind through the options system so IOptions<JwtOptions> resolves for any service
// that asks for it, and keep a direct instance for startup validation.
builder.Services.Configure<JwtOptions>(builder.Configuration.GetSection("Jwt"));
var jwtOptions = builder.Configuration.GetSection("Jwt").Get<JwtOptions>() ?? new JwtOptions();
if (jwtOptions.SigningKey.Length < 32)
    throw new InvalidOperationException("Jwt:SigningKey must be at least 32 characters.");
builder.Services.AddSingleton(jwtOptions);

builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        // Read claims exactly as issued. Without this, JwtBearer rewrites "sub"
        // into ClaimTypes.NameIdentifier on the way in, and any code that looks
        // up "sub" silently gets null.
        options.MapInboundClaims = false;
        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidIssuer = jwtOptions.Issuer,
            ValidAudience = jwtOptions.Audience,
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtOptions.SigningKey)),
            ClockSkew = TimeSpan.FromSeconds(30),
            // Keep the raw claim names. Without this, JwtBearer rewrites "sub" to
            // ClaimTypes.NameIdentifier on the way in and the accessor has to guess.
            // Identity.Name should be the login, not the numeric id.
            NameClaimType = "preferred_username",
            // The API is the authorization boundary, so the role claim is trusted.
            RoleClaimType = System.Security.Claims.ClaimTypes.Role,
        };
        options.Events = new JwtBearerEvents
        {
            OnTokenValidated = async context =>
            {
                try
                {
                    var sessions = context.HttpContext.RequestServices
                        .GetRequiredService<ISessionStateValidator>();
                    if (!await sessions.IsCurrentAsync(
                            context.Principal, context.HttpContext.RequestAborted))
                        context.Fail("The session is no longer active.");
                }
                catch (Exception ex)
                {
                    // A database or session-store failure must never turn into an
                    // accepted bearer token. The exception message contains no token.
                    var logger = context.HttpContext.RequestServices
                        .GetRequiredService<ILoggerFactory>().CreateLogger("JwtSessionValidation");
                    logger.LogError(ex, "JWT session state check failed; request denied.");
                    context.Fail("The session could not be verified.");
                }
            },
            OnMessageReceived = context =>
            {
                // Browser WebSockets and EventSource cannot set the bearer header.
                // Only the hub transport endpoint can accept a token in the URL.
                if (context.Request.Path == realtimeHubPath &&
                    !context.Request.Headers.ContainsKey("Authorization"))
                {
                    var token = context.Request.Query["access_token"];
                    if (token.Count == 1)
                        context.Token = token[0];
                }
                return Task.CompletedTask;
            },
        };
    });

builder.Services.AddAuthorization();

var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
                     ?? ["http://localhost:5173"];
builder.Services.AddCors(options => options.AddDefaultPolicy(policy => policy
    .WithOrigins(allowedOrigins)
    .AllowAnyHeader()
    .AllowAnyMethod()
    .WithExposedHeaders(
        "Content-Disposition", "X-Report-Row-Count", "X-Report-Total-Row-Count", "X-Report-Truncated")
    // Required for the SignalR websocket fallback.
    .AllowCredentials()));

// ------------------------------------------------------------------ redis/cache
builder.Services.AddMemoryCache();
var redisConnection = builder.Configuration["Redis:ConnectionString"];

// One multiplexer, shared by the cache, the SignalR backplane and the rate
// limiter. Connecting once avoids three pools and three connection attempts.
// A null result is legitimate and means "no Redis": every consumer degrades.
builder.Services.AddSingleton<IConnectionMultiplexer?>(sp =>
{
    if (string.IsNullOrWhiteSpace(redisConnection)) return null;
    var log = sp.GetRequiredService<ILogger<Program>>();
    try
    {
        // abortConnect=false (set in the connection string on the VPS) means a
        // Redis that is down at boot does not throw: the multiplexer retries in
        // the background and the app starts degraded instead of not at all.
        var mux = ConnectionMultiplexer.Connect(redisConnection);
        log.LogInformation("Redis connected at {Redis}.", redisConnection);
        return mux;
    }
    catch (Exception ex)
    {
        // Only an unusable connection string lands here. Redis is optional, so this
        // must not prevent startup.
        log.LogWarning(ex, "Redis unavailable at {Redis}; running without it.", redisConnection);
        return null;
    }
});

builder.Services.AddSingleton<ICacheService>(sp =>
{
    var memory = sp.GetRequiredService<Microsoft.Extensions.Caching.Memory.IMemoryCache>();
    var log = sp.GetRequiredService<ILogger<Program>>();
    // GetService, not GetRequiredService: the registered factory legitimately
    // returns null when Redis is not configured, and resolving null must mean
    // "degrade to memory", not "throw on every request".
    var mux = sp.GetService<IConnectionMultiplexer>();

    if (mux is null)
    {
        log.LogInformation("No usable Redis connection; using the in-memory cache.");
        return new MemoryCacheService(memory);
    }

    return new RedisCacheService(mux, memory, sp.GetRequiredService<ILogger<RedisCacheService>>());
});

// ----------------------------------------------------------------------- hangfire
// In-memory storage by default so the app runs with no extra infrastructure.
// Set Hangfire:Storage=SqlServer to persist jobs in the same SQL Server.
var hangfireStorage = builder.Configuration["Hangfire:Storage"] ?? "InMemory";
if (builder.Environment.IsProduction()
    && !string.Equals(hangfireStorage, "SqlServer", StringComparison.OrdinalIgnoreCase))
    throw new InvalidOperationException(
        "Production requires Hangfire:Storage=SqlServer so queued OCR and other background jobs survive restarts.");
builder.Services.AddHangfire(config =>
{
    if (string.Equals(hangfireStorage, "SqlServer", StringComparison.OrdinalIgnoreCase))
        config.UseSqlServerStorage(connectionString);
    else
        config.UseMemoryStorage();
});

// Cron expressions are configuration, not code: a site may need the overdue
// sweep at a different cadence, and nobody should have to rebuild to change it.
var overdueCron = builder.Configuration["Hangfire:OverdueSweepCron"] ?? "*/15 * * * *";
var pruneCron = builder.Configuration["Hangfire:AuditRetentionCron"] ?? "30 2 * * *";

// Optional features (see FeatureFlags). A singleton that reads configuration on demand,
// so changing Features:BarcodeEnabled needs no restart where configuration reloads.
builder.Services.AddSingleton<IFeatureFlags, FeatureFlags>();
builder.Services.AddScoped<IFileRefs, FileRefs>();

// Scoped, not singleton: it stamps audit rows with the caller identity, which comes from IHttpContextAccessor.
builder.Services.AddScoped<IAuditWriter, AuditWriter>();
builder.Services.AddScoped<IDocumentAccessAudit, DocumentAccessAudit>();
builder.Services.AddScoped<ISessionStateValidator, SessionStateValidator>();
builder.Services.AddScoped<SessionRevocationHubFilter>();
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<ICurrentUserAccessor, CurrentUserAccessor>();
builder.Services.AddScoped<ILocationsService, LocationsService>();
builder.Services.AddScoped<IFilesService, FilesService>();
builder.Services.AddScoped<IRecordFileDocumentsService, RecordFileDocumentsService>();
builder.Services.AddScoped<IStudioPdfImportJobService, StudioPdfImportJobService>();
builder.Services.AddSingleton<IPrivateDocumentStore, PrivateDocumentStore>();
builder.Services.AddHostedService<PendingDocumentWriteCleanupService>();
builder.Services.AddScoped<IIssuesService, IssuesService>();
builder.Services.AddScoped<IFileScansService, FileScansService>();
builder.Services.AddScoped<IPdfCompressionService, PdfCompressionService>();
builder.Services.AddSingleton<RecordRoom.Api.Infrastructure.Imaging.IScanEnhancer, RecordRoom.Api.Infrastructure.Imaging.ScanEnhancer>();
builder.Services.AddSingleton<StudioPdfBuildConcurrencyGate>();
builder.Services.AddScoped<IScanStudioService, ScanStudioService>();
builder.Services.AddScoped<ICustodyService, CustodyService>();
builder.Services.AddScoped<IFeatureSettingsService, FeatureSettingsService>();
builder.Services.AddScoped<IPermissionService, PermissionService>();
builder.Services.AddScoped<RoleRealtimePermissionReconciler>();
builder.Services.AddScoped<IEmployeesService, EmployeesService>();
builder.Services.AddScoped<IUsersService, UsersService>();
builder.Services.AddScoped<IContentService, ContentService>();
builder.Services.AddScoped<IUploadsService, UploadsService>();
builder.Services.AddScoped<IBulkService, BulkService>();
builder.Services.AddScoped<IBarcodeService, BarcodeService>();
builder.Services.AddScoped<IReadService, ReadService>();
builder.Services.AddScoped<IDepartmentsService, DepartmentsService>();
builder.Services.AddSingleton<RecordRoom.Api.Infrastructure.Ocr.IOcrEngine, RecordRoom.Api.Infrastructure.Ocr.TesseractOcrEngine>();
builder.Services.AddSingleton<RecordRoom.Api.Infrastructure.Ocr.PaddleOcrEngine>();
builder.Services.AddScoped<RecordRoom.Api.Infrastructure.Ocr.IOcrEngineSelector, RecordRoom.Api.Infrastructure.Ocr.OcrEngineSelector>();
builder.Services.AddScoped<RecordRoom.Api.Infrastructure.Ocr.OcrTextExtractor>();
builder.Services.AddScoped<IOcrService, OcrService>();
builder.Services.AddScoped<IScanOcrJobService, ScanOcrJobService>();
builder.Services.AddScoped<IReportsService, ReportsService>();
builder.Services.AddScoped<RecordRoomJobs>();
builder.Services.AddScoped<ScanProcessingJobs>();
// The background worker: it dequeues both the recurring definitions below and
// the fire-and-forget jobs the request paths enqueue (the scan OCR pass after
// an upload), so it is registered unconditionally — EnableScheduling gates
// only the cron definitions, not enqueued work.
builder.Services.AddHangfireServer(options =>
{
    // Short polling so a fresh deployment does not idle until the next tick.
    options.SchedulePollingInterval = TimeSpan.FromSeconds(15);
});
builder.Services.AddSingleton<IRealtimePublisher, RealtimePublisher>();
builder.Services.AddSingleton<RealtimeSubscriptionRegistry>();
builder.Services.AddSingleton<SessionRevocationRelay>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SessionRevocationRelay>());
builder.Services.AddSingleton<RolePermissionInvalidationRelay>();
builder.Services.AddSingleton<IRolePermissionInvalidationPublisher>(sp =>
    sp.GetRequiredService<RolePermissionInvalidationRelay>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<RolePermissionInvalidationRelay>());
builder.Services.AddHttpContextAccessor();

// Permission policies (§3.7): [Authorize(Policy = "perm:...")] resolves against
// the editable matrix, so a revoked grant is enforced on the next request, not
// just hidden in the UI. The provider manufactures perm:* policies on demand;
// the handler consults the cached matrix per role.
builder.Services.AddSingleton<IAuthorizationPolicyProvider, PermissionPolicyProvider>();
builder.Services.AddScoped<IAuthorizationHandler, PermissionHandler>();
// Enums must serialize as strings: the frontend contract uses readable status
// values ("Issued", "Partially returned"), and numbers would make the client's
// StatusBadge fall through to its neutral default.
//
// Both option sets are needed. The controller actions return IResult, and
// Results.Ok(...) resolves to a minimal-API JsonHttpResult, which formats with
// HttpJsonOptions rather than MVC's JsonOptions. Configuring only one of the two
// leaves enums as integers on half the endpoints.
builder.Services.AddControllers()
    .AddJsonOptions(o => o.JsonSerializerOptions.Converters.Add(
        new System.Text.Json.Serialization.JsonStringEnumConverter()));

builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.Converters.Add(
    new System.Text.Json.Serialization.JsonStringEnumConverter()));
var signalR = builder.Services.AddSignalR();
signalR.AddHubOptions<RecordRoomHub>(options =>
    options.AddFilter(typeof(SessionRevocationHubFilter)));

// Redis backplane for SignalR. Without it, realtime events raised on one API
// node never reach a client connected to another, so a second node silently
// halves delivery.
//
// Registered only when a connection string is present: a deployment without
// Redis must keep working with node-local hub groups rather than throwing.
// This package builds its own multiplexer, so the backplane tolerates Redis
// being down independently of the shared one used by the cache and rate limiter.
if (!string.IsNullOrWhiteSpace(redisConnection))
{
    signalR.AddStackExchangeRedis(redisConnection, options =>
    {
        // Namespaced so the backplane's pub/sub channels cannot collide with the
        // other applications sharing this Redis instance.
        options.Configuration.ChannelPrefix = RedisChannel.Literal("recordroom:signalr:");
    });
}
builder.Services.AddEndpointsApiExplorer();

const string BearerScheme = "bearer";
// Fixed-window limits on the write endpoints, shared across nodes via Redis.
builder.Services.AddRecordRoomRateLimiting(builder.Configuration);

builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new OpenApiInfo { Title = AppInfo.ApiTitle, Version = "v1" });
    c.AddSecurityDefinition(BearerScheme, new OpenApiSecurityScheme
    {
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Paste the token returned by /api/auth/login.",
    });
    c.AddSecurityRequirement(_ => new OpenApiSecurityRequirement
    {
        [new OpenApiSecuritySchemeReference(BearerScheme, null)] = []
    });
});

var app = builder.Build();

// -------------------------------------------------------------- migrate + seed
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
    var logger = scope.ServiceProvider.GetRequiredService<ILogger<Program>>();

    // Where every uploaded scan, map and built deliverable PDF lives on disk.
    // The database stores only generated storage keys — never paths — so moving
    // this directory (set FileStorage__RootPath here or as an environment
    // variable) never touches the data.
    var documentStore = scope.ServiceProvider.GetRequiredService<IPrivateDocumentStore>();
    logger.LogInformation(
        "Document storage root: {Root} (override with FileStorage__RootPath; default App_Data/documents)",
        documentStore.RootPath);

    var startupStorageWritable = documentStore.ProbeWritable();
    var startupOcrAvailable = false;
    try
    {
        startupOcrAvailable = (await scope.ServiceProvider.GetRequiredService<IOcrEngineSelector>()
            .GetAsync()).Describe().Available;
    }
    catch
    {
        // Keep startup signals categorical; provider exceptions can include paths.
    }
    logger.LogInformation(
        "OCR dependencies at startup: storageWritable {StorageWritable}, engineAvailable {EngineAvailable}.",
        startupStorageWritable, startupOcrAvailable);

    if (app.Environment.IsProduction())
    {
        var configuredStorageRoot = app.Configuration["FileStorage:RootPath"];
        if (string.IsNullOrWhiteSpace(configuredStorageRoot) || !Path.IsPathRooted(configuredStorageRoot))
            throw new InvalidOperationException(
                "Production requires FileStorage:RootPath to be explicitly configured as an absolute persistent path.");
        if (IsSameOrInside(app.Environment.ContentRootPath, documentStore.RootPath))
            throw new InvalidOperationException(
                "Production document storage must be outside the API content root so deployments cannot erase documents.");
        if (!startupStorageWritable)
            throw new InvalidOperationException(
                "The configured production document storage is not writable by the API process.");
    }

    if (app.Configuration.GetValue("Database:MigrateOnStartup", true))
    {
        try
        {
            await db.Database.MigrateAsync();
            logger.LogInformation("Database migrations applied.");
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Database migration failed.");
            // In production, never let a live-looking API accept traffic against a
            // schema that could not be migrated. Staging and local runs keep the
            // degraded-start behavior so operators can inspect the failure.
            if (app.Environment.IsProduction()) throw;
        }
    }

    if (app.Configuration.GetValue("Database:SeedOnStartup", true))
    {
        try
        {
            // Demo mode controls registry fixtures. Demo accounts are separately
            // gated by Development-only DemoAuthOptions; no shared-password
            // accounts are created as a production startup side effect.
            var configuredDemoMode = app.Configuration.GetValue("App:DemoMode", false);
            await DatabaseSeeder.SeedAsync(
                db, logger, configuredDemoMode, demoAuth.Enabled, bootstrapAdmin, default);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Seeding failed.");
        }
    }

    // The Admin's feature-switch choices are rows; overlay them onto the
    // singleton so endpoint gating sees the live state from the first request.
    try
    {
        var flags = scope.ServiceProvider.GetRequiredService<IFeatureFlags>();
        var rows = await db.FeatureSettings.AsNoTracking()
            .ToDictionaryAsync(s => s.FeatureKey, s => s.Enabled);
        flags.Apply(rows);
    }
    catch (Exception ex)
    {
        logger.LogError(ex, "Could not load feature settings; configuration defaults apply.");
    }
}

if (app.Environment.IsDevelopment() || app.Configuration.GetValue("Swagger:Enabled", true))
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

// Ahead of authentication on purpose: the endpoints that matter for abuse are
// the anonymous credential ones, and a limit applied after auth would never see
// an unauthenticated attempt.
app.UseRecordRoomRateLimiting();

app.UseCors();
app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();
app.MapHub<RecordRoomHub>(realtimeHubPath, options => options.CloseOnAuthenticationExpiration = true)
    .RequireAuthorization();

app.Services.GetRequiredService<IBackgroundJobClient>().Enqueue<ScanProcessingJobs>(
    job => job.QueueUnprocessedDocumentsAsync(0, CancellationToken.None));
app.Services.GetRequiredService<IBackgroundJobClient>().Enqueue<ScanProcessingJobs>(
    job => job.RecoverAttachmentOcrJobsAsync(CancellationToken.None));
app.Services.GetRequiredService<IBackgroundJobClient>().Enqueue<ScanProcessingJobs>(
    job => job.RecoverScanOcrJobsAsync(CancellationToken.None));
app.Services.GetRequiredService<IBackgroundJobClient>().Enqueue<ScanProcessingJobs>(
    job => job.ReconcileStudioPdfImportJobsAsync(CancellationToken.None));

// ------------------------------------------------------------------ scheduling
// Guarded by configuration: a test run or a read-only replica should not start
// sweeping the registry behind the operator's back. The worker itself is
// registered with the services above (AddHangfireServer) so enqueued jobs run
// even when the cron definitions are off.
if (app.Configuration.GetValue("Hangfire:EnableScheduling", true))
{
    // IRecurringJobManager from DI, not the static RecurringJob helper: the
    // static API reads JobStorage.Current, which is only set once the service
    // provider has been built, so calling it here would throw at startup.
    var recurring = app.Services.GetRequiredService<IRecurringJobManager>();

    recurring.AddOrUpdate<RecordRoomJobs>(
        "mark-overdue-receipts",
        job => job.MarkOverdueReceiptsAsync(),
        overdueCron,
        new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });

    recurring.AddOrUpdate<RecordRoomJobs>(
        "prune-old-audit",
        job => job.PruneOldAuditAsync(),
        pruneCron,
        new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });

    recurring.AddOrUpdate<ScanProcessingJobs>(
        "reconcile-attachment-ocr-jobs",
        job => job.ReconcileAttachmentOcrJobsAsync(CancellationToken.None),
        Cron.Minutely(),
        new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });

    recurring.AddOrUpdate<ScanProcessingJobs>(
        "reconcile-scan-ocr-jobs",
        job => job.ReconcileScanOcrJobsAsync(CancellationToken.None),
        Cron.Minutely(),
        new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });

    recurring.AddOrUpdate<ScanProcessingJobs>(
        "reconcile-studio-pdf-import-jobs",
        job => job.ReconcileStudioPdfImportJobsAsync(CancellationToken.None),
        Cron.Minutely(),
        new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });

    app.Logger.LogInformation(
        "Hangfire recurring jobs scheduled: overdue receipts '{OverdueCron}', audit retention '{PruneCron}' (UTC).",
        overdueCron,
        pruneCron);
}
else
{
    app.Logger.LogInformation("Hangfire scheduling is disabled by configuration.");
}

app.MapGet("/api/health", async (
    AppDbContext db,
    ICacheService cache,
    IPrivateDocumentStore documentStore,
    IOcrEngineSelector ocrSelector,
    ILogger<Program> logger) =>
{
    var dbOk = true;
    var dbStatus = "Connected";
    try
    {
        dbOk = await db.Database.CanConnectAsync();
        if (!dbOk) dbStatus = "Unavailable";

        // Reachability is not the same as a usable schema. A migration that fails
        // on boot leaves the process alive and the port open, so without this the
        // deploy health check passes while every data endpoint returns 500.
        if (dbOk)
        {
            var pending = (await db.Database.GetPendingMigrationsAsync()).ToArray();
            if (pending.Length > 0)
            {
                dbOk = false;
                dbStatus = "Pending migrations";
            }
        }
    }
    catch (Exception ex)
    {
        dbOk = false;
        dbStatus = "Unavailable";
        logger.LogWarning(ex, "Readiness database probe failed.");
    }

    var storageOk = documentStore.ProbeWritable();
    var storageStatus = storageOk ? "Writable" : "Unavailable";

    var ocrOk = false;
    try
    {
        ocrOk = (await ocrSelector.GetAsync()).Describe().Available;
    }
    catch
    {
        logger.LogWarning("Readiness OCR probe failed with category engine_probe_failed.");
    }
    var ocrStatus = ocrOk ? "Available" : "Unavailable";

    var persistentHangfire = string.Equals(hangfireStorage, "SqlServer", StringComparison.OrdinalIgnoreCase);
    var workerConnected = false;
    if (persistentHangfire && dbOk)
    {
        try
        {
            workerConnected = JobStorage.Current.GetMonitoringApi().Servers().Count > 0;
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Readiness Hangfire worker probe failed.");
        }
    }
    var hangfireStatus = persistentHangfire
        ? workerConnected ? "Persistent worker connected" : "Persistent worker unavailable"
        : "In-memory (non-persistent)";

    // Redis is optional; it is reported separately and does not block core readiness.
    var redisOk = cache.IsDistributed && cache.IsReachable;
    var staleMinutes = Math.Clamp(app.Configuration.GetValue("Ocr:JobStaleMinutes", 15), 2, 1440);
    var staleBefore = DateTime.UtcNow.AddMinutes(-staleMinutes);
    int? stuckOcrJobs = null;
    if (dbOk)
    {
        try
        {
            var staleAttachmentJobs = await db.DocumentOcrJobs.AsNoTracking().CountAsync(job =>
                job.Status == "Running" && (job.HeartbeatAt == null || job.HeartbeatAt <= staleBefore));
            var staleScanJobs = await db.ScanOcrJobs.AsNoTracking().CountAsync(job =>
                job.Status == "Running" && (job.HeartbeatAt == null || job.HeartbeatAt <= staleBefore));
            stuckOcrJobs = staleAttachmentJobs + staleScanJobs;
        }
        catch
        {
            // Null means the metric could not be measured; it must not look like zero.
            logger.LogWarning("Readiness OCR job metric unavailable with category ocr_job_metric_unavailable.");
        }
    }
    var productionReady = dbOk && storageOk && persistentHangfire && workerConnected && ocrOk;
    var status = productionReady ? "Healthy" : "Degraded";
    var payload = new DeploymentHealthDto(status, dbStatus, redisOk, hangfireStatus, DateTime.UtcNow,
        storageStatus, ocrStatus, stuckOcrJobs);
    return Results.Json(payload, statusCode: status == "Healthy" || !app.Environment.IsProduction()
        ? StatusCodes.Status200OK
        : StatusCodes.Status503ServiceUnavailable);
}).WithTags("Health").AllowAnonymous();

app.Run();

static bool IsSameOrInside(string parentPath, string candidatePath)
{
    var parent = Path.GetFullPath(parentPath);
    var candidate = Path.GetFullPath(candidatePath);
    var relative = Path.GetRelativePath(parent, candidate);
    return relative == "."
        || (!Path.IsPathRooted(relative)
            && relative != ".."
            && !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
            && !relative.StartsWith(".." + Path.AltDirectorySeparatorChar, StringComparison.Ordinal));
}

public sealed record DeploymentHealthDto(
    string Status,
    string Database,
    bool Redis,
    string Hangfire,
    DateTime At,
    string Storage,
    string Ocr,
    int? StuckOcrJobs);

/// <summary>Exposed so the integration tests can boot the real pipeline.</summary>
public partial class Program;
