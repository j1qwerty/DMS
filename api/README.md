# Fresh DMS API

## Contabo v2 production

The production API is deployed separately from v1 by the repository-root
deploy-v2.ps1 script. Public endpoint: https://147.93.155.185:8443/api.
Health is https://147.93.155.185:8443/health. Nginx terminates HTTPS on
8443 and proxies to the API bound to 127.0.0.1:5299. The app and data paths
are /var/www/recordroom-v2/app and /var/lib/recordroom-v2/vault; the systemd
unit is recordroom-v2-api.

The server uses the isolated FreshDmsV2 catalog and freshdms_v2_app SQL login.
Production configuration is in /etc/recordroom-v2/recordroom.env. It has
Production environment, a persistent SigningKey and private Vault path. The
current v2 server has Cors__AllowAnyOrigin=true, EnableDemoAccounts=true and
EnableRemoteDemoAccounts=true at the user's request. This exposes default
demo logins including Super Admin and Administrator to anyone who can reach
the API. Never put real data in this instance or reuse the demo passwords.
Set both demo flags false and restart the service to disable them. The
first generated superadmin password is stored in the root-only file
/root/recordroom-v2-first-login.txt. Change it after the first sign-in.

The IP certificate is short-lived. HTTP port 80 must stay reachable for its
Let's Encrypt HTTP-01 renewal; recordroom-v2-cert-renew.timer checks daily.
Permit public HTTPS port 8443 in UFW and the Contabo firewall. The API port
5299 must remain loopback-only. Login and refresh traffic require HTTPS;
access tokens are signed JWTs, and the refresh cookie is Secure and HttpOnly.
X-Dms: 1 is a required write marker, not an API secret. The deployed server
sets Cors__AllowAnyOrigin=true, so credentialed browser requests are allowed
from any origin. Any site open in a signed-in browser can make requests with
that user's session; set this flag to false and configure exact
Cors__AllowedOrigins__N entries to restrict origins, then restart the service.
Public health is unauthenticated; application data routes use normal API
authorization.

ASP.NET Core 10, SQL Server and private storage. This is an independent greenfield application. Use [the implementation ledger](../docs/FRESH-IMPLEMENTATION.md) for scope and verification.

## Local installation

Use PowerShell 7, .NET 10, SQL Server 2022 or later and an empty dedicated database. Do not point this installer at an existing application. Install the Tesseract executable. English and Hindi language models are bundled in api/tessdata and copied alongside the API during build and publish. Set Tessdata only to override that directory. Install Edge for local PDF reports. Keep the document root outside the web root.

The API reads a local `.env` file from the current directory or `api/.env`. Copy `.env.example` to `.env` to set SQL, storage and demo-account options. `.env` is ignored by Git. If neither `ASPNETCORE_ENVIRONMENT` nor `DOTNET_ENVIRONMENT` is set, the API defaults to Development. Process environment variables override values in `.env`.

```powershell
Set-Location api
dotnet restore --locked-mode
$env:ASPNETCORE_ENVIRONMENT='Development'
$env:ConnectionStrings__Dms='Server=localhost;Database=FreshDms;Integrated Security=true;TrustServerCertificate=true'
$env:Vault=Join-Path $env:LOCALAPPDATA FreshDms
$env:EnableDemoAccounts='true'
$env:BootstrapLogin='superadmin'
$env:BootstrapPassword='Bootstrap@123'
dotnet run --no-launch-profile -- --init
Remove-Item Env:BootstrapPassword
dotnet run --no-launch-profile --urls http://127.0.0.1:5299
```

For an already installed local catalog, do not run `--init` again. Set `ASPNETCORE_ENVIRONMENT` to `Development`, enable demo accounts if wanted, and start the API normally. In Development the API creates a random signing key automatically; sessions are invalidated when the API restarts. Other environments require a persistent `SigningKey` of at least 40 characters. Enter PowerShell commands one line at a time without a trailing backslash.

Run the installer once on an empty database. It creates the base schema and a separate bootstrap Super Admin who changes their password at first sign-in. Then leave the API running and start Vite from `web/` with `pnpm dev`. Open [the sign-in screen](http://localhost:5173/). If Vite shows `ECONNREFUSED` for `/api/demo-accounts`, wait for the API to report that it is listening on port 5299 and click **Retry** on the login page.

When `--init` runs in Development without `BootstrapPassword`, it uses the local-only default `Bootstrap@123`. The bootstrap login is `BootstrapLogin` or `admin` when unset. Change this password at first sign-in; set a private `BootstrapPassword` in `.env` to use a different initial password. This fallback is disabled outside Development.

With `EnableDemoAccounts=true` in Development, the API seeds these local demo identities and presents their credentials on the Vite sign-in screen. Each card signs directly into the role. Previously changed passwords are preserved, and those accounts are omitted from the shortcut list.

| Role | Username | Default password |
| --- | --- | --- |
| Super Admin | `demo-superadmin` | `SuperAdmin@123` |
| Administrator | `demo-admin` | `Admin@123` |
| Data Entry Operator | `maker` | `Maker@123` |
| Verifier | `reviewer` | `Reviewer@123` |
| Upload Operator | `uploader` | `Uploader@123` |
| Viewer | `viewer` | `Viewer@123` |
| Auditor | `auditor` | `Auditor@123` |

Demo credentials work through the local Development API only. The sample data includes nine engineering records, including a single row with separate A4 and A0 PDFs, two-page searchable PDFs, a metadata template, an assigned capture batch, records ready for review, and a pending delivery. Try searching for **Cedar Index** to open page 2 of one of the PDFs. The seeder uses stable demo record numbers to avoid duplication and leaves edits in place. Use a strong, unique bootstrap password on deployed installations and keep the signing key stable across restarts.

Open [Scalar](http://localhost:5299/scalar), [OpenAPI](http://localhost:5299/openapi/v1.json) and [health](http://localhost:5299/health). Requests use /api, Bearer authentication and X-Dms set to 1 on writes. POST /api/login with login and password, then /api/password with current and password, then log in again. The refresh credential is HttpOnly, same-site and rotated on POST /api/refresh. Use the returned token in Scalar. GET /api/catalog resolves IDs. POST /api/records accepts a unique request UUID, title, department, institution, affiliation, kind, size and fields object. Read version before mutations. On 409 reload and reconcile. Errors use Problem Details. Dates use inclusive lower and exclusive upper bounds.

Upload in 2 MiB or smaller application/octet-stream chunks to PUT /api/records/{id}/uploads/{uuid}?offset=0. Read the same URL without offset for resume. POST its /finish child with original name, mime, bytes, sha, version, batchId and optional replaces. Search /api/records?q=... and use hits[].assetId and page with /api/files/{id}/pages/{page}. Original preview and download are separate grants. Search uses SQL Server Unicode substring predicates on all retained versions. SQL collation controls case and accents. It is not a benchmarked full-text index. Native and machine text are independently searchable. Manual corrections do not erase their source. The viewer uses normalized page coordinates. Failed jobs need retry. Configure Tesseract by executable path. An optional PaddleBridge must accept the same arguments and emit word-level TSV. No bridge binary or purchaser credentials are bundled.

## Upgrading an existing fresh catalog

Back up SQL and the matching vault first. Start the API from the same directory with the same database and vault as before. Development applies the incremental upgrade at startup. `deploy-v2.ps1` stops the v2 service, runs the published API with `--upgrade` using the configured SQL login, and restarts it. For other deployed catalogs, stop the service and run the published API DLL with `--upgrade` using the installer identity before starting the new version. The upgrade adds missing location metadata columns, copies each record’s former paper size to its attachments, and starts the recovery clock for previously deleted rows. It preserves existing rows, A0 records, edition IDs and PDF bytes. Only the original default pending status label changes. For rollback restore the matching backup and prior binaries.

- Upload completion accepts an optional size master ID in `size`. A0 is a map attachment. Other sizes are ordinary documents. Replacements inherit the prior size. New records use a non-A0 default size. `GET /api/records` includes both counts, page totals, preview IDs and the current revision’s e-Office status and receipt. The maps filter selects records containing a current A0 attachment.
- `POST /api/records/{id}/delete` and `POST /api/records/{id}/recover` accept a version and a nonblank reason. `GET /api/records/deleted` returns the scoped recovery list. Users need the corresponding permission. Issued records and active transfers must be resolved first. Deletion hides files from readers, search and queues.
- `retentionDays` is 1–3650, default 30, measured from deletion using the current setting. The worker checks at startup and every five minutes in batches of 100. After it claims an expired row, recovery is closed and interrupted cleanup retries. It removes vault objects, staging fragments, layouts, page text, OCR revisions, indexes and attachments. A minimal record identity and protected change snapshots, audit, custody and delivery history remain. Backups and external e-Office copies have their own retention policies. Grant the runtime principal EXECUTE on dbo.PurgeRecordText. The procedure handles expired OCR history through ownership chaining. Keep direct updates and deletes on history denied.

## Windows deployment and recovery

1. Provision a dedicated Windows service identity and SQL catalog. Use a separate installer principal. Back up first. EnsureCreated refuses an existing schema. Rehearse the upgrade described above on a restored copy before changing production. Never rerun initialization to upgrade.
2. Publish using dotnet publish -c Release -o publish, then copy web/dist contents into publish/wwwroot. Host with the ASP.NET Core Hosting Bundle on IIS using HTTPS only, a trusted certificate, same-origin cookies, application pool AlwaysRunning, preload enabled and a private writeable temp directory. Disable public HTTP. Run one worker initially. Configure SQL encryption with trusted certificate, a persistent random SigningKey and Vault on encrypted private NTFS. Disallow script execution and public access there. Give the service account read and write access only where needed. Install English/Hindi OCR data, Nirmala UI and Edge under the service identity. PDF reports use headless Edge with script disabled. Do not allow user supplied HTML.
3. Grant the runtime principal SELECT, INSERT, UPDATE and DELETE only on operational tables as needed, sequence UPDATE on RecordSerial and SELECT/INSERT on Audit, Operations, TextRevisions and Changes. Explicitly DENY UPDATE and DELETE on those history tables. Deny ALTER, CONTROL, TRUNCATE and schema ownership. Triggers also reject history mutations and record renumbering. Require a malware scanning policy and sandbox document processing before untrusted ingestion. Reconcile abandoned staging and orphan files against SQL before manual quarantine. Never prune audit.
4. Manual and File Export require a confirmed reference. For REST API or SFTP provision an allowlisted profile under Destinations__NAME__Host, Secret, and for SFTP User, Path and HostKeySha256 (uppercase hex). Configure firewall egress. REST posts ZIP with a bearer secret and stable Idempotency-Key. SFTP refuses overwrite. Confirm purchaser schema, receipt semantics, credentials and sandbox before enabling a network profile. Ambiguous outcomes need operator reconciliation. No automatic real transfers on startup.
5. Monitor /health, IIS latency, Windows service restarts, SQL errors, disk free space, clock drift, failed files and age of Running/Queued rows. Watch oldest pending deliveries. Alert on stale jobs, any repeated failure, expired certificates or backups older than 24 hours. Rehearse worker restart. Before scale out use shared private storage and signing keys, distributed access to SignalR invalidations and worker leases, and benchmark indexed search. Polling is the fallback. Set business hours and response targets with the owner.
6. Schedule a daily coordinated snapshot at the approved backup hour. Drain clients and stop the app pool and workers. Take an encrypted SQL full backup with CHECKSUM and RESTORE VERIFYONLY, snapshot the entire vault plus service configuration and encrypted keys, record UTC time and checksum manifest, then resume. Transfer encrypted copies off host with separate access and immutable retention. Review job results daily. Do not store the only decryption key with the backup.
7. Restore quarterly to an isolated host with outbound delivery blocked. Restore SQL and matching vault, run DBCC CHECKDB, compare all Assets.Sha with SHA-256 of the files at Assets.Path, verify history triggers, account access and sample PDF pages. Reconcile staged uploads, OCR leases and ambiguous external attempts before switching traffic. Record actual RPO/RTO. For rollback switch back to the previous matched deployment and snapshot after reconciling new writes. Neither HA nor restoration is certified by this guide.

## API integration tests

The xUnit project targets .NET 10 and references the API project. Its source files stay under `api/tests`, which `Dms.csproj` excludes from the application build. The HTTP tests use a running Development API with SQL Server and seeded demo accounts. Use a dedicated database and private vault because settings and delete/recover tests change demo data. PDF and Studio tests create temporary records and move them to the recycle bin after use. Allow a minute between full runs for the authentication rate limit to reset. Keep this setup separate from shared and production catalogs.

The test API's Windows account needs SQL permission to create the empty catalog and the normal application permissions after initialization. Run these commands from `api/` in PowerShell. Use a SQL Server you control and adjust the server/authentication in the connection string as needed:

```powershell
Set-Location D:\code\recordroom\api
$env:ASPNETCORE_ENVIRONMENT='Development'
$env:EnableDemoAccounts='true'
$suffix=[Guid]::NewGuid().ToString('N').Substring(0,12)
$dbName="FreshDms_Test_$suffix"
$vaultPath=Join-Path ([IO.Path]::GetTempPath()) $dbName
$artifactsPath=Join-Path ([IO.Path]::GetTempPath()) "FreshDms_Test_Build_$suffix"
$env:ConnectionStrings__Dms="Server=localhost;Database=$dbName;Integrated Security=true;TrustServerCertificate=true"
$env:Vault=$vaultPath
$env:SigningKey=[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
$env:BootstrapLogin='test-bootstrap'
$env:BootstrapPassword=Read-Host 'Temporary bootstrap password (12+ characters)' -MaskInput
dotnet run --artifacts-path $artifactsPath --no-launch-profile -- --init
Remove-Item Env:BootstrapPassword
dotnet run --artifacts-path $artifactsPath --no-launch-profile --urls http://127.0.0.1:5399
```

Keep that server running. In another PowerShell window, run the full suite:

```powershell
Set-Location D:\code\recordroom\api
$env:DMS_TEST_URL='http://127.0.0.1:5399'
dotnet test tests/Dms.Api.Tests.csproj
```

`DMS_TEST_URL` must be an absolute loopback URL. The test client disables redirects and sends `X-Dms: 1` on writes. The seeded HTTP suite covers identity and roles, record concurrency, PDF search/preview/download, upload staging and validation, deletion/recovery, settings, map/document separation, and studio publication. Uploads and other record changes remain in the test database; chunk staging is removed by the upload cases. The HTTP fixture does not drop its database or vault automatically. After the run, stop the API and remove only the isolated test database and the exact `$vaultPath` created above. Check the variable values and confirm the API is stopped before cleanup. Keep the database name prefix `FreshDms_Test_` so it is easy to distinguish from working catalogs.

Worker tests use separate generated SQL databases and temporary vaults; they do not use `DMS_TEST_URL`. See [the test guide](tests/README.md) for worker opt-in setup, selective runs, skip behavior, and coverage links.

## Optional workflow smoke test

Only after all source changes, use a new local test database, unique storage directory and temporary passwords. With BootstrapPassword still available to the test process, set FRESH_DISPOSABLE=yes and invoke scripts/smoke.ps1 -Pdf C:\fixtures\two-pages.pdf -Phrase 'Cedar Index' in PowerShell 7. The script changes the temporary administrator password and inserts test records. It must never run against production or shared test accounts. See the ledger for remaining checks.

## PDF and OCR endpoints

Use the current fresh schema. See the incremental upgrade instructions above for catalogs already using the page editor.

- GET /api/files/{id}/studio loads the saved page layout. PUT at the same URL applies one move, insert, append, replace, duplicate, remove, rotate, enhance, undo, redo or reset action. Send version and recordVersion from the latest read. Positions are zero-based. Source page ranges are one-based and inclusive. For an atomic import, include sourceOnly true, studioFile (the existing edition ID) and edit (the layout command with both versions and a page range) in upload completion. A failed layout edit rolls back the import. The API checks the final PDF page count before activating the new edition.
- POST /api/files/{id}/publish takes version, recordVersion, a unique request UUID, compress and reason. The API checks source checksums and ownership, builds the PDF from the saved layout, creates the next edition, marks the predecessor historical and queues recognition. POST /api/files/{id}/review accepts Approved or Rejected and a reason. Published output with a pending review cannot pass record approval.
- GET /api/files/{id}/pages/{page}/history returns OCR and correction history through the authorized reader. PUT /api/files/{id}/pages/{page} takes version, recordVersion and text. POST /api/files/{id}/retry accepts optional page in addition to both versions. Text contents live in protected page data and history. Audit events contain source attribution, identity and outcomes.
- GET /api/audit supports tab, q, record, actor, department, action, channel, method, result, from, to, page, take and before. Preserve the returned before value when paging to avoid a moving result set as new events arrive. Web, API, Worker and Capture channels distinguish request and processing context.
