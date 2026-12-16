# Task Execution Instructions

## 1. Track tasks

Before starting, create `TASK_TRACKER.tmp.md` in the working directory or an accessible temporary workspace. Resume an existing tracker for the same task. Never overwrite an unrelated tracker.

Copy these instructions to the top of the tracker.

- List all tasks, requirements, constraints, priorities, dependencies and acceptance criteria.
- Assign task IDs and statuses: `Pending`, `In progress`, `Completed`, `Blocked`, `Verified`.
- Include implementation, review, testing, documentation and verification tasks as applicable.
- Update the tracker immediately after each task, status change or discovery. Record changes, affected files, test results and blockers.
- Read the tracker before each new task, after interruptions, context resets and agent handoffs.
- Use a shared tracker when working with multiple agents.

## 2. Execute tasks

- Inspect relevant code, documentation, dependencies, instructions and existing issues before making changes.
- Preserve user changes and agreed requirements. Distinguish existing failures from new regressions.
- Work in priority and dependency order. Complete, check and record each task before starting the next.
- Add newly discovered required tasks to the tracker and execute them.
- Continue until all in-scope tasks are verified or genuinely blocked.
- Document blockers, attempt safe alternatives and continue independent tasks. Ask questions only when necessary.
- Fix in-scope issues. Report unrelated improvements instead of expanding scope without approval.
- Avoid unauthorized destructive actions, breaking changes, permission bypasses and secret exposure.
- Follow project-specific instructions. Keep CI opt-in unless explicitly requested otherwise.

## 3. Record useful findings

Create or update `USEFUL_FINDINGS.md` whenever meaningful issues, risks or improvements are discovered, including:

- Missing core features and workflow improvements.
- UI/UX, accessibility, API, database and architecture improvements.
- Bugs, security, privacy and data integrity issues.
- Performance, scalability, reliability, maintainability and compatibility concerns.
- Missing tests, documentation, backups, monitoring and deployment safeguards.

For each finding, record priority, location, evidence, impact, recommended solution and status (`Fixed`, `Recommended`, `Blocked`).

---

# Project Task Tracker (v2 `web/` & `api/`)

## Scope & Constraints
- **Active codebases**: `/web` (React 19 + TS + Vite 7 + Tailwind v4) and `/api` (ASP.NET Core 10 + EF Core + SQL Server).
- **Read-only references**: `/record-room-frontend` and `/jhs_digitization-og-php-app` (never edit legacy reference app).
- **VPS Target**: Web `https://147.93.155.185:8443/`, API `https://147.93.155.185:8443/api`, Health `https://147.93.155.185:8443/health`.
- **AI Studio Runtime**: Port `3000`, `0.0.0.0`, Vite proxy for `/api`, `/pulse`, `/health` to avoid CORS blocks from AI Studio preview origin.
- **Design**: Preserve light/dark themes, bilingual `t(en, hi)` parity, RBAC gating (`can(...)`), tabular numbers, and `docs/skills/design.md` aesthetics.

## Tasks

| ID | Priority | Task | Dependencies | Acceptance Criteria | Status | Notes / Files |
|----|----------|------|--------------|---------------------|--------|---------------|
| T1 | P0 | Inspect remaining `web/` & `api/` files, check `dotnet` SDK & `git status` | None | All relevant source files inspected and toolchain status known | Completed | `dotnet` not installed in container; inspected `Capture.tsx`, `upload.tsx`, `ReaderWorker.cs`, `Studio.cs`, `Documents.cs`, `Program.cs`, `Setup.cs`; found OCR space-joining root cause & VPS no-CORS header |
| T2 | P0 | Configure `/web` to build & run in AI Studio on port 3000 wired to VPS (`https://147.93.155.185:8443`) | T1 | Root `package.json`, `metadata.json`, `web/package.json`, `web/vite.config.ts`, `web/index.html`, and `web/src/core.tsx` serve `/web` on `0.0.0.0:3000` with working `/api`, `/pulse`, `/health` proxy & clean VPS selector | Completed | Verified `typecheck`, `lint`, `vitest`, `build`, HTTP 200 on `:3000` and `/health` proxied to VPS 200 OK |
| T3 | P0 | Fix 1: Inline last remark under header action buttons + full step-by-step remarks history on Record Detail | T2 | Remove sticky top `.warningbar` from `RecordPage`; render latest remark card directly below header buttons; ensure `Verification & history` displays all remarks across every step/revision | Verified | Added `belowActions` on `Header`, `.header-remark`, enhanced `Timeline` with `before -> after` and `.timeline-remark` |
| T4 | P0 | Fix 2: Redesign Reports page status summary as top cards | T2 | Replace cramped `.badge` row with structured summary cards on top showing status, `count / unique`, and pages with `tabular-nums` | Verified | Updated `Reports` in `web/src/Desk.tsx` + `.report-summary` / `.report-stat` in `styles.css` |
| T5 | P0 | Feature 2: App-wide clear interactive Tabs UI | T2 | Redesign `.tabs` & tab states in `styles.css` (and markup audit) so all tabs across Admin, Activities, Physical, Records, Viewer clearly look like tabs with unmistakable active tab state | Verified | Redesigned `.tabs` track + raised active tab indicator and added ARIA `tablist`/`tab` roles across app |
| T6 | P0 | Feature 3: Fix Records preview fullscreen remark overlap & preserve OCR line breaks | T2, T3 | In fullscreen `.expanded`, no sticky remark overlays viewer; OCR text preserves line breaks matching original page layout (reconstruct from word boxes if needed + fix CSS/backend OCR extraction) | Verified | Fixed `.expanded` z-index (`28`), created `ocrText.ts` + Vitest tests, updated `Viewer.tsx` + `ReaderWorker.cs` (`ReaderWorker.cs` `.dotnet` compile pending SDK) |
| T7 | P1 | Feature 4: Fix Edit Pages (`Studio.tsx`) & thumbnail aspect-ratio/height fit by paper size | T2 | Preview stage dynamically adapts height & aspect ratio to document paper size (`A4`, `A3`, `Legal`, `Letter`, etc.) and rotation; tall portrait pages fit comfortably; thumbnails match document proportions | Verified | Paper-size aspect ratio & CSS container-query rotation fit in `Studio.tsx`, `PageStrip.tsx`, `styles.css` |
| T8 | P0 | Feature 1: Visual Record Room UI + Add/Edit/Delete + Capacity/Occupancy + `/api` & Missing API Spec MD | T2, T5 | Visual Room cards, Section/Almirah Room Map, Shelf Rack elevation view with clickable files, approximate total capacity & live occupancy %, Add/Edit/Delete at all 4 levels; update `/api` (`Place.Capacity`, `DELETE /locations/{id}`, hierarchy capacity stats) + create `docs/RECORD-ROOM-MISSING-API.md` | Completed | Added `roomLayout.ts` + Vitest tests (`3/3`), redesigned `Physical.tsx`, updated `api/{Model,Setup,Physical,Reports}.cs`, created `docs/RECORD-ROOM-MISSING-API.md` (`.dotnet` build blocked: no SDK in container) |
| T9 | P1 | Feature 5: Redesign Settings & all Administration tabs + polish UI across all pages | T2, T5 | Redesigned Settings (grouped sections, rich toggles, clean editing) & all Admin tabs (`Users`, `Roles & permissions`, `Masters`, `Templates`, `Bulk import`, `Audit log`, `Employees`); cohesive UX polish on Overview, Search, Batches, e-Office, Capture | Verified | Redesigned `Admin.tsx` (inline grouped Settings editor, role matrix group select, master tabs, live template field preview, guided bulk import) + polished `Activities.tsx`, `Desk.tsx`, `main.tsx`, `styles.css` |
| T10 | P1 | Audit codebase & document findings in `USEFUL_FINDINGS.md` | T1-T9 | Comprehensive `USEFUL_FINDINGS.md` with priority, location, evidence, impact, solution, and status (`Fixed`, `Recommended`, `Blocked`) | Verified | Created `/USEFUL_FINDINGS.md` |
| T11 | P0 | Full build, lint, typecheck, test, API check & live browser/HTTP verification | T2-T10 | `compile_applet`, `lint_applet`, `typecheck`, `vitest`, port 3000 runtime verification, and `.NET` verification (or document exact blocker if SDK missing) | Verified | Frontend `compile_applet` (tsc+vite), `lint_applet` (eslint), `vitest` (7/7), HTTP 200 on `:3000` (`/` & `/health` proxy) verified; `dotnet build`/`test` blocked (no .NET SDK in container) |
| T12 | P0 | Fix Edit Pages (`Studio.tsx` & `PageStrip.tsx`) dynamic page-size preview height & compact thumbnails | T7 | Stage height & width follow actual paper/natural aspect ratio cleanly without extra dead margins; top thumbnail strip height reduced (~68px tiles) | Verified | Wrapped preview in `.stage-well`, sized `.stage-image` via `--page-ratio` & viewport height, reduced `.tile` height to `68px` |
| T13 | P1 | Add Topbar account dropdown & Sidebar My Account expandable submenu (Change password + Sign out) | T2 | Clicking Topbar name/role opens popover menu with Change password & Sign out; Sidebar My account expands submenu with Change password & Sign out | Verified | Implemented in `web/src/main.tsx` + `web/src/styles.css` |
| T14 | P0 | Compact pastel cards across all pages (`Overview`, `Reports`, `Delivery`, `Physical`, `Admin`) | T4, T8, T9 | Reduced card height/padding and pastel status/category color coding across all metric and summary cards | Verified | Added `.pastel.*` classes and reduced `.metric`, `.report-stat`, `.admin-mini-card`, `.rr-room-card`, `.rr-section-card` padding & heights |
| T15 | P1 | Enhance `Overview` dashboard with feature-aware operational cards (`flags.*` & `can(...)`) | T14 | Dashboard shows Physical room occupancy/receipts, e-Office queue breakdown, A0 Maps count, active batch progress, and OCR queue based on enabled features & grants | Verified | Added feature- & grant-gated reads and module insight tiles in `Overview` (`web/src/main.tsx`) |
| T16 | P0 | Interactive sort/filter header dropdowns across ALL `DataTable` tables | T2 | Every table header is clickable to sort A-Z / Z-A, filter by text or distinct values, with active filter chips & explicit numeric/date `sortValue` keys | Verified | Added Radix header popovers + active chip bar in `core.tsx` and explicit `sortValue` across all tables |
| T17 | P1 | Consistent Hide/Show top filters & sorts toggle across all list/report/audit/admin pages | T16 | Every page with top filter/sort controls lets users collapse/expand the filter bar cleanly | Verified | Added Hide/Show toggles on `Register`, `Deleted`, `Batches`, `Delivery`, `Reports`, `Locations`, `Receipts`, `Activities`, and `Users` |
| T18 | P1 | Settings page 2-column category layout (no category filter tabs) | T9 | Admin Settings removes category filter tabs and renders all category cards in a balanced 2-column layout (`grid2`) | Verified | Updated `Settings` in `web/src/admin/Admin.tsx` & `.settings-grid` in `styles.css` |
| T19 | P0 | Theme overhaul: Default `light`, new Light Blue theme (`blue`), ChatGPT/Gemini grayish `dark` theme, plus Login top icon-only API Settings modal | T2 | Default theme is `light`; Light Blue (`blue`) theme works in light mode; Dark theme uses neutral ChatGPT/Gemini dark grays; Login API endpoint switcher moves behind topbar Settings icon button | Verified | Updated `web/src/main.tsx` and `[data-theme='blue']` / `[data-theme='dark']` in `styles.css` |
| T20 | P0 | Re-verify build, typecheck, lint, tests, and live `:3000` preview after follow-up changes | T12-T19 | `typecheck`, `vitest`, `compile_applet` + `lint_applet`, `restart_dev_server`, and live HTTP checks pass | Verified | Passed `typecheck`, `vitest` (7/7), `compile_applet`, `lint_applet`, `restart_dev_server`, and HTTP 200 on `/` & `/health` |

