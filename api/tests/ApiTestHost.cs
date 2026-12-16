using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;

/// <summary>HTTP helpers for integration tests against a disposable loopback API.</summary>
public static class ApiTestHost
{
    public static HttpClient NewClient()
    {
        var address = Environment.GetEnvironmentVariable("DMS_TEST_URL");
        Assert.True(Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.IsLoopback,
            "Set DMS_TEST_URL to the running disposable loopback API. See api/README.md.");
        return new HttpClient(new HttpClientHandler { AllowAutoRedirect = false })
        {
            BaseAddress = uri,
            Timeout = TimeSpan.FromSeconds(25),
            DefaultRequestHeaders = { { "X-Dms", "1" } }
        };
    }

    public static async Task<JsonElement> Read(HttpResponseMessage response, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var content = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == expected,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri?.AbsolutePath}: expected {(int)expected}, received {(int)response.StatusCode}. " +
            (response.IsSuccessStatusCode ? "" : content));
        if (content.Length == 0) return default;
        using var json = JsonDocument.Parse(content);
        return json.RootElement.Clone();
    }

    public static async Task<JsonElement> SignIn(HttpClient client, string login, string password)
    {
        var session = await Read(await client.PostAsJsonAsync("/api/login", new { login, password }));
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.GetProperty("token").GetString());
        return session.GetProperty("profile");
    }

    public static async Task<JsonElement> Sample(HttpClient client, string number)
    {
        var list = await Read(await client.GetAsync("/api/records?number=" + Uri.EscapeDataString(number)));
        return Assert.Single(list.GetProperty("items").EnumerateArray(), x => x.GetProperty("number").GetString() == number);
    }

    public static int Int(JsonElement row, string name = "id") => row.GetProperty(name).GetInt32();
}
