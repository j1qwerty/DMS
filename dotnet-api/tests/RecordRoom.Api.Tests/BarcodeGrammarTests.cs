using RecordRoom.Api.Application;
using RecordRoom.Api.Application.Contracts;
using RecordRoom.Api.Application.Services;
using RecordRoom.Api.Domain;
using RecordRoom.Api.Infrastructure.Auth;
using RecordRoom.Api.Infrastructure.Cache;
using RecordRoom.Api.Infrastructure.Data;
using RecordRoom.Api.Infrastructure.Features;
using RecordRoom.Api.Infrastructure.Realtime;

namespace RecordRoom.Api.Tests;

/// <summary>
/// The barcode grammar is shared with record-room-frontend/src/lib/barcode.ts.
/// A scanner at a desk must be told it failed, never handed a half-understood
/// payload, so the rejection paths matter as much as the happy one.
/// </summary>
public class BarcodeGrammarTests
{
    /// <summary>
    /// Validation never touches the database, so the dependencies are passed as
    /// null rather than standing up a context for a pure string check.
    /// </summary>
    private static BarcodeService Service() => new(null!, null!);

    [Theory]
    [InlineData("RR|FILE|RF-0000124587", "File")]
    [InlineData("RR|SHELF|RM001A005SH01", "Shelf")]
    [InlineData("RR|ALMIRAH|RM001005", "Almirah")]
    [InlineData("RR|SECTION|SEC-A", "Section")]
    [InlineData("RR|ROOM|RM-001", "Room")]
    [InlineData("RR|AREA|AARI", "Area")]
    public async Task A_well_formed_payload_is_accepted(string value, string expectedSubject)
    {
        var result = await Service().Validate(new BarcodeValidateInput(value), default);

        Assert.True(result.Ok);
        Assert.NotNull(result.Payload);
        Assert.Equal(expectedSubject, result.Payload!.Subject);
        Assert.Equal(value, result.Payload.Value);
        Assert.Equal("Code128", result.Payload.Symbology);
    }

    [Theory]
    [InlineData("RR|WIDGET|X")]
    [InlineData("RR|FILEDROP|RF-1")]
    public async Task An_unknown_subject_code_is_refused(string value)
    {
        var result = await Service().Validate(new BarcodeValidateInput(value), default);

        Assert.False(result.Ok);
        Assert.Null(result.Payload);
        Assert.Contains("Unknown subject code", result.Message);
    }

    [Theory]
    [InlineData("not-a-payload")]
    [InlineData("FILE|RF-1")]
    [InlineData("XX|FILE|RF-1")]
    [InlineData("RR|FILE")]
    [InlineData("RR|FILE|RF-1|EXTRA")]
    public async Task A_payload_outside_the_grammar_is_refused(string value)
    {
        var result = await Service().Validate(new BarcodeValidateInput(value), default);

        Assert.False(result.Ok);
        Assert.Null(result.Payload);
        Assert.Contains("Unrecognised", result.Message);
    }

    [Theory]
    [InlineData("RR|FILE|   ")]
    [InlineData("RR|FILE|")]
    public async Task An_empty_value_is_refused_rather_than_accepted_as_blank(string value)
    {
        var result = await Service().Validate(new BarcodeValidateInput(value), default);

        Assert.False(result.Ok);
        Assert.Contains("empty value", result.Message);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData(null)]
    public async Task Nothing_scanned_yet_says_so_instead_of_claiming_a_bad_payload(string? value)
    {
        var result = await Service().Validate(new BarcodeValidateInput(value!), default);

        Assert.False(result.Ok);
        Assert.Contains("Nothing scanned", result.Message);
    }

    [Fact]
    public async Task A_qr_sticker_url_unwraps_to_the_same_payload_as_the_linear_label()
    {
        // The QR sticker carries the identical payload in a /scan?p= query, so a
        // desk can mix label printers without losing scanability.
        var linear = "RR|FILE|RF-0000124587";
        var url = Service().BuildQrUrl(linear);

        var fromUrl = await Service()
            .Validate(new BarcodeValidateInput(url), default);
        var fromLinear = await Service()
            .Validate(new BarcodeValidateInput(linear), default);

        Assert.True(fromUrl.Ok);
        Assert.Equal(fromLinear.Payload!.Value, fromUrl.Payload!.Value);
    }

    [Fact]
    public async Task Surrounding_whitespace_from_a_scanner_is_tolerated()
    {
        var result = await Service()
            .Validate(new BarcodeValidateInput("  RR|FILE|RF-0000124587  "), default)
            ;

        Assert.True(result.Ok);
        Assert.Equal("RR|FILE|RF-0000124587", result.Payload!.Value);
    }

    [Fact]
    public async Task Meta_reports_the_encoded_length_the_frontend_encoder_will_use()
    {
        var result = await Service()
            .Validate(new BarcodeValidateInput("RR|SHELF|RM001A005SH01"), default)
            ;

        // Matches buildPayload() in lib/barcode.ts.
        Assert.Equal("Code 128 · set B · 13 chars", result.Payload!.Meta);
    }
}

public class RealtimeGroupTests
{
    [Theory]
    [InlineData(true, false, false)]
    [InlineData(true, true, true)]
    [InlineData(false, true, false)]
    public void Map_upload_channel_requires_feature_and_file_read_grant(
        bool mapsEnabled, bool hasFileReadGrant, bool expected)
    {
        var flags = new TestFeatureFlags(mapsEnabled);
        var grants = hasFileReadGrant
            ? new HashSet<string>(["files.view"], StringComparer.Ordinal)
            : new HashSet<string>(StringComparer.Ordinal);

        Assert.Equal(expected, RealtimeChannelCatalog.CanRead(RealtimeChannels.Uploads, grants, flags));
    }

    [Fact]
    public void A_connection_is_placed_in_a_namespaced_group_per_channel()
    {
        // The namespace keeps these groups from colliding with anything else on
        // the same SignalR hub.
        var group = GroupNames.Of(["files", "dashboard"]);

        Assert.Equal("rr:files|rr:dashboard", group);
    }

    [Fact]
    public void Blank_and_duplicate_channels_are_dropped()
    {
        var group = GroupNames.Of(["files", "", "  ", "files", "issues"]);

        Assert.Equal("rr:files|rr:issues", group);
    }

    [Fact]
    public void No_channels_produces_no_group()
    {
        Assert.Equal(string.Empty, GroupNames.Of([]));
    }

    [Fact]
    public void Every_declared_channel_is_namespaced_when_subscribed_together()
    {
        var all = RealtimeChannels.All;

        var group = GroupNames.Of(all);

        foreach (var channel in all)
            Assert.Contains($"rr:{channel}", group);
    }

    [Fact]
    public void Caller_tokens_are_limited_to_the_server_catalog()
    {
        var channels = RealtimeChannelCatalog.Valid(
            [RealtimeChannels.Files, "unknown", "files|audit", "rr:audit", "FILES", "files"]);

        Assert.Equal(new[] { RealtimeChannels.Files }, channels);
    }

    [Fact]
    public void Null_channel_lists_are_treated_as_empty()
    {
        Assert.Empty(RealtimeChannelCatalog.Valid(null));
    }

    private sealed class TestFeatureFlags(bool mapsEnabled) : IFeatureFlags
    {
        public bool BarcodeEnabled => false;
        public bool RecordRoomEnabled => false;
        public bool MapsEnabled { get; } = mapsEnabled;
        public bool SupportEnabled => false;

        public bool IsEnabled(string featureKey) => featureKey == "maps" && MapsEnabled;

        public IReadOnlyDictionary<string, bool> Snapshot() => new Dictionary<string, bool>
        {
            ["barcode"] = BarcodeEnabled,
            ["recordRoom"] = RecordRoomEnabled,
            ["maps"] = MapsEnabled,
            ["support"] = SupportEnabled,
        };

        public void Apply(IReadOnlyDictionary<string, bool> overrides) { }
    }

    [Fact]
    public void Document_notifications_drop_identifier_summary_and_actor()
    {
        var notification = new RealtimeNotification(
            RealtimeChannels.Files, "file.document.uploaded", "document-7",
            "sensitive-filename.pdf uploaded", "Sensitive User", DateTime.UtcNow);

        var safe = RealtimePayloadSanitizer.Sanitize(notification);

        Assert.Equal(notification.Channel, safe.Channel);
        Assert.Equal(notification.Action, safe.Action);
        Assert.Null(safe.EntityId);
        Assert.Equal("A document was updated.", safe.Summary);
        Assert.Empty(safe.Actor);
    }

    [Fact]
    public void Digitization_scan_notifications_drop_scan_metadata_but_keep_invalidation_keys()
    {
        var notification = new RealtimeNotification(
            RealtimeChannels.Digitization, "page.processed", "scan-7",
            "Scan processed: restricted-name.pdf", "Sensitive User", DateTime.UtcNow);

        var safe = RealtimePayloadSanitizer.Sanitize(notification);

        Assert.Equal(notification.Channel, safe.Channel);
        Assert.Equal(notification.Action, safe.Action);
        Assert.Null(safe.EntityId);
        Assert.Equal("A digitization record was updated.", safe.Summary);
        Assert.Empty(safe.Actor);
    }

    [Fact]
    public void Legacy_file_notifications_keep_their_actor_and_summary()
    {
        var notification = new RealtimeNotification(
            RealtimeChannels.Files, "file.created", "file-7", "File created", "Operator", DateTime.UtcNow);

        Assert.Equal(notification, RealtimePayloadSanitizer.Sanitize(notification));
    }
}

public class AuditWriterDashboardMirrorTests
{
    private sealed class CurrentUserStub : ICurrentUserAccessor
    {
        public CurrentUser? User => new(1, "operator", "Operator", "Operator", null);
        public string UserName => "operator";
        public string Role => "Operator";
        public string Ip => "127.0.0.1";
        public bool IsInRole(Role role) => false;
    }

    private sealed class RecordingRealtime : IRealtimePublisher
    {
        public List<(string Channel, string Action, string? EntityId, string Summary, string Actor)> Calls { get; }
            = [];

        public Task PublishAsync(string channel, string action, string? entityId, string summary, string actor)
        {
            Calls.Add((channel, action, entityId, summary, actor));
            return Task.CompletedTask;
        }
    }

    [Fact]
    public async Task Dashboard_mirror_is_invalidation_only_while_origin_keeps_legacy_payload()
    {
        var realtime = new RecordingRealtime();
        var cache = new MemoryCacheService(new Microsoft.Extensions.Caching.Memory.MemoryCache(
            new Microsoft.Extensions.Caching.Memory.MemoryCacheOptions()));
        var writer = new AuditWriter(new CurrentUserStub(), realtime, cache);

        await writer.AnnounceAsync(RealtimeChannels.Files, "file.created", "file-22", "File 22 created");

        Assert.Equal(2, realtime.Calls.Count);
        Assert.Equal(
            (RealtimeChannels.Files, "file.created", "file-22", "File 22 created", "operator"),
            realtime.Calls[0]);
        Assert.Equal(
            (RealtimeChannels.Dashboard, "file.created", null, "Data changed.", string.Empty),
            realtime.Calls[1]);
    }
}

/// <summary>
/// A failure must carry the field that caused it, because the frontend binds
/// those messages to individual inputs rather than showing a banner.
/// </summary>
public class ResultTests
{
    [Fact]
    public void A_success_carries_its_value_and_no_errors()
    {
        var result = Result<int>.Ok(42);

        Assert.True(result.IsSuccess);
        Assert.Equal(42, result.Value);
        Assert.Empty(result.Errors);
    }

    [Fact]
    public void A_failure_names_the_offending_field()
    {
        var result = Result<int>.Fail("Shelf is full.", "shelfId");

        Assert.False(result.IsSuccess);
        var error = Assert.Single(result.Errors);
        Assert.Equal("Shelf is full.", error.Message);
        Assert.Equal("shelfId", error.Field);
    }

    [Fact]
    public void A_failure_is_not_distinguishable_from_a_real_default_by_its_value_alone()
    {
        // Pins the reason Value is typed T rather than T?. On an unconstrained
        // generic the ? is erased, so a failed int result used to be a silent 0
        // that no null check could catch.
        var failure = Result<int>.Fail("Shelf not found.", "shelfId");
        var success = Result<int>.Ok(0);

        Assert.Equal(failure.Value, success.Value);
        Assert.NotEqual(failure.IsSuccess, success.IsSuccess);
    }

    [Fact]
    public void Multiple_field_errors_are_preserved_in_order()
    {
        var result = Result<int>.Fail(
        [
            new FieldError("Barcode is required.", "fileBarcode"),
            new FieldError("Enter a four-digit year.", "year"),
        ]);

        Assert.False(result.IsSuccess);
        Assert.Equal(2, result.Errors.Count);
        Assert.Equal("fileBarcode", result.Errors[0].Field);
        Assert.Equal("year", result.Errors[1].Field);
    }

    [Fact]
    public void Reading_the_value_of_a_failure_explains_itself()
    {
        // ValueOrThrow is only reached on a programming error, so the message
        // has to say what actually went wrong.
        var result = Result<int>.Fail("Shelf not found.", "shelfId");

        var thrown = Assert.Throws<InvalidOperationException>(() => result.ValueOrThrow());
        Assert.Contains("Shelf not found.", thrown.Message);
    }

    [Fact]
    public void A_field_error_without_a_field_is_allowed()
    {
        // Form-level messages have no single input to attach to.
        var result = Result<int>.Fail("The import could not be staged.");

        Assert.Null(Assert.Single(result.Errors).Field);
    }
}
