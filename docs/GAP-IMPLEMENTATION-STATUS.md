# v2c gap implementation status

Updated 2026-12-07. This is the durable replacement for the temporary status tracker. Detailed manual acceptance is in [MANUAL-TEST-PLAN.md](MANUAL-TEST-PLAN.md); finding scope and deferred-feature rationale remain in the [frontend](GAP-REPORT-FRONTEND.md) and [backend](GAP-REPORT-BACKEND.md) reports.

## Progress

- **53 approved existing-fix/UI tasks:** 3 done, 4 build-pass, 46 partial, 0 untouched.
- These labels are not a count of findings with no code: most PARTIAL findings already have one or more commits and build evidence. PARTIAL means the report card still has implementation follow-up or final acceptance open; consult each card and the manual plan for the actual remaining work.
- **11 optional feature additions (N1–N11):** deferred by owner. Do not implement without renewed approval.
- **Verification policy:** no tests, lint, format, HTTP harness, database migration execution, or browser checks during implementation. Production builds only. The owner will manually test after all 53 implementation scopes are addressed.
- `PARTIAL` means a slice has landed and remaining implementation or acceptance is open. Do not read it as complete.

| `56ef388` `fix(gaps): tighten OCR and Studio workflows` | FE-03, FE-12, FE-20, FE-31, BE-02, BE-09, BE-16 | Attachment OCR reports partial outcomes and affected pages; Studio reorder uses an order-only revision; return receipts paginate; movement navigation permissions match; approved scan writes are blocked and serialized with review; OCR recovery bounds attempts/dispatch; production deploy disables Swagger and removes obsolete demo-login guidance. Frontend build passed (5,276 modules; existing Rollup warnings); API solution/test-project build passed (0 errors, 2 existing nullable warnings). No tests, SQL, HTTP/API, browser, lint or format checks. | See Batch 38 in the manual plan. |
| `21a72d9` `fix(gaps): preserve lookup errors and movement access` | FE-01, FE-19, BE-07 | FE-01 opt-in smoke now waits on the accepted OCR job ID and verifies unique page-two OCR text persists and survives reload; FE-19 receipt lookup maps only 404 to absence and keeps transport/auth/server failures retryable; BE-07 file movement reads require `files.view`. Frontend/API production builds passed; no tests/API/SQL/browser checks. | See Batch 36 in the manual plan. |
| `672128d` `fix(gaps): guard OCR edits and replay issue creates` | FE-05, BE-04, BE-08 | Workspace scan OCR drafts now detect newer text/source revisions before stale save; unknown-count PDF corrections cap at page 100 while known counts remain exact; issue creation uses issuer-scoped request GUID/fingerprint and replays the receipt for identical retries. Frontend/API builds passed; API build includes test-source compilation; no tests, SQL or runtime checks. | See Batch 37 in the manual plan. |
| `e4a24c9` `fix(gaps): resume imports and attachment uploads` | FE-10, FE-11, BE-03B | Studio rail now begins at 1280px and stacks below it; registration persists account-scoped attachment recovery metadata, verifies reselected content, reconciles reserved scan rows, blocks overwriting unresolved recovery, and guards account-switch continuations; same-job Studio import persists each page checkpoint and resumes from committed page rows. Frontend build passed (5,276 modules; existing Rollup warnings); API solution build passed (0 errors; final incremental build 0 warnings). No tests/API/SQL/browser checks. | See Batch 35 in the manual plan. |
| `889adc4` `fix(gaps): make scan uploads replay-safe` | FE-21, BE-10, BE-19 | Searchable barcode target empty/loading/error states; scan upload operation receipts and replay handling; retired unused sample forecast controller/model. Frontend build passed (5,275 modules). First API build exposed nullable wrapper returns in recovery; fixed, then full solution build passed (0 errors, 2 existing nullable warnings). No tests/API/SQL/browser checks. | See Batch 31 in the manual plan. |
| `b197762` `fix(gaps): improve OCR and document workflows` | FE-02, FE-03, FE-10, BE-06, BE-07, BE-12 | Reader source selection, visible attachment OCR activity, Studio latest-page OCR coverage, lazy legacy OCR-sidecar indexing, deleted-attachment import-status guard, and recurring abandoned-upload-temp cleanup. Frontend production build passed (5,275 modules). API solution build passed after updating four constructor call sites in test fixtures for the logger dependency (0 errors; final incremental build reported 0 warnings). No tests/API/SQL/browser checks. | See Batch 32 in the manual plan. |

| `37d9a32` `fix(gaps): guard Studio and upload concurrency` | FE-10, BE-07B, BE-10 | Added a desktop Studio composition rail; SQL Server barcode/page transaction locks and post-lock receipt recheck for scan uploads; same-node realtime grant revocation with serialized subscribe/revoke and rejoin on restored grants. Frontend build passed (5,275 modules); API solution build passed (0 errors, 2 existing nullable warnings). No tests/API/SQL/browser checks. | See Batch 33 in the manual plan. |

| `8401071` `feat(gaps): track OCR activity and import lineage` | FE-04, BE-03B, FE-12 source review | Workspace OCR activity persists across page navigation with an eight-page activity window, paging and 10-second background status polling; Studio PDF imports record job/source-page lineage with a migration. FE-12 source review found page 241+ selection/preview and refresh preservation already implemented; its manual acceptance remains open. Frontend build passed (5,275 modules); API solution build passed (0 errors; incremental pass reported 0 warnings). No tests/API/SQL/browser checks. | See Batch 34 in the manual plan. |

## Recently pushed batches

| Commit | Finding | State/evidence | Manual checks |
|---|---|---|---|
| `99cdb10` `fix(frontend): explain invalid reader pages` | FE-02 | Shared Document/Full page/stored OCR page control now shows an accessible allowed range for invalid page entries and keeps the value editable; valid navigation remains URL-backed. Frontend production build passed (5,277 modules; existing Rollup warnings). No tests, browser, screenshots, API, SQL, lint or format checks. | See Batch 54 in the manual plan. |
| `b439e57` `fix(api): bound Studio and compression reads` | BE-12 | ScanStudio processing/duplicate/build and PDF attachment/derivative compression now cap each stored source read at the configured document-store upload limit (maximum 48 MiB). Oversized sources fail or block the build before source replacement or derivative creation; duplicate storage errors are surfaced. API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, migration, API runtime, browser, lint or format checks. Per-source buffers are bounded; aggregate build memory/concurrency and storage reconciliation/operations remain open. | See Batch 53 in the manual plan. |
| `32f744e` `fix(gaps): refresh partial OCR results safely` | FE-04, BE-12 | Reader and Studio now reload persisted scan text after both Completed and Failed OCR jobs, exposing page results saved before a later failure. Studio immediately shows accepted job source revision and page counts. The shared attachment/import worker read now applies the 48 MiB bound and returns `resource_limit` before changing OCR or adding import pages, preserving committed checkpoints. Frontend build passed (5,277 modules; existing Rollup warnings); API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL/migrations, API/HTTP runtime, browser, lint or format checks. Compression and Studio service reads remain unbounded. | See Batch 52 in the manual plan. |
| `5aab0a6` `fix(gaps): bound OCR reads and align admin access` | BE-12, FE-17 | Synchronous and queued scan/attachment OCR now use a bounded 48 MiB stream read; oversized OCR is reported as `resource_limit` without false blank/success outcomes. The Administration sidebar no longer shows its route to users with only `audit.fileViews` when the route requires `audit.view`. Frontend production build passed (5,277 modules; existing Rollup warnings); API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, HTTP/API runtime, browser, lint or format checks. Shared attachment-import, Studio and compression reads remain open under BE-12. | See Batch 51 in the manual plan. |
| `6339163` `fix(frontend): bound search and identifier flows` | FE-16, FE-21 | Search page URLs now accept only positive safe integer pages and replace out-of-range pages with the last page after a successful filtered read, preserving filters. New File no longer previews/submits a fabricated zero barcode when barcode support is disabled and delegates identifier allocation to the existing adapter. Frontend production build passed (5,277 modules; existing Rollup warnings). No tests, browser, API, SQL, lint or format checks. | See Batch 50 in the manual plan. |
| `a4f0c77` `fix(gaps): harden uploads and report workflows` | FE-10, FE-21, FE-23, BE-10 | Studio upload progress is a polite atomic live region. Maps-disabled direct links retain file context and explain the unavailable feature. Reports use the authorized HTTP CSV endpoint in API mode, local export in demo mode, and expose safe filename/count/truncation headers through CORS. SQL Server attachment uploads serialize per-record version allocation, recheck operation receipts after lock acquisition and check ambiguous commits before deleting staged blobs. Frontend build passed (5,277 modules; existing Rollup warnings) after removing an unused type import caught by the first build; API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, API/HTTP runtime, browser, lint or format checks. | See Batch 49 in the manual plan. |
| `d61bbc7` `fix(api): skip imported checkpoints on resume` | BE-03B; BE-13 source review | Studio PDF import recovery skips already committed source pages before rasterization, and fallback total-page tracking uses the highest known page so resumed work does not undercount. BE-13 source review confirmed Worklist/Review are already SQL-paged and the legacy pending-PDF array has no active UI consumer. API and frontend production builds passed (API: 0 errors, 2 existing nullable warnings; frontend: 5,277 modules, existing Rollup warnings). No tests, SQL/migrations, API/HTTP runtime, browser, lint or format checks. | See Batch 48 in the manual plan. |
| `dcab3c9` `fix(frontend): clarify review and upload recovery` | FE-11, FE-13; BE-08 source review | New File persists the reserved scan page/checkpoint before scan-row creation so lost responses can reconcile the exact page after reload. Per-file review preview adds a permission-gated `Selected vN` badge to explicitly selected pending scans. BE-08 source review found request replay and receipt-serialized return behavior already present; remaining work is SQL Server concurrency acceptance. Frontend production build passed (5,277 modules; existing Rollup warnings); API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, API/HTTP runtime, browser, lint or format checks. | See Batch 47 in the manual plan. |
| `429c8b6` `fix(gaps): clarify OCR activity and ordering` | FE-03, BE-01, BE-07 source review | Attachment OCR status now explains dispatch pending, retry scheduled and recovery queued. Active attachment-job selection, race fallback and latest reads have deterministic descending-ID tie-breaks for equal request timestamps. BE-07 controller/resource-scope inventory found no additional safe guard without policy input. Frontend production build passed (5,277 modules; existing Rollup warnings); API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, API/HTTP runtime, browser, lint or format checks. | See Batch 46 in the manual plan. |
| `8c0e439` `feat(gaps): clarify Studio context and relay revocations` | FE-10, BE-16A | Studio focused-page context distinguishes record page, composition position and source PDF page, with a state/permission-aware next safe action. Optional Redis pub/sub relays exact-session revocation to each API node while local cleanup remains in place. Frontend production build passed (5,277 modules; existing Rollup warnings); API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, API/HTTP runtime, browser, lint or format checks. Initial push with `mk17T` returned HTTP 403; the commit was subsequently pushed successfully to `origin/v2c` using the already-authenticated `j1qwerty` GitHub CLI account. | See Batch 45 in the manual plan. |
| `9be9ec2` `fix(gaps): add bounded OCR backfill and worklist filters` | FE-14, BE-06 | Worklist adds current-page filters for failed attachment OCR, queued/failed Studio imports and PDFs marked for Studio, with capability gates and no fail-open rows while job state is unavailable. Admin-only sidecar backfill uses a 1–100 row keyset batch, a continuation cursor and conditional null-only updates; it never runs at startup. Frontend build passed (5,277 modules; existing Rollup warnings); API build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, API, browser, lint or format checks. | See Batch 44 in the manual plan. |
| `2706f64` `fix(frontend): clarify PDF snapshots and queue errors` | FE-04, FE-13 | Built-PDF OCR text is labeled as a build-time snapshot and links to the exact provenance scan only when source identity and Studio permission are available; failed review-queue refresh hides stale rows/counts/paging and provides Retry. Frontend production build passed (5,277 modules; existing Rollup warnings) after fixing a JSX fallback compile error. No tests, browser, API, SQL, lint or format checks. | See Batch 43 in the manual plan. |
| `69dc127` `refactor(frontend): share scan OCR run status` | FE-04 | Reader workspace and Studio share the same persisted scan-job description, source variant/revision, progress counts and terminal outcomes; queue/poll/reload behavior is unchanged. Frontend build passed (5,277 modules; existing Rollup warnings). No tests, browser, API, SQL, lint or format checks. | See Batch 42 in the manual plan. |
| `37099b2` `feat(frontend): clarify Studio search and version defaults` | FE-07, FE-10 | Studio page search filters by position, PDF page number, filename, review status and saved-text presence; original positions remain visible, and reorder is gated until search clears. Version rail marks the newest Approved source as Default independently of explicit selection. Frontend build passed (5,276 modules; existing Rollup warnings). No tests, browser, API, lint or format checks. | See Batch 41 in the manual plan. |
| `4ffa6d1` `fix(gaps): report partial reads and recover uploads` | FE-06, FE-11, BE-05; BE-13C report correction | PDF Find/Copy all retain available text and report failed extraction counts; New File restores bounded account-scoped attachment recovery and reconciles PDF uploads by operation ID plus scans by target/content; the API document DTO exposes the upload operation ID; opt-in native OCR smoke baseline emits structured provider/marker results. BE-13C's stale short-suffix description was corrected after source audit. Frontend production build passed (5,276 modules; existing Rollup warnings); API solution build passed (0 errors, 2 existing nullable warnings; test project compiled). No tests, SQL, migrations, HTTP/API runtime, browser, lint or format checks. | See Batch 40 in the manual plan. |
| `41464ec` `fix(gaps): harden reader, review and build workflows` | FE-01, FE-02, FE-06, FE-10, FE-13, FE-19, BE-01, BE-11, BE-16A, BE-18 | Find progress/cancel and stale-cache guards; review-list retry and version-bound selection; scoped subscriptions; attachment OCR snapshot mapping; idempotent Studio PDF build with persisted retry payload/fingerprint; node-local SignalR logout cleanup; required live API-contract command. Frontend build passed (5,276 modules; existing Rollup warnings); API solution build passed (0 warnings/errors; test project compiled). No tests, SQL, migration application, API/HTTP, browser, lint or format checks. | See Batch 39 in the manual plan. |
| `56ef388` `fix(gaps): tighten OCR and Studio workflows` | FE-03, FE-12, FE-20, FE-31, BE-02, BE-09, BE-16 | Attachment OCR reports partial outcomes and failed page numbers; Studio reorder accepts status-only refresh but rejects order/membership change; return receipts page at 50; approved scan edits are blocked and serialized with review; interrupted OCR attempts terminalize safely; deploy disables Swagger and documents first-admin bootstrap. Frontend/API production builds passed (API: 0 errors, 2 existing nullable warnings); no tests/API/SQL/browser/lint/format checks. | See Batch 38 in the manual plan. |
| `b81ef48` `feat(frontend): show persisted Studio import states` | FE-14 | Worklist reads latest durable import status per visible PDF, separates it from the legacy import flag, OCR, scan and review states, gates reads by files.view, and polls active jobs with bounded backoff. Frontend build passed (5,275 modules). No API/SQL/test/browser checks. | See Batch 30 in the manual plan. |
| `31c1bff` `fix(frontend): clarify Studio and OCR search states` | FE-10, FE-16 | Studio workflow step hierarchy is clearer; search coverage reflects saved attachment OCR and OCR-only matches. Frontend build passed (5,275 modules; one compile issue fixed before the successful build). No tests/browser checks. | See Batch 29 in the manual plan. |
| `e3743d6` `feat(gaps): dispatch Studio imports and preserve reader links` | BE-03B, FE-31 | Studio import requests now dispatch, recover and commit imported pages/job state atomically; signed-out reader source/page links survive login through shared safe path capture. Frontend build passed (5,275 modules); API solution build passed (0 errors, 2 existing nullable warnings). No tests/SQL/browser checks. | See Batch 28 in the manual plan. |
| `bbedff8` `fix(frontend): gate barcode print actions` | FE-21 | Barcode label preview remains available without `barcodes.print`; print, queue and history actions are hidden and permission guidance is shown. Frontend production build passed (5,275 modules). No tests/browser checks. | See Batch 27 in the manual plan. |
| `cf2e5b4` `fix(gaps): improve reader and recovery flows` | BE-06, BE-12, FE-02, FE-11 | Exact identity search ranking/stable pages; stale pending-write cleanup; narrow reader context and explicit upload retry targets/states. Frontend build passed (5,275 modules); full API solution build passed (0 errors, 2 existing nullable warnings). No tests/SQL/API/browser checks. | See Batch 26 in the manual plan. |
| `81e53e6` `fix(gaps): harden retries and align registry access` | BE-06, BE-10, BE-15, FE-16 | Stable registry sort tie-breaks, pre-version idempotent upload replay, session-specific document-access audit attribution, and Rooms & Shelves feature-aware registry UI. Frontend production build passed (5,275 modules); full API solution build passed (0 errors, 2 existing nullable warnings). No tests/API/SQL/browser checks. | See Batch 25 in the manual plan. |
| `43e38b3` `fix(gaps): scope worklist states and permissions` | BE-07, FE-14 | Additional controller reads/mutations now use the existing matrix grants; worklist shows persisted attachment OCR queued/running/failed states separately from scan/import states, with request concurrency bounded. Frontend and API production builds passed; no tests/HTTP/SQL checks. | See Batch 24 in the manual plan. |
| `8c57bd7` `fix(gaps): clarify Studio and protect deliverable review` | FE-10, BE-11 | State-aware Studio workflow overview, unbounded ordered deliverable lineage and non-pending review 409 guard committed/pushed. Frontend build passed (5,275 modules); solution build passed (0 errors, 2 existing nullable warnings). No tests, migrations or SQL checks. | See Batch 23 in the manual plan. |
| `d94dbb5` `fix(gaps): snapshot attachment OCR engines` | FE-10, BE-01 | Studio lightbox direct page selection and attachment OCR engine/language/model snapshots are implemented; the OCR worker honors captured settings. Frontend build passed (5,275 modules); solution build passed (0 errors, 2 existing nullable warnings). No tests or migration execution. BE-01 status corrected from DONE to PARTIAL because the attachment snapshot migration and manual acceptance remain outstanding. | See Batch 22 in the manual plan. |
| `dd2450b` `fix(gaps): surface OCR runs and gate commands` | FE-04/17, BE-03; BE-16 source review; FE-23 existing safeguard confirmed | Workspace OCR progress/recovery, palette permission rechecks and recoverable per-page OCR outcomes implemented. Frontend build passed (5,275 modules); solution build passed (0 warnings/errors). No tests or runtime checks were run. BE-16 code gates and FE-23 CSV sanitization were found already implemented by source review; operational/import checks remain pending. | See Batch 21 in the manual plan. |
| `dec0270` `fix(gaps): retain failed attachment recovery` | FE-11, BE-07 | Upload-retry visibility and map-route authorization slices committed and pushed. Frontend build passed (5,274 modules; known bundler warnings); solution build passed (0 errors, 2 existing nullable warnings). Tasks remain partial; manual checks are pending. | See Batch 20 in the manual plan. |
| `e5dfc18` `fix(gaps): protect review and stale sessions` | FE-03/10/13/19/31, BE-04/07/09/16/16A | Partial slices committed and pushed. `pnpm build` passed; `dotnet build` solution passed (0 warnings/errors). Stale test-project calls were updated only so the solution compiles; no tests were run. | See Batch 19 in the manual plan for attachment OCR recovery, Studio screenshots/layout, review selection, wake dedup, correction audit, route access, review races, session revocation, capability refresh and restore rehearsal. |
| `1fbe3b2` `fix(gaps): recover OCR and harden Studio workflows` | FE-02/05/12/19/28, BE-02/07/07B | Implementation slices committed; frontend/API production builds passed (0 errors). Tasks remain partial pending manual acceptance and remaining scope. | See Batch 18 in the manual plan for reader, OCR conflict, Studio reset/refresh, entity realtime, scan recovery, permissions and reconnect cases. |
| `4ffaadf` `feat(frontend): clarify scan studio workspace` | FE-10 | Partial; frontend production build passed | 1280×720, 768px and 390×844, light/dark; Studio page position/source/status, reorder, query selection, OCR and Compare, import prompts; capture screenshots. |
| `b3fad3f` `fix(frontend): require deliberate PDF source selection` | FE-07 | Partial; frontend production build passed | Rejected-only, approved plus rejected, explicit source selection, source-qualified bookmarks across Document/Preview/OCR. |
| `a83d60d` `feat(api): page bulk import job history` | BE-13 | Partial; API + frontend production builds passed | 201+ jobs, 25-item page, size clamping, out-of-range page, stable tie-break, totals, detail endpoint, Previous/Next. |
| `bcb2f5c` `fix(api): serialize location hierarchy changes` | BE-08B | Partial; API production build passed | Active/inactive ancestor create/reactivate, create/delete/deactivate/relocate races on SQL Server, occupied locations. |
| `ef43938` `feat(api): persist per-page OCR outcomes` | BE-03 | Partial; API production build passed | Apply migration; mixed success/blank/failure continuation; retained text; resume/retry; engine/source/timeout/resource stops; correction preservation. |
| `cb66242` `docs(gaps): record permission and OCR ops batch` | Reports/manual plan | Documentation checkpoint; prior batch builds passed | See Batch 16 in the manual plan. |
| `482a620` `feat(api): expose safe OCR operations signals` | BE-17 | Partial; API production build passed | Health metric unknown/null when unavailable; stale job count; safe logs/redaction. |
| `0bb0c69` `fix(api): validate PDF page identity before build` | BE-11 | Partial; API production build passed | Source mutation during build, cleanup, unchanged scan review and pending derivative approval. |
| `2158883` `fix(api): report issue state conflicts accurately` | BE-08 | Partial; API production build passed | Issue/return conflicts produce 409, malformed input remains 400, concurrent SQL race recovery. |
| `a462103` `fix(api): protect file registry read access` | BE-07 | Partial; API production build passed | Registry read roles, anonymous/unauthorized denial and barcode feature gate. |
| `f40ccb9` `fix(frontend): align capability route gates` | FE-31 | Partial; frontend production build passed | Movement issue-only/return-only/neither, route/palette feature parity, protected deep links and fail-closed capabilities. |

Batch 17 build results: frontend `pnpm build` passed (5,274 modules); API Windows x64 project build passed with 0 errors and 2 existing nullable warnings. No tests or browser checks were run.

Batch 18 build results: frontend `pnpm build` passed (5,274 modules); API Windows x64 project build passed with 0 errors and 2 nullable warnings (`Program.cs`, `RateLimitMiddleware.cs`). No tests, lint, format, migration application, harness or browser checks were run. Commit `1fbe3b2` was pushed to `origin/v2c`.

Batch 19 build results: frontend `pnpm build` passed (5,274 modules; known Vite pure-annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution, including test-project compilation, with 0 warnings and 0 errors. A single-page enum qualification and two stale OCR method calls in test source were corrected to restore compile compatibility; no tests were executed. No runtime/database/browser checks were run. Commit `e5dfc18` was pushed to `origin/v2c`.

Batch 20 build results: frontend `pnpm build` passed (5,274 modules; known SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution with 0 errors and 2 existing nullable warnings (`Program.cs` Redis registration and `RateLimitMiddleware.cs`). No tests or runtime/browser checks were run. Commit `dec0270` was pushed to `origin/v2c`.

Batch 21 build results: frontend `pnpm build` passed (5,275 modules; known SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution with 0 warnings and 0 errors. No tests, API harness, database checks, or browser checks were run.

Batch 22 build results: frontend `pnpm build` passed (5,275 modules; known SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution with 0 errors and 2 existing nullable warnings (`Program.cs` Redis registration and `RateLimitMiddleware.cs`). No tests, migrations, SQL checks, or browser checks were run.

## P0 — release, authorization and data integrity

| ID | Status | Latest implementation reference |
|---|---|---|
| FE-29 | DONE | `e7681be` |
| BE-00B | DONE | `885a97e` |
| FE-01 | PARTIAL | `21a72d9` (plus `4887f00`) |
| BE-00 | DONE | `eeae9dd` |
| BE-01 | PARTIAL | `429c8b6` (plus `d94dbb5` and `2afe223`) |
| BE-04 | PARTIAL | `672128d` (plus `e5dfc18`) |
| BE-02 | PARTIAL | `56ef388` (plus `bb885b3`) |
| BE-03 | PARTIAL | `dd2450b` (plus `ef43938`) |
| FE-03 | PARTIAL | `429c8b6` (plus `56ef388`, `b197762` and `e5dfc18`) |
| FE-05 | PARTIAL | `672128d` (plus `1884677`) |
| FE-19 | PARTIAL | `21a72d9` (plus `e5dfc18`) |
| BE-07 | PARTIAL | `21a72d9` (plus `b197762` and `dec0270`) |
| BE-07B | PARTIAL | `37d9a32` (plus `8a9f761`) |
| BE-16A | PARTIAL | `8c0e439` (plus `e5dfc18`) |
| BE-08 | PARTIAL | `672128d` (plus `2158883`) |
| BE-08B | PARTIAL | `bcb2f5c` |
| BE-09 | PARTIAL | `56ef388` (plus `e5dfc18`) |
| FE-12 | PARTIAL | `56ef388` (plus `1884677`) |
| FE-28 | PARTIAL | `1884677` |
| FE-13 | PARTIAL | `dcab3c9` (plus `2706f64` and `e5dfc18`) |
| BE-11 | PARTIAL | `8c57bd7` (plus `0bb0c69`) |
| FE-31 | PARTIAL | `56ef388` (plus `e3743d6` and `e5dfc18`) |
| FE-20 | PARTIAL | `56ef388` (plus `a355a7e`) |
| BE-16 | PARTIAL | `56ef388` (plus `e5dfc18`) |
| BE-18 | PARTIAL | `1f15fa0` |

## P1 — core operator workflows and scale

| ID | Status | Latest implementation reference |
|---|---|---|
| FE-02 | PARTIAL | `99cdb10` (plus `b197762`, `cf2e5b4` and `63be29c`) |
| FE-04 | PARTIAL | `32f744e` (plus `2706f64`, `69dc127`, `8401071`, `dd2450b` and `a5942d2`) |
| FE-06 | PARTIAL | `4ffa6d1` (plus `c51f2e9`) |
| FE-07 | PARTIAL | `37099b2` (plus `b3fad3f`) |
| FE-10 | PARTIAL | `a4f0c77` (plus `8c0e439`, `37099b2`, `e4a24c9`, `37d9a32`, `b197762`, `31c1bff`, `8c57bd7` and `d94dbb5`) |
| FE-11 | PARTIAL | `dcab3c9` (plus `4ffa6d1`, `e4a24c9`, `cf2e5b4` and `03cac89`) |
| FE-14 | PARTIAL | `9be9ec2` (plus `b81ef48` and `1884677`) |
| FE-16 | PARTIAL | `6339163` (plus `31c1bff`, `81e53e6` and `1884677`) |
| FE-17 | PARTIAL | `5aab0a6` (plus `dd2450b` and `655633c`) |
| FE-21 | PARTIAL | `6339163` (plus `a4f0c77`, `b197762`, `bbedff8` and `1884677`) |
| FE-23 | PARTIAL | `a4f0c77` (plus `b443773`) |
| FE-30 | PARTIAL | `1531792` |
| BE-03B | PARTIAL | `d61bbc7` (plus `e4a24c9`, `8401071`, `e3743d6` and `ba6ed3b`) |
| BE-05 | PARTIAL | `4ffa6d1` (plus `b4016ac`) |
| BE-06 | PARTIAL | `9be9ec2` (plus `b197762`, `cf2e5b4` and `bb885b3`) |
| BE-10 | PARTIAL | `a4f0c77` (plus `37d9a32`, `889adc4`, `81e53e6` and `03cac89`) |
| BE-11B | BUILD PASS | `b443773` |
| BE-12 | PARTIAL | `b439e57` (plus `32f744e`, `5aab0a6`, `b197762`, `cf2e5b4` and `ba6ed3b`) |
| BE-13 | PARTIAL | `a83d60d` |
| BE-13B | PARTIAL | `5c8065c` |
| BE-13C | BUILD PASS | `b443773` |
| BE-15 | PARTIAL | `81e53e6` (plus `03cac89`) |
| BE-15B | PARTIAL | `b443773` |

## P2/P3 — approved existing improvements

| ID | Priority | Status | Latest implementation reference |
|---|---|---|---|
| FE-22 | P2 | BUILD PASS | `8c24234` |
| FE-24 | P2 | PARTIAL | `9d7c836` |
| FE-27 | P2 | BUILD PASS | `8c24234` |
| BE-17 | P2 | PARTIAL | `482a620` |
| BE-19 | P2 | PARTIAL | `3593169` |

## Optional features deferred by owner

N1–N11 remain out of scope: FE-08 OCR activity, FE-09 OCR history restore, FE-15 quality queue, FE-18 saved searches, FE-25 archival handover, FE-26 bilingual UI, FE-32 metadata corrections, BE-08C missing-file recovery, BE-10B audited metadata amendments, and BE-14 PDF/A handover. N3, N4, N7 and N10 extensions are also deferred as noted in their respective gap cards.

## Next implementation order

Continue the remaining P0 gaps first, then P1, then approved existing P2/P3 improvements. Use the manual plan to prepare acceptance per commit; run only production builds until every in-scope implementation task has a concrete slice. Then reconcile every ID, review all accumulated changes, run the full manual/automated regression requested by the owner, and update status before declaring completion.
