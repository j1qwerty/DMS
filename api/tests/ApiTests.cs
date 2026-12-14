using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Xunit;

[assembly: CollectionBehavior(DisableTestParallelization = true)]

public sealed class ApiTests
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
}
