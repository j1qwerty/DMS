using System.Net;
using System.Net.Http.Json;
using Xunit;

public sealed class RecordConcurrencyApiTests
{
    [Fact]
    public async Task StaleRecordEditReturnsConflictWithoutChangingTheRecord()
    {
        using var client = ApiTestHost.NewClient();
        await ApiTestHost.SignIn(client, "maker", "Maker@123");
        var row = await ApiTestHost.Sample(client, "DEMO-RR-001");
        var id = ApiTestHost.Int(row);
        var before = await ApiTestHost.Read(await client.GetAsync($"/api/records/{id}"));

        var response = await client.PutAsJsonAsync($"/api/records/{id}", new
        {
            request = Guid.NewGuid(),
            version = ApiTestHost.Int(before, "version") - 1,
            title = "Stale write must not persist",
            department = ApiTestHost.Int(before, "department"),
            institution = ApiTestHost.Int(before, "institution"),
            kind = ApiTestHost.Int(before, "kind"),
            affiliation = ApiTestHost.Int(before, "affiliation"),
            size = ApiTestHost.Int(before, "size"),
            fields = new Dictionary<string, string>()
        });
        await ApiTestHost.Read(response, HttpStatusCode.Conflict);

        var after = await ApiTestHost.Read(await client.GetAsync($"/api/records/{id}"));
        Assert.Equal(before.GetProperty("title").GetString(), after.GetProperty("title").GetString());
        Assert.Equal(ApiTestHost.Int(before, "version"), ApiTestHost.Int(after, "version"));
    }
}
