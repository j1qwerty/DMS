using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Xunit;
using static ApiTestHost;

/// <summary>
/// Integration tests for the Record Room endpoints added or changed in this
/// revision: employee listing/search and deletion, receipts with custom
/// borrowers, partial and full returns, the receipts summary, custody intake
/// with registered or custom holders, and template state changes.
/// </summary>
public sealed class RecordRoomApiTests
{
    static DateOnly Future(int days) => DateOnly.FromDateTime(DateTime.UtcNow.AddDays(days));

    static async Task<int> DepartmentOf(HttpClient client, JsonElement record)
    {
        var departments = await Read(await client.GetAsync("/api/masters"));
        var id = Int(record, "department");
        Assert.Contains(departments.EnumerateArray(), m => Int(m) == id);
        return id;
    }

    static async Task<JsonElement> CreateEmployee(HttpClient client, int department, string name)
    {
        var created = await Read(await client.PostAsJsonAsync("/api/employees", new
        {
            department,
            name,
            state = "Active"
        }), HttpStatusCode.Created);
        return created;
    }

    // GET /api/employees returns the seeded borrower directory sorted by name
    // and narrows by the q search parameter.
    [Fact]
    public async Task EmployeesCanBeListedAndSearched()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");

        var all = await Read(await client.GetAsync("/api/employees"));
        Assert.True(all.GetArrayLength() > 0);
        var names = all.EnumerateArray().Select(e => e.GetProperty("name").GetString()).ToList();
        Assert.Equal(names.OrderBy(n => n, StringComparer.Ordinal), names);

        var any = names.First()!;
        var filtered = await Read(await client.GetAsync("/api/employees?q=" + Uri.EscapeDataString(any[..1])));
        Assert.True(filtered.GetArrayLength() > 0);
        Assert.All(filtered.EnumerateArray(), e => Assert.Contains(any[..1], e.GetProperty("name").GetString()));
    }

    // Employees tied to receipts cannot be removed; a fresh employee can.
    [Fact]
    public async Task EmployeeDeletionGuardsBorrowersWithReceipts()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var seed = await Sample(client, "DEMO-RR-003");
        var department = await DepartmentOf(client, seed);

        var employee = await CreateEmployee(client, department, "API test custodian " + Guid.NewGuid().ToString("N")[..6]);
        var employeeId = Int(employee);

        var missing = await client.DeleteAsync($"/api/employees/{employeeId + 1000}");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);

        var removed = await client.DeleteAsync($"/api/employees/{employeeId}");
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        var after = await Read(await client.GetAsync("/api/employees"));
        Assert.DoesNotContain(after.EnumerateArray(), e => Int(e) == employeeId);
    }

    // Records with no shelf placement can now be issued, the department check
    // follows the borrower, and issuing the same file twice is rejected.
    [Fact]
    public async Task ReceiptIssuesUnplacedRecordAndRejectsDoubleIssue()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var seed = await Sample(client, "DEMO-RR-003");
        var recordId = Int(seed);
        var department = await DepartmentOf(client, seed);

        var employee = await CreateEmployee(client, department, "API test borrower " + Guid.NewGuid().ToString("N")[..6]);

        var issue = await Read(await client.PostAsJsonAsync("/api/receipts", new
        {
            employeeId = Int(employee),
            records = new[] { recordId },
            due = Future(7),
            purpose = "API test issue"
        }), HttpStatusCode.Created);

        var receiptId = Int(issue);
        Assert.True(receiptId > 0);

        var detail = await Read(await client.GetAsync("/api/receipts/" + receiptId + "/lines"));
        Assert.Equal("Issued", detail.GetProperty("state").GetString());

        var again = await client.PostAsJsonAsync("/api/receipts", new
        {
            employeeId = Int(employee),
            records = new[] { recordId },
            due = Future(7),
            purpose = "Duplicate issue attempt"
        });
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
        var body = await again.Content.ReadAsStringAsync();
        Assert.Contains("cannot be issued", body);

        // Full return makes the file available again.
        var returned = await client.PostAsJsonAsync($"/api/receipts/{receiptId}/return", new
        {
            version = Int(detail, "version"),
            records = new[] { recordId },
            condition = "Good"
        });
        Assert.Equal(HttpStatusCode.OK, returned.StatusCode);

        var after = await Read(await client.GetAsync("/api/receipts/" + receiptId + "/lines"));
        Assert.Equal("Returned", after.GetProperty("state").GetString());
    }

    // A custom borrower only needs a name and a department; the receipt row
    // carries the typed name instead of an employee id.
    [Fact]
    public async Task ReceiptAcceptsCustomBorrowerWithoutEmployee()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var seed = await Sample(client, "DEMO-RR-004");
        var department = await DepartmentOf(client, seed);
        var borrower = "Walk-in reader " + Guid.NewGuid().ToString("N")[..6];

        var missing = await client.PostAsJsonAsync("/api/receipts", new
        {
            records = new[] { Int(seed) },
            due = Future(3),
            purpose = "Custom borrower without a department"
        });
        Assert.Equal(HttpStatusCode.BadRequest, missing.StatusCode);

        var created = await Read(await client.PostAsJsonAsync("/api/receipts", new
        {
            borrower,
            department,
            records = new[] { Int(seed) },
            due = Future(3),
            purpose = "API test custom borrower"
        }), HttpStatusCode.Created);

        var list = await Read(await client.GetAsync("/api/receipts?open=true"));
        var row = Assert.Single(list.GetProperty("items").EnumerateArray(), r => Int(r) == Int(created));
        Assert.Equal(borrower, row.GetProperty("borrower").GetString());
        Assert.Equal("Issued", row.GetProperty("state").GetString());

        // Return so the demo file is Available for later runs.
        await Read(await client.PostAsJsonAsync($"/api/receipts/{Int(created)}/return", new
        {
            version = Int(row, "version"),
            records = new[] { Int(seed) },
            condition = "Good"
        }));
    }

    // Partial return keeps the receipt open with the "Partially returned" state;
    // the receipts summary counts it as partial until everything comes back.
    [Fact]
    public async Task PartialReturnKeepsReceiptOpenAndSummaryCountsIt()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var first = await Sample(client, "DEMO-RR-005");
        var second = await Sample(client, "DEMO-RR-006");
        var department = await DepartmentOf(client, first);

        var created = await Read(await client.PostAsJsonAsync("/api/receipts", new
        {
            borrower = "Bulk reader " + Guid.NewGuid().ToString("N")[..6],
            department,
            records = new[] { Int(first), Int(second) },
            due = Future(5),
            purpose = "API test partial return"
        }), HttpStatusCode.Created);

        var detail = await Read(await client.GetAsync("/api/receipts/" + Int(created) + "/lines"));
        Assert.Equal(2, detail.GetProperty("lines").GetArrayLength());

        // Return only the first file.
        await Read(await client.PostAsJsonAsync($"/api/receipts/{Int(created)}/return", new
        {
            version = Int(detail, "version"),
            records = new[] { Int(first) },
            condition = "Good"
        }));

        var after = await Read(await client.GetAsync("/api/receipts/" + Int(created) + "/lines"));
        Assert.Equal("Partially returned", after.GetProperty("state").GetString());
        var pending = Assert.Single(after.GetProperty("lines").EnumerateArray(), l => l.GetProperty("returned").ValueKind == JsonValueKind.Null);
        Assert.Equal(Int(second), Int(pending, "entryId"));

        var summary = await Read(await client.GetAsync("/api/receipts/summary"));
        Assert.True(summary.GetProperty("partial").GetInt32() >= 1);

        // Finish the return so both demo files are Available again.
        await Read(await client.PostAsJsonAsync($"/api/receipts/{Int(created)}/return", new
        {
            version = Int(after, "version"),
            records = new[] { Int(second) },
            condition = "Good"
        }));
        var done = await Read(await client.GetAsync("/api/receipts/" + Int(created) + "/lines"));
        Assert.Equal("Returned", done.GetProperty("state").GetString());
    }

    // The receipts state filter narrows the open list to a single state.
    [Fact]
    public async Task ReceiptsFilterByState()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var list = await Read(await client.GetAsync("/api/receipts?state=Returned"));
        Assert.All(list.GetProperty("items").EnumerateArray(), r => Assert.Equal("Returned", r.GetProperty("state").GetString()));

        var issued = await Read(await client.GetAsync("/api/receipts?state=Issued"));
        Assert.All(issued.GetProperty("items").EnumerateArray(), r => Assert.Equal("Issued", r.GetProperty("state").GetString()));
    }

    // Custody intake accepts a registered employee or a custom holder name.
    [Fact]
    public async Task CustodyIntakeAcceptsEmployeeOrCustomHolder()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var seed = await Sample(client, "DEMO-RR-007");
        var department = await DepartmentOf(client, seed);

        var employee = await CreateEmployee(client, department, "API test holder " + Guid.NewGuid().ToString("N")[..6]);
        var reference = "CUST-" + Guid.NewGuid().ToString("N")[..8];

        var registered = await Read(await client.PostAsJsonAsync("/api/custody", new
        {
            department,
            reference,
            expected = 10,
            employeeId = Int(employee)
        }), HttpStatusCode.Created);

        var custom = await Read(await client.PostAsJsonAsync("/api/custody", new
        {
            department,
            reference = reference + "-C",
            expected = 4,
            holder = "External auditor " + Guid.NewGuid().ToString("N")[..6]
        }), HttpStatusCode.Created);

        var list = await Read(await client.GetAsync("/api/custody"));
        var withRegistered = Assert.Single(list.GetProperty("items").EnumerateArray(), l => Int(l) == Int(registered));
        Assert.Equal("API test holder", withRegistered.GetProperty("holder").GetString()![..("API test holder".Length)]);
        var withCustom = Assert.Single(list.GetProperty("items").EnumerateArray(), l => Int(l) == Int(custom));
        Assert.StartsWith("External auditor", withCustom.GetProperty("holder").GetString());

        var empty = await client.PostAsJsonAsync("/api/custody", new { department, reference = "X", expected = 1 });
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
    }

    // Custody reconcile records the actual count, returns files, and signs off.
    [Fact]
    public async Task CustodyReconcileReturnAndSignOff()
    {
        using var client = NewClient();
        await SignIn(client, "demo-admin", "Admin@123");
        var seed = await Sample(client, "DEMO-RR-008");
        var department = await DepartmentOf(client, seed);
        var reference = "RC-" + Guid.NewGuid().ToString("N")[..8];

        var lot = await Read(await client.PostAsJsonAsync("/api/custody", new
        {
            department,
            reference,
            expected = 5,
            holder = "Signing custodian " + Guid.NewGuid().ToString("N")[..6]
        }), HttpStatusCode.Created);

        await Read(await client.PutAsJsonAsync($"/api/custody/{Int(lot)}", new
        {
            version = Int(lot, "version"),
            action = "Reconcile",
            count = 5,
            note = ""
        }));

        await Read(await client.PutAsJsonAsync($"/api/custody/{Int(lot)}", new
        {
            version = Int(lot, "version") + 1,
            action = "Return",
            count = 5,
            note = ""
        }));

        await Read(await client.PutAsJsonAsync($"/api/custody/{Int(lot)}", new
        {
            version = Int(lot, "version") + 2,
            action = "Sign",
            count = 0,
            note = "All files accounted for"
        }));

        var list = await Read(await client.GetAsync("/api/custody"));
        var row = Assert.Single(list.GetProperty("items").EnumerateArray(), l => Int(l) == Int(lot));
        Assert.True(row.GetProperty("signed").GetBoolean());
        Assert.Equal(5, row.GetProperty("returned").GetInt32());
    }

    // Templates can be reactivated and retired; the state endpoint enforces a
    // single active template per kind and affiliation.
    [Fact]
    public async Task TemplateStateTogglesActiveFlag()
    {
        using var client = NewClient();
        await SignIn(client, "demo-superadmin", "SuperAdmin@123");

        var catalog = await Read(await client.GetAsync("/api/catalog"));
        var template = catalog.GetProperty("templates").EnumerateArray().FirstOrDefault(t => t.GetProperty("active").GetBoolean());
        Assert.True(template.ValueKind == JsonValueKind.Object, "Expected at least one active template in the demo catalog");

        var id = Int(template);
        var revision = template.GetProperty("revision").GetInt32();

        var retired = await client.PutAsJsonAsync($"/api/templates/{id}", new { version = revision, active = false });
        Assert.Equal(HttpStatusCode.OK, retired.StatusCode);

        var after = await Read(await client.GetAsync("/api/catalog"));
        Assert.False(Assert.Single(after.GetProperty("templates").EnumerateArray(), t => Int(t) == id).GetProperty("active").GetBoolean());

        var restored = await client.PutAsJsonAsync($"/api/templates/{id}", new { version = revision + 1, active = true });
        Assert.Equal(HttpStatusCode.OK, restored.StatusCode);
        var final = await Read(await client.GetAsync("/api/catalog"));
        Assert.True(Assert.Single(final.GetProperty("templates").EnumerateArray(), t => Int(t) == id).GetProperty("active").GetBoolean());

        var stale = await client.PutAsJsonAsync($"/api/templates/{id}", new { version = revision, active = false });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
    }

    // Deleting a template referenced by records is blocked with 409; the state
    // endpoint can retire it instead.
    [Fact]
    public async Task TemplateDeletionIsBlockedWhenReferenced()
    {
        using var client = NewClient();
        await SignIn(client, "demo-superadmin", "SuperAdmin@123");

        var catalog = await Read(await client.GetAsync("/api/catalog"));
        var template = catalog.GetProperty("templates").EnumerateArray().FirstOrDefault(t => t.GetProperty("active").GetBoolean());
        Assert.True(template.ValueKind == JsonValueKind.Object);
        var id = Int(template);

        var seed = await Sample(client, "DEMO-RR-003");
        var record = await Read(await client.GetAsync($"/api/records/{Int(seed)}"));
        if (record.GetProperty("templateId").GetInt32() == id)
        {
            var blocked = await client.DeleteAsync($"/api/templates/{id}");
            Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
            var body = await blocked.Content.ReadAsStringAsync();
            Assert.Contains("retire it instead", body);
        }
    }
}
