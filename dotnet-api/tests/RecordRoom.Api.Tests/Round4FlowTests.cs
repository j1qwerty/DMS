using Hangfire;
using Hangfire.MemoryStorage;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;
using RecordRoom.Api.Api.Controllers;
using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;
using RecordRoom.Api.Infrastructure.Imaging;
using RecordRoom.Api.Infrastructure.Jobs;
using RecordRoom.Api.Infrastructure.Ocr;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Tests;

/// <summary>
/// Round-4 flow tests: the real service classes against a real SQLite database
/// (in memory) and a real on-disk document store, asserting both the database
/// rows and the stored files after each step. SQLite is a test provider;
/// production runs SQL Server and is covered over HTTP by scripts/test-api.ps1.
///
/// Flows: file registration + edit (relocation), the custody chain (intake →
/// reconcile → returns → sign-off), issue → return with movements, and the
/// digitization pipeline (page upload → review → deliverable build → review of
/// the built PDF, with history kept).
/// </summary>
public sealed class Round4FlowTests
{
    // A real 1×1 PNG. The document store checks magic signatures, so test
    // uploads must be genuine files; QuestPDF also needs decodable images to
    // compose the deliverable.
    private static readonly byte[] Png =
        Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");

    private const string ActorName = "Flow Supervisor";
    private const string ActorUserName = "flowsup";

    // ------------------------------------------------------------ test harness

    private sealed class FakeUser(string displayName, string userName, string role)
        : ICurrentUserAccessor
    {
        public CurrentUser? User => new(7, userName, displayName, role, "EMP-007");
        public string UserName => userName;
        public string Role => role;
        public string Ip => "127.0.0.1";
        public bool IsInRole(Domain.Role role) => Role == role.ToString();
    }

    private sealed class NoopRealtime : IRealtimePublisher
    {
        public Task PublishAsync(string channel, string action, string? entityId, string summary, string actor) =>
            Task.CompletedTask;
    }

    private sealed class TestEngine : IOcrEngine, IOcrEngineSelector
    {
        public int Calls { get; private set; }
        public bool Fail { get; set; }
        public byte[]? LastInput { get; private set; }
        public Func<Task>? BeforeRun { get; set; }
        public string Name => OcrEngineNames.Paddle;
        public string Languages => "hin+eng";
        public bool IsAvailable => true;
        public OcrEngineStatus Describe() => new(true, true, null, [], "Test engine.");
        public Task<IOcrEngine> GetAsync(CancellationToken ct = default) => Task.FromResult<IOcrEngine>(this);

        public async Task<string?> RunAsync(byte[] imageBytes, CancellationToken ct = default)
        {
            Calls++;
            LastInput = imageBytes;
            if (BeforeRun is not null) await BeforeRun();
            if (Fail) throw new OcrEngineException("Test recognition failure.");
            return "भारत Audit Report";
        }
    }

    private sealed class FakeOcr : IOcrService
    {
        public const string Text = "Flow test OCR text, plain ASCII so every machine can shape it";

        public Task<OcrExtraction> ExtractAsync(string storageKey, string contentType, CancellationToken ct = default) =>
            Task.FromResult(new OcrExtraction(Text, "fake-engine"));

        public Task<Result<ScanOcrDto>> RunAsync(long scanId, CancellationToken ct = default) =>
            Task.FromResult(Result<ScanOcrDto>.Fail("not used in flow tests"));
    }

    private sealed class CallbackOcr(Func<Task> callback) : IOcrService
    {
        public async Task<OcrExtraction> ExtractAsync(string storageKey, string contentType, CancellationToken ct = default)
        {
            await callback();
            return new OcrExtraction(FakeOcr.Text, "fake-engine");
        }

        public Task<Result<ScanOcrDto>> RunAsync(long scanId, CancellationToken ct = default) =>
            Task.FromResult(Result<ScanOcrDto>.Fail("not used in flow tests"));
    }

    /// <summary>Hindi OCR text: exercises the glyph-fallback path on machines without Devanagari fonts.</summary>
    private sealed class HindiOcr : IOcrService
    {
        public const string Text = "हिंदी ओसीआर पाठ";

        public Task<OcrExtraction> ExtractAsync(string storageKey, string contentType, CancellationToken ct = default) =>
            Task.FromResult(new OcrExtraction(Text, "hindi-fake"));

        public Task<Result<ScanOcrDto>> RunAsync(long scanId, CancellationToken ct = default) =>
            Task.FromResult(Result<ScanOcrDto>.Fail("not used in flow tests"));
    }

    private sealed class FakeEnhancer : IScanEnhancer
    {
        public IReadOnlyCollection<string> Operations => ["deskew", "despeckle", "binarize", "crop", "contrast"];

        public Task<Result<(byte[] Bytes, string Label)>> EnhanceAsync(
            byte[] source, string contentType, string operation, int? pageIndex,
            int degrees = 90, CancellationToken ct = default) =>
            Task.FromResult(Result<(byte[], string)>.Ok((source, $"{operation} (test)")));
    }

    private sealed class OutputEnhancer(byte[] output) : IScanEnhancer
    {
        public IReadOnlyCollection<string> Operations => ["deskew"];

        public Task<Result<(byte[] Bytes, string Label)>> EnhanceAsync(
            byte[] source, string contentType, string operation, int? pageIndex,
            int degrees = 90, CancellationToken ct = default) =>
            Task.FromResult(Result<(byte[], string)>.Ok((output, "processed test copy")));
    }

    private sealed class NonSeekableDocumentStore(
        IPrivateDocumentStore inner, long maxUploadBytes, byte[] content) : IPrivateDocumentStore
    {
        public long MaxUploadBytes => maxUploadBytes;
        public string RootPath => inner.RootPath;
        public bool ProbeWritable() => inner.ProbeWritable();
        public int CleanupAbandonedPendingWrites() => inner.CleanupAbandonedPendingWrites();
        public Task<Result<StoredDocument>> SaveAsync(IFormFile? upload, CancellationToken ct = default) =>
            inner.SaveAsync(upload, ct);
        public Task<Result<StoredDocument>> SaveBytesAsync(
            byte[] bytes, string fileName, string contentType, CancellationToken ct = default) =>
            inner.SaveBytesAsync(bytes, fileName, contentType, ct);
        public Task<Result<StoredDocument>> SaveImportedPdfPageAsync(
            Guid jobId, int pageIndex, byte[] bytes, string fileName, CancellationToken ct = default) =>
            inner.SaveImportedPdfPageAsync(jobId, pageIndex, bytes, fileName, ct);
        public Task<Stream?> OpenReadAsync(string storageKey, CancellationToken ct = default) =>
            Task.FromResult<Stream?>(new NonSeekableStream(content));
        public Task DeleteAsync(string storageKey, CancellationToken ct = default) => inner.DeleteAsync(storageKey, ct);
        public Task<string?> ReadOcrAsync(string storageKey, CancellationToken ct = default) =>
            inner.ReadOcrAsync(storageKey, ct);
        public Task SaveOcrAsync(string storageKey, string ocrJson, CancellationToken ct = default) =>
            inner.SaveOcrAsync(storageKey, ocrJson, ct);
    }

    private sealed class NonSeekableStream(byte[] content) : MemoryStream(content, writable: false)
    {
        public override bool CanSeek => false;
        public override long Length => throw new NotSupportedException();
        public override long Position
        {
            get => throw new NotSupportedException();
            set => throw new NotSupportedException();
        }
        public override long Seek(long offset, SeekOrigin loc) => throw new NotSupportedException();
    }

    private sealed class TestEnvironment(string contentRoot) : IHostEnvironment
    {
        public string ApplicationName { get; set; } = "RecordRoom.Api.Tests";
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = contentRoot;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    /// <summary>Writes service logs to the console so test failures show their cause.</summary>
    private sealed class ConsoleLogger<T> : ILogger<T>
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => logLevel >= LogLevel.Warning;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) =>
            Console.Error.WriteLine($"[{typeof(T).Name}] {formatter(state, exception)} {exception}");
    }

    private sealed class Harness : IDisposable
    {
        public SqliteConnection Connection { get; } = new("DataSource=:memory:");
        public AppDbContext Db { get; }
        public string StoreRoot { get; } =
            Path.Combine(Path.GetTempPath(), "rr-flow-" + Guid.NewGuid().ToString("N"));
        public ICurrentUserAccessor User { get; } = new FakeUser(ActorName, ActorUserName, "Supervisor");
        public IFilesService Files { get; }
        public IIssuesService Issues { get; }
        public ICustodyService Custody { get; }
        public IFileScansService Scans { get; }
        public IScanStudioService Studio { get; }
        public IPrivateDocumentStore DocumentStore { get; }
        public IFeatureSettingsService Settings { get; }
        public IRecordFileDocumentsService Documents { get; }
        public IOcrService ManualOcr { get; }
        public ScanProcessingJobs Jobs { get; }

        /// <summary>
        /// Plays the Hangfire worker in tests: ScanProcessingJobs resolves
        /// everything it needs from this provider.
        /// </summary>
        private readonly ServiceProvider _provider;

        public Harness(
            IOcrService? ocr = null,
            TestEngine? engine = null,
            IScanEnhancer? enhancer = null,
            Func<IPrivateDocumentStore, IPrivateDocumentStore>? studioStore = null)
        {
            Connection.Open();
            var options = new DbContextOptionsBuilder<AppDbContext>()
                .UseSqlite(Connection)
                .Options;
            Db = new AppDbContext(options);
            Db.Database.EnsureCreated();

            var configuration = new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["FileStorage:RootPath"] = StoreRoot,
                    ["Ocr:Enabled"] = "true",
                    // No SQL Server here: the LIKE search path keeps the probe
                    // from touching sys.fulltext_indexes.
                    ["Search:UseFullText"] = "false",
                })
                .Build();

            var audit = new AuditWriter(User, new NoopRealtime(), new MemoryCacheService(new MemoryCache(
                new MemoryCacheOptions())));
            var store = new PrivateDocumentStore(configuration, new TestEnvironment(StoreRoot), NullLogger<PrivateDocumentStore>.Instance);
            DocumentStore = store;
            var flags = new FeatureFlags(configuration);
            var fileRefs = new FileRefs(Db, flags);
            var extractor = new OcrTextExtractor(engine ?? new TestEngine(), configuration,
                NullLogger<OcrTextExtractor>.Instance);
            Settings = new FeatureSettingsService(Db, audit, User, flags, new FeatureFlagSnapshotGate());
            ManualOcr = new OcrService(Db, audit, User, store, extractor);
            var backgroundJobs = new BackgroundJobClient(new MemoryStorage());
            Documents = new RecordFileDocumentsService(Db, store, audit, User,
                NullLogger<RecordFileDocumentsService>.Instance, backgroundJobs);

            // The scan pipeline OCRs in the background: uploads enqueue through
            // a real job client (memory storage, no worker) and the tests call
            // ProcessBackgroundScansAsync to play the worker. The provider
            // carries exactly what ScanProcessingJobs resolves from its scope.
            _provider = new ServiceCollection()
                .AddSingleton<AppDbContext>(Db)
                .AddSingleton<IOcrService>(ocr ?? new FakeOcr())
                .AddSingleton<IAuditWriter>(audit)
                .AddSingleton<IPrivateDocumentStore>(store)
                .AddSingleton(extractor)
                .AddSingleton<IConfiguration>(configuration)
                .BuildServiceProvider();
            Jobs = new ScanProcessingJobs(_provider, NullLogger<ScanProcessingJobs>.Instance);

            Files = new FilesService(Db, audit, User, flags, configuration,
                NullLogger<FilesService>.Instance);
            Issues = new IssuesService(Db, audit, User, fileRefs);
            Custody = new CustodyService(Db, audit, User);
            Scans = new FileScansService(Db, audit, User, store, fileRefs, configuration,
                NullLogger<FileScansService>.Instance, backgroundJobs);
            Studio = new ScanStudioService(Db, audit, User, studioStore?.Invoke(store) ?? store,
                enhancer ?? new FakeEnhancer(), fileRefs,
                new StudioPdfBuildConcurrencyGate(), new ConsoleLogger<ScanStudioService>());
        }

        public void Dispose()
        {
            _provider.Dispose();
            Db.Dispose();
            Connection.Dispose();
            try { Directory.Delete(StoreRoot, recursive: true); } catch { /* temp cleanup is best-effort */ }
        }

        /// <summary>
        /// Runs the background OCR pass for every page still marked
        /// "Processing" — the test stand-in for the Hangfire worker picking up
        /// the jobs the upload enqueued.
        /// </summary>
        public async Task ProcessBackgroundScansAsync()
        {
            var jobs = new ScanProcessingJobs(_provider, NullLogger<ScanProcessingJobs>.Instance);
            var pending = await Db.ScanPages
                .Where(p => p.Status == PageStatus.Processing)
                .ToListAsync();
            foreach (var page in pending)
                await jobs.ExtractOcrAsync(page.Id);
        }

        /// <summary>A room → section → almirah → shelf chain, as the location designer would write it.</summary>
        public async Task<int> SeedShelfAsync(string code = "S-1")
        {
            var room = new Room { Code = "R-1", Name = "Records room", Capacity = 100 };
            Db.Rooms.Add(room);
            await Db.SaveChangesAsync();
            var section = new Section { RoomId = room.Id, Code = "SEC-1", Name = "Main" };
            Db.Sections.Add(section);
            await Db.SaveChangesAsync();
            var unit = new StorageUnit
            {
                RoomId = room.Id, SectionId = section.Id, Barcode = "AL-0001", Code = "A-1", Name = "Almirah 1",
            };
            Db.StorageUnits.Add(unit);
            await Db.SaveChangesAsync();
            var shelf = new Shelf { StorageUnitId = unit.Id, Barcode = "SH-0001", Code = code, Name = code, Capacity = 10 };
            Db.Shelves.Add(shelf);
            await Db.SaveChangesAsync();
            return shelf.Id;
        }

        public async Task<RecordFile> CreateFileAsync(string barcode, int? shelfId = null)
        {
            var result = await Files.CreateAsync(new FileCreateInput(
                FileBarcode: barcode,
                Subject: $"Subject of {barcode}",
                Department: "Revenue",
                Year: 2026,
                FileType: "File",
                ShelfId: shelfId,
                Position: 1,
                Pincode: "",
                Area: "",
                PropertyNo: "",
                PropertyArea: "",
                Dealer: "",
                CodalLife: "25 years",
                Description: "Created by the round-4 flow tests."));
            Assert.True(result.IsSuccess, $"file create failed: {string.Join("; ", result.Errors.Select(e => e.Message))}");
            var row = await Db.Files.FirstAsync(f => f.Barcode == barcode);
            return row;
        }

    }

    private static IFormFile PngFile(string name) =>
        new FormFile(new MemoryStream(Png), 0, Png.Length, "document", name)
        {
            Headers = new HeaderDictionary(),
            ContentType = "image/png",
        };

    // ------------------------------------------------------------ registration

    [Fact]
    public async Task FailedStudioImportCleanup_DeletesOnlyUnreferencedPagesWithinThatJobBound()
    {
        using var h = new Harness();
        var failedJobId = Guid.NewGuid();
        var retryJobId = Guid.NewGuid();
        var bytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 1, 2, 3 };
        var committed = (await h.DocumentStore.SaveImportedPdfPageAsync(
            failedJobId, 1, bytes, "committed.png")).Value;
        var orphan = (await h.DocumentStore.SaveImportedPdfPageAsync(
            failedJobId, 2, bytes, "orphan.png")).Value;
        var beyondBound = (await h.DocumentStore.SaveImportedPdfPageAsync(
            failedJobId, 101, bytes, "beyond-bound.png")).Value;
        var otherJobPage = (await h.DocumentStore.SaveImportedPdfPageAsync(
            retryJobId, 1, bytes, "retry.png")).Value;
        var file = await h.CreateFileAsync("RF-CLEANUP");
        var sourceDocument = new RecordFileDocument
        {
            RecordFileId = file.Id, Version = 1, OriginalFileName = "source.pdf",
            StorageKey = "source.pdf", ContentType = "application/pdf", SizeBytes = 1,
            Sha256 = "source-hash", UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        var retryDocument = new RecordFileDocument
        {
            RecordFileId = file.Id, Version = 2, OriginalFileName = "retry-source.pdf",
            StorageKey = "retry-source.pdf", ContentType = "application/pdf", SizeBytes = 1,
            Sha256 = "retry-source-hash", UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        h.Db.FileDocuments.AddRange(sourceDocument, retryDocument);
        await h.Db.SaveChangesAsync();
        h.Db.StudioPdfImportJobs.AddRange(
            new StudioPdfImportJob { Id = failedJobId, RecordFileId = file.Id, DocumentId = sourceDocument.Id,
                Status = "Failed", TotalPages = 100000, RasterCleanupPending = true,
                RasterCleanupNextAttemptAt = DateTime.UtcNow.AddMinutes(-1) },
            new StudioPdfImportJob { Id = retryJobId, RecordFileId = file.Id, DocumentId = retryDocument.Id,
                Status = "Queued", TotalPages = 1 });
        h.Db.ScanPages.Add(new FileScanPage
        {
            Barcode = file.Barcode, FileName = "committed.png", PageNo = 1,
            StorageKey = committed.StorageKey, StudioPdfImportJobId = failedJobId, PageIndex = 1,
        });
        await h.Db.SaveChangesAsync();

        var cleanup = typeof(ScanProcessingJobs).GetMethod(
            "CleanupFailedStudioImportBlobsAsync",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
        await (Task)cleanup.Invoke(h.Jobs, [h.Db, h.DocumentStore, failedJobId])!;

        await using (var committedBlob = await h.DocumentStore.OpenReadAsync(committed.StorageKey))
            Assert.NotNull(committedBlob);
        Assert.Null(await h.DocumentStore.OpenReadAsync(orphan.StorageKey));
        await using (var beyondBoundBlob = await h.DocumentStore.OpenReadAsync(beyondBound.StorageKey))
            Assert.NotNull(beyondBoundBlob);
        await using (var retryBlob = await h.DocumentStore.OpenReadAsync(otherJobPage.StorageKey))
            Assert.NotNull(retryBlob);
        Assert.Equal("Queued", (await h.Db.StudioPdfImportJobs.SingleAsync(row => row.Id == retryJobId)).Status);
    }

    [Fact]
    public async Task FileRegistration_CreatesRow_Occupancy_Movement_Audit()
    {
        using var h = new Harness();
        var shelfId = await h.SeedShelfAsync();
        var barcode = "RF-00001001";

        var file = await h.CreateFileAsync(barcode, shelfId);

        Assert.Equal(RecordStatus.Available, file.Status);
        Assert.Equal(shelfId, file.ShelfId);
        Assert.Equal(barcode, file.FileNumber);

        var shelf = await h.Db.Shelves.FirstAsync(s => s.Id == shelfId);
        Assert.Equal(1, shelf.Occupied);

        Assert.True(await h.Db.Movements.AnyAsync(m =>
            m.RecordFileId == file.Id && m.Kind == MovementKind.FileCreated));

        var audit = await h.Db.Audit.SingleAsync(a => a.Entity == "RecordFile" && a.EntityId == file.Id.ToString());
        Assert.Equal(AuditAction.Create, audit.Action);
        Assert.Equal(ActorUserName, audit.Actor);
    }

    [Fact]
    public async Task DuplicateBarcode_IsRejected_NoRowWritten()
    {
        using var h = new Harness();
        await h.CreateFileAsync("RF-00001002");

        var second = await h.Files.CreateAsync(new FileCreateInput(
            "RF-00001002", "Duplicate subject", "Revenue", 2026, "File", null, 1,
            "", "", "", "", "", "", ""));

        Assert.False(second.IsSuccess);
        Assert.Contains(second.Errors, e => e.Field == "fileBarcode");
        Assert.Equal(1, await h.Db.Files.CountAsync(f => f.Barcode == "RF-00001002"));
    }

    [Fact]
    public async Task FileEdit_Relocation_MovesRowAndWritesTrail()
    {
        using var h = new Harness();
        var shelfA = await h.SeedShelfAsync("S-A");
        var file = await h.CreateFileAsync("RF-00001003", shelfA);

        var room = await h.Db.Rooms.FirstAsync();
        var section = await h.Db.Sections.FirstAsync();
        var unit = await h.Db.StorageUnits.FirstAsync();
        var shelfB = new Shelf { StorageUnitId = unit.Id, Barcode = "SH-0002", Code = "S-B", Name = "S-B", Capacity = 10 };
        h.Db.Shelves.Add(shelfB);
        await h.Db.SaveChangesAsync();

        var result = await h.Files.RelocateAsync(file.Id, new RelocateInput(shelfB.Id, 4, "Reshuffled"));

        Assert.True(result.IsSuccess, string.Join("; ", result.Errors.Select(e => e.Message)));
        var moved = await h.Db.Files.FirstAsync(f => f.Id == file.Id);
        Assert.Equal(shelfB.Id, moved.ShelfId);

        Assert.True(await h.Db.Movements.AnyAsync(m =>
            m.RecordFileId == file.Id && m.Kind == MovementKind.LocationChange));
        Assert.True(await h.Db.Audit.AnyAsync(a =>
            a.Entity == "RecordFile" && a.EntityId == file.Id.ToString() && a.Action == AuditAction.Relocate));
    }

    // ----------------------------------------------------------------- custody

    [Fact]
    public async Task CustodyChain_Intake_Reconcile_Returns_SignOff()
    {
        using var h = new Harness();

        var intake = await h.Custody.RecordAsync(new CustodyRecordInput(
            Direction: "Intake", Department: "Land Records", FileCount: 10,
            BatchRef: "BATCH-A", Vendor: "Vendor X", Remarks: "Handed over for digitization"));
        Assert.True(intake.IsSuccess, string.Join("; ", intake.Errors.Select(e => e.Message)));

        // The actor is the signed-in user — never "system" (round-4 bug).
        Assert.Equal(ActorName, intake.Value.RecordedBy);
        var intakeRow = await h.Db.CustodyEvents.FirstAsync(e => e.Id == intake.Value.Id);
        Assert.Equal(CustodyDirection.In, intakeRow.Direction);
        Assert.Equal(ActorName, intakeRow.RecordedBy);

        // Counted 9 of the declared 10: the variance is recorded, not lost.
        var reconciled = await h.Custody.ReconcileAsync(intake.Value.Id,
            new CustodyReconcileInput(9, Guid.NewGuid(), "One file missing from the box"));
        Assert.True(reconciled.IsSuccess);
        Assert.Equal(9, reconciled.Value.ReconciledCount);

        // Two partial returns against the intake.
        var first = await h.Custody.ReturnAgainstAsync(intake.Value.Id,
            new CustodyReturnAgainstInput(4, Guid.NewGuid(), "First box back"));
        Assert.True(first.IsSuccess);
        var second = await h.Custody.ReturnAgainstAsync(intake.Value.Id,
            new CustodyReturnAgainstInput(5, Guid.NewGuid(), "Remaining files back"));
        Assert.True(second.IsSuccess);

        var rows = await h.Db.CustodyEvents.Where(e => e.SourceCustodyId == intake.Value.Id).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, r => Assert.Equal(ActorName, r.RecordedBy));

        var list = await h.Custody.ListAsync(new CustodyQuery { Direction = "Intake" });
        var listed = Assert.Single(list.Items);
        Assert.Equal(9, listed.ReturnedCount); // 4 + 5 back of the counted 9

        // Sign-off closes the batch; the actor is whoever signed in.
        var signed = await h.Custody.SignOffAsync(intake.Value.Id, new CustodySignOffInput());
        Assert.True(signed.IsSuccess);
        Assert.Equal(ActorName, signed.Value.SignedOffBy);

        Assert.True(await h.Db.Audit.AnyAsync(a =>
            a.Entity == "CustodyEvent" && a.Action == AuditAction.Create && a.Actor == ActorUserName));
    }

    [Fact]
    public async Task CustodyCountUpdates_PreserveEqualPartialReturns_AndMakeSameSignerReplaySafe()
    {
        using var h = new Harness();
        var intake = await h.Custody.RecordAsync(new CustodyRecordInput(
            Direction: "Intake", Department: "Land Records", FileCount: 5,
            BatchRef: "BATCH-C", Vendor: "Vendor Z", Remarks: "Department handover"));
        Assert.True(intake.IsSuccess);
        Assert.True((await h.Custody.ReconcileAsync(intake.Value.Id,
            new CustodyReconcileInput(5, Guid.NewGuid(), "Count confirmed"))).IsSuccess);

        // Equal partial counts are legitimate separate handovers; no implicit
        // retry deduplication can collapse the two rows.
        Assert.True((await h.Custody.ReturnAgainstAsync(intake.Value.Id,
            new CustodyReturnAgainstInput(2, Guid.NewGuid(), "First two"))).IsSuccess);
        Assert.True((await h.Custody.ReturnAgainstAsync(intake.Value.Id,
            new CustodyReturnAgainstInput(2, Guid.NewGuid(), "Next two"))).IsSuccess);
        Assert.Equal(2, await h.Db.CustodyEvents.CountAsync(e => e.SourceCustodyId == intake.Value.Id));

        var invalidReconcile = await h.Custody.ReconcileAsync(intake.Value.Id,
            new CustodyReconcileInput(3, Guid.NewGuid(), "Below the returned total"));
        Assert.False(invalidReconcile.IsSuccess);
        Assert.Equal(5, (await h.Db.CustodyEvents.SingleAsync(e => e.Id == intake.Value.Id)).ReconciledCount);

        const string departmentSigner = "Department Secretary";
        var signoff = await h.Custody.SignOffAsync(intake.Value.Id,
            new CustodySignOffInput(departmentSigner));
        Assert.True(signoff.IsSuccess);
        var originalSignedAt = signoff.Value.SignedOffAt;
        Assert.Equal(ActorName, signoff.Value.RecordedBy);
        Assert.Equal(departmentSigner, signoff.Value.SignedOffBy);

        var replay = await h.Custody.SignOffAsync(intake.Value.Id,
            new CustodySignOffInput(departmentSigner));
        Assert.True(replay.IsSuccess);
        Assert.Equal(originalSignedAt, replay.Value.SignedOffAt);
        Assert.Equal(1, await h.Db.Audit.CountAsync(e =>
            e.Entity == "CustodyEvent" && e.EntityId == intake.Value.Id.ToString() && e.Action == AuditAction.Approve));

        var lateReturn = await h.Custody.ReturnAgainstAsync(intake.Value.Id,
            new CustodyReturnAgainstInput(1, Guid.NewGuid(), "After sign-off"));
        Assert.False(lateReturn.IsSuccess);
        Assert.Equal(2, await h.Db.CustodyEvents.CountAsync(e => e.SourceCustodyId == intake.Value.Id));
    }

    [Fact]
    public async Task CustodyReturnRequest_ReplayReturnsOriginalAndChangedPayloadConflicts()
    {
        using var h = new Harness();
        var intake = await h.Custody.RecordAsync(new CustodyRecordInput(
            Direction: "Intake", Department: "Land Records", FileCount: 5,
            BatchRef: "BATCH-RETURN-RETRY", Vendor: "Vendor", Remarks: "Department handover"));
        Assert.True(intake.IsSuccess);

        var requestId = Guid.NewGuid();
        var input = new CustodyReturnAgainstInput(2, requestId, "Two folders back");
        var first = await h.Custody.ReturnAgainstAsync(intake.Value.Id, input);
        Assert.True(first.IsSuccess);

        // Even if the original response is lost and the intake is subsequently
        // signed off, the same operation must resolve to its committed receipt.
        Assert.True((await h.Custody.SignOffAsync(intake.Value.Id, new CustodySignOffInput())).IsSuccess);
        var replay = await h.Custody.ReturnAgainstAsync(intake.Value.Id, input);
        Assert.True(replay.IsSuccess);
        Assert.Equal(first.Value.Id, replay.Value.Id);
        Assert.Equal(1, await h.Db.CustodyEvents.CountAsync(e => e.SourceCustodyId == intake.Value.Id));

        var changed = await h.Custody.ReturnAgainstAsync(intake.Value.Id,
            new CustodyReturnAgainstInput(3, requestId, "Two folders back"));
        Assert.False(changed.IsSuccess);
        Assert.Contains(changed.Errors, error => error.Field == "custodyReturnRequestConflict");
    }

    [Fact]
    public async Task CustodyReconcileRequest_ReplayReturnsOriginalWithoutOverwritingNewerCount()
    {
        using var h = new Harness();
        var intake = await h.Custody.RecordAsync(new CustodyRecordInput(
            Direction: "Intake", Department: "Land Records", FileCount: 10,
            BatchRef: "BATCH-RECONCILE-RETRY", Vendor: "Vendor", Remarks: "Department handover"));
        Assert.True(intake.IsSuccess);

        var firstInput = new CustodyReconcileInput(8, Guid.NewGuid(), "First count");
        var first = await h.Custody.ReconcileAsync(intake.Value.Id, firstInput);
        Assert.True(first.IsSuccess);
        var later = await h.Custody.ReconcileAsync(intake.Value.Id,
            new CustodyReconcileInput(9, Guid.NewGuid(), "Recount confirmed"));
        Assert.True(later.IsSuccess);
        var laterRow = await h.Db.CustodyEvents.SingleAsync(e => e.Id == intake.Value.Id);
        var laterAt = laterRow.ReconciledAt;
        var auditCountAfterLater = await h.Db.Audit.CountAsync(e =>
            e.Entity == "CustodyEvent" && e.EntityId == intake.Value.Id.ToString() && e.Action == AuditAction.Update);

        // Simulate the original response being lost after a newer recount.
        // Whitespace is normalized before fingerprinting.
        var replay = await h.Custody.ReconcileAsync(intake.Value.Id,
            firstInput with { Remarks = "  First count  " });
        Assert.True(replay.IsSuccess);
        Assert.Equal(first.Value, replay.Value);
        var current = await h.Db.CustodyEvents.SingleAsync(e => e.Id == intake.Value.Id);
        Assert.Equal(9, current.ReconciledCount);
        Assert.Equal("Recount confirmed", current.Remarks);
        Assert.Equal(laterAt, current.ReconciledAt);
        Assert.Equal(auditCountAfterLater, await h.Db.Audit.CountAsync(e =>
            e.Entity == "CustodyEvent" && e.EntityId == intake.Value.Id.ToString() && e.Action == AuditAction.Update));

        var changed = await h.Custody.ReconcileAsync(intake.Value.Id,
            firstInput with { ReconciledCount = 7 });
        Assert.False(changed.IsSuccess);
        Assert.Contains(changed.Errors, error => error.Field == "custodyReconcileRequestConflict");
        var changedRemarks = await h.Custody.ReconcileAsync(intake.Value.Id,
            firstInput with { Remarks = "A different explanation" });
        Assert.False(changedRemarks.IsSuccess);
        Assert.Contains(changedRemarks.Errors, error => error.Field == "custodyReconcileRequestConflict");
        Assert.Equal(9, (await h.Db.CustodyEvents.SingleAsync(e => e.Id == intake.Value.Id)).ReconciledCount);
    }

    // ----------------------------------------------------------- issue/return

    [Fact]
    public async Task IssueAndReturn_WritesStatus_Movements_Audit()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001004");

        var issued = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-042", BorrowerName: "Field Officer",
            Department: "Revenue", Purpose: "Field verification", FileIds: [file.Id],
            DueAt: DateTime.UtcNow.AddDays(3), Remark: "", RequestId: Guid.NewGuid()));
        Assert.True(issued.IsSuccess, string.Join("; ", issued.Errors.Select(e => e.Message)));

        var afterIssue = await h.Db.Files.FirstAsync(f => f.Id == file.Id);
        Assert.Equal(RecordStatus.Issued, afterIssue.Status);

        var receiptRow = await h.Db.Issues.Include(r => r.Lines).FirstAsync(r => r.Id == issued.Value.Id);
        var line = Assert.Single(receiptRow.Lines);
        Assert.Null(line.ReturnedAt);

        Assert.True(await h.Db.Movements.AnyAsync(m =>
            m.RecordFileId == file.Id && m.Kind == MovementKind.Issue));

        var returned = await h.Issues.ReturnAsync(issued.Value.Id, new ReturnInput([file.Id], "Good"));
        Assert.True(returned.IsSuccess, string.Join("; ", returned.Errors.Select(e => e.Message)));

        var afterReturn = await h.Db.Files.FirstAsync(f => f.Id == file.Id);
        Assert.Equal(RecordStatus.Available, afterReturn.Status);

        var returnedLine = await h.Db.IssueLines.FirstAsync(l => l.RecordFileId == file.Id);
        Assert.NotNull(returnedLine.ReturnedAt);

        Assert.True(await h.Db.Movements.AnyAsync(m =>
            m.RecordFileId == file.Id && m.Kind == MovementKind.Return));
        Assert.True(await h.Db.Audit.AnyAsync(a =>
            a.Entity == "IssueRecord" && a.Action == AuditAction.Return));
    }

    [Fact]
    public async Task Borrowers_AggregatesOpenLinesAcrossReceiptsAndPagesStably()
    {
        using var h = new Harness();
        var firstFile = await h.CreateFileAsync("RF-00001006");
        var secondFile = await h.CreateFileAsync("RF-00001007");
        var thirdFile = await h.CreateFileAsync("RF-00001008");
        var overdueDueAt = DateTime.UtcNow.AddDays(-2);

        async Task IssueFileAsync(RecordFile file, string code, string name, string department, DateTime dueAt)
        {
            var result = await h.Issues.IssueAsync(new IssueInput(
                BorrowerType: "Employee", BorrowerEmployeeCode: code, BorrowerName: name,
                Department: department, Purpose: "Borrower aggregation", FileIds: [file.Id],
                DueAt: dueAt, Remark: "", RequestId: Guid.NewGuid()));
            Assert.True(result.IsSuccess, string.Join("; ", result.Errors.Select(error => error.Message)));
        }

        await IssueFileAsync(firstFile, "EMP-042", "Field Officer", "Revenue", overdueDueAt);
        await IssueFileAsync(secondFile, "EMP-042", "Zeta Officer", "Records", DateTime.UtcNow.AddDays(5));
        await IssueFileAsync(thirdFile, "EMP-043", "Another Officer", "Revenue", DateTime.UtcNow.AddDays(1));

        var firstPage = await h.Issues.BorrowersAsync(page: 1, pageSize: 1);
        var secondPage = await h.Issues.BorrowersAsync(page: 2, pageSize: 1);

        Assert.Equal(2, firstPage.Total);
        var overdueBorrower = Assert.Single(firstPage.Items);
        Assert.Equal("EMP-042", overdueBorrower.EmployeeCode);
        Assert.Equal("Zeta Officer", overdueBorrower.Name);
        Assert.Equal("Revenue", overdueBorrower.Department);
        Assert.Equal(2, overdueBorrower.OpenFiles);
        Assert.True(overdueBorrower.Overdue);
        Assert.Equal(overdueDueAt.Date, overdueBorrower.OldestDue.Date);

        var nextBorrower = Assert.Single(secondPage.Items);
        Assert.Equal("EMP-043", nextBorrower.EmployeeCode);
        Assert.False(nextBorrower.Overdue);
    }

    [Fact]
    public async Task IssueCreate_ReplaysSameRequestAndRejectsKeyReuseWithChangedPayload()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001005");
        var requestId = Guid.NewGuid();
        var input = new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-042", BorrowerName: "Field Officer",
            Department: "Revenue", Purpose: "Field verification", FileIds: [file.Id],
            DueAt: DateTime.UtcNow.AddDays(3), Remark: "", RequestId: requestId);

        var first = await h.Issues.IssueAsync(input);
        var replay = await h.Issues.IssueAsync(input);
        var changed = await h.Issues.IssueAsync(input with { Purpose = "Different purpose" });

        Assert.True(first.IsSuccess);
        Assert.True(replay.IsSuccess);
        Assert.Equal(first.Value.Id, replay.Value.Id);
        Assert.Equal(first.Value.ReceiptNumber, replay.Value.ReceiptNumber);
        Assert.False(changed.IsSuccess);
        Assert.Equal("issueRequestConflict", Assert.Single(changed.Errors).Field);
        Assert.Equal(1, await h.Db.Issues.CountAsync());
        Assert.Equal(1, await h.Db.IssueCreateOperations.CountAsync());
    }

    [Fact]
    public async Task Issue_RejectsSecondActiveClaim_AndAllocatesDistinctReceiptNumbers()
    {
        using var h = new Harness();
        var firstFile = await h.CreateFileAsync("RF-00001991");
        var secondFile = await h.CreateFileAsync("RF-00001992");
        var dueAt = DateTime.UtcNow.AddDays(2);

        var first = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-042", BorrowerName: "Field Officer",
            Department: "Revenue", Purpose: "Inspection", FileIds: [firstFile.Id],
            DueAt: dueAt, Remark: "", RequestId: Guid.NewGuid()));
        var duplicate = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-043", BorrowerName: "Another Officer",
            Department: "Revenue", Purpose: "Inspection", FileIds: [firstFile.Id],
            DueAt: dueAt, Remark: "", RequestId: Guid.NewGuid()));
        var second = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-044", BorrowerName: "Third Officer",
            Department: "Revenue", Purpose: "Inspection", FileIds: [secondFile.Id],
            DueAt: dueAt, Remark: "", RequestId: Guid.NewGuid()));

        Assert.True(first.IsSuccess);
        Assert.False(duplicate.IsSuccess);
        Assert.Equal("issueConflict", duplicate.Errors[0].Field);
        Assert.Contains("active issue receipt", duplicate.Errors[0].Message);
        Assert.True(second.IsSuccess);
        Assert.Equal($"ISS-{DateTime.UtcNow.Year}-0001", first.Value.ReceiptNumber);
        Assert.Equal($"ISS-{DateTime.UtcNow.Year}-0002", second.Value.ReceiptNumber);
        Assert.Equal(1, await h.Db.IssueLines.CountAsync(l => l.RecordFileId == firstFile.Id && l.ReturnedAt == null));
    }

    [Fact]
    public async Task IssueLines_FilteredUniqueIndex_AllowsHistoryButRejectsTwoActiveClaims()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001993");
        var issued = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-042", BorrowerName: "Field Officer",
            Department: "Revenue", Purpose: "Inspection", FileIds: [file.Id],
            DueAt: DateTime.UtcNow.AddDays(2), Remark: "", RequestId: Guid.NewGuid()));
        Assert.True(issued.IsSuccess);
        var historicalReceipt = new IssueReceipt
        {
            ReceiptNumber = $"ISS-{DateTime.UtcNow.Year}-9001",
            BorrowerName = "Prior Officer",
            BorrowerEmployeeCode = "EMP-040",
            IssuedAt = DateTime.UtcNow.AddDays(-10),
            DueAt = DateTime.UtcNow.AddDays(-5),
            Status = IssueStatus.Returned,
            ReturnedAt = DateTime.UtcNow.AddDays(-8),
            Lines = [new IssueLine { RecordFileId = file.Id, Barcode = file.Barcode, ReturnedAt = DateTime.UtcNow.AddDays(-8) }],
        };
        h.Db.Issues.Add(historicalReceipt);
        await h.Db.SaveChangesAsync();

        var activeReceipt = new IssueReceipt
        {
            ReceiptNumber = $"ISS-{DateTime.UtcNow.Year}-9002",
            BorrowerName = "Competing Officer",
            BorrowerEmployeeCode = "EMP-041",
            IssuedAt = DateTime.UtcNow,
            DueAt = DateTime.UtcNow.AddDays(2),
            Lines = [new IssueLine { RecordFileId = file.Id, Barcode = file.Barcode }],
        };
        h.Db.Issues.Add(activeReceipt);
        await Assert.ThrowsAsync<DbUpdateException>(() => h.Db.SaveChangesAsync());
    }

    [Fact]
    public async Task Return_ReplayPreservesReturnHistoryAndCannotReleaseAReissuedFile()
    {
        using var h = new Harness();
        var firstFile = await h.CreateFileAsync("RF-00001995");
        var secondFile = await h.CreateFileAsync("RF-00001996");
        var dueAt = DateTime.UtcNow.AddDays(3);
        var firstIssue = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-042", BorrowerName: "Field Officer",
            Department: "Revenue", Purpose: "Inspection", FileIds: [firstFile.Id, secondFile.Id],
            DueAt: dueAt, Remark: "", RequestId: Guid.NewGuid()));
        Assert.True(firstIssue.IsSuccess);

        var firstReturn = await h.Issues.ReturnAsync(firstIssue.Value.Id,
            new ReturnInput([firstFile.Id], "Good"));
        Assert.True(firstReturn.IsSuccess);
        var originalLine = await h.Db.IssueLines.SingleAsync(l =>
            l.IssueReceiptId == firstIssue.Value.Id && l.RecordFileId == firstFile.Id);
        var originalReturnedAt = originalLine.ReturnedAt;
        Assert.Equal("Good", originalLine.ReturnCondition);

        // A mixed replay should leave the closed line untouched while returning
        // the still-open line with the latest request's condition.
        var partialReplay = await h.Issues.ReturnAsync(firstIssue.Value.Id,
            new ReturnInput([firstFile.Id, secondFile.Id], "Minor wear"));
        Assert.True(partialReplay.IsSuccess);
        h.Db.ChangeTracker.Clear();
        originalLine = await h.Db.IssueLines.SingleAsync(l =>
            l.IssueReceiptId == firstIssue.Value.Id && l.RecordFileId == firstFile.Id);
        Assert.Equal(originalReturnedAt, originalLine.ReturnedAt);
        Assert.Equal("Good", originalLine.ReturnCondition);
        Assert.Equal("Minor wear", (await h.Db.IssueLines.SingleAsync(l => l.RecordFileId == secondFile.Id)).ReturnCondition);

        var reissue = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-043", BorrowerName: "Replacement Officer",
            Department: "Revenue", Purpose: "Follow-up", FileIds: [firstFile.Id],
            DueAt: dueAt, Remark: "", RequestId: Guid.NewGuid()));
        Assert.True(reissue.IsSuccess);

        var replay = await h.Issues.ReturnAsync(firstIssue.Value.Id,
            new ReturnInput([firstFile.Id, secondFile.Id], "Replay must not overwrite"));
        Assert.True(replay.IsSuccess);
        h.Db.ChangeTracker.Clear();

        originalLine = await h.Db.IssueLines.SingleAsync(l =>
            l.IssueReceiptId == firstIssue.Value.Id && l.RecordFileId == firstFile.Id);
        Assert.Equal(originalReturnedAt, originalLine.ReturnedAt);
        Assert.Equal("Good", originalLine.ReturnCondition);
        var newerHolder = await h.Db.Files.SingleAsync(f => f.Id == firstFile.Id);
        Assert.Equal(RecordStatus.Issued, newerHolder.Status);
        Assert.Equal("Replacement Officer - Revenue", newerHolder.Holder);
        Assert.Equal("EMP-043", newerHolder.HolderEmployeeCode);
        Assert.Equal(2, await h.Db.Movements.CountAsync(m => m.Kind == MovementKind.Return));
        Assert.Equal(2, await h.Db.Audit.CountAsync(a => a.Entity == "IssueRecord" && a.Action == AuditAction.Return));
    }

    [Fact]
    public async Task Issue_OpenLineWithAvailableFile_ReturnsTypedConflictBeforeMutation()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001994");
        var existingReceipt = new IssueReceipt
        {
            ReceiptNumber = $"ISS-{DateTime.UtcNow.Year}-9010",
            BorrowerName = "Existing Officer",
            BorrowerEmployeeCode = "EMP-040",
            IssuedAt = DateTime.UtcNow.AddDays(-1),
            DueAt = DateTime.UtcNow.AddDays(2),
            Lines = [new IssueLine { RecordFileId = file.Id, Barcode = file.Barcode }],
        };
        h.Db.Issues.Add(existingReceipt);
        await h.Db.SaveChangesAsync();

        var attempt = await h.Issues.IssueAsync(new IssueInput(
            BorrowerType: "Employee", BorrowerEmployeeCode: "EMP-042", BorrowerName: "Field Officer",
            Department: "Revenue", Purpose: "Inspection", FileIds: [file.Id],
            DueAt: DateTime.UtcNow.AddDays(2), Remark: "", RequestId: Guid.NewGuid()));

        Assert.False(attempt.IsSuccess);
        Assert.Equal("issueConflict", Assert.Single(attempt.Errors).Field);
        Assert.Contains("active issue receipt", attempt.Errors[0].Message);
        Assert.Equal(RecordStatus.Available, (await h.Db.Files.SingleAsync(f => f.Id == file.Id)).Status);
        Assert.Single(await h.Db.Issues.ToListAsync());
        Assert.Single(await h.Db.IssueLines.Where(l => l.RecordFileId == file.Id).ToListAsync());
    }

    // ------------------------------------------------------------- digitization

    [Fact]
    public async Task Ocr_setting_switches_engines_and_persists_with_an_audit_entry()
    {
        using var h = new Harness();
        var configuration = new ConfigurationBuilder().Build();
        var tesseract = new TesseractOcrEngine(configuration, NullLogger<TesseractOcrEngine>.Instance);
        using var paddle = new PaddleOcrEngine(configuration, NullLogger<PaddleOcrEngine>.Instance);
        var selector = new OcrEngineSelector(h.Settings, tesseract, paddle);

        Assert.Same(tesseract, await selector.GetAsync());
        Assert.False((await h.Settings.SetOcrEngineAsync("unknown")).IsSuccess);
        Assert.True((await h.Settings.SetOcrEngineAsync(OcrEngineNames.Paddle)).IsSuccess);
        h.Db.ChangeTracker.Clear();
        Assert.Same(paddle, await selector.GetAsync());
        Assert.Contains(await h.Db.Audit.ToListAsync(), row =>
            row.Entity == "FeatureSetting" && row.After == OcrEngineNames.Paddle);
        Assert.True((await h.Settings.SetOcrEngineAsync(OcrEngineNames.Tesseract)).IsSuccess);
        Assert.Same(tesseract, await selector.GetAsync());
    }

    [Fact]
    public async Task Document_OCR_is_versioned_and_preserves_corrections_during_background_processing()
    {
        var engine = new TestEngine();
        using var h = new Harness(engine: engine);
        var file = await h.CreateFileAsync("RF-00001037");
        QuestPDF.Settings.License = LicenseType.Community;
        var pdf = Document.Create(container =>
        {
            foreach (var number in new[] { 1, 2 })
                container.Page(page => { page.Size(PageSizes.A5); page.Content().Text($"Page {number}"); });
        }).GeneratePdf();
        using var input = new MemoryStream(pdf);
        var upload = new FormFile(input, 0, pdf.Length, "document", "office.pdf")
        {
            Headers = new HeaderDictionary(), ContentType = "application/pdf"
        };
        var stored = await h.Documents.UploadAsync(file.Id, upload, importToStudio: true);
        Assert.True(stored.IsSuccess);
        Assert.True(stored.Value.StudioImportPending);
        Assert.Empty((await h.Documents.GetOcrAsync(file.Id, stored.Value.Id))!);
        Assert.Equal(0, engine.Calls);

        var snapshot = (await h.Documents.GetOcrSnapshotAsync(file.Id, stored.Value.Id))!;
        Assert.True((await h.Documents.SaveOcrPageAsync(file.Id, stored.Value.Id, 1, "Corrected page one", snapshot.Revision)).ValueOrThrow().Applied);
        await h.Jobs.ExtractDocumentOcrAsync(stored.Value.Id);
        h.Db.ChangeTracker.Clear();
        var map = await h.Documents.GetOcrAsync(file.Id, stored.Value.Id);
        Assert.Equal("Corrected page one", map![1]);
        Assert.Equal("भारत Audit Report", map[2]);
        Assert.Equal(2, await h.Db.ScanPages.CountAsync());
        Assert.Equal(1, engine.Calls);

        await h.Jobs.ExtractDocumentOcrAsync(stored.Value.Id);
        Assert.Equal(1, engine.Calls);
        engine.Fail = true;
        await Assert.ThrowsAsync<InvalidOperationException>(() => h.Jobs.ReextractDocumentOcrAsync(stored.Value.Id));
        Assert.Equal(map.ToArray(), (await h.Documents.GetOcrAsync(file.Id, stored.Value.Id))!.ToArray());
    }

    [Fact]
    public async Task Manual_OCR_keeps_scan_text_when_the_selected_engine_fails()
    {
        var engine = new TestEngine { Fail = true };
        using var h = new Harness(engine: engine);
        var file = await h.CreateFileAsync("RF-00001038");
        var scan = await h.Scans.AddAsync(file.Id, new ScanAddInput("scan.png", 1, "A4"));
        Assert.True((await h.Scans.AddDocumentAsync(scan.Value.Id, PngFile("scan.png"))).IsSuccess);
        var row = await h.Db.ScanPages.FindAsync(scan.Value.Id);
        row!.OcrText = "Saved Hindi and English text";
        row.OcrTextSource = "machine";
        await h.Db.SaveChangesAsync();

        var failed = await h.ManualOcr.RunAsync(scan.Value.Id);
        Assert.False(failed.IsSuccess);
        Assert.Equal("Saved Hindi and English text", row.OcrText);
        engine.Fail = false;
        var successful = await h.ManualOcr.RunAsync(scan.Value.Id);
        Assert.True(successful.IsSuccess);
        Assert.Equal("paddleocr hin+eng", successful.Value.Method);
        Assert.Equal("भारत Audit Report", row.OcrText);
    }

    [Fact]
    public async Task Manual_OCR_reads_the_processed_copy_used_by_the_studio_preview()
    {
        var engine = new TestEngine();
        var processed = await File.ReadAllBytesAsync(
            Path.Combine(AppContext.BaseDirectory, "Fixtures", "mixed-hindi-english.png"));
        using var h = new Harness(engine: engine, enhancer: new OutputEnhancer(processed));
        var file = await h.CreateFileAsync("RF-00001039");
        var scan = await h.Scans.AddAsync(file.Id, new ScanAddInput("scan.png", 1, "A4"));
        Assert.True((await h.Scans.AddDocumentAsync(scan.Value.Id, PngFile("scan.png"))).IsSuccess);
        var sourceRevision = (await h.Scans.ListByFileAsync(file.Id)).Single().SourceRevision;
        var transformed = await h.Studio.EnhanceAsync(scan.Value.Id,
            new ScanEnhanceInput("deskew", sourceRevision));
        Assert.True(transformed.IsSuccess);

        var result = await h.ManualOcr.RunAsync(scan.Value.Id);

        Assert.True(result.IsSuccess);
        Assert.Equal(processed, engine.LastInput);
    }

    [Fact]
    public async Task Manual_OCR_discards_result_when_processed_source_changes_during_inference()
    {
        var engine = new TestEngine();
        var processed = await File.ReadAllBytesAsync(
            Path.Combine(AppContext.BaseDirectory, "Fixtures", "mixed-hindi-english.png"));
        using var h = new Harness(engine: engine, enhancer: new OutputEnhancer(processed));
        var file = await h.CreateFileAsync("RF-00001040");
        var scan = await h.Scans.AddAsync(file.Id, new ScanAddInput("scan.png", 1, "A4"));
        Assert.True((await h.Scans.AddDocumentAsync(scan.Value.Id, PngFile("scan.png"))).IsSuccess);
        var sourceRevision = (await h.Scans.ListByFileAsync(file.Id)).Single().SourceRevision;
        Assert.True((await h.Studio.EnhanceAsync(scan.Value.Id,
            new ScanEnhanceInput("deskew", sourceRevision))).IsSuccess);
        var row = await h.Db.ScanPages.FindAsync(scan.Value.Id);
        row!.OcrText = "keep current text";
        await h.Db.SaveChangesAsync();
        engine.BeforeRun = async () =>
        {
            row.ProcessedStorageKey = "replacement-copy.png";
            await h.Db.SaveChangesAsync();
        };

        var result = await h.ManualOcr.RunAsync(scan.Value.Id);

        Assert.False(result.IsSuccess);
        Assert.Equal("keep current text", row.OcrText);
    }

    [Fact]
    public async Task Digitization_UploadStoresBytesAndOcr_ThenReview()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001005");

        var added = await h.Scans.AddAsync(file.Id, new ScanAddInput("page-1.png", 1, "A4"));
        Assert.True(added.IsSuccess, string.Join("; ", added.Errors.Select(e => e.Message)));
        Assert.Equal("Pending review", added.Value.Status);
        Assert.False(added.Value.HasDocument);

        var withDoc = await h.Scans.AddDocumentAsync(added.Value.Id, PngFile("scan-1.png"));
        Assert.True(withDoc.IsSuccess, string.Join("; ", withDoc.Errors.Select(e => e.Message)));
        // The upload returns immediately; the background pass lands the text.
        await h.ProcessBackgroundScansAsync();

        var row = await h.Db.ScanPages.FirstAsync(p => p.Id == added.Value.Id);
        Assert.NotNull(row.StorageKey);
        Assert.Equal(Png.Length, row.SizeBytes);
        Assert.Equal(FakeOcr.Text, row.OcrText); // the background OCR pass landed the text

        // The bytes are really on disk under the private store, and round-trip.
        var storedPath = Path.Combine(h.StoreRoot, row.StorageKey!);
        Assert.True(File.Exists(storedPath), $"expected {storedPath} to exist");
        Assert.Equal(Png, await File.ReadAllBytesAsync(storedPath));

        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).Single().WorkspaceRevision;
        var approved = await h.Scans.ReviewAsync(added.Value.Id,
            new PageReviewInput("Approved", ExpectedWorkspaceRevision: workspaceRevision));
        Assert.True(approved.IsSuccess);
        Assert.Equal("Approved", approved.Value.Status);

        var editAfterReview = await h.Studio.EnhanceAsync(added.Value.Id,
            new ScanEnhanceInput("deskew", withDoc.Value.SourceRevision));
        Assert.False(editAfterReview.IsSuccess);
        Assert.Equal("expectedSourceRevision", editAfterReview.Errors[0].Field);
        Assert.Contains("Approved scans cannot be edited", editAfterReview.Errors[0].Message);
        var approvedRow = await h.Db.ScanPages.SingleAsync(page => page.Id == added.Value.Id);
        Assert.Equal(PageStatus.Approved, approvedRow.Status);
        Assert.Null(approvedRow.ProcessedStorageKey);
    }

    [Fact]
    public async Task Digitization_BuildThenReview_KeepsHistory()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001006");

        var scanIds = new List<long>();
        foreach (var pageNo in new[] { 1, 2 })
        {
            var added = await h.Scans.AddAsync(file.Id, new ScanAddInput($"page-{pageNo}.png", pageNo, "A4"));
            Assert.True(added.IsSuccess);
            var withDoc = await h.Scans.AddDocumentAsync(added.Value.Id, PngFile($"scan-{pageNo}.png"));
            Assert.True(withDoc.IsSuccess, string.Join("; ", withDoc.Errors.Select(e => e.Message)));
            await h.ProcessBackgroundScansAsync(); // review needs the pass finished
            var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).First().WorkspaceRevision;
            var reviewed = await h.Scans.ReviewAsync(added.Value.Id,
                new PageReviewInput("Approved", ExpectedWorkspaceRevision: workspaceRevision));
            Assert.True(reviewed.IsSuccess);
            scanIds.Add(added.Value.Id);
        }

        var build = await h.Studio.BuildPdfAsync(file.Id, new DeliverablePdfInput(null));
        Assert.True(build.IsSuccess, string.Join("; ", build.Errors.Select(e => e.Message)));

        // A fresh build is pending approval — it is not the deliverable yet.
        Assert.Equal("Pending approval", build.Value.Status);
        Assert.Equal(2, build.Value.PageCount);
        Assert.True(build.Value.IncludesOcrText);
        Assert.Equal("Structured lineage v1; pages=2", build.Value.SourceVersions);

        var row = await h.Db.Derivatives.FirstAsync(d => d.Id == build.Value.Id);
        Assert.Equal("Pending approval", row.Status);
        Assert.Null(row.ReviewedBy);

        // The composed PDF is a real file on disk.
        var pdfPath = Path.Combine(h.StoreRoot, row.StorageKey!);
        Assert.True(File.Exists(pdfPath));
        await using var pdf = File.OpenRead(pdfPath);
        var head = new byte[5];
        await pdf.ReadExactlyAsync(head);
        Assert.Equal("%PDF-", System.Text.Encoding.ASCII.GetString(head));

        // Rejection without a reason is refused; with one, the build is kept
        // and marked rejected.
        var noReason = await h.Studio.ReviewPdfAsync(build.Value.Id, new DeliverableReviewInput("Rejected"));
        Assert.False(noReason.IsSuccess);

        var rejected = await h.Studio.ReviewPdfAsync(build.Value.Id,
            new DeliverableReviewInput("Rejected", "Page order is wrong"));
        Assert.True(rejected.IsSuccess, string.Join("; ", rejected.Errors.Select(e => e.Message)));
        Assert.Equal("Rejected", rejected.Value.Status);
        Assert.Equal(ActorName, rejected.Value.ReviewedBy);
        Assert.Equal("Page order is wrong", rejected.Value.ReviewNote);

        // A rejected build cannot be re-reviewed.
        var again = await h.Studio.ReviewPdfAsync(build.Value.Id, new DeliverableReviewInput("Approved"));
        Assert.False(again.IsSuccess);

        // Rebuild after a fix and approve: both builds stay in the history.
        var rebuild = await h.Studio.BuildPdfAsync(file.Id, new DeliverablePdfInput("fixed.pdf"));
        Assert.True(rebuild.IsSuccess);
        var approved = await h.Studio.ReviewPdfAsync(rebuild.Value.Id, new DeliverableReviewInput("Approved"));
        Assert.True(approved.IsSuccess);
        Assert.Equal("Approved", approved.Value.Status);

        var history = await h.Studio.ListPdfsAsync(file.Id);
        Assert.Equal(2, history.Length);
        Assert.Equal("Approved", history[0].Status); // newest first
        Assert.Equal("Rejected", history[1].Status);
        Assert.True(File.Exists(Path.Combine(h.StoreRoot,
            (await h.Db.Derivatives.FirstAsync(d => d.Id == history[1].Id)).StorageKey!)));

        Assert.True(await h.Db.Audit.AnyAsync(a =>
            a.Entity == "DocumentDerivative" && a.Action == AuditAction.Approve));
        Assert.True(await h.Db.Audit.AnyAsync(a =>
            a.Entity == "DocumentDerivative" && a.Action == AuditAction.Reject));
    }

    [Fact]
    public async Task NestedDeliverableContentRequiresExactParentAndKeepsGenericRoute()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001047");
        var scan = await h.Scans.AddAsync(file.Id, new ScanAddInput("page.png", 1, "A4"));
        Assert.True(scan.IsSuccess);
        var uploaded = await h.Scans.AddDocumentAsync(scan.Value.Id, PngFile("page.png"));
        Assert.True(uploaded.IsSuccess);
        await h.ProcessBackgroundScansAsync();
        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).Single().WorkspaceRevision;
        var reviewed = await h.Scans.ReviewAsync(scan.Value.Id,
            new PageReviewInput("Approved", ExpectedWorkspaceRevision: workspaceRevision));
        Assert.True(reviewed.IsSuccess);
        var build = await h.Studio.BuildPdfAsync(file.Id, new DeliverablePdfInput(null));
        Assert.True(build.IsSuccess, string.Join("; ", build.Errors.Select(e => e.Message)));

        var otherFile = await h.CreateFileAsync("RF-00001048");
        var controller = new DeliverablesController(h.Studio)
        {
            ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() },
        };

        var nested = Assert.IsType<FileStreamResult>(
            await controller.Content(file.Id, build.Value.Id));
        await nested.FileStream.DisposeAsync();

        Assert.IsType<NotFoundResult>(await controller.Content(otherFile.Id, build.Value.Id));
        Assert.IsType<NotFoundResult>(await controller.Content(int.MaxValue, build.Value.Id));
        Assert.IsType<NotFoundResult>(await controller.Content(0, build.Value.Id));
        Assert.IsType<NotFoundResult>(await controller.Content(-1, build.Value.Id));

        // The authorized generic derivative route remains a supported reader.
        var generic = Assert.IsType<FileStreamResult>(await controller.Content(null, build.Value.Id));
        await generic.FileStream.DisposeAsync();
    }

    [Fact]
    public async Task Digitization_ReorderChangesBuildOrder()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001007");

        var scanIds = new List<long>();
        foreach (var pageNo in new[] { 1, 2, 3 })
        {
            var added = await h.Scans.AddAsync(file.Id, new ScanAddInput($"page-{pageNo}.png", pageNo, "A4"));
            Assert.True(added.IsSuccess);
            Assert.True((await h.Scans.AddDocumentAsync(added.Value.Id, PngFile($"scan-{pageNo}.png"))).IsSuccess);
            await h.ProcessBackgroundScansAsync(); // the pass finishes before review
            var reviewRevision = (await h.Scans.ListByFileAsync(file.Id)).First().WorkspaceRevision;
            Assert.True((await h.Scans.ReviewAsync(added.Value.Id,
                new PageReviewInput("Approved", ExpectedWorkspaceRevision: reviewRevision))).IsSuccess);
            scanIds.Add(added.Value.Id);
        }

        var reversed = scanIds.ToArray();
        Array.Reverse(reversed);
        var orderRevision = (await h.Scans.ListByFileAsync(file.Id)).First().OrderRevision;
        var order = await h.Studio.ReorderAsync(file.Id, new ScanOrderInput(reversed, orderRevision));
        Assert.True(order.IsSuccess, string.Join("; ", order.Errors.Select(e => e.Message)));

        var build = await h.Studio.BuildPdfAsync(file.Id, new DeliverablePdfInput(null));
        Assert.True(build.IsSuccess);
        // The provenance string follows the composition order, so the reversed
        // build names page 3's scan first.
        Assert.Equal("Structured lineage v1; pages=3", build.Value.SourceVersions);
    }

    [Fact]
    public async Task Digitization_RescanBecomesNextVersion()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001008");

        var first = await h.Scans.AddAsync(file.Id, new ScanAddInput("page-1.png", 1, "A4"));
        Assert.True(first.IsSuccess);
        Assert.True((await h.Scans.AddDocumentAsync(first.Value.Id, PngFile("scan-1.png"))).IsSuccess);
        await h.ProcessBackgroundScansAsync(); // the pass finishes before review
        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).Single().WorkspaceRevision;
        Assert.True((await h.Scans.ReviewAsync(first.Value.Id,
            new PageReviewInput("Approved", ExpectedWorkspaceRevision: workspaceRevision))).IsSuccess);

        // Attaching another document to the same page is a rescan: the next
        // version, which awaits review like any new scan; the approved v1 is
        // untouched (the Duplicate flag is reserved for legacy Active rows).
        // The upload itself answers "Processing"; the background OCR pass
        // lands the page on pending review right after.
        var rescan = await h.Scans.AddDocumentAsync(first.Value.Id, PngFile("scan-1-retry.png"));
        Assert.True(rescan.IsSuccess, string.Join("; ", rescan.Errors.Select(e => e.Message)));
        Assert.Equal(2, rescan.Value.Version);
        Assert.Equal("Processing", rescan.Value.Status);

        await h.ProcessBackgroundScansAsync();

        var rows = await h.Db.ScanPages.Where(p => p.Barcode == file.Barcode && p.PageNo == 1)
            .OrderBy(p => p.Version).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.Equal(PageStatus.Approved, rows[0].Status);
        Assert.Equal(PageStatus.PendingReview, rows[1].Status);
    }

    [Fact]
    public async Task BackgroundOcr_UsesSiblingStatusAfterRecognitionFinishes()
    {
        Harness? h = null;
        h = new Harness(new CallbackOcr(async () =>
        {
            var sibling = await h!.Db.ScanPages.FirstAsync(p => p.Version == 0);
            sibling.Status = PageStatus.Active;
            await h.Db.SaveChangesAsync();
        }));
        using (h)
        {
            var file = await h.CreateFileAsync("RF-00001010");
            var added = await h.Scans.AddAsync(file.Id, new ScanAddInput("page-1.png", 1, "A4"));
            Assert.True(added.IsSuccess);
            Assert.True((await h.Scans.AddDocumentAsync(added.Value.Id, PngFile("scan-1.png"))).IsSuccess);
            h.Db.ScanPages.Add(new FileScanPage
            {
                Barcode = file.Barcode, FileName = "older.png", PageNo = 1, Version = 0,
                DocumentSize = "A4", Status = PageStatus.PendingReview,
                UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
            });
            await h.Db.SaveChangesAsync();

            await h.ProcessBackgroundScansAsync();

            var processed = await h.Db.ScanPages.AsNoTracking().FirstAsync(p => p.Id == added.Value.Id);
            Assert.Equal(PageStatus.Duplicate, processed.Status);
        }
    }

    [Fact]
    public async Task SaveOcrText_PersistsCorrectionAndAllowsIntentionalClear()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001041");
        var page = await h.Scans.AddAsync(file.Id, new ScanAddInput("scan.png", 1, "A4"));

        var corrected = await h.Scans.SaveOcrTextAsync(
            page.Value.Id, "operator corrected text", page.Value.OcrRevision, page.Value.SourceRevision!);
        Assert.True(corrected.IsSuccess);
        Assert.Equal("operator corrected text", corrected.Value.OcrText);
        Assert.Equal("operator corrected text", (await h.Db.ScanPages.FindAsync(page.Value.Id))!.OcrText);

        var cleared = await h.Scans.SaveOcrTextAsync(
            page.Value.Id, "", corrected.Value.OcrRevision, corrected.Value.SourceRevision!);
        Assert.True(cleared.IsSuccess);
        Assert.Equal(string.Empty, cleared.Value.OcrText);
        Assert.Contains(await h.Db.Audit.ToListAsync(), row =>
            row.Entity == "FileScanPage" && row.EntityId == page.Value.Id.ToString()
            && row.After.Contains("textState=blank; characters=0", StringComparison.Ordinal));
    }

    [Fact]
    public async Task BackgroundOcr_DoesNotUndoAnIntentionalTextClear()
    {
        Harness? h = null;
        long scanId = 0;
        h = new Harness(new CallbackOcr(async () =>
        {
            var row = await h!.Db.ScanPages.FirstAsync(p => p.Id == scanId);
            row.OcrText = string.Empty;
            await h.Db.SaveChangesAsync();
        }));
        using (h)
        {
            var file = await h.CreateFileAsync("RF-00001042");
            var page = await h.Scans.AddAsync(file.Id, new ScanAddInput("scan.png", 1, "A4"));
            scanId = page.Value.Id;
            Assert.True((await h.Scans.AddDocumentAsync(scanId, PngFile("scan.png"))).IsSuccess);
            var row = await h.Db.ScanPages.FindAsync(scanId);
            row!.OcrText = "text the operator chose to clear";
            await h.Db.SaveChangesAsync();

            await h.ProcessBackgroundScansAsync();

            row = await h.Db.ScanPages.AsNoTracking().FirstAsync(p => p.Id == scanId);
            Assert.Equal(string.Empty, row.OcrText);
            Assert.Equal(PageStatus.PendingReview, row.Status);
        }
    }

    [Fact]
    public async Task DigitizationProgress_AggregatesScansImportsAndDeliverablesAndFiltersByFileText()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001043");
        file.Subject = "Needle operations archive";
        var other = await h.CreateFileAsync("RF-00001044");
        other.Subject = "Unrelated registry record";
        h.Db.ScanPages.AddRange(
            new FileScanPage
            {
                Barcode = file.Barcode, FileName = "processing.png", PageNo = 1, Version = 1,
                DocumentSize = "A4", Status = PageStatus.Processing,
                UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
            },
            new FileScanPage
            {
                Barcode = file.Barcode, FileName = "duplicate.png", PageNo = 2, Version = 1,
                DocumentSize = "A4", Status = PageStatus.Duplicate,
                UploadedAt = DateTime.UtcNow.AddMinutes(-2), UploadedBy = ActorUserName,
            },
            new FileScanPage
            {
                Barcode = file.Barcode, FileName = "approved.png", PageNo = 3, Version = 1,
                DocumentSize = "A4", Status = PageStatus.Approved,
                UploadedAt = DateTime.UtcNow.AddMinutes(-3), UploadedBy = ActorUserName,
            },
            new FileScanPage
            {
                Barcode = other.Barcode, FileName = "other.png", PageNo = 1, Version = 1,
                DocumentSize = "A4", Status = PageStatus.PendingReview,
                UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
            });
        h.Db.FileDocuments.Add(new RecordFileDocument
        {
            RecordFileId = file.Id, Version = 1, OriginalFileName = "import.pdf",
            StorageKey = "import.pdf", ContentType = "application/pdf", SizeBytes = 100,
            Sha256 = "hash", UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
            ImportToStudio = true,
        });
        h.Db.Derivatives.AddRange(
            new DocumentDerivative
            {
                Barcode = file.Barcode, FileName = "build-pending.pdf", PageCount = 3,
                CreatedAt = DateTime.UtcNow, CreatedBy = ActorUserName, Status = "Pending approval",
            },
            new DocumentDerivative
            {
                Barcode = file.Barcode, FileName = "build-approved.pdf", PageCount = 3,
                CreatedAt = DateTime.UtcNow.AddMinutes(-1), CreatedBy = ActorUserName, Status = "Approved",
            });
        await h.Db.SaveChangesAsync();

        var rows = await h.Scans.ProgressAsync("needle");

        var progress = Assert.Single(rows);
        Assert.Equal(file.Id, progress.FileId);
        Assert.Equal(3, progress.PagesTotal);
        Assert.Equal(1, progress.PagesApproved);
        Assert.Equal(1, progress.PagesProcessing);
        Assert.Equal(0, progress.PagesPending);
        Assert.Equal(1, progress.PagesDuplicate);
        Assert.Equal(1, progress.ImportsPending);
        Assert.Equal(2, progress.Deliverables);
        Assert.Equal(1, progress.DeliverablesPending);
    }

    [Fact]
    public async Task DigitizationWorklist_IncludesImportOnlyFilesAndCountsLatestDurableJobState()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001046");
        file.Subject = "Import only worklist record";
        var document = new RecordFileDocument
        {
            RecordFileId = file.Id, Version = 1, OriginalFileName = "source.pdf",
            StorageKey = "source.pdf", ContentType = "application/pdf", SizeBytes = 100,
            Sha256 = "source-hash", UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
            ImportToStudio = false,
        };
        h.Db.FileDocuments.Add(document);
        await h.Db.SaveChangesAsync();
        var requestedAt = DateTime.UtcNow;
        h.Db.StudioPdfImportJobs.AddRange(
            new StudioPdfImportJob
            {
                Id = Guid.NewGuid(), RecordFileId = file.Id, DocumentId = document.Id,
                SourceVersion = 1, SourceSha256 = document.Sha256, Status = "Failed",
                Stage = "Failed", RequestedAt = requestedAt.AddMinutes(-1),
            },
            new StudioPdfImportJob
            {
                Id = Guid.NewGuid(), RecordFileId = file.Id, DocumentId = document.Id,
                SourceVersion = 1, SourceSha256 = document.Sha256, Status = "Completed",
                Stage = "Completed", RequestedAt = requestedAt,
            });
        await h.Db.SaveChangesAsync();

        var page = await h.Scans.ProgressPageAsync("Import only", 1, 10);

        var row = Assert.Single(page.Items);
        Assert.Equal(1, page.Total);
        Assert.Equal(0, row.PagesTotal);
        Assert.Equal(0, row.ImportsPending);
        Assert.Equal(0, row.StudioImportsRequested);
        Assert.Equal(0, row.StudioImportsQueued);
        Assert.Equal(0, row.StudioImportsRunning);
        Assert.Equal(0, row.StudioImportsFailed);
        Assert.Equal(1, row.StudioImportsCompleted);
    }

    [Fact]
    public async Task ReplaceWorkspace_RejectsStaleAndApprovedRemovalWithoutDeletingRows()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001045");
        var old = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "old.png", PageNo = 1, Version = 1,
            DocumentSize = "A4", Status = PageStatus.PendingReview,
            UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        var stagedContent = await h.DocumentStore.SaveBytesAsync(Png, "staged.png", "image/png");
        Assert.True(stagedContent.IsSuccess);
        var staged = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "staged.png", PageNo = 1, Version = 2,
            DocumentSize = "A4", Status = PageStatus.PendingReview, StorageKey = stagedContent.Value.StorageKey,
            UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        h.Db.ScanPages.AddRange(old, staged);
        await h.Db.SaveChangesAsync();

        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).First().WorkspaceRevision;
        var stale = await h.Studio.ReplaceWorkspaceAsync(file.Id, [], [staged.Id], workspaceRevision);
        Assert.False(stale.IsSuccess);
        Assert.Equal(2, await h.Db.ScanPages.CountAsync(p => p.Barcode == file.Barcode));

        old.Status = PageStatus.Approved;
        await h.Db.SaveChangesAsync();
        var currentRevision = (await h.Scans.ListByFileAsync(file.Id)).First().WorkspaceRevision;
        var refused = await h.Studio.ReplaceWorkspaceAsync(file.Id, [old.Id], [staged.Id], currentRevision);
        Assert.False(refused.IsSuccess);
        Assert.Contains("Approved scans", refused.Errors[0].Message);
        Assert.Equal(2, await h.Db.ScanPages.CountAsync(p => p.Barcode == file.Barcode));
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(4, true)]
    [InlineData(5, false)]
    public async Task ReplaceWorkspace_CountsNonSeekableStagedContentBeforeDeletingPages(
        int stagedContentLength, bool expectedSuccess)
    {
        const long maxUploadBytes = 4;
        using var h = new Harness(studioStore: store =>
            new NonSeekableDocumentStore(store, maxUploadBytes, new byte[stagedContentLength]));
        var file = await h.CreateFileAsync("RF-00001047");
        var old = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "old.png", PageNo = 1, Version = 1,
            DocumentSize = "A4", Status = PageStatus.PendingReview,
            UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        var staged = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "staged.png", PageNo = 1, Version = 2,
            DocumentSize = "A4", Status = PageStatus.PendingReview, StorageKey = "staged-content",
            UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        h.Db.ScanPages.AddRange(old, staged);
        await h.Db.SaveChangesAsync();
        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).First().WorkspaceRevision;

        var result = await h.Studio.ReplaceWorkspaceAsync(
            file.Id, [old.Id], [staged.Id], workspaceRevision);

        Assert.Equal(expectedSuccess, result.IsSuccess);
        if (expectedSuccess)
        {
            var remaining = Assert.Single(await h.Db.ScanPages.Where(page => page.Barcode == file.Barcode).ToListAsync());
            Assert.Equal(staged.Id, remaining.Id);
        }
        else
        {
            var rows = await h.Db.ScanPages.Where(page => page.Barcode == file.Barcode).ToListAsync();
            Assert.Equal(2, rows.Count);
            Assert.Contains(rows, page => page.Id == old.Id);
            Assert.Contains(rows, page => page.Id == staged.Id);
            Assert.Contains(stagedContentLength == 0 ? "saved scan content" : "exceeds",
                result.Errors[0].Message);
        }
    }

    [Fact]
    public async Task ReplaceWorkspace_CommitsTheReplacementAsOneOperation()
    {
        using var h = new Harness();
        var file = await h.CreateFileAsync("RF-00001046");
        var oldOne = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "old-one.png", PageNo = 1, Version = 1,
            DocumentSize = "A4", Status = PageStatus.PendingReview,
            UploadedAt = DateTime.UtcNow.AddMinutes(-2), UploadedBy = ActorUserName,
        };
        var oldTwo = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "old-two.png", PageNo = 2, Version = 1,
            DocumentSize = "A4", Status = PageStatus.Duplicate,
            UploadedAt = DateTime.UtcNow.AddMinutes(-1), UploadedBy = ActorUserName,
        };
        var stagedOneContent = await h.DocumentStore.SaveBytesAsync(Png, "new-one.png", "image/png");
        var stagedTwoContent = await h.DocumentStore.SaveBytesAsync(Png, "new-two.png", "image/png");
        Assert.True(stagedOneContent.IsSuccess);
        Assert.True(stagedTwoContent.IsSuccess);
        var stagedOne = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "new-one.png", PageNo = 1, Version = 2,
            DocumentSize = "A4", Status = PageStatus.Processing, StorageKey = stagedOneContent.Value.StorageKey,
            UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        var stagedTwo = new FileScanPage
        {
            Barcode = file.Barcode, FileName = "new-two.png", PageNo = 2, Version = 2,
            DocumentSize = "A4", Status = PageStatus.PendingReview, StorageKey = stagedTwoContent.Value.StorageKey,
            UploadedAt = DateTime.UtcNow, UploadedBy = ActorUserName,
        };
        h.Db.ScanPages.AddRange(oldOne, oldTwo, stagedOne, stagedTwo);
        await h.Db.SaveChangesAsync();

        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).First().WorkspaceRevision;
        var result = await h.Studio.ReplaceWorkspaceAsync(
            file.Id, [oldOne.Id, oldTwo.Id], [stagedOne.Id, stagedTwo.Id], workspaceRevision);

        Assert.True(result.IsSuccess, string.Join("; ", result.Errors.Select(error => error.Message)));
        Assert.Equal(new[] { stagedOne.Id, stagedTwo.Id }, result.Value.Select(page => page.Id).Order().ToArray());
        Assert.Equal(2, await h.Db.ScanPages.CountAsync(page => page.Barcode == file.Barcode));
        Assert.DoesNotContain(await h.Db.ScanPages.AsNoTracking().Where(page => page.Barcode == file.Barcode).ToListAsync(),
            page => page.Id == oldOne.Id || page.Id == oldTwo.Id);
    }

    /// <summary>
    /// A glyph gap in the invisible OCR text layer (Hindi text on a machine
    /// without Devanagari fonts) must never lose the deliverable: the build
    /// succeeds either with the text layer (fonts available) or without it.
    /// Both outcomes are valid; the PDF on disk is not.
    /// </summary>
    [Fact]
    public async Task Build_WithHindiOcrText_NeverLosesTheDeliverable()
    {
        using var h = new Harness(new HindiOcr());
        var file = await h.CreateFileAsync("RF-00001009");

        var added = await h.Scans.AddAsync(file.Id, new ScanAddInput("page-1.png", 1, "A4"));
        Assert.True(added.IsSuccess);
        Assert.True((await h.Scans.AddDocumentAsync(added.Value.Id, PngFile("scan-hindi.png"))).IsSuccess);
        await h.ProcessBackgroundScansAsync(); // the Hindi OCR lands in the background
        var workspaceRevision = (await h.Scans.ListByFileAsync(file.Id)).Single().WorkspaceRevision;
        Assert.True((await h.Scans.ReviewAsync(added.Value.Id,
            new PageReviewInput("Approved", ExpectedWorkspaceRevision: workspaceRevision))).IsSuccess);

        var build = await h.Studio.BuildPdfAsync(file.Id, new DeliverablePdfInput(null));
        Assert.True(build.IsSuccess, string.Join("; ", build.Errors.Select(e => e.Message)));

        var row = await h.Db.Derivatives.FirstAsync(d => d.Id == build.Value.Id);
        var pdfPath = Path.Combine(h.StoreRoot, row.StorageKey!);
        Assert.True(File.Exists(pdfPath));
        await using var pdf = File.OpenRead(pdfPath);
        var head = new byte[5];
        await pdf.ReadExactlyAsync(head);
        Assert.Equal("%PDF-", System.Text.Encoding.ASCII.GetString(head));
    }
}
