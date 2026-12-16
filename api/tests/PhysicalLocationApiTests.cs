using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;
using static ApiTestHost;

[Collection("Document workflows")]
public sealed class PhysicalLocationApiTests
{
    [Fact]
    public async Task CapacityRollsUpAndOnlyEmptyCurrentVersionLocationsCanBeDeleted()
    {
        using var root = NewClient();
        await SignIn(root, "demo-superadmin", "SuperAdmin@123");
        var settings = await Read(await root.GetAsync("/api/settings"));
        var body = JsonSerializer.Deserialize<Dictionary<string,object>>(settings)!;
        body["physical"] = true;
        await Read(await root.PutAsJsonAsync("/api/settings", body));
        var suffix = Guid.NewGuid().ToString("N");
        var created = new List<int>();
        async Task<JsonElement> Find(int id)
        {
            var rows = await Read(await root.GetAsync("/api/locations"));
            return Assert.Single(rows.EnumerateArray(), x => Int(x.GetProperty("place")) == id);
        }
        try
        {
            var catalog = await Read(await root.GetAsync("/api/catalog"));
            var dept = Int(catalog.GetProperty("masters").EnumerateArray().First(x => x.GetProperty("group").GetString() == "Department" && x.GetProperty("active").GetBoolean()));
            async Task<int> Add(string kind, int level, int? parent, int? capacity = null)
            {
                var name = kind + suffix;
                await Read(await root.PostAsJsonAsync("/api/locations", new { name, level, parent, department = dept, capacity, state = "Active" }));
                var rows = await Read(await root.GetAsync("/api/locations"));
                var id = Int(Assert.Single(rows.EnumerateArray(), x => x.GetProperty("place").GetProperty("name").GetString() == name).GetProperty("place"));
                created.Add(id);
                return id;
            }
            var room = await Add("Room", 0, null);
            var section = await Add("Section", 1, room);
            var cabinet = await Add("Almirah", 2, section);
            var rack = await Add("Rack", 3, cabinet, 40);
            var other = await Add("RackB", 3, cabinet);
            var summary = await Find(room);
            Assert.Equal(JsonValueKind.Null, summary.GetProperty("capacity").ValueKind);
            Assert.Equal(2, Int(summary, "racks"));
            Assert.Equal(1, Int(summary, "configuredRacks"));
            var edit = JsonSerializer.Deserialize<Dictionary<string,object>>((await Find(other)).GetProperty("place"))!;
            edit["capacity"] = 20;
            await Read(await root.PostAsJsonAsync("/api/locations", edit));
            Assert.Equal(60, Int(await Find(room), "capacity"));
            await Read(await root.DeleteAsync($"/api/locations/{room}?version=1"), HttpStatusCode.Conflict);
            await Read(await root.DeleteAsync($"/api/locations/{rack}?version=0"), HttpStatusCode.Conflict);
            using var viewer = NewClient();
            await SignIn(viewer, "viewer", "Viewer@123");
            await Read(await viewer.DeleteAsync($"/api/locations/{rack}?version=1"), HttpStatusCode.Forbidden);
            await Read(await root.DeleteAsync($"/api/locations/{rack}?version=1"));
            created.Remove(rack);
            Assert.Equal(20, Int(await Find(room), "capacity"));
        }
        finally
        {
            foreach (var id in created.AsEnumerable().Reverse())
            {
                var row = await Find(id);
                await Read(await root.DeleteAsync($"/api/locations/{id}?version={Int(row.GetProperty("place"), "version")}"));
            }
            var latest = await Read(await root.GetAsync("/api/settings"));
            var restore = JsonSerializer.Deserialize<Dictionary<string,object>>(settings)!;
            restore["version"] = Int(latest, "version");
            await Read(await root.PutAsJsonAsync("/api/settings", restore));
        }
    }
}
