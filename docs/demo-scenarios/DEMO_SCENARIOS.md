# Record Room & Document Management System (DMS) — Demo Scenarios Guide

- **Project / Version:** Record Room DMS — Branch `v2c` (reviewed at commit `ce5e967`, 2026-12-09)
- **Scope:** All implemented modules across the React/TypeScript frontend (`record-room-frontend/`) and the .NET 10 / SQL Server API (`dotnet-api/`), covering Document Management, OCR & Reader, Scan Studio, Digitization Review & Custody Chain, Physical File Issue/Return & Movement, Feature-Gated Record Room Locations/Barcodes/Maps, Reporting & Audit, and Administration.
- **Verification Status:**
  - **Code verified** across frontend routes, service contracts/adapters, controllers, services, background jobs, and unit/integration test sources.
  - **Runtime verified (partial, local mode):** Offline Vitest execution of `record-room-frontend` passed **34 of 37** test suites (with 7 pre-existing failures in `tests/round4.test.ts` [4], `tests/services.test.ts` [2], and `tests/palette-commands.test.ts` [1], and 28 live-API tests skipped in `tests/api-contract.test.ts` and `tests/realtime.test.ts` because no API instance was running on `localhost:5199`).
  - **Unverified at runtime in this session:** Live .NET 10 API against SQL Server, Hangfire worker restarts, native Tesseract/PaddleOCR execution, SignalR live push, `dotnet test` (blocked by NuGet cache sandbox permissions), and live browser UI walkthroughs. See [Coverage Matrix and Unresolved Gaps](#coverage-matrix-and-unresolved-gaps).
- **Last Reviewed:** 2026-12-09

---

## 1. How to Use This Guide

### Client Demo Path (Business Stakeholders & End Users)
1. Review **Demo Preparation** and **Role and Terminology Overview** to set up a disposable environment and understand the four roles.
2. Follow the **Recommended Demonstration Order** starting with **DS-001** (Sign-In), **DS-003** (New File & Upload), **DS-006 / DS-007** (OCR & Reader), **DS-009 / DS-010 / DS-011** (Scan Studio), **DS-013 / DS-014** (Review & Custody), and **DS-015 / DS-016** (Issue & Return).
3. In the companion HTML presentation ([`index.html`](index.html)), keep **Client view** selected so the walkthroughs stay focused on what to click, who acts next, and what the audience sees on screen.

### Technical Review Path (Developers, QA & Architects)
1. Switch the HTML presentation to **Technical view** (or read the **Detailed steps**, **Decision points**, and **Technical details and references** sections below) to inspect exact HTTP endpoints, authorization policies (`perm:*`), SignalR channels, optimistic concurrency tokens, idempotency keys, background Hangfire jobs, and local-mode vs HTTP-mode differences.
2. Cross-check open items in the **Coverage Matrix and Unresolved Gaps** against `docs/GAP-IMPLEMENTATION-STATUS.md`, `docs/GAP-REPORT-BACKEND.md`, `docs/GAP-REPORT-FRONTEND.md`, and `docs/MANUAL-TEST-PLAN.md`.

### Scenario Reading Conventions
- **Manual vs. Automated Actions:** Manual UI/API actions name the human role (`Admin`, `Supervisor`, `Operator`, `Employee`). Background processing, SignalR broadcasts, and scheduled jobs are explicitly labeled **`System (Automated)`**.
- **Modes (`local` vs `http`):** The frontend supports an offline browser demo adapter (`VITE_API_MODE=local`, persisted in `localStorage` / IndexedDB) and a live API adapter (`VITE_API_MODE=http`, talking to `dotnet-api/`). Differences are called out explicitly where behavior diverges.
- **Feature Visibility Defaults:** On a clean database or fresh `local` build without env overrides, the four optional feature groups (`recordRoom`, `barcode`, `maps`, `support`) default to **off** (matching the Zila Panchayat deployment scope). Scenarios for those modules explain how to toggle them on in **Settings → Feature visibility**.

---

## 2. Demo Preparation

### Safe Demo Environments
Never run a demonstration or destructive test against production data. Use one of these two disposable setups:

1. **Standalone Offline Demo (`local` mode — zero backend required):**
   - In `record-room-frontend/.env.local`, set `VITE_API_MODE=local` (or remove `.env.local`).
   - Run `pnpm install` and `pnpm dev` from `record-room-frontend/` (opens on `http://localhost:5173`).
   - Top bar displays a **`Demo data`** indicator. State is stored in browser `localStorage` (`rr-db-v2`, `rr-features-v1`, `rr-perm-matrix-v1`) and IndexedDB (`rr-documents`).
   - **Limitations in `local` mode:** OCR runs as deterministic stub text, scan image rotation/enhancement updates metadata only without transforming pixel bytes, attachment OCR jobs and durable Studio PDF import jobs are unsupported, and registry totals display the historical reference estimate (`2,478,450`).

2. **Full-Stack Live API Demo (`http` mode — SQL Server + .NET 10 API):**
   - Configure a disposable SQL Server database and private document storage folder (`FileStorage:RootPath`, outside `ContentRootPath` in Production).
   - Start the API in Development Demo Mode:
     ```powershell
     $env:ASPNETCORE_ENVIRONMENT = 'Development'
     $env:App__DemoMode = 'true'
     dotnet run --project dotnet-api/src/RecordRoom.Api --urls http://localhost:5199
     ```
   - Configure `record-room-frontend/.env.local` with `VITE_API_MODE=http` and `VITE_API_BASE_URL=http://localhost:5199`, then start `pnpm dev`.
   - Top bar displays a green **`Live API`** indicator (polled via `GET /api/health` every 15s).

### Demo Accounts (Non-Production Aliases & Fixtures Only)
When `ASPNETCORE_ENVIRONMENT=Development` and `App__DemoMode=true` (or in `local` mode), the seeder provisions four active demo accounts and one inactive account. Outside Development Demo Mode, demo passwords, OTP/PIN shortcuts, and password recovery endpoints are disabled.

| Alias / Username | Role | Linked Employee | Status | Intended Demo Use |
| --- | --- | --- | --- | --- |
| `admin` | `Admin` | `EMP0006` (Farida Begum) | Active | Feature switchboard, OCR engine, permissions matrix, user/location admin, destructive workspace overrides |
| `supervisor` | `Supervisor` | `EMP0002` (Sneha Verma) | Active | Scan/deliverable review (`digitization.review`), custody intake/return/sign-off, employee/location edits |
| `operator` | `Operator` | `EMP0001` (Ramesh Kumar) | Active | File creation, Scan Studio uploads/reordering/OCR/PDF build, issue & return desk, barcode scan/print |
| `employee` | `Employee` | `EMP0003` (Imran Sheikh) | Active | Read-only registry/reports/worklist, Studio access (`studio.use` granted by default), restricted from admin/review/issue |
| `deputy.ceo` | `Supervisor` | `EMP0005` (Anil Yadav) | **Inactive** | Negative test for deactivated-account sign-in refusal |

> **Demo fixture note:** Built-in demo accounts use the documented development fixtures (`demo1234` in `local` mode; `Demo@12345` in Development `App__DemoMode=true`, with mobile demo PIN `1234` for API-level PIN tests). Do not reuse demo credentials in any non-disposable environment.

### Seeded Fixtures & Test Files
On an empty demo registry, seeding provides:
- **Locations:** 7 Areas (`AARI`, `AMBABAY`, `ATHODNA`, `BADORA`, `BAJNA`, `GOMTINAGAR`, `HASANGANJ` [Inactive]), 3 Rooms (`RM-001`..`RM-003`), Sections (`A`, `B`, `C` [Inactive]), Storage Units (`A-001`..`A-018`), and Shelves.
- **Departments (8) & Employees (8):** Revenue, Establishment, Audit, Education, HR, Engineering, Finance, General Administration.
- **Files (14):** Including `RF-0000124587` (`REV/2021/4587`, `Available`), `RF-0000123144` (`EST/2019/3144`, `Issued`), `RF-0000199103` (`AUD/2024/9103`, `Under Digitization` with seeded scans), and `RF-0000204551` (`ENG/2025/4551`, `Drawing`).
- **Issue Receipts (4), Scan Pages (6 across 3 files), Map Uploads (4), Custody Events (2).**
- **Upload & OCR sample files:** Use sample PDFs/images in `test-docs-for-upload-ocr-tests/` (and `dotnet-api/tests/RecordRoom.Api.Tests/Fixtures/mixed-hindi-english.png` for Hindi/English OCR checks).

### Feature Toggle Pre-Check
Before demonstrating Record Room locations (`DS-018`–`DS-019`), Barcodes (`DS-020`), Maps (`DS-021`), or Support (`DS-026`), sign in as `admin`, open **Settings → Feature visibility**, and enable the required toggles (or confirm `Settings:AllowFeatureEditing=true` on the API).

### Destructive Actions & Resetting After a Demo
- **Destructive scenarios (`DS-005`, `DS-006`, `DS-009`, `DS-019`, `DS-021`, `DS-025`):** Deleting files, attachments, deliverables, maps, locations, users, or running Studio **Reset** / **Replace workspace** permanently removes records/blobs. Run them on freshly created demo records rather than seeded records you want to keep.
- **Reset `local` mode:** Open browser DevTools → Application → clear `localStorage` keys (`rr-db-v2`, `rr-session-v1`, `rr-features-v1`, `rr-perm-matrix-v1`) and IndexedDB (`rr-documents`), then reload.
- **Reset `http` mode:** Stop the API, drop/recreate the disposable SQL Server database, clear the private `FileStorage:RootPath` folder, and restart the API with `App__DemoMode=true` to re-seed cleanly.

---

## 3. Role and Terminology Overview

### Roles & Permission Summary
Access is governed by **21 granular permissions** across 4 roles (`MATRIX_V1`, editable at runtime by an Admin except for Admin itself, which always holds all 21 permissions):

| Role | Plain-Language Responsibility | Key Default Grants | Notable Restrictions (Default) |
| --- | --- | --- | --- |
| **Admin** | System owner & configuration steward | All 21 permissions + Admin-only actions (OCR engine switch, sidecar backfill, removing `Approved` scans, editing permissions) | Fixed full access; cannot delete self or last active Admin |
| **Supervisor** | Digitization quality reviewer & floor lead | 19 permissions: files CRUD + bulk import, issue/return, locations edit, `digitization.review`, employees edit, `audit.view`, `reports.export`, `barcodes.print` | Cannot edit users/permissions (`users.edit`), cannot view `audit.fileViews` |
| **Operator** | Front-desk & digitization specialist | 11 permissions: `files.view`/`create`, `issue.issue`/`return`, `locations.view`, `digitization.view`/`upload`, `studio.use`, `employees.view`, `reports.view`, `barcodes.print` | Cannot edit/delete files or locations, cannot approve/reject scans or PDFs, cannot export CSV reports or view audit logs |
| **Employee** | Departmental reader / basic workspace user | 4 permissions: `files.view`, `digitization.view`, `studio.use`, `reports.view` | Read-only on registry/worklist/reports; cannot upload documents, issue/return files, review, or open Admin pages |

### Plain-Language Glossary
- **Permanent File ID (`RF-##########`):** Immutable identity for a physical record (e.g., `RF-0000124587`) that stays constant even if the file moves shelves. When the **Barcode identification** switch is off, the UI hides `RF-` barcode labels and identifies records by **File number** (e.g., `REV/2021/4587`).
- **Document Attachment (`RecordFileDocument`):** A full uploaded PDF or image stored directly on a file record, versioned (`v1`, `v2`, ...), with background page-level OCR.
- **Scan Page (`FileScan`):** An individual digitized page inside **Scan Studio**, tracked through `Processing` → `Pending review` → `Approved` / `Rejected` / `Duplicate` / `Active`.
- **Deliverable PDF (`DocumentDerivative`):** A compiled PDF built in Scan Studio from `Approved` scan pages (or created by compressing an existing version). Every new deliverable enters **`Pending approval`** status until a reviewer signs off.
- **Scan Studio:** The per-file workspace (`/files/:fileId/studio`) for importing PDFs/pages, reordering, rotating/enhancing scans, comparing Original vs Processed copies, editing/re-running page OCR, and building deliverable PDFs.
- **OCR Engine (`tesseract` / `paddleocr`):** Text recognition service supporting English + Hindi (`hin+eng` in Tesseract; `PP-OCRv5` Devanagari/English in PaddleOCR). Manual edits mark pages as corrected so background OCR reruns do not overwrite human corrections.
- **Custody Chain:** An immutable handover ledger under **Digitization → Custody** tracking physical batches (`Intake` from departments, `Reconcile` counted total, partial/full `Return`, and final `Sign off`).
- **Optimistic Concurrency & Idempotency:** Multi-user edits (Studio order/workspace, OCR edits, deliverable review, issue creation, custody reconcile/return) pass a revision token (`expectedWorkspaceRevision`, `expectedRevision`, `expectedSourceRevision`, `expectedStatus`) or UUID `requestId`/`operationId` so stale tabs receive a `409 Conflict` instead of overwriting newer work, and duplicate retries replay safely.

---

## 4. Recommended Demonstration Order & Scenario Index

For a live end-to-end stakeholder demonstration, run the core path in order: **DS-001 → DS-003 → DS-004 → DS-006 → DS-007 → DS-009 → DS-010 → DS-011 → DS-013 → DS-014 → DS-015 → DS-016 → DS-022**. Enable optional feature toggles first if showing **DS-018–DS-021** or **DS-026**.

| ID | Module | Scenario | Roles | Purpose | Prerequisites / Dependency | Coverage Status |
| --- | --- | --- | --- | --- | --- | --- |
| **DS-001** | Auth & Access | Web Sign-In, Role Scoping & Safe Session Logout | Admin, Supervisor, Operator, Employee | Show authentication, dynamic capability gating, and session revocation | Clean browser session; demo users seeded | Implemented · Code verified (auth unit tests pass) |
| **DS-002** | Auth & Access | API Mobile OTP, PIN Sign-In & Password Recovery | Operator, Admin (API callers) | Document mobile/API-only auth endpoints and Dev isolation | Live API with `App__DemoMode=true` | Implemented (API-only) · Code verified |
| **DS-003** | Document Register | Register a New File with Optional Location & Initial Scan Upload | Operator, Supervisor | Create a permanent file record with location & crash-safe attachment upload | `files.create`; `recordRoom` on if assigning shelf | Implemented · Code verified (validation tests pass) |
| **DS-004** | Document Register | Search, Filter & Inspect File Records (Metadata + Full-Text OCR Search) | Employee, Operator, Supervisor | Find records across metadata and OCR text and inspect details | Seeded or newly created files with OCR text | Implemented · Code verified (OCR search tests pass) |
| **DS-005** | Document Register | Relocate or Safely Delete a File Record | Supervisor, Admin | Move physical files between active shelves and enforce delete guards | `files.edit`; `recordRoom` on for relocate | Implemented · Code verified |
| **DS-006** | Documents & OCR | Upload Versioned PDF Attachments & Track Durable Background OCR | Operator, System | Upload multi-page PDFs with idempotency and track queued OCR jobs | `digitization.upload`; HTTP mode for real OCR jobs | Implemented · Code verified (upload/map tests pass) |
| **DS-007** | Documents & OCR | Inspect, Search & Manually Correct Document OCR Text | Operator, Employee | Read versioned PDFs, search inside PDF, and save protected OCR corrections | File with uploaded PDF (`DS-006`) | Implemented · Code verified (draft/OCR tests pass) |
| **DS-008** | Documents & OCR | Compress a Stored PDF or Deliverable Version | Operator | Estimate size savings and save a compressed pending deliverable copy | `digitization.upload`; stored PDF or derivative | Implemented · Code verified (compression tests pass) |
| **DS-009** | Scan Studio | Import Pages into Scan Studio & Manage Composition Order | Operator, Supervisor, Admin | Unpack/upload scan pages, reorder safely, and stage workspace replacements | `studio.use` (`digitization.review`/Admin for replace) | Implemented · Code verified (order/reset tests pass) |
| **DS-010** | Scan Studio | Enhance, Rotate, Compare & Re-run Page-Level Scan OCR | Operator | Improve scan legibility, compare Original vs Processed, and refine page OCR | Pending/Rejected scans in Studio (`DS-009`) | Implemented · Code verified (local mode metadata-only) |
| **DS-011** | Scan Studio | Build a Searchable Deliverable PDF from Approved Scans | Operator, System | Compose approved pages with embedded OCR text into a deliverable build | Approved scans (`DS-013`) in Studio | Implemented · Code verified (local build tests pass) |
| **DS-012** | Digitization & Custody | Track Digitization Progress on the Operator Worklist | Operator, Supervisor, Employee | Monitor per-file scan, deliverable, import, and OCR job status across registry | `digitization.view` (`files.view` for job counts) | Implemented · Code verified |
| **DS-013** | Digitization & Custody | Multi-Role Review & Approval of Scan Pages and Deliverable PDFs | Supervisor, Operator | Review grouped pending pages/builds, approve or reject with mandatory notes | `digitization.review`; pending scans/PDFs (`DS-009`/`DS-011`) | Implemented · Code verified (review UI/API; 4 local tests fail on rev arg) |
| **DS-014** | Digitization & Custody | Record Physical Custody Intake, Reconciliation, Partial Returns & Sign-Off | Supervisor, System | Track physical batch handover, count variances, partial returns, and sign-off | `digitization.review` for writes | Implemented · Code verified (custody unit tests pass) |
| **DS-015** | Issue & Movement | Issue Single or Multiple Physical Files to a Borrower | Operator | Issue `Available` files against employee lookup with duplicate-issue protection | `issue.issue`; at least one `Available` file | Implemented · Code verified (issue unit tests pass) |
| **DS-016** | Issue & Movement | Partial and Full Return of Issued Files with Condition Recording | Operator, System | Record partial/full returns, physical condition, and overdue status updates | `issue.return`; open receipt from `DS-015` | Implemented · Code verified (return unit tests pass) |
| **DS-017** | Issue & Movement | Trace Physical File Movement History | Operator, Supervisor | Audit chronological physical movements across issue, return, and relocation | `issue.issue` or `issue.return` | Implemented · Code verified (movement paging tests pass) |
| **DS-018** | Record Room & Spatial | Explore Rooms, Storage Units & Shelf Occupancy | Operator, Supervisor | Drill down Room → Section → Almirah → Shelf occupancy and shelf contents | Feature `recordRoom=true`; `locations.view` | Implemented · Code verified |
| **DS-019** | Record Room & Spatial | Manage Location Hierarchy & Guarded Deactivation (Admin) | Admin, Supervisor | Create/edit Rooms, Sections, Units, Shelves, and Areas with occupancy guards | Feature `recordRoom=true`; `locations.edit` | Implemented · Code verified (location guard tests pass) |
| **DS-020** | Record Room & Spatial | Generate Barcode/QR Labels & Validate Scans | Operator, Supervisor | Preview/queue Code 128 & QR labels and resolve scanned payloads to records | Feature `barcode=true`; `barcodes.print` / `digitization.upload` | Implemented (with "Mark printed" UI stub) · Code verified |
| **DS-021** | Record Room & Spatial | Upload & Review Large-Format Spatial Maps | Operator, Supervisor | Upload versioned map sheets (superseding prior approved to `Duplicate`) and review | Feature `maps=true`; `files.view` / `digitization.upload` / `digitization.review` | Implemented · Code verified |
| **DS-022** | Governance & Reporting | Preview Reports & Export Formula-Safe CSVs | Employee, Operator, Supervisor | Build 8 operational reports and export CSVs safely (5,000-row API bound) | `reports.view` (`reports.export` for CSV) | Implemented · Code verified (CSV/report tests pass) |
| **DS-023** | Governance & Reporting | Inspect Audit Logs, Login History & File View Tracking | Supervisor, Admin | Review grouped activity trails, login outcomes, and `audit.fileViews` tracking | `audit.view` (`audit.fileViews` for File views tab) | Implemented · Code verified (audit group tests pass) |
| **DS-024** | Governance & Reporting | Bulk Import Physical Files via Two-Phase Validate & Commit | Supervisor, Admin | Validate pasted CSV rows against shelves/duplicates and commit valid rows | `files.bulkImport` (direct URL `/admin/bulk-import`) | Implemented (hidden from nav) · Code verified (bulk tests pass) |
| **DS-025** | Admin & Config | Manage Users, Employees, Departments & Editable Permission Matrix | Admin, Supervisor | Manage accounts/staff/departments and dynamically adjust role permissions | `users.view`/`edit`, `employees.view`/`edit` | Implemented · Code verified (permission tests pass) |
| **DS-026** | Admin & Config | Configure Feature Visibility Switchboard, OCR Engine & Support Inquiries | Admin, All Authenticated Users | Toggle feature groups, switch Tesseract/PaddleOCR, submit inquiries, run backfill | `Admin` for switches/OCR engine/backfill; `support=true` for `/support` | Implemented · Code verified |

---

## 5. Detailed Scenarios

## Module 1: Authentication, Session & Access Control (`Auth & Access`)

### DS-001: Web Sign-In, Role Scoping & Safe Session Logout

**Module:** Auth & Access
**Scenario:** A user signs into the web application with username and password, receives role-scoped navigation and permissions, and signs out cleanly so their session cannot be reused.
**Why it matters:** Proves that every role (`Admin`, `Supervisor`, `Operator`, `Employee`) sees only the desks and actions permitted to them, and that signing out immediately closes both the browser session and server-side SignalR/JWT access.
**Roles involved:** `Admin`, `Supervisor`, `Operator`, `Employee` (human actors); `System (Automated)` (JWT/session validator & SignalR).
**Prerequisites:** Browser open at `/login` with no active session; in `http` mode, API running with seeded demo users (`App__DemoMode=true`).
**Trigger:** User navigates to any protected route (e.g., `/files` or `/review/:fileId`) while signed out, redirecting to `/login`, or opens `/login` directly.
**Expected outcome:** Valid active credentials sign in, restore the safe return path (or `/files`), render role-appropriate sidebar tabs, and `Sign out` ends the session and returns to `/login`.
**Verification:** Code verified (`LoginPage.tsx`, `AuthController.cs`, `RouteGuards.tsx`, `SessionStateValidator.cs`); Runtime verified in `local` mode via `tests/services.test.ts` (auth invalid/deactivated/sign-out) and `tests/signout.test.ts`.

#### Quick walkthrough

1. Open `/login`. Notice the top-level sign-in form offers **User name** and **Password** only (mobile OTP, PIN, and recovery are intentionally omitted from the web login screen).
2. In `local` demo mode, click a quick-fill demo button (e.g., **`operator`**) or enter `operator` + demo password and click **Sign in**.
3. Observe navigation to `/files` (or the captured deep-link path) with Operator sidebar entries visible (**Documents**, **Digitization**, **Review**, **Issue & return**, **Reports**, **Settings**) and **Administration** hidden.
4. Attempt to open `/admin/users` directly in the address bar; observe the **"Not available for your role"** guard card with **Back to registry**.
5. Click **Sign out** in the sidebar footer; the session clears immediately and redirects to `/login`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Unauthenticated user | Protected URL (e.g., `/files/1/ocr`) | Navigate directly while signed out | `RequireAuth` reads `useSession()` (`session.get()`); `safeReturnPath()` stores intended destination | Captures safe internal return path before redirecting | Redirects to `/login` with `state.from` preserved |
| 2 | User (`Operator`) | `/login` (`LoginPage.tsx`) | Enter `operator` and valid password; click **Sign in** | `POST /api/auth/login` (`AllowAnonymous`, rate-limited 10/60s); local mode verifies `DEMO_PASSWORD` | Authenticates active user via PBKDF2 hash, writes `LoginHistoryEntry` (`Web`, `Success`) and `AuditAction.Login` | Returns JWT + `UserDto` (`http`); client sets token & navigates to `from` (or `/files`) |
| 3 | `System (Automated)` | `App.tsx` / `RouteGuards.tsx` | Hydrate caller capabilities & feature switches after sign-in | `GET /api/auth/me` (`[Authorize]`) and `GET /api/config`; SignalR connects to `/hubs/recordroom?access_token=...` | Fetches authoritative DB `RolePermissions` (filtered by active features) and binds SignalR `rr:session:{jti}` | `permissionsStore` becomes `'ready'`; sidebar & routes unlock for granted permissions |
| 4 | User (`Operator`) | Browser URL `/admin/users` | Navigate directly to a restricted Admin route | `RequirePermission('users.view')` checks `can(user.role, 'users.view')` | Prevents unauthorized UI access (API also enforces `[Authorize(Policy = "perm:users.view")]`) | Renders **"Not available for your role"** card with link back to `/files` |
| 5 | User (`Operator`) | Sidebar footer (`Sidebar.tsx`) | Click **Sign out** | Client clears token/session via `invalidateAuthSession()`, fires `POST /api/auth/logout` (`[Authorize]`) | Server stamps `LoginHistoryEntry.LogoutAt`, writes `AuditAction.Logout`, and publishes SignalR `session.revoked` | Session ends immediately; subsequent requests with old JWT fail `ISessionStateValidator` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 2 | Wrong password or unknown username | API returns `401`/failure and logs `LoginOutcome.Failed` in `LoginHistory` | Unauthenticated; inline alert shown on `/login` | Step 2 (retry) |
| Step 2 | Inactive account (`deputy.ceo`, `active = false`) | Sign-in refused; attempt logged as `Failed` | Unauthenticated; account-disabled error shown | End |
| Step 2 | `local` mode vs `http` mode | `local` shows 4 quick demo account buttons (`admin`, `supervisor`, `operator`, `employee`); `http` hides quick buttons and demo hints | User signs in with appropriate demo fixture | Step 3 |
| Step 3 | `GET /api/auth/me` fails due to network error in `http` mode | `RequirePermission` shows loading/error state with **Retry** button rather than failing open | Operator (capability load `'error'`) | Retry or Step 5 |

#### Technical details and references

- **Endpoints & Policies:** `POST /api/auth/login` (`AllowAnonymous`, rate limit `login` 10/60s), `GET /api/auth/me` (`[Authorize]`), `POST /api/auth/logout` (`[Authorize]`), `GET /api/config` (`AllowAnonymous`, `NoStore`), SignalR `/hubs/recordroom` (`SessionRevocationHubFilter`).
- **Session & Security Guards:** JWT claims exclude permissions (`Permissions` are fetched via `/api/auth/me` and cached 30s server-side in `PermissionService`). `ISessionStateValidator.IsCurrentAsync` checks an open `LoginHistoryEntry` (`SessionId == jti && LogoutAt == null`) and active `AppUser` on every API/Hub request, failing closed on DB errors.
- **Source pointers:** `record-room-frontend/src/pages/LoginPage.tsx`, `record-room-frontend/src/layouts/RouteGuards.tsx`, `record-room-frontend/src/services/permissions.ts`, `record-room-frontend/src/services/http/index.ts`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/AuthController.cs`, `dotnet-api/src/RecordRoom.Api/Application/Services/AuthService.cs`, `dotnet-api/src/RecordRoom.Api/Infrastructure/Auth/SessionStateValidator.cs`.

#### Demo checks and cleanup

- **Verify:** In **Administration → Audit & logins → Logins** (as `Admin` or `Supervisor`), confirm `Success`, `Failed` (if tested), and `Signed out` entries appear with `Web` channel.
- **Cleanup:** Sign back in as `admin` or the next role needed for subsequent scenarios.

---

### DS-002: API Mobile OTP, PIN Sign-In & Password Recovery (API / Mobile Surfaces)

**Module:** Auth & Access
**Scenario:** Mobile or API callers authenticate via one-time passcode (OTP), 4-digit PIN, or complete an OTP-backed password recovery when running in Development Demo Mode.
**Why it matters:** Preserves legacy mobile app sign-in contracts and admin-assisted password recovery while strictly isolating demo shortcuts from production builds.
**Roles involved:** `Operator` / `Employee` (API/mobile caller), `Admin` (out-of-band OTP relay in production/demo), `System (Automated)` (rate limiter & `DemoAuthOptions`).
**Prerequisites:** Running `dotnet-api/` with `ASPNETCORE_ENVIRONMENT=Development` and `App__DemoMode=true` (or `local` service adapter tests). *Not exposed in `LoginPage.tsx` web UI.*
**Trigger:** Client/API caller invokes `/api/auth/otp/request`, `/api/auth/pin`, or `/api/auth/recovery/request`.
**Expected outcome:** In Development Demo Mode, OTP/PIN issue valid JWT tokens and recovery updates the PBKDF2 password hash; outside Development Demo Mode, all three endpoints refuse requests cleanly.
**Verification:** Code verified (`AuthController.cs`, `AuthService.cs`, `DemoAuthIsolationTests.cs`); Runtime verified in `local` mode (`tests/services.test.ts` OTP test); HTTP OTP non-echo tested in `tests/api-contract.test.ts` (skipped offline).

#### Quick walkthrough

1. Notice that `LoginPage.tsx` intentionally omits OTP, PIN, and Forgot Password tabs (documented for phone app / API callers).
2. In `http` Development Demo Mode, an API caller posts `{"userName":"operator"}` to `/api/auth/otp/request`. The API returns `challengeId` and `expiresAt` without echoing the 6-digit OTP over HTTP (the OTP is written to server logs).
3. Caller submits `userName` + logged OTP to `/api/auth/otp/verify` (or submits `DemoPin` `"1234"` to `/api/auth/pin`) and receives a JWT logged under channel `Mobile`.
4. For password recovery, caller requests `/api/auth/recovery/request` and completes `/api/auth/recovery/complete` with a new password (`>= 8` characters).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Mobile / API caller | API Client (`http` mode) | Request OTP for `operator` | `POST /api/auth/otp/request` (rate limit 5/300s) | Generates 6-digit OTP cached 5 min (`CacheKeys.Otp`); logs OTP server-side only | Returns `200` with `{ challengeId, expiresAt }` (no OTP string over HTTP) |
| 2 | Mobile / API caller | API Client (`http` mode) | Verify OTP `{ userName, otp }` | `POST /api/auth/otp/verify` (rate limit 10/60s) | Validates active user & cached OTP; records `LoginHistoryEntry` (`Mobile`) + `AuditAction.Login` | Returns `AuthTokenResponse` (JWT + `UserDto` + `Permissions[]`) |
| 3 | Mobile / API caller | API Client (`http` mode) | Sign in with PIN `{ userName, pin: "1234" }` | `POST /api/auth/pin` (rate limit 10/60s) | Checks hardcoded `DemoPin = "1234"` when `DemoAuthOptions.Enabled` | Returns `AuthTokenResponse` (`Mobile` channel) |
| 4 | Mobile / API caller | API Client (`http` mode) | Request recovery then submit `{ userName, otp, password }` | `POST /api/auth/recovery/request` → `POST /api/auth/recovery/complete` (rate limit 3/900s) | Validates password `>= 8` chars, updates PBKDF2 hash/salt, writes `AuditAction.Update` (`AppUser`) | Password rotated; returns `UserDto` without signing user in |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Any step | API running in Production or `App__DemoMode=false` | `DemoAuthOptions.Enabled` is `false`; OTP, PIN, recovery, and `DemoPassword` sign-ins are rejected | Caller blocked (`400`/`401`) | End |
| Step 1–4 | Caller exceeds rate limit (`5/300s`, `10/60s`, or `3/900s`) | Rate limiter returns `429 Too Many Requests` with `Retry-After` and `X-RateLimit-*` headers | Caller throttled until window resets | Retry after `Retry-After` |
| Step 1–4 | Frontend `httpAuthService` vs `localAuthService` | `local` adapter returns the generated OTP in `OtpChallenge` for offline tests; `http` adapter returns `otp: ''` and maps `recoverPassword` to `/api/auth/recovery/complete` | Behavior differs intentionally by adapter | Step 2 / Step 4 |

#### Technical details and references

- **Rate Limits (`Infrastructure/RateLimiting/`):** Keyed by client IP via Redis (`rr:ratelimit:{policy}:{ip}`) or `MemoryRateLimiter`.
- **Implementation Note:** `AuthController.cs` routes recovery completion at `POST /api/auth/recovery/complete` (which `httpAuthService.recoverPassword` calls). `LoginPage.tsx` does not render UI tabs for these endpoints.
- **Source pointers:** `dotnet-api/src/RecordRoom.Api/Api/Controllers/AuthController.cs`, `dotnet-api/src/RecordRoom.Api/Application/Services/AuthService.cs`, `dotnet-api/tests/RecordRoom.Api.Tests/DemoAuthIsolationTests.cs`, `record-room-frontend/src/services/http/index.ts`.

#### Demo checks and cleanup

- **Verify:** Inspect `LoginHistory` for `channel = "Mobile"` entries after OTP/PIN tests.
- **Cleanup:** If password recovery was run on a demo account in a disposable DB, restore or reset the demo DB before reusing that account.

---

## Module 2: Document Register, Search & File Lifecycle (`Document Register`)

### DS-003: Register a New File with Optional Location & Initial Scan Upload

**Module:** Document Register
**Scenario:** An Operator or Supervisor registers a new permanent file record, optionally assigns a shelf location, and optionally attaches an initial PDF or scan image with crash-safe upload recovery.
**Why it matters:** Establishes the permanent `RF-##########` record identity independent of physical shelf moves, validates shelf capacity/duplicates upfront, and prevents lost uploads if the browser reloads mid-request.
**Roles involved:** `Operator` or `Supervisor` (`files.create`, plus `digitization.upload` if attaching an initial scan); `System (Automated)` (location branch loading, uniqueness lock, optional OCR/import job queueing).
**Prerequisites:** Signed in with `files.create`. Enable **Rooms & shelves** (`recordRoom`) in **Settings** if demonstrating physical shelf assignment; enable **Barcode identification** (`barcode`) if demonstrating manual/suggested `RF-` barcodes.
**Trigger:** Click **New file** on `/files` (or open `/files/new`).
**Expected outcome:** A new `RecordFile` is created with an immutable `RF-##########` identity, `Shelf.Occupied` increments (if placed on a shelf), `MovementKind.FileCreated` and `AuditAction.Create` are recorded, and any attached file is saved as a versioned document (or imported into Scan Studio).
**Verification:** Code verified (`NewFilePage.tsx`, `FilesController.cs`, `attachmentRecovery.ts`); Runtime verified in `local` mode (`tests/services.test.ts` `files.validateCreate` and `files.create`, `tests/attachment-recovery.test.ts`).

#### Quick walkthrough

1. Open **Documents → New file** (`/files/new`). Enter **Subject**, choose **Department**, **Year**, and **File type** (`File`, `Letter`, `Register`, `Map`, `Drawing`, `Report`).
2. When **Barcode identification** is enabled, accept the suggested `RF-##########` barcode or enter a custom `RF-` ID; when disabled, leave barcode hidden (the system auto-generates an internal `RF-` ID and uses **File number**).
3. If **Rooms & shelves** is enabled, select **Room → Section → Almirah → Shelf** (loaded branch-by-branch) and **Position** (`1–100`), plus **Area**.
4. Optionally attach a PDF or image (`<= 48 MiB`), choosing whether to store as an attachment (triggers background OCR) or **Import pages into Scan Studio**.
5. Click **Create file**. On success, navigate to the new `/files/:fileId` record page.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `System (Automated)` | `/files/new` (`NewFilePage.tsx`) | Load dropdown choices on mount | `GET /api/files/departments` (or `departments.list`), `GET /api/locations/areas`, `GET /api/locations/selection/rooms` (`recordRoom` on), `GET /api/files/next-barcode` (`barcode` on) | Populates departments, areas, root rooms, and next `RF-` suggestion without loading the whole location tree | Form ready with active choices |
| 2 | `Operator` | `/files/new` | Select Room → Section → Almirah → Shelf and position `1–100` | `GET /api/locations/rooms/{roomId}/sections` → `.../sections/{id}/almirahs` → `.../almirahs/{id}/shelves` | Lazy-loads one location branch at a time (`locations.view`) | Placement preview shows path, occupancy/capacity, and active status |
| 3 | `Operator` | `/files/new` | Fill metadata (e.g., `Subject: "Bridge maintenance file"`, `Department: "Engineering"`, `Area: "GOMTINAGAR"`) and optionally select a PDF (`<= 48 MiB`) | Client validates document signature/size (`validateDocumentFile`); stores account-scoped recovery intent in `sessionStorage` (`attachmentRecovery.ts`) | Prevents unrecoverable lost attachments if the request drops before response | Ready to validate and submit |
| 4 | `Operator` | `/files/new` | Click **Create file** | `POST /api/files/validate` (`perm:files.create`) followed by `POST /api/files` (`perm:files.create`) | Checks duplicate barcode, active area, position `1..100`, active shelf/ancestor chain, and `Occupied < Capacity` under `LocationHierarchyLock` | File created (`200`); `Shelf.Occupied++`, `MovementKind.FileCreated`, `AuditAction.Create`, SignalR `files` / `file.created` |
| 5 | `System (Automated)` | `/files/new` | Upload attached document (when provided) | `POST /api/files/{fileId}/documents` with `uploadOperationId` (`perm:digitization.upload`) | Stores file in private storage (`PrivateDocumentStore`), computes SHA-256, and queues `DocumentOcrJob` (or Studio PDF import if selected) | Attachment `v1` saved; browser clears recovery metadata and navigates to `/files/:fileId` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | **Barcode identification** feature is `false` | `NewFilePage` hides barcode input and does not submit a synthetic zero; API auto-generates `RF-##########` and sets `FileNumber` | Operator enters File number / metadata normally | Step 2 |
| Step 4 | Duplicate barcode (case-insensitive), inactive area/shelf, full shelf (`Occupied >= Capacity`), or position outside `1..100` | Validation returns field errors (`400`); file is not created and shelf occupancy does not change | Operator fixes highlighted field | Step 4 |
| Step 4 | `FileType` is `Map` or `A0` document without explicit `RecordKind` override | Defaults `RecordKind` to `Map` | File stored with `RecordKind = Map` | Step 5 |
| Step 5 | File created (`Step 4`) succeeds, but attachment upload (`Step 5`) network request drops | `attachmentRecovery.ts` preserves pending attachment metadata + `uploadOperationId` per account; re-opening `/files/:fileId` verifies reselected file content and replays `uploadOperationId` safely | Operator retries upload without creating a duplicate file | End |

#### Technical details and references

- **Endpoints:** `POST /api/files/validate`, `POST /api/files`, `POST /api/files/{fileId}/documents` (48 MiB limit, `sp_getapplock` on `RecordRoom:FileDocumentUpload:{fileId}`).
- **Source pointers:** `record-room-frontend/src/pages/NewFilePage.tsx`, `record-room-frontend/src/lib/attachmentRecovery.ts`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/FilesController.cs`, `dotnet-api/src/RecordRoom.Api/Application/Services/FilesService.cs`.

#### Demo checks and cleanup

- **Verify:** Open the newly created `/files/:fileId/details` and check **Movement** (`File created`) and shelf occupancy in **Rooms & shelves** (if enabled).
- **Cleanup:** Delete the test file from its Details view (`DS-005`) if it has no scans/issues/maps, or reset the disposable demo database.

---

### DS-004: Search, Filter & Inspect File Records (Metadata + Full-Text OCR Search)

**Module:** Document Register
**Scenario:** Any authorized user searches the file registry across metadata, `e-Office` references, and OCR text using the Documents list, Search page, or global Command Palette, then opens a file record.
**Why it matters:** Demonstrates instant discovery across ~25 lakh scale expectations—including records matched solely by recognized Hindi/English OCR text inside attachments or scans—while keeping view auditing transparent.
**Roles involved:** `Employee`, `Operator`, `Supervisor`, or `Admin` (`files.view`, plus `files.edit` for inline `e-Office` reference updates); `System (Automated)` (SQL Server FTS/LIKE ranking, view audit deduplication).
**Prerequisites:** Signed in with `files.view`; seeded files (e.g., `RF-0000124587`, or files with OCR text from `DS-006` / `DS-010`).
**Trigger:** Open `/files`, `/search`, or press `/` or `Ctrl+K` (`Cmd+K` on macOS) anywhere in the shell.
**Expected outcome:** Matching files appear with exact identity matches ranked first, OCR-only matches badged `OCR match` (`MatchedVia = "ocr"`), honest collection totals, and opening `/files/:fileId` logs a deduplicated `AuditAction.View`.
**Verification:** Code verified (`FilesPage.tsx`, `SearchPage.tsx`, `CommandPalette.tsx`, `FileDetailPage.tsx`, `FilesController.cs`); Runtime verified in `local` mode (`tests/services.test.ts` OCR search & `eOfficeReference` tests; `tests/palette-commands.test.ts` had 1 failure on `/barcodes` feature gate).

#### Quick walkthrough

1. Open **Documents** (`/files`). Note the header count label: in `http` mode it reflects measured database rows; in `local` mode it shows the historical reference estimate (`2,478,450`).
2. Filter by **Status** (`Available`, `Issued`, `Under Digitization`, `Missing`, `Archived`), **Department**, **Record kind** (`File` / `Map`), or **Room** (when `recordRoom` is enabled), or sort columns (`updatedAt`, `fileNumber`, `subject`, `status`, `department`).
3. Press `/` (or `Ctrl+K`) to open the **Command Palette** and type a keyword or `RF-` ID to jump directly to a matching record or allowed route.
4. Search for a word that appears only inside an uploaded PDF's OCR text or scan OCR text; observe the result row displaying **`OCR match`**.
5. Click a file to open `/files/:fileId` and switch to **Details**; if holding `files.edit`, update the **e-Office reference** inline (max 200 chars).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Employee` / `Operator` | `/files` (`FilesPage.tsx`) or `/search` (`SearchPage.tsx`) | Enter search query, select Status (`Under Digitization`), Department, or sort order | `GET /api/files?search=...&status=...&page=1&pageSize=20` (`perm:files.view`) | Queries metadata, `FileScanPages.OcrText`, and newest `RecordFileDocuments.OcrPagesJson` via SQL FTS `CONTAINS` (or `LIKE` fallback) | Paged results returned; exact ID/file-number matches rank first; OCR-only matches set `matchedVia = "ocr"` |
| 2 | `Operator` | Any authenticated page | Press `/` or `Ctrl+K`, type `NH-2` | `CommandPalette` filters `PALETTE_COMMANDS` by permissions/features and calls `GET /api/files?search=NH-2&pageSize=8` | Fast keyboard navigation across commands and registry files | Palette lists matching records and permitted routes |
| 3 | `Operator` | `/files/:fileId` (`FileDetailPage.tsx`) | Click a file row to open its record | `GET /api/files/{id}` (`perm:files.view`) | Loads full record details and records `AuditAction.View` (deduplicated per actor+file within 5 minutes) | Record opens on Scan & Upload or Details; view entry logged for `audit.fileViews` |
| 4 | `Supervisor` (`files.edit`) | `/files/:fileId/details` | Edit **e-Office reference** (e.g., `"EOF-2026-0412"`) and save | `PUT /api/files/{id}/e-office-reference` (`perm:files.edit`) | Links physical file to external e-Office reference (`<= 200` chars) and writes `AuditAction.Update` | Saved and reflected in subsequent searches (`eOfficeStatus=Linked`) |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | URL `?page=` is out of range (e.g., `?page=999`) or non-integer | Frontend replaces out-of-range page with the last valid page after a successful filtered read, preserving filters | Clean valid page displayed | Step 1 |
| Step 1 | **Barcode identification** feature is `false` | Barcode column/inputs are hidden; files are displayed and searched by **File number** (`REV/2021/4587`) | Operator reads by File number | Step 3 |
| Step 4 | `eOfficeReference` exceeds 200 characters or caller lacks `files.edit` | Inline control hidden without `files.edit`; API rejects `> 200` chars with `400` validation error | Edit rejected cleanly | Step 4 |

#### Technical details and references

- **Endpoints:** `GET /api/files`, `GET /api/files/{id}`, `GET /api/files/by-barcode/{barcode}` (`[RequireBarcodeFeature]`), `PUT /api/files/{id}/e-office-reference`.
- **Known test observation:** In offline Vitest runs, `tests/palette-commands.test.ts` failed 1 check because `/barcodes` remained in palette destinations during the test's feature-disabled assertion.
- **Source pointers:** `record-room-frontend/src/pages/FilesPage.tsx`, `src/pages/SearchPage.tsx`, `src/components/CommandPalette.tsx`, `src/pages/FileDetailPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/FilesController.cs`.

#### Demo checks and cleanup

- **Verify:** Sign in as `admin`, open **Administration → Audit & logins → File views** (`audit.fileViews`), and confirm the file view from Step 3 appears.
- **Cleanup:** Clear any test `e-Office` reference edit if keeping seed data clean.

---

### DS-005: Relocate or Safely Delete a File Record

**Module:** Document Register
**Scenario:** A Supervisor or Admin relocates an available file to a different active shelf (with movement tracking) or deletes an unused test file while the system blocks unsafe deletions.
**Why it matters:** Keeps physical location occupancy accurate when files move between shelves, prevents moving files that are currently checked out (`Issued`), and protects audit/digitization history from accidental deletion.
**Roles involved:** `Supervisor` or `Admin` (`files.edit`); `System (Automated)` (location lock, occupancy update, deletion guard).
**Prerequisites:** Signed in with `files.edit`; **Rooms & shelves** (`recordRoom`) enabled for relocation.
**Trigger:** Open row menu (`⋯`) on `/files` or action bar on `/files/:fileId/details` and choose **Relocate** or **Delete**.
**Expected outcome:** Relocation updates `ShelfId`/`Position`, adjusts old & new `Shelf.Occupied` counts, and logs `MovementKind.LocationChange` + `AuditAction.Relocate`. Deletion succeeds only for unreferenced, non-issued files.
**Verification:** Code verified (`FilesController.cs`, `FilesService.cs`, `FileActionModals.tsx`); Runtime verified for `local` mode (`tests/api-contract.test.ts` covers relocate/remove when API is live).

#### Quick walkthrough

1. Choose an `Available` file (or the test file created in `DS-003`) on `/files` and open **Relocate** from the row menu (`⋯`).
2. Select a different active **Room → Shelf**, enter a **Position** (`1–100`) and **Reason** (e.g., `"Re-shelved after audit"`), and confirm.
3. Verify the file's location path updates immediately and **Movement** records a `Location change` event.
4. Attempt **Delete** on a seeded file that has scans or issue lines (e.g., `RF-0000123144` `Issued`, or `RF-0000199103` with scans): observe the refusal message.
5. Delete the clean test file created in `DS-003` (assuming no scans/issues/maps) and confirm it disappears from the registry and decrements `Shelf.Occupied`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` (`files.edit`) | `/files` row menu or `/files/:fileId/details` | Click **Relocate** (`MoveFileModal`), select active target shelf, position, reason | `POST /api/files/{id}/relocate` (`perm:files.edit`) | Acquires `LocationHierarchyLock`, checks file is not `Issued` and destination chain is active, updates `Occupied` on source & target shelves, logs `MovementKind.LocationChange` & `AuditAction.Relocate` | File location updated; SignalR broadcasts `files` / `file.relocated` |
| 2 | `Supervisor` (`files.edit`) | `/files/:fileId/details` | Click **Delete** (`DeleteFileModal`) on a clean, unreferenced `Available` file and confirm | `DELETE /api/files/{id}` (`perm:files.edit`) | Verifies file is not `Issued` and has zero `IssueLines`, `ScanPages`, and `Maps`; decrements `Shelf.Occupied`; logs `AuditAction.Delete`; best-effort deletes `FileDocuments` blobs | File removed (`200`); redirects to `/files` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Target file has `Status == "Issued"` | Relocation refused (`400`); file must be returned (`DS-016`) before moving shelves | File remains `Issued` at current shelf | End |
| Step 1 | Target shelf, almirah, section, or room is `Inactive`, `Maintenance`, `Decommissioned`, or `Restricted` | Relocation refused (`400`) under `LocationHierarchyLock` | Supervisor picks an `Active`/`Operational` shelf | Step 1 |
| Step 2 | File is `Issued`, or referenced by `IssueLines`, `ScanPages`, or `Maps` | Deletion blocked (`400`) to preserve custody/digitization history | File remains intact | End |

#### Technical details and references

- **Endpoints:** `POST /api/files/{id}/relocate`, `DELETE /api/files/{id}`.
- **Code note:** In `FilesService.RelocateAsync`, active status of the destination chain is enforced under `LocationHierarchyLock`, whereas `Occupied >= Capacity` is enforced on `CreateAsync` (not `RelocateAsync`).
- **Source pointers:** `record-room-frontend/src/components/files/FileActionModals.tsx`, `dotnet-api/src/RecordRoom.Api/Application/Services/FilesService.cs`.

#### Demo checks and cleanup

- **Verify:** Confirm `Location change` appears in `/movement` and `AuditAction.Relocate` / `AuditAction.Delete` appear in `/admin/audit`.
- **Cleanup:** Relocate any seeded file back to its original shelf if moved during the demo.

---

## Module 3: Attachments, Reader, Document OCR & Compression (`Documents & OCR`)

### DS-006: Upload Versioned PDF Attachments & Track Durable Background OCR

**Module:** Documents & OCR
**Scenario:** An Operator uploads a PDF (or image) attachment to a file record, producing a new versioned document and triggering durable background OCR extraction without blocking the UI.
**Why it matters:** Keeps every uploaded PDF version intact on disk with SHA-256 verification and runs English+Hindi OCR asynchronously in Hangfire so large multi-page documents do not time out the upload request.
**Roles involved:** `Operator` (`digitization.upload`); `System (Automated)` (`PrivateDocumentStore`, `DocumentOcrJob` / Hangfire worker, SignalR).
**Prerequisites:** Signed in with `digitization.upload`; open file record `/files/:fileId/scan`; sample PDF from `test-docs-for-upload-ocr-tests/`. Live API (`http` mode) required for durable `DocumentOcrJob` processing.
**Trigger:** On `/files/:fileId/scan` (or Document version rail **Upload** modal), choose a PDF/image (`<= 48 MiB`) with **Import to Studio** unchecked.
**Expected outcome:** Attachment saves as the next version (`v1`, `v2`, ...) in private encrypted/hashed storage, returns immediately, queues a `DocumentOcrJob` (`Queued` → `Running` → `Completed`), and streams live status updates to the reader/worklist.
**Verification:** Code verified (`RecordFileDocumentsController.cs`, `ScanProcessingJobs.cs`, `PrivateDocumentStore.cs`, `FileDetailPage.tsx`); Runtime verified for upload mapping (`tests/http-record-file-document-map.test.ts`, `tests/http-document-ocr-job-map.test.ts`, `tests/document-upload.test.ts`). Live Hangfire/OCR execution unverified in this session.

#### Quick walkthrough

1. Open any file (e.g., `RF-0000124587`) and go to the **Scan & Upload** tab (`/files/:fileId/scan`).
2. Click **Upload document**, select a multi-page PDF (`<= 48 MiB`), leave **Import pages into Scan Studio** unchecked, and submit.
3. Observe immediate completion with the new version (`v1`) listed in the **Version rail** (`DocumentVersionRail.tsx`).
4. In `http` mode, watch the attachment OCR activity indicator progress through `Queued` → `Running` → `Completed` (showing page progress and any skipped/failed pages).
5. Click **Re-run OCR** on the attachment version (or from the **OCR** tab) to queue a fresh `DocumentOcrJob` using the currently configured engine (`Tesseract` or `PaddleOCR`).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/files/:fileId/scan` (`FileDetailPage.tsx`) | Select PDF (`<= 48 MiB`) and click Upload | `POST /api/files/{fileId}/documents` (`perm:digitization.upload`, multipart + `uploadOperationId` GUID) | Validates magic bytes, enforces 48 MiB ceiling, writes `.tmp` → SHA-256 → atomic move, allocates `Version = max + 1` under SQL `sp_getapplock`, creates `DocumentOcrJob` in same transaction | Returns `RecordFileDocumentDto` immediately; SignalR announces `files` / `file.document.uploaded` |
| 2 | `System (Automated)` | Hangfire Worker (`ScanProcessingJobs.cs`) | Execute background OCR job | `ReextractDocumentOcrJobAsync` claims `DocumentOcrJob` (`Queued` → `Running`), stages temp PDF off-heap, rasterizes page-by-page via PDFium, runs `TesseractOcrEngine` (`hin+eng`) or `PaddleOcrEngine` | Extracts per-page text up to `Ocr:MaxPdfPages` (default 10, max 100) while preserving any pages in `OcrCorrectedPagesJson` | Persists `OcrPagesJson` + per-page outcomes (`success`/`blank`/`failure`/`skipped_correction`) in SQL Server; pushes SignalR page/terminal refresh hints |
| 3 | `Operator` | `/files/:fileId/scan` or `/ocr` | Click **Re-run OCR** on a selected attachment version | `POST /api/files/{fileId}/documents/{documentId}/ocr/jobs` (`perm:digitization.upload`) | Creates/deduplicates a `DocumentOcrJob` snapshotting current OCR engine, languages, and model; returns `202 Accepted` | Re-queues extraction; frontend polls/listens on `GET .../ocr/jobs/{jobId}` |
| 4 | `Supervisor` (`files.edit`) | Version rail menu (`DocumentVersionRail.tsx`) | Click **Delete version** (optional destructive action) | `DELETE /api/files/{fileId}/documents/{documentId}` (`perm:files.edit`) | Deletes DB row, logs `AuditAction.Delete`, best-effort removes stored blob | Version removed from rail |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Duplicate retry with same `uploadOperationId` and matching content | API replays existing `RecordFileDocumentDto` instead of creating a duplicate version | Operator sees existing version | Step 2 |
| Step 1 | File exceeds `48 MiB` (`50,331,648` bytes) or has unsupported signature | Upload rejected (`400`/`413`) before DB allocation | Operator chooses a valid PDF/image | Step 1 |
| Step 1 | Running in `local` mode | Attachment saves to IndexedDB (`rr-documents`), but `requestDocumentOcrJob` / `latestDocumentOcrJob` return unsupported/`null` | No background OCR job in `local` mode | `DS-007` |
| Step 2 | Single page fails or is blank (`OcrTextExtractor` / `resource_limit`) | Job persists partial results for succeeded pages and records affected page numbers & failure category (`Failed` or partial outcome) | Operator inspects partial text (`DS-007`) and can retry | Step 3 |
| Step 2 | Hangfire job interrupted mid-run | Startup/minutely reconciler retries up to 3 attempts (`15s * 2^(attempt-1)`), then marks `interrupted_attempts_exhausted` | Operator/Admin sees failed job with manual retry | Step 3 |

#### Technical details and references

- **Endpoints:** `GET /api/files/{fileId}/documents`, `POST /api/files/{fileId}/documents`, `GET .../content` (`enableRangeProcessing: true`, `Cache-Control: private, no-store`), `DELETE .../documents/{documentId}`, `POST .../ocr/jobs`, `GET .../ocr/jobs/latest`, `GET .../ocr/jobs/{jobId}`.
- **Bounds & Security:** Max 48 MiB upload; private storage outside web root (`IPrivateDocumentStore`); `Content` endpoint audits `AuditAction.DocumentAccess`.
- **Source pointers:** `dotnet-api/src/RecordRoom.Api/Api/Controllers/RecordFileDocumentsController.cs`, `dotnet-api/src/RecordRoom.Api/Infrastructure/Jobs/ScanProcessingJobs.cs`, `dotnet-api/src/RecordRoom.Api/Infrastructure/Storage/PrivateDocumentStore.cs`, `record-room-frontend/src/components/files/DocumentVersionRail.tsx`.

#### Demo checks and cleanup

- **Verify:** Refresh the browser tab during or after OCR; confirm job status and per-page OCR counts survive reload.
- **Cleanup:** Use **Delete version** (`files.edit`) to remove demo attachments if desired.

---

### DS-007: Inspect, Search & Manually Correct Document OCR Text

**Module:** Documents & OCR
**Scenario:** A user opens a stored PDF or deliverable version in the routed reader, searches text inside the PDF, switches between **Preview** and **OCR** tabs, and edits OCR text on a page with optimistic concurrency protection.
**Why it matters:** Lets staff read large multi-page PDFs with in-document search, compare the rendered page against recognized text, and fix OCR typos permanently without future automated OCR runs overwriting their corrections.
**Roles involved:** `Employee` (read & search), `Operator` / `Supervisor` (`digitization.upload` to edit/save OCR text); `System (Automated)` (revision lock & correction tracking).
**Prerequisites:** File with at least one uploaded PDF (`DS-006`) or built deliverable PDF (`DS-011`).
**Trigger:** Click **Preview** (`/files/:fileId/preview`) or **OCR** (`/files/:fileId/ocr`) on a file record.
**Expected outcome:** The selected version opens in the PDF.js reader with URL-backed page navigation (`?v=...&p=...`), Find highlights matches across embedded text + saved OCR, and manual OCR edits increment `OcrRevision` and protect that page from future OCR overwrites.
**Verification:** Code verified (`PageOcrViewer.tsx`, `RecordFileDocumentsController.cs`); Runtime verified in `local` mode (`tests/document-ocr-draft.test.ts`, `tests/page-text-tasks.test.ts`, `tests/services.test.ts` per-page OCR save).

#### Quick walkthrough

1. Open `/files/:fileId/preview` (defaults to the newest accepted version). Use the **Version rail** to switch between uploaded attachments and built deliverables.
2. Enter a term in **Find in PDF** (`PageOcrViewer.tsx`); step through matches across pages (or click **Cancel** if scanning a large PDF).
3. Switch to **Page text** or the **OCR** tab (`/files/:fileId/ocr`). Notice the URL preserves the selected version and page (`?v=<id>&p=<pageNo>`), and left/right arrow keys step pages.
4. Also notice the **Source** selector on the **OCR** tab allows switching between stored document versions and the **Studio workspace** (`?v=workspace&page=<scanId>`).
5. Edit the recognized text on page 2, click **Save OCR text**, and reload the page: the edited text persists and is flagged as a manual correction.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Employee` / `Operator` | `/files/:fileId/preview` (`PageOcrViewer.tsx`) | Open preview; select document version | `GET /api/files/{fileId}/documents`, `GET /api/files/{fileId}/pdf`, `GET .../documents/{docId}/content` (or `/derivatives/{id}/content`), `GET .../ocr/snapshot` | Loads binary PDF for PDF.js rendering and saved OCR map + `correctedPages` + `revision` | Reader displays page 1 and version history; invalid `?p=` values clamp with allowed range feedback |
| 2 | `Employee` / `Operator` | `PageOcrViewer.tsx` | Type search text in **Find**; press Enter or Next | Client-side PDF.js text-layer + saved OCR scan (aborts stale requests on query change/unmount) | Finds text matches even in scanned PDFs that rely on saved OCR | Jumps to matching page and reports match count (plus failed-extraction count if any page failed) |
| 3 | `Operator` (`digitization.upload`) | `/files/:fileId/ocr` | Select a page, modify OCR text, click **Save** | `PUT /api/files/{fileId}/documents/{documentId}/ocr/{pageNo}` with `{ text, expectedRevision }` | Validates `pageNo` against `PageCount` (or PDFium count / 100 fallback), checks `expectedRevision == doc.OcrRevision`, adds `pageNo` to `OcrCorrectedPagesJson`, increments `OcrRevision`, audits `AuditAction.Update` (without logging raw text) | Saved; `correctedPages` protects this page during future `DocumentOcrJob` runs |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 3 | Another user saved or background OCR updated `OcrRevision` while operator was editing | API returns `409 Conflict` (`DocumentOcrConflict`); UI displays conflict notice with latest text/revision and preserves local draft in `sessionStorage` | Operator reviews latest text and chooses to overwrite or discard | Step 3 |
| Step 3 | Caller views a **Deliverable PDF** (`DocumentDerivative`) instead of an uploaded attachment | Built PDF OCR text is labeled as a **build-time snapshot**; editing OCR directly on a built PDF is not supported—link navigates to the source Studio scan (if permitted) | Operator edits source scan in Studio (`DS-010`) | `DS-010` |
| Step 1 | Binary PDF fetch or image decode fails | UI disables Download/Open and presents accessible **Retry** without losing selected version/page | User retries load | Step 1 |

#### Technical details and references

- **Endpoints:** `GET /api/files/{fileId}/documents/{documentId}/ocr/snapshot`, `PUT /api/files/{fileId}/documents/{documentId}/ocr/{pageNo}`.
- **Source pointers:** `record-room-frontend/src/components/files/PageOcrViewer.tsx`, `record-room-frontend/src/pages/FileDetailPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/RecordFileDocumentsController.cs`.

#### Demo checks and cleanup

- **Verify:** Trigger **Re-run OCR** (`DS-006` Step 3) on the attachment and verify the manually corrected page reports `skipped_correction` and retains your edited text.
- **Cleanup:** Revert test OCR text if desired.

---

### DS-008: Compress a Stored PDF or Deliverable Version

**Module:** Documents & OCR
**Scenario:** An Operator probes compression estimates on a bulky uploaded PDF or built deliverable and creates a smaller derivative copy queued for reviewer sign-off.
**Why it matters:** Reduces storage and download bandwidth for large scanned PDFs while preserving the original file untouched in version history and ensuring a reviewer verifies legibility before acceptance.
**Roles involved:** `Operator` (`digitization.upload`), `Supervisor` (later approves in `DS-013`), `System (Automated)` (PDFium/JPEG pipeline, SHA-256 verification).
**Prerequisites:** Signed in with `digitization.upload`; file has at least one uploaded PDF (`DS-006`) or built deliverable (`DS-011`).
**Trigger:** Open the version menu (`⋯`) in the **Version rail** on `/files/:fileId` and click **Compress a copy**.
**Expected outcome:** Dialog estimates output size across `Light`, `Balanced`, and `Strong` presets; clicking **Compress** saves a new `DocumentDerivative` with `Status = "Pending approval"`, `CompressedFrom`, `CompressionLevel`, and `SavedPercent`.
**Verification:** Code verified (`CompressModal.tsx`, `PdfCompressionController.cs`, `PdfCompressionPipeline.cs`); Runtime verified (`tests/compression-levels.test.ts` [7 tests]; `PdfCompressionPipelineTests.cs` in .NET test suite source).

#### Quick walkthrough

1. Open `/files/:fileId/preview` or `/scan`, open the `⋯` menu on a PDF version in the Version rail, and click **Compress a copy**.
2. Wait briefly while the probe samples pages and displays estimated sizes and savings % for **Light**, **Balanced**, and **Strong** (highlighting the recommended tier or warning if already optimized).
3. Select a tier (e.g., **Balanced**), enter optional remarks, and click **Create compressed copy**.
4. Confirm the new compressed deliverable appears in the Version rail under **`Pending approval`** showing the `% saved` badge, while the original remains unchanged.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `CompressModal.tsx` | Click **Compress a copy** on a document or derivative | Downloads PDF blob (`GET .../content`) and runs client-side `probeCompression` via `pdfjs` (`compressionEstimate`) | Samples pages locally to compute `bytesPerPage`, `estimatedBytes`, `savedFraction`, and `notWorthIt` across 3 presets | Displays 3 compression options with recommended badge |
| 2 | `Operator` | `CompressModal.tsx` | Pick `balanced`, add remarks, click **Compress** | `http`: `POST /api/files/{fileId}/documents/{docId}/compress` or `POST /api/derivatives/{derivativeId}/compress` (`perm:digitization.upload`). `local`: client-side `compressPdfBlob` | Server verifies source SHA-256, rasterizes & JPEG-reencodes pages (preserving embedded text or falling back to saved OCR), checks page count matches and `outputBytes < sourceBytes` | Saves new `DocumentDerivative` (`Status = "Pending approval"`, `SavedPercent`, `SourceLineageJson`) → moves to Reviewer (`DS-013`) |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Source PDF is already compact (`notWorthIt = true`) | Dialog warns that compression will not meaningfully shrink the file | Operator can cancel without creating a redundant derivative | End |
| Step 2 | Compressed output is larger than or equal to the original (`outputBytes >= sourceBytes`) or exceeds 48 MiB source bound | API rejects creation (`400`) and does not save a bloated derivative | Operator tries a stronger preset or keeps original | Step 2 / End |

#### Technical details and references

- **Endpoints:** `POST /api/files/{fileId}/documents/{documentId}/compress`, `POST /api/derivatives/{derivativeId}/compress`.
- **Source pointers:** `record-room-frontend/src/components/files/CompressModal.tsx`, `record-room-frontend/src/lib/compression-levels.ts`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/PdfCompressionController.cs`.

#### Demo checks and cleanup

- **Verify:** Open `/review/:fileId` (`DS-013`) and confirm the compressed deliverable appears in the pending PDFs section.
- **Cleanup:** Delete the test deliverable via Version rail or Studio (`Remove`) if not needed.

---

## Module 4: Scan Studio & Deliverable PDF Composition (`Scan Studio`)

### DS-009: Import Pages into Scan Studio & Manage Composition Order

**Module:** Scan Studio
**Scenario:** An Operator opens a file's Scan Studio workspace, uploads individual page images or imports pages from a stored PDF (Append or Replace), reorders pages safely, or resets unapproved workspace pages.
**Why it matters:** Gives digitization staff a page-by-page workspace to assemble clean ordered page sets from physical scans or multi-page PDFs without corrupting already-approved pages or concurrent edits.
**Roles involved:** `Operator` (`studio.use`, `digitization.upload`), `Supervisor` (`digitization.review` for Replace/Reset), `Admin` (required to Replace/Reset when `Approved` scans exist), `System (Automated)` (`StudioPdfImportJob` / Hangfire, DPI & revision locks).
**Prerequisites:** Signed in with `studio.use` + `digitization.upload`. Open `/files/:fileId/studio` (or launch via **Digitization → New digitization**).
**Trigger:** Navigate to `/files/:fileId/studio` or click **Edit in Studio** on a PDF in the Version rail.
**Expected outcome:** Scan pages appear in deterministic `OrderIndex` sequence; PDF imports run durably in `http` mode (or unpack client-side in `local` mode); reordering updates `OrderRevision`; guarded `Replace`/`Reset` enforces approval and revision locks.
**Verification:** Code verified (`ScanStudioPage.tsx`, `FileScansController.cs`, `ScansController.cs`, `RecordFileDocumentsController.cs`, `ScanProcessingJobs.cs`); Runtime verified in `local` mode (`tests/studio-order.test.ts`, `tests/studio-reset.test.ts`, `tests/services.test.ts` reorder/duplicate).

#### Quick walkthrough

1. From **Digitization** (`/digitization`), click **New digitization**, pick a file (e.g., `RF-0000199103`), and enter **Scan Studio** (`/files/:fileId/studio`).
2. Upload one or more page images (`>= 200 DPI` required by default API setting `Quality:MinimumScanDpi`) via **Add pages**, or click **Import from PDF** on a stored PDF attachment choosing **Append** (or **Replace**, if permitted).
3. Click **Reorder**, drag cards (or use the accessible position selector & **Move** button) to change page order, and click **Save order**.
4. Optionally test **Duplicate** (creates next version in place) or **Reset workspace** (removes only eligible unapproved pages unless Admin overrides).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/files/:fileId/studio` (`ScanStudioPage.tsx`) | Load Studio workspace | `GET /api/files/{fileId}/scans`, `GET .../documents`, `GET .../pdf` (`perm:files.view`, `digitization.view`) | Fetches ordered `FileScan` rows with `WorkspaceRevision`, `OrderRevision`, `SourceRevision`, and attachment lineage | Studio grid renders page thumbnails and status dots (`Processing`, `Pending review`, `Approved`, `Rejected`, `Duplicate`) |
| 2 | `Operator` | Studio **Add pages** | Upload PNG/JPEG page scan (`>= 200 DPI`) | `POST /api/files/{fileId}/scans` (`perm:studio.use`) then `POST /api/scans/{scanId}/document` (`perm:studio.use`, with `uploadOperationId`) | Allocates `(PageNo, Version)` + `OrderIndex` under workspace lock; checks `ImageDpi >= MinimumScanDpi` (200); sets `Status = Processing` and enqueues `ExtractOcrAsync` | New page lands in grid (`Processing` → `Pending review`) with initial OCR |
| 3 | `Operator` / `Supervisor` | Studio **Import PDF** | Import stored PDF attachment (`Append` or `Replace`) | `http`: `POST /api/files/{fileId}/documents/{docId}/studio-import/jobs` (`202 Accepted`, `perm:digitization.upload`). `local`: `uploadDocument(..., true)` client `pdfjs` unpack | `Append` checkpoints each rasterized page into `FileScanPages`; `Replace` stages pages into hidden staging tables and swaps atomically under `ScanRevision.LockWorkspaceAsync` | Imported pages appear in Studio with source attachment/page lineage |
| 4 | `Operator` | Studio **Reorder** mode | Reorder cards or pick target position and click **Save order** | `PUT /api/files/{fileId}/scans/order` with `{ scanIds, expectedOrderRevision }` (`perm:studio.use`) | Validates exact permutation of all current scan IDs; ignores status-only updates via order-only revision | `OrderIndex` persisted; SignalR updates open tabs |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 2 | Uploaded image has `< 200` DPI (when `Quality:MinimumScanDpi = 200`) | API rejects upload (`400`) with minimum-DPI error | Operator re-scans at higher resolution | Step 2 |
| Step 3 | Mode is `Replace` and workspace contains `Approved` scans | Non-Admin caller is blocked (`403`/`400`); only `Admin` with `digitization.review` + `studio.use` can replace approved pages | Supervisor requests Admin or uses `Append` | Step 3 |
| Step 3 | Running in `local` mode | Durable `StudioPdfImportJob` API is unavailable; UI notes limitation and uses client-side `extractPdfPagesToImages` on direct PDF upload | Operator sees unpacked pages locally | Step 4 |
| Step 4 | Page search filter is active in Studio | Reorder control is disabled until search filter clears so hidden pages are never mis-ordered | Operator clears search, then reorders | Step 4 |
| Step 4 | Workspace order changed in another tab (`expectedOrderRevision` mismatch) | API returns `409 ScanOrderConflict`; UI prompts reload before re-saving | Operator reloads and re-applies order | Step 1 |

#### Technical details and references

- **Endpoints:** `GET/POST /api/files/{fileId}/scans`, `PUT /api/files/{fileId}/scans/order`, `POST /api/files/{fileId}/scans/replace-workspace`, `POST /api/files/{fileId}/scans/reset-workspace`, `POST /api/scans/{scanId}/document`, `POST /api/files/{fileId}/documents/{docId}/studio-import/jobs`.
- **Source pointers:** `record-room-frontend/src/pages/ScanStudioPage.tsx`, `src/components/studio/StudioPageRail.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`, `dotnet-api/src/RecordRoom.Api/Infrastructure/Jobs/ScanProcessingJobs.cs`.

#### Demo checks and cleanup

- **Verify:** Reload `/files/:fileId/studio` after reordering or importing to confirm persisted sequence and status counts.
- **Cleanup:** Use **Reset workspace** (for unapproved test scans) to clear demo scans.

---

### DS-010: Enhance, Rotate, Compare & Re-run Page-Level Scan OCR

**Module:** Scan Studio
**Scenario:** An Operator opens a page scan in the Studio full-screen lightbox to rotate, apply image enhancements, visually compare Original vs Processed pixels, and re-run or manually edit OCR text.
**Why it matters:** Corrects crooked or low-contrast scans before review and improves OCR accuracy without ever losing the original raw scan bytes.
**Roles involved:** `Operator` (`studio.use`, `digitization.upload` for manual OCR save); `System (Automated)` (`IScanEnhancer` / OpenCV server processing, `ScanOcrJob` worker).
**Prerequisites:** Signed in with `studio.use`; file has at least one `Pending review` or `Rejected` scan page in `/files/:fileId/studio`.
**Trigger:** Click any unapproved page card in Scan Studio to open the page lightbox.
**Expected outcome:** Rotating or enhancing creates a processed PNG copy while keeping the original intact; Compare shows both side-by-side; page OCR can rerun against either `original` or `processed` image and accepts manual edits protected by `SourceRevision` and `OcrRevision`.
**Verification:** Code verified (`ScanStudioPage.tsx`, `StudioPageTools.tsx`, `StudioCompareInspector.tsx`, `StudioOcrInspector.tsx`, `ScansController.cs`); Runtime verified in `local` mode (`tests/services.test.ts` rotate/enhance/revert, `tests/studio-ocr-inspector.test.ts`). Note: `local` mode updates metadata labels only; real OpenCV pixel transforms and Tesseract/PaddleOCR require `http` mode.

#### Quick walkthrough

1. Click a `Pending review` scan thumbnail in `/files/:fileId/studio` to open the lightbox.
2. In **Adjust**, click **Rotate 90°** or apply an enhancement (**Deskew**, **Despeckle**, **Binarize**, **Crop**, **Contrast**).
3. Click **Compare** (`StudioCompareInspector`) to view **Original** and **Processed** side by side (or click **Revert to original** to drop the processed copy).
4. Open the **OCR** inspector (`StudioOcrInspector`), choose whether to read from **Original** or **Processed**, and click **Re-run OCR** (or edit the text directly and click **Save OCR**).
5. Notice that **Approved** or **Active** pages lock editing/enhancement/OCR reruns to preserve signed-off records.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | Studio lightbox (`StudioPageTools.tsx`) | Click **Rotate 90°** or enhancement (`binarize`, `deskew`, `despeckle`, `crop`, `contrast`) | `POST /api/scans/{scanId}/rotate` or `.../enhance` with `expectedSourceRevision` (`perm:studio.use`) | Verifies scan is not `Approved`/`Active` and revision matches; generates processed PNG (`http`) and queues old `ProcessedStorageKey` for cleanup | Preview updates to processed variant; `SourceRevision` increments |
| 2 | `Operator` | `StudioCompareInspector.tsx` | Toggle **Compare** (or **Revert**) | `GET /api/scans/{scanId}/content?variant=original` & `?variant=processed`; `DELETE /api/scans/{scanId}/enhancement` on revert | Displays original vs processed image without altering active variant; revert clears `ProcessedStorageKey` | Operator confirms visual clarity (or reverts cleanly) |
| 3 | `Operator` | `StudioOcrInspector.tsx` | Select `original` or `processed` source variant; click **Re-run OCR** | `POST /api/scans/{scanId}/ocr/jobs` (`{ expectedSourceRevision, sourceVariant }`, `202 Accepted`, `perm:studio.use`) | Enqueues `ProcessScanOcrJobAsync` bound to exact scan + revision + variant; deduplicates active jobs | Progress tracks via `GET .../ocr/jobs/{jobId}`; updates `OcrText` when completed |
| 4 | `Operator` | `StudioOcrInspector.tsx` | Edit OCR text manually and click **Save OCR** | `PUT /api/scans/{scanId}/ocr/text` (`{ text, expectedRevision, expectedSourceRevision }`, `perm:digitization.upload`) | Locks `OcrTextSource = "manual"` and bumps `OcrRevision`, preventing automatic overwrites | Updated text saved and searchable (`DS-004`) |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1–4 | Scan page status is `Approved` or `Active` | Rotate, enhance, revert, OCR rerun, and manual OCR save are disabled in UI and rejected (`400`) by API | Scan remains immutable; Operator must upload a rescan (`version + 1`) to revise | `DS-009` Step 2 |
| Step 1–3 | Running in `local` mode | `rotate`/`enhance`/`revert` update labels only (`scanBlob` returns original bytes for both variants); `queueOcrJob` completes immediately with deterministic `'demo'` stub text | Demo continues without backend OpenCV/OCR | Step 4 |
| Step 4 | Another user or OCR job updated `OcrRevision` or `SourceRevision` mid-edit | API returns `409 ScanOcrRevisionConflict`; UI alerts operator with latest server text & revision | Operator reconciles draft and retries | Step 4 |

#### Technical details and references

- **Endpoints:** `POST /api/scans/{scanId}/rotate`, `POST /api/scans/{scanId}/enhance`, `DELETE /api/scans/{scanId}/enhancement`, `POST /api/scans/{scanId}/ocr/jobs`, `GET /api/scans/{scanId}/ocr/jobs/{jobId}`, `PUT /api/scans/{scanId}/ocr/text`.
- **Cleanup:** Superseded processed blobs are queued in `ProcessedScanBlobCleanups` and swept by a minutely Hangfire reconciler after reference checks.
- **Source pointers:** `record-room-frontend/src/components/studio/StudioPageTools.tsx`, `StudioCompareInspector.tsx`, `StudioOcrInspector.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`.

#### Demo checks and cleanup

- **Verify:** Copy saved OCR text via **Copy OCR text** button; switch to `/files/:fileId/ocr?v=workspace&page=<scanId>` and verify the same scan text appears in the routed OCR workspace.
- **Cleanup:** Click **Revert** on test enhancements if restoring original view.

---

### DS-011: Build a Searchable Deliverable PDF from Approved Scans

**Module:** Scan Studio
**Scenario:** Once scan pages are approved (`DS-013`), an Operator compiles them into a versioned, searchable deliverable PDF (`Pending approval`) ready for final sign-off.
**Why it matters:** Produces the final archival PDF deliverable with an embedded invisible OCR text layer in the exact Studio composition order, without altering the review state of source pages or duplicating builds on network retries.
**Roles involved:** `Operator` (`studio.use`), `System (Automated)` (192 MiB cap, concurrency gate, QuestPDF composition + source re-hashing).
**Prerequisites:** Signed in with `studio.use`; file has at least one `Approved` scan page in `/files/:fileId/studio` (if none, see `DS-013` first).
**Trigger:** Expand **Build deliverable PDF** (`StudioBuildForms.tsx`) in `/files/:fileId/studio`.
**Expected outcome:** A new `DocumentDerivative` is created in **`Pending approval`** status with page lineage and embedded OCR text layer, appearing in both Studio deliverables and the **Review** queue (`DS-013`).
**Verification:** Code verified (`StudioBuildForms.tsx`, `DeliverablesController.cs`, `StudioPdfBuildConcurrencyGate`); Runtime verified in `local` mode (`tests/services.test.ts` `builds a deliverable PDF`).

#### Quick walkthrough

1. Open `/files/:fileId/studio` on a file with `Approved` pages. (If unapproved/rejected pages block the build, **Build blockers** links jump straight to those pages.)
2. Enter an optional **Filename** (auto-suggested from next version) and **Remarks**, then click **Build deliverable PDF**.
3. Wait for the build to complete (one build per API node runs at a time; retries reuse the persisted `operationId`).
4. Confirm the new deliverable PDF appears in **Deliverables** as **`Pending approval`**, while source scan pages remain `Approved`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `StudioBuildForms.tsx` (`/files/:fileId/studio`) | Enter filename/remarks; click **Build deliverable PDF** | `POST /api/files/{fileId}/pdf` with `{ fileName, remarks, operationId }` (`perm:studio.use`) | Checks `StudioPdfBuildConcurrencyGate` (1 active build/node); replays matching `(Barcode, BuildOperationId)` + payload hash; enforces `<= 192 MiB` aggregate source bytes | Proceeds to composition |
| 2 | `System (Automated)` | `DeliverablesController.cs` / `DeliverableService` | Compose PDF & commit atomically | Collects latest `Approved` version per `PageNo` in `OrderIndex` order; composes PDF with QuestPDF + invisible 4pt OCR text layer; re-hashes every source byte inside serializable transaction | Prevents silent corruption if a source scan changed during build; falls back to image-only if glyph rendering fails (`image_only_glyph_fallback`) | Saves `DocumentDerivative` (`Status = "Pending approval"`, `SourceLineageJson`); moves to Reviewer (`DS-013`) |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Zero `Approved` scan pages exist | Build refused (`400`); `StudioBuildBlockerLinks` links directly to pending/rejected scans | Operator/Supervisor must approve scans (`DS-013`) first | `DS-013` |
| Step 1 | Another PDF build is currently running on the API node | API returns bounded busy rejection; UI allows safe retry with same `operationId` | Operator retries after a few seconds | Step 1 |
| Step 2 | Glyphs in OCR text fail font rendering in QuestPDF (`http` mode) | Falls back cleanly to image-only PDF and records `TextLayerOutcome = "image_only_glyph_fallback"` instead of failing the build | Deliverable created with fallback notice | Step 2 → `DS-013` |
| Step 2 | Running in `local` mode | `composeLocalPdf` creates a minimal valid Helvetica PDF in IndexedDB | Local demo deliverable created as `Pending approval` | `DS-013` |

#### Technical details and references

- **Endpoints:** `GET /api/files/{fileId}/pdf`, `POST /api/files/{fileId}/pdf`, `GET /api/files/{fileId}/pdf/{derivativeId}/content` (`perm:files.view`).
- **Source pointers:** `record-room-frontend/src/components/studio/StudioBuildForms.tsx`, `StudioBuildBlockerLinks.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/DeliverablesController.cs`.

#### Demo checks and cleanup

- **Verify:** Download or preview the built PDF from **Deliverables**; confirm source scan statuses did not change.
- **Cleanup:** Delete test build via **Remove** (`DELETE /api/files/{fileId}/pdf/{derivativeId}`) if desired.

---

## Module 5: Digitization Worklist, Review Queue & Custody Chain (`Digitization & Custody`)

### DS-012: Track Digitization Progress on the Operator Worklist

**Module:** Digitization & Custody
**Scenario:** An Operator, Supervisor, or Employee opens the Digitization Worklist to filter files by digitization status, attachment OCR job status, and Studio PDF import progress, then jumps into Studio or Scan & Upload.
**Why it matters:** Gives managers and operators one paged overview of backlog across thousands of records without firing per-row API fan-out requests.
**Roles involved:** `Operator`, `Supervisor`, or `Employee` (`digitization.view`, plus `files.view` to view attachment OCR & Studio import counts).
**Prerequisites:** Signed in with `digitization.view`; seeded or in-progress digitized files (e.g., `RF-0000199103`).
**Trigger:** Click **Digitization** in the sidebar (`/digitization`).
**Expected outcome:** Displays SQL-paged progress rows with scan counts, deliverable counts, and (when `files.view` is held in `http` mode) latest attachment OCR and Studio PDF import counts; clicking a row action opens Studio or Scan & Upload.
**Verification:** Code verified (`DigitizationPage.tsx`, `DigitizationController.cs`, `DigitizationPagesController.cs`); Runtime verified in `local` mode (`tests/worklist-filter.test.ts`).

#### Quick walkthrough

1. Click **Digitization** (`/digitization`, defaults to the **Worklist** tab).
2. Search by file number/subject or choose a **Filter** (URL-backed, e.g., `Has pending`, `Approved only`, `Needs OCR`, `No scans`, `Failed attachment OCR`, `Queued/failed Studio imports`, `Marked for Studio`).
3. Observe per-file badges: total/approved/pending/rejected/duplicate scans, deliverables, and attachment OCR/Studio import states.
4. Click **Open Studio** (when `studio.use` is granted) or **Review** / file title to jump straight to `/files/:fileId/studio` or `/files/:fileId`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` / `Supervisor` | `/digitization` (`DigitizationPage.tsx`) | Open Worklist or apply search/status filter | `GET /api/digitization/worklist?search=...&page=1&pageSize=50` (`perm:digitization.view`) | Server queries paged summary using `Latin1_General_100_CI_AS` on SQL Server and projects latest `StudioPdfImportJobs` + `DocumentOcrJobs` per file | Displays paged worklist rows; hides `StudioImports*` and `AttachmentOcr*` if caller lacks `files.view` |
| 2 | `Operator` | Worklist row action | Click **Open Studio** or file link | Client route navigation to `/files/:fileId/studio` or `/files/:fileId` | Continues operator digitization (`DS-009`) or reviewer handoff (`DS-013`) | Opens target file workspace |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Caller lacks `files.view` | API omits `StudioImports*` and `AttachmentOcr*` job counts; UI does not show fail-open attachment job rows | Limited worklist view | Step 2 |
| Step 1 | Running in `local` mode | Durable attachment OCR & Studio import job counts report zero/unavailable explicitly | Worklist still displays scan & deliverable counts | Step 2 |
| Step 1 | Legacy link `/digitization?tab=queue` | Automatically redirects to `/review` | Review queue (`DS-013`) | `DS-013` |

#### Technical details and references

- **Endpoints:** `GET /api/digitization/worklist`, `GET /api/digitization/progress`.
- **Source pointers:** `record-room-frontend/src/pages/DigitizationPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`, `DigitizationPagesController.cs`.

#### Demo checks and cleanup

- **Verify:** Toggle worklist filter and reload browser tab; verify URL preserves filter state.
- **Cleanup:** None required (read-only view).

---

### DS-013: Multi-Role Review & Approval of Scan Pages and Deliverable PDFs

**Module:** Digitization & Custody
**Scenario:** A Supervisor opens the grouped per-file Review queue, inspects pending scan pages (new vs updated rescans) and pending deliverable PDFs, and either approves them or rejects them with a mandatory reason that routes work back to the Operator.
**Why it matters:** Enforces two-person quality control over both raw page scans and final deliverable PDFs, using workspace revision checks so reviewers never accidentally approve pages that changed underneath them.
**Roles involved:** `Supervisor` or `Admin` (`digitization.review`); `Operator` (fixes rejected scans/builds in Studio on return loop); `System (Automated)` (revision/status concurrency locks & SignalR updates).
**Prerequisites:** Signed in as `supervisor` (or `admin`); at least one file with `Pending review` scans (`DS-009`) or `Pending approval` deliverable PDFs (`DS-008` / `DS-011`).
**Trigger:** Open **Review** (`/review`) in the sidebar.
**Expected outcome:** Approving scans flips them to `Approved` (ready for `DS-011` PDF build); rejecting scans/deliverables requires a non-empty reason, sets status to `Rejected`, and returns the file to Operator rework; approving a deliverable marks it `Approved` in Version history.
**Verification:** Code verified (`ReviewPage.tsx`, `ReviewFilePage.tsx`, `FileScansController.cs`, `ScansController.cs`, `DeliverablesController.cs`); Runtime caveat: 4 tests in `tests/round4.test.ts` and 2 in `tests/services.test.ts` failed in offline Vitest due to workspace revision precondition mismatch in test fixtures.

#### Quick walkthrough

```
[Operator uploads scans / builds PDF] ──► [Supervisor opens /review → /review/:fileId]
                                                │
           ┌── Approve selected/all ────────────┴── Reject (mandatory note) ──┐
           ▼                                                                  ▼
   Status: Approved                                                   Status: Rejected
   (Ready for DS-011 Build / Accepted PDF)                            (Operator rescans in Studio DS-009)
```

1. Sign in as `supervisor` and click **Review** (`/review`). Notice the queue shows **one row per file** summarizing pending scan page counts and pending PDF build counts.
2. Click **Review** on a file row to open `/review/:fileId`.
3. Inspect pending scan pages (showing `New` vs `Updated` badges and `Selected vN` indicator when explicitly chosen). Select pages and click **Approve selected** (or **Reject selected** and enter a reason such as `"Page 2 blurred — please rescan"`).
4. In the **Deliverable builds** section, preview a `Pending approval` PDF and click **Approve** (or **Reject** with a reason).
5. When nothing remains pending for that file, the page confirms completion and links back to `/review`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` | `/review` (`ReviewPage.tsx`) | Search or browse grouped review queue | `GET /api/digitization/review-queue?search=...&page=1&pageSize=50` (`perm:digitization.view`) | SQL-paged summary of files with `PendingReview` scans or `"Pending approval"` deliverables | Shows file rows with counts; users without `digitization.review` see queue read-only |
| 2 | `Supervisor` | `/review/:fileId` (`ReviewFilePage.tsx`) | Open file review workspace | `GET /api/files/{fileId}`, `GET .../scans`, `GET .../pdf` (`perm:files.view`, `digitization.view`) | Loads full page grid and pending deliverables with current `WorkspaceRevision` | Displays pending scan pages & pending PDF builds |
| 3 | `Supervisor` | `/review/:fileId` | Select scans and click **Approve** (or **Reject** with note `"Blurred corner"`) | `POST /api/files/{fileId}/scans/review-set` (`{ scanIds, decision, note, expectedWorkspaceRevision }`, `perm:digitization.review`) or `POST /api/scans/{scanId}/review` | Verifies `expectedWorkspaceRevision` matches current workspace and requires non-empty `note` on `Rejected`; writes `AuditAction.Approve`/`Reject` | Approved scans become immutable (`Approved`); Rejected scans return to Operator in Studio (`DS-009` / `DS-010`) |
| 4 | `Supervisor` | `/review/:fileId` | Approve or Reject a `Pending approval` deliverable PDF | `POST /api/files/{fileId}/pdf/{derivativeId}/review` (`{ decision, note, expectedStatus: "Pending approval" }`, `perm:digitization.review`) | Serializes on SQL Server `WITH (UPDLOCK, HOLDLOCK)` and validates `expectedStatus == "Pending approval"` | Deliverable becomes `Approved` or `Rejected` (row & bytes retained in history); SignalR notifies Studio/Reader |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 3 / Step 4 | Rejection submitted with empty `Note` | Blocked by UI & API (`400`) — rejection reason is mandatory | Supervisor enters reason | Step 3 / Step 4 |
| Step 3 | Operator added/reordered scans in Studio while Supervisor had `/review/:fileId` open | API returns `409 ScanReviewConflict` (`expectedWorkspaceRevision` mismatch) | Supervisor reloads `/review/:fileId` before deciding | Step 2 |
| Step 4 | Another reviewer already decided the deliverable PDF | API returns `409 DeliverableReviewConflict` | Supervisor reloads updated status | Step 2 |
| Step 3 | Scans are rejected | Operator signs in, opens `/files/:fileId/studio`, uploads replacement scan (`version + 1`) or enhances/re-OCRs, and resubmits | Loop back to Supervisor review | `DS-009` → Step 1 |

#### Technical details and references

- **Endpoints:** `GET /api/digitization/review-queue`, `POST /api/files/{fileId}/scans/review-set`, `POST /api/files/{fileId}/scans/review-all`, `POST /api/scans/{scanId}/review`, `POST /api/files/{fileId}/pdf/{derivativeId}/review` (also `/api/derivatives/{derivativeId}/review`).
- **Source pointers:** `record-room-frontend/src/pages/ReviewPage.tsx`, `ReviewFilePage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`, `DeliverablesController.cs`.

#### Demo checks and cleanup

- **Verify:** Check `/admin/audit?tab=digitization` for `Approve` / `Reject` audit rows and confirm `/review` count drops as items are resolved.
- **Cleanup:** Re-test on newly uploaded demo scans/builds to leave seeded files intact.

---

### DS-014: Record Physical Custody Intake, Reconciliation, Partial Returns & Sign-Off

**Module:** Digitization & Custody
**Scenario:** A Supervisor records a physical handover batch received from a department for digitization (`Intake`), reconciles the actual counted files (tracking any shortage/extra variance), logs partial physical returns back to the department (`6 of 10`, then `4 of 10`), and signs off to seal the batch.
**Why it matters:** Establishes an immutable chain of custody when batches of physical files leave a department for scanning, preventing "lost in digitization" disputes.
**Roles involved:** `Supervisor` or `Admin` (`digitization.review` for all writes; any authenticated user may read the custody ledger); `System (Automated)` (idempotent request keys, per-intake SQL lock).
**Prerequisites:** Signed in with `digitization.review` (`supervisor` or `admin`).
**Trigger:** Open **Digitization → Custody** (`/digitization?tab=custody`; legacy `/custody` redirects here).
**Expected outcome:** Intake, reconciliation variance, partial return rows, and final `Signed off` lock persist as immutable ledger events and export cleanly to CSV.
**Verification:** Code verified (`CustodyPage.tsx`, `CustodyController.cs`); Runtime verified in `local` mode (`tests/services.test.ts` custody chain, `tests/round3.test.ts` partial returns & suggested batch ref).

#### Quick walkthrough

1. Open **Digitization → Custody** (`/digitization?tab=custody`).
2. Click **Record intake** (or **Record event**), pick **Department** (e.g., `Revenue`), accept or edit the suggested **Batch ref**, enter **Declared file count: `10`**, vendor/remarks, and submit.
3. On the new **`Open`** intake row, click **Count / Reconcile**, enter actual **Counted files: `9`** (to demonstrate a `-1 short` variance badge), and save.
4. Click **Return…** on that intake row, record **Returning `5` files**, and observe the badge update to **`5/9 · 4 still out`**.
5. Record a second return of **`4` files** (now **`9/9 · All back`**), then click **Sign off** to lock the intake as **`Signed off`** (read-only).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` | `/digitization?tab=custody` (`CustodyRegister`) | Click **Record intake**, select `Revenue`, `fileCount: 10`, `batchRef`, `vendor`, `remarks` | `POST /api/custody` (`perm:digitization.review`) | Inserts immutable `CustodyEvent` (`Direction = Intake`), writes audit log, announces `custody` | New `Open` intake row appears (`Not counted yet`, `0/10`) |
| 2 | `Supervisor` | Intake row **Count** button | Enter `reconciledCount: 9`, optional remarks | `POST /api/custody/{id}/reconcile` with `{ reconciledCount, requestId, remarks }` (`perm:digitization.review`) | Acquires `RecordRoom:CustodyIntake:{id}` lock; verifies idempotency via `CustodyReconcileOperations` | Row displays `9` with `-1 short` variance badge |
| 3 | `Supervisor` | Intake row **Return…** button | Record first partial return (`fileCount: 5`) | `POST /api/custody/{id}/return` with `{ fileCount: 5, requestId, remarks }` (`perm:digitization.review`) | Checks `fileCount <= expected - alreadyReturned`; idempotent via `CustodyReturnOperations` | Creates linked `Return` event; intake shows `5/9 · 4 still out` |
| 4 | `Supervisor` | Intake row **Return…** button | Record remaining return (`fileCount: 4`) | `POST /api/custody/{id}/return` (`fileCount: 4`) | Completes physical return count | Intake updates to `9/9 · All back` |
| 5 | `Supervisor` | Intake row **Sign off** button | Confirm sign-off | `POST /api/custody/{id}/sign-off` (`perm:digitization.review`) | Stamps `SignedOffBy` and `SignedOffAt` | Batch becomes `Signed off` (read-only) |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 2 | Reconcile count is less than `alreadyReturned` or intake is already `Signed off` | Refused (`400`); immutable ledger prevents retroactive under-counting | Supervisor corrects count | Step 2 |
| Step 3 | `fileCount` exceeds remaining unreturned files (`expected - alreadyReturned`) | Refused (`400`) to prevent over-returning | Supervisor enters `<= remaining` | Step 3 |
| Step 2 / Step 3 | Network retry sends identical `requestId` + payload; or reuses `requestId` with different payload | Identical retry replays original `CustodyEventDto`; changed payload with same `requestId` returns `409` conflict | Safe idempotent retry or conflict alert | Step 4 |
| Step 5 | Same signer replays sign-off vs different signer attempts re-sign-off | Same signer returns existing `Signed off` event; different signer is refused (`400`) | Batch stays sealed | End |

#### Technical details and references

- **Endpoints:** `GET /api/custody`, `POST /api/custody`, `POST /api/custody/{id}/reconcile`, `POST /api/custody/{id}/return`, `POST /api/custody/{id}/sign-off`, `GET /api/custody/{id}/returns`.
- **Source pointers:** `record-room-frontend/src/pages/CustodyPage.tsx`, `record-room-frontend/src/lib/batchRef.ts`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/CustodyController.cs`.

#### Demo checks and cleanup

- **Verify:** Click **Export CSV** on the Custody register or inspect return sub-rows via row expand/details.
- **Cleanup:** Custody rows are intentionally immutable (`Delete` does not exist); use a disposable DB/localStorage reset after demo.

---

## Module 6: Physical File Issue, Return & Movement Tracking (`Issue & Movement`)

### DS-015: Issue Single or Multiple Physical Files to a Borrower

**Module:** Issue & Movement
**Scenario:** An Operator issues one or more `Available` physical files to an employee or depositor on a single receipt, atomically locking the files against double-checkout.
**Why it matters:** Replaces paper registers with fast multi-file checkout, automatic receipt numbering (`ISS-YYYY-NNNN`), employee lookup, and database-enforced single-active-holder protection.
**Roles involved:** `Operator` or `Supervisor` (`issue.issue`); `System (Automated)` (employee lookup, unique active claim constraint, idempotent `requestId`).
**Prerequisites:** Signed in with `issue.issue`; at least one `Available` file (e.g., `RF-0000124587`, `RF-0000177021`).
**Trigger:** Open **Issue & return** (`/issue`), click **Issue files** (or use **Issue** from a file row menu on `/files`).
**Expected outcome:** A new `IssueRecord` (`Status = "Issued"`) is created, all selected files change to `Status = "Issued"` with `Holder` populated, and `MovementKind.Issue` + `AuditAction.Issue` events are logged.
**Verification:** Code verified (`IssueReturnDeskPage.tsx`, `IssuesController`, `OperationsService`); Runtime verified in `local` mode (`tests/services.test.ts` `issues.issueFiles`, idempotency & duplicate guards).

#### Quick walkthrough

1. Open **Issue & return** (`/issue`) and click **Issue files**.
2. Select **Borrower type** (`Employee` or `Depositor`), search or enter **Employee code** (e.g., `EMP0001` — auto-fills name & department from Employees master), enter **Purpose** and **Due date** (defaults to +14 days).
3. Add one or more `Available` files to the basket by scanning/typing barcode (when `barcode` feature is on) or exact **File number** / search (when `barcode` is off).
4. Review the auto-generated receipt preview (`ISS-2026-...`) and click **Issue files**.
5. Confirm the new receipt appears in the **Receipt log** and the **Active borrowers** sidebar updates.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/issue` (`IssueReturnDeskPage.tsx`) | Expand **Issue files**; type `EMP0001` in Employee combobox | `GET /api/employees/code/EMP0001` (`perm:employees.view`), `GET /api/issues/next-receipt-number` | Populates borrower name/department and previews next `ISS-{YYYY}-{NNNN}` receipt | Borrower fields populated; non-404 lookup errors show retryable error instead of assuming missing |
| 2 | `Operator` | Issue basket search | Scan barcode or type exact file number (`REV/2021/4587`) | `GET /api/files/by-barcode/{barcode}` (`barcode` on) or `GET /api/files?search=...` (`exactFileNumberMatches` check) | Finds `Available` files and prevents adding the same file twice to the basket | Files added to issue basket |
| 3 | `Operator` | Issue form | Enter purpose, due date, remark; click **Issue files** | `POST /api/issues` (`perm:issue.issue`, with UUID `requestId`) | Serializable tx + `sp_getapplock` on `IssueRequest` & `IssueReceiptNumber:{year}`; checks unique index `IX_IssueLines_Active_RecordFileId`; sets `Files.Status = Issued` & `Holder`; logs `MovementKind.Issue` + `AuditAction.Issue` | Receipt created (`200`), SignalR broadcasts `issues` / `issue.created`; files now show `Issued` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 2 | **Barcode identification** is `false` and user enters a partial string | Exact file-number matching (`exactFileNumberMatches`) refuses ambiguous fuzzy matches on issue scan | Operator selects exact file number | Step 2 |
| Step 3 | A file in the basket was already issued (`Status != Available`) | Serializable tx / filtered unique index blocks checkout (`409 issueConflict`) without issuing any file in the batch | Operator removes unavailable file | Step 2 |
| Step 3 | Retry submits same `requestId` + identical payload vs different payload | Identical retry replays original `IssueDto`; changed payload with reused `requestId` returns `409 issueRequestConflict` | Safe retry or explicit conflict | End |

#### Technical details and references

- **Endpoints:** `GET /api/issues`, `GET /api/issues/borrowers`, `GET /api/issues/next-receipt-number`, `POST /api/issues`.
- **Source pointers:** `record-room-frontend/src/pages/IssueReturnDeskPage.tsx`, `record-room-frontend/src/lib/file-lookup.ts`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/OperationsController.cs`.

#### Demo checks and cleanup

- **Verify:** Open `/files?status=Issued` and `/movement?kind=Issue` to see updated file statuses and movement rows.
- **Cleanup:** Return the issued test files using `DS-016`.

---

### DS-016: Partial and Full Return of Issued Files with Condition Recording

**Module:** Issue & Movement
**Scenario:** An Operator accepts the return of a subset of files from a multi-file issue receipt (recording physical condition), transitioning the receipt to `Partially returned`, and later accepts the remaining files to close the receipt (`Returned`).
**Why it matters:** Handles real-world departmental returns where borrowers return files piecemeal and flags damaged or missing pages at the desk.
**Roles involved:** `Operator` or `Supervisor` (`issue.return`); `System (Automated)` (line-level return lock, `mark-overdue-receipts` cron job).
**Prerequisites:** Signed in with `issue.return`; at least one open receipt (e.g., from `DS-015` with 2+ files, or seeded receipt).
**Trigger:** Open `/return`, click **Return files** on `/issue`, or click **Return** on an open row in the **Receipt log** (or **QuickReturn** on `/files`).
**Expected outcome:** Returned files flip back to `Available` (clearing `Holder`), receipt transitions `Issued` → `Partially returned` → `Returned`, and `MovementKind.Return` + `AuditAction.Return` are logged.
**Verification:** Code verified (`IssueReturnDeskPage.tsx`, `OperationsController.cs`, `RecordRoomJobs.cs`); Runtime verified in `local` mode (`tests/services.test.ts` `supports partial return and settles the receipt`).

#### Quick walkthrough

1. Open **Issue & return** (`/issue`) and click **Return** on an open multi-file receipt in the **Receipt log** (or open `/return`).
2. Check only the **first file** on the receipt, choose **Condition** (`Good`, `Minor damage`, `Torn pages`, `Missing pages`, or `Needs repair`), and click **Record return**.
3. Confirm the returned file becomes `Available` while the receipt badge changes to **`Partially returned`**.
4. Re-open the same receipt, return the remaining file(s), and confirm the receipt settles to **`Returned`**.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/return` or `/issue` Receipt log | Click **Return** on an open receipt (`GET /api/issues?open=true`) | `GET /api/issues/{id}` | Loads open receipt lines (`ReturnedAt == null`) | Shows checkable unreturned files & condition dropdown |
| 2 | `Operator` | `ReturnSection` | Select 1 of 2 files, pick `Condition: "Minor damage"`, click **Record return** | `POST /api/issues/{id}/return` (`{ fileIds, condition }`, `perm:issue.return`) | Serializable tx + `sp_getapplock` (`IssueReturn:{id}`); updates only lines with `ReturnedAt == null` (replay-safe); restores returned `Files` to `Available`, sets `Issue.Status = PartiallyReturned`, writes `MovementKind.Return` & `AuditAction.Return` | Receipt status becomes **`Partially returned`**; returned file is `Available` again |
| 3 | `Operator` | `ReturnSection` | Return remaining file(s) on the same receipt | `POST /api/issues/{id}/return` | Closes final open lines (`ReturnedAt != null` for all lines) | Receipt settles to **`Returned`** |
| 4 | `System (Automated)` | Hangfire Cron (`*/15 * * * *`) | Background overdue scan (when `Hangfire:EnableScheduling=true`) | `mark-overdue-receipts` job (`RecordRoomJobs.cs`) | Marks open receipts past `DueAt` as `Overdue` | Overdue receipts surface in `/api/issues/overdue` & Overdue report |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 2 | Duplicate click or retry submits an already-returned `fileId` | `ReturnAsync` only touches lines where `ReturnedAt == null` (replay-safe) or rejects files belonging to another receipt | No double-return corruption | Step 3 |
| Step 2 | File belongs to a different receipt | Refused (`400`) | Operator selects correct receipt | Step 1 |

#### Technical details and references

- **Endpoints:** `GET /api/issues/{id}`, `GET /api/issues/overdue`, `POST /api/issues/{id}/return`.
- **Source pointers:** `record-room-frontend/src/pages/IssueReturnDeskPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/OperationsController.cs`, `Infrastructure/Jobs/RecordRoomJobs.cs`.

#### Demo checks and cleanup

- **Verify:** Open `/files/:fileId/details` for each file and confirm `Holder` is cleared and **Movement** records `Return` with condition notes.
- **Cleanup:** None required once demo files are returned to `Available`.

---

### DS-017: Trace Physical File Movement History

**Module:** Issue & Movement
**Scenario:** An Operator or Supervisor inspects the chronological movement log across all physical files or a single file, filtering by event kind or search text.
**Why it matters:** Gives an auditable physical chain showing file creation, shelf relocations, issues, returns, and digitization handoffs in one server-paged timeline.
**Roles involved:** `Operator`, `Supervisor`, or `Admin` (`issue.issue` or `issue.return` for `/movement`; `files.view` for per-file movement reads).
**Prerequisites:** Signed in with `issue.issue` or `issue.return`.
**Trigger:** Navigate to `/movement` (via **Issue & return** navigation or `/files/:fileId/details` movement link).
**Expected outcome:** Displays newest-first paged movement events filtered by `Kind` and `Search` with stable ordering and true filtered totals.
**Verification:** Code verified (`MovementPage.tsx`, `OperationsController.cs`); Runtime verified in `local` mode (`tests/services.test.ts` `movements.page`).

#### Quick walkthrough

1. Open `/movement` (or view the recent movements card on `/files/:fileId/details`).
2. Filter by **Kind** (`All`, `Issue`, `Return`, `Location change`, `Digitization`, `File created`, `Relocation`) or search by file barcode/number/actor.
3. Page through results and click a file link to inspect its full record.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` / `Supervisor` | `/movement` (`MovementPage.tsx`) | Select Kind filter or search; change page | `GET /api/movements/page?kind=...&search=...&page=1&pageSize=25` (`[Authorize]`) | Server returns newest-first bounded page with exact filtered total and normalized page bounds | Displays matching `MovementEvent` rows |
| 2 | `Employee` / `Operator` | `/files/:fileId/details` | View movement history for one file | `GET /api/movements/file/{fileId}` (`perm:files.view`) | Scopes movement read to one file under `files.view` permission | Shows chronological file movements |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | **Barcode identification** is `false` | `hideFileIds` / server masking omits `RF-` barcodes from rendered movement sentences | File numbers shown instead | Step 1 |

#### Technical details and references

- **Endpoints:** `GET /api/movements/page`, `GET /api/movements`, `GET /api/movements/file/{fileId}` (`perm:files.view`).
- **Source pointers:** `record-room-frontend/src/pages/MovementPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/OperationsController.cs`.

#### Demo checks and cleanup

- **Verify:** Confirm the `Issue` (`DS-015`), `Return` (`DS-016`), and `Location change` (`DS-005`) events created during the demo appear at the top of `/movement`.
- **Cleanup:** None required (read-only).

---

## Module 7: Record Room Locations, Maps & Barcodes (`Record Room & Spatial`)

> **Feature Switch Prerequisites:** Modules 7 scenarios require the relevant feature toggles (`recordRoom`, `barcode`, or `maps`) enabled in **Settings → Feature visibility**. When disabled, routes redirect to `/files` and API endpoints return `404`.

### DS-018: Explore Rooms, Storage Units & Shelf Occupancy

**Module:** Record Room & Spatial
**Scenario:** A staff member drills down from physical Record Rooms to Sections, Storage Units (Almirahs/Racks/Cabinets), and individual Shelves to inspect occupancy and locate stored files.
**Why it matters:** Bridges digital search with physical retrieval by showing exact room → section → almirah → shelf capacity, status, and stored file positions.
**Roles involved:** `Operator`, `Supervisor`, `Admin` (`locations.view`).
**Prerequisites:** Feature **`Rooms & shelves` (`recordRoom`)** enabled; signed in with `locations.view`.
**Trigger:** Click **Rooms & shelves** in the sidebar (`/rooms`).
**Expected outcome:** Displays rooms with capacity/status; clicking a room opens `/rooms/:roomId` with interactive section/almirah/shelf tree and shelf file summary/list.
**Verification:** Code verified (`RoomsPage.tsx`, `RoomDetailPage.tsx`, `LocationsController.cs`).

#### Quick walkthrough

1. Enable **Rooms & shelves** in **Settings → Feature visibility** (if currently off).
2. Click **Rooms & shelves** (`/rooms`) to see seeded rooms (`RM-001`, `RM-002`, `RM-003`) with occupancy bars and status (`Operational`, `Restricted`, `Maintenance`).
3. Click **Record Room 01** (`/rooms/room-01` or numeric ID in `http` mode) and expand a Section → Almirah → Shelf.
4. Click a Shelf to view its `Occupied / Capacity`, status (`Active`, `Maintenance`, `Inactive`, `Decommissioned`), barcode (when `barcode` is enabled), and files placed on that shelf.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/rooms` (`RoomsPage.tsx`) | Open Rooms overview | `GET /api/locations/rooms` (`[RequireFeature("recordRoom")]`, `perm:locations.view`) | Fetches rooms and occupancy summary | Lists rooms with status & occupancy |
| 2 | `Operator` | `/rooms/:roomId` (`RoomDetailPage.tsx`) | Select Room → Section → Almirah → Shelf | `GET /api/locations/rooms/{id}`, `GET .../sections`, `GET .../almirahs`, `GET .../shelves`, `GET /api/files/by-shelf/{shelfId}/summary` (`perm:files.view`) | Loads location hierarchy and permission-gated shelf file summary | Displays exact shelf placement and files stored there |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | `recordRoom` feature toggle is `false` | Sidebar hides **Rooms & shelves**; direct visit to `/rooms` redirects to `/files`; API returns `404` | Feature hidden | Enable toggle in `DS-026` |

#### Technical details and references

- **Endpoints:** `GET /api/locations/rooms`, `GET /api/locations/rooms/{id}`, `GET /api/locations/rooms/{roomId}/sections`, `GET /api/locations/sections/{sectionId}/almirahs`, `GET /api/locations/almirahs/{almirahId}/shelves`.
- **Source pointers:** `record-room-frontend/src/pages/RoomsPage.tsx`, `RoomDetailPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/LocationsController.cs`.

#### Demo checks and cleanup

- **Verify:** Confirm `Shelf 4` shows `Maintenance` status (cannot accept new files in `DS-003`).
- **Cleanup:** None required (read-only).

---

### DS-019: Manage Location Hierarchy & Guarded Deactivation (Admin)

**Module:** Record Room & Spatial
**Scenario:** A Supervisor or Admin creates or updates Rooms, Sections, Storage Units, Shelves, and Areas, bumps a room's layout revision, and sees the system block deleting or deactivating parents that still hold active children or files.
**Why it matters:** Prevents orphan physical file locations and enforces the `Room → Section → Almirah → Shelf` integrity invariant under concurrency locks.
**Roles involved:** `Supervisor` or `Admin` (`locations.edit`); `System (Automated)` (`LocationHierarchyLock`).
**Prerequisites:** Feature **`Rooms & shelves` (`recordRoom`)** enabled; signed in with `locations.edit` (`supervisor` or `admin`).
**Trigger:** Open **Administration → Room layout** (`/admin/locations`).
**Expected outcome:** New location nodes and layout revisions persist cleanly; non-empty or active-child deactivations/deletions fail with explicit business error messages.
**Verification:** Code verified (`LocationsPage.tsx`, `LocationsController.cs`); Runtime verified in `local` mode (`tests/services.test.ts` `locations guards`; `LocationConcurrencyTests.cs` in .NET test source).

#### Quick walkthrough

1. Open **Administration → Room layout** (`/admin/locations`).
2. Add a new **Section** (e.g., `Section Z`) inside `Record Room 01`, add an **Almirah** and **Shelf** inside it, and save a **Layout revision** note (e.g., `"Added bay Z"`).
3. Attempt to **Delete** or **Deactivate** a populated Section (`SEC-A`) or Shelf holding files: observe the refusal protecting active children/files.
4. Delete the newly added empty test Shelf → Almirah → Section in reverse order to verify clean removal.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` / `Admin` | `/admin/locations` (`LocationsPage.tsx`) | Create Section → Almirah → Shelf (`capacity: 50`) | `POST /api/locations/rooms/{roomId}/sections`, `.../sections/{id}/almirahs`, `.../almirahs/{id}/shelves` (`perm:locations.edit`) | Acquires `LocationHierarchyLock`; verifies parent is `Active`/`Operational`; auto-derives barcodes via `DerivedIds.FromCode` if `barcode` feature is off | Hierarchy nodes created; `RM-###` room codes stay immutable |
| 2 | `Supervisor` / `Admin` | `/admin/locations` | Save layout revision note | `POST /api/locations/rooms/{roomId}/layout` (`perm:locations.edit`) | Increments `LayoutRevision` and records actor + timestamp | Revision history updated (`GET .../layout/revisions`) |
| 3 | `Supervisor` / `Admin` | `/admin/locations` | Delete empty Shelf → Almirah → Section | `DELETE /api/locations/shelves/{id}` → `.../almirahs/{id}` → `.../sections/{id}` (`perm:locations.edit`) | Acquires `LocationHierarchyLock`; verifies zero child items/files; shelf deletion re-packs `PositionOrder` | Empty nodes removed cleanly |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Adding/reactivating a child under an `Inactive`/`Maintenance`/`Restricted` parent, or duplicate section name / shelf barcode | Rejected (`400`) under `LocationHierarchyLock` | Admin activates parent or fixes duplicate | Step 1 |
| Step 3 | Trying to delete or deactivate a Room/Section/Almirah with active children, or a Shelf holding files | Rejected (`400`) with count/child explanation | Admin must relocate files (`DS-005`) or remove children first | End |

#### Technical details and references

- **Endpoints:** Full CRUD under `/api/locations/{rooms|sections|almirahs|shelves|areas}` (`[RequireFeature("recordRoom")]`, `perm:locations.edit`).
- **Source pointers:** `record-room-frontend/src/admin/LocationsPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/LocationsController.cs`.

#### Demo checks and cleanup

- **Verify:** Check `/admin/audit?tab=documents` for location create/update/delete audit rows.
- **Cleanup:** Remove any temporary test Section/Almirah/Shelf/Area created during the demo.

---

### DS-020: Generate Barcode/QR Labels & Validate Scans

**Module:** Record Room & Spatial
**Scenario:** Staff generate Code 128 linear labels and `/scan?p=` QR stickers for files or locations, queue print jobs, and resolve scanned barcodes or QR URLs directly to the matching record or shelf.
**Why it matters:** Speeds up physical shelf audits and desk issue/return when barcode identification is enabled, using consistent `RR|SUBJECT|VALUE` payloads.
**Roles involved:** `Operator` or `Supervisor` (`barcodes.print` for `/barcodes`, `digitization.upload` for `/scan`).
**Prerequisites:** Feature **`Barcode identification` (`barcode`)** enabled in **Settings**.
**Trigger:** Navigate to `/barcodes` (via **Rooms & shelves** sub-nav) or `/scan` (via **Issue & return** sub-nav or QR URL `/scan?p=...`).
**Expected outcome:** Live SVG barcode & QR payloads render and validate; print jobs queue (`1..500` copies) and open browser print view; scanning `RR|FILE|RF-0000124587` resolves to the file record.
**Verification:** Code verified (`BarcodesPage.tsx`, `ScanPage.tsx`, `BarcodesController.cs`); Runtime verified in `local` mode (`tests/barcode.test.ts` [18 tests]). **Known UI Gap:** "Mark printed" on `/barcodes` only shows a toast and does not persist status to the API.

#### Quick walkthrough

1. Enable **Barcode identification** (`barcode`) in **Settings → Feature visibility** (and **Rooms & shelves** if accessing via Rooms nav).
2. Open `/barcodes`, select Subject **`File`** and Target **`RF-0000124587`**, inspect the Code 128 (`RR|FILE|RF-0000124587`) and QR (`/scan?p=...`) preview, enter Quantity `2`, and click **Queue print job** (or **Print sheet**).
3. Copy the payload `RR|FILE|RF-0000124587` (or its `/scan?p=...` URL), open `/scan`, paste it into the scanner input, and submit.
4. Confirm `/scan` resolves the file summary (`REV/2021/4587` — `Available`) with direct links to open `/files/:fileId` or shelf details.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/barcodes` (`BarcodesPage.tsx`) | Select subject (`File`, `Shelf`, `Almirah`, `Section`, `Room`, `Area`) and target | `GET /api/barcodes/payload/{subject}/{targetId}` (`[RequireBarcodeFeature]`, `perm:barcodes.print`) | Returns canonical `RR|SUBJECT|VALUE` payload and QR URL; UI renders Code 128 SVG (`encodeCode128`) | Label preview visible; print/queue blocked on 404/error until valid payload loads |
| 2 | `Operator` | `/barcodes` | Set quantity `1–500` and click **Queue print job** | `POST /api/barcodes/jobs` (`perm:barcodes.print`) | Persists `BarcodeJob` in `Queued` status (`1..500` bounds) | Job appears in **Print queue** (`GET /api/barcodes/jobs`) |
| 3 | `Operator` | `/scan` (`ScanPage.tsx`) | Paste `RR|FILE|RF-0000124587`, `/scan?p=...`, or raw file/shelf barcode | `POST /api/barcodes/validate` (`perm:barcodes.print` on API; client also falls back to `parseScan` + `files.byBarcode` / `locations.findShelfByBarcode`) | Unwraps QR URL if present, parses `RR|SUBJECT|VALUE`, resolves file or shelf | Displays matched record/shelf card and link |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | User has `barcodes.print` revoked (`canQueuePrint = false`) | Label preview stays readable if permitted, while Print/Queue/History controls are hidden with permission guidance | Read-only preview | End |
| Step 2 | Operator clicks **Mark printed** on a `Queued` job in `/barcodes` | **Implementation gap:** `BarcodesPage.tsx:410-412` only triggers a flash toast (`"Marked as printed"`) without calling any backend endpoint; job remains `Queued` in storage | UI-only feedback | End |
| Step 3 | `barcode` feature toggle is `false` | `/barcodes` and `/scan` redirect to `/files`; `/api/barcodes/*` returns `404` | Feature hidden | End |

#### Technical details and references

- **Endpoints:** `GET /api/barcodes/payload/{subject}/{targetId}`, `POST /api/barcodes/validate`, `GET /api/barcodes/qr`, `GET/POST /api/barcodes/jobs`, `DELETE /api/barcodes/jobs/{id}` (backend supports canceling `Queued` jobs; UI does not expose cancel).
- **Source pointers:** `record-room-frontend/src/pages/BarcodesPage.tsx`, `ScanPage.tsx`, `record-room-frontend/src/lib/barcode.ts`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`.

#### Demo checks and cleanup

- **Verify:** Reload `/barcodes` to confirm queued print job persists (and note the `"Mark printed"` UI stub if reviewing gaps).
- **Cleanup:** None required in `local` mode; delete test `Queued` job via `DELETE /api/barcodes/jobs/{id}` in API testing if desired.

---

### DS-021: Upload & Review Large-Format Spatial Maps

**Module:** Record Room & Spatial
**Scenario:** An Operator uploads a large-format spatial map sheet linked to a file (or standalone on the Maps page), superseding prior approved sheets at that page number to `Duplicate`, and a Supervisor reviews or deletes it.
**Why it matters:** Keeps large engineering/revenue map sheets (`A0`/`A1`) separated from standard multi-page Scan Studio compositions while preserving version supersession and review tracking.
**Roles involved:** `Operator` (`digitization.upload`), `Supervisor` (`digitization.review` for approve/reject), `Supervisor`/`Admin` (`files.edit` for delete).
**Prerequisites:** Feature **`Scanned maps & file copies` (`maps`)** enabled in **Settings**.
**Trigger:** Open `/maps` (or `/files/:fileId/map` tab on a file record, or `/admin/maps`).
**Expected outcome:** Map sheet uploads (`JPG`/`PNG`/`PDF`, `<= 48 MiB`), supersedes any prior `Approved` sheet for the same `(Barcode, PageNo)` to `Duplicate`, and supports preview/review/delete.
**Verification:** Code verified (`MapsPage.tsx`, `FileDetailPage.tsx`, `UploadsController`).

#### Quick walkthrough

1. Enable **Scanned maps & file copies** (`maps`) in **Settings → Feature visibility**.
2. Open `/maps` (or `/files/:fileId/map` on `RF-0000204551`).
3. Upload a map sheet specifying `File barcode`, `Page no`, and file (`JPG`/`PNG`/`PDF`, `<= 48 MiB`).
4. Preview the uploaded map in `DocumentViewer`, then as `supervisor` mark it **Approved** (or **Rejected**).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Operator` | `/maps` (`MapsPage.tsx`) or `/files/:fileId/map` | Submit new map sheet (`fileBarcode`, `pageNo`, image/PDF) | `POST /api/uploads/maps` + `POST /api/uploads/maps/{id}/document` (`[RequireFeature("maps")]`, `perm:digitization.upload`) | Allocates `Version = max + 1` for `(Barcode, PageNo)`, retires prior `Approved` row to `Duplicate`, stores private blob | New map row appears (`Pending review`) |
| 2 | `Supervisor` | `/maps` | Preview & Approve/Reject (or Delete with `files.edit`) | `GET /api/uploads/maps/{id}/content` (`perm:files.view`, audits `DocumentAccess`), status update / `DELETE /api/uploads/maps/{id}` (`perm:files.edit`) | Verifies map quality or removes unwanted sheet + blob | Map status updated or row deleted |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | `maps` feature is `false` | `/maps`, `/admin/maps`, and `/files/:fileId/map` redirect to `/files`; `/api/uploads/*` returns `404` | Feature hidden | End |

#### Technical details and references

- **Endpoints:** `GET /api/uploads/maps`, `POST /api/uploads/maps`, `POST /api/uploads/maps/{id}/document`, `GET /api/uploads/maps/{id}/content`, `DELETE /api/uploads/maps/{id}`.
- **Source pointers:** `record-room-frontend/src/admin/MapsPage.tsx`, `record-room-frontend/src/pages/FileDetailPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`.

#### Demo checks and cleanup

- **Verify:** Confirm uploading a second sheet for the same `(Barcode, PageNo)` after approval marks the previous `Approved` sheet as `Duplicate`.
- **Cleanup:** Delete test map upload (`files.edit`).

---

## Module 8: Reports, Audit Trail & Bulk CSV Import (`Governance & Reporting`)

### DS-022: Preview Reports & Export Formula-Safe CSVs

**Module:** Governance & Reporting
**Scenario:** Staff preview any of 8 live operational reports and (when granted `reports.export`) download UTF-8 BOM CSV exports with spreadsheet formula neutralization and explicit truncation notices.
**Why it matters:** Delivers actionable operational reporting from live desk data while preventing CSV formula-injection attacks (`=`, `+`, `-`, `@`) and honestly warning users if a query hits the 5,000-row API bound.
**Roles involved:** `Employee` / `Operator` (`reports.view` — preview only), `Supervisor` / `Admin` (`reports.export` — preview + CSV download); `System (Automated)` (report scoping, formula neutralization, barcode column stripping).
**Prerequisites:** Signed in with `reports.view`; sign in as `supervisor` or `admin` to test CSV export.
**Trigger:** Click **Reports** in the sidebar (`/reports`).
**Expected outcome:** Selected report tab renders live rows with UTC timestamps; **Export CSV** downloads a `.csv` file, logs `AuditAction.Export`, and reports exact vs truncated row counts.
**Verification:** Code verified (`ReportsPage.tsx`, `ReportsController.cs`, `ReportsService.cs`); Runtime verified in `local` mode (`tests/csv.test.ts` [8 tests], `tests/services.test.ts` reports, `tests/features-and-rooms.test.ts` barcode-off report columns).

#### Quick walkthrough

1. Open **Reports** (`/reports`). Switch across tabs (`Issue register`, `Return register`, `Movement log`, `File registry`, `Digitization progress`, `Login history`, `Location occupancy`, `Overdue files`).
2. Notice timestamps show `UTC` explicitly (and date-only due dates omit false midnight times).
3. As `operator` or `employee`, verify **Export CSV** is hidden/disabled (`reports.export` not granted).
4. Switch to `supervisor` or `admin` and click **Export CSV**: download starts and flash banner confirms exported row count (or truncation warning if `> 5,000` rows in `http` mode).

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Employee` / `Operator` | `/reports` (`ReportsPage.tsx`) | Open Reports and pick a tab (e.g., `overdue-files`) | `GET /api/reports` & `GET /api/reports/{key}` (`perm:reports.view`) | Server builds bounded report scope (max 5,000 rows), strips barcode columns/wording if `BarcodeEnabled=false` | Table renders paged preview (`12` rows/page in UI) with UTC timestamps |
| 2 | `Supervisor` (`reports.export`) | `/reports` | Click **Export CSV** | `GET /api/reports/{key}/export` (`perm:reports.export`) | Serializes UTF-8 BOM CSV via `ReportsService`, prefixes `'` before leading `= + - @` (even after Unicode control/whitespace/BOM chars), sets `X-Report-Row-Count`, `X-Report-Total-Row-Count`, `X-Report-Truncated` CORS headers, writes `AuditAction.Export` | Browser downloads `<key>.csv` and displays exact row count |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | **Barcode identification** is `false` | `ReportsService.Definitions()` strips `Barcode` / `Shelf barcode` columns via `BarcodeColumns.Strip` | Report remains clean without `RF-` labels | Step 2 |
| Step 2 | Scope exceeds `5,000` rows in `http` mode | `IsTruncated = true`; UI banner & download toast inform user that only the leading 5,000 rows were exported | Operator advised of bounded scope | End |
| Step 2 | User lacks `reports.export` (e.g., `operator` or `employee`) | Button hidden in UI; direct API request returns `403 Forbidden` | Preview-only access | End |

#### Technical details and references

- **Endpoints:** `GET /api/reports`, `GET /api/reports/{key}`, `GET /api/reports/{key}/export`.
- **Source pointers:** `record-room-frontend/src/pages/ReportsPage.tsx`, `dotnet-api/src/RecordRoom.Api/Application/Services/ReportsService.cs`.

#### Demo checks and cleanup

- **Verify:** Open the downloaded `.csv` in a text editor to inspect UTF-8 BOM and `'=` prefixing if any test field begins with `=`, `+`, `-`, or `@`.
- **Cleanup:** Delete downloaded `.csv` from local downloads folder.

---

### DS-023: Inspect Audit Logs, Login History & File View Tracking

**Module:** Governance & Reporting
**Scenario:** A Supervisor or Admin reviews categorized audit trails (documents, digitization, logins, issues) and—when holding `audit.fileViews` (Admin only by default)—inspects who opened which file record.
**Why it matters:** Provides complete operational accountability, separates login/issue/digitization streams cleanly, and protects sensitive employee file-view surveillance behind a distinct permission.
**Roles involved:** `Supervisor` (`audit.view`), `Admin` (`audit.view` + `audit.fileViews`); `System (Automated)` (365-day pruning cron `prune-old-audit`).
**Prerequisites:** Signed in as `supervisor` or `admin` (`audit.view`).
**Trigger:** Open **Administration → Audit & logins** (`/admin/audit`).
**Expected outcome:** Tabs render categorized audit events, login outcomes (`Success`, `Failed`, `Signed out`), and (for `Admin`) `File views`; CSV export downloads the active audit tab.
**Verification:** Code verified (`AuditPage.tsx`, `OperationsController.cs`); Runtime verified in `local` mode (`tests/round4.test.ts` split audit groups, `tests/round3.test.ts` `fileViews`).

#### Quick walkthrough

1. Sign in as `supervisor` (`audit.view` only) and open **Administration → Audit & logins** (`/admin/audit`).
2. Switch across **Documents**, **Digitization**, **Logins**, and **Issues** tabs; filter by action or search text. Notice **File views** tab is hidden for `Supervisor`.
3. Sign in as `admin` (`audit.fileViews` granted) and re-open `/admin/audit`: confirm the **File views** tab now appears showing recent `AuditAction.View` entries (`DS-004`).
4. Click **Export** to download the current audit view as CSV.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` / `Admin` | `/admin/audit` (`AuditPage.tsx`) | Select `Documents`, `Digitization`, or `Issues` tab and filter by action/search | `GET /api/audit?group=documents\|digitization\|issues&action=...&limit=300` (`perm:audit.view`) | Queries categorized `AuditEntries` (note: API supports up to `limit=1000`, `AuditPage` requests `300`) | Displays actor, role, action badge, entity, and state transition |
| 2 | `Supervisor` / `Admin` | `/admin/audit` → **Logins** | Filter by outcome (`All`, `Success`, `Failed`, `Signed out`) | `GET /api/audit/login-history?outcome=...&search=...` (`perm:audit.view`) | Returns Web/Mobile sign-in history (up to `500` in `http` with 365-day retention note; `250` in `local`) | Displays login/logout timestamps, IP, and client |
| 3 | `Admin` (`audit.fileViews`) | `/admin/audit` → **File views** | Inspect file access log | `GET /api/audit/file-views?search=...&limit=300` (`perm:audit.view` + `perm:audit.fileViews`) | Exposes deduplicated `AuditAction.View` records only to holders of `audit.fileViews` | Lists who viewed which record and when |
| 4 | `System (Automated)` | Hangfire Cron (`30 2 * * *`) | Daily retention sweep (when `Hangfire:EnableScheduling=true`) | `prune-old-audit` (`RecordRoomJobs.cs`) | Prunes audit records older than 365 days | Keeps audit table bounded |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 3 | User holds `audit.view` (`Supervisor`) without `audit.fileViews` | **File views** tab stays hidden; direct API call to `/api/audit/file-views` returns `403` | Scoped audit access | Step 4 |
| Step 3 | User holds `audit.fileViews` without `audit.view` | Sidebar hides **Administration** link and `/admin/audit` blocks access (matches `audit.view` route guard) | Consistent fail-closed guard | End |

#### Technical details and references

- **Endpoints:** `GET /api/audit`, `GET /api/audit/login-history`, `GET /api/audit/file-views`, `GET /api/audit/actors`.
- **Source pointers:** `record-room-frontend/src/admin/AuditPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/OperationsController.cs`.

#### Demo checks and cleanup

- **Verify:** Trigger a failed login (`DS-001`) and check **Logins → Failed** to confirm immediate logging.
- **Cleanup:** None required.

---

### DS-024: Bulk Import Physical Files via Two-Phase Validate & Commit

**Module:** Governance & Reporting
**Scenario:** A Supervisor or Admin navigates directly to the bulk import utility (`/admin/bulk-import`), validates a pasted CSV batch row-by-row against existing barcodes and active shelves, and commits only accepted rows.
**Why it matters:** Allows safe batch onboarding of legacy file registries while catching duplicate barcodes and unknown/inactive shelves before writing any database rows.
**Roles involved:** `Supervisor` or `Admin` (`files.bulkImport`); `System (Automated)` (row classifier, transactional commit, occupancy increment).
**Prerequisites:** Signed in with `files.bulkImport`. **Note:** `/admin/bulk-import` is intentionally hidden from the `AdminLayout` tab bar (`AdminLayout.tsx:12-13`) and must be opened via direct URL.
**Trigger:** Navigate directly to `/admin/bulk-import`.
**Expected outcome:** Validation creates a `Validated` `BulkImportJob` showing per-row classifications (`Accepted`, `Duplicate barcode`, `Unknown shelf`, `Inactive shelf`, `Invalid row`); committing inserts accepted rows (`Department = "Unverified"`), updates `Shelf.Occupied`, and marks the job `Committed`.
**Verification:** Code verified (`BulkImportPage.tsx`, `BulkController`, `AdminLayout.tsx`); Runtime verified in `local` mode (`tests/services.test.ts` `bulk import`).

#### Quick walkthrough

1. Open `/admin/bulk-import` directly in the browser address bar (not linked in the Admin tab strip).
2. Paste a CSV containing `barcode,subject,shelf` headers (for example, one valid new `RF-` row on an active shelf barcode, one duplicate `RF-0000124587`, and one unknown shelf) and a source folder label.
3. Click **Validate CSV**: inspect the row-by-row breakdown (`Accepted` vs `Duplicate barcode` vs `Unknown shelf`).
4. If at least one row is `Accepted`, click **Commit accepted rows** and confirm the job moves to `Committed` and the accepted file appears in `/files`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` / `Admin` | `/admin/bulk-import` (`BulkImportPage.tsx`) | Paste CSV with `barcode,subject,shelf` and folder name; click **Validate** | `POST /api/bulk/validate` (`{ csv, folder }`, `perm:files.bulkImport`) | Parses CSV, verifies required headers, classifies each row without mutating `Files` | Creates `BulkImportJob` (`Status = "Validated"`) with per-row results |
| 2 | `Supervisor` / `Admin` | `/admin/bulk-import` | Click **Commit** on the validated job | `POST /api/bulk/jobs/{id}/commit` (`perm:files.bulkImport`) | Inserts only `Accepted` rows (`Department = "Unverified"`, `FileNumber = barcode`), increments `Shelf.Occupied`, writes `MovementKind.FileCreated` + `AuditAction.Create` | Job moves to `Committed`; files appear in `/files` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | CSV is missing required `barcode`, `subject`, or `shelf` header | Validation fails (`400`) immediately | User corrects CSV header | Step 1 |
| Step 2 | Zero rows are `Accepted` (all rows failed validation) | Commit is refused (`400`); no partial/empty batch commits | User fixes CSV and re-validates | Step 1 |

#### Technical details and references

- **Endpoints:** `GET /api/bulk/jobs`, `GET /api/bulk/jobs/{id}`, `POST /api/bulk/validate`, `POST /api/bulk/jobs/{id}/commit`.
- **Implementation Note:** `AdminLayout.tsx` intentionally excludes `Bulk import` from the visible tab bar, though the route `/admin/bulk-import` remains active in `App.tsx`.
- **Source pointers:** `record-room-frontend/src/admin/BulkImportPage.tsx`, `record-room-frontend/src/admin/AdminLayout.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ContentController.cs`.

#### Demo checks and cleanup

- **Verify:** Search `/files` for the imported `RF-` barcode and confirm `Department = "Unverified"`.
- **Cleanup:** Delete the test imported file via `DS-005` if keeping seed counts clean.

---

## Module 9: Administration, Permissions Matrix, OCR Engine & Feature Switchboard (`Administration & Configuration`)

### DS-025: Manage Users, Employees, Departments & Editable Permission Matrix

**Module:** Admin & Config
**Scenario:** An Admin manages staff directories (Departments & Employees), creates or updates user logins, and grants/revokes role permissions in the live 21×4 matrix—immediately revoking affected SignalR sessions and refreshing active clients.
**Why it matters:** Gives administrators full governance over who accesses the system and what each role can do without code deployments, while protecting against locking out the last administrator.
**Roles involved:** `Admin` (`users.edit`, `employees.edit`), `Supervisor` (`users.view`, `employees.edit`), `System (Automated)` (`RoleRealtimePermissionReconciler`, SignalR `session.revoked`, Redis role invalidation).
**Prerequisites:** Signed in as `admin` (for user/permission writes) or `supervisor` (for employee/department edits).
**Trigger:** Open **Administration** (`/admin/users`, `/admin/employees`, `/admin/departments`).
**Expected outcome:** Department renames cascade to employees; user identity/role/active updates immediately revoke live sessions; toggling a non-Admin permission updates the matrix immediately while protecting `Admin` and the last `users.edit` holder.
**Verification:** Code verified (`UsersPage.tsx`, `EmployeesPage.tsx`, `DepartmentsPage.tsx`, `DirectoryController.cs`, `DepartmentsController.cs`, `PermissionsController.cs`); Runtime verified (`tests/permissions.test.ts`, `RolePermissionInvalidationTests.cs` / `RealtimeSessionRevocationTests.cs` in .NET test sources).

#### Quick walkthrough

1. Open **Administration → Departments** (`/admin/departments`), create a test department or rename one (confirming employee department names cascade automatically).
2. Open **Administration → Employees** (`/admin/employees`), create or update an employee record (validating unique uppercase `EmployeeCode` and 10-digit `Mobile`).
3. Open **Administration → Users & roles** (`/admin/users`). Create a test user (username `^[a-z0-9._-]{3,32}$`, password `>= 8` chars) or toggle a test user's active status / role.
4. Scroll to the **Role permissions matrix**: toggle a permission (e.g., `reports.export` for `Operator`), observe immediate save, and notice the `Admin` column is locked (`All 21`).
5. Attempt to delete the currently signed-in `admin` user or the last active `Admin`: confirm the system blocks self-lockout.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Supervisor` / `Admin` | `/admin/departments` (`DepartmentsPage.tsx`) | Create or rename a department | `POST/PUT /api/departments` (`perm:employees.edit`) | Enforces unique name/code; rename cascades to `Employee.Department`; delete blocks if `EmployeeCount > 0` | Department updated across directory |
| 2 | `Supervisor` / `Admin` | `/admin/employees` (`EmployeesPage.tsx`) | Add/edit employee (`EMP...`, 10-digit mobile, department, status) | `POST/PUT /api/employees` (`perm:employees.edit`) | Validates unique uppercase `EmployeeCode` and 10-digit mobile | Employee saved and selectable in Issue Desk (`DS-015`) |
| 3 | `Admin` (`users.edit`) | `/admin/users` (`UsersPage.tsx`) | Create user (`password >= 8` chars) or edit existing user's role/active status | `POST /api/users`, `PUT /api/users/{id}` (`perm:users.edit`) | When `userName`, `displayName`, `employeeCode`, `role`, or `active` changes, closes active `LoginHistoryEntry` sessions and broadcasts SignalR `session.revoked` | User saved; affected browser sessions sign out/revoke immediately |
| 4 | `Admin` (`users.edit`) | `/admin/users` → Permissions matrix | Toggle a capability cell for `Supervisor`, `Operator`, or `Employee` | `PUT /api/permissions/{role}/{permission}` (`{ granted }`, `perm:users.edit`) | Rejects edits to `Admin` (`400`) and prevents revoking `users.edit` from the last holder; triggers `RoleRealtimePermissionReconciler` + Redis invalidation (`recordroom:role-permissions-invalidated`) | Matrix updated (`GET /api/permissions/matrix`); affected users re-fetch `/api/auth/me` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Attempting to delete a Department with `EmployeeCount > 0` | Refused (`400`) | Admin reassigns employees first | Step 1 |
| Step 3 | Attempting to delete self, deactivate/demote/delete the last active `Admin` | Refused (`400`) to prevent system lockout | Admin account preserved | Step 3 |
| Step 4 | Attempting to edit `Admin` permissions or revoke last `users.edit` holder | Refused (`400`) | Matrix invariants preserved | Step 4 |

#### Technical details and references

- **Endpoints:** `/api/departments`, `/api/employees`, `/api/users`, `GET /api/permissions/matrix`, `PUT /api/permissions/{role}/{permission}`.
- **Source pointers:** `record-room-frontend/src/admin/UsersPage.tsx`, `EmployeesPage.tsx`, `DepartmentsPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/DirectoryController.cs`, `DepartmentsController.cs`, `PermissionsController.cs`.

#### Demo checks and cleanup

- **Verify:** Open a second incognito window signed in as `operator`, toggle a permission for `Operator` as `admin`, and confirm `Operator` capabilities refresh via SignalR/focus check.
- **Cleanup:** Restore any toggled permission in the matrix and delete test user/department/employee records.

---

### DS-026: Configure Feature Visibility Switchboard, OCR Engine & Support Inquiries

**Module:** Admin & Config
**Scenario:** An Admin configures system-wide feature visibility (`recordRoom`, `barcode`, `maps`, `support`) and switches the active OCR engine (`Tesseract` ↔ `PaddleOCR`), while users submit inquiries on `/support` (when enabled) and Admins can run bounded legacy OCR sidecar backfill via API.
**Why it matters:** Lets deployments run cleanly as a pure DMS (all 4 Record Room/Maps/Barcode/Support groups hidden) or enable modules on demand without code rebuilds, and allows switching between Tesseract and PaddleOCR per CPU budget.
**Roles involved:** `Admin` (`users.edit` for feature switches, `Admin` role for OCR engine & sidecar backfill), `All Authenticated Users` (Dark mode toggle, read-only Deployment info, `/support` inquiries when `support=true`).
**Prerequisites:** Signed in as `admin` for configuration changes; `Settings:AllowFeatureEditing=true` on the API (otherwise feature switchboard renders read-only).
**Trigger:** Open **Settings** (`/settings`), **Administration → Users & roles** (`OcrEngineCard`), or **Support** (`/support` when enabled).
**Expected outcome:** Feature switches hide/show navigation and enforce `404` API gating; OCR engine changes apply to subsequent jobs; `/support` saves and lists inquiries; sidecar backfill returns cursor/count summary.
**Verification:** Code verified (`SettingsPage.tsx`, `OcrEngineCard.tsx`, `SupportPage.tsx`, `ConfigController.cs`, `InquiriesController`, `AdminMaintenanceController.cs`); Runtime verified (`tests/features.test.ts`, `tests/features-and-rooms.test.ts`; `FeatureSwitchTests.cs` in .NET test sources).

#### Quick walkthrough

1. Open **Settings** (`/settings`). Toggle **Dark mode** (stored locally in `rr-dark`).
2. Under **Feature visibility**, as `admin`, toggle **Rooms & shelves** (`recordRoom`), **Barcode identification** (`barcode`), **Scanned maps & file copies** (`maps`), or **Help & support** (`support`) and watch the sidebar update immediately.
3. Under **OCR** (`OcrEngineCard`), inspect engine availability (`tesseract` vs `paddleocr`) and switch engine if PaddleOCR is installed on the host.
4. With **Help & support** enabled, open `/support`, submit an inquiry (`Name`, `Email` with `@`, `Message >= 10` chars), and verify it saves in the inquiry list.
5. *(Technical / API-only)* Run `POST /api/admin/maintenance/attachment-ocr-sidecars/backfill?batchSize=50` as `Admin` to materialize legacy `.ocr.json` sidecars into SQL Server without touching `OcrRevision`.

#### Detailed steps

| Step | Actor / role | Screen or entry point | Action / input | API or operation | Why it runs | Expected result / state / next actor |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Admin` | `/settings` (`SettingsPage.tsx`) | Toggle feature switch (e.g., `barcode: true`) | `PUT /api/config/features` (`perm:users.edit`) | Upserts `FeatureSettings`, updates `IFeatureFlags`, audits `AuditAction.Update`, broadcasts `config` / `features.updated` | Enabled routes/nav appear; disabled feature endpoints return `404` |
| 2 | `Admin` | `/settings` or `/admin/users` (`OcrEngineCard.tsx`) | Select `tesseract` or `paddleocr` | `PUT /api/config/ocr-engine` (`[Authorize(Roles = "Admin")]`) | Upserts `FeatureSettings` (`ocrEnginePaddle`), writes `AuditAction.Update`, broadcasts `config` / `ocr.engine.updated` | Subsequent OCR jobs snapshot and run the chosen engine |
| 3 | Any authenticated user | `/support` (`SupportPage.tsx`) | Fill Name, Email, Department, Message (`>= 10` chars) and click **Submit inquiry** | `POST /api/inquiries` (`[RequireFeature("support")]`, `[Authorize]`) | Validates email contains `@` and message length `>= 10`; persists inquiry in SQL Server (or local store) | Inquiry saved and displayed in list (`GET /api/inquiries`) |
| 4 | `Admin` | API Client (`http` mode only) | Trigger legacy sidecar backfill | `POST /api/admin/maintenance/attachment-ocr-sidecars/backfill?afterDocumentId=...&batchSize=50` (`[Authorize(Roles = "Admin")]`) | Scans 1–100 rows where `OcrPagesJson == null`, imports legacy `<GUID>.ocr.json` conditionally without changing `OcrRevision` | Returns `{ scanned, materialized, skipped, nextAfterDocumentId, hasMore }` |

#### Decision points and alternate paths

| At step | Condition / choice | What happens next | Next role / state | Continue at |
| --- | --- | --- | --- | --- |
| Step 1 | Server sets `Settings:AllowFeatureEditing = false` | `SettingsPage` shows read-only lock banner (`settingsEditable: false`); API returns `403` on writes | Feature switches locked by deployment env | End |
| Step 2 | Selected `paddleocr` is not installed (`Ocr:Paddle:PythonPath` missing) | `GET /api/config` reports `ocr.available: false` with diagnostic note; OCR jobs fail with typed `OcrEngineException` rather than silently falling back | Admin keeps `tesseract` or provisions Python worker | Step 2 |
| Step 3 | `support` feature toggle is `false` | `/support` redirects to `/files` and `/api/inquiries` returns `404` | Support page hidden | Step 1 |

#### Technical details and references

- **Endpoints:** `GET /api/config`, `GET/PUT /api/config/features`, `PUT /api/config/ocr-engine`, `GET/POST/DELETE /api/inquiries`, `POST /api/admin/maintenance/attachment-ocr-sidecars/backfill`.
- **Source pointers:** `record-room-frontend/src/pages/SettingsPage.tsx`, `src/admin/OcrEngineCard.tsx`, `src/pages/SupportPage.tsx`, `dotnet-api/src/RecordRoom.Api/Api/Controllers/ConfigController.cs`, `AdminMaintenanceController.cs`.

#### Demo checks and cleanup

- **Verify:** Inspect `GET /api/config` in browser DevTools to confirm `features`, `settingsEditable`, `demoMode`, and `ocr` match the UI cards.
- **Cleanup:** Restore default feature toggles if demonstrating Zila Panchayat minimal mode (`all off`), and ensure OCR engine returns to `tesseract` if PaddleOCR is not provisioned.

---

## 6. Coverage Matrix and Unresolved Gaps

### Implemented Feature Coverage Matrix

| Module | Feature / Workflow | Scenario IDs | Roles / Actors | Key Operations / Endpoints | Branch Coverage | Impl. Status | Verification Status | Open Gaps / Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Auth & Access** | Web login, session binding, route guards & logout | `DS-001` | All roles, `System` | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `/hubs/recordroom` | Wrong pass, inactive user, `local` vs `http`, cap load error, unauthorized route | Implemented | **Code verified** + **Local runtime** (`tests/services.test.ts`, `tests/signout.test.ts`) | Live JWT/Redis revocation & SQL session tests unverified in this session |
| **Auth & Access** | Mobile OTP, PIN & password recovery APIs | `DS-002` | `Operator`, `Employee`, `System` | `/api/auth/otp/*`, `/api/auth/pin`, `/api/auth/recovery/*` | Dev demo enabled vs Prod disabled, rate limits (`429`), HTTP non-echo | Implemented (API-only) | **Code verified** + **Local runtime** (OTP test) | Intentionally omitted from web `LoginPage.tsx`; live API skipped |
| **Document Register** | File registration, shelf placement & upload recovery | `DS-003` | `Operator`, `Supervisor`, `System` | `POST /api/files/validate`, `POST /api/files`, `POST .../documents` | Barcode on/off, duplicate/full shelf/inactive area, dropped upload recovery | Implemented | **Code verified** + **Local runtime** (`tests/services.test.ts`, `attachment-recovery.test.ts`) | Live SQL `sp_getapplock` concurrency unverified in this session |
| **Document Register** | Registry search, OCR search, palette & details | `DS-004` | All roles (`files.view`, `files.edit`) | `GET /api/files`, `GET /api/files/{id}`, `PUT .../e-office-reference` | Out-of-range page clamp, barcode off, OCR-only match badge, >200 char ref | Implemented | **Code verified** + **Partial local** (OCR search passes; `palette-commands.test.ts` fails 1 `/barcodes` test) | SQL Server FTS `CONTAINS` runtime & rejected/historical search policy open (`BE-06`) |
| **Document Register** | File relocation & guarded deletion | `DS-005` | `Supervisor`, `Admin` | `POST /api/files/{id}/relocate`, `DELETE /api/files/{id}` | Issued block, inactive target chain, child-reference delete block | Implemented | **Code verified** | Relocate capacity check differs from Create (intentional/observed); live API skipped |
| **Documents & OCR** | Versioned PDF upload & durable attachment OCR | `DS-006` | `Operator`, `Supervisor`, `System` | `POST .../documents`, `POST .../ocr/jobs`, `ReextractDocumentOcrJobAsync` | Replay `uploadOperationId`, >48 MiB reject, `local` unsupported, partial/retry OCR | Implemented | **Code verified** + **Local mapping** (`http-*-map.test.ts`, `document-upload.test.ts`) | Hangfire SQL persistence & real Tesseract/Paddle runtime unverified (`BE-01`/`02`/`03`) |
| **Documents & OCR** | Routed PDF reader, in-PDF Find & OCR corrections | `DS-007` | `Employee`, `Operator`, `Supervisor` | `GET .../content`, `GET .../ocr/snapshot`, `PUT .../ocr/{pageNo}` | `409` revision conflict, built-PDF snapshot read-only, preview retry | Implemented | **Code verified** + **Local runtime** (`document-ocr-draft.test.ts`, `page-text-tasks.test.ts`) | Browser keyboard/a11y/PDF Find verification open (`FE-02`/`FE-06`) |
| **Documents & OCR** | PDF & deliverable compression | `DS-008` | `Operator`, `Supervisor`, `System` | `probeCompression` (client), `POST .../compress` | `notWorthIt` warning, output `>=` original reject, `local` vs `http` | Implemented | **Code verified** + **Local runtime** (`compression-levels.test.ts`) | Multi-source/compression memory & SQL runtime open (`BE-12`) |
| **Scan Studio** | Page upload, durable PDF import, reorder & reset | `DS-009` | `Operator`, `Supervisor`, `Admin`, `System` | `POST .../scans`, `PUT .../scans/order`, `POST .../studio-import/jobs`, `replace`/`reset-workspace` | `< 200 DPI` reject, Admin-only `Replace` over `Approved`, active search reorder lock, `409` conflict | Implemented | **Code verified** + **Local runtime** (`studio-order.test.ts`, `studio-reset.test.ts`) | SQL/Hangfire durable import resume & cleanup acceptance open (`BE-03B`) |
| **Scan Studio** | Scan rotate, enhance, compare & page OCR | `DS-010` | `Operator`, `System` | `POST .../rotate`, `.../enhance`, `DELETE .../enhancement`, `POST .../ocr/jobs`, `PUT .../ocr/text` | Immutable `Approved`/`Active` lock, `local` metadata-only vs `http` OpenCV, `409` conflict | Implemented | **Code verified** + **Local runtime** (`studio-ocr-inspector.test.ts`, `services.test.ts`) | Native OpenCV/OCR CER-WER quality baselines open (`BE-05`) |
| **Scan Studio** | Deliverable PDF composition from approved scans | `DS-011` | `Operator`, `System` | `POST /api/files/{fileId}/pdf`, `GET /api/files/{fileId}/pdf` | Zero approved pages block, single-build busy gate, glyph image-only fallback | Implemented | **Code verified** + **Local runtime** (`services.test.ts`) | Multi-node PDF build concurrency & 192 MiB stress acceptance open (`BE-11`/`BE-12`) |
| **Digitization & Custody** | Digitization operator worklist & URL filters | `DS-012` | `Operator`, `Supervisor`, `Employee` | `GET /api/digitization/worklist`, `GET /api/digitization/progress` | Missing `files.view` hides job counts, `local` mode omits durable jobs, `?tab=queue` redirect | Implemented | **Code verified** + **Local runtime** (`worklist-filter.test.ts`) | Live SQL collation & load performance acceptance open (`FE-14`, `BE-13`) |
| **Digitization & Custody** | Grouped per-file scan & deliverable review | `DS-013` | `Supervisor`, `Admin`, `Operator` | `GET .../review-queue`, `POST .../review-set`, `POST .../pdf/{id}/review` | Mandatory rejection note, `409` workspace/deliverable conflict, rework loop | Implemented | **Code verified** (4 `round4.test.ts` + 2 `services.test.ts` local tests fail on revision arg) | Fix stale local test fixtures (`round4.test.ts`/`services.test.ts`); SQL review concurrency acceptance open |
| **Digitization & Custody** | Custody intake, reconcile, partial returns & sign-off | `DS-014` | `Supervisor`, `Admin`, `System` | `POST /api/custody`, `.../reconcile`, `.../return`, `.../sign-off` | Variance badge, over-return block, `RequestId` replay/409, signed-off lock | Implemented | **Code verified** + **Local runtime** (`services.test.ts`, `round3.test.ts`) | Auth-only `GET /api/custody` policy review & SQL concurrency acceptance open (`BE-07`, `BE-08B`) |
| **Issue & Movement** | Single/multi-file issue checkout | `DS-015` | `Operator`, `Supervisor`, `System` | `GET /api/employees/code/{code}`, `POST /api/issues` | Barcode-off exact file-number match, `409` already-issued conflict, `requestId` replay | Implemented | **Code verified** + **Local runtime** (`services.test.ts`, `file-lookup.test.ts`, `http-*-errors.test.ts`) | Multi-connection SQL race verification open (`BE-08`) |
| **Issue & Movement** | Partial/full returns, condition & overdue cron | `DS-016` | `Operator`, `Supervisor`, `System` | `POST /api/issues/{id}/return`, `mark-overdue-receipts` cron | Partial → `Partially returned` → `Returned`, replay-safe lines, cross-receipt block | Implemented | **Code verified** + **Local runtime** (`services.test.ts`) | Live Hangfire cron verification open |
| **Issue & Movement** | Physical movement history | `DS-017` | `Operator`, `Supervisor`, `Employee` | `GET /api/movements/page`, `GET /api/movements/file/{fileId}` | Barcode-off sentence masking, `files.view` scoping on per-file reads | Implemented | **Code verified** + **Local runtime** (`services.test.ts`) | Broad `/api/movements/page` auth-only scope pending policy (`BE-07`) |
| **Record Room & Spatial** | Room → Section → Almirah → Shelf explorer | `DS-018` | `Operator`, `Supervisor`, `Admin` | `GET /api/locations/*`, `GET /api/files/by-shelf/{id}/summary` | `recordRoom=false` redirect & `404` | Implemented | **Code verified** + **Local runtime** (`shelf-file-summary.test.ts`) | Browser responsive/SVG map visual verification open |
| **Record Room & Spatial** | Location hierarchy CRUD & guards | `DS-019` | `Supervisor`, `Admin` | `POST/PUT/DELETE /api/locations/{rooms\|sections\|almirahs\|shelves\|areas}` | Inactive parent block, non-empty child/file block, layout revision bump | Implemented | **Code verified** + **Local runtime** (`services.test.ts`) | Live SQL `LocationHierarchyLock` concurrency open |
| **Record Room & Spatial** | Barcode/QR label builder & scan resolver | `DS-020` | `Operator`, `Supervisor` | `GET /api/barcodes/payload/*`, `POST .../jobs`, `POST .../validate` | Permission-gated print/queue, `barcode=false` 404, **"Mark printed" UI stub** | Implemented (UI stub on Mark printed) | **Code verified** + **Local runtime** (`barcode.test.ts`) | Wire `Mark printed` & `Cancel job` if backend persistence desired; `tests/palette-commands.test.ts` `/barcodes` gate |
| **Record Room & Spatial** | Large-format spatial maps upload & review | `DS-021` | `Operator`, `Supervisor`, `Admin` | `GET/POST/DELETE /api/uploads/maps*` | `maps=false` redirect & `404`, superseding prior `Approved` to `Duplicate` | Implemented | **Code verified** | `UploadsService.MapsAsync` remains unpaged array (`BE-13`) |
| **Governance & Reporting** | 8 operational reports & formula-safe CSV export | `DS-022` | `Employee`, `Operator`, `Supervisor`, `Admin` | `GET /api/reports`, `GET /api/reports/{key}`, `GET .../export` | `barcode=false` column strip, 5,000-row cap & truncation notice, formula prefixing | Implemented | **Code verified** + **Local runtime** (`csv.test.ts`, `services.test.ts`, `features-and-rooms.test.ts`) | Date/scope filters & async full export for >5,000 rows open (`BE-15B`) |
| **Governance & Reporting** | Categorized audit trail, login history & file views | `DS-023` | `Supervisor`, `Admin`, `System` | `GET /api/audit`, `.../login-history`, `.../file-views`, `prune-old-audit` | `audit.fileViews` tab hiding & `403`, 365-day pruning | Implemented | **Code verified** + **Local runtime** (`round4.test.ts`, `round3.test.ts`) | Unify `audit.fileViews`-only sidebar UX edge (`FE-17`) |
| **Governance & Reporting** | Two-phase bulk CSV import | `DS-024` | `Supervisor`, `Admin` | `POST /api/bulk/validate`, `POST /api/bulk/jobs/{id}/commit` | Missing headers, zero accepted rows block, barcode/shelf validation | Implemented (hidden from nav) | **Code verified** + **Local runtime** (`services.test.ts`) | Intentionally unlinked in `AdminLayout.tsx`; direct URL only |
| **Admin & Config** | Users, employees, departments & permission matrix | `DS-025` | `Admin`, `Supervisor`, `System` | `/api/users`, `/api/employees`, `/api/departments`, `PUT /api/permissions/{role}/{perm}` | Last-Admin protection, SignalR `session.revoked`, dept rename cascade, `Admin` immutable | Implemented | **Code verified** + **Local runtime** (`permissions.test.ts`) | Cross-node Redis SignalR eviction unverified at runtime (`BE-07B`) |
| **Admin & Config** | Feature switchboard, OCR engine, Support & backfill | `DS-026` | `Admin`, All Authenticated Users | `/api/config/*`, `/api/inquiries`, `POST /api/admin/maintenance/.../backfill` | `settingsEditable=false` lock, unprovisioned Paddle error, `support=false` 404 | Implemented | **Code verified** + **Local runtime** (`features.test.ts`, `features-and-rooms.test.ts`) | Support `inquiries.remove` not exposed in UI; Paddle worker VPS verification open |

### Excluded, Hidden, Partial & Deferred Items (Do Not Demo as Active Flows)

1. **Deferred Optional Features (`N1–N11`, `docs/GAP-IMPLEMENTATION-STATUS.md`):** Explicitly deferred by owner (`FE-08` cross-record OCR drawer, `FE-09` OCR revision compare/restore, `FE-16` search hit snippet/page preview, `FE-12` cross-session staged Studio draft recovery, `FE-15` user-friendly report summaries, etc.). Do not demonstrate as implemented.
2. **Hidden / Orphan UI Surfaces:**
   - **Overview Dashboard (`/overview`):** Route & sidebar entry commented out in `App.tsx:150` and `Sidebar.tsx:48` (`DashboardPage.tsx` and `GET /api/dashboard/*` remain in codebase).
   - **Bulk Import Navigation Link:** `/admin/bulk-import` works via direct URL (`DS-024`), but its tab is commented out in `AdminLayout.tsx:12-13`.
   - **Media Links (`MediaLinksController` / `service.media`):** API and client adapter exist, but no UI screen invokes them.
   - **Legacy Unrouted Pages:** `IssuePage.tsx` and `ReturnPage.tsx` are superseded by `IssueReturnDeskPage.tsx`.
3. **Known Implementation / Test Discrepancies Observed During Review:**
   - **`BarcodesPage.tsx` "Mark printed" button (`DS-020`):** Shows a toast message only; does not persist `Printed` status to the backend or local store.
   - **Offline Vitest Failures (7 of 288 tests):** `tests/round4.test.ts` (4 failures: `The workspace or page status changed. Reload before deciding.`), `tests/services.test.ts` (2 failures in scan review assertions), and `tests/palette-commands.test.ts` (1 failure asserting `/barcodes` exclusion when feature disabled).
   - **Live API Harness Lag (`dotnet-api/scripts/test-api.ps1`):** Some legacy assertions (`2478450` collectionTotal, `/api/health` detail payload, and omitted revision/requestId preconditions) lag behind v2c hardening commits per `docs/GAP-REPORT-BACKEND.md`.
   - **Unverified Runtime Areas:** Live SQL Server migrations/FTS/concurrency locks, Hangfire SQL Server persistence, native Tesseract/PaddleOCR accuracy benchmarks, multi-node SignalR Redis pub/sub, `dotnet test` (blocked by sandbox NuGet permissions), and interactive browser accessibility/print checks.

---

## 7. Source References & Review Notes

- **Frontend Root:** `record-room-frontend/src/App.tsx`, `src/services/contracts.ts`, `src/services/permissions.ts`, `src/services/permissions-matrix.ts`, `src/services/http/index.ts`, `src/lib/features.ts`, `src/data/mock.ts`, `src/pages/*`, `src/admin/*`, `tests/*`.
- **Backend Root:** `dotnet-api/src/RecordRoom.Api/Program.cs`, `Api/Controllers/*`, `Application/Display.cs`, `Application/Services/*`, `Infrastructure/Auth/*`, `Infrastructure/Data/DatabaseSeeder.cs`, `Infrastructure/Jobs/*`, `Infrastructure/Ocr/*`, `Infrastructure/Storage/*`, `tests/RecordRoom.Api.Tests/*`, `scripts/test-api.ps1`.
- **Project Documentation:** `README.md`, `AGENTS.md`, `docs/OVERVIEW.md`, `docs/PROJECT-AND-OCR.md`, `docs/BARCODE-SWITCH.md`, `docs/GAP-IMPLEMENTATION-STATUS.md`, `docs/GAP-REPORT-BACKEND.md`, `docs/GAP-REPORT-FRONTEND.md`, `docs/MANUAL-TEST-PLAN.md`.
- **Legacy Reference (Read-Only):** `jhs_digitization-og-php-app/`.
