# Useful Findings & Improvement Log (`web/` & `api/`)

Systematic engineering, UX, API, and deployment findings discovered while upgrading and fixing the v2 Fresh DMS application (`/web` and `/api`).

---

## 1. Visual Record Room Hierarchy, Capacity & Delete API Gaps
- **Priority**: `P0`
- **Location**: `/api/Model.cs`, `/api/Physical.cs`, `/api/Setup.cs`, `/api/Reports.cs`, `/web/src/Physical.tsx`
- **Evidence**:
  - `Place` entity only persisted `Name`, `Level`, `State`, `Layout` (`string`) without `Code` or numeric `Capacity`.
  - `GET /api/locations` only returned per-shelf `count`, leaving Rooms (`Level 0`), Sections (`Level 1`), and Almirahs (`Level 2`) at `0` / `—` occupancy.
  - `/api/Physical.cs` had no `PUT /locations/{id}` or `DELETE /locations/{id}` endpoint; `LocationsPage` rendered a flat table instead of rooms, almirah floor maps, and shelf racks.
- **Impact**: Operators could not visualize room floor plans, see approximate shelf/almirah/room capacity utilization, or permanently remove mistakenly created empty locations.
- **Recommended Solution**:
  - Add `Place.Code` and `Place.Capacity` + idempotent DDL in `Setup.Upgrade`.
  - Compute rolled-up `occupied` and `capacity` across Levels `3 → 0` in `GET /locations`.
  - Add `PUT /locations/{id}` and `DELETE /locations/{id}` (guarded by `409 Conflict` when child locations or assigned `Records` exist).
  - Keep structured layout JSON fallback in `/web/src/roomLayout.ts` so visual room maps & occupancy work immediately against the currently deployed VPS binary until `/api` is redeployed.
  - Full specification documented in `/docs/RECORD-ROOM-MISSING-API.md`.
- **Status**: `Fixed` (Frontend & documentation verified; `/api/*.cs` edits complete, compilation blocked in this container due to missing .NET SDK).

---

## 2. Fullscreen Document Viewer Remark Bar Z-Index Overlap
- **Priority**: `P0`
- **Location**: `/web/src/styles.css` (`.warningbar` vs `.expanded`), `/web/src/records.tsx`
- **Evidence**: `.warningbar` used `z-index: 15` and `position: sticky; top: 0;`, while fullscreen viewer `.expanded` had `z-index: 12` (or scrolled underneath `.warningbar`) and fixed `height` on `.reader`, causing the remark banner to overlap and scroll with the fullscreen viewer. Also `RecordPage` placed the latest remark at top full-screen width instead of below header action buttons.
- **Impact**: Users reviewing pages in fullscreen mode saw the sticky warning banner covering the top toolbar and page content.
- **Recommended Solution**:
  - Remove `.warningbar` from `RecordPage`; render the latest remark cleanly below action buttons inside `.header-actions-col` (`.header-remark`) and show all remarks across every transition inside `Timeline`.
  - Set `.expanded { z-index: 28; }` (above `.top` `12` and `.warningbar` `15`, below `.overlay` `30`) with `min-height: 0` flex scrolling on `.expanded .reader` and `.expanded .paper-scroll`.
- **Status**: `Fixed`.

---

## 3. OCR Text Line & Paragraph Break Loss
- **Priority**: `P0`
- **Location**: `/api/ReaderWorker.cs` (`FormatLines` / line ~145), `/web/src/Viewer.tsx`, `/web/src/ocrText.ts`
- **Evidence**: `/api/ReaderWorker.cs` joined every OCR `Word` across the entire page with `' '` (`string.Join(' ', ...)`), collapsing paragraphs, headings, tables, and multi-line forms into one continuous wall of text in `Leaf.Native` and `Leaf.Machine`.
- **Impact**: Verifiers comparing scanned official letters or registers side-by-side against OCR text struggled to locate lines visually.
- **Recommended Solution**:
  - Reconstruct line breaks (`\n`) and paragraph breaks (`\n\n`) directly in `/api/ReaderWorker.cs` using bounding box `y`/height tolerances (`FormatLines`) for all newly indexed pages.
  - Provide deterministic client-side reconstruction (`formatOcrLines` in `/web/src/ocrText.ts`) from existing `boxesJson` word coordinates while keeping token ordering intact so `highlights()` substring matching continues to align 1:1.
- **Status**: `Fixed` (Client reconstruction + backend fix; unit-tested in `web/tests/matches.test.ts`; `.dotnet` build blocked by missing SDK).

---

## 4. Studio Page Preview & Thumbnail Aspect Distortion / Rotation Clipping
- **Priority**: `P1`
- **Location**: `/web/src/Studio.tsx`, `/web/src/PageStrip.tsx`, `/web/src/styles.css`
- **Evidence**:
  - `.stage-image img` enforced `max-width: 52vh`, squeezing tall portrait (`A4`, `Legal`) and `90°`/`270°` rotated scans in a wide, shallow box.
  - `.tile` hard-coded height instead of adapting to the record's paper size (`A4`, `A3`, `Letter`, `A1`, `A2`) and rotation.
- **Impact**: Operators editing rotated or tall legal-size pages experienced squashed previews and clipped thumbnails.
- **Recommended Solution**: Drive CSS `--strip-aspect` dynamically from `paperRatio(sizeCode, turns)`, increase portrait `.stage-image` viewport height to `clamp(560px, 78vh, 960px)`, and apply CSS container-query sizing (`container-type: size`, `100cqh` / `100cqw`) on `.rotated-side` images.
- **Status**: `Fixed`.

---

## 5. Ambiguous Tab Styling & Admin Settings Modal UX Friction
- **Priority**: `P1`
- **Location**: `/web/src/styles.css`, `/web/src/admin/Admin.tsx`, `/web/src/admin/Activities.tsx`, `/web/src/Physical.tsx`
- **Evidence**:
  - `.tabs` rendered bare borderless text buttons with a thin bottom underline, making unselected tabs indistinguishable from plain labels.
  - `Admin.tsx` `Settings` split toggles vs inputs between card switches (with individual `confirm()` prompts) and a giant multi-group modal. `Masters` used a bare `<select>`, and `Import` displayed validation failures as plain `<p>` lines.
- **Impact**: Slower navigation, accidental navigation misses, and cumbersome system configuration workflows.
- **Recommended Solution**: Redesign `.tabs` as a bordered segmented tablist track (`role="tablist"` / `aria-selected`) with raised active tab surfaces; redesign `Settings` as an inline categorized editor with batch dirty tracking and one Save/Reset bar; upgrade `Users`, `Roles`, `Masters`, `Templates`, `Import`, `Employees`, and `Activities`.
- **Status**: `Fixed`.

---

## 6. Cross-Origin Requests (CORS) Against VPS Without Allowed Origins
- **Priority**: `P1`
- **Location**: `/api/Program.cs`, `/web/vite.config.ts`, `/web/src/core.tsx`
- **Evidence**: `https://147.93.155.185:8443/health` returns no `Access-Control-Allow-Origin` header, causing direct browser fetches from external dev origins (e.g., `http://localhost:3000` or AI Studio preview) to fail CORS preflight checks when sending `X-Dms` / `Authorization` headers and `credentials: 'include'`.
- **Impact**: Browser clients hosted on a different origin than `:8443` cannot log in or refresh sessions directly against the VPS without a reverse proxy.
- **Recommended Solution**:
  - In dev (`AI Studio` / Vite): proxy `/api`, `/pulse`, and `/health` through `/web/vite.config.ts` with `changeOrigin: true, cookieDomainRewrite: ''` and keep `apiRequestBase()` relative (`''`).
  - In production: continue serving `/web` and `/api` behind the same origin (nginx on `:8443`), or configure explicit allowed CORS origins if hosting the frontend separately.
- **Status**: `Fixed` (for Vite dev proxy); `Recommended` (if separate cross-origin production hosting is ever desired).

---

## 7. Build & Runtime Environment Notes (`.NET 10` SDK Missing in Container)
- **Priority**: `P2`
- **Location**: `/api/*.cs`, Container runtime
- **Evidence**: `which dotnet` returned no `.NET` binary in the Linux container environment.
- **Impact**: Backend C# changes in `/api/{Model,Setup,Physical,Reports,ReaderWorker}.cs` could not be compiled or verified via `dotnet build` / `dotnet test` inside this container, and the remote VPS (`147.93.155.185:8443`) continues running its prior compiled binary until redeployed via `deploy-v2.ps1`.
- **Recommended Solution**: Run `dotnet build api/Dms.csproj && dotnet test api/tests/Dms.Api.Tests.csproj` on the target .NET 10 host/VPS before deploying, and apply `Setup.Upgrade` (`--upgrade`) on SQL Server so `dbo.Places.Capacity` and `dbo.Places.Code` are provisioned.
- **Status**: `Blocked` (in this container; ready for .NET 10 host verification).

---

## 8. Additional Architecture & Reliability Observations
- **Delete Behavior vs Soft-Delete Retention (`/api/Physical.cs`)**: `Entry.Shelf` uses `DeleteBehavior.NoAction` to `dbo.Places`. Soft-deleted records awaiting retention purge (`RetentionDays`) still hold FK references to `Shelf`, which is why `DELETE /locations/{id}` correctly checks `!await w.Db.Records.AnyAsync(r => r.Shelf == id)` (including soft-deleted rows) before calling `w.Db.Remove(p)`.
  - **Status**: `Fixed` (enforced in `DELETE /locations/{id}`).
- **Physical Reports Bilingual Labels (`/web/src/Desk.tsx`)**: Report dropdown labels for `movements`, `issues`, `returns`, `overdue`, `occupancy` were raw lowercase keys instead of localized `t(en, hi)` labels.
  - **Status**: `Fixed`.
- **Recommendation — `DELETE /locations/{id}` Integration Test Coverage (`/api/tests/`)**: Add an API integration test covering `POST /locations` → `PUT /locations/{id}` → `409 Conflict` when occupied → `DELETE /locations/{id}` once vacated.
  - **Status**: `Recommended`.
