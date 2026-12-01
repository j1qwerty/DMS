# DMS v2c frontend gap report

Review date: 2026-12-01. Baseline: `0ef29d96313e7897f6bfe86513c31942db5c8a9b` (v2c). Companion: [Backend gap report](GAP-REPORT-BACKEND.md).

## 1. Owner review, proposed features and where to start

**Implementation instruction:** Read both reports before editing. Fixes and the requested viewer/Studio/OCR redesign are in scope. For every item marked NEW, first present all NEW items from both reports together to the owner, with purpose, cost and dependencies; ask which to implement. Do not implement NEW items without approval. A proposal may already exist in part: verify before adding. Do not revive intentionally hidden screens or expand government workflow without approval. These reports do not authorize application changes themselves.

| Proposed feature | Why useful | Recommendation |
|---|---|---|
| N1 OCR activity drawer (FE-08 / BE-01) | See active jobs across records, reopen job after navigation; avoids repeatedly opening files | Useful for digitization operators; inline progress is required, global drawer is optional |
| N2 OCR review/diff and restore (FE-09 / BE-04) | Prevent machine reruns from destroying corrected Hindi/English text; trace corrections | Recommend; approve retention and who can restore |
| N3 Search matches with source/page/snippets (FE-16 / BE-06) | Operators can go straight to a matching page instead of opening entire PDFs | Recommend after indexing works |
| N4 Studio draft conflict/resume UI (FE-12 / BE-09) | Two desks editing one record can lose order or staged work | Recommend shared revision protection first; lease/resume UX optional |
| N5 OCR quality review queue (FE-15 / BE-05) | Blank/failed/suspicious pages are visible instead of being treated as complete | Recommend after benchmark; no fabricated confidence |
| N6 Saved search filters/bookmarks (FE-18) | Repeated departmental lookups | Optional; low priority |
| N7 Unified operational jobs / recovery page (FE-22 / BE-17) | Retry failed imports and builds without asking IT | Recommend if operators need it; role restricted |
| N8 Archival delivery and retention controls (FE-25 / BE-14) | Verifiable handover, checksum manifest, PDF/A validation if contracted | Conditional on contract, records retention rules and license |
| N9 Bilingual interface (FE-26) | Hindi-speaking clerks can navigate without knowing English UI labels | Useful if department wants it; not the same as Hindi OCR |

**Start here:** FE-01 baseline + BE-00; then BE-01/02/03 and FE-02/03/04 (in parallel with agreed contract). BE-07/08 security and issue safety are release gates. Next FE-05/06/07/10/11/12 + BE-09/10/11. Then search FE-16/17 + BE-06, worklist/review, physical desk and admin. Do not spend the first sprint on dashboard decoration or new dependencies.

Priority: P0 release/data integrity/security; P1 core workflow; P2 operational quality; P3 optional. Evidence labels: OBS = directly observed in baseline source; REQ = owner's requested behavior; CHECK = plausible risk/coverage item, reproduce before changing; NEW = optional feature approval required. IDs stable; checkboxes mean not implemented. Each task should be a small commit. If a CHECK already passes, add proof and mark verified instead of rewriting. No runtime or visual browser testing was performed for this report; do not treat suggested layout as a screenshot audit.

## 2. Product and flow

DMS is primary (register, documents, OCR, search, review); physical Record Room is a switchable secondary section. The README target is approximately 2.5 million records; benchmark actual department data, not the demo's 14 records. React 19, Vite, TS, pnpm; HTTP and local adapters share an async service contract. SQL Server and .NET are the production source of truth. Keep blue theme/dark mode and compact government UI. Preserve feature flags, current role matrix, stable IDs and barcode behavior. Read AGENTS.md, docs/PROJECT-AND-OCR.md, FINAL-SCOPE.md and docs/skills/design.md. Existing dashboard is intentionally hidden in App.tsx; do not re-enable.

Target operator paths:
- Register -> create metadata -> upload original PDF/image -> show per-file upload outcome -> see stored version -> OCR/import status -> open reader or Studio -> review -> build -> approve -> searchable accepted version.
- Find record -> Details / Document / OCR / Studio -> select exact source/version/page -> read and search -> rerun current source -> see inline progress -> updated saved text -> correct if permitted -> reopen same page.
- Studio -> import/append or explicitly replace workspace -> inspect thumbnails -> reorder/rotate/enhance -> compare original -> OCR -> review pages -> build PDF -> review deliverable -> preserve source.
- Physical desk (if enabled) -> exact barcode -> confirm available file/borrower -> issue receipt -> partial/full return -> movement/audit. Custody intake -> reconcile -> outbound return -> sign-off.
- Admin -> roles/permissions and flags -> locations/departments/users -> import preview/commit -> reports and audit.

## 3. Shared implementation rules

Paths below relative to record-room-frontend unless otherwise noted. Prefer existing UI primitives (Button, Modal, Field, EmptyState, Flash, Pagination), tokens in styles/global.css, existing async service seam. Never import local store directly for live data. Change contracts.ts, services/http/{index,map,client}.ts and services/impl counterparts together with backend DTO changes; do not use any. Avoid duplicate business rules in components. Keep old endpoints working during migration. Use actual source-qualified IDs (document vs derivative vs scan), not filename, page display number, or array index. Do not mark a job completed on HTTP enqueue acknowledgement. No external OCR upload. Avoid logging record text, filenames containing confidential data, or credentials in telemetry. Each task: read exact file, reproduce with fixture, implement minimal behavior, add tests, record result in report and commit. Run pnpm format:check, lint, typecheck, test, build; run live contract and browser tests as noted. No npm. Feature addition requires owner approval.

## 4. P0/P1 reader, OCR and Studio (first delivery)

### [ ] FE-01 P0 baseline and reproducible browser tests (CHECK)
Files: package.json, vitest.config.ts, tests/, src/App.tsx, .github/workflows/ci.yml (root). Existing node Vitest and contract suites; root CI does lint/typecheck/test/build, no browser run or live API setup. Capture current UI at 1440x900, 1280x720, 768 and 390 widths in light/dark using synthetic Hindi/English multipage PDFs, image, empty file, failed OCR, two versions, long A0 record. Add small browser suite with mocked HTTP and separate real API smoke path. Test roles with explicit grant/revoke, never mock authorization as success in live smoke. Baseline acceptance: reproducible fixture and screenshots; tests cover register, reader page switch, OCR status, Studio import/build, review and physical issue/return. Record current failures; keep fixtures anonymized. Dependency: BE-00/18.

### [ ] FE-02 P1 unified document workspace layout (REQ, OBS)
Files: pages/FileDetailPage.tsx (~1246 lines), components/files/{PageOcrViewer,PdfDocumentViewer,DocumentViewer,DocumentVersionRail,PageStepper,PageImageViewer}.tsx, hooks/useReaderWidth.ts, App.tsx. FileViewerPage.tsx is only a small wrapper; check real route before edits. Several readers implement separate controls. Design one shared ReaderShell + toolbar with slots, not a new giant component. Keep File detail metadata separate from reading. Desktop: sticky record header (back, record number/subject, source/version/status), single toolbar (page x/y, previous/next, zoom, fit, search, download), center large document with independent scroll, collapsible right panel with tabs Text / Versions / Activity; narrow optional thumbnail rail. Text is not a tiny modal. Do not shrink document to make room for duplicate controls. On mobile use full-width preview and toggle text/version panel; avoid min-height 700/880px from DocumentViewer fill mode. Keep dark theme, no gradients or decorative cards in editor. Provide keyboard-accessible toggles, 44px touch targets where feasible.
Acceptance: opening Document, OCR and full-page route shows same controls and preserves source/page on back/forward; no horizontal overflow at 390px; 1280x720 can navigate without scrolling entire page; version and page IDs remain stable; role/feature gates unchanged. Use fixture screenshots and browser tests. Dependency FE-01; FE-03/04 integrate.

### [ ] FE-03 P0 attachment OCR progress and live saved text (REQ, OBS)
PageOcrViewer.tsx lines 115–132, 236–250: rerun sets queuing, calls rerunDocumentOcr then toast and resets; contract returns Result<true>. Text map refetches on digitization channel but no persistent status, no page progress or failure. Implement reusable useOcrJob and OcrProgressPanel keyed by fileId + source kind + sourceId + jobId, using BE-01 status contract. Start: show queued immediately after accepted; display actual completed/total pages, stage, engine and current page if supplied. If unknown, show indeterminate with label, not guessed percentages. For each persisted page event refetch affected page/revision; display new text as soon as it is saved, with old text visible until then. Completion refetch status and map; failure/partial/empty distinguish, with retry only when allowed. Disable duplicate submissions and show already running. On reconnect/reload query persisted status; poll only active job when offline, with backoff and cleanup. Keep old job events from overwriting new source; do not replace unsaved correction.
Acceptance: rerun 8 pages, see 0/8 then actual increments, selected page text updates without refresh, navigate elsewhere and return, reconnect, fail halfway, retry, switch source mid-job; all states clear. Local adapter simulates deterministic job steps for tests, HTTP uses real state. Dependency BE-01/02/03.

### [ ] FE-04 P1 unify Studio/workspace OCR with attachment OCR (REQ, OBS)
OcrPanel.tsx WorkspacePage.rerun, ScanStudioPage.tsx lightboxOcr around 605, PageOcrViewer. Workspace currently awaits runOcr while attachment queues. Adapt same progress panel to page-scoped jobs; no blocking whole workspace when a single page runs. Show current scan source original/processed, engine, last result/time when available, page review state separately from OCR state. Button labeled Re-run page OCR vs Re-run document OCR. For built PDF show immutable embedded text and explain rerun/correction applies to source, not silently modifies build. Keep edit/copy actions where permitted. Acceptance: page rerun visible in Studio and OCR view, other pages remain navigable, updated text displayed in same panel; failure keeps last text; no changes to built version. Depends BE-01/03/04.

### [ ] FE-05 P0 correction and version race safety (OBS/CHECK)
PageOcrViewer around 202–234 uses currentPage at save, savedText trim/fallback treats intentionally empty as absent; OcrPanel uses confirmed local override. Make editing state capture immutable target key + page + revision; dirty change prompt for version/page navigation and close; stale revision conflict shows Reload / Copy my draft, never overwrite silently. Use map key presence instead of truthiness (empty correction must not show embedded text). Separate machine, corrected, embedded and absent provenance using contract. Keep readable Devanagari, Unicode NFC search only, no destructive normalization of stored text. Acceptance: deliberate empty correction survives reload; simultaneous edits conflict; active OCR does not overwrite draft; copy all respects source/order and empty corrections. Depends BE-03/04.

### [ ] FE-06 P1 reader search and download performance (OBS/CHECK)
PageOcrViewer runSearch and copyAll iterate pages and PDF text extraction, DocumentViewer loads entire blob, PdfDocumentViewer separate search. Add cancellation request ID for copy/search, progressive search hit count, result click jumps to matching page with accessible highlight/snippet; distinguish embedded/OCR. Limit text cache by document; revoke URLs once and cancel abandoned network work where client supports signal. Do not claim browser streaming while using full Blob; benchmark large PDF before range redesign (BE-12). Provide retry on load errors, password-protected/unreadable message and download only if allowed. Acceptance: rapid search and version switch cannot show old hits; 100+ page synthetic PDF does not block typing; memory returns near baseline after close.

### [ ] FE-07 P1 version rail and actions (CHECK/REQ)
DocumentVersionRail.tsx, lib/document.ts, FileDetailPage, DocumentUploadActions, CompressModal, FileRowActions. Group original uploaded, built, approved/pending/rejected and compressed copies; show original size and compression actual savings, source lineage, review note, uploader/date/page count. Select newest accepted according to explicit existing rule; pending is never default accepted. A menu contains version-specific actions with destructive confirm showing exact filename/version. Disable while conflicting action, keep selected version after refresh, fallback explicit if deleted. Compression preview actual sample not promise full savings. Acceptance: overlapping IDs across types do not target wrong record; approved source remains selectable after compress; failed delete retains selection; upload progress/result explicit.

### [ ] FE-08 P2 NEW cross-record OCR activity drawer
Depends FE-03/04 and BE-01. Add optional topbar job button with count scoped to permitted jobs, expandable compact list (record, source, stage, progress, last error), reopen exact reader, dismiss completed locally; do not allow other users' confidential text via events. No duplicate separate jobs store. Test refresh, multi-tab, permission loss; global list paginated. Inline progress remains required without approval of drawer.

### [ ] FE-09 P2 NEW compare OCR corrections and history
Depends BE-04. Side-by-side previous saved vs candidate, per-page diff (Unicode-safe), copy/accept/keep original, restore with reason if permitted. No default accept over manual edits. Avoid showing OCR text in global notifications. Acceptance: Hindi diacritics preserved; history reflects actor, source, engine, time; rejected candidate not searchable by default.

### [ ] FE-10 P1 split ScanStudioPage into focused workspace (OBS/REQ)
ScanStudioPage.tsx ~1594 lines mixes reload, preview cache, import, draft, compare, delete, build and forms. Extract StudioHeader, StudioPageRail, StudioCanvas, StudioInspector, StudioJobStrip, StudioBuildDialog and useStudioWorkspace/useStudioActions incrementally (one extraction commit at a time, no behavior rewrite). Desktop layout: compact title/file link and unsaved state, left virtual thumbnail rail showing composition order and review badge, center full page pan/zoom/original-processed toggle, right contextual inspector tabs Enhance / OCR / Info. Actions grouped Add/import, Reorder, Rotate, Enhance, Review/build. Build button summarizes blockers; hide advanced operations behind labeled menu. Mobile rail collapses; no drag-only controls (move up/down). Acceptance: 1, 10, 150 pages; keyboard reorder; no global scroll jank; page selection stable across reorder and refresh; UI follows FE-02 toolbar style.

### [ ] FE-11 P1 import/add/replace/build clarity (OBS/CHECK)
ScanStudioPage addPages/unpackVersionIntoStudio/executeBuildPdf; NewFilePage submit (lines 285–365) creates record then uploads documents separately and image row then blob. Separate upload, import, recognition, review and build stages, with per-file success/failure, resumable retry without creating duplicate records. Show pending PDF import even before page rows exist. Confirm append vs replace with counts and approved-page restriction; preserve original source and current workspace on failure. Build preflight displays missing images, processing/rejected status and actual output order; use server truth not heuristic. Acceptance: partial upload retry only failed item; refresh during PDF import; replace conflict doesn't discard current pages; build invalid set shows precise reason. Depends BE-02/09/10/11.

### [ ] FE-12 P1 studio cache, draft and conflict (OBS/CHECK; N4 optional)
ScanStudioPage lines 207–235 subscribes only document.ocr.processed and polls every 3s during processing; lib/studioDraft.ts local draft metadata. Audit cache key includes source content revision, enhancement and scan ID; abort obsolete thumbnail work, cap concurrency and virtualize visible thumbnails. Use entity-scoped query invalidation (FE-19), preserve selection and draft, show refresh without full-grid loading. Required: handle BE-09 stale revision conflict, reload and explicit reapply; never overwrite other desk changes. NEW optional resume/lease banner shows owner and expiry without blocking authorized recovery. Acceptance two sessions reorder/replace, no lost update; no stale preview after rotate/revert; bounded network and URL lifecycle.

### [ ] FE-13 P1 review workspace flow (CHECK)
ReviewPage, ReviewFilePage, FilePagesPreview, lib/reviewGroup. Show pending vs processed vs rejected vs duplicate; group per file with counts and real version/source. Page review and PDF approval separate; select all only current eligible set, show affected count, reason required for reject if API requires, preserve unselected pages. Compare changed pages only and navigate to Studio selected page. Acceptance: mixed statuses, partial review, concurrent refresh, unauthorized approve, no misleading success on partial failures. Depends BE-09/11.

### [ ] FE-14 P1 worklist pagination and feedback (OBS)
DigitizationPage Worklist uses service.digitization.progress({search}) returning array and derives processing from pagesProcessing+importsPending. Add server paging/filter/sort with count across full query; show per-stage status incl. error and retry, no fake counts. Distinguish no records/no matches/error; debounce filter. Acceptance: hundreds of worklist entries and failed import; filter changes reset page; new event updates row without scrolling away. Depends BE-13.

### [ ] FE-15 P2 NEW OCR quality queue
Use BE-05 benchmark signals: blank with nonblank image, engine error, manually flagged mismatch, suspicious Hindi/English recognition only if measured. Provide queue filter + open source/page + resolve/retry/mark acceptable; do not invent confidence score or discard ticks automatically. Acceptance: errors and valid blank pages distinct, reviewer can resolve with reason.

## 5. P1 register, search and everyday operations

### [ ] FE-16 P1 search completeness (OBS; N3 optional)
SearchPage.tsx queries fixed pageSize 50; FilesPage uses paged service. Ensure search includes standalone attachment OCR from BE-06 and stable server pagination, consistent query in URL; no client filtering of only first page. Required: results include matched file, accessible open record and no misleading result total. NEW: source/page/snippet matches returned by API with click-to-page; sanitize text as text nodes (no innerHTML); no inaccessible versions. Test Hindi, English, mixed phrase, e-office reference, barcode, 51+ results, no match/error and changing filters mid-request.

### [ ] FE-17 P1 consolidate registry navigation and table feedback (CHECK)
FilesPage.tsx ~923 lines, SearchPage, Topbar, CommandPalette, FileRowActions. Keep columns, saved preference, pagination and sort stable when using back navigation. Use one filter schema and deep links; mobile row overflow menu, explicit file subject and status, location hidden when feature off. Distinguish initial load vs stale refresh; keep rows only for same query while refreshing; skeleton on changed filter. Ensure bulk actions scope selected IDs rather than all results. Acceptance: search from topbar then back, filter, sort, select across paging, no stale row action after changing query; all actions capability-gated.

### [ ] FE-18 P3 NEW saved searches
After FE-17, optional named saved filters per user (local preference if approved, server sync only if requested); never persist OCR queries on shared terminals without policy. Clear on sign-out where appropriate. Test incompatible filter versions.

### [ ] FE-19 P0 shared query/realtime reliability (OBS)
hooks/useService.ts lines 47–152 subscribes to every emitted event after channel join, regardless of selected channel/entity; returns old state.data across changed deps and errors. Separate query identity from refresh nonce, retain data only on same identity, filter events by channel/entity, coalesce bursts, refresh on reconnect, abort supported HTTP requests. Keep generation guards and no synchronous setState effect rule. Audit realtime.ts join/subscribe lifecycle, use shared reference counts or one stable connection; don't reintroduce documented refresh loop. Test old record never appears under new route, unrelated events don't refetch, focus/reconnect updates once, one connection per tab; local mode still works. Coordinate BE-07.

### [ ] FE-20 P1 physical record desk and custody (CHECK)
IssueReturnDeskPage, IssuePage, ReturnPage, MovementPage, CustodyPage, ScanPage, BarcodesPage, RoomDetailPage. Issue desk line 322 falls back to first fuzzy search result; verify scanned code exact identity before adding, never auto-select ambiguous search. Confirm borrower, file count, due date and all files availability before submit; show receipt ID and partial return remaining lines. Handle duplicate scans and 409 conflict with clear refresh. Custody list fixed 50, add paging with backend; intake/reconcile/return/sign-off with outstanding counts and disabled invalid transitions. Respect recordRoom switch. Acceptance: two operators issue same file, partial return then final, wrong barcode, disabled location, mixed custody counts, feature disabled deep link; no fake success.

### [ ] FE-21 P1 locations, maps and record registration (CHECK)
RoomsPage/RoomDetailPage, NewFilePage, admin/LocationsPage, MapsPage, RoomMap/ShelfView. Preserve room→section→almirah→shelf hierarchy, disabled ancestor rules and location display; lazy search shelf paths if expensive; map/A0 vs file type visible; provide file/map attachment validation and location movement history. Avoid fetching registry solely to guess next identifier (server owns). Test empty locations, occupied shelf, inactive parent, move concurrent, file created without attachments, failed upload and exact record retry. Backend BE-08/13.

## 6. P2 admin, operations, UI consistency

### [ ] FE-22 P2 admin and NEW operational jobs view
AdminLayout, UsersPage, EmployeesPage, DepartmentsPage, LocationsPage, BulkImportPage, MapsPage, AuditPage, SettingsPage, OcrEngineCard. Verify permission/feature visibility and runtime updates; avoid local default grants while matrix loading. OCR engine card should show selected vs available engine, language/model/health, meaningful unavailable reason and future jobs only switch; preserve both engines. Bulk import preview row errors, duplicate policy, commit result counts, repeat-click protection. Audit filters dates/actor/entity, paged results, show truncated report limits. NEW optional role-restricted jobs view depends BE-17; retry only failed job, confirmation for cancellation. Acceptance: low privilege direct route, revoked permissions, two role edits, broken engine health, bulk import partial failure and retry, audit paging.

### [ ] FE-23 P1 reports and support (OBS/CHECK)
ReportsPage builds full report then pages it in UI; backend caps some reports at 5000. Show applied filters, row total vs truncated count and export scope; disable download until authorized response; explicit date range and IST display with timezone; escape CSV formulas on backend and local export. Support inquiries/media existing features only; no unrequested admin contact panel per AGENTS. Test 5001 rows, denied export, failed report and formula-like input. BE-13/15.

### [ ] FE-24 P2 accessibility and design system pass (CHECK)
components/ui/{Modal,ConfirmDialog,Button,Field,Flash,Toasts,Pagination}, layouts/{AppShell,Sidebar,Topbar,MobileTabBar,RouteGuards}, styles/global.css. Audit focus trap/restore, Escape, keyboard shortcuts ignored in input/contenteditable, accessible icon labels and live regions, contrast incl dark, reduced motion, sticky panels without nested scroll traps, consistent empty/error/loading and destructive actions. Fix existing components before page overrides. Test keyboard-only register/view/review, 200% zoom, screen reader progress, 390px mobile and dark. No new UI library unless approved.

### [ ] FE-25 P2 NEW archival handover UX
Depends BE-14 and owner policy. Show approved deliverable, PDF/A validation (only real validator result), checksum and export manifest, audit handover confirmation; original preserved. No claim compliant without test evidence. Test failed validator and missing deliverable.

### [ ] FE-26 P3 NEW Hindi/English interface
If requested, central message catalog, user language preference, Devanagari font fallback, date/number formatting, no translation of actual record data or barcode. Test mixed-script labels, truncation and keyboard. Do not auto-translate OCR.

### [ ] FE-27 P2 code and documentation hygiene (CHECK)
Review unused legacy page variants (IssuePage/ReturnPage/DashboardPage) against App routes and intentional hiding; do not remove unless imports/tests/routes prove dead and owner agrees if feature removed. Align README route list, setup, current flags, OCR behavior and actual docs paths (README references missing TODO.md and LEGACY-GAP-REPORT.md in current tree). Split giant components by behavior; no blanket refactor. Add format check to CI; verify live contract suite actually executes (currently skips without API). Keep docs updated.

## 7. Cross-stack acceptance matrix and readiness

- A. Register + attachment: success and partial retry, no duplicate record (FE-11/BE-02).
- B. OCR: 8-page PDF, queued/running/progress/partial/completed, manual corrections survive, reconnection and refresh, both engines (FE-03–05/BE-01–05).
- C. Reader/Studio: original and processed, multiple versions, mobile and dark, order/review/build/approval, stale update rejected (FE-02/07/10–13/BE-09–12).
- D. Search: standalone PDF with Hindi/English term searchable; 51+ results; permission limits (FE-16/BE-06/07).
- E. Physical: exact scan, issue conflict, partial return, custody reconcile and map location (FE-20/21/BE-08/13).
- F. Admin: switch OCR engine, permissions revoke, audit and export, job failure recovery (FE-22/23/BE-07/15/17).
- G. Regression: pnpm checks, dotnet tests, SQL Server HTTP harness, real browser tests, memory/load tests; no skipped test counted as pass.

## 8. Review status and coverage

Static review of complete branch tree (441 entries), repository instructions, README and scope/OCR docs; targeted source inspection of App, reader variants, OCR panel, Studio, preview, file detail, contracts, HTTP adapter, query/realtime, register/search, issue/custody, rooms/scan, settings/bulk/report, route guards, CI. Admin subpages, CSS, individual modal internals, every test and all legacy functionality were not exhaustively read or executed; CHECK tasks explicitly require local verification. No subagent/model-selection tool was available, so frontend and backend were separate analysis passes by the same assistant, not independent GPT-6.2 Sol High workers. No code changed. This is a usable implementation backlog, not production certification. Before starting, owner should approve NEW items as a batch, then implement baseline and P0 items in order. Update this file as tasks are reproduced, fixed and tested; retain IDs and evidence.

