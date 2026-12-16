# Background worker tests

These tests call the worker routines against a disposable SQL Server database and a temporary document vault. They are opt-in because each fixture creates and drops a database. See [the API README](../README.md) for the API's general setup and dependencies.

## Prerequisites and command

- .NET 10 SDK and a reachable SQL Server account allowed to create and drop databases.
- Set `DMS_JOB_TEST_SQL_CONNECTION` to that server's connection string. Its configured database is used only as the administrative connection; each test creates its own `DmsJobTests_<guid>` database.
- Run the test project with `dotnet test api/tests/Dms.Api.Tests.csproj` from the repository root, or `dotnet test tests/Dms.Api.Tests.csproj` from `api/`.

Without `DMS_JOB_TEST_SQL_CONNECTION`, the worker cases are reported as skipped by xUnit. The fixture installs the schema and demo data in the generated database, uses a unique temporary vault, and drops both after each test. Setup failures also remove the generated database and vault. If the process is forcibly terminated, cleanup code cannot run; remove any remaining database whose name starts with `DmsJobTests_` after confirming no test is still active.

## Coverage

- `BackgroundJobApiTests`: a queued reader job whose input is missing fails before page progress, persists its error and failed state, and is not selected on the next worker pass.
- `ReaderWorkerMidwayFailureTests`: a two-page PDF has native text on page one and a blank page two. A deliberately missing OCR executable causes recognition failures on both pages; the worker continues through page two, persists progress and failure state, and leaves the known page-one text intact.
- Retention coverage: an expired deleted record is claimed for purge, then rejected because an asset path escapes the vault. The test checks the persisted claim, retained asset, and an unrelated live record.

The tests invoke private worker methods directly. They cover persisted processing outcomes and a subsequent reader pass, but do not exercise hosted-service shutdown cancellation, process restart recovery, SQL outage recovery, or a successful retention purge. The fake missing OCR executable avoids dependence on an installed OCR engine.
