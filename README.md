# Document Management System (with an additional Record Room section)

## Start the app

With the .NET 10 SDK and SQL Server running, start the API from the repository root.

```powershell
$env:ASPNETCORE_ENVIRONMENT = 'Development'
$env:App__DemoMode = 'true'
dotnet run --project dotnet-api/src/RecordRoom.Api --urls http://localhost:5199
```

In a second terminal with Node.js 22+, start the frontend at [localhost:5173](http://localhost:5173).

```powershell
cd record-room-frontend
corepack enable
corepack prepare pnpm@10.15.0 --activate
pnpm install
pnpm dev
```

See the [project and OCR guide](docs/PROJECT-AND-OCR.md) for the document workflow, local configuration, verification commands, and PaddleOCR deployment.

The product is a **Document Management System**: a document register with search
(full-text, OCR-backed), scanned-document storage with versioning, reports and
audit. The **Record Room** is an *additional section inside the same app* for
the physical files behind the documents: issue / return / movement, rooms and
shelves, and barcodes. It is built for ~25 lakh files.

v2 (digitization engine, custody chain, permission-matrix hardening) is in
progress. Its current implementation findings are tracked in the
[frontend gap report](docs/GAP-REPORT-FRONTEND.md) and
[backend gap report](docs/GAP-REPORT-BACKEND.md); manual verification steps for
build-passing commits are in the [manual test plan](docs/MANUAL-TEST-PLAN.md).
Product overview:
[`docs/OVERVIEW.md`](docs/OVERVIEW.md).

Barcode, Record Room, A0 Maps and Support are runtime feature groups. See [feature visibility](docs/BARCODE-SWITCH.md); existing code defaults groups off absent overrides. The latest requirements call for Super Admin control and barcode-independent core workflows. See SRS and traceability.

## Repository layout

| Path | Status |
|---|---|
| `record-room-frontend/` | React + TypeScript frontend, API-backed in `http` mode |
| `jhs_digitization-og-php-app/` | Legacy CodeIgniter PHP reference source when present — reference-only, do not edit |
| `dotnet-api/` | .NET 10 + SQL Server backend implementing the frontend service contract |
| `docs/` | SRS, traceability, active references, historical snapshots and removal candidates; `docs/docs-og/` preserved untouched |

## Where to start

1. [Software requirements specification](docs/SRS.md) — canonical current and requested workflows, roles, states, feature flags and acceptance.
2. [Requirement traceability](docs/SRS-TRACEABILITY.md) — existing implementation vs requested scope, code references and priority.
3. [Documentation index](docs/README.md) — current, historical and removal-candidate documents. Original docs/docs-og remains protected.
4. [Current gap implementation status](docs/GAP-IMPLEMENTATION-STATUS.md), [manual acceptance](docs/MANUAL-TEST-PLAN.md), [project and OCR guide](docs/PROJECT-AND-OCR.md).

## Frontend (the current build)

- Stack: React 19, TypeScript, Vite 7, Tailwind v4, Motion,
  `@chenglou/pretext`, TanStack Query (reserved for the API).
- Inquiry and media pages use the same HTTP service layer as the rest of the
  API-backed app.
- Data access goes through `src/services`, a typed contract shared by the HTTP
  and in-memory adapters.
  The in-memory adapter persists to `localStorage` and publishes to React on
  every write, so a change on the issue desk appears on the movement log, the
  audit trail and the dashboard in the same tick.
- Routes: `/login`; protected app routes `/`, `/search`, `/rooms`,
  `/rooms/:roomId`, `/files`, `/files/new`, `/files/:fileId` (with details,
  scan, preview, OCR, Studio and map subpaths), `/issue`, `/return`,
  `/movement`, `/barcodes`, `/scan`, `/digitization`, `/review`,
  `/review/:fileId`, `/custody` (redirects to the custody tab in Digitization),
  `/maps`, `/reports`, `/support`, and `/settings`; administration routes are
  `/admin/users`, `/admin/employees`, `/admin/departments`, `/admin/locations`,
  `/admin/bulk-import`, `/admin/maps`, and `/admin/audit`. Feature and
  permission guards apply to protected routes. `/` redirects to `/files`.
- Setup: Node 22 + pnpm 10.15.0 — `corepack enable && corepack prepare
  pnpm@10.15.0 --activate && pnpm install && pnpm dev`. Full command and
  verify reference lives in `AGENTS.md`.
- Deploy: Netlify (`netlify.toml`, `pnpm build` → `dist`, SPA fallback). No
  environment variables required.

## Legacy app

`jhs_digitization-og-php-app/`, when present in the checkout, is the original CodeIgniter 3 system (auth,
employee/digitization uploads with page versioning, file registry with barcode
checks, room→section→almirah→shelf hierarchy, single + multi-file issue/return,
reports/Excel exports, PDF stitching, OTP mobile API, ~14k `file_tbl` rows in
the shipped SQL dump). Keep it untouched; consult its controllers, models and
SQL before re-implementing any behaviour. The current checkout's implementation
findings are in `docs/GAP-REPORT-FRONTEND.md` and
`docs/GAP-REPORT-BACKEND.md`.

## Legacy live project

Live CodeIgniter app on the Contabo VPS (bare IP + port, HTTP only):

- URL: `http://147.93.155.185:8080/`
- Login: `admin` / `admin123` (shown + pre-filled on the login screen)
- Deploy: `.\deploy-lagacy-recordroom.ps1` (add `-SkipConfirm` for CI)
- Web root: `/var/www/legacy-recordroom/html`, nginx site `legacy-recordroom`

## Modern app live project

React frontend + .NET 10 API on the same Contabo VPS (bare IP + port, HTTP
only — a bare IP cannot get a normal TLS certificate):

- Web: `http://147.93.155.185:8083/` (SPA served by nginx, calls same-origin `/api`)
- API health: `http://147.93.155.185:8083/api/health` (proxied to the API on `127.0.0.1:5006`)
- Swagger: `http://147.93.155.185:8083/swagger/`
- Login: `admin` / `Demo@12345` (also `supervisor`, `operator`, `employee`; mobile PIN `1234`)
- Deploy: `.\deploy-recordroom.ps1` — interactive menu `1` API only, `2` web only, `3` both
  (or `-Target api|web|both -SkipConfirm` for CI)
- VPS layout: web root `/var/www/recordroom/html`, API `/var/www/recordroom/app`
  (systemd `recordroom-api`), env `/etc/recordroom/recordroom.env`,
  nginx site `recordroom`, SQL Server database `RecordRoom` + login `recordroom_app`
- The API applies EF migrations and seeds the demo dataset on first boot.
- **OCR and fonts.** The deployment script installs Tesseract with English and Hindi models, plus Fontconfig, DejaVu, and Noto Devanagari for searchable PDFs. The [project and OCR guide](docs/PROJECT-AND-OCR.md#deploy-paddleocr-on-a-cpu-vps) covers the optional local PaddleOCR worker.

## Roadmap

The [SRS](docs/SRS.md) and [traceability matrix](docs/SRS-TRACEABILITY.md) define the latest requested scope and gaps. Existing gap reports/status and manual plan remain separate evidence. Historical scope and roadmap snapshots are preserved under [docs/stale/](docs/stale/). This documentation update does not implement new features or certify runtime acceptance.
