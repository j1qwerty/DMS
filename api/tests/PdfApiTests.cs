using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Xunit;

public sealed class PdfApiTests : IAsyncLifetime
{
    const string RecordNumber = "DEMO-RR-002";
    readonly HttpClient client = ApiTestHost.NewClient();
    readonly List<string> uploads = [];

    public async Task InitializeAsync() => await ApiTestHost.SignIn(client, "maker", "Maker@123");

    string UploadPath(int recordId, Guid key)
    {
        var path = $"/api/records/{recordId}/uploads/{key:D}";
        uploads.Add(path);
        return path;
    }

    // xUnit reports teardown errors separately from failures in the test body.
    public async Task DisposeAsync()
    {
        using (client)
        {
            await Task.WhenAll(uploads.Select(async path =>
            {
                using var response = await client.DeleteAsync(path);
                await ApiTestHost.Read(response);
            }));
        }
    }

    static async Task PutChunk(HttpClient client, string path, long offset, byte[] bytes,
        string contentType = "application/octet-stream")
    {
        using var content = new ByteArrayContent(bytes);
        content.Headers.ContentType = new MediaTypeHeaderValue(contentType);
        await ApiTestHost.Read(await client.PutAsync(path + "?offset=" + offset, content));
    }

    static object FinishBody(JsonElement record, Guid key, byte[] bytes, string name = "upload.pdf",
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

    [Fact]
    public async Task PdfUploadResumesByExactOffsetAndRetriesAreIdempotent()
    {
        var record = await ApiTestHost.Sample(client, RecordNumber);
        var recordId = ApiTestHost.Int(record);
        var sourceId = ApiTestHost.Int(record, "first");
        var bytes = await client.GetByteArrayAsync($"/api/files/{sourceId}/preview");
        Assert.True(bytes.AsSpan().StartsWith("%PDF-"u8));

        var key = Guid.NewGuid();
        var path = UploadPath(recordId, key);
        var split = bytes.Length / 2;
        await PutChunk(client, path, 0, bytes[..split]);
        var resume = await ApiTestHost.Read(await client.GetAsync(path));
        Assert.Equal(split, resume.GetProperty("offset").GetInt64());
        Assert.False(resume.GetProperty("complete").GetBoolean());

        var partialState = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        var incomplete = FinishBody(partialState, key, bytes);
        await ApiTestHost.Read(await client.PostAsJsonAsync(path + "/finish", incomplete),
            HttpStatusCode.BadRequest);
        var unchanged = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        Assert.Equal(partialState.GetProperty("files").GetArrayLength(),
            unchanged.GetProperty("files").GetArrayLength());

        await ApiTestHost.Read(await client.PutAsync(path + "?offset=0",
            new ByteArrayContent(bytes[split..]) { Headers = { ContentType = new("application/octet-stream") } }),
            HttpStatusCode.Conflict);
        await PutChunk(client, path, split, bytes[split..]);
        var complete = await ApiTestHost.Read(await client.GetAsync(path));
        Assert.Equal(bytes.Length, complete.GetProperty("offset").GetInt64());

        var before = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        var payload = FinishBody(before, key, bytes);
        var created = await ApiTestHost.Read(await client.PostAsJsonAsync(path + "/finish", payload));
        var retried = await ApiTestHost.Read(await client.PostAsJsonAsync(path + "/finish", payload));
        Assert.Equal(ApiTestHost.Int(created), ApiTestHost.Int(retried));
        var after = await ApiTestHost.Read(await client.GetAsync(path));
        Assert.True(after.GetProperty("complete").GetBoolean());
    }

    [Fact]
    public async Task SameFilenameAndBytesCanBeUploadedAsSeparateRequests()
    {
        using var downloader = ApiTestHost.NewClient();
        await ApiTestHost.SignIn(downloader, "demo-admin", "Admin@123");
        var record = await ApiTestHost.Sample(client, RecordNumber);
        var recordId = ApiTestHost.Int(record);
        // "first" can be a newly queued upload, which is locked for replacement.
        var initial = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        var original = Assert.Single(initial.GetProperty("files").EnumerateArray(), f =>
            f.GetProperty("current").GetBoolean() &&
            f.GetProperty("name").GetString() == RecordNumber + "-notes.pdf");
        var originalId = ApiTestHost.Int(original);
        var bytes = await downloader.GetByteArrayAsync($"/api/files/{originalId}/download");
        var firstKey = Guid.NewGuid();
        var secondKey = Guid.NewGuid();
        var replacementKey = Guid.NewGuid();
        var firstPath = UploadPath(recordId, firstKey);
        var secondPath = UploadPath(recordId, secondKey);
        var replacementPath = UploadPath(recordId, replacementKey);
        await PutChunk(client, firstPath, 0, bytes);
        var detail = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        var first = await ApiTestHost.Read(await client.PostAsJsonAsync(firstPath + "/finish",
            FinishBody(detail, firstKey, bytes, "same-name.pdf")));

        await PutChunk(client, secondPath, 0, bytes);
        detail = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        var second = await ApiTestHost.Read(await client.PostAsJsonAsync(secondPath + "/finish",
            FinishBody(detail, secondKey, bytes, "same-name.pdf")));

        Assert.NotEqual(ApiTestHost.Int(first), ApiTestHost.Int(second));
        Assert.Equal(ApiTestHost.Int(original, "count"), ApiTestHost.Int(first, "count"));
        Assert.Equal(ApiTestHost.Int(original, "count"), ApiTestHost.Int(second, "count"));

        await PutChunk(client, replacementPath, 0, bytes);
        var beforeRejectedReplacement = await ApiTestHost.Read(
            await client.GetAsync($"/api/records/{recordId}"));
        await ApiTestHost.Read(await client.PostAsJsonAsync(replacementPath + "/finish",
            FinishBody(beforeRejectedReplacement, replacementKey, bytes, "replacement.pdf",
                replaces: originalId)), HttpStatusCode.Conflict);
        var afterRejectedReplacement = await ApiTestHost.Read(
            await client.GetAsync($"/api/records/{recordId}"));
        Assert.Equal(beforeRejectedReplacement.GetProperty("files").GetArrayLength(),
            afterRejectedReplacement.GetProperty("files").GetArrayLength());
        Assert.Equal(beforeRejectedReplacement.GetProperty("version").GetInt32(),
            afterRejectedReplacement.GetProperty("version").GetInt32());
    }

    [Fact]
    public async Task InvalidPdfAndMismatchedMetadataDoNotCreateAnAsset()
    {
        var record = await ApiTestHost.Sample(client, RecordNumber);
        var recordId = ApiTestHost.Int(record);
        var before = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        var filesBefore = before.GetProperty("files").GetArrayLength();

        var invalidBytes = "%PDF-1.7\ntruncated"u8.ToArray();
        var invalidKey = Guid.NewGuid();
        var invalidPath = UploadPath(recordId, invalidKey);
        var mismatchKey = Guid.NewGuid();
        var mismatchPath = UploadPath(recordId, mismatchKey);
        await PutChunk(client, invalidPath, 0, invalidBytes);
        var body = FinishBody(before, invalidKey, invalidBytes);
        await ApiTestHost.Read(await client.PostAsJsonAsync(invalidPath + "/finish", body),
            HttpStatusCode.BadRequest);

        var valid = await client.GetByteArrayAsync($"/api/files/{ApiTestHost.Int(record, "first")}/preview");
        await PutChunk(client, mismatchPath, 0, valid);
        var latest = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        await ApiTestHost.Read(await client.PostAsJsonAsync(mismatchPath + "/finish",
            FinishBody(latest, mismatchKey, valid, "wrong.txt")), HttpStatusCode.BadRequest);

        var after = await ApiTestHost.Read(await client.GetAsync($"/api/records/{recordId}"));
        Assert.Equal(filesBefore, after.GetProperty("files").GetArrayLength());
        Assert.Equal(before.GetProperty("version").GetInt32(), after.GetProperty("version").GetInt32());
    }

    [Fact]
    public async Task UploadRejectsEmptyWrongTypeAndOversizedChunksAndEnforcesCaptureAccess()
    {
        var record = await ApiTestHost.Sample(client, RecordNumber);
        var path = UploadPath(ApiTestHost.Int(record), Guid.NewGuid());
        using (var empty = new ByteArrayContent([]))
        {
            empty.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            await ApiTestHost.Read(await client.PutAsync(path + "?offset=0", empty), HttpStatusCode.BadRequest);
        }
        using (var wrongType = new ByteArrayContent([1, 2, 3]))
        {
            wrongType.Headers.ContentType = new MediaTypeHeaderValue("text/plain");
            // Routing can reject the media type before the chunk handler validates it.
            using var rejected = await client.PutAsync(path + "?offset=0", wrongType);
            if (rejected.StatusCode != HttpStatusCode.UnsupportedMediaType)
            {
                var error = await ApiTestHost.Read(rejected, HttpStatusCode.BadRequest);
                Assert.Equal("Invalid chunk size", error.GetProperty("detail").GetString());
            }
        }
        using (var tooLarge = new ByteArrayContent(new byte[2 * 1024 * 1024 + 1]))
        {
            tooLarge.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            await ApiTestHost.Read(await client.PutAsync(path + "?offset=0", tooLarge), HttpStatusCode.BadRequest);
        }
        using (var atLimit = new ByteArrayContent(new byte[2 * 1024 * 1024]))
        {
            atLimit.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            var accepted = await ApiTestHost.Read(await client.PutAsync(path + "?offset=0", atLimit));
            Assert.Equal(2 * 1024 * 1024, accepted.GetProperty("offset").GetInt64());
        }

        using var viewer = ApiTestHost.NewClient();
        await ApiTestHost.SignIn(viewer, "viewer", "Viewer@123");
        await ApiTestHost.Read(await viewer.GetAsync(path), HttpStatusCode.Forbidden);
        using var chunk = new ByteArrayContent([1]);
        chunk.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        await ApiTestHost.Read(await viewer.PutAsync(path + "?offset=0", chunk), HttpStatusCode.Forbidden);
    }
}
