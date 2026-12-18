using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit;

[assembly: CollectionBehavior(DisableTestParallelization = true)]

[Collection("Document workflows")]
public sealed class ApiTests(TestRecordAdmin admin)
{
    static HttpClient NewClient()
    {
        var address = Environment.GetEnvironmentVariable("DMS_TEST_URL");
        Assert.True(Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.IsLoopback,
            "Set DMS_TEST_URL to the running disposable loopback API. See api/README.md.");
        return new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        {
            BaseAddress = uri, Timeout = TimeSpan.FromSeconds(25),
            DefaultRequestHeaders = { { "X-Dms", "1" } }
        };
    }

    static async Task<JsonElement> Read(HttpResponseMessage response, HttpStatusCode status = HttpStatusCode.OK)
    {
        var content = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == status,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri?.AbsolutePath}: expected {(int)status}, received {(int)response.StatusCode}. " +
            (response.IsSuccessStatusCode ? "" : content));
        if (content.Length == 0) return default;
        using var json = JsonDocument.Parse(content);
        return json.RootElement.Clone();
    }

    static async Task<JsonElement> SignIn(HttpClient client, string login, string password)
    {
        var session = await Read(await client.PostAsJsonAsync("/api/login", new { login, password }));
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.GetProperty("token").GetString());
        return session.GetProperty("profile");
    }

    [Fact]
    public async Task HealthAndApiReferenceAreAvailable()
    {
        using var client = NewClient();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
        var scalar = await client.GetAsync("/scalar");
        if (scalar.StatusCode is HttpStatusCode.Found or HttpStatusCode.TemporaryRedirect or HttpStatusCode.PermanentRedirect)
        {
            Assert.True(scalar.Headers.Location is { IsAbsoluteUri: false });
            scalar = await client.GetAsync(scalar.Headers.Location);
        }
        Assert.Equal(HttpStatusCode.OK, scalar.StatusCode);
        var openApi = await Read(await client.GetAsync("/openapi/v1.json"));
        Assert.True(openApi.GetProperty("paths").TryGetProperty("/api/demo-accounts", out _));
        Assert.True(openApi.GetProperty("paths").TryGetProperty("/api/records", out _));
    }

    [Theory]
    [InlineData("demo-superadmin", "SuperAdmin@123", "Super Admin", "settings.manage")]
    [InlineData("demo-admin", "Admin@123", "Administrator", "users.manage")]
    [InlineData("maker", "Maker@123", "Data Entry Operator", "studio.edit")]
    [InlineData("reviewer", "Reviewer@123", "Verifier", "review.approve")]
    [InlineData("uploader", "Uploader@123", "Upload Operator", "delivery.queue")]
    [InlineData("viewer", "Viewer@123", "Viewer", "documents.preview")]
    [InlineData("auditor", "Auditor@123", "Auditor", "audit.view")]
    public async Task ListedDemoCredentialsOpenEachWorkspace(string login, string password, string role, string right)
    {
        using var client = NewClient();
        var response = await client.GetAsync("/api/demo-accounts");
        Assert.True(response.Headers.CacheControl?.NoStore);
        var shortcuts = await Read(response);
        Assert.Equal(7, shortcuts.GetArrayLength());
        var shortcut = Assert.Single(shortcuts.EnumerateArray(), x => x.GetProperty("login").GetString() == login);
        Assert.Equal(password, shortcut.GetProperty("password").GetString());
        Assert.Equal(role, shortcut.GetProperty("role").GetString());

        var me = await SignIn(client, login, password);
        Assert.Equal(role, me.GetProperty("role").GetString());
        Assert.False(me.GetProperty("forced").GetBoolean());
        Assert.Contains(me.GetProperty("rights").EnumerateArray(), item => item.GetString() == right);
        await Read(await client.GetAsync("/api/catalog"));
    }

    [Fact]
    public async Task AnonymousRequestAndViewerAdministrationAreDenied()
    {
        using var client = NewClient();
        await Read(await client.GetAsync("/api/records"), HttpStatusCode.Unauthorized);
        await Read(await client.PostAsync("/api/refresh", null), HttpStatusCode.Unauthorized);
        await SignIn(client, "viewer", "Viewer@123");
        await Read(await client.GetAsync("/api/audit"), HttpStatusCode.Forbidden);
        await Read(await client.GetAsync("/api/settings"), HttpStatusCode.Forbidden);
        await Read(await client.PostAsJsonAsync("/api/records", new { title = "Denied" }), HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task RefreshAndLogoutUseRealSessions()
    {
        using var client = NewClient();
        await SignIn(client, "viewer", "Viewer@123");
        var session = await Read(await client.PostAsync("/api/refresh", null));
        client.DefaultRequestHeaders.Authorization = new("Bearer", session.GetProperty("token").GetString());
        await Read(await client.GetAsync("/api/me"));
        await Read(await client.PostAsync("/api/logout", null), HttpStatusCode.NoContent);
        await Read(await client.GetAsync("/api/me"), HttpStatusCode.Unauthorized);
        await Read(await client.PostAsync("/api/refresh", null), HttpStatusCode.Unauthorized);
    }

    [Fact]
    public async Task ReviewerCanFindWorkflowFixturesAndAuditorCanFilterSeedEvents()
    {
        using var reviewer = NewClient();
        await SignIn(reviewer, "reviewer", "Reviewer@123");
        var review = await Read(await reviewer.GetAsync("/api/records?review=true&q=River%20bridge"));
        Assert.Contains(review.GetProperty("items").EnumerateArray(),
            row => row.GetProperty("status").GetString() == "Pending Verification");
        using var auditor = NewClient();
        await SignIn(auditor, "auditor", "Auditor@123");
        var activity = await Read(await auditor.GetAsync("/api/audit?tab=records&action=records.seed&result=success"));
        Assert.True(activity.GetProperty("total").GetInt32() >= 8);
    }

    [Fact]
    public async Task SeededPdfCanBeFoundOnItsSecondPageAndPreviewed()
    {
        using var client = NewClient();
        await SignIn(client, "viewer", "Viewer@123");
        var search = await Read(await client.GetAsync("/api/records?q=Cedar%20Index"));
        var hits = search.GetProperty("hits").EnumerateArray().ToArray();
        Assert.True(hits.Length >= 6);
        var hit = hits[0];
        Assert.Equal(2, hit.GetProperty("page").GetInt32());
        var file = hit.GetProperty("assetId").GetInt32();
        var page = await Read(await client.GetAsync($"/api/files/{file}/pages/2"));
        var pageText = page.GetProperty("native").GetString()!;
        Assert.Contains("Cedar Index", Regex.Replace(pageText, @"\s+", " "));
        var matchingPages = await Read(await client.GetAsync($"/api/files/{file}/matches?q=Cedar%20%20Index"));
        Assert.Contains(matchingPages.EnumerateArray(), match => match.GetInt32() == 2);
        Assert.NotEqual("[]", page.GetProperty("nativeBoxes").GetString());
        var bytes = await client.GetByteArrayAsync($"/api/files/{file}/preview");
        Assert.True(bytes.AsSpan().StartsWith("%PDF-"u8));
        await Read(await client.GetAsync($"/api/files/{file}/download"), HttpStatusCode.Forbidden);
    }
    static int Int(JsonElement row, string name = "id") => row.GetProperty(name).GetInt32();

    static async Task<JsonElement> Sample(HttpClient client, string number)
    {
        var list = await Read(await client.GetAsync("/api/records?number=" + number));
        return Assert.Single(list.GetProperty("items").EnumerateArray(), x => x.GetProperty("number").GetString() == number);
    }

    [Fact]
    public async Task MixedAttachmentsAreIndependentAndCannotBeMerged()
    {
        using var client = NewClient();
        await SignIn(client, "maker", "Maker@123");
        var row = await Sample(client, "DEMO-RR-009");
        Assert.Equal(1, Int(row, "documents"));
        Assert.Equal(1, Int(row, "maps"));
        var doc = Int(row, "first");
        var map = Int(row, "firstMap");
        Assert.NotEqual(doc, map);
        var layout = await Read(await client.GetAsync($"/api/files/{doc}/studio"));
        await Read(await client.PutAsJsonAsync($"/api/files/{doc}/studio", new
        {
            version = Int(layout, "version"), recordVersion = Int(row, "version"), action = "append", source = map
        }), HttpStatusCode.BadRequest);
        var byMap = await Read(await client.GetAsync("/api/records?category=maps&number=DEMO-RR-009"));
        Assert.Equal(1, Int(byMap, "total"));
        var job = await Sample(client, "DEMO-RR-006");
        var detail = await Read(await client.GetAsync($"/api/records/{Int(job)}"));
        Assert.Contains(detail.GetProperty("events").EnumerateArray(), e =>
            e.GetProperty("action").GetString() == "enqueue" &&
            e.GetProperty("after").GetString() == "Upload Pending");
        var office = job.GetProperty("office");
        // A developer may already have confirmed this seeded delivery.
        if (office.GetProperty("status").GetString() == "Succeeded")
        {
            Assert.Equal("Uploaded", job.GetProperty("status").GetString());
            Assert.False(string.IsNullOrWhiteSpace(office.GetProperty("receipt").GetString()));
        }
        else
        {
            Assert.Equal("Pending", office.GetProperty("status").GetString());
            Assert.Equal("Upload Pending", job.GetProperty("status").GetString());
        }
    }

    [Fact]
    public async Task DeleteRequiresReasonAndRecoveryRestoresVisibilityAndWorkflow()
    {
        using var client = NewClient();
        var profile = await SignIn(client, "demo-admin", "Admin@123");
        var row = await Sample(client, "DEMO-RR-004");
        var id = Int(row);
        var url = $"/api/records/{id}";
        var version = Int(row, "version");
        await Read(await client.PostAsJsonAsync(url + "/delete", new { version, reason = "  " }), HttpStatusCode.BadRequest);
        await Read(await client.PostAsJsonAsync(url + "/delete", new { version, reason = "Duplicate scan" }));
        await Read(await client.GetAsync(url), HttpStatusCode.NotFound);
        await Read(await client.GetAsync($"/api/files/{Int(row, "first")}/preview"), HttpStatusCode.NotFound);
        var bin = await Read(await client.GetAsync("/api/records/deleted?q=DEMO-RR-004"));
        var item = Assert.Single(bin.GetProperty("items").EnumerateArray());
        Assert.Equal("Duplicate scan", item.GetProperty("deletion").GetProperty("reason").GetString());
        Assert.Equal(item.GetProperty("deletedAt").GetDateTimeOffset().AddDays(Int(profile, "retentionDays")),
            item.GetProperty("expires").GetDateTimeOffset());
        await Read(await client.PostAsJsonAsync(url + "/recover", new { version, reason = "Stale" }), HttpStatusCode.Conflict);
        await Read(await client.PostAsJsonAsync(url + "/recover", new { version = Int(item, "version"), reason = "Unique copy" }));
        var restored = await Sample(client, "DEMO-RR-004");
        Assert.Equal(Int(row, "first"), Int(restored, "first"));
        Assert.Equal(row.GetProperty("status").GetString(), restored.GetProperty("status").GetString());
        using var viewer = NewClient();
        await SignIn(viewer, "viewer", "Viewer@123");
        await Read(await viewer.GetAsync("/api/records/deleted"), HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task RetentionIsValidatedAndSwitchesPersist()
    {
        using var client = NewClient();
        await SignIn(client, "demo-superadmin", "SuperAdmin@123");
        var settings = await Read(await client.GetAsync("/api/settings"));
        var body = JsonSerializer.Deserialize<Dictionary<string,object>>(settings)!;
        body["retentionDays"] = 0;
        await Read(await client.PutAsJsonAsync("/api/settings", body), HttpStatusCode.BadRequest);
        body["retentionDays"] = 45;
        body["maps"] = false;
        await Read(await client.PutAsJsonAsync("/api/settings", body));
        var changed = await Read(await client.GetAsync("/api/settings"));
        body = JsonSerializer.Deserialize<Dictionary<string,object>>(settings)!;
        body["version"] = Int(changed, "version");
        await Read(await client.PutAsJsonAsync("/api/settings", body));
        Assert.False(changed.GetProperty("maps").GetBoolean());
        Assert.Equal(45, Int(changed, "retentionDays"));
    }

    [Fact]
    public async Task StudioImageAppendIsAtomicAndPreservesEveryOriginalPage()
    {
        using var client = NewClient();
        await SignIn(client, "maker", "Maker@123");
        await using var draft = await admin.CreateAsync(client);
        var record = $"/api/records/{draft.Id}";
        var seed = await draft.SamplePdfAsync();
        var key = Guid.NewGuid();
        var upload = record + "/uploads/" + key;
        var empty = await Read(await client.GetAsync(record));
        await TestRecord.PutChunk(client, upload, 0, seed);
        var uploaded = await Read(await client.PostAsJsonAsync(upload + "/finish",
            TestRecord.FinishBody(empty, key, seed)));
        var original = Int(uploaded);
        var row = await draft.WaitForProcessingAsync(original);
        var studio = $"/api/files/{original}/studio";
        var pdf = await client.GetByteArrayAsync($"/api/files/{original}/preview");
        var image = await client.GetByteArrayAsync($"/api/files/{original}/render/1?width=700");
        var initial = await Read(await client.GetAsync(studio));
        var count = initial.GetProperty("pages").GetArrayLength();
        var path = record + "/uploads/" + Guid.NewGuid();
        using var content = new ByteArrayContent(image);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        await Read(await client.PutAsync(path + "?offset=0", content));
        object Body(int last) => new
        {
            name = "append.jpg", mime = "image/jpeg", bytes = image.Length,
            sha = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(image)),
            version = Int(row, "version"), batchId = row.GetProperty("batchId"), sourceOnly = true, studioFile = original,
            edit = new { action = "append", first = 1, last, version = Int(initial, "version"), recordVersion = Int(row, "version") }
        };
        var before = await Read(await client.GetAsync(record));
        await Read(await client.PostAsJsonAsync(path + "/finish", Body(2)), HttpStatusCode.BadRequest);
        var after = await Read(await client.GetAsync(record));
        Assert.Equal(before.GetProperty("files").GetArrayLength(), after.GetProperty("files").GetArrayLength());
        var layout = await Read(await client.PostAsJsonAsync(path + "/finish", Body(1)));
        var pages = layout.GetProperty("pages");
        Assert.Equal(count + 1, pages.GetArrayLength());
        Assert.Equal(original, Int(pages[0], "file"));
        var source = Int(pages[count], "file");
        Assert.NotEqual(original, source);
        for (var attempt = 0; attempt < 60; attempt++)
        {
            after = await Read(await client.GetAsync(record));
            var scan = Assert.Single(after.GetProperty("files").EnumerateArray(), x => Int(x) == source);
            if (scan.GetProperty("state").GetString() is "Completed" or "Failed") break;
            await Task.Delay(1000);
        }
        var result = await Read(await client.PostAsJsonAsync($"/api/files/{original}/publish", new
        {
            version = Int(layout, "version"), recordVersion = Int(after, "version"), request = Guid.NewGuid(),
            compress = false, reason = "Add final inspection sheet"
        }));
        var final = await Read(await client.GetAsync(record));
        var files = final.GetProperty("files").EnumerateArray().ToArray();
        var current = Assert.Single(files, f => Int(f) == Int(result));
        Assert.True(current.GetProperty("current").GetBoolean());
        Assert.Equal(original, Int(current, "parentId"));
        var previous = Assert.Single(files, f => Int(f) == original);
        Assert.False(previous.GetProperty("current").GetBoolean());
        var expectedCurrent = before.GetProperty("files").EnumerateArray()
            .Where(f => f.GetProperty("current").GetBoolean() && Int(f) != original)
            .Select(f => Int(f)).Append(Int(result)).Order().ToArray();
        Assert.Equal(expectedCurrent, files.Where(f => f.GetProperty("current").GetBoolean())
            .Select(f => Int(f)).Order().ToArray());
        Assert.Equal(count + 1, Int(current, "count"));
        Assert.Equal(pdf, await client.GetByteArrayAsync($"/api/files/{original}/preview"));
        var merged = await client.GetByteArrayAsync($"/api/files/{Int(result)}/preview");
        Assert.True(merged.AsSpan().StartsWith("%PDF-"u8));
        Assert.True(merged.Length > pdf.Length);
        for (var attempt = 0; attempt < 60; attempt++)
        {
            var indexed = await client.GetAsync($"/api/files/{Int(result)}/pages/2");
            if (indexed.IsSuccessStatusCode)
            {
                var page = await Read(indexed);
                Assert.Contains("Cedar Index", Regex.Replace(page.GetProperty("native").GetString()!, @"\s+", " "));
                return;
            }
            await Task.Delay(1000);
        }
        Assert.Fail("The previous second page was not indexed in the published PDF.");
    }

    [Fact]
    public async Task StudioReorderSkipsReprocessingWhileAddedAndReplacedPagesReprocessOnlyEditedPages()
    {
        using var client = NewClient();
        using var auditor = NewClient();
        await SignIn(client, "maker", "Maker@123");
        await SignIn(auditor, "auditor", "Auditor@123");
        await using var draft = await admin.CreateAsync(client);
        var recordUrl = $"/api/records/{draft.Id}";

        var seed = await draft.SamplePdfAsync();
        var key = Guid.NewGuid();
        var upload = recordUrl + "/uploads/" + key;
        var empty = await Read(await client.GetAsync(recordUrl));
        await TestRecord.PutChunk(client, upload, 0, seed);
        var uploaded = await Read(await client.PostAsJsonAsync(upload + "/finish",
            TestRecord.FinishBody(empty, key, seed)));
        var original = Int(uploaded);
        var row = await draft.WaitForProcessingAsync(original);

        var origP1 = await Read(await client.GetAsync($"/api/files/{original}/pages/1"));
        var origP2 = await Read(await client.GetAsync($"/api/files/{original}/pages/2"));
        Assert.Contains("Cedar Index", Regex.Replace(origP2.GetProperty("native").GetString()!, @"\s+", " "));

        // 1. Reorder only: move page 1 (index 0) to index 1. No page content changed.
        var studioUrl = $"/api/files/{original}/studio";
        var initial = await Read(await client.GetAsync(studioUrl));
        var moved = await Read(await client.PutAsJsonAsync(studioUrl, new
        {
            version = Int(initial, "version"),
            recordVersion = Int(row, "version"),
            action = "move",
            index = 0,
            to = 1
        }));
        var movedPages = moved.GetProperty("pages").EnumerateArray().ToArray();
        Assert.Equal(2, movedPages.Length);
        Assert.All(movedPages, p => Assert.False(p.GetProperty("edited").GetBoolean()));

        row = await Read(await client.GetAsync(recordUrl));
        var reordered = await Read(await client.PostAsJsonAsync($"/api/files/{original}/publish", new
        {
            version = Int(moved, "version"),
            recordVersion = Int(row, "version"),
            request = Guid.NewGuid(),
            compress = false,
            reason = "Reorder pages only"
        }));
        var edition2Id = Int(reordered);

        // Reordered edition completes immediately without reprocessing OCR on either page.
        var afterReorder = await Read(await client.GetAsync(recordUrl));
        var edition2File = Assert.Single(afterReorder.GetProperty("files").EnumerateArray(), f => Int(f) == edition2Id);
        Assert.Equal("Completed", edition2File.GetProperty("state").GetString());
        Assert.Equal(2, Int(edition2File, "progress"));

        var ed2P1 = await Read(await client.GetAsync($"/api/files/{edition2Id}/pages/1"));
        var ed2P2 = await Read(await client.GetAsync($"/api/files/{edition2Id}/pages/2"));
        Assert.Equal(origP2.GetProperty("native").GetString(), ed2P1.GetProperty("native").GetString());
        Assert.Equal(origP1.GetProperty("native").GetString(), ed2P2.GetProperty("native").GetString());

        var reorderAudit = await Read(await auditor.GetAsync($"/api/audit?record={draft.Id}&tab=ocr&take=100"));
        Assert.DoesNotContain(reorderAudit.GetProperty("items").EnumerateArray(), e =>
            e.GetProperty("target").GetString()!.StartsWith($"/files/{edition2Id}", StringComparison.Ordinal));

        // 2. Replace page 1 (index 0) and append a new page (index 2) from a new upload, keeping page 2 unedited.
        var image = await client.GetByteArrayAsync($"/api/files/{edition2Id}/render/1?width=700");
        async Task<JsonElement> ImportImage(string action, int index, JsonElement layoutRow, JsonElement recRow)
        {
            var path = recordUrl + "/uploads/" + Guid.NewGuid();
            using var content = new ByteArrayContent(image);
            content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            await Read(await client.PutAsync(path + "?offset=0", content));
            return await Read(await client.PostAsJsonAsync(path + "/finish", new
            {
                name = $"{action}.jpg",
                mime = "image/jpeg",
                bytes = image.Length,
                sha = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(image)),
                version = Int(recRow, "version"),
                batchId = recRow.GetProperty("batchId"),
                sourceOnly = true,
                studioFile = edition2Id,
                edit = new { action, index, first = 1, last = 1, version = Int(layoutRow, "version"), recordVersion = Int(recRow, "version") }
            }));
        }

        var ed2Studio = await Read(await client.GetAsync($"/api/files/{edition2Id}/studio"));
        var replaced = await ImportImage("replace", 0, ed2Studio, afterReorder);
        var recAfterReplace = await Read(await client.GetAsync(recordUrl));
        var appended = await ImportImage("append", 0, replaced, recAfterReplace);

        var finalPages = appended.GetProperty("pages").EnumerateArray().ToArray();
        Assert.Equal(3, finalPages.Length);
        Assert.True(finalPages[0].GetProperty("edited").GetBoolean());
        Assert.False(finalPages[1].GetProperty("edited").GetBoolean());
        Assert.True(finalPages[2].GetProperty("edited").GetBoolean());

        // Wait for sourceOnly imports to finish indexing before publishing.
        var srcIds = finalPages.Select(p => Int(p, "file")).Where(fid => fid != edition2Id).Distinct().ToArray();
        foreach (var srcId in srcIds)
            await draft.WaitForProcessingAsync(srcId);

        var recBeforePublish3 = await Read(await client.GetAsync(recordUrl));
        var published3 = await Read(await client.PostAsJsonAsync($"/api/files/{edition2Id}/publish", new
        {
            version = Int(appended, "version"),
            recordVersion = Int(recBeforePublish3, "version"),
            request = Guid.NewGuid(),
            compress = false,
            reason = "Replace page 1 and append page 3"
        }));
        var edition3Id = Int(published3);
        await draft.WaitForProcessingAsync(edition3Id);

        // Unchanged page 2 retains inherited native text; only edited pages 1 and 3 were reprocessed.
        var ed3P2 = await Read(await client.GetAsync($"/api/files/{edition3Id}/pages/2"));
        Assert.Equal(ed2P2.GetProperty("native").GetString(), ed3P2.GetProperty("native").GetString());

        var ed3Audit = await Read(await auditor.GetAsync($"/api/audit?record={draft.Id}&tab=ocr&take=100"));
        var ocrTargets = ed3Audit.GetProperty("items").EnumerateArray()
            .Where(e => e.GetProperty("action").GetString()!.StartsWith("ocr.", StringComparison.Ordinal)
                && e.GetProperty("target").GetString()!.StartsWith($"/files/{edition3Id}/pages/", StringComparison.Ordinal))
            .Select(e => e.GetProperty("target").GetString()!)
            .OrderBy(t => t, StringComparer.Ordinal)
            .ToArray();
        Assert.Equal([$"/files/{edition3Id}/pages/1", $"/files/{edition3Id}/pages/3"], ocrTargets);
    }
}
