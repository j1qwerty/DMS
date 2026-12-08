# Production dependency verification

This runbook checks the dependencies that are present in the deployed API
process. Run it in staging on the same OS, publish layout, service identity,
database policy, OCR provider and reverse-proxy path intended for production.
Do not copy or print the deployment environment file: it contains secrets.

## Required production configuration

Set these values through the secret manager or the service environment (the
double-underscore form is the environment-variable spelling):

| Setting | Production requirement |
| --- | --- |
| `ASPNETCORE_ENVIRONMENT` | `Production` |
| `ConnectionStrings__Default` | Reachable SQL Server connection using the deployment's least-privilege application login |
| `Jwt__SigningKey` | Unique secret of at least 32 characters; do not use the checked-in development placeholder |
| `App__DemoMode` | `false` |
| `Database__MigrateOnStartup` | Follow the approved migration process; if startup migrations are disabled, deploy the schema before starting the new API |
| `Database__SeedOnStartup` | `false` unless the deployment explicitly intends the supported seed behavior; `deploy-recordroom.ps1` sets `true` |
| `FileStorage__RootPath` | Absolute private directory outside the application/content root, writable by the service account and excluded from static hosting |
| `Hangfire__Storage` | `SqlServer` (Production startup rejects in-memory storage) |
| `Ocr__Enabled` | `true` when OCR is a required service |
| `Ocr__TesseractPath`, `Ocr__TessDataPath`, `Ocr__Languages` | Valid Tesseract executable and Hindi/English models, if Tesseract is selected |
| `Ocr__Paddle__PythonPath`, worker script and model configuration | Valid provisioned Python environment and local models, if PaddleOCR is selected |
| `Cors__AllowedOrigins` | Exact trusted web origins; do not leave localhost for a public deployment |
| `Swagger__Enabled` | `false` for an internet-reachable production API unless exposure is explicitly controlled; the deploy script enforces `false` |

### First administrator on a clean deploy

`deploy-recordroom.ps1` does not set any `BootstrapAdmin__*` values and does not
create a production demo login. A clean production database therefore has no
administrator after deployment until an operator provisions one. Before the
first API startup on a clean install, place these one-time values in
`/etc/recordroom/recordroom.env` through the server's protected configuration
process:

- `BootstrapAdmin__UserName`
- `BootstrapAdmin__DisplayName`
- `BootstrapAdmin__Password` (unique, at least 12 characters, and not the demo password)

The deploy script starts the API before an operator can add these values, so
after its first clean deployment add the values while the database still has no
users or business records, then run `sudo systemctl restart recordroom-api`.
The supported bootstrap creates the administrator on that startup. Remove all
three values from the environment file and restart the service after confirming
the administrator can sign in. Do not put the password in deployment output,
source control, or a ticket.

The deploy script explicitly keeps `Database__SeedOnStartup=true`. With
`App__DemoMode=false`, this initializes permission, feature, and reference data
and supports the opt-in first-admin bootstrap; it does not create built-in demo
accounts or demo registry records.

Redis is optional for a single-node deployment. If multiple API instances are
used, configure and verify the shared Redis backplane/cache and ensure every
instance reads the same feature settings. Back up SQL Server and the document
store as one recovery point.

## Readiness check

After the API starts, call the readiness endpoint directly on the API listener
and through the configured proxy. Substitute the actual host and port:

```bash
curl --fail-with-body --silent --show-error http://127.0.0.1:5006/api/health
curl --fail-with-body --silent --show-error https://api.example.org/api/health
```

Both requests should return HTTP `200` with the minimal body
`{"status":"Healthy"}`. The anonymous response intentionally omits dependency
details; a healthy result means SQL connectivity with no pending migrations,
writable storage, a connected persistent Hangfire worker, and the selected OCR
engine are available. Redis is optional for a single-node configuration and is
not a readiness requirement. In Production, a missing required dependency
should return HTTP `503` with
`{"status":"Degraded"}`; do not route production traffic to a degraded
instance. For a failed probe, use server-side logs to identify the dependency
category; do not expose detailed diagnostics through the public endpoint.

The endpoint deliberately returns generic statuses. Review the service logs
for diagnostics without copying credentials, tokens, connection strings or
OCR input into a ticket. Verify the effective `Document storage root` log entry
points to the configured private directory.

## OCR and native runtime smoke

Readiness is a configuration probe, not proof that a real page can be
processed. It does not exercise every native PDF/OpenCV path, validate PDF
font coverage, or recognize a representative page. Tesseract readiness checks
the executable and requested `.traineddata` files; it does not prove
recognition quality. PaddleOCR readiness confirms the configured Python and
worker script paths; it does not import PaddleOCR or load the model.

In staging, use a synthetic, non-sensitive Hindi/English multipage PDF and
image. Confirm all of the following with the provider selected for deployment:

1. Upload/import produces readable non-black page images and preserves the
   uploaded original checksum.
2. OCR returns the expected fixture text, including a blank page without
   treating an engine failure as a valid blank result.
3. A queued job completes and its saved text can be read after restarting the
   API and persistent worker.
4. A Studio PDF build succeeds with the deployed font packages, and its output
   opens with readable Devanagari text where that content is present.
5. The published output contains the OS-appropriate managed/native libraries
   and the bundled `tessdata/eng.traineddata` and `tessdata/hin.traineddata`.

For Linux deployments using Tesseract, the documented system packages are
`tesseract-ocr`, `tesseract-ocr-eng`, and `tesseract-ocr-hin`. For PDF output,
install `libfontconfig1`, `fonts-dejavu-core`, and `fonts-noto-devanagari` (or
an approved equivalent). The project supplies PDFium and OpenCV native runtime
packages for its supported publish targets; verify the actual deployed target
because a successful build on another OS is not a native-runtime check.

## Evidence limits and follow-up

Record the target OS/runtime identifier, publish artifact version, sanitized
configuration profile, HTTP status and readiness fields, OCR provider, and
fixture checksums/results. Never record secret values or production document
content.

The database and document-store restore rehearsal is described in
[`docs/PRODUCTION-BACKUP-RESTORE-RUNBOOK.md`](../docs/PRODUCTION-BACKUP-RESTORE-RUNBOOK.md).
That runbook is a procedure only; an operator must record a real staging restore
before treating restore integrity as demonstrated.

This checklist does not establish SQL Server full-text-search availability,
multi-instance feature propagation, backup/restore integrity, least-privilege
permissions, performance at collection scale, or reverse-proxy security
headers. Those require their own staging or infrastructure checks. SQLite flow
tests and a source build do not substitute for the SQL Server/native checks
above.

The current `deploy-recordroom.ps1` grants its application login `db_owner`.
This is a known outstanding privilege risk; startup migrations and Hangfire
schema initialization currently use that login. Do not reduce its role until a
compatible split migration/deployment identity and Hangfire permission plan
has been verified in staging.
