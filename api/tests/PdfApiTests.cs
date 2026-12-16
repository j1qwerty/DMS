using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using static TestRecord;
using System.Text.Json;
using Xunit;

[Collection("Document workflows")]
public sealed class PdfApiTests(TestRecordAdmin admin) : IAsyncLifetime
{
    TestRecord? draft;
    TestRecord Draft => draft ?? throw new InvalidOperationException("Test record was not created.");
    readonly HttpClient client = ApiTestHost.NewClient();
    readonly List<string> uploads = [];

    public async Task InitializeAsync()
    {
        await ApiTestHost.SignIn(client, "maker", "Maker@123");
        draft = await admin.CreateAsync(client);
    }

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
        await using (draft)
        {
            await Task.WhenAll(uploads.Select(async path =>
            {
                using var response = await client.DeleteAsync(path);
                await ApiTestHost.Read(response);
            }));
        }
    }

    [Fact]
    public async Task PdfUploadResumesByExactOffsetAndRetriesAreIdempotent()
    {
        var recordId = Draft.Id;
        var bytes = await Draft.SamplePdfAsync();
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
        var recordId = Draft.Id;
        var bytes = await Draft.SamplePdfAsync();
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
        Assert.Equal(2, ApiTestHost.Int(first, "count"));
        Assert.Equal(2, ApiTestHost.Int(second, "count"));
        var originalId = ApiTestHost.Int(first);
        await Draft.WaitForProcessingAsync(originalId);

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
        var recordId = Draft.Id;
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

        var valid = await Draft.SamplePdfAsync();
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
        var path = UploadPath(Draft.Id, Guid.NewGuid());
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
