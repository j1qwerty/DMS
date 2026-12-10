# Manual verification plan

This file tracks manual checks for implementation batches. On 2026-12-10 the owner narrowed the current pass to core features and requested API/core frontend verification before stopping. Batch 130 records the automated results from that pass; broader browser/UI acceptance and the remaining 53-item plan are still open.

## Batch 130 — stabilize core SQL/API and frontend flows

Code commit: `025f914` `fix(core): stabilize SQL worklists and OCR flows`. This focused core batch fixes SQL Server translation failures in digitization progress and borrower listing, fixes OCR terminal failure/cancellation recovery, makes EF JSON column conventions work with SQLite test schemas, adds custody intake indexes, and aligns stale API/frontend fixtures and the SQL smoke harness with current contracts.

Automated verification on 2026-12-10:

- API unit/flow suite: **267 passed, 2 skipped, 0 failed**. The skips require native Tesseract/Paddle OCR dependencies.
- Fresh isolated SQL Server API smoke: **362 passed, 0 failed**. Log: `D:\temp\recordroom-api-smoke-final-green.log`.
- Live frontend/API contract scenarios against Release API + isolated SQL Server: **24 passed, 0 failed**.
- Frontend unit suite: **258 passed, 30 skipped, 0 failed**. Contract scenarios are run separately above; other skips are existing optional realtime/feature cases.
- Frontend production build passed (5,287 modules; existing SignalR Rollup annotation and empty `pretext` warnings). API Release build passed with 0 errors and 2 existing nullable warnings.
- `git diff --check` passed. Temporary isolated SQL databases were removed. No browser or visual UI review was run.

Manual core acceptance for the owner:

- Issue one file, issue multiple files, retry an identical request, then partially and fully return. Confirm no duplicate issue on retry, correct remaining balance/status, and receipt/history consistency.
- Open the digitization worklist with active, completed, and failed OCR/import data. Confirm counts and latest activity sort correctly, paging/search remain stable, and borrower listing/search works against SQL Server.
- Re-run OCR on a multi-page attachment. Confirm progress is visible and updates, successful page text persists after navigation/reload, manual corrections/blanks are preserved, and a provider failure ends in a visible failed state that can be retried.
- In scan review/Studio, upload pages, reorder/rotate/enhance/revert, save OCR corrections, approve/reject, build and review a deliverable. Confirm stale revisions are rejected clearly and a rejected deliverable cannot be reviewed again as if pending.
- Check the key flows at desktop and narrow viewport sizes. The broader document viewer/Studio visual redesign, screenshots, accessibility pass, and remaining non-core gaps are **not** claimed complete by this batch.

## Batch 71 — PDF import blob recovery and stale workspace deep link (BE-03B, FE-04)

Frontend production build passed (`pnpm build`, 5,283 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API solution `dotnet build` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). `git diff --check` passed. No tests, SQL Server, migrations, API/HTTP runtime, browser/screenshots, lint or format checks were run. Regression test source was compiled but not executed.

- On a disposable document store, run the imported-page storage operation twice for the same import job/source page and exact raster bytes. Confirm the same deterministic storage key is returned and only one file exists. Retry with different bytes for the same key and confirm an explicit error and that the existing file content is unchanged.
- Exercise an import interrupted after page-blob publication but before scan-row commit, then allow the durable job to recover. Confirm the same page key is reused and the eventual page row points to it without duplicate page rows or duplicate blobs. Also check interruption on more than one page and a deliberate second import under a different job ID.
- Confirm ordinary upload/derivative `SaveBytesAsync` continues generating random keys. Verify a terminally abandoned import's unreferenced deterministic blob is observable; general orphan cleanup remains a separate open gap.
- Open a workspace OCR URL with a valid scan ID and confirm it remains selected. Open with a deleted/foreign scan ID and confirm the page list first loads, then URL selection normalizes to an available scan without showing mismatched first-page text under the stale URL. During loading, request failure and empty results, confirm the URL is retained and the panel reports the correct unavailable/empty state. Check Studio deep link, browser history and keyboard navigation.

## Batch 70 — correction outcome counts and source page context (BE-01, FE-01, FE-02)

Frontend production build passed (`pnpm build`, 5,283 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API solution `dotnet build` passed with 0 warnings and 0 errors; API and test projects compiled. The first API build caught and fixed one local-name conflict; a later build caught and fixed an xUnit analyzer warning in source. No test was executed, no SQL Server/migration, HTTP/API runtime, browser, lint or format checks were run. `git diff --check` passed.

- Apply migration `20261208120000_AddDocumentOcrSkippedCorrections` to a disposable SQL Server. Confirm old job rows default to zero without rewriting historical outcome JSON, and new job DTOs return `pagesSkippedCorrections`.
- Run attachment OCR where page 2 already has manual text, including a deliberate manual blank. Confirm OCR does not replace either correction, `pageOutcomes` marks the page `skipped_correction`, the count increases, and `PagesCompleted` equals the sum of success + blank + failure + skipped-correction categories. Confirm a page checkpoint is visible before the job finishes and retry/recovery does not double-count.
- Enter OCR status after a terminal job and verify the summary labels pages skipped to preserve manual corrections; with a legacy response missing the field, confirm no misleading “0 skipped” segment appears.
- Open an attachment at page 2 and switch among PDF source versions that have at least two pages; confirm page 2 is retained. Switch to a known one-page version and confirm invalid `p` is cleared. Try an unknown page count, then enter/leave workspace OCR and verify the correct source-specific query behavior remains. Check browser back/forward, keyboard and 1280/768/390 layouts. Manual acceptance remains pending; regression test source was compiled but not executed.

## Batch 69 — routed OCR failure/blank coverage and persisted page refresh (FE-01, BE-03, FE-03)

Frontend production build passed (`pnpm build`, 5,283 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API solution `dotnet build` passed (0 warnings, 0 errors; API and test projects compiled). `git diff --check` passed. No tests, reader-smoke script, browser, SQL Server, HTTP/API runtime, lint or format checks were run.

- Run `pnpm test:reader-smoke` against the selected local API/frontend fixture. Confirm the generated v2 PDF has three pages, page 3 is intentionally blank, and OCR reports one blank outcome while page 2's unique marker is persisted and remains visible after reader reload.
- With `RR_SMOKE_OCR_FAILURE=1`, confirm one intercepted OCR submission displays `OCR failed. You can retry.`, leaves Re-run OCR available, and allows page 2 → page 3 → page 2 navigation. Confirm interception is removed before the subsequent real API rerun, which completes and persists expected text.
- With realtime connected, run a multi-page attachment OCR job. Confirm each committed page refreshes its saved-text snapshot and updates progress, terminal success/partial/failure refreshes status, and a lost event or reconnect recovers via existing status polling/refetch.
- Open a different attachment on the same record during page notifications and a different record. Confirm file-scoped events refresh only the current record's job; legacy completion remains scoped to the exact document. Check reconnect group joins include both record and attachment IDs. Manual acceptance remains pending; builds alone do not exercise the smoke script or SignalR.

## Batch 68 — OCR source-page bounds and Studio blocker navigation (BE-04, FE-10)

Frontend production build passed (`pnpm build`, 5,283 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API solution `dotnet build` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). `git diff --check` passed. No tests, SQL Server, migrations, HTTP/API runtime, browser/screenshots, lint or format checks were run.

- For a stored two-page PDF whose metadata `PageCount` is null, save OCR correction to page 2 and confirm it succeeds; attempt page 3 and confirm a page-bound error with no text or revision change. Repeat with known page count to ensure its existing path remains exact.
- Cover missing source bytes, a PDFium-unreadable/encrypted source and a stored content size that is inconsistent with the stream; confirm the bounded 100-page fallback behavior remains safe and correction changes no source bytes. Check cancellation during source read.
- Produce a Studio PDF build failure naming one or more approved scans. Confirm each **Open page** action appears only when scan ID, page number and version match the currently loaded scan, and opens that exact page through `?page=<scanId>` without losing source context.
- Confirm mismatched/stale identities, deleted/unloaded scans and generic build errors do not get links. Check keyboard activation, focus visibility, repeated blockers, desktop/390px wrapping and screen-reader labels. Manual acceptance remains pending; added regression source was not executed.

## Batch 67 — PDF image-only fallback failure (BE-11)

API solution `dotnet build` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). No tests, SQL Server, migration, HTTP/API runtime, browser, lint or format checks were run.

- Use a deterministic composition failure or controlled PDF/font fixture where searchable-text composition fails with the existing glyph-related exception and the image-only retry also fails. Confirm the caller receives the generic deliverable composition failure associated with `fileId`; the response does not leak exception details.
- Confirm the log records the barcode-scoped composition failure and the underlying fallback exception for server diagnosis.
- Confirm no derivative row, blob, successful lineage or fallback/searchability metadata is persisted after the second composition failure. Repeat with a retryable request and confirm a later successful image-only fallback persists the expected image-only/glyph-fallback provenance.
- Also confirm a successful searchable-text composition remains unchanged. Manual acceptance is pending; this code path was build-checked only.

## Batch 55 — digitization report approved-page counts; 2026-12-08

| Finding | Manual acceptance checklist |
|---|---|
| BE-15B approved/active totals | Seed a file with scan pages in `Approved`, `Active`, `Rejected`, `PendingReview`, `Duplicate` and other non-counted states. Confirm the digitization report `Pages` equals all related scans, `Approved` includes both Approved and Active, and Rejected/Pending match their exact states without counting duplicates as approved. Verify file-level SQL projection returns bounded preview rows, total-row metadata reports truncation, barcode-off column stripping stays aligned, and authorized CSV export matches the preview scope. |

Batch 55 API source change is pending production build. No tests, SQL Server, API/HTTP runtime, browser, lint or format checks should run during implementation.

## Batch 54 — reader page-number validation; 2026-12-08

| Finding | Manual acceptance checklist |
|---|---|
| FE-02 shared PageStepper | In Document, Full page and stored OCR views, enter page 0, a negative value, a decimal, text, and a page beyond the document total; confirm the allowed page range is visible and announced, the value remains editable, no navigation occurs, and the current source/page stays intact. Correct the value and verify the same source-qualified URL navigation as before. Check keyboard Enter/Escape/blur, 200% zoom, narrow width, high contrast, screen reader descriptions and multiple steppers across tabs. |

Batch 54 frontend source change is pending production build. No tests, browser, screenshots, lint or format checks should run during implementation.

## Batch 53 — Studio and compression source byte bounds; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| BE-12 Studio source limits | On disposable SQL Server/document storage, exercise Process/Rotate/Enhance and Duplicate with stored scan blobs below, at and above `MaxUploadBytes`. At/under limit, verify output and source revision behavior remain unchanged; above limit, confirm explicit error and no mutated source key, duplicate metadata row or orphaned successful derivative. Force a duplicate `SaveBytesAsync` failure and confirm no scan row with a null copied key is committed. |
| BE-12 PDF build source limits | Build a PDF from approved scan sources at/under and above the configured document-store limit. Confirm an oversized page is reported as a source blocker and no derivative row/blob is created; a later retry after removing/replacing that source succeeds and preserves immutable lineage. Include mixed small/oversized sources and empty content. Measure aggregate memory for a large allowed page set separately; each per-source bound does not prove an aggregate/concurrency budget. |
| BE-12 compression limits | Compress an attachment and a derivative below, at and above `MaxUploadBytes`. Confirm over-limit reads stop at limit plus one detection byte, report the correct source field/limit and create no derivative; the original attachment/derivative and their approval states remain untouched. Confirm normal compression output hash, lineage, OCR snapshot and approval flow remain unchanged. |

Batch 53 backend source changes are pending production builds. No tests, SQL Server, API runtime, browser, lint or format checks should run during implementation.

## Batch 52 — OCR partial-failure readback and shared worker size bound; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-04 failed job with committed pages | Queue a multi-page scan OCR run in workspace Reader and Studio. Let page 1 save, then force a later page to fail terminally. Confirm both views present the same source variant/revision and actual completed/failed counts, refresh page 1 text after the Failed terminal state, and preserve prior text on the failed page. Reopen, navigate away/back and reconnect to confirm status and text still derive from persisted state. Verify source-switch late responses cannot update the newly selected scan. |
| BE-12 shared document worker bound | Use a stored attachment at/below the 48 MiB budget and an oversized attachment above it. For attachment OCR and `ImportToStudio`, verify under-limit pages and text save as before; overflow produces terminal `resource_limit`, no empty/success OCR snapshot and no new pages, while prior checkpoints remain intact. Confirm the oversized source is not read beyond budget plus one byte. Verify ordinary source-missing/engine-disabled codes remain distinct. Compression and ScanStudioService bounds are still open. |

Batch 52 backend/frontend source changes are pending production builds. No tests, SQL Server, migration/API runtime, browser, screenshots, lint or format checks should run during implementation.

## Batch 51 — OCR stream bounds and Administration route visibility; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| BE-12 bounded OCR stream | Against disposable SQL Server with configured OCR, run synchronous attachment OCR and scan rerun with inputs below, exactly at and one byte above 48 MiB. Confirm under-limit OCR behaves unchanged, overflow stops reading at budget+1 and reports resource limit instead of blank/success. Repeat queued scan OCR and tracked attachment OCR; confirm terminal state is `resource_limit`, no page outcome or prior correction is overwritten, and retries do not repeatedly load the oversized source. Confirm the shared document import/Studio/compression pathways still need separate resource-bound review. |
| FE-17 Administration visibility | Use accounts with only `audit.fileViews`, with `audit.view`, with another admin permission, and with no admin permission. Confirm the sidebar appears only when a valid Administration-route permission is present, the Audit tab remains restricted to `audit.view`, and direct `/admin/audit` visits retain the same denial behavior. Confirm no other admin navigation entry is hidden for this change. |

Batch 51 implementation source changes are pending production builds. No tests, SQL Server, migrations, API/HTTP runtime, browser, screenshots, lint or format checks should run during implementation.

## Batch 50 — bounded Search URLs and identifier-off file creation; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-16 Search page routing | With more than 50 filtered matches, use Search pagination to open result 51 and verify every query/filter remains shareable in the URL. Open a bookmarked page beyond the final filtered result; confirm the read returns authoritative filtered totals and the URL replaces only `page` with the last valid page. Try blank, negative, fractional, unsafe-integer and >1,000,000 page values; confirm they safely resolve to page 1 or the last valid page with no stale rows. Verify changing a search filter resets to page 1. |
| FE-21 identifier-off creation | Disable barcode/identifier support and create a new file without a barcode. Confirm no synthetic all-zero barcode/label is previewed or submitted and the API/local adapter allocates the supported identifier. Confirm validation, location selection, digitization attachment recovery and record navigation still work. With barcode support enabled, verify supplied identifiers still preview/validate exactly and required-field behavior matches the configured server. |

Batch 50 frontend source changes are pending production builds. No tests, browser, SQL/API runtime, lint or format checks should run during implementation.

## Batch 49 — Studio progress announcements, Maps route, report export and upload concurrency; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 Studio upload progress announcement | With a screen reader, start a multi-file/page Studio upload. Confirm the current filename and actual upload progress are announced politely and atomically, without repeating a stale filename or announcing background OCR/extraction as upload progress. Confirm controls remain keyboard usable and queue dismissal/complete behavior is unchanged. |
| FE-21 Maps-disabled direct route | As a user with `files.view`, open `/files/{id}/map` with Maps disabled and confirm the file identity remains visible, the page clearly says Maps is unavailable and Open document targets the same record. Turn Maps on and confirm the same direct URL opens map content. Without `files.view`, confirm existing route protection still denies access. |
| FE-23 authorized CSV HTTP export | From each report in API mode, export and confirm the browser downloads the API-generated CSV rather than rebuilding a local preview. Verify `Content-Disposition` filename and exposed `X-Report-Row-Count`, `X-Report-Total-Row-Count`, and `X-Report-Truncated` values are readable from configured allowed origins; check capped reports describe truncation accurately. Deny `reports.export` and confirm no download. In local mode confirm guarded CSV output/audit remains. Import the CSV into Excel/LibreOffice and check formula-like strings remain inert, legitimate numbers and Hindi remain intact. |
| BE-10 attachment version concurrency | On disposable SQL Server, upload distinct operation IDs concurrently to one record and verify unique successive versions and distinct blobs. Replay the same ID concurrently with identical payload: exactly one row/blob is referenced and every response resolves to that version. Reuse an ID with changed content/mode and expect conflict. Simulate ambiguous commit/connection failure; verify the service checks the receipt before cleanup and never leaves a committed row pointing to a deleted blob. Confirm a lock timeout fails safely. |

Batch 49 implementation source changes are pending production builds. No tests, SQL Server, API/HTTP runtime, browser, screenshots, lint or format checks should run during implementation.

## Batch 48 — resume Studio imports without rerasterizing checkpoints; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| BE-03B resumed import rasterization | Apply the Studio lineage migration in a disposable SQL Server database. Import a multi-page PDF, interrupt after several page rows commit, then resume the same job. Confirm previously committed source page indexes are skipped before rasterization, no duplicate scan rows/blobs are created, `PagesImported` matches durable rows and `TotalPages` remains the full known or highest observed source page. Confirm a deliberate second import creates a distinct page set. Repeat with OCR failure and attachment/version/hash change to verify existing guards and recovery outcome. |
| BE-13 Worklist/Review paging audit | Query Worklist and Review at first, middle, out-of-range and empty pages with mixed filters. Confirm SQL-side 50-row default / 200 maximum, stable tie ordering, filtered totals, collection totals and page clamping agree with UI state. Confirm compatibility `pending-pdfs` is not used by the current UI; separately profile bulk-history details and borrower reads before adding further paging changes. |

Batch 48 backend change is pending production builds. No tests, SQL Server, migrations, API/HTTP runtime, browser, lint or format checks should run during implementation.

## Batch 47 — upload recovery checkpoint and review selection visibility; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-11 reserved scan page recovery | During New File image upload, simulate a lost response from scan metadata creation after the server commits. Reload before byte transfer, reselect the exact source file and confirm its saved SHA-256/metadata is verified, reserved page is retained, and server reconciliation targets that page without creating a duplicate. Repeat with metadata request failure before commit and with another account; confirm no false stored state and no cross-account recovery. Verify permission-denied recovery cannot retry. |
| FE-13 selected version cue | In a file with several pending scan pages and different versions, explicitly select a subset. Confirm only those pending cards show `Selected vN`, while unselected, approved and read-only cards do not. Deselect/select, use Select all current pending pages, then receive a background refresh with a new/revised page; confirm the label and eventual decision set remain version-bound and the new page is not silently selected. Check keyboard, screen reader announcement and narrow layout. |
| BE-08 issue/return final acceptance | On disposable SQL Server, race issue claims on one file across separate connections, issue distinct files concurrently, replay identical/changed request IDs after lost responses, and race partial/full returns plus replay/reissue. Confirm one active line per file, unique receipt numbers, changed-key 409, exact-replay receipt identity, no double return/movement/audit, and atomic rollback. The source review did not execute these scenarios. |

Batch 47 implementation source changes are pending production builds. No tests, SQL Server, API/HTTP runtime, browser, screenshots, lint or format checks should run during implementation.

## Batch 46 — OCR queued-stage guidance and deterministic job ordering; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-03 queued-stage guidance | Queue attachment OCR while delaying worker dispatch; confirm `Dispatch pending` explains that the worker has not accepted the job. Force a retryable worker failure and confirm `Retry scheduled` stays distinct from active processing and gives no false progress. Reconcile an interrupted run and confirm `Recovery queued` is presented as recovery. Verify page counts, saved OCR text, and result revision still update only from persisted job state. Navigate away/back, reconnect, switch the selected attachment version, and confirm status and refreshed text remain bound to the exact source. Confirm local mode continues to explain that attachment OCR is API-only. |
| BE-01 deterministic job ordering | Create two attachment OCR jobs with the same `RequestedAt` for a source, including a concurrent queue/deduplication case. Confirm active-job selection, race fallback and latest-job reads consistently select the highest job ID among timestamp ties, while different file/document sources remain isolated. Verify a normal later timestamp still takes precedence and terminal job ordering remains stable. |
| BE-07 route inventory review | Execute the approved role/capability matrix over direct list, read, download, search, review, delete and OCR/job routes. Revoke grants while sessions are active and verify the next read fails; verify wrong parent/file/document/job combinations return no content. Confirm preserved auth-only custody, issue, movement-list, dashboard, inquiry and media-link routes match owner policy; do not infer new grants from this source review. |

Batch 46 implementation source changes are pending production builds. No tests, SQL Server, API/HTTP runtime, browser, screenshots, lint or format checks should run during implementation.

## Batch 45 — Studio context strip and cross-node session cleanup; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 focused-page context and safe action | At 1280×800, 768×1024 and 390×844, in light and dark themes, open an imported PDF page and an image scan in Studio. Confirm record page number, composition position and source PDF page remain distinct while navigating. Check preview retry, Processing wait, Pending review with and without review permission, and immutable-page states. Tab to each available action and confirm phone layout wraps without horizontal overflow. Capture screenshots for all six viewport/theme combinations. |
| BE-16A cross-node session revocation | With Redis/backplane enabled and two API nodes, connect the same login session to both, subscribe each to dashboard and a file resource, and log out through node A. Confirm both clients receive payload-free `session.revoked`, both local registries remove that session's tracked groups, and later notifications reach neither connection. Force Redis unavailable and repeat: node A still cleans locally; on node B, revoked HTTP/Hub calls must fail closed through session validation and the manual log should record that cleanup delivery was unavailable. Restore Redis, reconnect, then revoke to verify relay subscription recovery and no duplicate/cross-session cleanup. Confirm a different session remains connected. |

Batch 45 builds passed: frontend `pnpm build` completed with 5,277 modules and the existing SignalR annotation/empty `pretext` warnings; API `dotnet build` passed with 0 errors and the 2 existing nullable warnings, compiling the test project without executing it. The first API build caught a Redis callback discard-name compile error; corrected before the successful build. No tests, SQL, HTTP/API runtime, browser, lint or format checks were run. Manual screenshot and multi-node acceptance remain pending.

## Batch 44 — truthful worklist status filters and OCR sidecar backfill; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-14 digitization status filters | On pages with mixed rows, filter to attachment OCR failed, Studio import queued, Studio import failed and PDFs marked for Studio. Include a PDF with no scan rows. Confirm filters apply only to the current server page while the total/paging still describe all search matches. As a role without `files.view`, confirm persisted OCR/import options are absent. Delay or fail a status read while a persisted-job filter is selected; confirm no unrelated rows appear and guidance says loading/unavailable, then retry and verify matching rows. Confirm the local demo explicitly marks durable import job tracking unsupported. |
| BE-06 Admin sidecar OCR backfill | On a disposable SQL Server database with FTS configured, seed legacy OCR sidecars with valid nonblank pages, blank pages, malformed JSON, missing sidecars and a concurrent correction candidate. Confirm non-admin and anonymous callers are denied and Admin succeeds. Invoke with default, 1, 100 and greater-than-100 batch sizes; each response must report counts, a forward continuation cursor and `HasMore`, while no request scans more than 100 document rows. Continue until `HasMore=false`; verify valid sidecars materialize into `OcrPagesJson`, blank/malformed/missing files are skipped, and concurrent saved correction remains authoritative. Repeat the same complete run and confirm it is idempotent. Verify full-text and fallback registry search return only authorized latest-version OCR matches, with no stale/deleted content. Confirm no API-startup sweep or broad sidecar read is triggered. |

Batch 44 production builds passed: frontend `pnpm build` passed with 5,277 modules (existing SignalR annotation and empty `pretext` chunk warnings); API `dotnet build` passed with 0 errors and 2 existing nullable warnings, compiling the test project without executing it. No tests, SQL, HTTP/API runtime, migration, browser, lint or format checks were run. Manual SQL/search and worklist acceptance remains pending.

## Batch 43 — built-PDF text provenance and review queue recovery; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-04 built-PDF snapshot source link | Open a built PDF with `approved_scan_pages` provenance and move between output pages. Confirm the OCR pane labels text as a build-time snapshot and each page's link opens the matching source scan ID in Studio. Confirm the return path brings the operator back to the same reader/source/page. Open a derivative without scan provenance and verify it shows the snapshot notice without a link. As a user without `studio.use`, confirm the source link is absent while the snapshot label remains. |
| FE-13 review queue stale-data recovery | Load the global review queue successfully, then force the next refresh to fail. Verify retained rows, totals, per-page counts and pagination disappear while the heading/error panel clearly says the queue is unavailable. Restore the service and use Retry; verify authoritative rows/counts return. Separately confirm a valid empty response still shows “Nothing to review.” |

Batch 43 frontend production build passed after fixing a missing JSX fallback branch in the review queue conditional. The successful build transformed 5,277 modules with the existing SignalR annotation and empty `pretext` chunk warnings. No tests, browser, API, SQL, lint, or format checks were run. Manual acceptance remains pending.

## Batch 42 — consistent scan OCR status in Reader and Studio; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-04 shared scan OCR activity | Start a scan OCR job in the workspace Reader and open the same scan in Studio while it runs. Confirm both views report the same source revision, original/processed variant, stage and committed page count. Verify page navigation remains usable. Complete with a recognized page, blank page, preserved correction, partial failure and terminal failure; both views must show matching outcomes and keep the prior saved text available where no new result was saved. Reopen after completion and confirm the persisted status is recovered. |

Batch 42 frontend production build passed with 5,277 modules (existing SignalR annotation and empty `pretext` chunk warnings). No tests, browser, lint, format, API or SQL checks were run. Cross-view manual acceptance remains pending.

## Batch 39 — Reader, Studio retries, OCR metadata and live API gate; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 mutually exclusive OCR and Compare inspectors | In a Studio workspace with a processed page, open OCR text, then Compare; confirm the OCR panel closes when the original copy loads and the selected page/`page=` URL stay unchanged. Open OCR while Compare is visible; confirm Compare closes before OCR appears. Exercise a slow or failed original-image read and confirm the two inspectors never overlap and existing OCR remains visible on failure. Capture 1280×720 and 1440×900 in light/dark with the desktop rail visible, then 1024px, 768px and 390px with the stacked layout; verify the canvas and Compare’s Original/Processed panes remain legible. Repeat with a 150-page workspace after jumping to a middle page. |
| FE-02 source choice while OCR text is open | Open OCR text for an older attachment/build with several source versions and long/duplicate filenames. Confirm the source/version selector remains usable while the version rail is hidden, the selected source/page context is visible, and changing source preserves the page where available. Check 1280px, 768px, 390px, keyboard selection and 200% zoom; confirm OCR and Full page navigation retain the selected source/page. |
| FE-06 Find progress, cancellation and stale cache | In a multi-page PDF with embedded text and saved OCR, run Find for a mixed-script term and confirm the current page/total advances, then open a result and confirm its page and PDF/OCR source label. Start another Find over a 100+ page fixture and cancel mid-scan; confirm no partial hits or later results appear, then search again and confirm it completes. While a PDF page extraction is in flight, change source or navigate away and confirm late text is not retained in the abandoned reader cache. Repeat cancellation with Copy all; verify the clipboard is unchanged and the next Find/Copy operation works. Confirm a true no-match remains distinct from saved-OCR refresh failure; PDF text-layer extraction errors are currently shown as no-match and remain a known limitation. |
| FE-13 review child-query failure and selection recovery | Open a file review route, force the scan list read to fail, and verify Retry/error is visible while bulk approval/rejection controls are unavailable; successful retry must show pages, not an interim empty state. Explicitly deselect one pending page, cause another desk to add a pending page, then cause review to return a conflict or lose its response; reload summaries and confirm only the submitted ID+version set stays selected, while new/revised pages require deliberate selection. |
| FE-19 entity query lifecycle | Navigate quickly between two file detail/review routes and confirm late reads from the old file never appear under the new heading and old realtime entity groups are released. Keep a return receipt open while another desk changes its issue state; confirm both selected receipt and paged open-receipt list refresh. Repeat with API and local mode, reconnect and sign-out/account switch. |
| BE-01 attachment OCR metadata mapping | Read a current exact/latest attachment job and confirm captured engine, languages and safe model label reach the UI without storage paths. Map a legacy job with null snapshot fields and confirm the UI handles null. Change global OCR configuration after a job is queued and verify the job's worker uses its captured values; apply the additive migration only in the disposable SQL database. |
| BE-16A local SignalR logout cleanup | Connect two tabs under the same `jti`, subscribe one to dashboard and file resource groups, log out, and verify both clients clear auth and disconnect. Force the prompt event send to fail and confirm subsequent broad/resource notifications exclude the revoked connection while group cleanup retries. Also verify expired/role-changed sessions fail closed. Repeat on multiple API instances to record the known cross-node inventory limitation; do not treat a successful single-node run as multi-node proof. |
| BE-11 stable build-operation retry | Apply `20261207160000_AddDeliverableBuildOperationId` on a disposable SQL Server database. POST a build with one `operationId`, then replay the same body/ID after a simulated lost response; both responses must identify the same derivative ID, SHA-256, page count and immutable lineage, with one derivative row and one referenced blob. Repeat with harmless whitespace around filename/remarks and confirm canonicalization treats it as the same payload. Reuse the ID with a changed filename, then with changed remarks; each must return a clear operationId validation error, preserve the original row/status/lineage, and create/delete no second deliverable blob. Replay after source pages change and after the derivative has been approved/rejected; return the original revision without rebuilding, resetting review status or changing lineage. Submit two same-file POSTs with the same ID concurrently; confirm exactly one winner derivative and no unreferenced loser blob, including when source-set change makes one request stale. Submit distinct IDs over unchanged pages and confirm separate deliberate revisions, each with its own stored operation ID and source lineage. Confirm historical derivatives remain null and can coexist, and different files may use the same operation ID. Check old callers without an ID remain accepted but do not claim their retries are deduplicated. In `VITE_API_MODE=local`, repeat matching and changed-payload replays and confirm the same one-row/error behavior. In the Studio, submit a named build with remarks, simulate a lost response after the API commits, then reload before retry; confirm the pending ID, exact trimmed filename and remarks are restored and locked, and the retry returns the original derivative. Confirm the saved request is cleared only after success or explicit cancel. |
| BE-18 required live contract invocation | Start the API against an isolated, disposable SQL Server database with the intended feature profile, then run `pnpm test:api-contract:required` from `record-room-frontend`. Confirm the frontend/API contract scenarios complete against HTTP responses. Stop the API and repeat: the command must fail visibly with a required-API-unreachable error instead of succeeding with skipped scenarios. Run ordinary `pnpm test` offline separately to confirm its documented skip remains compatible. This command does not replace `dotnet-api/scripts/test-api.ps1`, the DMS-only/barcode profile matrix, or SQL Server FTS/concurrency checks; those remain separate BE-18 acceptance work. |

Production builds passed for Batch 39: frontend `pnpm build` completed with 5,276 modules and the existing SignalR annotation/empty `pretext` warnings; API `dotnet build` passed with 0 warnings and 0 errors after correcting compile issues in newly added test source. API build compiled the test project but did not execute tests. No SQL Server, migration, API/HTTP, browser, screenshot, lint, format, or test command was run. All manual cases in this batch remain pending.

## Batch 38 — Studio order/approval safety, OCR recovery and operator gaps; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-03 partial attachment OCR outcomes | Run an 8-page API OCR fixture with recognized pages, a genuine blank, one recoverable page failure and a later successful page. Confirm completed/blank/failed counters and affected page numbers are shown, terminal status says partial when failures remain, and the authorized “Retry OCR” action clearly reruns the attachment including failed pages. Verify existing text on a failed page is preserved, progress advances from actual outcomes, newly saved text appears after navigating between pages and reload, and a fully successful or all-blank run is not mislabeled partial. |
| FE-12 Studio order-only revision | Dirty a local Studio reorder. Allow OCR/status-only changes on those pages and confirm the local order remains saveable without a false conflict. Then add/remove a page from another desk and confirm the draft is preserved but Save is blocked until the authoritative order is reloaded. Repeat with a competing reorder, an exact full-page permutation, a stale revision, and API/local modes. Verify review, replace and reset still use the broader workspace revision. |
| FE-20 return receipt pagination | Create more than 100 open receipts. Search across borrower, receipt number and file terms; confirm the return picker can reach results beyond the first page, page size is bounded at 50, Previous/Next disable at boundaries, changing the search returns to page 1, and displayed counts explicitly refer to the current page. Select a later-page receipt and confirm return selection/submit targets the correct receipt. |
| FE-31 navigation capability parity | As issue-only, return-only, both and neither roles, check the Movement log tab, route and palette agree. Confirm denied roles cannot open the route directly. Change a feature flag and revoke a permission while signed in; verify stale actions disappear or fail closed and the API denies the operation. Sign out/in as another account and confirm no prior subject/query recents appear. |
| FE-31 approved Studio controls | For Approved and Active scan rows, verify preview, compare, OCR viewing and download remain available while rotate, enhance, revert, duplicate, delete and OCR rerun controls are hidden and handlers are inert. Confirm the explanation states approved pages are immutable. Non-admin reset/replacement must preserve protected pages; Admin replacement/removal remains available with explicit confirmation. |
| BE-09 approved source immutability | On SQL Server, use two desks: race review against rotate/enhance/revert and against manual OCR save, explicit rerun and queued OCR completion. If review commits first, later source/text writes must fail without changing the approved page or built PDF input. If edit wins, review using the older workspace revision must conflict. Confirm the UI preserves the operator draft and the conflict includes current status/revision. |
| BE-02 interrupted OCR recovery | In isolated SQL Server/Hangfire, create stale attachment and scan jobs at attempt 2 and 3. Attempt 2 must be dispatchable and claimable as attempt 3; an interrupted attempt 3 must become terminal Failed with `interrupted_attempts_exhausted` and stop recurring dispatch. Run overlapping and repeated reconcilers before a worker claim; confirm `LastEnqueuedAt` reservation/cooldown prevents queue floods, failed enqueue can retry after cooldown, and attachment recovery handles at most 100 rows per sweep. Verify ordinary transient retry counts/delays and duplicate claims remain safe. |
| BE-16 production deployment config | On a disposable production-profile staging host, deploy and confirm Swagger remains off even when an older env file enabled it, no demo password is printed or works, and a clean database can receive a one-time configured bootstrap admin before business data exists. Remove bootstrap secrets and confirm later startup does not recreate/reset the account. Verify `/api/health`, worker/storage/OCR gates and documented dependencies. Record the current `db_owner` grant as an unresolved least-privilege risk; do not claim least privilege until a separate migration/Hangfire identity plan passes staging. Rehearse paired SQL/document restore separately using the runbook. |

## Batch 41 — Studio page search and version defaults; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 Studio page search | In a large workspace, use only the keyboard to search by composition position, PDF page number, filename, review status and OCR saved/no-text state. Confirm the match count updates, each filtered card retains its original composition position, opening a result selects the correct scan, no-match copy is clear, and Clear search restores the complete grid. Start a search and confirm Reorder is disabled; clear it and confirm reordering is enabled. Verify narrow-screen layout and that search never changes page order. |
| FE-07 default version marker | With multiple Approved sources and a newer Pending/Rejected derivative, confirm Default marks only the newest Approved source used by automatic fallback. Explicitly select a different source and confirm Selected and Default communicate distinct states. Include an upload and build with the same numeric ID to confirm their labels and source-qualified URLs remain distinct. Check narrow wrapping and screen-reader label. |

Batch 41 frontend production build passed with 5,276 modules (existing SignalR annotation and empty `pretext` chunk warnings). No tests, browser, lint, format, or API checks were run. Manual acceptance remains pending.

## Batch 40 — reader extraction, attachment recovery and OCR baseline; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-06 PDF text extraction failures | In a PDF with multiple pages, make one PDF text-layer read fail while another page is readable and saved OCR remains available. Search for a term found only in the OCR on the failed page and another term found in readable PDF text; both matches must remain listed, and the status must report the failed page count. Search a term with no match in readable pages while at least one page fails; confirm the status says results are incomplete due to PDF text extraction and does not claim a definitive no-match. With no extraction failures, verify genuine no-match wording remains unchanged. Separately make the saved OCR snapshot request fail and confirm its warning stays distinct from the PDF extraction warning/count; readable PDF matches still appear. Cancel during a slow failed extraction and switch source/unmount during extraction; confirm neither publishes partial/stale results or changes later searches. |
| FE-06 Copy all extraction failures | In a multi-page PDF with saved OCR on one page and readable PDF text on another, force a text-layer extraction failure on a third page. Copy all must retain the saved OCR and readable PDF text, report the number of unreadable PDF pages, and avoid a full-success message. Repeat with no text on the remaining pages and confirm the no-text status includes the extraction failure count. Confirm deliberate blank corrections remain omitted, successful Copy all keeps its normal confirmation, and cancellation or source change never writes partial/stale text to the clipboard. |
| FE-11 account-scoped reload recovery | Register multiple PDFs and images, interrupt one transfer, reload `/files/new`, and confirm a retry/review-only panel returns for the same account. Reselect the original file and verify metadata plus SHA-256 before any retry. Confirm the UI reconciles server documents by record-scoped upload operation ID and scans by the saved scan ID or unique reserved page; exact committed content becomes Stored without another upload, mismatch/missing/ambiguous targets stop for inspection, and a clear target retries with the same operation ID. Confirm unresolved work blocks creating another record, successful completion clears recovery, dismissal is explicit, and another account sees none of its record/file metadata. Verify a role without `digitization.upload` cannot retry, and check the 50-item/64 KiB recovery bounds plus storage unavailable/full behavior. |
| BE-05 opt-in OCR smoke baseline | With approved local native dependencies only, run `NativeOcrTests` with `RR_TEST_TESSERACT` set for Tesseract, and `RR_TEST_PADDLE_PYTHON` plus `RR_TEST_PADDLE_MODELS` set to a provisioned local Paddle environment/model directory. Confirm each provider emits its structured engine/model/language/elapsed/outcome/marker record, recognizes both the Hindi and English expected markers, and makes no network model fetch. Run without each provider's required environment and confirm the corresponding case is explicitly skipped. Set a configured but unusable binary, Python environment, or model directory and confirm the enabled case fails with the provider unavailable/error surfaced rather than passing as blank. Repeat the Paddle case and note its first-call timing includes worker/model startup. Treat this marker smoke check as a harness check only; it does not establish CER/WER, representative corpus quality, memory use, or a provider-default decision. |

Batch 40 production builds passed: frontend `pnpm build` completed with 5,276 modules (existing SignalR annotation and empty `pretext` chunk warnings); API `dotnet build` passed with 0 errors and the 2 existing nullable warnings. API test sources compiled as part of the build but were not executed. No tests, SQL Server, migrations, API/HTTP runtime, browser, lint, or format checks were run. Manual acceptance remains pending.

Batch 38 production builds passed: frontend `pnpm build` passed with 5,276 modules (existing SignalR annotation and empty `pretext` chunk warnings); API `dotnet build` passed with 0 errors and the 2 existing nullable warnings. The first API build caught a local-variable name collision, which was corrected before the successful build. API test sources compiled as part of the build, but no tests were executed. No SQL Server, API/HTTP, browser, lint or formatting checks were run. All runtime and manual checks in this table remain pending until the final test phase.

Implementation commit `56ef388` (`fix(gaps): tighten OCR and Studio workflows`) was pushed to `origin/v2c`. For manual testing after all 53 implementation scopes are addressed, begin with the Batch 38 checklist above; the SQL Server two-desk cases are intentionally deferred.

## Batch 37 — live OCR conflicts and replay-safe issue creation; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-05 workspace OCR live revision conflict | Open a scan OCR draft and make it dirty. In a second session, save a newer OCR correction, then refresh the selected page data while keeping the first draft open. Confirm latest text/source revision is shown, Save is disabled, and the draft text is retained. Choose “Keep my draft for latest version”; confirm it rebases to the displayed revisions and Save becomes available. Repeat with a processed-source change and with a saved deliberate blank; a refresh with no revision change must not conflict. |
| BE-04 unknown PDF page-number bound | Apply the current migrations to a disposable database. Use an encrypted/uncountable PDF with null page count and try correction at page 100 and 101; 100 is accepted by the conservative fallback, 101 is rejected without changing stored text or OCR revision. For a PDF with known count 2, accept page 2 and reject page 3. Confirm manual blank correction still survives rerun. Note that page numbers 1–100 are not proven to physically exist when the count is unknown. |
| BE-08 issue-create replay | Apply `20261207150000_AddIssueCreateOperations`. Submit an issue with one request GUID, simulate a lost successful response, then retry identical payload/GUID: confirm the same receipt ID/number and one operation row. Reuse the GUID with changed borrower, file list, due date or purpose: expect 409 and no new receipt. Use a new GUID on a file already issued by another request: expect the existing active-file 409. Verify issuer A cannot replay/read issuer B's operation key; race two identical requests on SQL Server; verify receipt, line, movement, audit and operation row commit atomically. From both issue screens, confirm unchanged retries keep the GUID and a successful new attempt gets a fresh GUID. |

Batch 37 production builds passed: frontend `pnpm build` transformed 5,276 modules with existing SignalR and empty `pretext` warnings; API `dotnet build` passed with 0 errors and 2 existing nullable warnings. API test project compiled, but no tests were executed. No SQL, migration application, API requests, browser checks, lint or formatting ran. FE-05, BE-04 and BE-08 remain PARTIAL pending remaining scope and final acceptance.

Implementation commit `672128d77120ae0234eb82d9b03166441edc927c` (`fix(gaps): guard OCR edits and replay issue creates`) was pushed to `origin/v2c`. No runtime checks were run.

## Batch 36 — exact lookup failures and movement read authorization; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-01 OCR persistence smoke | On the disposable local API with an OCR worker, configure the existing `RR_SMOKE_FRONTEND_URL`, `RR_SMOKE_API_URL`, `RR_SMOKE_USER`, `RR_SMOKE_PASSWORD`, and `RR_SMOKE_OCR=1`; later run `pnpm test:reader-smoke`. Confirm the accepted OCR job ID is polled directly to terminal completion, its exact page-2 unique marker is in the persisted snapshot, and the marker remains visible in the page-2 OCR panel after reload. Confirm temporary records/scans are cleaned up on success and failure. This smoke was not run during implementation. |
| FE-19 receipt lookup semantics | Open an existing receipt, then a nonexistent receipt. Existing data renders; a resolved 404 shows the not-found state rather than a loading skeleton. Exercise 401, 403, 500 and API-offline lookup: each must show the existing error and Retry path, and Retry must recover when the service returns. `tests/http-issue-lookup-errors.test.ts` was added for 404/401/403/500/network cases and remains unexecuted until final testing. |
| BE-07 file movement authorization | Directly request `GET /api/movements/file/{fileId}` with no token, a signed-in role without `files.view`, and a role with `files.view`. Confirm denial for the first two and only that record's movement history for the permitted user. Revoke the grant and confirm the next request is denied. No SQL migration is involved. |

Batch 36 production builds passed: frontend `pnpm build` transformed 5,276 modules with the existing SignalR annotation and empty `pretext` chunk warnings; API `dotnet build` passed with 0 errors and the 2 existing nullable warnings. No tests, API/HTTP calls, SQL, browser, smoke, lint or format checks were run. FE-01 and FE-19 gained implementation slices; BE-07 gained the file movement grant. All remain PARTIAL pending outstanding scope and final manual/runtime acceptance.

Implementation commit `21a72d981d4348135436bae904909ba50cc1428a` (`fix(gaps): preserve lookup errors and movement access`) was pushed to `origin/v2c`. No runtime checks were run.

## Batch 35 — resumable imports and registration recovery; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 Studio responsive composition rail | With 1, 10 and 150 pages, select a middle page and verify the URL, page selector, Previous/Next and rail selection remain synchronized. Capture 1024px and just-below-1280px (stacked preview/inspector; no persistent rail), then 1280px+ (rail, preview and optional inspector side by side). Check light/dark, narrow toolbar wrapping, keyboard focus and rail scrolling. |
| FE-11 account-scoped attachment recovery | Register multiple attachments, interrupt one upload, reload `/files/new`, reselect the same file and confirm metadata plus SHA-256 match before retrying with the same operation ID. Select a same-name/size file with different bytes and confirm retry is refused. Confirm success clears saved recovery only after every item is stored; unresolved recovery blocks creating another record unless deliberately dismissed. Switch accounts during a delayed create/upload response and confirm the previous account's record ID, filename, status, completed-result card and selected file never appear in the new account's UI; switch back and confirm the account-scoped recovery remains. Dismiss explicitly and confirm it no longer appears. Test browser storage unavailable/full as best-effort behavior. |
| FE-11 reserved scan reconciliation | Interrupt after scan-row creation but before its image upload response is confirmed. Confirm recovery retains the reserved page number. Reselect the original image and resume; the UI must find exactly one empty scan row with that page number and filename, attach the image to that row with the original operation ID, and avoid adding a second row. Confirm no-match and ambiguous-match cases stop and instruct the operator to inspect the record. |
| BE-03B same-job page checkpoint recovery | Apply migrations on disposable SQL Server, import a multi-page PDF, then stop a worker between page commits and allow stale-job recovery. Confirm already committed source page indexes are skipped, each new row advances durable `PagesImported`, and one job cannot duplicate a source page index. Confirm the same job resumes while an explicit new request creates a distinct job. Exercise failure after blob save but before row commit and inspect/clean any orphan blob. Confirm totals, source hash/version guard, lineage, audit count and terminal status. Race recovery workers and verify no duplicate lineage rows. |

Batch 35 production builds passed: frontend `pnpm build` transformed 5,276 modules (existing SignalR annotation and empty `pretext` chunk warnings); API `dotnet build` passed with 0 errors (one run reported the two existing nullable warnings; the final incremental build reported 0 warnings). No tests, lint, format, HTTP/API calls, SQL, migrations, browser checks or screenshots were run. Frontend recovery received independent read-only Luna review; the reported overwrite, account-switch clearing and scan-reconciliation gaps were addressed before the final build. Manual acceptance remains pending.

Implementation commit `e4a24c9d200e5177d0d532efd10a6c7e05a0348b` (`fix(gaps): resume imports and attachment uploads`) was pushed to `origin/v2c`. No runtime checks were run.

## Batch 34 — workspace OCR history and import page lineage; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-04 workspace OCR activity by page | Queue OCR on one page, navigate away, and confirm its persisted job remains discoverable with page/version, original/processed source revision, progress and failure/partial-save details. Use a workspace with more than 8 other scan rows; confirm only 8 are checked at a time, Previous/Load next expose every range, selection/page changes keep the correct range, and the panel describes the current batch. Run multiple jobs and confirm background status polls at the slower interval while the selected page remains responsive; reconnect/online refresh should update the active row. Retry a failed page as `studio.use`, then as a user without it; ensure last saved text remains and queue errors are clear. |
| FE-12 Studio refresh source review | Manually verify a deep link to page 241+, including its selected preview when its grid thumbnail is outside the visible queue. Reorder locally while OCR/import updates arrive; confirm order survives and a real server-order/membership change produces the existing conflict. Confirm failed refresh keeps stale data and retry, Previous/Next and URL `page=` preserve selection, and rotate/revert updates the matching preview through grid, lightbox and built PDF. This batch made no FE-12 code change; the review found current code already covers those seams. |
| BE-03B import page lineage | Apply `20261207110000_AddStudioPdfPageLineage` on the disposable SQL Server database. Import a multi-page PDF and verify each row stores the exact job ID, 1-based source `PageIndex` and source `PageCount`; confirm existing scan rows remain null. Re-import deliberately and confirm a new job can have the same source page numbers. Confirm one job cannot persist duplicate source page indices and an import retry retains source version/hash checks, OCR outcomes and manual corrections. Inspect rollback/failure for no orphan rows. Per-page checkpoints and public lineage DTOs remain unimplemented. |

Commit `8401071` (`feat(gaps): track OCR activity and import lineage`) is pushed to `origin/v2c`. Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution (0 errors; incremental pass reported 0 warnings). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

## Batch 33 — Studio navigation, upload concurrency and live permission revocation; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 Studio composition rail | In Studio with 1, 10 and 150 pages, open a middle page and confirm the desktop rail shows composition position, page/version, filename and status, highlights the current item, scrolls it into view, and tracks `page=`. Navigate with mouse and keyboard, then use Previous/Next and the direct selector; confirm canvas, OCR, compare, URL and selected rail item stay synchronized. Check 1280×720, 1024px, 768px and 390px in light/dark with OCR/compare open; confirm the rail hides on narrow layouts, the direct selector remains usable, and the canvas/inspector do not become cramped. Verify permissions, reorder, review and build actions are unchanged. |
| BE-10 page upload concurrency | Apply migrations to a disposable SQL Server database. Race two distinct operation IDs against one blank scan page and confirm one fills the row while the other creates the next version; repeat against a page with an existing document. Race identical same-ID uploads and confirm one result/receipt; race same ID with changed content and confirm the loser gets a conflict without removing the committed blob. Verify receipt result IDs, versions, audits and private blobs. Upload two separate pages simultaneously to confirm lock scope is per barcode/page. Writers outside `FileScansService` and non-SQL providers remain outside the SQL lock guarantee. |
| BE-07B same-node live permission revocation | Keep two connections for the updated role and one for another role live. Revoke a subscribed capability and confirm the denied group stops receiving events immediately, while public/dashboard and still-authorized scopes remain. Re-grant it, call Subscribe again on the same connection and confirm the group rejoins; disconnect/reconnect and confirm normal grant checks. Race Subscribe with revoke repeatedly to confirm no stale group survives. Repeat for broad and resource file/digitization groups. Cross-node revocation remains open. |

Commit `37d9a32` (`fix(gaps): guard Studio and upload concurrency`) is pushed to `origin/v2c`. Frontend and API production builds passed. Frontend transformed 5,275 modules with the existing SignalR annotation and empty `pretext` chunk warnings. The API solution build passed with 0 errors and 2 existing nullable warnings (`Program.cs` Redis registration and `RateLimitMiddleware.cs`). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

## Batch 32 — OCR, reader and storage recovery improvements; 2026-12-07

| Finding | Manual acceptance checklist |
|---|---|
| FE-10 Studio OCR coverage and page-state clarity | Prepare a workspace whose latest pages include saved OCR text, OCR processing, and no saved text; include an older version for one page with different OCR state. Confirm the overview count and OCR/review step count only latest composition pages, and each page card shows “OCR: Text saved”, “OCR: Processing” or “OCR: No text saved” correctly. Confirm “No text saved” is not presented as an OCR failure. Open pages from the rail and verify the OCR text/action uses the same page and existing saved content; check that order position and review status remain clear. Capture 1280×720, 768px and 390px in light and dark, checking badge/detail wrapping, text contrast and keyboard/screen-reader reading order. |
| FE-02 reader source rail clarity | On Document, open a non-latest upload/build at page 2, then switch sources in the version rail. Confirm only the open source shows “Selected”, the source kind/version metadata remains readable with duplicate and long filenames, and the selected source/page stays consistent with the URL. Repeat at 1280px, 768px, 390px and 200% zoom; use keyboard only and a screen reader to confirm each source action announces its source, filename, version and selected state. Confirm OCR and Full page navigation preserve the selected source and page. |
| FE-03 reader OCR activity continuation | At 390px, open OCR for an attachment with no prior job. Confirm activity identifies the current attachment, shows the no-run state, and keeps an authorized rerun action above the page/text panels. Start rerun and switch between Page and OCR text while queued/running; confirm status and actual page counts remain visible, rerun is disabled while active, and page navigation remains usable. Confirm terminal complete/failed state and counts; use Refresh status after a read error. Verify last saved text remains after failure and newly committed text appears after success. Switch attachment versions while polling/request is in flight, then return/reload/reconnect; confirm status and text stay scoped to the exact attachment. As read-only user confirm activity remains visible while rerun is absent. Check 768px/desktop wrapping, light/dark, keyboard and screen-reader announcements. |
| BE-07 attachment/document route continuation | With users that have and lack `files.view`, directly request attachment list, content, OCR snapshot, latest/exact OCR job, and latest/exact Studio import job; expect allowed reads only with the grant. Use document and job IDs from another file and confirm no data/status is returned. Queue a Studio import, delete that attachment while retaining its parent file, then directly request latest and exact Studio import status using the deleted attachment ID; both must return 404. Confirm the same job remains readable only through its existing attachment before deletion, and all valid attachment content/OCR reads continue to work. |
| BE-06 sidecar OCR indexing | Seed an attachment with `OcrPagesJson` null and a private `<GUID>.ocr.json` sidecar. Read its OCR snapshot and confirm the same page map/revision is returned and JSON materializes; search for a term found only there and confirm OCR match attribution and newest-version behavior. Race materialization with correction and confirm corrected JSON wins; absent/empty/malformed sidecars stay unindexed and repeated reads are idempotent. Verify `Search__UseFullText=false`, then run the FTS case on SQL Server after index population. |

### BE-12 periodic abandoned upload-write cleanup

- Start the API with an isolated private document root. Create a valid, recognizable `.recordroom-write-{32-hex-guid}.tmp` file older than 24 hours and confirm startup cleanup removes it.
- While the API remains running, create another matching stale temp file. Within one 15-minute cleanup interval, confirm it is removed and the API logs the number of removed pending writes.
- Create a matching temp file newer than 24 hours and confirm it remains after a cleanup interval.
- Hold an exclusive write handle to an old matching temp file while a sweep runs. Confirm the sweep leaves it in place, then releases and removes it during a later sweep after the handle closes.
- Create normal GUID-named document blobs, OCR sidecars, malformed pending names and pending-looking files in a child directory. Confirm cleanup leaves each untouched.
- Deny enumeration/deletion access to the root or a candidate and confirm cleanup logs/defers the failure without terminating API hosting. Restore access and confirm a later sweep can continue.
- Repeat on Windows and the Linux deployment target. Confirm the configured private root remains the only searched directory.

This slice only reclaims abandoned upload temporary files. SQL/blob orphan reconciliation, failed published-blob deletion, low-storage recovery, ACL review, concurrent-instance cleanup semantics, and coordinated database/blob backup and restore remain open under BE-12.

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). `dotnet build` initially found four constructor call sites in test fixtures missing the newly required logger dependency; those fixtures now supply `NullLogger`, and the subsequent full solution build passed (0 errors, 0 warnings reported). Commit `b197762` (`fix(gaps): improve OCR and document workflows`) is pushed to `origin/v2c`. No tests were executed; no API/SQL or browser checks/screenshots were run.

## Batch 31 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). The first API build caught four nullable-value return errors in ambiguous upload-commit recovery; the guard now unwraps only when a recovered result exists. `dotnet build` then passed for the full solution (0 errors, 2 existing nullable warnings in `Program.cs` and `RateLimitMiddleware.cs`). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| FE-21 barcode target lookup | Search for a file beyond the first 50/200 targets, navigate result pages and queue that exact target. Check zero matches, no available targets, loading and read failures; the selector should disable until a target is available and Retry should recover errors. Verify barcode.print users see queue controls while preview-only users do not, and compare role/feature combinations. |
| BE-10 page-scan upload idempotency | Apply `20261207140000_AddScanUploadOperations` in the disposable SQL database. Create one scan and upload an image with a stable operation ID. Drop the response and replay the same payload; confirm one stored document and stable target, with OCR redispatched if the saved scan remains Processing. Reuse the operation ID with changed content/filename or a different scan and confirm conflict. Race two requests in SQL Server, inspect private blobs and verify intentional new operations can still replace/create a document per policy. Also test two distinct operation IDs racing the same blank target; that race remains an open issue. |
| BE-19 retired sample endpoint | Start the built API and confirm the unused `/WeatherForecast` sample route is no longer mapped and the DMS API health/config and documented OCR routes remain available. Search the published OpenAPI document for stale forecast schemas/operations. |

Commit `889adc4` (`fix(gaps): make scan uploads replay-safe`) is pushed to `origin/v2c`. No test or runtime validation was performed.

## Batch 30 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| FE-14 attachment OCR and Studio import worklist | Seed visible records with PDF attachments whose latest persisted jobs are Requested, Queued, Running, Failed and Completed; compare row badges and page counts to exact API job records. Confirm they remain distinct from `ImportToStudio` flags, scan page processing and review. Trigger active OCR/import and verify status refresh follows 3s→6s→12s→24s→30s backoff and stops on completion or page/filter/unmount. Check Retry after query failure, files.view authorization, URL search/page preservation, N+1 request cap, local-mode unsupported copy and zero-document records. Job records older than each document's latest remain outside this summary. |

The API solution was not changed in this batch. Commit `b81ef48` (`feat(frontend): show persisted Studio import states`) is pushed to `origin/v2c`. Use these checks during the final manual pass; no SQL work was performed in this batch.

## Batch 29 — build-only implementation; 2026-12-07

Build evidence: the first `pnpm build` found unsupported `title` props on `Badge`; the shared Badge now accepts an optional title and the second `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| FE-10 Studio current-step hierarchy | Capture overview at 1280×720, 768px and 390px in light and dark. Verify exactly the current step has the accent outline and label, completed steps show checkmarks/success styling, and pending/failure steps stay neutral. Try all four workflow states and check contrast, wrapping and screen reader text. |
| FE-16 truthful OCR search | Run exact metadata, scan-page OCR-only, newest attachment OCR-only and combined metadata/OCR queries in API mode; confirm badges only appear for OCR-only results. Run local mode and confirm wording does not imply attachment OCR support there. Confirm legacy sidecar-only text and PDF binary text limitations are accurately disclosed. Check keyboard/mobile result layouts. |

Commit `31c1bff` (`fix(frontend): clarify Studio and OCR search states`) is pushed to `origin/v2c`. Use these checks during the final manual pass; no SQL work was performed in this batch.

## Batch 28 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution with 0 errors and two existing nullable warnings (`Program.cs` Redis registration, `RateLimitMiddleware.cs`). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| BE-03B durable Studio PDF import | On SQL Server, request import for one exact PDF and verify deduplicated active requests return one job. Observe Requested→Running→Completed and page totals; confirm imported rows and completed job commit together once. Change the document version/hash before dispatch and expect a safe source-change failure with no imported rows. Simulate OCR unavailable but readable PDF and confirm pages import with OCR failure distinguished. Stop the worker while rasterizing; after stale recovery verify no duplicate rows and inspect orphan page blobs. Check two concurrent workers, failed enqueue recovery, 100-job reconciliation cap, source ownership, page order, existing corrections and job read authorization. |
| FE-31 return path | Open a signed-out `/files/{id}/ocr?v=document%3A5&p=2` link with a fragment, sign in and confirm exact source/page/fragment is restored. Repeat through a permission guard. Try external/protocol-relative/control-character/overlong paths and confirm the safe default is used. Check normal browser Back after return. |

The API solution compiled with the test project, but no tests were executed. Commit `e3743d6` (`feat(gaps): dispatch Studio imports and preserve reader links`) is pushed to `origin/v2c`. Use these checks during the final manual pass; the SQL scenarios were not run in this batch.

## Batch 27 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| FE-21 barcode permissions | Visit the barcode page as users with and without `barcodes.print`. Without print permission, confirm preview remains usable but print sheet, queue, queue history and Mark printed actions are absent, with clear guidance. With permission, queue, inspect and mark a label printed. Revoke capability while the page is open and confirm protected actions fail closed; separately verify global barcode feature-off route behavior. |

Commit `bbedff8` (`fix(frontend): gate barcode print actions`) is pushed to `origin/v2c`. Use these checks during the final manual pass; no SQL work was performed in this batch.

## Batch 26 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution with 0 errors and two existing nullable warnings (`Program.cs` Redis registration, `RateLimitMiddleware.cs`). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| BE-06 exact identity ranking and stable pages | In SQL Server, query an exact barcode/file-number/e-office match alongside prefix, OCR and metadata matches under multiple selected sort orders. Confirm the exact identity match leads, all matches remain included, totals stay unchanged, and equal sort values are stably ordered by ID across pages. Cover full-text and fallback lanes. |
| BE-12 abandoned pending writes | Place valid and malformed `.recordroom-write-*.tmp` names in the configured private root at under/over 24h ages. Confirm only old exact-GUID names are deleted; young, malformed, open/exclusively locked and normal storage-key files remain. Repeat startup on Windows and Linux; ensure cleanup failure does not block health/startup. |
| FE-02 reader narrow context | At 390px and 768px, check source/version selection and selected source/page context do not collide with reader controls; at desktop ensure they remain aligned. Repeat in light/dark, with long filenames, zoom and text tab. Capture screenshots for the required FE-02 viewer review; no screenshot was taken during implementation. |
| FE-11 retry outcomes | Simulate confirmed upload failure and disconnect after server commit. Confirm the row says failed versus uncertain, shows the exact record/operation ID or scan/page target and keeps retry available. Retry each case and confirm one stored outcome. Verify keyboard/screen-reader label contains the state and target. |

The API solution compiled with the test project, but no tests were executed. Commit `cf2e5b4` (`fix(gaps): improve reader and recovery flows`) is pushed to `origin/v2c`. Use these checks during the final manual pass; no SQL work was performed in this batch.

## Batch 25 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution with 0 errors and two existing nullable warnings (`Program.cs` Redis registration, `RateLimitMiddleware.cs`). No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| BE-06 stable registry pages | Seed records that tie on every sortable value. Request consecutive pages in both sort directions while records remain unchanged; verify no duplicate or omitted row and stable ordering by record ID. Run this on SQL Server alongside search/FTS and fallback lanes. Exact-code priority and legacy sidecar indexing remain open. |
| BE-10 lost upload response | Upload a document with an operation ID, discard the response, retry the same bytes/name/content type/import mode, and confirm the original version is returned with no additional row and no lingering duplicate blob. Reuse the operation ID with changed bytes, filename, mode and record; confirm conflict. Race first attempts in two SQL sessions and inspect temporary/orphan blobs. |
| BE-15 session-specific document access | Open/download the same protected source from two concurrent logins for one actor within two minutes. Confirm each session gets one event and repeated reads only dedupe within its own session. Verify audit contains numeric loginHistoryId but no raw jti/token; close a session, check no active session attribution and ensure a later valid session records separately. Cover attachment, scan, map and derivative routes. |
| FE-16 Rooms & Shelves feature gate | Turn Rooms & Shelves on/off with role profiles. Confirm filters/columns/mobile card/location export fields and lookup calls follow the flag; stale location query parameters do not filter while off and are preserved/restored appropriately when on. Confirm search results and API totals remain accurate. |

The API solution compiled with the test project, but no tests were executed. Commit `81e53e6` (`fix(gaps): harden retries and align registry access`) is pushed to `origin/v2c`. Use these checks during the final manual pass; no SQL work was performed in this batch.

## Batch 24 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the API solution (0 warnings/errors). The first frontend build caught TypeScript inference errors in the new job summary; they were fixed before the passing build. No tests, API calls, SQL scenarios, browser checks or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| BE-07 expanded route matrix | Directly call employee list/departments/detail and managed departments as roles with/without `employees.view`; rooms/detail/areas/layout revisions with/without `locations.view`; barcode payload/validate/QR/jobs list/create/cancel with/without `barcodes.print`; report definitions/data with/without `reports.view`; export separately with/without `reports.export`. Confirm expected status per role and recheck after grant revocation. Preserve the public anonymous route matrix. Also verify mismatched file/document/scan/job/derivative parents remain 404/no data, and valid matching parent works. |
| FE-14 attachment OCR worklist | On a page with multiple files and attachment versions, confirm queued/running/failed latest job counts and row badges match the exact persisted API job records while scan-page processing and review counts stay separate. Verify pending PDF imports retain their own label, a failed OCR status can be retried after read failure, page/search URL state remains, and users without `files.view` receive no attachment job states. Check a long page does not create an unbounded request burst. Failed PDF import jobs without scan rows remain unsupported pending an aggregate API summary. |

Commit `43e38b3` (`fix(gaps): scope worklist states and permissions`) is pushed to `origin/v2c` after build success. Use these checks during the final manual pass; no SQL work was performed in this batch.

## Batch 23 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; known SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution (0 errors, 2 existing nullable warnings in Redis registration and rate limiting). No tests, migrations, SQL requests, browser checks, or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| FE-10 Studio workflow overview | Capture Studio main workspace and page lightbox at 1280×720, 768px and 390px in light/dark. Check four-step overview, file identity, counts, pending import/processing/review labels, and action changes. Try a pending import, review-required workspace, saved order, dirty order, order conflict and refresh failure. Confirm Build PDF is blocked until order is saved or conflict/refresh is resolved; verify Save order is primary when required. Check keyboard/screen reader and dark-canvas contrast. |
| BE-11 large deliverable lineage | Apply `20261207130000_RemoveDerivativeSourceVersionsLimit`. Build from 150+ approved pages and confirm derivative page count, ordered lineage, source hashes/variants and OCR revisions match the exact rendered inputs. A missing/unreadable approved blob must name the page and create no deliverable. Change a source during composition; expect conflict and temporary blob cleanup, then retry after refresh and compare lineage. |
| BE-11 single-winner review | In two SQL Server sessions, submit approve vs reject against one pending derivative with `ExpectedStatus: Pending approval`. Expect one success and one typed 409 with winner status; confirm one reviewer stamp and one review audit. Replay requests after terminal status with both expected pending and current terminal value; both remain 409 and do not mutate the winner. Confirm reject note is mandatory and validation creates no audit/status change. |

Commit `8c57bd7` (`fix(gaps): clarify Studio and protect deliverable review`) is pushed to `origin/v2c`.

## Batch 22 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; known SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution (0 errors, 2 existing nullable warnings in Redis registration and rate limiting). No tests, migration commands, SQL queries, API harness, browser checks, or screenshots were run.

| Finding | Manual checks to run |
|---|---|
| BE-01 attachment engine snapshot | Apply migration `20261207120000_AddAttachmentOcrEngineSnapshot` in the intended SQL environment. Queue an attachment OCR job and verify its DTO and row capture engine, languages and a safe model label without a server filesystem path. Change configured engine/language before a queued job runs and confirm its retry uses the saved snapshot. Confirm pre-migration jobs with null values use current defaults and still complete. |
| FE-10 Studio direct page selection | At 1280×720, 768px and 390px in light/dark, open the Studio lightbox and jump directly among 1, 10 and 150 pages using the selector. Confirm position/page/filename labels, URL-backed page identity, Previous/Next behavior, selected OCR and Compare context, and that selection survives other Studio actions. Capture screenshots. |

Commit `d94dbb5` (`fix(gaps): snapshot attachment OCR engines`) is pushed to `origin/v2c`.

## Batch 21 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,275 modules; known SignalR annotation and empty `pretext` chunk warnings). `dotnet build` passed for the full solution (0 warnings, 0 errors). No tests, lint, formatting, browser checks, API harness, database queries or deployment checks were run.

| Finding | Manual checks to run |
|---|---|
| BE-03 attachment per-page outcomes | Run a multi-page document where one page has a recoverable OCR failure followed by a successful page; confirm the failed page is recorded and later pages still commit. Confirm job counters/revisions and previous saved text on the failed page; retry and verify only failed pages rerun. Confirm timeout, cancellation, malformed/oversize source and unavailable engine stop job-wide. |
| FE-04 workspace OCR panel | Queue OCR, navigate to another page while it runs, return and confirm job is scoped to scan/revision/variant. Refresh or reconnect mid-run and confirm status recovers; inspect completed, partial, blank, correction-skipped and failed outcomes. Compare original and processed sources. In local mode verify deterministic sample wording. |
| FE-17 command palette | As each API role, load until `/auth/me` resolves and confirm only permitted navigation appears. Delay or fail capabilities and confirm commands fail closed. Revoke a capability after opening the palette and try selecting a stale command; navigation must be blocked. Check feature flags, local-role behavior, search filtering and issue-only/return-only movement availability. |
| BE-16 production readiness (existing implementation source-reviewed) | Start with production profile and verify in-memory Hangfire, invalid/unwritable document root and migration failures block startup. Request `/api/health` and check SQL/migration/storage/OCR/Hangfire readiness and 503 behavior; confirm Redis status remains separately reported. Then complete the paired SQL/document backup and isolated restore runbook in staging, verify hashes and persisted job recovery. |
| FE-23 CSV source safeguard | Import representative exported CSVs into Excel and LibreOffice. Check formula markers directly and after whitespace, control characters and BOM; verify Hindi, numeric negatives, dates, commas, quotes and multiline values. HTTP export parity, row scope/cap wording and large-result paging remain separate checks. |

Commit `dd2450b` (`fix(gaps): surface OCR runs and gate commands`) is pushed to `origin/v2c`.

## Batch 20 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,274 modules; SignalR annotation and empty `pretext` chunk warnings only). `dotnet build` passed for the solution, with 2 existing nullable warnings and 0 errors. No tests were run. No lint, formatting, API harness, SQL scenarios, migration application or browser checks were run.

| Finding | Manual checks to run |
|---|---|
| FE-11 attachment retry recovery | Enter registration from Digitization with `intent=digitize`, make one of multiple attachment transfers fail, and confirm the outcome screen remains with stored/failed states and per-item retry. Retry only the failed item, verify it targets the same record and row, then use Open in scan studio. Also check all-success and no-attachment auto-handoff. |
| BE-07 map access | Directly request map list and map content with/without `files.view`; create map metadata with/without `digitization.upload`; upload a map document with/without `digitization.upload`; delete a map with/without `files.edit`. Confirm denied calls return 403, then revoke a grant and repeat. |

Commit `dec0270` (`fix(gaps): retain failed attachment recovery`) is pushed to `origin/v2c`.

## Batch 18 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,274 modules). API project build passed with `dotnet build src/RecordRoom.Api/RecordRoom.Api.csproj -r win-x64 --artifacts-path D:/temp/recordroom-ui-qa/batch18-api` (0 errors, 2 nullable warnings in `Program.cs` and `RateLimitMiddleware.cs`). No tests, lint, formatting, HTTP harness, migration execution, or browser checks were run.

Commit `1fbe3b2` (`fix(gaps): recover OCR and harden Studio workflows`) is pushed to `origin/v2c`. Manual checks are pending for all rows:

| Finding | Manual checks to run |
|---|---|
| FE-02 reader context | At 1280px, tablet and 390px, open a selected older attachment/build and page 2 in Document, Full page and OCR. Confirm source/version/page strip agrees across views, URL selection survives reload and Back/Forward, 200% zoom and keyboard navigation remain usable, long OCR text scrolls independently, and permission-gated Return to Studio preserves the source/page context. |
| FE-05 OCR draft safety | Edit a stored OCR page, trigger a newer OCR revision from another session, and verify the dirty draft stays visible while stale save is blocked. Try copy draft, reload latest including an intentional blank, keep-and-rebase, failed network save, source/page switch and concurrent editor conflict. |
| FE-12 Studio conflict and refresh | Reorder pages without saving, fail a refresh, and confirm visible pages/order remain while Save is disabled. Change order or membership on another desk and confirm conflict identifies affected IDs; reload only after authoritative refresh. Rotate/revert one page during preview load and verify only its preview refreshes. |
| FE-19 scoped realtime | Open unrelated file and digitization queries, publish an update to only one entity, and verify only its query refreshes. Change selected entity and confirm old group is released. Drop/reconnect SignalR and return from sleep; confirm desired groups rejoin and each active query refreshes once. Check browser tab sleep/wake and an exhausted-then-fresh connection. |
| FE-28 atomic reset | Reset a mixed pending/approved workspace as Admin and non-admin. Confirm the exact scope before reset; verify approved pages are retained for non-admins and removals/audit rows are atomic. Race reset against a second desk's add/reorder/review; simulate a lost response and reload. Confirm original attachments and built PDFs remain. Check storage cleanup failure handling/orphan follow-up. |
| BE-02 scan OCR recovery | Exercise job dispatch outage after the durable row is saved, worker termination after claim, stale heartbeat recovery, transient retry/backoff and the three-attempt bound, missing source, disabled/unavailable engine, legacy `Processing` rows with/without bytes, and correction made during OCR. Confirm progress/status and latest text after restart. |
| BE-07B realtime access | For each role, request broad and resource groups with allowed, denied and revoked grants; verify invalid/unknown groups are ignored, 32 total subscription limit, re-subscribe rechecks permission, payload contains no filename/OCR/actor/summary, resource events reach only the matching file/page, and reconnect reauthorizes. Verify multi-instance Redis deployment separately. |
| BE-07 bulk jobs | As users with/without `files.bulkImport`, request both `/api/bulk/jobs` and `/api/bulk/jobs/{id}` directly and through the UI; confirm denied roles cannot read history/detail and permitted import operators retain paging/detail access. |

Build-only acceptance does not mark these items fully done; role, persistence, visual, concurrency and operational checks remain manual-pending.

## Batch 19 — build-only implementation; 2026-12-07

Build evidence: `pnpm build` passed (5,274 modules; known Vite pure-annotation and empty `pretext` chunk warnings only). `dotnet build` passed for the solution, including test-project compilation (0 warnings, 0 errors). No tests were executed. No lint, formatting, migration application, HTTP harness, SQL scenario, or browser checks were run. All cases below are deferred for the final manual test phase.

Commit `e5dfc18` (`fix(gaps): protect review and stale sessions`) is pushed to `origin/v2c`.

| Finding | Manual checks to run |
|---|---|
| FE-03 attachment OCR source recovery | Start an API OCR job on attachment A, switch to B while it is active, leave and reopen A, and confirm only A's persisted status/text appears. Check two versions on one record, queued/running/terminal states, reconnect, failure and repeated start. In local mode confirm saved text remains readable but rerun clearly says API required and no fake text/result appears. |
| FE-10 Studio toolbar | Capture Studio grid and selected-page view at 1280×720, 768 and 390 in light/dark. Check Adjust/Inspect/Manage grouping, page/source context, wrapped toolbar reachability, keyboard/focus names and 36px touch targets. Confirm dark viewer canvas still has enough contrast on a narrow screen. |
| FE-13 review selection accessibility | Keyboard-toggle All/Changed and confirm pressed state is announced; inspect each page checkbox label for page/version. Select a subset, refresh with a newly pending page or changed version, and confirm the new item stays out of the action until explicitly selected. |
| FE-19 wake refresh deduplication | With an established connection, return the visible app to focus while SignalR stays connected and confirm one refresh. Repeat with a forced close/fresh connection during the wake debounce and confirm recovery produces one refresh only. Also verify resource isolation, group release and automatic reconnect. |
| BE-04 scan correction audit | Correct a nonblank scan page and deliberately clear another; confirm audit metadata includes actor, page/version, source and OCR revision, marks blank vs present, and never stores actual OCR text in general audit. Use competing editors and an OCR run to confirm stale writes conflict and corrections survive. |
| BE-07 attachment/deliverable access | Check Admin/Supervisor/Operator/Employee role access for list, upload, OCR read/rerun/correction, delete, job progress and derivative reads. Try mismatched parent file, attachment ID, derivative ID and job ID; confirm cross-record data/status is not returned. Confirm bulk job reads require `files.bulkImport`. |
| BE-09 review concurrency | In two SQL Server sessions, load the same workspace then approve/reject one page and bulk review overlapping sets. The loser should receive `409` with current revision/membership; no page outside the selected exact set changes, no partial bulk decision occurs, and retry after reload uses current eligibility. Also race review against reorder/reset and confirm audit matches the winner. |
| BE-16A session revocation | Sign in in two tabs with the same token, sign out in one, and confirm the sibling tab clears session/permissions/recents and disconnects realtime on `session.revoked`. Replay the old token over HTTP and SignalR; verify denial. Repeat after account deactivation/role change, with unavailable session store, on reconnect, and on an already idle hub connection. |
| FE-31 capability and cross-tab state | Open a protected deep link while signed out and confirm pathname, query and hash survive sign-in. Switch accounts or sign out in another tab and confirm capabilities/recents clear before protected actions can run. Deny `/auth/me` or return 401 and confirm guards fail closed, route/palette/sidebar visibility updates, and an internal destination is preserved. |
| BE-16 restore procedure | In isolated staging, use the committed runbook to quiesce writers, take SQL CHECKSUM backup plus private document-volume snapshot, verify both artifacts, restore to a new staging database/root, compare attachment/scan/processed/derivative hashes and confirm persisted job recovery. Do not restore over production. Record the actual restore evidence separately. |

## Batch 17 — commits and manual acceptance (build-only; 2026-12-05)

Build evidence: `pnpm build` passed (5,274 modules). API project build passed with `dotnet build src/RecordRoom.Api/RecordRoom.Api.csproj -r win-x64 --artifacts-path D:/temp/recordroom-ui-qa/batch17-api` (0 errors, 2 existing nullable warnings). No tests, lint, format, HTTP harness, migration application, or browser checks were run.

| Commit | Implemented slice | Manual checks to run |
|---|---|---|
| `4ffaadf` `feat(frontend): clarify scan studio workspace` | FE-10 Studio hierarchy and responsive inspector | At 1280×720, 768px and 390×844 in light/dark, open 1-page and multi-page workspaces; check card position/page/source/status, reorder via Earlier/Later then Save, open `?page=<scanId>`, and toggle OCR/Compare. Confirm preview and text are reachable on phone, compare panes stack on phone and sit side-by-side on desktop, and import append/replace prompts are unchanged. Capture screenshots for each width/theme. |
| `b3fad3f` `fix(frontend): require deliberate PDF source selection` | FE-07 approved default and rejected-only history | With only rejected/pending sources, open Document/Preview/OCR without `v`; confirm no source silently renders and the version rail/selector explains needs-review. Explicitly select a rejected source and confirm it opens with its status. Confirm an Approved version remains default when present and exact `v=derivative:<id>` bookmarks still select that version. |
| `a83d60d` `feat(api): page bulk import job history` | BE-13 bulk history paging | With 201+ jobs, confirm default 25 summaries, exact total and no `rows` in list items; check `pageSize=0`, `201`, out-of-range pages and equal timestamps; verify stable non-overlapping order; open a job and confirm the detail endpoint still returns rows; confirm Previous/Next and displayed counts agree. |
| `bcb2f5c` `fix(api): serialize location hierarchy changes` | BE-08B hierarchy and deletion races | Add each child under active ancestors and reject inactive/mismatched ancestors. Race child create and deletion against parent deactivation/deletion; race file relocation against destination deactivation; reactivate child locations with inactive/active ancestors; confirm no invalid hierarchy or occupied-location removal. Use SQL Server for concurrency. |
| `ef43938` `feat(api): persist per-page OCR outcomes` | BE-03 attachment OCR outcomes/checkpoints | Apply the migration over existing jobs; run mixed successful/blank/page-failed/later-success pages and check counts/outcomes, continuation and retained prior text; interrupt/resume and confirm only failed pages rerun; test unavailable engine, timeout, malformed input and resource limits; read latest/exact job status and check manual corrections/intentional blanks. |

## Batch 16 — commits and manual acceptance (build-only; 2026-12-05)

Build evidence: `pnpm build` passed (5,274 modules). API project build passed using `dotnet build src/RecordRoom.Api/RecordRoom.Api.csproj -r win-x64 --artifacts-path D:/temp/recordroom-ui-qa/batch16-api` (0 errors, 2 existing nullable warnings). No tests, lint, format, HTTP harness or browser checks were run. The initial solution-level RID build was unsupported by the SDK; the project-level build is the successful evidence.

| Commit | Implemented slice | Manual checks to run |
|---|---|---|
| `f40ccb9` `fix(frontend): align capability route gates` | FE-31 movement, route and palette capability alignment | Test issue-only / return-only / neither on `/movement`; check Locations with `recordRoom` on/off, Barcode with `barcode` on and `recordRoom` off, Create a file with/without `files.create`; compare route and palette visibility; exercise signed-out deep link preserving query/hash and malformed external return path; verify unresolved/revoked capabilities fail closed. |
| `a462103` `fix(api): protect file registry read access` | BE-07 registry read policy | Test each registry read endpoint as authorized viewer, authenticated user without `files.view`, anonymous user, and role with only unrelated permissions; confirm barcode feature guard still applies. |
| `2158883` `fix(api): report issue state conflicts accurately` | BE-08 HTTP conflict contract | Cause duplicate active-file claim, receipt-number contention and concurrent partial/full return; confirm issue/return conflicts return 409 with the specific conflict field while malformed input remains 400; check client refresh/retry messaging. |
| `0bb0c69` `fix(api): validate PDF page identity before build` | BE-11 composition source recheck | Change source barcode/page identity during a controlled PDF build; confirm build is rejected and temporary output is removed; confirm ordinary approved-source build keeps page order, scan review state and pending derivative approval. |
| `482a620` `feat(api): expose safe OCR operations signals` | BE-17 OCR metrics/logs | Check `/api/health` with healthy/unavailable DB and unavailable OCR tables: measured count should be numeric only when measurable and otherwise `null`; stale attachment/scan jobs alone count after configured age; healthy/failing OCR logs show safe categories, durations, retries/page counters, and omit OCR text, storage keys, tokens and provider details. |

## Existing pushed commits

### `a5942d2` — reader, OCR progress and Studio controls

- Open an attachment in the reader, start OCR, watch progress and updated text, reload, and confirm status/text recover.
- Open Studio at desktop and phone widths, navigate pages, rerun OCR, confirm progress/result appears beside page controls, and verify reset feedback and ordering.
- Open a direct document page link and confirm the requested source/page remains selected.

### `5e8318d` — Reports tab loading and retry

- Open Reports and verify the default and each tab populate on first visit.
- Switch tabs quickly and confirm stale responses do not replace the selected report.
- Simulate a failed load, use Retry, and verify recovery. Attempt export and check the reported outcome.

### `b1dbf40` — file lookup errors

- Search by exact barcode on the issue and scan flows.
- Verify a true missing barcode shows “not found,” while API/network failures show recoverable errors and Retry.

### `8a9f761` — realtime authorization

- Sign in with roles that have and lack each restricted realtime permission. Subscribe to approved and unknown channels and verify only allowed channel updates arrive.
- Confirm event payloads do not expose document filenames or OCR text, while authorized pages refresh through normal reads.

### `8bd1a2e` — issue file claims

- From two sessions, issue the same file concurrently. Confirm one receipt wins and the other request explains the conflict.
- Issue different files concurrently and confirm receipt numbers are unique.
- Confirm older returned receipts remain visible and do not block later issue.

### `946fae9` — demo authentication isolation

- In development, verify demo login requires explicit `App__DemoMode=true`.
- In production configuration, verify demo credentials and the legacy shared password are refused.
- Verify first-admin bootstrap only works once on an empty business registry.

### `6922e0c` — OCR revisions, Studio build sources, issue returns, custody and recents

- Reader OCR: open one attachment version, edit a page, reload with a dirty draft, recover it, and verify the draft is bound to that version/page. Save from a second session first, then verify the stale editor sees the latest text and must explicitly rebase. Save an intentional blank and reload, copy one page and all pages, then rerun OCR and verify the blank correction persists.
- Studio: leave pages pending, attempt to build and confirm the UI requires an approved page. Approve the intended source pages, build, and confirm review statuses do not change. Remove a selected approved source file and verify the build reports which page blocks it.
- Returns: return selected lines, repeat the same request, verify original conditions/timestamps remain, then issue the file again and replay the old return without changing the new holder.
- Custody: record equal-sized partial returns separately, reconcile only above the returned total, repeat sign-off by the same signer, and attempt a return after intake sign-off.
- Recents and palette: browse as two accounts and switch local/API profiles. Confirm file subjects do not cross accounts and hidden feature/permission commands do not appear.

## New commits

Add one subsection per implementation commit after its successful build. Include commit hash, title, setup, actions, and expected results. Record any environment dependency such as SQL Server or an enabled feature flag.

### FE-20 — exact physical file and return/custody scope

The frontend production build passed. Automated tests, harnesses and browser checks were not run under the current owner policy. Verify manually in API mode and local demo mode:

- **Exact scan:** On the issue desk with barcodes enabled, scan a valid barcode and confirm only that exact file appears in the cart once. Scan a mistyped/unknown barcode and confirm nothing is added and the message directs staff to search and deliberately choose a result. Simulate an API/network failure and confirm its lookup error remains visible rather than being reported as a not-found result.
- **Duplicate/burst and conflict:** Send a rapid duplicate scanner burst and confirm one cart line. From two sessions, issue the same available file; confirm the winning receipt succeeds and the competing response shows the server conflict, with no implied success.
- **Receipt beyond the initial page:** Create more than 100 open receipts, then use the return desk paging and receipt search to select a known receipt beyond the first result page. Confirm the selected receipt identity, borrower, due date and file lines are exact. Return one line, verify the remaining line stays out, then return the final line and verify the receipt closes.
- **Custody extent:** Create enough custody entries for multiple pages and apply direction/search filters. Move between pages and confirm the displayed range and filtered total. Export CSV and confirm it contains only the displayed page, with the filename and button label identifying page scope.
- **Movement extent:** Prepare more than the API's 1,000-event or demo's 300-event window. Confirm the notice names the mode-specific latest-event limit and that counts and page navigation cover only the returned matching set. Filter below the cap and confirm the search and count remain consistent with the stated window.
- **Custody rules:** Record intake, reconcile counted quantity, make multiple partial returns and sign off. Confirm returned counts, remaining quantities and sign-off status remain accurate across pages.

## FE-20 implementation commit `9b5642c9a3563373c0b759361e552e52d33b606a` — exact scans and paged custody scope

The frontend production build passed. No automated tests, API harnesses, or browser checks were run under the owner’s current policy. Follow the FE-20 cases above in API and local demo modes; manual verification remains pending.

### FE-17 — URL-backed registry filters and navigation

The frontend production build passed. Automated tests and browser checks were not run under the current policy. Verify manually in API and local demo modes:

- **Filter URL and refresh:** Apply search, status, department, record kind, type, e-office, room/section/shelf, area, sort/direction, page and page size. Confirm the URL contains only supported values, refresh preserves the same result query and page, and invalid status/kind/type/sort/page values fall back safely.
- **History navigation:** Open a record from page 3 of a filtered registry. Use Back and Forward and confirm the same filters, sort and page are restored before reopening the record.
- **Command-palette search:** From `/files` with multiple filters active, launch a search from the palette. Confirm the search term replaces `q`, the other filters remain, and page resets to 1. From another route, confirm the palette search opens a fresh registry query.
- **Top-bar search and typing:** Change the registry search field and confirm URL state updates without removing other filters; verify query typing replaces one history entry rather than producing one Back step per character.
- **Failure recovery:** Interrupt the registry read. Confirm a retryable error is shown, not “no matches,” and selection, export and relocation remain disabled until a successful read. Retry and confirm the current URL query is retained.

## FE-17 implementation commit `80c75bef91cfbc1ad56c0b7cba4337c8880177fb` — URL-backed registry state

The frontend production build passed. No automated tests, API harnesses, or browser checks were run under the owner’s current policy. Manual verification remains pending.

### BE-01.2 / FE-04.2 — persisted scan OCR jobs and Studio progress

The Windows x64 API build passed with 0 errors and 2 existing nullable warnings. The frontend production build passed. Automated tests, API harnesses and browser checks were not run under the owner’s current policy. Verify against a disposable database and API deployment:

- **Queue and exact source:** As a Studio-authorized user, queue OCR on an original scan page, then a processed scan page. Confirm each response is accepted with a stable job ID and the matching source revision/variant. Reload the page and confirm the Studio shows the same active job and phase.
- **Progress and text refresh:** Open the OCR inspector, queue a job, and confirm its status and page counter progress are visible beside the page. After completion, confirm saved text reloads. Blank recognition must keep the previous text and show a clear “no new text” result.
- **Duplicate and stale source:** Submit concurrent requests for the same scan/revision/variant and verify they return the same active job. Change the image/source then request using the stale revision; confirm a conflict names the current revision and starts no job.
- **Correction race:** While OCR is running, save a manual OCR correction. Confirm job completion reports a skipped correction and does not replace the saved text. Repeat with a deliberate blank correction.
- **Authorization:** Read latest/exact status as a user with `studio.use`, then without it. Confirm unauthorized status reads and queue requests are denied. Confirm a missing scan/job returns not found.
- **Recovery and compatibility:** Restart the API with a queued/running scan OCR job and confirm startup recovery resumes it. Confirm the legacy `POST /api/scans/{id}/ocr` route and existing OCR panel retain their synchronous behavior.

## BE-01.2 implementation commit `30ae25fa24efcc55c2dcb179d1205385f1efeb2a` — persisted scan OCR job lifecycle

API and frontend production builds passed. No tests, API harnesses, or browser checks were run. Use the detailed BE-01.2 / FE-04.2 cases above for manual verification.

### BE-02.2 — attachment OCR dispatch reconciliation and recovery

The API production build passed with 0 errors and 2 existing nullable warnings. Tests and SQL/API harnesses were not run. Verify against a disposable SQL Server database with Hangfire scheduling enabled:

- **Dispatch outage:** Persist an attachment OCR job, then simulate a queue dispatch failure. Confirm the job remains durable in `Queued` / `Dispatch pending` rather than appearing terminal. Restore Hangfire and confirm the minutely reconciliation queues the same job ID.
- **Restart recovery:** Stop the API/worker after enqueue and restart it. Confirm startup reconciliation resumes the persisted job and uses the next uncommitted page checkpoint.
- **Fresh heartbeat:** Keep a job processing and confirm its heartbeat advances after each saved page. Run reconciliation while the heartbeat is fresh; confirm it does not add another active worker invocation.
- **Stale lease:** Stop a worker after a committed page and wait for configured `Ocr:JobStaleMinutes`. Confirm reconciliation requeues the job, resumes after the last committed page, and preserves manual corrections.
- **Bounded retry:** Cause transient processing exceptions. Confirm attempts progress to three total, retry due times use the recorded 15s/30s delays, then the job enters a terminal failure state without an unbounded retry loop.
- **Distinct terminal outcomes:** Separately test deleted/missing blob, disabled engine, unavailable engine, unreadable/encrypted PDF, and OCR engine failure. Confirm the safe failure codes differ, prior OCR text is retained, and a new job can be requested after the cause is corrected.
- **Boundary:** Confirm a normal attachment upload/import path still behaves as before; import/upload resumability is outside this BE-02.2 slice.

## BE-02.2 implementation commit `3cb400861079c6998aece0ab50fcb7e61007c2ab` — attachment OCR recovery

The API production build passed; no automated tests or harnesses were run. Manual verification remains pending.

### BE-13B — measured registry totals and demo estimate labeling

The Windows x64 API build passed with 0 errors and 2 existing nullable warnings. The frontend production build passed. Automated tests and HTTP harnesses were not run. Verify against a disposable API database and in local demo mode:

- **Measured registry total:** Seed a disposable registry with a known number of files. Open the unfiltered Files page and confirm `collectionTotal` and the dashboard registry number equal the measured SQL count. Confirm the UI labels the number “measured registry total.”
- **Filtered total:** Apply status, department, location and search filters. Confirm the filtered `total` is at most the measured `collectionTotal`, changes with filters, and the pagination label keeps those counts distinct.
- **Create/delete freshness:** Add a file and refresh the registry/dashboard. Confirm the measured total increases by one. Delete or remove a fixture under the approved test setup and confirm it decreases by one.
- **Physical mapping:** Use a mix of shelf-assigned and unlocated records. Confirm `mappedRecords` counts only records with a shelf, `mappingDenominator` equals the measured registry count, and `mappedPercent` equals the rounded ratio. Confirm the dashboard shows numerator, denominator, and UTC as-of time.
- **Local demo honesty:** In local mode, confirm the historical registry reference is labeled “estimated demo registry size” and the dashboard calls map coverage “Demo sample mapped,” states “sample only,” and uses the local dataset denominator rather than implying production coverage.

## BE-13B implementation commit `d89a0ff71c092c4d0de04e4c67b567269d0225a5` — measured registry total and demo labeling

API and frontend production builds passed. No tests or HTTP harnesses were run; manual verification remains pending.

### FE-23.2 — safe CSV values, report limits and UTC labels

The frontend production build passed. No automated tests, harnesses or browser checks were run. Verify manually in API and local demo modes:

- **Spreadsheet safety:** Export test rows whose text begins with `=`, `+`, `-`, and `@`, including leading spaces, tabs or control whitespace. Open in a spreadsheet and confirm each cell is treated as text. Confirm negative numeric values remain numeric and Hindi text, commas and quotes remain correctly represented.
- **Report counts and page size:** Open each report and compare the returned row count with the displayed table. Confirm the table pages at 12 rows while the count represents the full result returned to the view.
- **API cap:** Open Movement log and Login history in API mode with more than 5,000 possible matching rows. Confirm the notice says the API returns at most the latest 5,000 rows and other reports do not show this cap.
- **Timestamp:** Compare report generation timestamps across API and local demo mode. Confirm the UTC suffix/label and the note that the app has no configured display timezone.
- **Open limitation:** Confirm report export currently uses the local helper in API mode; API export authorization/source parity and paging remain open for a separate task.

## FE-23.2 implementation commit `69ea65303a9ce08578081ee9ea3297032bf4e53e` — safe CSV and report scope labels

The frontend production build passed. No automated tests, harnesses or browser checks were run; manual verification remains pending.

### FE-10.2 — Studio workspace scrolling, preview recovery and build blockers

The frontend production build passed. No tests or browser checks were run under the current owner policy. Capture screenshots at **390×844**, **768×1024**, **1280×800**, and **200% zoom**, then verify:

- **Long page rail:** With 1, 10 and 150 scan pages, open a distant page. Confirm the page rail scrolls independently, current page/order/status remain clear, and the toolbar and Build PDF action stay reachable without scrolling the whole workspace back to the top.
- **Versions inspector:** At desktop widths, scroll the page rail and version list independently. Confirm the version inspector remains sticky while its own content scrolls; at phone width verify the list is reachable without covering page actions.
- **Keyboard and touch:** Tab through page open controls and Earlier/Later reorder controls. Use the visible controls instead of drag. At 390×844, confirm page movement, OCR, compare and build actions remain usable and focus remains visible.
- **Build blockers:** With pending review pages, confirm the latest-page count and the Review pages link. Activate it and verify the correct `/review/<fileId>` route. With an account lacking review permission, confirm the count remains but the link is absent.
- **Broken preview:** Force a missing/invalid preview URL and confirm the rail and focused page show the recovery message while page metadata and other actions remain available.
- **Import/load recovery:** Interrupt PDF import and workspace refresh. Confirm the existing error/banner remains visible and can be retried without losing the selected page, page order or current Studio controls.

## FE-10.2 implementation commit `8977197dae16f681268bb6bb187a10ee0fc4f851` — Studio workspace usability

Frontend production build passed. No automated tests or browser checks were run; screenshot and manual verification remain pending.

### Implementation commit `ce8d29f` — FE-02.1 reader source/version clarity

The frontend production build passed before commit. The build ran while separate FE-24 shell/layout edits were also present in the shared worktree; those files were excluded from this FE-02.1 commit. Manual verification remains pending under the current no-browser policy.

- Use a record with an uploaded PDF, a Studio PDF, and a compressed PDF. On Document, OCR, and Full page, open the source/version selector and confirm each option identifies its source kind, filename, and version/build. Select each one and confirm the reader header shows the same source and version.
- Include duplicate filenames across an upload and Studio build. Confirm the source label distinguishes the options and the selected row remains visibly active in the version rail.
- Open page 2 of an older uploaded PDF, move between Document, OCR, and Full page, and confirm the source and page remain selected. In OCR, choose “Studio workspace · individual scans” and confirm the workspace scan selection is still available.
- Repeat at 1280×720 and 390×844, then at 200% browser zoom. Check the selector remains reachable and its selected value remains legible.

### Implementation commit `b1883ba` — FE-07.1 route selection fallback

Frontend production build passed. Manual verification remains pending under the current no-browser policy.

- Open a qualified upload URL (`v=document:<id>`) and qualified build URL (`v=derivative:<id>`); confirm each exact source remains selected on Document, OCR, and Full page.
- Open a legacy bare-ID URL where that ID belongs to exactly one version. Confirm it resolves to the matching version and preserves the page query.
- Open a legacy bare-ID URL where an upload and build share the same ID, then an unavailable ID. Confirm neither is presented as an exact match: the default source is shown with a notice explaining ambiguity or missing history, and the selector exposes an explicit source choice.
- Select a source after a fallback and confirm the URL updates to its source-qualified identifier. Check at 1280×720 and 390×844.

### Implementation commit `746c30f` — FE-07.2 version rail metadata

Frontend production build passed. Manual verification remains pending under the current no-browser policy.

- Use a record with an uploaded original, a regular Studio build, a compressed copy with saved `compressedFrom` and `savedPercent`, and a build with a reviewer note. Confirm the rail shows the compressed source filename and savings only for the compressed copy, and shows the review note for its version.
- Include a long reviewer note. Confirm the rail remains compact and the full note is available from its title/accessible text; selecting that version still shows the full review note in the reader context.
- Switch among the original, regular build, and compressed copy. Confirm the highlighted version and source-qualified reader selection remain exact, and page count, date, status, and file size still appear.
- Check the version rail at 1280×720 and 390×844, including its narrow-width overflow/scroll behavior.

### FE-24.1 — shared shell keyboard and responsive navigation (commit `ea6734e`)

Frontend production build passed. Automated tests and browser checks were not run under the requested verification scope.

- At a phone viewport, tab to either navigation entry point and confirm its expanded state and `primary-navigation` relationship are announced. Open the drawer; focus should move to Close navigation. Tab and Shift+Tab should stay within the drawer, Escape and the close control should dismiss it, and focus should return to the opener.
- Close the drawer and tab through the page; no drawer link or control should receive focus. Repeat at desktop width and confirm the persistent sidebar remains reachable.
- Open the drawer at a phone width, focus a drawer control, then widen the viewport across the desktop breakpoint. Confirm the drawer closes, the mobile dialog state ends, and focus moves to a visible sidebar link instead of remaining on the hidden mobile trigger.
- With API mode healthy, verify the shell announces “Live API”; check “Demo data” and “API down” in their corresponding configurations. The status is text at narrow widths and available to a screen reader.
- Enable the operating-system reduced-motion setting and navigate between pages. The shared page transition should not animate; with the setting off, the normal transition remains.
- At 390px and 200% zoom, verify the topbar controls remain reachable and the navigation drawer fits within the viewport.

### Implementation commit `9be4063` — FE-24.2 Studio and Review actions

Frontend production build passed. Manual verification remains pending under the current no-browser policy.

- In Studio, Tab to a page card’s Open page control and activate with Enter/Space; confirm the matching page opens. Repeat by tapping the card at 390px.
- Enable Reorder. Move a middle page Earlier and Later with the visible controls using keyboard and touch; confirm the page order and page-specific accessible names/announcements. Save order and verify the saved sequence remains after refresh. Confirm the first/last page controls disable in the unavailable direction.
- In Review at desktop width, navigate to each row’s Review/View link using Tab and activate with Enter. Confirm the file-number link still opens the record and the action link opens its review page. Repeat at mobile width and confirm read-only users see View wording.
- Check at 1280×720 and 390×844, including focus visibility and that page/card controls remain reachable without drag gestures.

## Implementation commit `c51f2e9` — stale deliverable review and reader copy

The BE-09.1 and FE-06.1 changes have successful API and frontend production builds. Automated suites and browsers were not run under the current manual-test policy.

- **BE-09.1 deliverable review:** Open the same pending deliverable in two sessions. Approve it in the first, then reject it in the second using its old status. The second request should receive a conflict showing the current status. Confirm direct access still enforces the parent file.
- **FE-06 reader copy:** Open a multi-page PDF in the OCR reader, use Copy all, and verify ordered page labels and text. Cancel during a long read and verify it stops before writing to the clipboard. Use a PDF with embedded text and an attachment with an explicit blank correction. Copy must omit the blank page's old embedded text while Find may still locate it in the PDF layer.

## BE-08B.2 — safe file relocation and location deactivation

The API build succeeded. Automated suites and browser checks remain deferred until all 53 approved items are implemented.

- **Setup:** Start the API against a disposable SQL Server database with `recordRoom` enabled. Sign in as Admin. Create an Operational room, an Active section, an Active almirah and two Active shelves. Create or choose one Available file with no current shelf.
- **Relocation wins:** Relocate the file to shelf A and wait for success. Attempt to change shelf A from Active to Inactive. The update should be refused with a `status` field error, shelf A should stay Active, and the file should remain assigned to it.
- **Almirah guard:** While the file is still on shelf A, use `setUnitStatus` to mark its almirah Inactive. The update should be refused with a `status` field error. Confirm the almirah code, geometry and Active status are unchanged.
- **Room guard:** While the file is still in the room, change the room status from Operational to Maintenance. The update should be refused with a `status` field error and the room should remain Operational.
- **Deactivation wins:** With shelf B empty, change it from Active to Inactive and wait for success. Attempt to relocate the file to shelf B. The request should be refused with a `shelfId` field error; the file should remain on shelf A and no location movement should be recorded for the rejected attempt.
- **Inactive ancestry:** On an empty hierarchy, set the room to Maintenance, or make a section or almirah inactive. Attempt to register or relocate a file onto a child shelf. The request should be refused with a `shelfId` field error and the file should remain unplaced or at its prior location.
- **Concurrent run:** Repeat relocation to an empty Active shelf and deactivation of that same shelf from two sessions at the same time. Exactly one safe ordering should occur: if relocation commits first, deactivation is refused because the shelf is occupied; if deactivation commits first, relocation is refused because the destination is inactive. Confirm the file never ends up newly assigned to an inactive shelf.
- **Audit/state:** Confirm a successful relocation has one movement/audit entry and a rejected operation has no file-placement or location-status mutation.

## BE-09.2 — workspace reorder and source edit revisions

The API build passed for Windows x64 with zero errors and two existing nullability warnings. Automated tests and browser checks remain deferred under the current policy; the implementation commit hash will be recorded below after commit.

- **Setup:** Start the API against a disposable SQL Server database. Sign in with Studio and digitization review permissions. Open a file with at least three stored scan pages in two independent browser sessions and wait for both page lists to load.
- **Competing reorder:** In session A, reorder pages and save. In session B, reorder its stale list and save without refreshing. The second request must return HTTP 409 with the latest workspace revision and leave the saved order unchanged. Refresh session B, reorder again, and confirm it succeeds.
- **Membership change:** Load the workspace in session A. In session B add or remove a page, then try saving the stale order or replacing the workspace in A. Expect HTTP 409, the new membership preserved, and no omitted page moved or removed. Refresh and verify replacement still requires the exact previous and staged page sets plus the current workspace revision.
- **Competing source edits:** Open one page in both sessions. Rotate or enhance it in A. Submit an enhancement or revert from B using the old page state. Expect HTTP 409 with the latest source revision; the processed image and audit record must reflect only A's successful operation. Refresh B and verify a new operation using the refreshed revision succeeds.
- **Fresh-source cycle:** Rotate a stored page, confirm the response contains a new source revision, then revert using that revision. Confirm the processed copy is removed and a further stale revert is rejected. The original scan bytes must remain available throughout.
- **Adapter parity:** With the in-memory adapter, reorder using the list's workspace revision and edit a page using its source revision. Repeat each operation with its prior revision and confirm a conflict error; reload and verify retry succeeds.
- **Audit and state:** Confirm each successful reorder or source change has one audit entry, rejected stale writes have no mutation, and a refresh displays the latest order and processed image.

## BE-08B.2 implementation commit `ea4041553c93078bdc0466a22a917914e21f5997`

The API build passed with zero errors and two existing nullability warnings. No automated tests or browser checks were run under the current policy. The implementation is pushed to `v2c`. Follow the BE-08B.2 manual checks above against a disposable SQL Server database.

## FE-30.1 — support inquiry scope and failure recovery

Implementation is recorded in the frontend gap report. Automated tests and browser checks were not run under the current policy. Verify manually against both API and local demo modes:

- **API scope copy:** Start the API and frontend in HTTP mode, sign in, and open Support. Confirm the page says inquiries are stored on the server and that the current general inquiry list is available to authenticated users.
- **Submit once:** Submit a valid inquiry and rapidly click Submit again. Confirm the button disables while pending, one inquiry is created, the success message says server, the form clears only after success, and the refreshed list shows the item.
- **Failed submit:** Make the POST fail (for example, disable the support feature or stop the API after loading the page). Submit a valid inquiry and confirm an error appears while all entered fields remain available for correction/retry.
- **Failed list read:** With the page open, deny or interrupt GET `/api/inquiries`, then reload the list. Confirm the page shows a read error and Retry action rather than “No inquiries are available.” Restore access and verify Retry loads the list.
- **Current authorization scope:** Sign in with a lower-privilege authenticated account and confirm it can read the same general inquiry collection under the current `[Authorize]` endpoint. If that scope is not intended, backend authorization and the page wording need an agreed policy before closing FE-30.
- **Local demo wording:** Run local mode and repeat a valid submission. Confirm the page identifies the local demo dataset and does not claim server persistence.

## FE-30.1 implementation commit `153179248b7eb49f9402eb1c770ad1ca073de376`

Frontend production build passed. No automated tests or browser checks were run under the current policy. The implementation is pushed to `v2c`. Follow the FE-30.1 manual checks above before treating the role-scope acceptance as verified.

## FE-22.1 — disclose bounded audit results and exports

Implementation is recorded in the frontend gap report. Automated tests and browser checks were not run under the current policy. Verify manually in API and local demo modes:

- **Audit groups and file views:** Prepare more than 300 matching rows for a group and for file views. Open each tab. Confirm a scope notice appears at the 300-row cap, identifies the visible set as newest matches, and says CSV export includes only returned rows. Export and confirm it contains those displayed rows.
- **Login history caps:** Prepare more than 500 API login-history entries (or more than 250 local demo entries) matching one search/outcome. Confirm the notice reports the mode-specific cap, explains CSV scope and, in API mode, states the 365-day retention window. Export and confirm it contains the visible rows.
- **Below the cap:** Apply a search returning fewer rows than the tab limit. Confirm the cap notice is absent and the list/export contain all returned matches.
- **Filter recovery:** Use a narrow actor/summary search or action filter to reduce a capped result set. Confirm the notice disappears once fewer than the cap are returned and the export tracks the refined rows.

## FE-22.1 implementation commit `44eb57c64b578ee001c8d42b9137d2d51312e76c`

Frontend production build passed. No automated tests or browser checks were run under the current policy. The implementation is pushed to `v2c`. Follow the FE-22.1 manual checks above; paging and retrieval beyond the existing API/local caps remain open.

## BE-09.2 implementation commit `1ed26d04c136ef40b82e8187f38d2a7e224b4fff`

The API project build for Windows x64 passed with zero errors and two existing nullability warnings. Automated tests and browser checks were not run. The implementation is pushed to `v2c`; use the detailed BE-09.2 steps above for manual verification.

## FE-22.2 — import validation/commit and OCR engine feedback

Frontend production build passed. Automated tests and browser checks were not run under the current policy. Verify in API and local demo modes:

- **Import validation:** Enter malformed CSV and validate. Confirm the error is visible, the CSV remains available for correction, and the action unlocks. Then validate a staged CSV containing known valid, duplicate and invalid rows; confirm aggregate accepted/rejected/duplicate counts and each row's result/detail match the service response.
- **Import pending and commit:** Rapidly activate Validate and confirm only one staged job is created. Open a job with accepted and rejected rows, commit, and confirm only the accepted rows are committed, rejected/duplicate rows remain excluded with their row details, the job status updates to Committed and the action cannot submit again. Confirm pending labels/disabled controls during each request.
- **Import recovery:** Interrupt a validation or commit request. Confirm the page retains its form/job, shows an actionable error, and, after an ambiguous commit failure, refreshes the selected job and history so its actual status can be inspected before retrying. Interrupt the job/history reads and confirm Retry reloads them.
- **OCR engine state:** Open Settings as Admin and compare the selected engine with enabled, available, language and note values returned by `/api/config`. Confirm unavailable or disabled OCR gives an explanation, a locked deployment disables engine selection, and a saved change says it affects future OCR actions without rerunning existing pages.
- **OCR read/write recovery:** Interrupt config loading and confirm Retry settings recovers. Reject an engine update and confirm the current selected engine remains displayed with the server error; restore service and confirm a valid update refreshes the status.

## FE-22.2 implementation commit `417a10a41d2731c8dd725207839be9cbf82a4ec4`

The frontend production build passed. No automated tests or browser checks were run under the current policy. The implementation is pushed to `v2c`. Follow the manual checks above; exact server-side import retry semantics remain outside the exposed contract.

## API gap batch implementation commit `b44377317f1920c23764ab22ee3ab005f607cd12` — BE-07, BE-11B, BE-13C and BE-15B

The API project build passed for Windows x64 with zero errors and two existing nullable warnings. The commit is pushed to `v2c`. Automated tests, HTTP harnesses, database migrations against SQL Server, and browser checks are deferred until all 53 approved tasks are implemented. Run these checks against a disposable SQL Server database and synthetic records/PDFs:

- **BE-07 read policy:** Test users with and without `digitization.view` against digitization progress, pending queues, scans, scan content and scan-job reads. Test users with and without `files.view` against attachment list/content/OCR/job reads and derivative list/content, including the generic `/api/derivatives/{id}/content` alias. Confirm denied reads do not leak document bytes or OCR. Confirm queue/review/upload mutations still require their existing write permissions. Try a derivative or attachment ID belonging to a different file and confirm it is not returned through a nested route.
- **BE-11B Studio provenance:** Build a deliverable from several approved pages in a deliberately nontrivial order, including original and processed scan variants. Confirm the stored derivative records ordered source page IDs, page versions, source hashes, enhancement settings, OCR revisions, and per-page text source/outcome. Change a source page after building and confirm the prior derivative lineage remains unchanged; build a new derivative and confirm it reflects the new version.
- **BE-11B text outcomes:** Build with embedded PDF text, saved OCR text, mixed text/no-text pages, and no text. Separately exercise unsupported glyph fallback. Confirm the derivative-level badge distinguishes searchable, partially searchable, image-only/no-text and image-only/glyph-fallback. Compress an original and a prior derivative; confirm each output records its exact parent/source hash and carries forward upstream scan lineage where available. Open a legacy derivative and confirm it reports unknown/unrecorded provenance rather than fabricated source details. Include a 150-page PDF to check lineage ordering and persistence at scale.
- **BE-13C new reference uniqueness:** Create two manual files in the same department/year whose barcodes share the same last four characters. Confirm their new public file numbers remain distinct. Repeat through bulk validation/commit in API mode and local mode. With `barcode` disabled, find and issue each file by its full public file number. Look up a historical duplicate short file number and confirm the API refuses to guess rather than selecting an arbitrary record.
- **BE-15B report scope:** For every report, use fewer than and more than 5,000 matching rows. Confirm preview row count, true matching total, deterministic ordering, and truncation status. Check digitization page aggregates and open/returned file aggregates against known records. Confirm CSV uses the same 5,000-row bound and response headers report returned count, total count, and truncation.
- **BE-15B CSV safety:** Export a user-controlled cell containing `=HYPERLINK(...)` and values with leading tab/space/control whitespace followed by `=`, `+`, `-` or `@`. Confirm the exported text is apostrophe-prefixed. Confirm ordinary strings and numeric values such as `-1` remain unchanged. Confirm a caller without `reports.export` is denied.
- **BE-15B remaining scope:** Date/scope filters and asynchronous or streamed full exports are not part of this bounded implementation; confirm the UI accurately reports the present cap and keep those extensions open for a separate approved scope.

## Frontend gap batch implementation commit `8c242345f075bcd7f29c795891d9f2cd89aaba03` — FE-03, FE-22, FE-24, FE-27 and FE-31

The frontend production build passed after moving the bulk-import reconciliation display below its query declaration. The commit is pushed to `v2c`. No test, lint, format, typecheck-only, API harness, or browser check was run. Complete these manual checks after the implementation batch is finished:

- **FE-03 attachment OCR recovery:** Queue attachment OCR, reload while it is queued/running, and confirm the reader rejoins the digitization feed and shows the persisted job. Disconnect/reconnect, complete OCR and verify refreshed saved text. Switch attachments while a request is outstanding and confirm one attachment's job/error does not flash on another. If a status read fails, confirm the UI does not permit a blind duplicate rerun until status can be refreshed.
- **FE-22 staged import continuity:** Validate a CSV and confirm the URL contains the staged job ID. Reload and confirm the same job/rows are selected; open a missing job ID and confirm a clear unavailable state. Rapidly click Validate/Commit and confirm only one request is submitted. Simulate a commit response timeout where the server committed: the page must read authoritative status and block a duplicate commit. If that status read fails, Commit remains disabled until “Retry status check” succeeds. Confirm HTTP 404 displays unavailable job while other read failures remain retryable errors.
- **FE-24 accessibility and responsive review:** At 200% zoom and widths from 390px through 1280px, review the queue cards/table breakpoint and ensure no clipped actions. Keyboard through review actions and menus; confirm 44px controls, accessible labels/table headers, focus return, and no focus escape. Open page zoom, reject-build and nested confirmation dialogs; verify focus trapping, Escape behavior, body scroll lock and return to the correct opener. Confirm disabled/busy actions are announced and do not dismiss a required dialog.
- **FE-27 maintainer route docs:** Follow README links to the frontend/backend gap reports and this manual plan. Compare route lists in README and `docs/FRONTEND-SPEC.md` with `App.tsx`; no retired `/digitization/:batchId` or `/admin/media` routes should be listed. Confirm the documented frontend verification order includes `pnpm format:check` and that offline Vitest clearly reports live API contract cases as skipped. This task added the format gate to CI; inspect the workflow in GitHub after push.
- **FE-31 live permissions:** Sign in with distinct API roles and verify `/api/auth/me` permissions drive direct routes, sidebar, mobile tabs and command palette. Revoke a permission or disable a feature while signed in, return focus to the tab, and confirm the gate refreshes. Force `/api/auth/me` to fail and confirm protected pages fail closed with Retry. Switch accounts/API base URLs and confirm recents are account/deployment scoped and cleared on sign-out/401. Confirm local demo credentials appear only in local mode and never in HTTP mode.
- **Cross-slice regression:** Repeat FE-03 OCR in both the Document reader and Studio; verify the side inspector stays visible on narrow screens, current progress updates the saved text, and navigating away/reopening restores the job. Confirm FE-24 modal changes do not break the Studio page zoom or reject flow.

## API correction, queue-paging and readiness commit `feb38878dbc3530f504f5e724e2ddb51e0eb3242` — BE-04, BE-13 and BE-16

The API project build passed for Windows x64 with 0 errors and 2 existing nullable warnings. The commit is pushed to `v2c`. No unit/integration tests, HTTP scripts, browser checks, deployment, migration exercise, or restore test were run. Use a disposable SQL Server/staging profile only after all approved implementation tasks are complete:

- **BE-04 scan edit preconditions:** Load a scan page snapshot. Save a correction using its `ocrRevision` and `sourceRevision`; confirm the result returns the new revision and `OcrTextSource=manual`. Repeat with empty text and confirm the blank is saved as a manual correction. Submit the prior text revision and prior source revision separately; each must return HTTP 409 with current revision/text/source metadata and leave the current text unchanged. Race two editors and verify one succeeds and the stale draft remains available in the UI.
- **BE-04 OCR/rerun preservation:** Queue or run OCR against manual non-empty and manual blank corrections and confirm the job reports a skipped correction without replacing either. Rerun on machine text and verify a new machine result can be saved. Migrate an older database and confirm existing text is marked `legacy_unknown`, non-empty legacy text remains protected, and older blank intent is not fabricated. Import/duplicate a page and confirm its text source provenance is copied.
- **BE-13 Worklist page:** Create more than 200 eligible records. Use `/api/digitization/worklist` to search, move across pages, and confirm filtered totals precede paging, page size clamps to 1–200, page values clamp to a valid range, stable ordering has no duplicates/gaps, and collection totals remain measured. Check scan state, import and deliverable counts separately.
- **BE-13 Review page:** Create multiple pending scans and deliverables for the same and different files. Confirm `/api/digitization/review-queue` returns one summary per file with exact counts and latest activity; search/pagination retain stable order. Open a file and confirm the existing scoped detail reads return only that file's pending items. Confirm callers without `digitization.view` are denied and old array endpoints remain wire-compatible.
- **BE-13 remaining job state:** The new Worklist page reports scan-page, PDF import and deliverable states; it does not aggregate persisted OCR queued/running/failed jobs. Do not interpret those page/import counts as OCR job status. A separate bounded job-summary contract remains open.
- **BE-16 production startup:** In a staging configuration, verify production refuses in-memory Hangfire, missing/relative document root, root under ContentRoot, non-writable volume, and failed startup migration. Verify an external absolute writable volume plus persistent SQL Server Hangfire can start. Do not run against production data.
- **BE-16 readiness response:** With DB/schema, storage, worker and OCR engine available, verify `/api/health` returns 200/Healthy. Disable each in turn and verify Production returns 503 with generic dependency labels and detailed exceptions only in server logs. Confirm Redis failure is separately reported and does not alone block readiness.
- **BE-16 still pending:** Rehearse a same-point SQL/blob backup and restore, compare original/derivative SHA-256, verify post-restore job recovery, and document least-privilege DB role plus multi-instance feature propagation. These require an approved staging environment and remain open; no deployment or restore was performed for this commit.

## FE-13.2 — scoped single-file review status

Frontend production build passed. Automated tests and browser checks were not run under the current policy. Verify in API and local demo modes:

- **Pending review:** Open `/review/<fileId>` for a file with pending scan pages, pending PDF deliverables, or both. Confirm its summary includes only that file's pending items and that the page uses the existing per-file scan and PDF reads.
- **Completed review:** Open a file with no pending pages or PDF deliverables. Confirm “Review complete” appears only after the file and both scoped lists load successfully.
- **Read failure:** Interrupt or deny one scoped list read. Confirm the page shows “Could not load review status,” does not claim review is complete, and Retry recovers when access returns.
- **Decision refresh:** Approve or reject the pending pages/PDFs allowed for the account. Confirm the detail summary refreshes and changes to “Review complete” only once no pending items remain.
- **File load distinction:** Use a missing or inaccessible file ID. Confirm its file read error/not-found state remains distinct from review-complete status.

## FE-13.2 implementation commit `9a4acf1760c13ef57fc58d985c6e55aac73073ab`

The frontend production build passed. No automated tests or browser checks were run under the current policy. The implementation is pushed to `v2c`. Follow the manual checks above; review queue paging and a combined per-file summary contract remain open.

## FE-19.3 — recover channel-backed queries after automatic reconnect

Frontend production build passed. Automated tests and browser checks were not run under the current policy. Verify manually with the API and SignalR hub:

- **Reconnect refresh:** Open an API-backed page whose queries subscribe to a realtime channel and note the current rows. Disconnect only the hub connection while leaving HTTP API requests available. From another session, make a change that publishes on that channel. Restore the connection and wait for automatic reconnect. Confirm the client re-joins its prior groups and the active query reloads the missed change without a page refresh.
- **Scoped query coverage:** Keep two channel-backed query views mounted on separate channels. After reconnect, confirm each active query refreshes once, and verify unaffected state such as OCR drafts remains intact.
- **Normal notifications:** With the connection stable, make a single write. Confirm the existing matching-channel behavior still refreshes the relevant query and does not refetch an unrelated channel-backed view.
- **Limit:** This change covers SignalR automatic reconnect. If automatic retries are exhausted and the client creates a fresh connection later, verify the existing wake/retry behavior separately; that recovery path is not covered by this slice.

## FE-19.3 implementation commit `bc3dc794633f6d38b9607ef5a90dc024e2e46741` — build passed

The frontend production build passed. No automated tests or browser checks were run under the current policy. Follow the manual reconnect checks above; entity-scoped event routing and exhausted-retry recovery remain open.

## 2026-12-05 frontend batch — commit `1884677de645be3982a557b6a2cf0821014e1278`

Commit message: `fix(frontend): improve scan studio and operator workflows`  
Build-only verification: `pnpm build` passed. No tests, lint, format, API harness, or browser checks were run; manual acceptance is pending.

Follow the ten grouped manual scenarios in the frontend report's implementation record for this commit. Key coverage: recoverable attachment/scan OCR edits and stale-source conflicts; protection of intentional blank and legacy text during OCR; bounded distant Studio previews and order conflicts; safe Studio reset for Admin/non-admin and partial/ambiguous removals; explicit review selection; paged Worklist/Review/Search with truthful URL state; reconnect refresh; and location/barcode routes under large data and feature restrictions.

These slices remain partial if their report dependencies remain open. In particular, attachment OCR indexing and persisted OCR job aggregation are not delivered by this batch. The user will run the full test suite after all 53 approved tasks have implementation slices.

## FE-02.2 — PDF viewer search feedback

Implementation commit: `e8469ae291c6b374b77960ac2bab91ca899acda4` — `fix(frontend): clarify PDF search outcomes`. The frontend production build passed. No tests, lint, formatting, API harness, or browser checks were run.

Manual checks:

- Open a readable stored PDF, search for a term on a later page, and confirm the viewer jumps to it and reports the matched page beside the search controls.
- Search for a unique term absent from the document and confirm an explicit no-match result.
- Change or clear the query and confirm prior feedback disappears.
- Start a search and press Enter/click Find rapidly; confirm there is only one active search and wraparound still works.
- Use a PDF with a failing/unavailable text layer if available; confirm a recoverable search error appears instead of an unhandled rejection.

Routed source context, scan-to-Studio return navigation, 200% zoom, and cross-browser acceptance remain open under FE-02.

## BE-18 runbook slice — production dependency verification

Documentation commit adds `dotnet-api/PRODUCTION-DEPENDENCY-CHECKLIST.md` and updates `dotnet-api/README.md`. No build or verification command was needed because this slice changes documentation only. No environment or production system was accessed.

Manual staging checks described by the checklist: review secrets and production settings through the secret manager; verify `/api/health` on the listener and proxy with all required dependencies available; verify sanitized 503 behavior when required dependencies are absent; perform non-sensitive native OCR/PDF/font smoke checks; prove queued work survives restart; record OS/runtime/artifact and fixture checksums. Do not use production records. SQL full-text search, backup/restore, least privilege, multi-instance settings and performance require separate evidence.

## Batch 12 — recoverable upload, registry navigation and OCR search/claim

### Frontend commit `655633ca97379ed2949827eb658292c2bf50793d`

Message: `fix(frontend): recover uploads and registry position`. `pnpm build` passed. No tests, lint, formatting, harness or browser checks were run.

- **FE-11:** Register a record with multiple PDFs and image scans. Force a transfer failure for one PDF and one image while allowing other items to complete. Confirm each outcome is listed separately, successful items have no retry, image retry targets the same scan/page, and PDF retry detects an already-created same-name version after a lost response. Try repeated filenames and confirm an ambiguous result asks for review. Reload during an active batch to document that the current recovery list is in-memory only.
- **FE-17:** On `/files`, set search/filters/sort, navigate to page 3, scroll down and open a record. Use browser Back and Forward; confirm the exact registry history entry/query and scroll position return. Change the query and ensure a different history entry does not reuse the previous position. Test a short result page and delayed load.

### Backend commit `bb885b36a561d811bcfa16d0351b191b53e71faa`

Message: `fix(api): claim OCR work and search attachment text`. `dotnet build -r win-x64 --artifacts-path D:/temp/recordroom-ui-qa/batch12-api-retry` passed with 0 errors and the two existing nullable warnings. No tests or SQL/HTTP harness were run.

- **BE-02:** Dispatch two workers for the same eligible attachment job; confirm only one conditional claim increments the attempt. Dispatch before `NextAttemptAt` and confirm no processing begins early. Stop/restart after an OCR page checkpoint with persistent Hangfire and confirm a stale attempt resumes, while a fresh heartbeat remains untouched. Simulate dispatch outage and restore it; verify reconciliation retries and saved text/manual corrections are preserved.
- **BE-06:** On SQL Server with full-text installed, apply migrations, search an authorized record by a phrase present only in the newest standalone attachment OCR, and confirm `matchedVia` is OCR. Correct/clear that text and confirm only the new content matches. Add a newer version and confirm an older version's OCR is not a hit. Repeat with `Search__UseFullText=false`; preserve scan OCR and metadata search behavior. Check migration behavior on SQL Server without full-text installed and with the catalog/index already present.

These are implementation slices; build success is not manual acceptance. BE-02 SQL contention/restart and BE-06 FTS behavior need staging evidence. BE-06 legacy sidecar-only text, snippets and permission coverage remain open; FE-11 separate import/OCR state and build preflight remain open, while stored-PDF staging/publication is implemented in Batch 87; FE-17 direct-route and palette gates remain open.

## Batch 13 — retry-safe document upload, access audit and drawer focus

### Cross-stack commit `03cac89e101e29e2f1e88038d0655f8350650cfb`

Message: `fix(api): make uploads retry-safe and audit access`. Frontend `pnpm build` and API `dotnet build -r win-x64 --artifacts-path D:/temp/recordroom-ui-qa/batch13-api` passed. API: 0 errors, the same two nullable warnings. No tests, lint, formatting, HTTP harness, or browser checks were run.

- **BE-10 / FE-11 PDF retry:** Migrate a SQL test/staging database. Upload a PDF with an operation GUID; repeat the identical request/key and confirm it returns the same document ID/version with one visible version and no retained duplicate blob. Reuse the key with different bytes, filename, or import mode and confirm conflict with no new visible version. Use the key under another record and confirm operation scope is record-local. In New File, force a lost response then Retry this item and confirm the same version is recognized. Test distinct simultaneous keys; safe version allocation is still an open gap.
- **BE-15 attachment/scan/map/derivative reads:** Open and download exact attachment versions, map bytes, scan original and processed bytes, and nested/generic derivative bytes. Confirm one `DocumentAccess` audit record per actor/source/access mode within two minutes, no filename/text/storage key/token leakage, and distinct open vs download events. Missing and unauthorized content must not produce a successful-byte access event. Range requests should not flood audit rows.
- **BE-15 session attribution:** Create two successful sessions for one user and one for another user. Sign each out and confirm only the login-history row with that user/session ID receives `LogoutAt`; confirm the logout audit points to the login-history row and does not store the JWT `jti`. Upgrade a database with old rows whose nullable `SessionId` is empty.
- **Limits:** audit persistence is best-effort; legacy sessions lack IDs; JWT revocation remains under BE-16A; page-scan upload idempotency, orphan cleanup, and distinct-version allocation remain open.

### Frontend commit `9d7c8361e01ffdd185bbde8b708151b39d226081`

Message: `fix(frontend): restore focus when navigation expands`. Included in the same successful frontend production build above. No tests or browser checks were run.

- At phone width, open the mobile drawer and verify focus enters/traps it, Escape restores focus to the opener, and closed drawer links cannot receive focus.
- Reopen it and resize across 1024px; confirm it closes, the hidden trigger does not retain focus, and focus moves to a persistent sidebar link.
- Enable reduced motion and navigate; verify shared transitions stay still, then turn it off and confirm normal transitions return.

Manual acceptance remains outstanding. These are implementation commits only; do not treat build success as feature acceptance.

## Batch 56 — fresh SignalR connection recovery (FE-19)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,277 modules). No tests, lint, format, API, SQL, HTTP, or browser checks were run.

- Exhaust SignalR's automatic reconnect attempts, then restore connectivity or wake the app and confirm a new connection rejoins the currently desired entity groups before active queries refresh.
- Trigger a wake/reconnect overlap and confirm the same active query is not refreshed twice for one recovery burst.
- Navigate from one file/entity to another during recovery; confirm the old entity group is released and only the current file's updates invalidate the view.
- Confirm ordinary automatic reconnect, foregrounding while already connected, scoped notifications, and unmount/query-change group cleanup still behave as before.
- Manual browser acceptance remains pending; build success does not verify realtime behavior.

## Batch 57 — barcode payload failure handling (FE-19)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,277 modules). No tests, lint, format, API, SQL, or browser checks were run.

- Select each supported label subject and target in API mode; confirm loading feedback appears and a loaded payload enables preview, print and queue actions according to permission.
- Select a target whose payload returns HTTP 404; confirm it reports a missing payload, keeps print/queue disabled, and allows selecting a different target.
- Simulate 403/500/network failure; confirm the message is an API lookup failure (not “not found”), Retry payload lookup recovers after service restoration, and no stale payload from the previous target remains visible.
- Clear the selected target and confirm payload errors/loading clear without requesting or reporting a missing payload.
- Confirm a read-only operator can preview the payload but does not gain print/queue access.
- Manual API/browser acceptance remains pending; build success does not verify the states above.

## Batch 58 — custody return idempotency (BE-08B)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,277 modules). API solution build passed (`dotnet build`; 0 errors, 2 existing nullable warnings, API and test projects compiled). No tests, SQL Server, migration application, HTTP, browser, lint or format checks were run.

- Apply migration `20261207170000_AddCustodyReturnOperations` to a disposable SQL Server database.
- Submit a partial return and repeat the exact same request GUID, file count and remarks after simulating a lost response; confirm both responses identify the same return event and totals/audit contain only one return.
- Reuse that key under the same actor/intake with a changed count or remarks; confirm HTTP 409 and no extra return. Reuse the same key under a different actor or intake and confirm the scope is independent.
- Submit two intentional equal-count handovers with distinct GUIDs; confirm they remain two events and totals add both. Submit identical same-key requests concurrently through separate API connections; confirm one event/operation receipt is committed.
- After the original request succeeds, sign off or exhaust the intake, then replay the exact request and confirm it resolves to its original event; a new request key still follows the existing current-state guards.
- In the UI, simulate a timeout after server commit, retry unchanged inputs including after closing/reopening the form, and confirm one return. Change count or remarks, retry, and confirm a new request key is used. Confirm errors preserve the entry and confirmed success closes the form.
- Verify unauthorized users remain denied and normal custody audit/realtime behavior remains intact. Manual SQL/API/browser acceptance remains pending; builds do not verify these outcomes.

## Batch 59 — Studio focused-page toolbar (FE-10)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,278 modules). No tests, lint, format, API, SQL or browser checks were run.

- At 1280×720, 1024×768, 768px and 390px, capture Studio's focused-page tools in light and dark modes; confirm Adjust, Inspect and Manage remain readable, reachable and wrapped without horizontal overflow.
- Keyboard through the toolbar. Confirm every control has a visible focus indicator and the existing accessible name, and controls remain at least 36px high.
- Compare a mutable page, a processed page and an Approved/Active immutable page. Confirm OCR and Compare remain mutually exclusive, page adjustment/deletion actions are hidden for immutable pages, and busy operations disable only the existing gated actions.
- Confirm the page image/canvas retains usable width on wide and narrow layouts and the extracted toolbar actions still operate on the focused page only.
- Manual visual and interaction acceptance remains pending; build success is not screenshot or behavior verification.

## Batch 60 — Studio composition rail (FE-10)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,279 modules). No tests, lint, format, API, SQL or browser checks were run.

- At widths 1280px, 1024px and below, confirm the persistent composition rail appears only at the existing `xl` breakpoint and the smaller-width selector/stepper remains available.
- With 150 pages, scroll the rail independently from the canvas and page inspector; select first/middle/last pages and confirm the focused page, URL query and selected rail item stay aligned and the selected item scrolls into view.
- Keyboard through rail items and verify current-page state, composition position, page/version, filename and review status are announced without horizontal overflow or clipped focus.
- Capture 1280×720, 1024×768, 768 and 390 layouts in light/dark mode. Manual browser and screenshot acceptance remains pending; build success is not visual verification.

## Batch 61 — fail-closed live permission revocation (BE-07B)

API solution build passed (`dotnet build`; 0 errors, 2 existing nullable warnings, API and test projects compiled). No tests, live SignalR, SQL, HTTP, browser, lint or format checks were run.

- With two active SignalR clients subscribed to broad `files` and resource `files:42`, revoke `files.view` for their role while the group-removal provider is made to throw.
- Publish a `files` change that would notify both channels. Confirm the revoked connection receives neither broad nor resource notification while the other authorized connection still receives both.
- Restore group-removal service and publish again; confirm the stale groups are removed and repeated publishes retry cleanup without delivery to the denied client.
- Restore `files.view`, invoke the authorized Subscribe/reconnect path and confirm the same connection rejoins and receives subsequent broad/resource notifications.
- Repeat for `digitization.view` and relevant `locations.view`/feature gates; verify denied resource IDs, authorized IDs, logout cleanup and role-specific isolation.
- Repeat with multiple API nodes and Redis backplane configured. The same-node failure path is implemented; cross-node grant cleanup remains an open limitation pending the distributed deployment policy/verification.

## Batch 62 — Studio build/reject forms (FE-10)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,280 modules). No tests, lint, format, API, SQL or browser checks were run.

- Open Studio build PDF. Confirm filename/remarks defaults and help text, required filename validation, request-locked fields during a pending replay, busy button state, Cancel behavior and the same operation ID through retry/reopen.
- Open build rejection. Confirm required reason behavior and successful submit callback; cancel/reopen and verify the form resets only as before.
- Check keyboard focus entry/return, field labels, validation announcement and narrow 390px layout; capture both modals at desktop and phone widths in light/dark mode.
- Confirm authorization, build idempotency and review actions remain owned by ScanStudioPage and unchanged. Manual interaction/screenshots remain pending.

## Batch 64 — persistent Studio OCR progress (FE-03/FE-10)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,281 modules). No tests, lint, format, API, SQL or browser checks were run.

- Start page OCR for a document-backed editable scan. Confirm the persisted stage/page counters and last outcome remain visible in the fixed inspector status region while the OCR text is independently scrolled.
- Confirm source label identifies Original vs Processed scan and the shown text updates from the saved current scan after successful or partial OCR; failed/blank runs preserve their distinct outcomes and prior saved text as applicable.
- Switch pages while a run is active. Confirm status is shown only for the matching scan and cannot appear against another page; return to the original page and confirm its current persisted text/status.
- Confirm Re-run remains disabled during active OCR, without source bytes, and for immutable Approved/Active pages; Hide OCR leaves the background job intact.
- Capture 1280×720, 1024×768, 768 and 390 layouts in light/dark, with long OCR text and active/error status. Manual browser/reconnect, permission and screenshot acceptance remains pending.

## Batch 65 — Studio original/processed compare pane (FE-10)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,282 modules). No tests, lint, format, API, SQL or browser checks were run.

- Select a page with an original and processed version and open Compare. Confirm the source identity remains the current lightbox page and the correct URLs are shown under Original and Processed.
- Confirm a missing processed preview presents the existing fallback, Close compare restores the single-page canvas and does not alter the selected page or Studio route state.
- At 1280×720, 1024×768, 768 and 390, check that both panes remain reachable, labels and image alt text are clear, images are contained without distortion, and scrolling/overflow remain usable in light/dark modes.
- Manual browser and screenshot acceptance remains pending; build success does not verify image alignment or pane layout.

## Batch 66 — Studio persisted PDF import status (FE-11)

Frontend production build passed (`pnpm build`; TypeScript and Vite production build, 5,282 modules). No tests, lint, format, API, SQL or browser checks were run.

- In API mode, load a file with several PDF attachments and confirm status reads never exceed four concurrent requests, remain scoped to the selected file/documents, and stale results do not appear after switching files.
- Cover Requested, Queued, Running with known/unknown total, Completed and Failed jobs. A Failed job with zero imported scan rows must be visible in the Import step and not collapse to “No pages loaded.” Running progress must use actual server counts only.
- Confirm active jobs refresh every three seconds, terminal/no-job states stop polling, and unmount/file switch stops scheduled reads.
- Simulate a latest-job read failure. Confirm the error is distinct from no job and has a permission-gated Retry status action, disabled during loading; verify previously loaded status is labeled as potentially outdated if a refresh failed.
- In local mode, confirm the UI explicitly reports durable job tracking unsupported and does not use the legacy `studioImportPending` flag as persisted status. Confirm no fabricated retry/cancel action appears.
- Capture Import step/status at 1280×720, 1024×768, 768 and 390 in light/dark; verify long filenames/stage codes wrap. Browser, API and role acceptance remains pending.

## Batch 63 — bounded staged stream validation (BE-12)

API solution build passed (`dotnet build`; 0 errors, 2 existing nullable warnings, API and test projects compiled). No tests, SQL, migration, HTTP/API, browser, lint or format checks were run.

- Through a test store or equivalent staged-content source, provide streams that do not support `Length`, `Position`, or `Seek`; verify non-empty content exactly at the configured byte cap is accepted.
- Verify an empty non-seekable staged stream and a stream one byte above the cap are rejected with the appropriate saved-content/size explanation.
- In each rejected case, confirm the previous workspace rows and source blobs are untouched and the workspace revision remains valid; accepted content proceeds through the existing replacement flow.
- Repeat with cancellation during the count and confirm the existing rows remain intact. Manual tests remain pending; the test source was not executed.
- Separate open BE-12 work: aggregate memory/concurrency for large PDF composition, orphan reconciliation, low-storage recovery, ACL, backup/restore and platform checks.

## Batch 14 — reader context, OCR resource limits and Studio import records

### Frontend commit `63be29ca8dfc25cecd4f8028a022485a39a231a2`

Message: `fix(frontend): preserve reader context through studio`. `pnpm build` passed; no tests, lint, formatting, API harness, or browser checks were run.

- Open an uploaded PDF v2 on page 2, select Studio from its version action, then choose Return to reader. Confirm v2/page 2 returns.
- From Workspace OCR choose a specific scan page, open Studio, reorder pages, then Return to reader. Confirm the stable scan ID remains selected.
- Open the file's Studio tab while reading an older uploaded PDF; return and confirm the selected version/page is restored.
- Open Studio with malformed, external-origin or other-record `return` values and confirm no unsafe return link appears.
- Use Return to reader from the scan lightbox and confirm navigation works without first closing it.
- Remaining FE-02 manual acceptance: narrow layout, 200% zoom, cross-browser and route/back-forward behavior.

### API commit `ba6ed3b3d5261b3738f21550d0635cc68aea4830`

Message: `fix(api): bound document processing and track imports`. API production build passed with 0 errors and two existing nullable warnings. Frontend production build also passed with this API slice in the shared build; no tests or runtime checks were run.

- **BE-12 storage publication:** interrupt a pending write and confirm the normal blob key is not exposed until completion; inspect recognizable `.recordroom-write-*.tmp` remnants. Verify complete hashes and read behavior for a concurrent reader/deletion.
- **BE-12 processing bounds:** exercise PDFs with 10, 11 and configured-maximum-plus-one pages; images at and above 25 million pixels; inputs at and above 48 MiB; and a slow OCR provider. Confirm explicit resource-limit or timeout outcomes rather than a successful blank result. Verify configured page/time limits clamp at 100 pages/600 seconds.
- **BE-03B request record:** apply the migration, request import for one PDF, inspect exact source document/version/SHA/page count, repeat while active and confirm the same job ID, then read latest and exact job endpoints. Confirm non-PDF/mismatched IDs are refused and request/read permissions are distinct.
- Confirm creating an import request does not alter OCR job/text or scan review status. Requests currently remain `AwaitingProcessor`; no Studio processor or imported-page progress is delivered yet.
- **Environment/manual:** verify disk ACL/capacity and backup/restore on Windows and Linux staging; no production data was used.

Implementation records are not final acceptance. BE-12 temp-file cleanup/orphan reconciliation and BE-03B worker/checkpoint/UI integration remain open.

## Batch 15 — visible OCR activity, typed OCR outcomes and API documentation

### Frontend commit `53d450f732145b172277f9cd01227e6eb81863ca`

Message: `fix(frontend): surface OCR progress beside document text`. `pnpm build` passed. No tests, lint, formatting, HTTP harness, or browser checks were run.

- Start a document OCR rerun and confirm the action and persisted status remain above the OCR text scroll area at desktop and narrow widths.
- Reload or leave/reopen the source during active work; confirm status and processed/total page counters restore for the same attachment.
- Disconnect/restore network connectivity and confirm the job query refreshes; verify source changes cannot show another attachment's status/text.
- Confirm newly saved page text appears in the open OCR panel and valid blank/error outcomes stay distinct. Failure/reconnect browser acceptance remains pending.

### API commit `b4016acc2727518e6f41a0f41b135dd083f98222`

Message: `fix(api): report OCR blank and failure outcomes`. API and frontend production builds passed; API has 0 errors and two existing nullable warnings. No tests/native provider checks were run.

- Run a valid image/PDF with recognized text, a valid blank page, and a one-to-three-character token. Confirm text is retained and blank is reported as blank rather than engine failure.
- Check missing executable/traineddata/model, disabled OCR, malformed/unsupported input, corrupt/zero-page PDF, resource-limit input, Tesseract nonzero exit, per-provider timeout, and overall processing timeout. Confirm distinct typed failure codes and no successful blank masquerading.
- Cancel a job explicitly and confirm caller cancellation remains distinct from a processing timeout.
- Re-run a manually corrected or intentionally blank page and confirm the correction is preserved, skipped counters/outcome are honest, and committed checkpoints survive retry.
- For a valid page with no recognized text, confirm page/job outcome uses blank; do not infer recognition quality from text length or advertise a confidence score.
- Benchmark work remains separate: use only an approved anonymized corpus for CER/WER, language/stamp/A0 short-text analysis, provider runtime/memory, and offline Paddle coverage.

### Docs commit `3593169b688708a0d658d92f2245610d4feafaf6`

Message: `docs(api): refresh setup and request examples`. Documentation-only; no build or tests were run. Review the four changed files, follow all links and port values, compare documented async OCR routes to controllers, check `/api/health` and `/api/config` examples, and confirm the historical scope document is visibly marked. The unused sample WeatherForecast controller and DTO were subsequently removed after a repository-wide reference check; runtime behavior was not tested.

## Batch 72 — custody retry safety, account revocation and review source choice

Code commit: `a5a5c3f` `fix(gaps): harden custody and session workflows`. Frontend `pnpm build` passed (5,283 modules; the existing SignalR Rollup annotation and empty `pretext` chunk warnings remain). API `dotnet build` passed with 0 warnings and 0 errors; API and test projects compiled. `git diff --check` passed. Regression test source was added but not executed. No tests, SQL migration, API/HTTP runtime, browser, lint or format checks were run.

- **BE-08B reconciliation migration/idempotency:** On a disposable SQL Server database, apply `20261208090000_AddCustodyReconcileOperations`. Submit one reconciliation with request GUID K, then submit the exact same count and normalized remarks with K again; verify the original outcome is returned, no second count mutation/audit occurs, and a later recount/sign-off is not reverted by replaying K. Reuse K with a changed count or remarks and expect HTTP 409 `custodyReconcileRequestConflict`. Try simultaneous same-key submissions from separate connections; confirm one receipt and one audit outcome. Check actor and intake scoping and migration rollback/backup procedure per staging rules.
- **FE custody retry:** In the count modal, simulate a lost response then retry unchanged values; verify the request GUID stays stable. Change count/remarks and verify a fresh GUID is used. Close/reopen the modal and confirm a new operation key is generated. Confirm successful submit closes the modal and refreshes the reconciled row.
- **BE-07B uploads channel:** Subscribe with `MapsEnabled` on/off and with/without `files.view`; only the combination with both enabled may receive `uploads` invalidations. Confirm `digitization.upload` alone does not grant that channel, while the map upload endpoint continues to enforce its own existing permission. Verify no map/file content is sent in the event.
- **BE-16A account update:** With an affected user signed in on multiple sessions, change username, display name, employee code, role, then active state. Confirm open successful login-history rows close and are audited with the account update, each distinct session gets a revocation, old JWT HTTP and SignalR calls are denied, and unrelated users/sessions remain active. Check publisher-unavailable behavior: durable DB changes remain successful and a warning is logged. Also verify a session with an unmatched legacy username history row is not falsely closed.
- **FE-05 conflict freshness:** Keep an unsaved attachment OCR draft open. Save a newer correction remotely, then a second revision before the first conflict action is resolved. Confirm the editor displays the highest revision and both reload-latest and keep/rebase use that exact text/source revision without losing the local draft.
- **FE-13 source toggle:** On a scan with both original and processed images, switch each way at desktop and narrow widths. Confirm scan/page identity and selected review decision remain unchanged. Verify accessible toggle labels/state and behavior when one/both variants are missing or loading fails.

Manual and SQL Server acceptance remains pending; the code batch is build-verified only.

## Batch 73 — OCR missing-source retry, Studio build memory and review back navigation

Code commit: `a0fd853` `fix(gaps): cap studio builds and recover missing OCR`. Frontend `pnpm build` passed (5,283 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API `dotnet build RecordRoom.slnx --no-restore` passed with 0 warnings and 0 errors; API and test projects compiled. `git diff --check` passed. Regression test source was added but not run. No tests, SQL, Hangfire/API runtime, browser, lint or format checks were run.

- **BE-02 legacy OCR missing source:** For an initial extraction and explicit rerun, make the database row or storage blob unavailable between enqueue and execution. Confirm the job no longer succeeds silently and receives exactly the configured two automatic retries. Restore the source before retry exhaustion and confirm processing can succeed; leave it absent and confirm Hangfire records a terminal failure after the bounded attempts. Verify this legacy path still lacks durable app-level job status after exhaustion; do not mistake Hangfire state for a user-visible recovery UI.
- **BE-12 Studio aggregate input limit:** Compose selected scans whose combined retained source bytes are below 192 MiB and just above 192 MiB, with each individual source under its existing 48 MiB cap. Confirm the below-cap build proceeds. Above the cap, confirm a source-specific blocker, no partial derivative, no changed scan/source rows and no provenance write. Repeat with more than four pages and verify deterministic cutoff. Measure multiple simultaneous near-cap builds and QuestPDF's additional memory; these remain unbounded by this change.
- **FE-17 review back target:** Open `/review/:fileId` directly and by reloading; use the shell back control and confirm it returns to `/review`. Repeat from a queue row, use browser Back and Forward, and check an optional trailing slash. Confirm `/review` itself does not show an unnecessary parent back action. Registry scroll restoration and permission parity remain separate open checks.

Manual acceptance remains pending; this slice is build-verified only.

## Batch 74 — source-qualified OCR status, realtime recovery and physical-desk safety

Code commit: `c657b80` `fix(gaps): scope OCR status and document desk actions`. Frontend `pnpm build` passed (5,284 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API `dotnet build RecordRoom.slnx --no-restore` passed with 0 warnings and 0 errors; API and test projects compiled. `git diff --check` passed. File-number regression source was added but not run. No tests, SQL, API runtime, browser, lint or format checks were run.

- **BE-01 exact scan-source job status:** Queue an OCR job against a scan's original variant, then create a newer job for its processed variant. Request latest status for each exact source and confirm each query returns its own newest matching job; the original reader must not display or lose status due to the processed job. Repeat with a stale source revision and matching variant. Confirm legacy no-filter reads still return latest overall and a request with only one of the two filters returns no match. Check authorization and reconnect/reopen recovery.
- **FE-19 group restoration:** During automatic reconnect and after retries are exhausted followed by a fresh connection, make one desired-group Subscribe fail transiently, then persistently. Confirm a transient failure retries and triggers exactly one query invalidation only after successful rejoin; persistent failure produces no “recovered” invalidation. Confirm event-burst coalescing, wake behavior and entity-isolated refresh still work.
- **FE-10 small-screen versions action:** At 1280×720, 768 and 390 widths in light/dark, confirm the action is absent at desktop and visible at smaller breakpoints. Activate by mouse and Tab/Enter; ensure the versions/import panel receives focus and scrolls into view without losing the current page/grid position. Repeat with a long page list and inspect focus contrast.
- **FE-20 safe scan lookup:** With barcode mode enabled, resolve an exact barcode and verify wrong/missing barcodes add nothing. With barcode mode disabled, enter an exact file number and near-prefix string; only one exact case-insensitive match may be added. Where duplicate historical file numbers appear in the search result, keep the cart unchanged and require deliberate selection. Confirm no first fuzzy result is ever silently added and status checks still block unavailable files.

Manual acceptance remains pending; this slice is build-verified only.

## Batch 75 — workspace write serialization, reader cache, worklist filter and issue cart

Code commit: `ceb5500` `fix(gaps): close reader and workflow edges`. Frontend `pnpm build` passed (5,284 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API `dotnet build RecordRoom.slnx --no-restore` passed with 2 existing nullable warnings and 0 errors; API and test projects compiled. `git diff --check` passed. Regression source was added but not executed. No tests, SQL, API runtime, browser, lint or format checks were run.

- **BE-09 scan registration/upload concurrency:** On SQL Server with two clients, race same-page `AddAsync` registrations and different-page registrations. Confirm each write allocates a unique next version and append order after acquiring the workspace lock. Race `AddDocumentAsync` against reorder, replacement, review, and another upload; confirm the operations serialize in workspace-then-page-lock order, stale rows are reloaded, failed/timeout writes roll back, and any newly stored but unreferenced blob is cleaned up. The SQLite source regression only validates sequential version/order behavior; it does not prove SQL Server application locks.
- **FE-06 stale reader cache:** Delay one current-page embedded text-layer extraction, switch to another PDF version/source, then search and inspect the page text. Confirm the prior source cannot repopulate or leak into the new source cache. Repeat with close/reopen and a late response after unmount.
- **FE-14 status filter:** Choose each Worklist status, reload, deep-link, and use Back/Forward. Confirm URL state restores filter/search/page/pageSize, status/search/page-size changes reset page when required, Clear removes status, invalid status resolves to All, and permissions/loading/error states remain unchanged.
- **FE-20 concurrent lookup/cart:** Trigger overlapping scanner resolution and manual search selection for the same file; confirm it appears once. Resolve multiple different scans out of order and confirm each available file is appended once. Remove a row or clear after a delayed lookup and confirm no stale duplicate is reintroduced. Confirm exact number and barcode checks from Batch 74 still apply and issue conflict from another desk is reported cleanly.

Manual acceptance remains pending; this slice is build-verified only.

## Batch 76 — bounded borrower list, map route guard and employee lookup errors

Code commit: `781057a` `fix(gaps): page borrowers and handle lookup errors`. Frontend `pnpm build` passed (5,284 modules; existing SignalR Rollup annotation and empty `pretext` chunk warnings). API `dotnet build RecordRoom.slnx --no-restore` passed with 2 existing nullable warnings and 0 errors; API and test projects compiled. `git diff --check` passed. Employee lookup regression source and updated API harness assertions were not executed. No tests, SQL, API runtime, browser, lint or format checks were run.

- **BE-13 borrower paging:** With multiple open receipts, verify each borrower is counted once and `openFiles` equals unreturned lines; confirm overdue and oldest due sort order, deterministic employee-code ties, and totals across page boundaries. Request page sizes 1, 25, 200 and above 200; confirm clamping. Request negative, zero, very large and past-last-page numbers; confirm safe normalized page values and no overflow. Confirm no borrowers returns total 0/page 1. Compare HTTP and local adapters; dashboard `activeBorrowers` must use total, not current page length. Inspect generated SQL/query plan and verify memory no longer scales with all loaded receipt lines.
+- **FE issue screens:** Page the borrower summaries in both Issue and Issue/Return screens while another desk issues/returns files; verify the current rows refresh and totals remain accurate.
+- **FE-17 Maps direct route:** With Maps disabled, open `/files/:fileId/map` directly and from a stale bookmark; confirm feature guard prevents the disabled endpoint request and gives the standard unavailable flow. With Maps enabled, confirm `files.view` still applies and the file's normal Document tab remains accessible.
+- **FE-19 employee lookup:** For an existing employee, missing employee (404), expired session (401), forbidden role (403), server error (500) and network outage, confirm only 404 appears as “not found.” Other failures must show their actual retryable error; Save displays pending state and cannot be double-submitted.
+
+Manual acceptance remains pending; this batch is build-verified only.

## Batch 77 — PDF source revalidation, Studio reset wording, movement history paging

Code commit: `c9b2521` `fix(gaps): page movement history and verify Studio builds`. Frontend `pnpm build` passed (5,285 modules; existing SignalR annotation and empty `pretext` chunk warnings). API `dotnet build RecordRoom.slnx --no-restore` passed with 2 existing nullable warnings and 0 errors; API and test projects compiled. `git diff --check` passed. Regression source was added but not run. No tests, SQL, API runtime, browser, lint or format checks were run. FE-05 source review found no remaining code gap in the allowed reader-correction scope; its existing manual acceptance remains required.

- **BE-11 PDF source preflight:** Start a build from approved scan sources and replace or mutate one source's bytes at the same storage key after composition starts but before derivative registration. Confirm the build fails with a source-changed message, no derivative row is registered, and the staged PDF is removed. Repeat with missing/unreadable bytes and with an unchanged source; for the successful build, compare each lineage SHA-256 with the exact selected original/processed bytes. Measure the time and lock impact for a large workspace because the service re-reads source bytes while the serializable transaction is open.
- **FE-28 Studio reset result:** As a non-admin, reset a workspace containing Approved, Active and removable pending pages. Confirm only eligible pages are removed, protected pages remain, and the success message counts Approved plus Active together. Repeat as Admin and confirm no protected-page count is announced. Test a newly added page, stale revision, partial/uncertain response and refresh/retry; attachments and built PDFs must remain intact.
- **FE-20 movement paging:** Create or load more than 1,000 movement events. Verify filtered totals and navigation include history beyond the former API cap; kind/search changes reset to page 1; sort ties use stable descending IDs; page sizes above 100 are capped; a past-last page normalizes safely. Compare local/API query behavior, confirm “Events today” explicitly covers only the visible page, and confirm overdue receipts remain independent of the movement filters. Check file-specific history and existing recent/list helpers remain compatible.
- **FE-05 source-reviewed behavior:** Manually keep a dirty draft while closing the OCR pane, switch source/page only after a deliberate choice, re-open and recover the exact draft, trigger two remote revisions, and confirm stale save is blocked until reload/rebase/copy. Save an intentional blank, reload, Copy page/all, and verify Find explains that embedded PDF text may still match.

Manual acceptance remains pending; this batch is build-verified only.

## Batch 78 — reader views, Studio rail width, PDF build concurrency

Code commit: `47531c4` `fix(gaps): improve reader flows and bound PDF builds`. Frontend `pnpm build` passed (5,285 modules; existing SignalR annotation and empty `pretext` chunk warnings). API `dotnet build RecordRoom.slnx --no-restore` initially found a missing test-helper constructor argument for the new gate; the helper was corrected and the final incremental API solution build passed (0 errors, 0 warnings; API/test projects compiled). `git diff --check` passed. A backend concurrency regression source was added but not run. No tests, SQL, API runtime, browser/screenshots, lint or format checks were run.

- **FE-02 reader views:** Open Document, Full page and Page text on an older stored PDF and a Studio scan. Confirm active view, version/page/scan query preservation, Back/Forward, direct links, keyboard focus order and usability at 390, 768, 1280 and 200% zoom.
- **FE-10 Studio composition rail:** At 1024, 1280 and 1536px, confirm the rail is hidden below 1536px and the selector/Previous/Next remain available; at 1536px and wider confirm the rail appears and selected-page navigation/URL/auto-scroll stay correct. Capture light/dark screenshots at 1280×720, 768 and 390; verify preview and inspector width, OCR/Compare reachability, focus and long filenames.
- **BE-12 PDF build gate:** Start a near-limit PDF build and submit a second operation to the same API process; confirm the second receives an actionable retry response and does not allocate render/source buffers. Confirm the first succeeds/fails cleanly and releases the gate, same operation ID retries/replays correctly, unrelated file reads/writes continue, and cancellation/exception paths do not leave the gate locked. Repeat across multiple API nodes and measure aggregate memory; the current guard is per-process only.

Manual acceptance remains pending; this batch is build-verified only.

## Batch 79 — Studio OCR source, shelf aggregates, import lineage, cross-node permissions

Code commits: `67aa52c` `fix(gaps): scope Studio OCR and shelf reads`; `1847b40` `fix(studio): clarify shared OCR text`. Frontend `pnpm build` passed after an initial TypeScript nullability error and a JSX parent error in helper copy were fixed. API `dotnet build RecordRoom.slnx --no-restore` passed with 0 errors and 2 existing nullable warnings; API and test projects compiled. The initial API build exposed and fixed an ambiguous `Role` enum reference. No tests, SQL/API runtime, HTTP harness, browser/screenshots, lint or format checks were run.

- **FE-04 Studio OCR variants:** Open a scan with Original and Processed. Verify the chosen source is explicit and remembered after closing/reopening the lightbox for the same scan revision. Queue Original OCR, switch to Processed during the run, then switch back; each notice must remain attached to its exact scan/revision/variant and never relabel a prior job. Verify a terminal job refreshes saved page text. Backend stores one shared OCR text value per scan page, so the UI explains that selecting an image changes the rerun input while saved OCR text is shared. Check keyboard operation and 390/768/1280px layouts.
- **FE-21 shelf aggregate:** Use an empty shelf and a shelf with more than 200 registry files. Confirm count and min/max positions are correct in API and local mode; ensure result is not capped at the former 200-row `byShelf` read. Confirm unauthenticated/unauthorized callers cannot use the new summary route and inspect query shape/performance on SQL Server.
- **BE-03B source lineage:** Import PDFs from two attachment versions and deliberately append twice. In Studio, verify each imported page names its exact source filename/version and PDF page. Compare source hash with the selected attachment content, and verify a missing/deleted attachment does not break scan listing. Check large paged workspaces for bounded query behavior.
- **BE-07B cross-node revocation:** Run two API nodes with Redis. Warm role caches and open realtime subscriptions on both, revoke a channel grant, and confirm both nodes remove access and block subsequent notifications. Test failed group removal and retry, Redis loss during a grant update, reconnect resubscription and tracked-role reconciliation, and a newly connected user. The relay uses best-effort Pub/Sub; while Redis is disconnected, cross-node revocation is delayed until Redis recovery/reconciliation. Confirm that operational window is acceptable or require durable invalidation before marking complete.

Manual acceptance remains pending; use SQL Server for the aggregate and cross-node scenarios. Regression source files were compiled only; they were not executed.

## Batch 80 — import-only worklist, failed-import cleanup, Studio OCR layout

Code commit: `ac77ec2` `fix(gaps): surface import-only work and improve Studio`. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). API `dotnet build RecordRoom.slnx --no-restore` passed with 0 errors and 2 existing nullable warnings; API and test projects compiled. No tests, SQL/API runtime, HTTP harness, browser/screenshots, lint or format checks were run.

- **FE-14 import-only work:** Create a Studio PDF import job with no scan rows and verify its file remains visible with the correct Requested/Queued/Running/Failed/Completed badge and current-page total. Retry to create a newer job for the same document and confirm historical jobs do not inflate counts. Search and page through a large worklist, check stable LastActivityAt ordering after completion/failure, reload/back/forward, and verify `files.view` controls whether job counts are returned. Confirm a caller with `digitization.view` but no `files.view` sees no import counts, and local mode's limitation remains clear. Verify active polling and the current-page-only status-filter explanation.
- **BE-03B orphan cleanup:** Force failure after deterministic page blob publication but before a scan-row commit. Verify only unreferenced keys within the job's persisted page bound are deleted; committed scan-page storage remains readable; another queued job's blobs remain; `TotalPages` values above 100 do not cause unbounded cleanup or touch page 101. Test unknown page count, cleanup delete failure/logging, retry/new-job behavior and SQL Server concurrent worker/reconciler ordering.
- **FE-10 inspector layout:** With OCR open, capture light/dark at 1280×720, 1024, 768 and 390. Confirm side-by-side preview/inspector from `lg`, stacked access on narrower screens, independent long-text scrolling, visible progress/retry, action reachability, keyboard focus and that the 1536px rail does not squeeze the canvas.

Manual acceptance remains pending. Source regression was compiled only; not executed.

## Batch 81 — reader context identity and BE-07 permission source audit

Code commit: `17464aa` `fix(reader): clarify selected record and scan`. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). No tests, browser screenshots, API/SQL runtime, lint or format checks were run.

- **FE-02 reader context:** Capture 1280×720, 768 and 390×844 in Document, Full page, stored Page text and workspace Page text. Include an older selected PDF version and an exact Studio scan. Confirm record number/barcode and source/version/page or scan ID/version/sheet stay correct across route changes, refresh and Back/Forward; inspect focus and wrapping.
- **BE-07 policy audit:** No additional code gap was identified. At final acceptance, decide the read policy for authenticated-only issue, custody, movement list, dashboard, inquiry and media-link surfaces before adding or substituting permissions, then run the direct API role matrix. Do not infer authorization requirements from UI visibility.

Manual acceptance remains pending; no BE-07 code was changed in this source review.

## Batch 82 — stale PDF Find cancellation

Code commit: `2d04a39` `fix(reader): ignore stale PDF find results`. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). No tests, browser, API/SQL runtime, lint or format checks were run.

- **FE-06 Find race:** In a long PDF, start a slow term, replace it and start a different term. Confirm old page/text extraction cannot replace status, clear the new search's busy state, or navigate after its result becomes stale. Navigate away during a search, then reopen and verify no stale feedback. Cover no-match, extraction failure, saved OCR plus PDF text, wraparound, and rapid repeated queries.
- Complete the already listed large-PDF responsiveness/memory and source download-entitlement acceptance.

Manual acceptance remains pending.

## Batch 83 — Studio OCR copy, upload OCR durability, public health response

Code commits: `5ada447` `fix(studio): copy saved OCR text (FE-10)`; `c9635b9` `fix(ocr): persist upload recognition jobs (BE-02)`; `240b78b` `fix(api): minimize public readiness response (BE-16)`. Frontend `pnpm build` passed (5,285 modules; recurring SignalR annotation and empty `pretext` warnings). `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, SQL, HTTP/API runtime, Hangfire, deployment, browser/screenshots, lint or format checks were run.

- **FE-10 Studio copy text:** Copy saved OCR from a focused page and compare exact copied Unicode/spacing. Confirm blank pages disable Copy text; clipboard denial announces an accessible failure; scan switch or updated OCR does not show success for stale text.
- **BE-02 attachment OCR intent:** Upload a PDF and image outside Studio import. Verify the attachment and exactly one durable source-version OCR job commit together, progress and text are visible, and a lost/failed dispatch leaves a recoverable queued/dispatch-pending job. Restart with queued and running jobs and inspect bounded retry/recovery and the exact source-version guard. Retry the same upload operation and verify it yields one attachment/job. Confirm `ImportToStudio` still invokes the page importer and does not create an attachment-only OCR job. Use SQL Server/Hangfire and simulate dispatch failure safely.
- **BE-16 health privacy/readiness:** In the Production profile confirm healthy is HTTP 200 `{"status":"Healthy"}` and unavailable required database, storage, persistent worker or OCR dependency is HTTP 503 `{"status":"Degraded"}`. Inspect server logs for useful categories without secrets or OCR content; confirm Redis remains optional for single-node readiness, `/api/config` is unchanged, and operators can still observe necessary signals through protected logs/metrics. Rehearse paired SQL/document-store restore.

Manual acceptance remains pending; this batch is build-verified only.

## Batch 84 — Paged worklist OCR aggregation and failed import cleanup retry

Code commits: `cf09723` `fix(worklist): aggregate attachment OCR status (FE-14)`; `94d719b` `fix(import): retry failed raster cleanup (BE-03B)`. Frontend `pnpm build` passed (5,285 modules; recurring SignalR annotation and empty `pretext` warnings). `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). `git diff --check` passed after removing one trailing blank line. No tests, migration, SQL/API/HTTP runtime, storage failure injection, browser/screenshots, lint or format checks were run.

- **FE-14 OCR status aggregation:** With several attachments and multiple OCR attempts, page through the Worklist and verify only each current attachment's latest OCR state counts; older failed jobs do not inflate totals. Confirm search/status filters, stable row order, page totals, active-job refresh and failure retry. Verify callers without `files.view` receive neither attachment OCR nor Studio import counts, but retain permitted scan/page summaries. Inspect the SQL query plan for historical job volume and EF translation.
- **BE-03B retryable raster cleanup:** Apply migration `20261208130000_AddStudioPdfRasterCleanupRetries` on SQL Server. Simulate a transient delete failure, restore storage and verify later bounded retry deletes only unreferenced deterministic keys. Verify existing failed jobs with known page bounds are enrolled while unknown-bound jobs are skipped; test 100-key bound, later-job fairness, duplicate/concurrent reconcilers, lease expiry after process interruption, 2/4/8/16-minute backoff, five-attempt exhaustion and safe logs. Confirm committed scan-row blobs survive cleanup.

Manual acceptance remains pending; this batch is build-verified only.

## Batch 85 — lazy location selection and processed-image cleanup recovery

Code commits: `d6966e1` `perf(locations): load New File branches on demand (FE-21)`; `ec6e76e` `fix(storage): retry superseded scan blob cleanup (BE-12)`. Frontend `pnpm build` passed (5,285 modules; recurring SignalR annotation and empty `pretext` warnings). `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, migration application, SQL/API/HTTP runtime, storage failure injection, browser/screenshots, lint or format checks were run.

- **FE-21 location branch:** Under HTTP and local adapters, select a room, section, almirah and shelf; confirm each selection loads only its direct child branch, parent change clears downstream selections, and a failed request offers Retry instead of looking empty. Check no-room/no-section/no-almirah/no-shelf states, active/full/inactive shelves, record-room disabled, unauthorized direct requests, optional empty placement and final API active-ancestor validation.
- **BE-12 processed-image blob cleanup:** Apply migration `20261208140000_AddProcessedScanBlobCleanupIntents`. Force delete failure and process interruption after ProcessAsync replacement and RevertAsync; verify persisted exact-key intent is recovered later, source/current keys remain readable, both original and processed references protect a key, duplicate reconciler passes do not double-delete, backoff applies, and intent is removed only after safe completion. Inspect retry logs and SQL lease claims.

Manual acceptance remains pending; this batch is build-verified only.

## Batch 86 — API CSV safety and FE-11 staged replacement gap

Code commit: `f1ca215` `fix(reports): neutralize Unicode CSV controls (BE-15B)`. `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, SQL/API runtime, browser, Excel/LibreOffice, lint or format checks were run.

- **BE-15B/FE-23 report CSV:** For authorized test data, export all eight report routes with string values beginning with `=`, `+`, `-`, `@` after BOM, ordinary/Unicode whitespace, ASCII controls and C1 controls. Open in Excel and LibreOffice: no formula may execute; text should remain readable, Hindi/delimiters/quotes/newlines remain valid, and negative numeric cells remain numeric. Verify `reports.export` denies unauthorized calls.
- **FE-11 stored-PDF replacement audit (historical state at Batch 86; superseded by Batch 87):** The original browser-rasterized path exposed scan rows before replacement. Batch 87 implemented hidden durable Append/Replace staging and revision-guarded publication. Use the current migration and acceptance scope in Batch 87; do not treat the initial audit note as the current implementation state.

Manual acceptance remains pending; the code change is build-verified only. The FE-11 staging/publication implementation is now recorded in Batch 87; complete the SQL Server and UI checks there before closing the finding.

## Batch 87 — durable stored-PDF append/replace (FE-11)

Code commits: `5bbb026` `fix(studio): queue stored PDF imports in Studio (FE-11)`; `2c9f880` `feat(studio): publish staged PDF replacements (BE-11)`. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation/empty `pretext` warnings). `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). `git diff --check` passed. No tests, SQL Server migration, API/Hangfire runtime, HTTP or browser checks were run.

- **FE-11 Studio job progress and recovery:** In API mode, queue Append and Replace for stored PDFs. Confirm the side-panel/workflow status identifies filename, version, mode, stage and page counts; active jobs poll; completed jobs refresh the workspace/draft exactly once; failed jobs and conflicts remain visible and do not claim success. Reload while queued/running and confirm persisted job status is recovered. In local mode verify the UI explicitly identifies demo-only behavior and does not claim durable staging. Capture light/dark screenshots at 1536×960, 1280×720, 768×1024 and 390×844; verify progress/conflict copy, keyboard access, no horizontal overflow, and clear next actions.
- **BE-11 Append compatibility:** POST with no body and with `{ "mode": "Append" }`; confirm previous append behavior and response fields remain compatible, repeated intentional appends remain separate, and old clients can still read existing job status DTO fields.
- **BE-11 empty and populated Replace:** Apply the migration to SQL Server. Replace an empty workspace without supplying a revision; verify the API captures its canonical revision and publishes all pages only after staging finishes. Replace a populated workspace with its current revision; verify old membership remains visible while importing and switches atomically to the complete ordered new page set on completion. Confirm OCR text/provenance, source PDF/page lineage, page counts, order and thumbnails.
- **BE-11 conflict and permission safety:** Change/reorder/edit/review the workspace from another desk during staging; confirm publish fails as a conflict and every old page stays intact. Revoke `digitization.upload` or deactivate the requester before publication and confirm the job fails without replacing pages. Include Approved existing scans: non-admin must be blocked, Admin may replace, and a role change during the job is rechecked. Change/delete the source PDF version/hash during import and confirm publication is refused.
- **BE-11 restart and idempotency:** Restart the worker after a page blob write, after staged metadata commit, and before publication. Verify the same job resumes, unique page indexes do not duplicate, exact source hash is checked, and uncertain/repeated job requests return the active matching job or an actionable conflict for a different mode/revision.
- **BE-11 cleanup/migration:** Verify migration up/down against a disposable SQL Server database. Force failed imports with more than 100 pages/keys and transient blob-store delete failures; each pass must process at most 100 exact intents, retry later without skipping remaining keys, retain any key referenced by a scan/attachment/map/derivative/other import, and retain exhausted intents for diagnosis. The old successful-replacement cleanup was best-effort in the original Batch 87 implementation; Batch 94 now adds durable intent/retry coverage. Use Batch 94 scenarios for current behavior.

Manual acceptance remains pending. These commits are build-verified only; do not mark FE-11 fully accepted until the SQL Server and UI scenarios above are completed.

## Batch 88 — Studio OCR status refresh recovery (FE-04)

Code commit: `c3e69fb` `fix(studio): refresh failed OCR status (FE-04)`. Frontend `pnpm build` passed (5,285 modules; recurring SignalR annotation and empty `pretext` warnings). No tests, browser, lint or format checks were run.

- **FE-04 status read recovery:** Open Studio OCR for a scan with a persisted active run. Force the status read to fail, confirm the error and Refresh OCR status action are visible, then restore connectivity and refresh; verify the same job ID, stage, counts and progress resume. Repeat after a terminal result and confirm the latest terminal outcome and saved OCR text appear.
- **FE-04 source binding:** Start a status refresh, switch to another page or switch Original/Processed before the response returns. Confirm the previous source's response cannot replace the selected source's status. Switch back and refresh; verify the correct qualified run is recovered. Confirm a successful “no job” response has a distinct message and removes the recovery action, while another read failure keeps it available.
- **FE-04 accessibility/responsive:** Use Tab/Enter to activate the refresh action and verify its busy label/disabled state. Check at 1280, 768 and 390 widths in light and dark themes; the action must remain associated with the status and avoid horizontal overflow.

Manual acceptance remains pending; this frontend slice is build-verified but not browser-verified.


## Batch 89 — explicit report time semantics (BE-15B)

Code commit: `8d70315` `fix(reports): clarify UTC timestamps (BE-15B)`. `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, SQL/API runtime, browser, lint or format checks were run.

- **UTC event timestamps:** Export Issue, Return, Movement, File Registry, Login History and Overdue reports with known events. Confirm event instants are formatted `yyyy-MM-dd HH:mm UTC` in both report views and CSV, including returned-at and last-movement values. Compare against the persisted UTC event timestamps.
- **Calendar due dates:** Create an issue with the date-only due-date input and confirm Issue Register and Overdue reports show `yyyy-MM-dd` only, with no `00:00` time or timezone suffix. Include a partial return and confirm its literal status remains intact.
- **CSV and display parity:** Confirm all timestamps/date-only values match between authorized report screens and CSV, while existing Hindi text, formula neutralization, row caps, counts and barcode-off column behavior remain unchanged.

Manual acceptance remains pending; this slice is build-verified but has not been runtime-verified.

## Batch 97 — backfill legacy attachments into durable OCR jobs (BE-02)

Code change: the startup `QueueUnprocessedDocumentsAsync` keyset now sends only unprocessed non-Studio attachments without any OCR job history through durable `DocumentOcrJob` creation. Each job snapshots document and record IDs, immutable source version, engine/language/model (or leaves legacy-null snapshot when selector resolution fails), request timestamp and known page count. A stable SHA-256-derived job GUID makes repeated startup scans idempotent after completion. Job creation is capped at the existing 100-row keyset page and dispatch uses the existing conditional worker claim and minutely reconciler. `ImportToStudio` rows remain on the existing page-import worker. API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). Luna high source review found no blocker. No tests, SQL/Hangfire/API runtime checks were run.

- **Legacy non-Studio records:** Seed more than 100 pre-upgrade attachments with `OcrProcessedAt == null` and no `DocumentOcrJob`; verify the first sweep materializes at most 100 jobs and advances by stable ID, and every eligible record eventually receives one durable job with exact source version and engine snapshot. Include PDFs with unknown page count and images with one page.
- **Idempotency and history:** Restart/resubmit the sweep from ID 0 after a backfill job is Queued, Running, Completed and Failed. Confirm no duplicate history/job is created for each document and the deterministic backfill ID remains stable. Confirm a terminal failed backfill remains visible and is retried only through the existing explicit owner action.
- **Dispatch/recovery:** Force job enqueue outage after durable row commit and restart/reconcile; verify `LastEnqueuedAt` allows recovery, worker claims only once, attempts/heartbeat progress and page outcomes/text survive restart. Race two startup sweep invocations and verify one stable row wins.
- **Importer isolation:** For `ImportToStudio` attachments, confirm the legacy/import worker still creates scan pages and does not create an attachment-only backfill OCR job; verify page counts, OCR text and existing import recovery behavior remain unchanged.
- **Legacy worker overlap:** Leave a pre-upgrade legacy Hangfire extraction queued while the backfill sweep runs. Observe whether the legacy and durable workers serialize on the shared OCR lock; verify the saved result/corrections stay valid. A one-off redundant OCR pass remains possible if the old job completes just after the final source recheck and before durable job insertion; record actual outcome and ensure no duplicate pages or overwritten manual corrections.
- **Retry semantics:** For a record with an existing terminal `DocumentOcrJob`, verify startup does not create a new job. Trigger retry explicitly in the owner-facing workflow and confirm it creates/reuses the intended active job and exposes progress.

Manual acceptance remains pending; BE-02 remains partial pending SQL Server/Hangfire and legacy-upgrade acceptance.

## Batch 93 — remove per-row case conversion from worklist search (BE-13)

Code change: SQL Server paged Worklist and Review search predicates explicitly collate the same four fields to `Latin1_General_100_CI_AS` rather than applying `LOWER()` to each searched column. This keeps matching case-insensitive even if the database default is case-sensitive, and accent-sensitive like the selected collation. Other providers retain explicit case folding. Matching remains substring-based. API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests or SQL/API runtime checks were run.

- **Case-insensitive parity:** Search Worklist and Review using upper-, lower- and mixed-case variants of the same barcode, file number, subject and department term. Confirm each variant returns the same filtered rows, totals and page boundaries. Where available, repeat with a case-sensitive database default to confirm the explicit collation controls matching.
- **Query shape:** On the target SQL Server, capture representative page queries with selective identity and text terms. Confirm predicates no longer wrap file columns in `LOWER()`, verify `Latin1_General_100_CI_AS` is available, and compare CPU/elapsed time at representative row counts. Record that `%term%` substring matching may still require scans; do not claim index seeks for it.
- **Paging and permissions:** With more than one page of matching rows, confirm deterministic order, filtered and collection totals, page clamping, and unchanged attachment-count redaction for callers without `files.view`.

Manual acceptance remains pending; this slice has not been built or runtime-verified.

## Batch 95 — bound legacy/import PDF OCR source memory (BE-03)

Code change: the shared `ProcessDocumentAsync` path used by legacy attachment processing and Studio imports copies PDFs to a GUID-named temporary PDF inside the private document root, enforcing the 48 MiB cap and calculating SHA-256 in the same streaming pass. Docnet/PDFium opens the temp path and renders one page at a time. The source stream closes before PDFium opens the temp artifact. Normal, exception and cancellation paths delete it; periodic cleanup removes only old GUID-matched OCR temp files after the 24-hour age and exclusive-open checks. Images retain the existing bounded byte-array path. API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, OCR/SQL/runtime checks were run. Durable tracked attachment jobs are covered in Batch 96.

- **PDF limits and page memory:** Process a valid one-page, multi-page and configured-maximum PDF; confirm source SHA-256 stays identical and each page's saved OCR/outcome/revision becomes visible as it commits. Confirm a PDF above the page cap fails with the existing resource-limit result, and a source above 48 MiB fails without blank/success outcomes or source mutation. Include a PDF with already committed pages and resume; verify completed pages are skipped and missing/failed pages follow existing retry rules.
- **Correction and Studio import compatibility:** Rerun a source containing a manually corrected page and confirm corrected text remains unchanged. Start stored-PDF Studio import with a matching source hash, interrupt between durable page checkpoints, resume, and confirm no duplicate rows/blobs. Change source bytes/hash before publication and confirm the job fails safely.
- **Temp privacy and cleanup:** During processing, confirm the temp is under the configured private document root and not under a system temp/public directory. After success, OCR error, cancellation, byte-limit rejection and source-hash mismatch, confirm per-call cleanup removes the temp. Simulate an abandoned `.recordroom-ocr-{guid:N}.pdf` older than 24 hours and confirm the sweep deletes it only when it can obtain exclusive access; recent, malformed-name and actively-open files must remain. Confirm deletion failures are logged and retried by a later sweep.
- **Image compatibility and platform:** Process a supported image below and above the 25M pixel limit; confirm image processing remains byte-array based and the pixel/48 MiB limits are unchanged. Repeat PDF OCR and cleanup on Windows and the Linux deployment target, including shutdown/cancellation while PDFium is active.

Manual acceptance remains pending; BE-03 remains partial until the full finding and image-path/memory/runtime acceptance are complete.

## Batch 96 — bound durable attachment PDF job memory (BE-03)

Code change: `ProcessTrackedDocumentOcrAsync` now stages source PDFs to the same bounded temp file under the private document root used by Batch 95. It passes `pdfPath`/`pdfLength` to `ExtractPagesAsync`, then Docnet/PDFium renders one page at a time. The 48 MiB limit, incremental-copy semantics, temp disposal and stale-file sweep are shared. Image jobs still use the existing capped byte-array path. Per-page `RecordPageAsync` persistence, outcome counts, refresh hints, engine/language snapshots, correction guards, revision checks, resume selection and terminal mapping are unchanged. API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). Independent Luna high source review found no blocker. No tests, SQL Server, Hangfire or OCR runtime checks were run.

- **Durable job progress/resume:** Queue a multi-page attachment OCR job and observe persisted per-page outcomes and saved text after each commit. Interrupt after one committed page, restart/retry, and confirm completed/blank/correction-skipped pages are not rerun while failed/incomplete pages follow existing retry behavior. Verify refreshed page text remains exact and the job's result revision/counters match persisted data.
- **Source bounds and identity:** Verify a PDF at the 48 MiB cap hashes to the exact original bytes and is processed; an over-limit source reports `resource_limit` without changing saved text or falsely incrementing page outcomes. Change/deactivate the source version during a queued job and confirm existing source-version guards reject stale work.
- **Temp lifetime:** Observe the PDF temp inside the private root only while the job runs. Confirm cleanup after success, page/provider failure, timeout and cancellation. Verify interrupted leftovers are removed only after 24 hours and exclusive access; active/recent files remain. Repeat the queued/running path on Windows and Linux deployment storage.
- **Correction/image regression:** Rerun a manually corrected page and confirm its saved correction remains and the job reports `skipped_correction`. Process one supported image and verify it uses the bounded byte path with unchanged 25M pixel and 48 MiB limits.

Manual acceptance remains pending; BE-03 remains partial until these OCR/SQL and broader end-to-end scenarios pass.

## Batch 92 — direct Studio page positioning (FE-10)

Code change: reorder mode adds a labeled page selector and a validated 1-based destination field. The action delegates to the existing reorder function, preserving source scan identity, selected page, dirty/conflict state, accessible move announcement and explicit save flow. Frontend production build passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). No tests or browser checks were run.

- **Long workspace:** With 100 and 240 pages, reorder a page from the first position to the last, last to first, and across adjacent positions. Confirm the exact 1-based resulting order, visible page selection, URL/source identity, preview, and existing keyboard reorder operations continue to work.
- **Input validation:** Confirm no page, non-integer values, 0, negative values, and values above the page count cannot move a page. Confirm the current position announces that no move was needed; verify valid end positions and same-position handling.
- **Save/conflict/recovery:** Make multiple direct moves and save once; confirm only the existing save path persists order and updates dirty state. Introduce a concurrent server reorder, refresh failure, and save failure; verify move controls are guarded during conflict/refresh errors and the existing conflict/retry/reload behavior preserves the user's draft.
- **Accessibility and layout:** Complete using keyboard only with visible focus and associated labels. Confirm the live announcement states the moved page and destination. Capture screenshots at 1536×960, 1280×720, 768×1024 and 390×844 in light/dark themes; verify the controls wrap, remain reachable, and do not cause horizontal overflow with long filenames/page counts.

Manual acceptance remains pending.

## Batch 94 — durable cleanup after successful Studio replacement (BE-11/BE-12)

Code change: successful Replace now records the old original and processed scan blob keys in the existing cleanup-intent table inside the same SQL transaction that publishes new membership and removes old scan rows. The scheduled reconciler claims exact keys and checks scan pages, attachments, maps, derivatives, staged Studio pages, import blob intents and nonterminal scan OCR jobs before deleting. Existing per-key lease, retry/backoff, and safe handling of a crash after deletion remain in use. No schema migration is needed. API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests or SQL/runtime checks were run.

- **Publication atomicity:** Complete a successful replacement and verify old scan membership disappears atomically with the new pages while cleanup intent rows for the prior original/processed keys commit in that same transaction. Verify a rollback leaves both old membership and no replacement cleanup intents from the rolled-back transaction.
- **Durability/retry:** Force private-store deletion failure and terminate/restart the worker after publication; confirm the exact old key remains queued and a later scheduled pass retries it. Simulate a crash after blob deletion but before intent removal and confirm retry is safe. Check lease expiry and bounded backoff.
- **Reference safety:** Before cleanup, retain the key from each reference source in turn: current scan original/processed key, attachment, map, derivative, staged Studio page, import blob-key intent, or queued/running OCR source. Confirm it is not deleted while referenced and is retried later. Confirm only old exact keys are considered; never perform a directory-wide sweep.
- **Observability/idempotency:** Exercise two worker processes against one cleanup row; only the lease owner should delete. Verify duplicate intents are harmless, per-row attempts/logging are accurate, already absent blobs complete safely, and delayed cleanup does not alter the newly published workspace.

Manual acceptance remains pending.


## Batch 90 — document preview fetch and image decode recovery (FE-02)

Code commit: `8d564f4` `fix(reader): recover document preview loads (FE-02)`. Frontend `pnpm build` passed (5,285 modules; recurring SignalR annotation and empty `pretext` warnings). No tests, browser, lint or format checks were run.

- **FE-02 fetch retry:** In a map or review preview, fail the document fetch once and confirm the alert explains that the document could not be opened and provides a keyboard-focusable Retry loading document action. Restore the request and retry; verify the same file, document version and requested page load, with Download and Open in new tab disabled until the retry succeeds.
- **FE-02 image decode retry:** Return corrupt or unsupported image bytes with an image content type. Confirm the blank/broken image is replaced by an error and retry action, and toolbar Download/Open actions cannot expose that failed preview. Then retry with valid image bytes and confirm it renders at the existing zoom and controls work.
- **FE-02 identity and accessibility:** Repeat for PDF, image and non-previewable file types, including switching to another document while the first request is pending. Confirm a late response cannot replace the selected document; error text is announced, keyboard focus reaches Retry, and retry does not change the selected page/version or route.

Manual acceptance remains pending; this frontend slice is build-verified but not browser-verified.

## Batch 91 — reject unsupported OCR engine snapshots (BE-05)

Code commit: `e81007a` `fix(ocr): reject unknown engine snapshots (BE-05)`. `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, SQL/API runtime, native OCR, browser, lint or format checks were run.

- **Supported snapshots:** Queue OCR jobs with Tesseract and PaddleOCR snapshots. Confirm each resolves to its matching provider and reports the matching engine/model metadata; no cross-provider fallback occurs.
- **Unsupported snapshot:** In a disposable job row, set the captured engine to an unsupported value and execute the worker. Confirm OCR records a visible engine failure, does not invoke Tesseract, does not label the result blank/success, and preserves previously saved/corrected text.
- **Legacy null snapshot:** Execute a pre-snapshot job with a null engine and confirm its documented configured-selector fallback still works.

Manual acceptance remains pending; this slice is build-verified but has not been runtime-verified.

## Batch 98 — attachment OCR legacy page provenance (BE-04)

Code commit: `fc4dcbd` `fix(ocr): preserve unknown attachment text (BE-04)`. Migration: `20261209100000_AddAttachmentOcrPageProvenance`. Frontend `pnpm build` passed (5,285 modules; existing SignalR annotation and empty `pretext` warnings). API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). Luna high independent source review found no blocker; the review prompted pre-seeding protected outcomes for unknown page-count jobs. No tests, migration execution, SQL Server/API/Hangfire/OCR runtime, HTTP, browser, lint or format checks were run. The first API build caught a misplaced EF mapping; this was moved to `RecordFileDocuments` and the final solution build passed.

- **Migration and compatibility:** Apply the migration up and down on a disposable SQL Server database; confirm the nullable source JSON and zero-default counter match the EF model. Existing attachment text must be read as `legacy_unknown`; migration must not assign machine/manual origin by guess.
- **Existing text protection:** Seed legacy PDF and image OCR pages with non-empty values and empty-string values in the JSON map and legacy sidecar. Run both tracked attachment OCR and the shared legacy rerun path. Confirm old values, keys and source markers survive. For durable jobs, confirm preserved pages receive `preserved_legacy` outcomes/counts and are excluded from extraction when the page count is known.
- **Manual edits and clears:** Edit text and deliberately clear a page using the correction endpoint. Rerun both worker paths; confirm non-empty manual text and empty manual clears remain unchanged and report as `skipped_correction` in tracked jobs.
- **Machine provenance:** Process a page with no saved value and verify the source is `machine`; process a previously machine-sourced page and verify normal rerun update behavior; blank recognition must not erase prior machine text. Confirm newly discovered blank outcomes and absent map keys remain accurately represented.
- **Unknown page count/recovery:** Use an old document with `PageCount = null`, including positive saved page keys and correction markers. Confirm pre-seeded protected pages are not sent to OCR, remain terminal across restart/resume, and counts/outcomes stay unique. Because source page bounds cannot be validated when total count is unknown, validate the seeded keys against the actual PDF during acceptance.
- **Studio import and UI:** Import an attachment into Studio and confirm imported scan text/source remains consistent with attachment provenance. Verify old clients tolerate the additive DTO counter and the OCR status shows a distinct preserved-legacy count without mislabeling it as a correction or OCR success.

Manual acceptance remains pending. BE-04 is build-verified only; do not mark the finding fully accepted before SQL Server migration, durable-job and legacy-worker scenarios are completed.

## Batch 99 — durable blob cleanup after Studio reset (FE-28)

Code commit: `c695e61` `fix(studio): retry reset blob cleanup (FE-28)`. No migration was needed; it uses the existing `ProcessedScanBlobCleanups` table and reconciler. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). No tests, SQL/API/storage runtime or browser checks were run.

- **Reset transaction and rollback:** Reset a workspace with multiple original/processed scan blobs. Confirm each distinct exact storage key receives one cleanup intent in the same transaction that removes selected scan rows and writes audit events. Force an exception before commit; verify scan rows remain and no cleanup intents from that reset persist.
- **Retry and idempotency:** Force storage deletion to fail after a successful reset. Verify the intent remains with retry/backoff state and a later reconciler pass deletes/completes it. Simulate worker interruption after blob deletion but before intent completion; verify a retry safely handles an already absent blob. Run two reconciler workers against one cleanup-intent row and confirm only the lease owner processes it.
- **Reference protection:** Before reconciliation, attach an intent key to a current scan reference or active OCR source and confirm it is retained/deferred; remove the reference and confirm a later pass deletes it. Verify unrelated keys are never considered.
- **Data isolation:** Confirm reset cleanup never deletes original attachment documents, maps, derivatives, staged/import PDFs or built deliverable PDFs. Verify workspace revision, approved-page guard, returned remaining membership and audit records are unchanged.

Manual acceptance remains pending. FE-28 is build-verified only; do not mark reset fully accepted before SQL-backed transaction/retry and UI conflict scenarios are completed.

## Batch 100 — durable cleanup after Studio workspace replacement (BE-12)

Code commit: `ad3cdb2` `fix(studio): retry replaced workspace cleanup (BE-12)`. No migration was needed; the endpoint now records exact cleanup intents in the existing table and uses the existing reconciler. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). No tests, SQL Server/storage/API runtime, HTTP or browser checks were run.

- **Rollback/publication:** Replace a workspace and verify superseded original/processed scan keys are recorded as exact cleanup intents in the same transaction as removing old membership and auditing. Force a transaction failure and confirm old membership remains and no cleanup intent from the failed replacement commits. Confirm staged membership becomes visible only according to the existing atomic replacement flow.
- **Retry/recovery:** Force private-store delete failure and confirm the exact old-key intent remains retryable with lease/backoff; later success completes it. Interrupt after deletion but before intent completion and confirm retry tolerates an already absent blob. Run two reconciler workers against one intent row and confirm only the lease owner processes it.
- **Reference safety:** Keep a cleanup key referenced by a staged/current scan row or active OCR job and confirm it is retained/deferred; remove the reference and confirm a later reconciliation can delete it. Confirm staged page blobs still open after replacement publication and are never included as superseded keys.
- **Scope/compatibility:** Verify only distinct old original/processed scan keys are enqueued. Attachments, maps, derivatives, staged PDF imports and built deliverable PDFs remain readable. Check workspace revision, permission guard, response membership and audit history are unchanged.

Manual acceptance remains pending. BE-12 is build-verified only; do not mark the broader finding fully accepted before SQL Server transaction/retry and Studio UI conflict scenarios are completed.

## Batch 101 — recover SignalR after automatic retry exhaustion (FE-19)

Code commit: `9eb4b1d` `fix(realtime): recover after retry exhaustion (FE-19)`. Frontend `pnpm build` passed (5,285 modules; existing SignalR annotation and empty `pretext` warnings). Independent Luna high source review found no blocker. No tests, lint, format, browser or live SignalR checks were run.

- **Visible-tab reconnect:** Keep an authenticated tab visible and unavailable to the hub until SignalR exhausts its built-in automatic retries. Restore the hub without changing tabs; verify a fresh connection starts automatically, the current desired group set (up to the existing 31-client-group cap) is restored, then active query listeners refresh exactly once. Group overflow beyond that pre-existing cap is a separate open issue.
- **Backoff and online event:** Keep the hub unavailable and confirm fresh-connection retry delay grows from 1 second to a 30-second cap rather than spinning. Bring the browser online while a retry timer is pending and confirm it attempts immediately. Repeat for a live connection whose `Subscribe` calls keep failing; verify same-connection group restoration retries with capped backoff and listeners are not notified before all desired groups rejoin.
- **Session cancellation:** While a fresh retry is pending, sign out or change account/token and confirm no old-token connection starts. While retry is pending, unmount/release all channel consumers and confirm the retry timer is canceled. Reset/disconnect must also clear both connection and group-sync retry timers.
- **Race/deduplication:** Change desired entity groups while a retry is pending and verify restoration uses the latest set. Resolve a delayed old Subscribe/Unsubscribe after automatic reconnect and confirm it cannot mark stale groups joined. Trigger wake/pageshow and `online` near the same time; confirm query listeners receive one recovery invalidation after group restoration.
- **Failure behavior:** Persistent hub failure should leave the normal app usable without a fabricated connected/success state; retries continue only while the token and active consumers remain. Verify an initial first-ever connection does not announce a recovery event before a successful join.

Manual acceptance remains pending. FE-19 is build-verified only; complete the live multi-user SignalR and browser acceptance before considering the finding closed.

## Batch 102 — opt-in GitHub Actions checks with `[CI]`

Code commit: `70eb403` `chore(ci): gate checks on commit marker`. Workflow source review passed; no Actions run was triggered. The small `Check for [CI] marker` job runs on existing push and pull-request events. It scans all commit messages in a push payload or paginated PR commit list; the expensive frontend and API jobs run only if any message contains literal `[CI]`. Existing job commands are unchanged. The marker gate uses read-only permissions and supports fork PRs.

- Push a commit or batch with no `[CI]` in any commit message. Confirm only the marker gate executes and frontend/API checks are skipped.
- Push a batch containing one commit with `[CI]`; confirm both jobs run. Also test a commit message with `[CI]` in its body, and a PR where a non-head commit has the marker.
- Use a fork PR and confirm the read-only paginated commit lookup detects the marker.
- Check repository branch protection: require the `Check for [CI] marker` status if a marker lookup failure must prevent merging. The repository protection settings were not changed. GitHub still creates a lightweight workflow run for the gate because it cannot natively filter workflow triggers by commit message.

No marker-bearing commit was pushed by this implementation, so remote gate execution remains pending.

## Batch 103 — reconcile queries above the SignalR group cap (FE-19)

Code commit: `1878d0f` `fix(realtime): reconcile overflow subscriptions (FE-19)`. The existing server cap remains 32 memberships per connection, with 31 available to client subscriptions. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). Luna high independent source review found no blocker. No tests, browser or live SignalR checks were run.

- **Cap and fairness:** Mount more than 31 active entity-scoped queries and confirm server membership never exceeds 32 total (dashboard plus 31 client groups). Confirm active overflow groups receive one local reconciliation turn per second, least-recently-reconciled first; new and shifting groups cannot starve a stable group during churn. Verify expected worst-case interval scales with overflow group count.
- **Exact isolation:** Overflow one `files:<id>` query while a broad `files` query remains within the subscribed set. Confirm synthetic scoped events refresh only consumers retaining that exact group and do not refetch the broad query or another file's query. Repeat for `digitization:<id>`.
- **OCR status:** Overflow the attachment/document groups for `useDocumentOcrRun`. Confirm a synthetic event for the matching file/document ID reloads the persisted status, while unrelated entity events and the synthetic action do not trigger OCR-specific work for other documents. Active-job polling and real OCR notifications remain unchanged.
- **Lifecycle:** Remove all overflow groups, unmount the last listener, sign out/change token, reset/disconnect the realtime client, or interrupt and restore the hub. Confirm timers stop and resume only with active authenticated consumers and an established connection. Confirm automatic reconnect invalidation still happens once after group restoration.

Manual acceptance remains pending. FE-19 remains partial until group-cap load, browser and live authorization/reconnect behavior are accepted.

## Batch 104 — explain disabled feature routes (FE-21)

Code commit: `7e31159` `fix(navigation): explain disabled features (FE-21)`. Luna high independent source review found no blocker. Frontend production `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). No tests, browser, screenshots or live API checks were run.

- Visit guarded Rooms, Maps, Barcodes, Scan and Admin location/map routes with the relevant feature enabled and disabled. Enabled routes should render their regular content; disabled routes should name the unavailable feature and offer a Files action instead of silently redirecting.
- For HTTP configuration, observe the loading state before a feature decision. Simulate/reproduce configuration failure and retry: the error/retry state must remain distinct from confirmed feature-off guidance, and retry should resolve to the correct enabled/disabled result.
- Check a user lacking the route permission while the feature is off. Permission denial should take precedence over the feature-off content. Repeat with permission granted to confirm the feature-specific unavailable panel appears.
- Open `/files/{fileId}/map` directly. During configuration loading the file context should remain visible; with Maps off, confirm the file-specific Maps-unavailable panel and Open document action remain attached to the same record; with Maps on, confirm map content renders. Without `files.view`, confirm access remains denied.
- Check action links, keyboard navigation/focus, screen-reader names, narrow viewport wrapping and feature labels for every guarded route. Compare local and HTTP configuration behavior.

Manual acceptance remains pending; FE-21 remains partial for its other implementation and scale/identifier flow gaps.

## Batch 105 — use one file review-state snapshot (FE-13)

Code commit: `6aae910` `fix(review): load one scoped review snapshot (FE-13)`. Frontend and API production builds passed: `pnpm build` transformed 5,285 modules and completed with existing SignalR annotation/empty `pretext` warnings; `dotnet build RecordRoom.slnx --no-restore` passed with 0 errors and 2 existing nullable warnings. Luna high independent source review found and closed the permission issue before the final build. No tests, SQL/API runtime, browser or screenshot checks were run.

- Open `/review/{fileId}` for a file with pending scans only, PDFs only, both types, and neither. Confirm the existing file heading and correct pending counts/actions, including “Review complete” only when both arrays have loaded successfully and are empty.
- In browser network tools, confirm the review page uses one `GET /api/files/{id}/review-state` for scans and PDFs, in addition to the separate file-detail read. Confirm no scans-only or PDFs-only partial state can display as complete if the combined request fails.
- Return a malformed successful payload from a controlled test proxy (missing `scans` or `pdfs`, or either field not an array). Confirm the adapter reports an incomplete-response error and the page shows Retry instead of “Review complete.” Then restore a valid empty response and confirm the true complete state.
- Check authorization combinations: a user with both `digitization.view` and `files.view` can load the review-state route; without either permission the endpoint denies access. Include a reviewer who can decide pages but lacks `files.view`; verify the page shows a retryable denial rather than exposing PDF derivative metadata.
- Change review status from another desk while loading or between page visits. Confirm the read reflects one API snapshot, refresh/retry updates both collections together, stale/missing files follow the existing not-found behavior, and successful review refreshes review state plus file status.
- Compare local adapter behavior for missing, empty and mixed scan/PDF states. Keep mutation authorization, exact target IDs, stale revision conflicts, rejection reason and audit behavior unchanged.

Manual/API role acceptance remains pending. FE-13 remains partial for queue paging, explicit selection under background membership changes, large preview, visual accessibility and runtime acceptance.

## Batch 106 — recover permission revocation across API nodes (BE-07B)

Code commit: `7f678cb` `fix(auth): reconcile role permissions across nodes (BE-07B)`. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high independent source review found and closed the last-grant empty-state issue and same-node stale cache/subscription race. No tests, SQL/migration, Redis, multi-node, HTTP or live SignalR checks were run.

- Apply `20261209090000_AddRolePermissionRevisions` to a disposable SQL Server database containing stored role grants. Confirm existing nonempty roles are marked configured and keep their current stored grants; roles with no stored rows retain their prior default-fallback behavior. Confirm a fresh database starts with unconfigured revision rows, the normal seeder adds default grants and marks all canonical roles configured, and Admin remains fixed to the full catalogue.
- Revoke the final permission from a non-Admin role that is allowed to become empty. Confirm the grant, audit entry, configured flag and incremented revision commit together. Check the matrix, a new API authorization request and a live session after reconciliation: the old default permission set must not return. Re-grant one permission and confirm only the intended grant is effective and authorized subscriptions can recover.
- Run two API nodes against the same SQL Server and Redis. Warm the same role cache and open broad/resource SignalR subscriptions on both. Revoke a grant and confirm Redis Pub/Sub remains the prompt path. Separately disconnect Redis or drop one invalidation message; within `Permissions:RevisionPollIntervalSeconds` plus reconciliation time, the other node must clear its role cache and remove/deny unauthorized groups. Confirm unrelated roles/groups remain live.
- On one node, race repeated hub `Subscribe` calls and permission checks against grant revocation. Confirm post-revoke requests/subscriptions cannot re-admit on a stale cached grant; then restore the grant and confirm a fresh authorized Subscribe succeeds. Confirm permission cache fill and local reconciliation do not deadlock under concurrent changes.
- Restart a node after a revision change; confirm startup reads the persisted revisions, reconciles local state, and later changes are detected. Stop SQL briefly or induce a poll failure; confirm passes remain sequential, failures are logged/retried, and the next successful poll converges. Check the configured poll interval at minimum, default and clamped maximum values.

Manual acceptance remains pending. Cross-node convergence is eventual when Redis delivery is unavailable: allow the configured poll interval plus the time to read grants and reconcile active memberships.

## Batch 107 — refresh active caller capabilities (FE-31)

Code commit: `20f477c` `fix(auth): refresh live caller capabilities (FE-31)`. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings); API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API/test projects compiled). Luna high independent source review found no blocker. No tests, browser, Redis/multi-node, HTTP runtime or SQL checks were run.

- Open an authenticated session for each role that can be granted/revoked. Include one account without `audit.view`. Revoke a permission from an admin session and confirm the affected user's visible routes/actions refresh promptly through the capability endpoint without waiting for focus or the 60-second fallback. Restore the grant and confirm actions return.
- Use two API nodes with Redis available, then repeat with Redis invalidation unavailable/missed so the role revision poller reconciles each node. Confirm every affected active session refreshes; sessions for other roles are not unnecessarily refreshed. Include newly connected, disconnected, revoked and reconnecting sessions.
- Inspect the `permissions.changed` SignalR frame: it must have no payload or grant/role/user details. Confirm it targets only tracked, non-revoked connections for the reconciled role, and is delivered only after that node's cache/group reconciliation.
- Confirm HTTP mode calls `/api/auth/me` after the event and updates the caller's capability state. Revoke a permission while its protected page is open; verify controls disappear and a direct protected API request is still denied even before the UI update. Local/demo adapter behavior must remain unchanged.
- Disconnect SignalR during the grant change, reconnect, and confirm existing reconnect/focus/visibility/60-second refresh paths converge. Sign out or switch accounts while an event/request is in flight; confirm no previous caller's capability result is applied to the new session and listeners/timers are removed on unmount/StrictMode effect cleanup.

Manual acceptance remains pending. FE-31 remains partial for capability readiness/guard states, recent-history privacy, deployment-specific sign-in and protected deep-link acceptance.

## Batch 108 — reconcile feature settings across API nodes (BE-16)

Code commit: `697305c` `fix(config): reconcile feature switches across nodes (BE-16)`. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors; 2 existing nullable warnings; API/test projects compiled). No tests, SQL, multi-node, HTTP, SignalR, browser or deployment checks were run.

- Start two API nodes against one disposable SQL Server database. Change each feature switch through the Settings API on node A. Confirm node A's `/api/config`, gated routes and active subscription cleanup update immediately, then node B converges within `Permissions:RevisionPollIntervalSeconds` plus query/reconciliation time even if it misses the `features.updated` notification.
- Test all four known keys (`barcode`, `recordRoom`, `maps`, `support`) individually and in one multi-key update. Confirm each snapshot is applied atomically, unrelated keys retain their values, disabled feature routes return the established response, and a restored switch re-admits only currently authorized subscriptions.
- For a database with a missing feature row, set and vary `Features:{key}Enabled`; confirm that missing key uses the configured environment fallback on every node. Add the database row and confirm it becomes authoritative. Confirm unknown database keys do not alter the public known-key snapshot.
- Disconnect Redis or suppress the feature update notification: both nodes must still converge through polling. Pause SQL, force a query failure, then restore it; confirm the error is logged, no incomplete snapshot is applied, and the next pass converges. Check interval values at the minimum, default and clamped maximum; confirm passes do not overlap.
- Race a local settings update with the local poller and perform a concurrent update through the other node. Confirm a stale same-node read is serialized with the write; any cross-node race converges to the latest committed database snapshot at the next pass. Confirm active subscription reconciliation removes disabled-feature groups without touching unrelated roles/resources.

Manual SQL/multi-node/runtime acceptance remains pending. This source change addresses only feature-setting propagation; BE-16 remains partial for production readiness, least-privilege database access, backup/restore rehearsal and deployment evidence.

## Batch 109 — share scan OCR feedback in Reader and Studio (FE-04)

Code commit: `bf7e4aa` `fix(ocr): share reader and studio feedback (FE-04)`. Frontend `pnpm build` passed (5,286 modules; existing SignalR annotation and empty `pretext` chunk warnings). Luna high independent source review found no permission or source-scoping regression. No tests, browser or screenshot checks were run.

- Queue OCR in Reader, open the same scan in Studio, and confirm both show consistent stage, progress, source revision/variant, detail and terminal/partial outcome. Repeat by starting in Studio and reopening Reader.
- Confirm blank recognition, preserved correction, completed-with-failures and failed-with-saved-pages states use the shared status presentation without changing or hiding the latest saved text. Confirm status-read failure exposes the correct refresh action and submit errors remain visibly announced.
- Check retry eligibility: only a failed/partial failed job with a document, an authorized user and no active/submitting run exposes an enabled retry. The immutable/unauthorized Studio action remains unavailable; direct API authorization continues to govern the server.
- Navigate between scans, switch original/processed source and reopen after a delayed status response. Confirm a result or status cannot appear under a different scan, source revision or variant. Confirm job progress stays separate from review status.
- Use keyboard-only navigation and a narrow viewport in both views. Confirm feedback wraps without obscuring OCR text, status remains a live announcement, progress is labeled, action names are clear and focus can reach retry/refresh controls.

Manual/browser acceptance remains pending. FE-04 remains partial for visual review, cross-view live refresh, built-PDF snapshot/source handling, full Studio redesign and related OCR workflow criteria.

## Batch 110 — recover missed cross-node session revocations (BE-16A)

Code commit: `8e14f90` `fix(auth): recover missed session revocations (BE-16A)`. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high independent source review found no identity, retry or logging blocker. No tests, SQL, Redis, HTTP, multi-node or live SignalR checks were run.

- Run two API nodes against one disposable SQL Server and Redis. Connect one session to both nodes and subscribe both to dashboard and a file-resource group; keep a separate session active. Revoke the first session through node A while node B misses the Redis event (disconnect B's subscriber or suppress delivery). Confirm node A cleans immediately and node B stops sending notifications/removes the session and resource groups within `Permissions:RevisionPollIntervalSeconds` plus pass time. Confirm the separate session remains connected.
- Immediately after logout, before the fallback poll runs, replay the closed token against protected HTTP and a Hub invocation on node B. Both must fail closed through the existing validator even while a stale outbound membership is awaiting cleanup.
- Repeat for username change, role change and deactivation on one node while the other misses Pub/Sub. Confirm active local sessions for that account are removed, while sessions belonging to other users/roles remain.
- Force SignalR group removal to fail on the receiving node. Confirm the connection is marked revoked and excluded from subsequent sends even though physical cleanup failed; restore group operations and verify a later poll retries and removes the retained groups. Check repeated Redis + fallback revoke delivery is idempotent.
- Verify the poller only checks distinct sessions with tracked authenticated connections on its own node, passes the same session/user identity fields to the shared validator, and does not log session IDs or claims. Check poll interval minimum/default/clamped maximum, no overlapping passes, cancellation, database failure logging and recovery.

Manual SQL/multi-node/realtime acceptance remains pending. Logout/revocation notification delivery is bounded by the configured interval when Redis delivery is missed; HTTP and Hub invocation validation remains immediate.

## Batch 111 — window the Studio composition rail (FE-10)

Code commit: `7918b7d` `perf(studio): window composition page rail (FE-10)`. Frontend `pnpm build` passed (5,286 modules; existing SignalR annotation and empty `pretext` chunk warnings). Luna high independent source review caught and closed selected-row visibility after same-ID reorder; no tests or browser/screenshots were run.

- Open a 150+ page Studio workspace at the first, middle and last pages. Confirm the selected scan remains in view and the rail renders no more than 23 buttons (22-window rows plus a selected row outside that window); composition position, scan ID selection, page/version, filename and status remain correct.
- Open a deep link to a page outside the initial window. Confirm its selected button is present and visible, URL selection is preserved, and scrolling through the rail updates the bounded window without jumping the main workspace.
- Reorder pages and add/remove pages while the selected scan ID stays the same. Confirm the selected composition position updates and the row scrolls into view after movement; first/last and membership boundaries remain correct.
- Navigate using Arrow Up/Down, Home/End and Page Up/Down. Confirm the URL-backed selected scan, focus and scroll position move together, with clear focus styling and no selection outside the available range. Verify keyboard-only access and screen-reader names/positions.
- At the 2xl breakpoint, inspect the rail's independent scrolling, fixed row spacing and long filename truncation. At narrower widths confirm the rail stays hidden and the existing direct selector/stepper remains usable. Capture desktop and mobile screenshots after implementation testing is authorized.

Manual/browser acceptance remains pending. FE-10 remains partial for large-workspace end-to-end behavior, accessibility/layout review and the remaining Studio visual redesign.

## Batch 112 — preview Studio PDF build eligibility (FE-11)

Code commit: `f10b69a` `feat(studio): preview PDF build eligibility (FE-11)`. API solution build passed (0 errors; 2 existing nullable warnings; API/test projects compiled); frontend `pnpm build` passed (5,286 modules; existing SignalR annotation and empty `pretext` chunk warnings). Luna high independent source review found no authorization, ordering, race or operation-ID blocker. No tests, SQL, HTTP/API runtime, browser or screenshot checks were run.

- Open the Studio PDF build form for a file with no approved pages. Confirm the preflight has an explicit no-source blocker and no misleading `Can build` state; submit anyway only for the manual race case and confirm the build endpoint remains authoritative.
- Test mixed approved sources: readable original, readable processed, missing file, empty file, unreadable/corrupt file, one source over the per-file limit and a set over the aggregate limit. Confirm the API summary reflects the exact selected/latest-approved sources in output order, records source variant/size and identifies the page-specific blocker without exposing storage keys or filesystem paths.
- Reorder pages, approve a newer page version, or remove/replace a source after preflight and before submission. Confirm the preflight is labeled advisory and BuildPdf reselects/revalidates current order, membership and bytes; it must not compose stale preflight sources. Retry an ambiguous build with the same operation ID and confirm no duplicate derivative is created.
- Refresh readiness after fixing a missing/empty source. Force a preflight request failure and confirm the error is separate from a failed build, refresh recovers, and the existing Build action still uses authoritative server checks. Confirm `studio.use` denies both the preflight route and build route; a caller with access to list PDFs only must not gain preflight access.
- Compare local/demo mode and verify the panel says its registered-byte checks are demo-only, does not claim actual storage readability or server size enforcement, and preserves deterministic local build selection/order.
- Confirm links open only a matching loaded scan by scan ID, page, and version, and long ordered lists remain scrollable and readable at narrow widths and with keyboard/screen reader navigation.

Manual SQL/API/browser acceptance remains pending. FE-11 remains partial for source-change races, upload/import recovery, endpoint authorization and visual acceptance.

## Batch 113 — persist deleted-attachment blob cleanup (BE-12)

Code commit: `0187bf4` `fix(storage): persist attachment cleanup intent (BE-12)`. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high independent source review confirmed row removal, exact-key cleanup intent and audit share one transaction and the existing worker protects references and retries. No tests, SQL, storage, HTTP or runtime checks were run.

- In a disposable SQL Server/store environment, delete an attachment and confirm the `FileDocument` row, delete audit entry and exact-key cleanup intent commit together. Force a failure before transaction commit and confirm all three remain unchanged/no cleanup intent exists.
- Force `IPrivateDocumentStore.DeleteAsync` to fail after deletion; confirm the durable intent remains and attempts/backoff update. Restore storage and wait for the existing recurring worker; confirm the exact unreferenced key is removed and the intent is cleared.
- Create another durable reference to the same key (attachment, scan original/processed, map, derivative, staged import page/blob key or active scan OCR job). Confirm the worker defers deletion and schedules another check. Remove that reference and confirm later cleanup succeeds.
- Delete one attachment version while other versions and generated derivatives remain. Confirm each unrelated row/content remains readable and only the deleted attachment's exact key becomes eligible. Confirm retries are idempotent after worker restart and lease expiry.

Manual SQL/storage/runtime acceptance remains pending. BE-12 remains partial for remaining orphan reconciliation, low-storage, ACL, restore, lease/platform and concurrency checks.

## Batch 114 — persist direct scan deletion cleanup (BE-12)

Code commit: `986b5e8` `fix(storage): persist scan blob cleanup intents (BE-12)`. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high independent source review found no authorization, atomicity or reference-protection issue. No tests, SQL, storage, HTTP or runtime checks were run.

- In a disposable SQL Server/store environment, delete a non-approved scan that has both original and processed storage keys. Confirm one exact cleanup intent per distinct nonblank key is committed with the scan-row deletion and audit. If both fields have the same key, confirm it is queued once.
- Force the database save/transaction to fail. Confirm the scan remains and neither cleanup intent becomes visible. Confirm existing authorization remains: the service's approved-scan Admin rule and controller review permission still apply.
- Force storage deletion to fail for each key, then restore storage. Confirm the existing cleanup worker retries both independently and clears each intent only after deletion succeeds.
- Create surviving references to the original and processed keys from other scans or durable blob-bearing entities. Confirm referenced keys are deferred; remove the last reference and confirm the later retry deletes only that key. Keep unrelated scan pages, attachments, maps, derivatives and source versions readable.
- Confirm the post-commit `page.removed` announcement still occurs only after the DB transaction commits and is emitted once for the removed scan.

Manual SQL/storage/runtime acceptance remains pending. BE-12 remains partial for general orphan reconciliation, restore, ACL, low-storage, lease/platform and concurrency acceptance.

## Batch 115 — persist deliverable-PDF deletion cleanup (BE-12)

Code commit: `ea5274b` `fix(storage): persist deliverable PDF cleanup (BE-12)`. API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high independent source review found no authorization, atomicity, reference or retry blocker. No tests, SQL, storage, HTTP or runtime checks were run.

- In a disposable SQL Server/store environment, delete a deliverable PDF and confirm its derivative row, delete audit entry and exact-key cleanup intent commit together; the existing HTTP/service authorization remains enforced.
- Force the transaction to fail and confirm the derivative row/bytes remain with no cleanup intent. Force storage deletion failure after commit; confirm the intent remains and the existing worker retries with backoff, clearing it only after successful deletion.
- Create a surviving scan, attachment, map, another derivative or staged-import reference to the same exact key. Confirm the reconciler defers the key and retries after the final reference is removed. Confirm other derivative versions and original scans remain readable.
- Confirm the `deliverable.deleted` announcement remains post-commit and is not emitted after a rolled-back deletion.

Manual SQL/storage/runtime acceptance remains pending. BE-12 remains partial for broader orphan reconciliation, restore, ACL, low-storage, lease/platform and concurrency acceptance.

## Batch 116 — identify failed Studio imports from the worklist (FE-14)

Code commit: `e71ff79` `feat(worklist): identify failed Studio imports (FE-14)`. API solution build passed (0 errors; 2 existing nullable warnings; API/test projects compiled); frontend `pnpm build` passed (5,286 modules; existing SignalR annotation and empty `pretext` chunk warnings). Luna high independent source review found no authorization, query-scope, deep-link or failure-text blocker. No tests, SQL, HTTP runtime, browser or screenshot checks were run.

- Create multiple PDF attachments for one file, including a failed Studio import on a file with no scan rows. Confirm the Digitization worklist's failed badge expands on demand and identifies the exact attachment, version, latest failed job state/time, pages imported and safe failure summary.
- Retry one failed import so the latest job is queued/running/completed; refresh the open detail and confirm it is no longer listed as a current failure. Confirm an older failed attempt does not appear when a newer success exists. Refresh the worklist totals when they lag the per-file details.
- Verify authorization: without `files.view`, aggregate/detail information is unavailable; with `files.view` but without `studio.use`, details show but no Studio link appears; with both permissions, the link opens the exact `document:<id>` attachment source. Try another file ID directly and confirm data cannot cross file scope.
- Force detail loading/403/404/network errors and retry. Change search, filter or page while open; confirm details close and late results from the previous file are discarded. Confirm result size is bounded to the opened file and one latest result per current PDF attachment.
- Verify safe failure-code mapping and generic fallback for unknown codes; filenames and operator messages render as text. In local mode confirm the UI explicitly reports that durable import tracking is unsupported and does not fabricate jobs.

Manual/API acceptance remains pending. FE-14 remains partial for aggregate batching, retry/reopen controls, paging/query scale and visual/accessibility acceptance.

## Batch 119 — unify routed reader source context (FE-02)

Code commit: `fb26a0a` `refactor(reader): share routed source context (FE-02)`. Frontend production build passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). No tests, browser, screenshots, keyboard or zoom checks were run.

- Open Document, Full page, stored-PDF Page text and workspace OCR for a record. Confirm all views show the same source selector, record and selected page/scan context, with the active view highlighted.
- Open an older attachment at a non-first page, switch among views, then use Back/Forward and reload. Confirm the same source/version/page returns and no neighboring version is substituted.
- Open workspace OCR from Studio with an exact scan ID, reorder scans, return to the reader and confirm the selected scan identity remains exact. Confirm Return to Studio is absent without `studio.use` and preserves context when present.
- Use keyboard-only navigation, 390px and 1280px widths, and browser zoom at 200%. Confirm controls remain reachable, context wraps, the page/text panels scroll independently and the viewer remains visible.

Manual/browser acceptance remains pending; FE-02 is partial for responsive, keyboard, cross-browser, bookmark and 200% zoom review.

## Batch 120 — expose and cancel PDF Find progress (FE-06)

Code commit: `31e87eb` `fix(reader): expose PDF search progress (FE-06)`. Frontend production build passed (5,287 modules; existing warnings). No tests, browser or performance measurements were run.

- Search a long PDF from page 1 and from a later page. Confirm the live status reports checked pages, updates at a bounded cadence and the found page navigates correctly with case-insensitive matching.
- Cancel a running search, edit the query, clear it and switch sources during extraction. Confirm progress disappears, no stale result navigates to another page, and Cancel/Find recover correctly.
- Search a no-match term and a mixed-script term. Confirm completion feedback is accurate and clear; confirm the screen reader announces progress/results without flooding announcements.
- At 100+ pages, inspect responsiveness and PDF worker/object URL cleanup after closing the reader. Verify source-specific download entitlement separately; this change does not alter download behavior.

Manual/browser acceptance remains pending; FE-06 is partial for large-document measurement, download entitlement and lifecycle checks.

## Batch 117 — retry an exact failed Studio import (FE-14)

Code commit: `b8f2914` `feat(studio): retry exact failed imports (FE-14)`. Frontend production build passed (5,287 modules; existing warnings). No tests, browser or API checks were run.

- For two PDF versions on one record, fail an import for one exact source. Confirm Retry appears only for the matching attachment ID/version/SHA-256 and never for an older or different current attachment.
- Confirm failed Append exposes Retry Append. Confirm failed Replace exposes Retry Replace only with review and replacement capability; a changed workspace revision must use the existing confirmation and fail stale checks safely.
- Start retry and confirm existing confirmation, upload permission, active-job dedupe and progress result are reused. Attempt to retry while a matching job is active and confirm no duplicate.

Manual/API acceptance remains pending; FE-14 is partial for aggregate scale, retry behavior and accessible visual acceptance.

## Batch 118 — page bulk-import job rows (BE-13)

Code commit: `25d321c` `perf(import): page bulk job details (BE-13)`. API solution and frontend production builds passed (API: 0 errors, 2 existing nullable warnings; frontend: 5,287 modules with existing warnings). No tests, SQL or HTTP runtime checks were run.

- Validate a bulk file with fewer than, exactly, and more than 100 rows. Confirm the selected job initially loads one bounded page, stable row order, correct total/range, and Previous/Next boundaries. Repeat with 201+ rows and confirm API pages never exceed 200.
- Confirm job summaries and validate/commit responses omit row arrays while server-side validation and commit still process every row and report the same accepted/rejected/duplicate counts.
- Verify `files.bulkImport` authorization on job summary and detail endpoints. Test HTTP 403/404/network errors, retry, page changes, changing jobs during a pending page request, and local-demo paging.
- Export CSV for a multi-page job. Confirm all rows and fields are present in row order. Change row results between the two reads and confirm export is refused with retry guidance; switch jobs during export and confirm no stale download. Confirm Commit is disabled for the exported job until preparation completes.

Manual/API/SQL acceptance remains pending; BE-13 is partial for bulk history paging and representative database query/load evidence.

## Batch 121 — serialize registry deletion with attachment cleanup (BE-12)

Code commit: `1a9140d` `fix(storage): serialize registry blob cleanup (BE-12)`. API solution build passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high source review found no lock-order or reference blocker. No tests, SQL concurrency or storage runtime checks were run.

- In a disposable SQL Server database, race attachment upload against registry deletion for the same file. Confirm both operations use the same transaction-owned per-file lock, and deletion either observes the committed attachment and queues its exact key or loses safely before cascading metadata. Confirm no committed attachment blob is left without an intent.
- Repeat upload/delete contention with SQLite-backed service flows. Confirm serializable transaction behavior prevents a stale child-key snapshot from cascading an unrecorded attachment; a losing transaction may fail/retry but cannot silently lose the cleanup intent.
- Delete a file with multiple attachment versions and confirm distinct nonblank exact keys, registry row, child rows, audit and cleanup intents commit together. Force rollback and confirm no deletion/intent/audit side effect commits.
- Verify existing issued-file, issue-line, scan, map/copy, authorization and location guards remain unchanged. Force storage failure and confirm retry; preserve a key still referenced elsewhere until its final reference is removed; confirm the post-commit event only follows a committed delete.

Manual SQL/concurrency/storage acceptance remains pending. BE-12 is partial for broad orphan reconciliation, backup/restore, ACL, low-storage and cross-platform acceptance.

## Batch 122 — save legacy and Studio-import OCR page results incrementally (BE-03)

Code commit: `8e9354e` `fix(ocr): persist imported document pages incrementally (BE-03)`. API solution build passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high source review found no correction, concurrency, import-completion or event-order blocker. No tests, SQL, OCR engine or realtime runtime checks were run.

- Use a deterministic eight-page PDF and pause extraction after page 1. Through the existing saved-text read, confirm page 1 and its new revision are committed and the page-update hint was emitted before page 2–8 finish. Verify legacy OCR rerun and Studio PDF import/ImportToStudio upload paths separately.
- Fail page 4 while pages 1–3 and 5–8 extract. Confirm each successful page persists before completion, prior text for the failed page remains, final OCR/import state reports the actual outcome, and refresh hints contain only authorized record identifiers and no OCR content.
- During a rerun, edit or clear a page manually between extraction and save. Confirm the callback reloads the latest provenance and preserves manual/legacy-unknown text; confirm machine text changes only when the existing rerun guard permits it. Simulate a concurrent OCR revision conflict and confirm safe retry or explicit failure after the retry bound.
- Remove the source during extraction and confirm no later page is reported saved. Confirm a failed extraction leaves already committed pages visible, terminal completion occurs only after the aggregate save, and no extra revision increment is added when per-page saves already advanced it.

Manual SQL/OCR/realtime acceptance remains pending. BE-03 remains partial for worker interruption/recovery, page-failure behavior and final live progress/reload verification.

## Batch 123 — make Studio stored-version downloads recoverable (FE-10)

Code commit: `9fe71a5` `fix(studio): make stored-version downloads recoverable (FE-10)`. Frontend production build passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). Luna high source review found no duplicate, stale-state or cleanup blocker. No browser/download checks were run.

- Download an uploaded attachment and a built/compressed derivative. Confirm each request uses the exact selected version ID and the expected filename; confirm the button shows Preparing/spinner and blocks repeated clicks for that same version.
- Start downloads for two different versions before either fetch resolves. Confirm each row retains its own pending state; completion or failure of one does not hide or re-enable the other until that request finishes.
- Deny access, return not found and simulate a network failure. Confirm only that source row shows an announced, actionable error and Retry succeeds after access/content is restored; no other version state changes.
- Confirm the hidden anchor is removed and each object URL is revoked after the browser starts the download (or immediately when setup fails). Test keyboard/screen-reader labels and browser behavior on supported desktop/mobile browsers.

Manual/browser/download acceptance remains pending. FE-10 remains partial for complete Studio redesign, large-workspace behavior, accessibility and visual review.

## Batch 125 — group Studio workspace actions (FE-10)

Code commit: `bbdf51e` `refactor(studio): group workspace actions (FE-10)`. Frontend production build passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). Luna high source review confirmed existing action guards and corrected the read-only group name. No browser/screenshots/keyboard checks were run.

- With upload permission, confirm Add pages and the mobile Document versions jump share the import/source group; without upload permission, confirm only the source control remains and its accessible group name does not claim import is available.
- Confirm Return to reader remains separate and appears only when a valid return path exists. Verify the Document versions jump still scrolls/focuses its panel only on narrow layouts; desktop source access remains in the side panel.
- Enter Reorder and confirm Reorder/Done, direct page move and Save order are grouped. Verify Save order remains disabled until changes exist and all conflict, refresh, busy and permission guards behave as before.
- At 390px, tablet width and desktop, check group labels and controls wrap without horizontal overflow. Use keyboard and screen reader to confirm each group name, focus order and action label are clear.

Manual/browser/screenshot acceptance remains pending. FE-10 is partial for full visual redesign, component extraction, large workspaces and accessibility review.

## Batch 126 — recover report-definition loading (FE-23)

Code commit: `a7c9bf0` `fix(reports): expose failed definition loading (FE-23)`. Frontend production build passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). Luna high source review found no retry, tab-retention or permission regression. No tests, browser or HTTP checks were run.

- Delay the initial report-definitions response. Confirm the page announces Loading reports and does not claim that no reports are configured.
- Return 503/403 or a network failure for the initial definitions request. Confirm an actionable error and Retry appear instead of an indefinite loading state; restore the endpoint and confirm retry loads the available tabs.
- Return an empty definitions array successfully. Confirm a clear “No reports available” state, distinct from loading and failure.
- Load several tabs, then fail a definitions refresh. Confirm loaded tabs and the active report remain available while a retry affordance is shown; after success, confirm the error clears without replacing a still-valid active report incorrectly.
- Confirm report results, 12-row preview, export busy/error/scope, and `reports.view`/`reports.export` checks remain unchanged.

Manual/browser/HTTP acceptance remains pending. FE-23 remains partial for 5,001+ rows, Excel/LibreOffice formula handling, export authorization and report-scope acceptance.

## Batch 127 — align Issue desk route and mobile navigation (FE-17)

Code commit: `90d21b9` `fix(navigation): align issue desk access (FE-17)`. Frontend production build passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). Luna high review confirmed route/sidebar/mobile predicate parity. No tests or browser checks were run.

- With `issue.issue` only, confirm the sidebar/mobile Issue entry opens `/issue`; the Issue desk enables the issue section and `/return` remains unavailable.
- With `issue.return` only, confirm the sidebar/mobile Issue entry opens the combined desk, the return section works, the issue section remains gated, and `/return` is available.
- With both capabilities, confirm both desk sections work. With neither, confirm navigation hides the entry and direct `/issue`/`/return` URLs are denied or redirected by existing guards.
- Repeat on narrow/mobile layout and open a permitted deep link directly. Confirm browser Back/Forward and the separate Return tab remain correct; verify the API still enforces server permissions independently of the UI.

Manual/browser/role acceptance remains pending. FE-17 remains partial for direct-route parity across all capability profiles and registry state/scroll restoration.

## Batch 128 — provide file-only barcode preview without print access (FE-21)

Code commit: `2968fa7` `fix(barcodes): add file-only preview access (FE-21)`. Frontend `pnpm build` passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). API `dotnet build RecordRoom.slnx --no-restore` passed (0 errors, 2 existing nullable warnings; API and test projects compiled). Luna high independent source review found no blocking issue. No tests, SQL, HTTP or browser checks were run.

- With `files.view` but without `barcodes.print`, confirm the Barcode labels route/sidebar appears while the barcode feature is enabled. Search a file and preview the exact File barcode/QR payload. Confirm no subjects, quantity, print button, queue action, job history, Mark printed action, rooms/areas lookup, or barcode-job request appears or is sent.
- With `barcodes.print`, confirm the existing subject choices (subject to the record-room feature), target selection, payload, quantity, print sheet, queue and history behavior still work. With both permissions, confirm the print workflow remains available.
- With neither permission, confirm the route and navigation remain unavailable. With the barcode feature disabled, confirm direct access remains blocked server-side and navigation stays hidden after configuration loads.
- Request `GET /api/files/{fileId}/barcode/payload` as `files.view` with barcode enabled: existing file returns a File-only payload, absent file returns 404, missing permission is denied, and barcode feature off is denied. Confirm `GET /api/barcodes/jobs`, queue create/cancel, and arbitrary subject payload remain protected by `barcodes.print`.
- In HTTP mode, simulate 401/403/5xx/network failure and confirm the payload error with Retry remains distinct from a successful 404/no-payload state. Verify local mode generates the same File-only payload shape.

Manual role/feature/API acceptance remains pending. FE-21 remains partial for remaining location/identifier gaps and end-to-end acceptance. If a feature flag changes while the client holds stale configuration, the payload endpoint's 404 is currently displayed as “no label payload” instead of a feature-disabled message; server access remains blocked.

## Batch 129 — run required live API contracts against SQL Server (BE-18)

Code commits: `77cb4fa` `ci(api): add marker-gated SQL contract lane (BE-18)` and `f003b52` `ci(api): enable features in live contract lane (BE-18)`. Frontend production build passed (5,287 modules; existing SignalR annotation and empty `pretext` warnings). API Release build passed (0 errors; 2 existing nullable warnings). No tests, CI, SQL or browser workflow was run.

- Push a commit whose message contains literal `[CI]` and confirm `marker_gate` detects it, then confirm the new `Live API contract (SQL Server)` job runs. Push a batch with no such commit and confirm the heavy frontend/API/live-contract jobs are skipped; the lightweight marker gate may still run.
- Confirm the job starts a disposable SQL Server 2022 container, builds the Release API, applies migrations and demo seed to its isolated database with barcode, record-room, maps and support features enabled, waits for the API, runs `pnpm run test:api-contract:required`, and stops the API process on both success and failure.
- Confirm an unreachable API cannot turn into a skipped/passing live suite. Induce a contract failure and confirm API logs appear in job output. Confirm the job fails if the fresh SQL schema cannot support contract requests.
- Verify GitHub Actions runner image access to SQL Server, startup timing, SQL credentials/trust settings, migration/seed startup, demo auth and test-role permissions against a clean database. Record all 24 current live contract outcomes and address the existing DMS-only profile failures separately; this lane does not claim FTS, native OCR, browser, multi-node or restore coverage.

Workflow acceptance remains pending because the owner asked to defer testing until implementation scopes are complete. BE-18 remains partial until this lane has run successfully and the remaining named production-dependency gates are addressed.

## Batch 124 — protect long Studio imports with durable heartbeats (BE-02)

Code commit: `79c1306` `fix(import): heartbeat long Studio imports (BE-02)`. API solution build passed (0 errors; 2 existing nullable warnings; API/test projects compiled). Luna high source review found no stale overlap, claim or terminal-transition blocker. No migration, tests, SQL/Hangfire or long-running OCR checks were run.

- Apply migration `20261209110000_AddStudioPdfImportHeartbeat` to a disposable SQL Server database and confirm existing rows remain valid with nullable heartbeat.
- Run an Append and a Replace import longer than 15 minutes. Confirm the one-minute heartbeat and durable page checkpoints keep each Running job active; concurrent reconciler passes must not requeue or claim it twice. Confirm progress, FinishedAt and HeartbeatAt reflect final completion.
- Stop a worker mid-import, wait beyond the configured 15-minute stale interval, and restart/reconcile. Confirm the stale job is requeued and resumes from durable page checkpoints without duplicate pages; verify the replacement prior workspace remains intact until publication.
- Seed a legacy Running row with null HeartbeatAt and an old StartedAt, then confirm it is recovered. Seed a recent StartedAt with null heartbeat and confirm it remains active. Test retry, failed terminal state, cancellation, queue outage and recovery across two Hangfire servers.

Manual SQL/migration/Hangfire acceptance remains pending. BE-02 remains partial for full worker interruption, queue outage, multi-worker claim race and recovery acceptance.
