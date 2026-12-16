using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using Xunit;
using static ApiTestHost;

[CollectionDefinition("Document workflows")]
public sealed class DocumentWorkflows : ICollectionFixture<TestRecordAdmin> { }

// Share the cleanup login to stay within the API's per-minute authentication limit.
public sealed class TestRecordAdmin : IAsyncLifetime
{
    readonly HttpClient admin = NewClient();

    public async Task InitializeAsync() => await SignIn(admin, "demo-admin", "Admin@123");
    public Task DisposeAsync()
    {
        admin.Dispose();
        return Task.CompletedTask;
    }

    public async Task<TestRecord> CreateAsync(HttpClient maker)
    {
        var seed = await Sample(maker, "DEMO-RR-003");
        var source = await Read(await maker.GetAsync($"/api/records/{Int(seed)}"));
        var created = await Read(await maker.PostAsJsonAsync("/api/records", new
        {
            request = Guid.NewGuid(),
            title = "API test document " + Guid.NewGuid().ToString("N"),
            department = Int(source, "department"),
            institution = Int(source, "institution"),
            kind = Int(source, "kind"),
            affiliation = Int(source, "affiliation"),
            size = Int(source, "size")
        }));
        return new TestRecord(admin, maker, Int(created), Int(seed, "first"));
    }
}

public sealed class TestRecord(HttpClient admin, HttpClient maker, int id, int sourceId) : IAsyncDisposable
{
    internal static async Task PutChunk(HttpClient client, string path, long offset, byte[] bytes,
        string contentType = "application/octet-stream")
    {
        using var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        await ApiTestHost.Read(await client.PutAsync(path + "?offset=" + offset, content));
    }

    internal static object FinishBody(JsonElement record, Guid key, byte[] bytes, string name = "upload.pdf",
        string mime = "application/pdf", int? replaces = null) => new
    {
        name,
        mime,
        bytes = bytes.Length,
        sha = Convert.ToHexString(SHA256.HashData(bytes)),
        version = ApiTestHost.Int(record, "version"),
        batchId = record.GetProperty("batchId").ValueKind == JsonValueKind.Null
            ? (int?)null : ApiTestHost.Int(record, "batchId"),
        request = key,
        replaces
    };

    public int Id => id;
    public Task<byte[]> SamplePdfAsync() => maker.GetByteArrayAsync($"/api/files/{sourceId}/preview");

    public async Task<JsonElement> WaitForProcessingAsync(int assetId)
    {
        for (var attempt = 0; attempt < 60; attempt++)
        {
            var row = await Read(await maker.GetAsync($"/api/records/{id}"));
            var file = Assert.Single(row.GetProperty("files").EnumerateArray(), f => Int(f) == assetId);
            var state = file.GetProperty("state").GetString();
            Assert.True(state != "Failed", $"Processing failed for asset {assetId}: {file.GetProperty("error")}");
            if (state == "Completed") return row;
            await Task.Delay(1000);
        }
        throw new TimeoutException($"Asset {assetId} did not finish processing within 60 polls.");
    }

    public async ValueTask DisposeAsync()
    {
        var row = await Read(await admin.GetAsync($"/api/records/{id}"));
        await Read(await admin.PostAsJsonAsync($"/api/records/{id}/delete", new
        {
            version = Int(row, "version"), reason = "API integration test cleanup"
        }));
    }
}
