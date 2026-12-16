using System.Net;
using System.Net.Http.Json;
using Xunit;

public sealed class IdentityApiTests
{
    [Fact]
    public async Task UnknownAndIncorrectLoginsHaveTheSamePublicFailure()
    {
        using var client = ApiTestHost.NewClient();
        var unknown = await client.PostAsJsonAsync("/api/login", new { login = "missing-user", password = "Wrong@123" });
        var incorrect = await client.PostAsJsonAsync("/api/login", new { login = "viewer", password = "Wrong@123" });

        Assert.Equal(HttpStatusCode.Unauthorized, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, incorrect.StatusCode);
        var unknownBody = await unknown.Content.ReadAsStringAsync();
        var incorrectBody = await incorrect.Content.ReadAsStringAsync();
        Assert.Equal(unknownBody, incorrectBody);
    }
}
