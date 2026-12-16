# API tests

The project currently contains 34 xUnit cases: 31 HTTP integration cases and 3 direct worker cases. HTTP cases require the seeded Development API and SQL catalog described in the [API setup](../README.md#api-integration-tests). Tests in this assembly run serially because they update shared demo fixtures. The API project excludes this directory from its own compilation; `Dms.Api.Tests.csproj` references the API project for isolated worker tests.

## Run

From the repository root, run the full suite while the isolated API server is running:

```powershell
$env:DMS_TEST_URL='http://127.0.0.1:5399'
dotnet test api/tests/Dms.Api.Tests.csproj
```

To run a selected HTTP class, keep the same `DMS_TEST_URL` and use an xUnit name filter:

```powershell
dotnet test api/tests/Dms.Api.Tests.csproj --filter 'FullyQualifiedName~PdfApiTests'
dotnet test api/tests/Dms.Api.Tests.csproj --filter 'FullyQualifiedName~RecordConcurrencyApiTests'
dotnet test api/tests/Dms.Api.Tests.csproj --filter 'FullyQualifiedName~RecordRoomApiTests'
```

Worker tests create their own database per case. To enable them, set `DMS_JOB_TEST_SQL_CONNECTION` to a SQL Server connection with an administrative catalog such as `master`. The login must be allowed to create databases and to initialize, use, and drop the generated `DmsJobTests_<guid>` databases. Do not use a shared or production SQL login. For example, from the repository root:

```powershell
$env:DMS_JOB_TEST_SQL_CONNECTION='Server=localhost;Database=master;Integrated Security=true;TrustServerCertificate=true'
$env:DMS_TEST_URL='http://127.0.0.1:5399'
dotnet test api/tests/Dms.Api.Tests.csproj
```

With no `DMS_JOB_TEST_SQL_CONNECTION`, the three worker cases are reported as skipped; the HTTP tests still require `DMS_TEST_URL`. The worker fixture makes a uniquely named database and temporary vault per case, then drops both. If a process is forcibly stopped, fixture cleanup cannot run; inspect and remove only orphaned databases with the `DmsJobTests_` prefix after confirming no test is active.

## Coverage map

- [PDF uploads](PDF.md): chunk resume, idempotent retry, upload identity, replacement duplicate-content rejection, metadata and size validation, and staging cleanup.
- [Background workers](Workers.md): OCR progress and failure persistence, continuation across pages, and retention claim safety.
- `ApiTests`: health/OpenAPI, demo sign-in by role, authorization, session rotation/logout, review/audit search, PDF page search/preview and download denial, maps, delete/recover, settings, and studio append/publication.
- `IdentityApiTests`: unknown and incorrect credentials return the same public failure.
- `RecordConcurrencyApiTests`: stale edits return conflict without changing the record.
- `RecordRoomApiTests`: employee listing/search/deletion, receipts with registered or custom borrowers, double-issue rejection with a specific message, partial and full returns, receipts state filter and summary, custody intake with registered or custom holders, custody reconcile/return/sign-off, and template state toggles with deletion guard.

The HTTP suite changes settings and record workflows in the disposable API catalog. PDF uploads and Studio publication use separate temporary records and move them to the recycle bin during cleanup. Their files remain subject to normal retention. The host leaves the database and vault in place. Stop it before removing the isolated resources created for that run. Worker fixtures remove their own databases and vaults after each case.

The API limits login and refresh requests to 30 per minute per IP address. Allow a minute between full runs against the same server to avoid HTTP 429 responses.
