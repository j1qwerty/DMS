# Document Management System API (with the Record Room section)

ASP.NET Core 10 + EF Core 10 + SQL Server. This is the server side of the
record-room app; the frontend (`../record-room-frontend/`) is its only client.

## Running it

Requires .NET 10 SDK and a reachable SQL Server (Express is fine). The
development connection string targets `127.0.0.1` with Windows integrated
security and creates the `RecordRoom` database on first run.

```bash
cd dotnet-api/src/RecordRoom.Api
ASPNETCORE_ENVIRONMENT=Development App__DemoMode=true dotnet run --urls http://localhost:5199
```

In PowerShell, set the same options before running:

```powershell
$env:ASPNETCORE_ENVIRONMENT = 'Development'
$env:App__DemoMode = 'true'
dotnet run --urls http://localhost:5199
```

Run the commands from the repository root. Demo registry data is seeded only
when `App:DemoMode=true` and the registry is empty. Demo accounts, PIN login,
and OTP/recovery previews require both `ASPNETCORE_ENVIRONMENT=Development`
and `App__DemoMode=true`; production does not create shared demo accounts.

On startup the API applies EF migrations. With demo mode enabled, it seeds the
demo registry when empty (3 rooms, 14 files, 3 batches, 4 receipts, 8
employees); Development demo auth also creates the demo logins. Swagger is at
`/swagger`, readiness at `/api/health`, and anonymous client configuration at
`/api/config`.

### Demo logins

The seeded accounts below are available only when the API runs in `Development`
with `App:DemoMode=true`. Production does not seed built-in accounts, and the
demo password is rejected there. For a production database with no users or
business records (seeded settings and permission rows are allowed),
set `BootstrapAdmin__UserName`, `BootstrapAdmin__DisplayName`, and a unique
`BootstrapAdmin__Password` (at least 12 characters) for the first startup, then
remove those values. This one-time bootstrap does not replace or rotate an
existing account. Rotate old shared demo credentials through normal account
management.

| User | Role | Notes |
| --- | --- | --- |
| `admin` | Admin | every capability |
| `supervisor` | Supervisor | all but user management |
| `operator` | Operator | desk work: register, issue, return, upload |
| `employee` | Employee | read-only registry and reports |
| `deputy.ceo` | Supervisor | deactivated, to exercise the refusal path |

In the explicit Development demo, mobile sign-in accepts PIN `1234`. OTP and
recovery code previews are also demo-only; production disables these flows until
an approved delivery path is configured.

## Tests

No browser involved. `scripts/test-api.ps1` drives the real HTTP surface against
a real database and exits non-zero on the first failed assertion.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-api.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-api.ps1 -BaseUrl http://localhost:5199
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\test-api.ps1 -SkipDestructive   # read-only pass
```

The `[CI]` GitHub Actions lane also runs the frontend's required live API
contract against a fresh SQL Server service container. It builds and starts the
API with migrations and demo seeding enabled, waits for `/api/health`, then
runs `pnpm run test:api-contract:required`. That command refuses to skip when
the API is unavailable. The ordinary frontend `pnpm test` suite remains
offline and uses the in-memory adapter; its explicit skip behavior does not
count as this live check.

## Production deploy

Deployed to the Contabo VPS with `..\..\deploy-recordroom.ps1` (run from the
repo root; menu `1` API only, `2` web only, `3` both). Live at
`http://147.93.155.185:8083/` — web on nginx `:8083`, API on `127.0.0.1:5006`,
SQL Server database `RecordRoom`. The app applies migrations and seeds on
first boot, so no manual SQL step is needed once the `recordroom_app` login
exists (the deploy script creates it).

142 assertions covering auth, the location hierarchy guards, registry
validation, multi-file issue with a partial return, audit and movement trails,
digitization versioning, bulk classification, barcodes, reports, dashboard
aggregates and role-based access control.

### Linux / Ubuntu VPS Deployment & OCR Dependencies

The OCR path is platform-neutral: it shells out to the `tesseract` CLI with the same arguments on Windows and Linux (`tesseract <page.png> stdout -l hin+eng --psm 3`, with `--tessdata-dir` added when resolved). On Windows, it auto-detects `C:\Program Files\Tesseract-OCR\tesseract.exe` if not on PATH. On Ubuntu/Debian, `apt` packages provide the CLI and optional system models.

#### 1. System packages (Ubuntu / Debian VPS)

```bash
sudo apt-get update
# Tesseract CLI + Hindi and English language models
sudo apt-get install -y tesseract-ocr tesseract-ocr-eng tesseract-ocr-hin

# Deliverable PDF builder (QuestPDF/Skia): font config + fonts (including Devanagari for Hindi text)
sudo apt-get install -y libfontconfig1 fonts-dejavu-core fonts-noto-devanagari

# Verify installation
tesseract --version && tesseract --list-langs
```

> **Note on fonts**: QuestPDF uses system fonts (`UseSystemFonts = true`). On minimal Linux images without `libfontconfig1`, PDF composition degrades. For Hindi text in deliverable PDFs, `fonts-noto-devanagari` (or `fonts-lohit-deva`) ensures clean Devanagari rendering.

#### 2. Models & tessdata lookup order

The repository ships `dotnet-api/tessdata/` (`eng.traineddata` + `hin.traineddata`), which `RecordRoom.Api.csproj` copies directly into the publish output directory. The lookup order is:
1. Configured path (`Ocr:TessDataPath`)
2. App folder (`AppContext.BaseDirectory/tessdata`)
3. Working directory (`./tessdata`, `./dotnet-api/tessdata`, `../../tessdata`)
4. Binary directory (`<tesseract-bin-dir>/tessdata`)
5. System locations (`/usr/share/tesseract-ocr/5/tessdata`, `/usr/share/tesseract-ocr/4.00/tessdata`, `/usr/share/tessdata`)

If you want to use the system models instead of the bundled files:
```bash
# Check location:
dpkg -L tesseract-ocr-hin | grep traineddata
# Set in /etc/recordroom/recordroom.env or .env:
Ocr__TessDataPath=/usr/share/tesseract-ocr/5/tessdata
```

#### 3. Native bits & container images

- **OpenCV**: The csproj references `OpenCvSharp5.official.runtime.linux-x64` unconditionally; `OpenCvSharp5.runtime.win` is wrapped in `Condition="$([MSBuild]::IsOSPlatform('Windows'))"`. Linux publishes get their native binaries automatically.
- **PDF rasterization**: `Docnet.Core` (PDFium) ships `linux-x64` native binaries.
- **Docker**: If containerizing `dotnet-api/`, include `tesseract-ocr`, `tesseract-ocr-eng`, `tesseract-ocr-hin`, `libfontconfig1`, `fonts-dejavu-core`, and `fonts-noto-devanagari` in the Dockerfile.

#### 4. Production dependency verification

Use the target operating system and deployment profile for this check. The
API's `/api/health` endpoint returns only the aggregate `Healthy` or `Degraded`
state. Server-side logs carry dependency categories for SQL connectivity and
pending migrations, document-store writability, a connected persistent
Hangfire worker, and availability of the selected OCR engine. Production
returns HTTP `503` when one of those required dependencies is unavailable.
`/api/config` is product configuration for clients; it is not the
deployment-readiness endpoint.

Follow [Production dependency verification](PRODUCTION-DEPENDENCY-CHECKLIST.md)
for the required configuration, expected readiness response, and the native
OCR/PDF smoke checks that readiness cannot perform.

`/api/config` still reports the selected OCR engine's status. For Tesseract,
the returned JSON includes an `ocr` block:
```json
{
  "ocr": {
    "enabled": true,
    "available": true,
    "engine": "tesseract",
    "languages": "hin+eng",
    "note": "Tesseract ready (hin+eng)."
  }
}
```
Setting `Ocr__Enabled=false` disables the entire OCR path if ever needed.

## Layout

```
Domain/          entities and enums, no framework dependencies
Application/     Result<T>, DTOs, display-name mapping, service interfaces
  Services/      one file per bounded area; all writes go through IAuditWriter
Infrastructure/
  Auth/          password hashing, JWT claims, realtime channel names
  Cache/         ICacheService with a Redis and an in-memory implementation
  Data/          DbContext, migrations, seeder
  Jobs/          Hangfire background jobs
  Realtime/      SignalR hub and publisher
Api/Controllers/ thin HTTP layer, one controller per resource
```

## Design notes

**Writes are audited in the same transaction as the data.** `IAuditWriter`
writes the audit row, the movement event and the changed entity together, then
publishes to SignalR after commit. There is no path that changes data without
leaving a trace.

**The API is the authorization boundary.** `[Authorize(Roles = ...)]` on every
mutating endpoint mirrors the capability matrix in
`../record-room-frontend/src/services/permissions.ts`. Hiding a control in the
frontend is UX, not access control; the smoke test asserts the server refuses
what the matrix withholds.

**No `EnableRetryOnFailure`.** EF Core's retrying execution strategy cannot be
combined with user-initiated transactions, and issue/return and location writes
depend on explicit transactions. Transaction correctness wins.

**`collectionTotal` is not `total`.** The registry table holds whatever is
actually loaded, but `PagedResult<FileDto>.CollectionTotal` reports the legacy
collection size (2,478,450) so the UI can label its window honestly instead of
implying it holds every record.

**Enums cross the wire as strings, on both serializer stacks.** Controller
actions return `IResult`, and `Results.Ok(...)` resolves to a minimal-API
`JsonHttpResult`, which formats with `ConfigureHttpJsonOptions` rather than
MVC's `AddJsonOptions`. Configuring only one leaves enums as integers on half
the endpoints. `Application/Display.cs` maps them to the exact status strings
the frontend contract uses (`"Partially returned"`, `"Under Digitization"`).

**Redis is optional.** `Redis:ConnectionString` empty or unreachable means the
in-memory cache is used and nothing else changes. A Redis fault mid-request is
logged and served from memory rather than surfaced.

**Hangfire storage depends on the environment.** Development defaults to
in-memory storage so the app runs without extra infrastructure. Production
startup requires `Hangfire:Storage=SqlServer`; queued OCR and other background
jobs must survive restarts. The SQL-backed worker is part of `/api/health`
readiness.

Two jobs are scheduled on startup, both UTC and both idempotent:

| Job | Default cron | What it does |
| --- | --- | --- |
| `mark-overdue-receipts` | `*/15 * * * *` | flags open receipts past their due date |
| `prune-old-audit` | `30 2 * * *` | drops audit and login rows older than a year |

Set `Hangfire:EnableScheduling` to `false` to start the API without registering
them — useful for a test run or a read-only replica. The cron expressions are
configuration, so a site can change the cadence without a rebuild.

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `ConnectionStrings:Default` | localhost, integrated security | SQL Server |
| `Jwt:SigningKey` | dev placeholder | must be at least 32 characters |
| `Jwt:ExpiryMinutes` | `120` | token lifetime |
| `Database:MigrateOnStartup` | `true` | apply migrations on boot |
| `Database:SeedOnStartup` | `true` | seed when the registry is empty |
| `FileStorage:RootPath` | `App_Data/documents` (inside the API folder) | where uploaded scans, maps and studio-built PDFs live on disk; env `FileStorage__RootPath`. Relative → resolved against the API folder; absolute used as-is (`D:\RecordRoom\documents`). The effective path is logged as **`Document storage root`** at startup |
| `FileStorage:MaxUploadBytes` | `50331648` (48 MiB, hard ceiling) | per-file upload limit; env `FileStorage__MaxUploadBytes` |
| `Ocr:Enabled` | `true` | run the tesseract (hin+eng) pipeline on scan upload |
| `Redis:ConnectionString` | empty | enables the Redis cache when set |
| `Hangfire:Storage` | `InMemory` | or `SqlServer` |
| `Hangfire:EnableScheduling` | `true` | register the recurring jobs on startup |
| `Hangfire:OverdueSweepCron` | `*/15 * * * *` | overdue sweep cadence, UTC |
| `Hangfire:AuditRetentionCron` | `30 2 * * *` | audit retention cadence, UTC |
| `Cors:AllowedOrigins` | `http://localhost:5173` | frontend origin |
| `Swagger:Enabled` | `true` | serve `/swagger` |
| `Features:BarcodeEnabled` | `true` | barcode features of the record-room section; env `Features__BarcodeEnabled`; accepts `false`/`0`/`off`/`no`/`disabled` to turn off |

Migrations and the seeder never crash the process: a database that is not
reachable yet is logged and reported by `/api/health` instead.

### Files on disk, keys in the database

The database never stores file paths. Every upload (scan page, map, record
document) and every studio-built deliverable PDF is written under
`FileStorage:RootPath` under a generated key (`<guid>.<ext>`); the tables carry
only that `StorageKey` plus size / content type / SHA-256. Two consequences
worth knowing:

- moving the library is a folder copy plus one config change (`FileStorage__RootPath`)
  — no database edit, because no row ever names a location;
- a stored key is not a path, so nothing a client uploads can address a file
  outside the root.

Back up the database **and** the storage folder together: a row without its
bytes shows an honest "no stored document" in the UI, and bytes without rows
are unreachable.

### OCR text is stored, not re-derived

OCR results are persisted and reads never re-run recognition. The scan endpoint
`POST /api/scans/{scanId}/ocr/jobs` accepts an exact source revision and
variant, returns `202` with a job snapshot, and exposes the latest or exact job
at `/api/scans/{scanId}/ocr/jobs/latest` and
`/api/scans/{scanId}/ocr/jobs/{jobId}`. Attachment OCR uses the parallel
`POST /api/files/{fileId}/documents/{documentId}/ocr/jobs` route, with matching
latest and exact job reads. The synchronous `POST /api/scans/{scanId}/ocr` and
the boolean attachment
`POST /api/files/{fileId}/documents/{documentId}/ocr` route remains a
compatibility endpoint; new clients should use the job routes. Saved text is
returned by the source read routes and is used by search and Studio; the
deliverable PDF snapshots it as an invisible text layer when built.

## Barcode switch and product config

The product is a Document Management System; the record room (physical files, rooms, barcodes)
is an additional section. `Features:BarcodeEnabled` turns the barcode part on or off (default on).

`GET /api/config` is anonymous and returns the product name, feature flags,
whether runtime feature settings are editable, demo-mode state, and OCR
availability. The response follows `AppConfigDto` in
`src/RecordRoom.Api/Application/Contracts/Dtos.cs`; it is not just the barcode
flag.
The frontend reads it at startup, so changing the setting needs no frontend rebuild.

When it is **off**:

- `api/barcodes/*` and `GET api/files/by-barcode/{barcode}` answer **404** ("Barcode features are turned off.").
- Files are identified by **file number**. Map upload, digitization page-add and similar calls accept a file number
  where they used to need a barcode; a number shared by several files is refused rather than guessed.
- New files get an internal id (the next `RF-##########`) and new shelves/almirahs derive one from their code, so no
  barcode has to be typed. The stored id still links maps, scans and history; nothing is migrated.
- Reports drop barcode columns, `barcodes.print` is not offered in permissions, movement and activity sentences no
  longer lead with the internal id, and bulk-import messages say "ID".

Rows that carry only the internal id now also carry `fileNumber` (issue lines, movements, digitization pages, map
pages), and map pages carry `fileId`, so screens never need a barcode lookup.

## Rooms

`POST /api/locations/rooms`, `PUT /api/locations/rooms/{id}`, `DELETE /api/locations/rooms/{id}` (Admin, Supervisor).
Name is required and unique (case-insensitive); the code is generated (`RM-001`, ...) and never reused; delete is
refused while the room has sections, almirahs or files. All three are audited and announced on the locations channel.

## Real-time

The hub at `/hubs/recordroom` requires a signed-in session. A client calls `Subscribe(channels)` with the
channels its view depends on (`files`, `locations`, `issues`, `movements`,
`digitization`, `audit`, `dashboard`, `uploads`). Every connection joins
`dashboard` automatically, so the stat cards stay live on every screen.

Browser WebSocket and EventSource handshakes can carry the bearer token in the
transport URL. The deployment script disables the Nginx access log for
`/hubs/` to keep those URLs out of logs. Apply the same rule when configuring
another reverse proxy.

A write publishes `notification` to its channel and to `dashboard`, after
clearing the cached aggregates so a client that refetches on the notification
cannot read a count one write stale. Publishing is best-effort: a SignalR
failure never fails a write that already committed.
