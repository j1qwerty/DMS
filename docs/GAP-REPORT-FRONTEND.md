# DMS v2c frontend gap report

Reviewed 1–2 December 2026. Product baseline `0ef29d9` on `v2c`. The checkout began at `94f55d0`, which added the two gap reports. [Backend gap report](GAP-REPORT-BACKEND.md)

## Owner decisions and where to start

The approved implementation scope covers repairs to existing workflows and the reader and Studio redesign. The optional proposals N1–N11 are deferred by the owner.

The first delivery covers the existing reader, Studio and OCR workflow. Make the active version or scan unmistakable, surface real recognition progress in place, and show new saved text without a reload. Preserve access rules, source bytes, corrected text and the accepted deliverable throughout. The items below extend the existing workflow and require a joint owner decision across both reports before implementation. Cost is relative and includes contract work where indicated.

| ID | Proposed feature | Why it matters | Cost and dependency |
| --- | --- | --- | --- |
| N1 | Cross-record OCR activity drawer | Operators who queue several records can reopen the exact job and page | Medium after inline OCR status and scoped notifications, FE-08 |
| N2 | Compare and restore OCR revisions | Reviewers can inspect a candidate rerun and recover earlier corrections | Large, requires retention and restore authority, FE-09 |
| N3 | Search source, page and snippet | Operators can jump straight to the page that matched the query | Medium after attachment OCR becomes searchable and result authorization is defined, FE-16 |
| N4 | Resume staged editing across desks | Long editing sessions can recover pending work after a restart or handoff | Large after workspace revision protection, FE-12 |
| N5 | OCR quality review queue | Separate actionable recognition errors from valid blank pages | Medium after a measured quality benchmark, FE-15 |
| N6 | Saved searches | Frequent department searches can reopen an exact filter set | Small after shareable filters, FE-18 |
| N7 | Operational jobs view | Authorized staff can diagnose failed imports, OCR and builds across records | Medium to large after durable job status and recovery semantics, FE-22 |
| N8 | Archival handover | Staff can verify approved delivery and export the agreed archive evidence | Large, needs contract, retention and validator decisions, FE-25 |
| N9 | Hindi and English UI labels | Operators can use familiar navigation and action labels | Large across routes and error states, FE-26 |
| N10 | Physical missing-file investigation and recovery | Staff can account for an unlocated original and record recovery | Medium, requires custody/status rules and an audit trail, FE-20 / BE-08C |
| N11 | Correct core record metadata | Staff can fix incorrect subjects, descriptions and approved department fields after registration or import | Medium, needs field scope, revision and audit contract, FE-32 / BE-10B |

1. **First slice.** Reproduce and fix the live reader crash FE-29 and black imported PDF raster BE-00B in parallel, using the route fixture in FE-01. Agree the persisted OCR run contract with the backend and implement FE-03 on the routed OCR tab. Keep a failed rerun and an edited page in the acceptance fixture as the reader shell FE-02 is reorganized.
2. **Studio and concurrency.** Protect drafts and the run source in FE-04/05/12, fix unsafe reset in FE-28, then incrementally deliver FE-07/10/11/13. FE-19 is a prerequisite for event-driven updates. Backend authorization and issue integrity are release gates.
3. **Day-to-day workflows.** Follow with worklist and review FE-13/14, registry and search FE-16/17, the physical desk FE-20, and the remaining operations and admin work. The optional items sit behind the existing workflow fixes.

P0 covers release, security and data integrity. P1 covers core operator work. P2 covers operational quality. P3 covers lower-priority additions. **Observed** denotes a source finding, **verify** denotes a scenario that needs reproduction, and **optional** identifies an owner decision. Each checkbox describes one implementable slice or explicitly lists seams for smaller commits.

For OCR, use this interaction in both the reader and Studio. Progress stays near the action on desktop and on narrow screens while the page remains usable.

| Operator action or result | What the UI shows |
| --- | --- |
| Select an attachment or scan and open OCR | Identify the file, version or scan variant, page, current saved text and latest job for that source. |
| Select **Re-run document OCR** or **Re-run page OCR** | Show **Queued** after acknowledgement. Disable a second submission for that source and keep other pages navigable. |
| Worker starts and saves results | Show **Recognizing**, with a page count when the total is known. Refresh selected text after its saved revision changes. Keep edited text and open drafts available. |
| Worker finishes or needs attention | Distinguish completion, completed with failed pages, unavailable engine and recoverable failure. Point to affected pages and show the retry action if authorized. |
| Return after a refresh or reconnect | Recover the latest job and saved text for the same source and page. |

## Current routes and target operator flows

| Workflow | Routed baseline | Desired outcome |
| --- | --- | --- |
| Register | `/files` and `/files/new`. Topbar and palette lead into registry or `/search`. New File stores the record before transferring attachments. | Create metadata once, see an outcome per attachment, retry failures against the same record, and reopen the stored source or its import status. |
| Read | The base record route and `/files/:fileId/scan` display Document, `/preview` opens Full page, and `/ocr` opens page text. All mount `FileDetailPage`. Stored and built versions use `PageOcrViewer`. Workspace OCR uses `OcrPanel`. Map and review preview use `DocumentViewer`. | Select a source and preserve its page between Document, Full page and OCR. Read a large scan, find text, see recognition progress and saved output, then correct authorized text in the same context. |
| Studio | `/files/:fileId/studio` mounts `FileDetailPage → ScanStudioPage`, with `source=` for an existing PDF and `page=` for a scan ID. | Append or replace with an explicit consequence, inspect thumbnails and source, enhance, recognize, order, review and build a version with a clear status. |
| Digitize and review | `/digitization` holds Worklist and Batches, which renders the Custody register. `/custody` redirects to that tab. `/review` groups pending work and `/review/:fileId` handles one record. | Find work in progress or failed, resume at the right source and distinguish scan-page review from deliverable approval. |
| Physical file | `/issue` and `/return` share one desk. `/movement`, `/rooms`, `/barcodes` and `/scan` are separate entries. | Resolve the exact barcode or choose a record, issue against the current state, return part or all of the receipt, and reconcile custody with outstanding counts. |
| Admin and reports | `/admin` has users, employees, departments, locations, import, maps and audit. Feature controls and OCR engine selection live in `/settings`. `/reports` and feature-gated `/support` have standalone routes. | Apply current permissions and flags consistently, preview and verify imports, and export a report with a clear scope. |

The root redirects to `/files` and Overview is intentionally hidden. The register is designed for approximately 2.5 million records and the local adapter has a 14-record fixture. Use the seeded demo for behavior and representative test data for volume.

## Implementation boundaries

Paths below are relative to `record-room-frontend/` unless indicated. Read [repository instructions](../AGENTS.md), [project and OCR guide](PROJECT-AND-OCR.md), [scope](FINAL-SCOPE.md) and [design guidance](skills/design.md) before implementation. Current code and verified behavior establish the baseline where historical documents disagree.

Keep async reads behind `useQuery` and shared services. A contract change updates `src/services/contracts.ts`, the HTTP endpoints and adapter, and `services/impl` in the same commit. Local mode should use a deterministic fixture or explicitly represent its capability. Common display status words must round-trip. Put business rules in each adapter's authority and use frontend checks to express available actions. Keep source identifiers qualified by kind, record ID and version or scan ID. Keep the work in the existing blue theme, with the existing light/dark preference and shared UI primitives. Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` in that order. Use a disposable SQL Server database for write-capable live checks.

## Reader, OCR and Studio

### [x] FE-29 · P0 · Keep the routed reader mounted when opening and paging

**Reproduced in Chrome.** `PageOcrViewer.tsx:134` passes the return value of `canvasRef.current?.scrollTo(0, 0)` from a React effect. The tested Chrome returns a Promise, which React tries to call as cleanup. With a real three-page attachment, dev StrictMode drops the root on opening `/preview` and `/ocr` and reports `destroy is not a function`. The production build opens page 1 and drops the root on Next at desktop and narrow widths.

**Change.** Keep scrolling in a block-bodied effect that returns no value. Leave the existing PDF-local Suspense boundary in place. Add a browser regression that renders a PDF, changes page and version, and navigates out. Exercise both dev StrictMode and the built app in a Promise-returning browser and other supported browsers.

**Pass when** the routed reader keeps the canvas, toolbar and text mounted through page change, version change and unmount with zero cleanup errors. Verify a real stored PDF, Full page, and OCR at 1280×720 and 390×844. See browser evidence below.

**Implementation.** The effect in `src/components/files/PageOcrViewer.tsx` now calls `scrollTo` without returning its value. On the disposable LocalDB-backed API, Chrome passed the development StrictMode and production preview workflows at 1280×720 and 390×844 using two real three-page PDFs. Preview and OCR rendered, Next and OCR version selection worked, and leaving the reader raised no cleanup error. Frontend format, lint, typecheck and build passed. Offline Vitest passed 187 and skipped 30, including the live suites.

### [ ] FE-01 · P0 · Reproduce the routed operator flow

**Observed.** The node Vitest suites cover service and pure helper behavior. `tests/api-contract.test.ts` and `tests/realtime.test.ts` have availability gates. Root `.github/workflows/ci.yml` runs lint, typecheck, tests and build without launching the API or running a browser. Fixture PDFs and images live under `../test-docs-for-upload-ocr-tests`; confirm provenance before redistributing. The repository has no routed browser suite.

**First commit.** Use deterministic, synthetic versions with visibly different page two, a reordering case, mixed Hindi and English text, an intentional blank and a failed recognition. Reproduce attachments, workspace OCR, Studio, search and issue/return from their actual routes. Record route, role, adapter, fixture, and outcome. Capture reader and Studio at 1280×720, 768px and 390px in light and dark. Start with one browser acceptance path from OCR rerun to persisted text and a real API check for the same contract.

**Pass when** a repeatable baseline distinguishes controlled error injection, local demo behavior, actual API behavior and skipped tests. Keep screenshots and load measurements for changes that depend on layout or scale.

**FE-01.1.** `pnpm test:reader-smoke` uses an explicitly selected local API and frontend. It creates and cleans up a synthetic record with two generated three-page PDFs, then verifies actual version selection, page navigation and SPA unmount in Preview and OCR at 1280×720 and 390×844. The installed-Chrome run passed. Studio editing, OCR progress and recovery, and CSS or performance measurements remain follow-up test paths.

**FE-01.2 implementation (Batch 36).** The existing opt-in OCR smoke path now captures the accepted job ID, polls that exact authorized job to completion, verifies a unique marker from page two in the persisted OCR snapshot, reloads the reader on page two and confirms the text remains visible. The harness was not run under the current build-only policy; the rest of FE-01's route, screenshot, role, blank/failure and performance coverage remains open.

**FE-01 blank-page and controlled-failure continuation (Batch 69, commit `fdefa70`).** The synthetic second PDF now has a deliberately blank third page. Successful opt-in OCR coverage asserts the job reports one blank page while preserving the unique page-two marker. `RR_SMOKE_OCR_FAILURE=1` enables a Playwright route interception that returns one synthetic Failed job, checks the routed OCR failure/retry message and control, navigates away and back while the failure remains visible, then removes interception so the existing real-API OCR rerun can verify recovery. This harness path was not executed. Attachment/search/issue/return route, roles, screenshot and performance coverage remain open; see Batch 69 manual instructions.

### [ ] FE-02 · P1 · Organize the routed reader around the selected source

**Observed.** `App.tsx` routes Document, OCR and Full page to `FileDetailPage`. `renderVersion` already mounts one `PageOcrViewer` keyed by file and source-qualified version. `v`, `p` and `text` preserve the stored reader's context for existing links. Opening Page text trades the version rail for a selector, and OCR uses that reader for stored PDFs. Workspace OCR has its own toolbar and local selection. Map and review preview have a separate generic viewer. `FileViewerPage.tsx` has no route or import.

**Change.** Extract shared reader layout and controls from the routed implementation. Keep the existing PDF-local Suspense boundary. Give version identity and page navigation one stable position, with zoom, fit, find and download grouped. Use the existing full-width canvas as the focus, with a responsive text and version area. Place OCR status next to the selected source and make the full text scroll independently of the page preview. Support an exact scan ID when entering workspace OCR and a deliberate link back from Studio. Keep document and map geometry appropriate for their own content.

**Pass when** opening Full page or OCR from page 2 of the older PDF shows that exact source and page, back/forward restores context, a Studio scan deep link survives reorder, and small-screen access to page controls, exact source and saved text stays usable. Recheck PDF fallback and nested scroll at 200% zoom. Dependency FE-01.

**FE-02.1.** The routed reader has a consistent version selector, page and zoom controls, and independently scrollable page and text panels. On phones, the filename gets a separate row and the Page and OCR text tabs keep the active panel within reach. Chromium passed the reader workflows at both 1280×720 and 390×844. Cross-browser and 200% zoom acceptance remain open.

**FE-02.1 source-label update.** The routed selector now identifies each option as Uploaded PDF, Studio PDF or Compressed PDF before its filename and version/build label; the workspace choice identifies its individual scans. The existing source-qualified `v` query and page navigation remain unchanged. The selected reader header and version rail already show source metadata and selected state. The production frontend build passed; new selector behavior still needs the manual checks recorded in `MANUAL-TEST-PLAN.md`.

**FE-02.2 implementation.** `PdfDocumentViewer` now reports a found page or a true no-match beside the search controls, clears old feedback when the query changes, blocks duplicate searches while one is active, and catches text-layer search errors with retry guidance. It preserves case-insensitive wraparound search. The remaining routed source/context layout, Studio return link and responsive/200% zoom acceptance stay open.

**FE-02.3 implementation, commit `63be29c`.** Reader → Studio links now carry a same-record validated return path with the selected attachment version/page or exact workspace scan ID. Studio returns to that reader context from the grid or exact-scan lightbox; OCR workspace selection is stable through scan reorder. Shared-layout consolidation and responsive/200% zoom acceptance remain open.

**FE-02.4 implementation.** The routed reader now carries a consistent source/version/page context strip across document, full-page and stored-OCR views, with a permission-gated return to Studio. PDF controls are grouped and labeled for page navigation, zoom/fit, find and download. Responsive layout, keyboard, bookmark and navigation acceptance remains manual-pending.

**FE-02 document preview recovery continuation, code commit `8d564f4`.** The shared `DocumentViewer` now offers an accessible Retry loading document action after a fetch failure and after an image fails to decode. Retry repeats the existing `load` callback for the same document key and page; Download and Open in new tab stay disabled until the current attempt is available. The error panel remains announced, and an image decode failure blocks the broken preview and its download/open actions. Frontend production build passed (5,285 modules; known SignalR annotation and empty `pretext` warnings); no tests or browser checks were run. Manual acceptance is listed in Batch 90.

**FE-02 Reader views navigation (Batch 78).** The shared routed reader context now provides keyboard-focusable Document, Full page and Page text links on each reader view. The active view is identified accessibly, and destinations use the existing source-aware URL builder to preserve the selected document version and page or the workspace OCR scan context. Frontend production build passed; responsive, keyboard, 200%-zoom, browser-history and deep-link acceptance remain pending.

**FE-02 narrow layout continuation.** At small widths, the source/version picker receives its own row and the selected source/page context is displayed below it. At wider widths they remain aligned side by side. Shared reader layout consolidation and responsive, keyboard, bookmark, back/forward, cross-browser and 200% zoom acceptance remain open.

**FE-02 source-rail continuation (Batch 32).** The Document version rail now marks the currently open source with a visible Selected badge, and its source-selection control announces the selected state plus source, filename and version to assistive technology. Source metadata can wrap instead of being forced onto one narrow line. Manual acceptance remains open for long filenames, source switching, narrow layouts and keyboard/screen-reader use; URL and page preservation remain to be confirmed.

**FE-02 shared page-entry validation (Batch 54).** Document, Full page and stored OCR share `PageStepper`; invalid page numbers now remain editable and display an accessible allowed range instead of silently returning to the previous number. Valid navigation remains URL-backed. Responsive, keyboard, screen-reader, bookmark, cross-browser and 200% zoom checks remain pending.

**FE-02 source-version page preservation (Batch 70, commit `7464786`).** Switching between attachment/Studio/compressed PDF versions keeps the current `p` query when the target's known page count includes it. If a known positive page count proves the page is out of range, the query is cleared and the reader opens its safe default. Unknown counts retain the requested page for the reader's existing normalization. Entering workspace OCR still clears the PDF `p`; leaving the workspace still clears the scan `page`. Source switching, browser history, page bounds, keyboard and responsive acceptance remain manual-pending.

### [ ] FE-03 · P0 · Show attachment rerun progress and updated saved text

**Observed.** `PageOcrViewer.rerunOcr` waits only for `files.rerunDocumentOcr`, which returns `Result<true>` in `contracts.ts` and `http/index.ts`. It shows a queue toast and ends the busy state as soon as the HTTP request returns. The reader queries a text-only map while the text panel or Find is open. It has no job ID, progress, failure or resumed-run state. The current implementation observes a refresh when the digitization channel invalidates the saved map, and the local adapter explicitly reports that attachment rerun requires the API. Chrome API-backed verification returned HTTP 200 with `data: true`, displayed a toast and re-enabled the button without showing progress. At 390×844 the rerun control was y=1000px, below the preview and initial viewport.

**Change.** Agree the job contract before editing UI. Return or recover an authorized run ID, scope it to the record and qualified source, and expose persisted phase, processed/total pages when reliable, terminal outcome and last saved text revision. After submit show acceptance, then render `Queued`, `Running`, terminal partial/complete/failure, and retry eligibility from the server. Keep job status and the appropriate rerun action reachable at the top of the narrow reader. Use indeterminate progress until the total is known. Update the current page after its new text is saved, keep the previous usable revision during work, and re-read persisted state on reopen or reconnect. Events invalidate scoped queries; poll the active run with cleanup and backoff when live updates are unavailable. A stale event or delayed response can neither move a newer run backward nor update a different source. Keep existing HTTP callers compatible during rollout.

**Pass when** a controlled eight-page run starts with a known 0/8 or indeterminate state, advances using actual page outcomes, updates selected saved text before or at completion, and retains outcome after navigation and refresh. Test one failed page, blank recognition, repeated submit, reconnect, read-only user, source switching and an in-flight correction. Implement deterministic progress in the local adapter for the same UI when the contract is introduced. Dependencies BE-01/03/04 for durable OCR run state, authorized source access and revisioned text reads.

**FE-03.1.** The attachment OCR inspector starts the persisted job, shows actual queue/running/terminal status, and refreshes the same document's saved text when the committed revision changes. It polls active work and reopens the latest result from the server. The Chrome OCR smoke verified start, terminal count and reload. The backend paused-worker test verified page text and 1-page progress while the job was still running. Failure and reconnect browser coverage and deterministic local jobs remain open.

**FE-03.2 implementation, commit `53d450f`.** The rerun action now sits beside persisted job status above the OCR text scroll area, query invalidation is scoped to the selected attachment, and persisted job state refreshes when network connectivity returns. Active-job navigation/reopen and manual browser acceptance remain open; deterministic local attachment jobs are not delivered.

**FE-03.3 implementation.** The visible OCR job must match both the selected record and exact attachment version, so a late response or route switch cannot display another source's job. Reopening a selected attachment reads the persisted latest state and active runs continue polling/reconnect refresh. Local mode now states that OCR recognition requires the API and does not fabricate recognition output. Active-job switching/reopen, failure and reconnect behavior remain manual-pending; local attachment OCR is intentionally unsupported.

**FE-03.4 continuation (Batch 32).** On the routed OCR reader, the selected attachment's persisted job status, page progress, retry action and refresh/error state now sit above the page/text panels. On narrow layouts the activity remains visible when the operator switches back to the document page, and the retry control fills the available row width. Source qualification, polling, reconnect handling, saved-text refresh and authorization still come from the existing hook and contracts. Manual layout, status and source-switch acceptance remains open; no API or local-adapter job behavior changed.

**FE-03 partial-result continuation (Batch 38).** The API already returns succeeded, blank and failed page counts plus affected page outcomes; the frontend now retains those fields and distinguishes a completed-with-failures run from a fully successful run, naming affected pages. Its authorized “Retry OCR” action clearly starts another attachment-wide run, including failed pages; it does not claim per-page retry. Page-level persisted-text refresh remains source/revision scoped. Multi-page API/browser acceptance and reconnect/reload checks remain pending; the local adapter still does not simulate attachment OCR.

**FE-03 queued-stage detail continuation (Batch 46).** The persisted attachment OCR card now explains Dispatch pending, Retry scheduled and Recovery queued in operator language, distinguishing worker acceptance, retry delay and recovery. Existing page counts and result-revision-triggered text refresh are unchanged. Manual checks for dispatch timing, retries, recovery, refresh, reconnection and source switching remain pending; local attachment recognition remains unsupported.

### [ ] FE-04 · P1 · Share the rerun workflow between Studio and workspace OCR

**Observed.** `OcrPanel.WorkspacePage.rerun` waits for `digitization.runOcr`, locks page stepping via `onEditing`, and reads the response into a temporary text override. `ScanStudioPage.lightboxOcr` separately waits, patches the selected scan and uses a toast. Page review states share the same view and can look like run status. Built PDFs have no attachment identity in `PageOcrViewer` and expose embedded text.

**Change.** Extend the FE-03 status surface to scan-scoped work and distinguish **Re-run page OCR** from **Re-run document OCR**. Identify the exact original or processed revision being recognized. Keep OCR progress, saved text and page review status separate. Let other pages remain navigable while a job runs. A stale result can update only its original page. Label built versions' embedded text as a snapshot and link to the eligible source for rerun or correction.

**Pass when** one scan rerun appears in Studio and OCR view, a second page can be inspected while it runs, failure keeps last saved text, and a built PDF's rendered text remains tied to its build. Dependencies FE-03 and BE-01/03/04.

**FE-04.1.** The Studio and workspace OCR inspectors show in-place recognition, result and failure feedback and preserve prior text on blank recognition. The Chrome Studio smoke exercised a rerun at 390px. Scan-level jobs still need the persisted status and recovery path used for attachments.

**FE-04.2.** Studio page OCR now queues the persisted scan job, shows server stage and page counts in the adjacent OCR inspector, polls until terminal, reloads saved text after completion, and restores the latest active job when the page is reopened. It selects the processed source when one exists, otherwise the original. Local demo mode returns a deterministic immediate result. Manual verification is pending; explicit source-variant selection, shared job controls in `OcrPanel`, and a full Studio workspace visual redesign remain open.

**FE-04.3 implementation.** The workspace `OcrPanel` now also uses persisted scan OCR jobs, scopes job state by scan ID, source revision and original/processed variant, polls active work and refreshes after reconnect. It shows queued/running/terminal/failure outcomes beside the page text while leaving page navigation available. Local mode labels its result as deterministic demo output. The frontend production build passed; manual checks remain pending. Studio still has its own control flow, and shared reusable controls, explicit Studio source selection, built-PDF snapshot labeling and the larger visual redesign remain open.

**FE-04.4 workspace activity continuation (Batch 34).** The workspace OCR panel now keeps activity for other pages reachable after navigation. It displays the exact page/version, source revision and variant, active progress or failure/partial-save status, and offers retry only when authorized. To bound status reads, it checks at most eight other scan rows at a time and provides Previous/Load next controls; background runs poll every 10 seconds while the selected page keeps its normal 1.2-second polling and reconnect/online refresh. Manual checks remain open for large workspaces, page ordering, retry permissions, partial outcomes and polling behavior. Studio still uses its separate control flow; shared controls/source selection and built-PDF snapshot labeling remain open.

**FE-04 shared scan OCR status (Batch 42).** Reader workspace and Studio now use one scan-job presentation helper for source variant/revision, queued/running stage, committed page counts, and terminal blank, preserved-correction, partial-failure or failure outcomes. The same persisted job therefore has consistent wording and progress in either view; queue, polling and recovery contracts are unchanged. Cross-view refresh and saved-text preservation remain manual-pending. Built-PDF text snapshot labeling and linking to an eligible source remain open.

**FE-04 built-PDF text snapshot continuation (Batch 43).** A Studio-generated PDF now labels displayed embedded text as a build-time snapshot. For a current output page with schema-v1 `approved_scan_pages` provenance and a valid source scan ID, the OCR panel offers a permission-gated link to that exact scan in Studio. Missing or non-scan provenance shows the snapshot explanation without a guessed link; rerunning the derivative itself is not offered. Frontend build passed; manual navigation acceptance remains pending.

**FE-04 terminal partial-save continuation (Batch 52).** Workspace Reader and Studio now refresh the selected scan's saved text after either a Completed or Failed persisted OCR run. A failed run may already have committed successful page results; the refresh exposes those saved changes while preserving prior text on failed/blank pages. Studio immediately formats the accepted job with source variant/revision and page counts. Attachment reader status and worklist aggregate status were confirmed source-covered. Partial-failure, stale source, reconnect and manual UI acceptance remain pending.

**FE-04 stale workspace page continuation (Batch 71, commit `ce03b5f`).** A workspace OCR deep link whose `page` scan ID is absent is normalized to the first available scan only after a successful nonempty scan-list read. During loading, errors or empty results, the URL is preserved. Until normalization, `OcrPanel` shows an unavailable state instead of silently rendering the first scan under the missing scan's URL. The existing workspace selector writes the matching source-qualified URL. Frontend production build passed; test/browser checks were not run. Verify stale/deleted IDs, list failure/empty state, direct Studio links and back/forward behavior in Batch 71.

**FE-04 Studio OCR status recovery continuation, code commit `c3e69fb`.** When the latest-job or active-job status read fails, the Studio inspector now offers an explicit **Refresh OCR status** action. It re-reads the known active job or the latest job for the selected scan, source revision and variant, and applies the response only while that same source remains selected. A missing job is reported separately from a read failure. Frontend production build passed (5,285 modules; known SignalR annotation and empty `pretext` warnings); no tests or browser checks were run. Exercise status refresh, stale source switching and active-job polling manually. Shared controls and full Studio visual acceptance remain open.

### [ ] FE-05 · P0 · Protect OCR corrections and deliberate blanks

**Observed.** `PageOcrViewer.saveCorrection` sends the current page number and a string draft without revision. The page stepper and Find hits are disabled during the edit. Source switching, route changes and panel closure have no dirty-draft protection. `savedText || embedded` and `copyAll` prefer a nonempty stored value, so a deliberately empty correction renders the earlier embedded text. `OcrPanel` uses an override keyed only by previous string equality.

**Change.** Capture source ID, page ID or ordinal and saved revision at edit start. Keep the draft on transient errors, require a deliberate save, keep or discard decision for a navigation that would lose it, and preserve it when the background job finishes. Use page-entry presence and provenance to distinguish absent, corrected blank, machine and embedded text. A stale edit gets a conflict with reload and copy-draft recovery. Preserve verbatim Hindi and English text; normalize comparison only. Make copy or Find semantics explicit where historic PDF text can still match an intentionally blank correction.

**Pass when** a deliberate blank survives reload, Copy page/all respect it, a second editor receives a conflict, text remains bound to its original version/page and a recognition result leaves an open dirty draft usable. Dependencies FE-03/04 and BE-04.

**FE-05 implementation, commit `1884677`.** Attachment and scan editors now preserve recoverable, scoped drafts, guard dirty close/navigation actions, protect deliberate blank text, send expected OCR/source revisions, and show a stale-write conflict with the current text/source and copy/keep recovery. Local scan rerun now reports manual and non-empty legacy text as protected rather than replacing it. Reader-wide stale correction and reload acceptance remain open.

**FE-05 live-revision continuation (Batch 37).** The workspace OCR editor now derives a conflict when refreshed scan text/source revisions move beyond a dirty draft's captured revision, surfaces the existing copy/rebase conflict UI, and disables Save until the operator explicitly rebases or discards. The draft is retained. Build passed; cross-session conflict/rebase acceptance remains pending.

**FE-05 conflict snapshot continuation (Batch 72, code commit `a5a5c3f`).** If the explicit save-conflict response and the live OCR query both provide current revisions, the attachment OCR editor consistently selects the newest revision for conflict display, reload and rebase. This avoids rebasing a draft onto a stale conflict response when a later revision has already arrived. Frontend build passed; verify two successive remote edits while a local draft is open, then inspect displayed revision/text, reload and keep-and-rebase behavior. Manual/browser acceptance remains pending.

**FE-05 source revalidation (Batch 77).** The current implementation was checked against the remaining reader correction criteria. It already blocks page/find/keyboard navigation during editing; preserves dirty drafts across pane close and source/page-scoped recovery; binds saves to attachment/page/revision; surfaces stale-write reload/rebase/copy recovery; and treats a corrected blank as authoritative for page and Copy-all text while explaining that Find may still match the immutable embedded PDF text. No code change was needed. Browser acceptance remains pending in the manual plan.

**FE-05.2 implementation.** When a newer OCR revision arrives while the current draft is dirty, the editor now keeps the draft visible and blocks a stale save. It offers explicit copy-draft, reload-latest, or keep-and-rebase actions; reload observes intentional blank markers and remains bound to the selected source/page. Build passed in Batch 18; editor conflict and reconnect behavior remains manual-pending.

### [ ] FE-06 · P1 · Make reader Find and download practical for large PDFs

**Observed.** `PageOcrViewer.runSearch` already cancels stale Find results with a generation guard and lists clickable pages with snippets plus PDF/OCR source labels. It extracts PDF text serially across every page and caches the whole version as searched. `copyAll` has no generation guard and can finish after navigation. Reader loads use full authenticated blobs. `DocumentViewer` and `PdfDocumentViewer` use their own options and error states. Current PDF render failures with an existing blob suggest downloading.

**Change.** Add processed-page progress and natural cancellation points for Find and Copy all. Guard cache writes against abandoned PDF work and bound retained text. Preserve existing Find behavior and distinguish a failed OCR read from a true no-match. Use a bounded, representative loading and memory measurement before choosing lazy reads or API range support. Keep recoverable retry and password/unreadable outcomes clear. Verify download entitlement against the server rule for each source.

**Pass when** rapid Find, Copy all and version switches never present stale content, English and mixed-script queries still jump to the match, and a measured 100+ page fixture stays responsive with object URLs and the PDF worker cleaned up after close. Dependency FE-02; API delivery contract only if the measured full-blob cost warrants it.

**Implemented slice FE-06.1.** Copy all reads sequentially, displays page progress, and can be cancelled. A bounded 24-page text cache limits retained text, and stale work cannot continue into a clipboard write. Explicit blank corrections suppress embedded text in Copy all while Find retains its existing embedded-text search. Large-document browser performance and download entitlement still need manual verification.

**FE-06 source-switch cache continuation (Batch 75, code commit `ceb5500`).** The ordinary current-page embedded PDF text reader now tags a read with the current reader-load generation and writes to the bounded page cache only if that source generation is still active. This prevents a delayed text-layer read from repopulating cache after a source switch or reader teardown. Frontend build passed; no test/browser checks were run. Delay extraction, switch/reopen source and confirm the new source's Find text never includes a stale page. Large-PDF responsiveness, download entitlement, and manual progress/cancel checks remain open.

**Implemented slice FE-06.2.** Find now reports the current page while scanning and can be cancelled. Both Find and Copy all avoid caching PDF text when their request becomes stale during extraction. Existing source labels, snippets, case-insensitive matching and wraparound behavior remain in place. Search cancellation, source changes and large-document responsiveness need manual verification; PDF extraction errors are still represented as empty text.

**FE-06.2 batch build evidence (Batch 39).** Frontend production build passed with 5,276 modules; existing SignalR annotation and empty `pretext` chunk warnings remain. No tests or browser checks were run; progress/cancel, stale-source and large-document behavior remain manual-pending.

**FE-06 reader truthfulness continuation (Batch 40).** Find now tracks PDF page text-layer extraction failures separately from an empty, successfully read text layer. Matches from saved OCR and readable PDF pages remain visible when other page extraction fails; the result status reports an incomplete search and the number of failed PDF pages instead of claiming a definitive no-match. OCR snapshot read errors retain their own warning. Source-level tests cover OCR and readable-PDF matches alongside the extraction outcome; they were added but not run. Manual acceptance is listed in Batch 40.

**FE-06 Copy all truthfulness continuation (Batch 40).** Copy all now retains saved OCR and readable PDF text while counting failed PDF text-layer reads. It reports the unreadable page count with a partial-copy confirmation, or with the no-text message when no content was available; a clipboard failure also retains the extraction count. Cancellation and stale-request guards remain in place. Source tests cover saved-text preservation and a failed PDF fallback, but were not run; manual acceptance is listed in Batch 40.

### [ ] FE-07 · P1 · Make version lineage and defaults explicit

**Observed.** `FileDetailPage` merges uploads and builds, generates source-qualified keys, labels uploads Approved and chooses the newest approved item when available. If none is approved it falls back to the first version, including rejected-only history. It also accepts historical raw IDs with `find`, which can be ambiguous when the two ID spaces overlap. `actionsFor` already targets original or built sources, while `CompressModal` measures samples and a compressed build records the source and savings. The draft default is currently a UI decision.

**Change.** Define an accepted/default and explicit preview rule, preserving valid old bookmarks with a clear fallback for missing or ambiguous sources. Place uploaded originals, built versions and compressed copies in a simple history that surfaces status, source, review note and size. Keep destructive confirmation source-specific and choose a visible fallback after removal. Align each action's permission with the server. Keep existing measured compression behavior and use saved lineage and savings in the rail.

**Pass when** collision between upload ID 5 and build ID 5 stays exact for open, OCR, compress and delete, only draft/rejected history is labelled as such, and a failed deletion leaves selection intact.

**FE-07.1 route fallback update.** Exact source-qualified URLs still select the requested upload or build. A historical bare ID resolves only when exactly one version has that ID; missing or colliding IDs fall back to the current default with a visible notice naming the selected source and prompting an explicit choice. Manual verification remains pending.

**FE-07.2 version rail metadata.** The rail now surfaces a compressed copy’s source filename and saved size reduction, plus any reviewer note, without changing its selected-source or default behavior. Frontend build passed; manual checks remain pending.

**FE-07.3 source-default safety, commit `b3fad3f`.** Automatic selection now falls back only to an Approved version. Rejected/pending-only histories show an explicit needs-review state and source selector; source-qualified bookmarks and intentional selection of a non-approved source remain available. Frontend production build passed; manual reader/version acceptance remains pending.

**FE-07 version-default clarity (Batch 41).** The version rail now labels the newest approved source as **Default**, including in its accessible name. The marker describes the automatic fallback even when an operator explicitly selects a different source; source identity and URL behavior are unchanged. Build passed; duplicate numeric IDs across uploads/builds and explicit selection remain manual-pending.

### [ ] FE-08 · P2 · Optional N1 OCR activity across records

After FE-03/04, show a compact authorized jobs list with record, qualified source, actual stage and progress, and a deep link to the reader. Keep confidential text out of notifications. Verify refresh, multi-tab, permission loss and paging.

### [ ] FE-09 · P2 · Optional N2 compare and restore OCR history

After run provenance and correction persistence, compare prior saved text with a candidate per page and restore an authorized revision with a reason. Keep actor, time, source and engine provenance. Verify Unicode-safe differences and that a rejected candidate stays out of operational search.

### [ ] FE-10 · P1 · Give Studio one focused editing workspace

**Observed.** Routed `ScanStudioPage` combines record load, page grid, thumbnails, drag/reorder, edit lightbox, compare, upload and build management. Grid cards use click-only containers and native drag for reorder. The lightbox OCR panel is hidden below the `lg` breakpoint and Compare below `xl` while their actions remain available. Chrome also showed three black thumbnails from actually black imported PNGs, even though the stored PDF is readable (BE-00B). Its page selection supports `?page=<id>` and its source import prompt supports `?source=<qualified version>`.

**Change.** Extract page rail, canvas, inspector and build dialog in behavior-preserving commits. Keep composition position, filename and review status visible; group add/import and reorder above the page rail, and rotate/enhance/compare/OCR next to the focused page. Keep a large pan/zoom center preview. Link build blockers to their relevant pages. On smaller screens collapse the rail and add direct page selection and move buttons. Bring text and compare into a reachable panel or an original/processed toggle. Keep render/import failures visible in their own state.

**Pass when** 1, 10 and 150 pages can be navigated, reordered with keyboard, compared and reviewed without losing selection or scrolling the full workspace to change pages. Keep the original action and authorization paths while extracting components. Dependencies FE-01/02 and BE-00B for readable imported rasters.

**FE-10.1.** Studio thumbnails have keyboard-focusable open controls and Earlier/Later controls in Reorder mode. The focused page inspector makes OCR and comparison reachable on phones and keeps the preview beside OCR on large screens. The Chrome check opened a page and ran OCR from the phone inspector. Larger workspace and build-blocker acceptance remain open.

**FE-10.2.** The page grid now scrolls independently from the Studio workspace, and the version inspector has its own scroll area with a sticky desktop position. Broken page previews show a visible fallback in the rail and focused view. The build action explains the number of latest pages awaiting review and offers a permission-gated link to the file review route. Frontend production build passed; manual layout and screenshot checks remain pending. Component extraction, large-scale performance and a full visual redesign remain open.

**FE-10.3 Studio hierarchy, commit `4ffaadf`.** Page cards now show composition position, source filename, page number and review state, with reorder actions moved below their details. The focused page labels its position and source; narrow layouts keep the preview reachable beside OCR and stack compare panes. Existing imports and URL-backed selection are preserved. Frontend production build passed; screenshot and layout acceptance remain manual-pending.

**FE-10 page search continuation (Batch 41).** The page grid now has keyboard-accessible search across composition position, page number, filename, review status and saved-text presence. Filtered results retain their original composition position and show a match count; a no-match state offers a clear action. Reordering stays disabled until the search is cleared so filtered results cannot hide pages being moved. Frontend build passed; large-workspace performance and keyboard/manual acceptance remain open.

**FE-10 focused-page context continuation (Batch 45).** The Studio lightbox now separates the record's page number, its composition position and the source PDF page when available. A next-safe-action cue adapts to preview failure, processing, immutable pages, pending review and the current review permission; actions reuse the existing retry and review routes. Frontend build passed. Screenshot, phone-width wrapping, keyboard and state-specific manual acceptance remain pending; full component extraction and large-workspace acceptance remain open.

**FE-10.4 implementation.** The selected-page inspector now names its context explicitly and groups page actions into Adjust, Inspect and Manage. Rotation, OCR, copy comparison, duplicate, restore-original and delete actions have readable accessible names and consequence labels; controls have a larger touch target and wrap on narrow layouts. Existing handlers, permissions, revisions, import and review rules are unchanged. Manual screenshots at 1280×720, 768 and 390 in light/dark remain pending; check dark canvas contrast on mobile.

**FE-10.5 implementation.** The Studio lightbox now includes an accessible direct page selector alongside Previous/Next. It jumps by URL-backed scan ID and labels each option with composition position, page number and filename, which makes large workspaces easier to navigate. Frontend production build passed. Screenshot checks at 1280×720, 768 and 390 in light/dark, large-workspace acceptance and the remaining page-rail/canvas/inspector/build-dialog extraction remain open.

**FE-10.6 implementation.** The main Studio workspace now starts with a responsive four-step overview (Import → Arrange → OCR/review → Build), file identity, page/review/buildable counts and a next-action summary derived from current workspace state. Pending imports, processing, pending review, unsaved order, conflicts and refresh failures are distinguished; the primary action changes with those states, and PDF build is disabled until unsaved/conflicted order is resolved. Existing feature gates and handlers remain. Frontend build passed; responsive, keyboard/screen-reader, dark-mode and screenshot acceptance remain pending.

**FE-10.7 workflow clarity continuation.** The current step now has a stronger accent outline and an explicit Current step label; completed steps use a check icon and subtle success styling. Existing stage detection/actions remain unchanged. Remaining component extraction, large-workspace usability and 1280×720/768/390 light/dark screenshot acceptance are open.

**FE-10.8 OCR coverage visibility continuation (Batch 32).** The Studio overview now reports how many latest composition pages have saved OCR text. The OCR/review step breaks out saved text, pages still processing and pages with no saved text; page cards show the same OCR state beside review state. “No text saved” does not claim OCR failed, and processing stays a separate state. Existing OCR actions and review rules are unchanged. Manual acceptance remains open for mixed OCR states, stale/non-latest page versions, responsive wrapping and light/dark contrast. Remaining FE-10 scope includes page-rail/canvas/inspector/build-dialog extraction, large-workspace usability, and the previously listed screenshot and keyboard/screen-reader acceptance.

**FE-10.9 focused-page rail continuation (Batch 33).** The Studio page lightbox now has a desktop-only, independently scrollable composition rail. Each keyboard-focusable entry exposes the selected page, composition position, page/version, source filename and current status; selection updates the existing URL-backed `page=` value and the rail scrolls the active entry into view. Mobile keeps the existing direct selector and Previous/Next controls. Manual screenshot and keyboard acceptance remains open, especially at 1024–1280px where the rail, canvas and inspector share width. Page rail/canvas/inspector/build-dialog extraction and large-workspace acceptance remain open.

**FE-10 small-screen versions reachability (Batch 74, code commit `c657b80`).** Below the large breakpoint, the workspace toolbar now offers a direct “Document versions” action that focuses and smoothly scrolls to the existing source/import panel. It reuses existing panel actions, permissions and selection state. Frontend build passed; no screenshots or browser checks were run. Capture 1280×720, 768 and 390 layouts in light/dark modes and check keyboard activation, focus visibility, long workspaces and preservation of grid position. FE-10 still needs the complete visual review and remaining workspace/component/performance acceptance.

**FE-10 inspect-mode review (Batch 39).** The OCR toolbar action and OCR rerun path use `showOcrInspector`, which closes Compare before showing OCR. The Compare action hides OCR before showing the comparison, so the toolbar does not expose a state with both inspector panels open. No additional code change was needed for the reported collision. The manual screenshot check remains pending to confirm the preview keeps usable width at desktop and stacked mobile breakpoints, including while Compare is loading or fails.

**FE-10 upload status continuation.** The background page-upload queue is now a polite, atomic status region so assistive technology receives the existing file name and progress updates while uploads run. Upload sequencing and background extraction/OCR behavior are unchanged. Manual screen-reader acceptance remains pending.

**FE-10 focused-page tools component (Batch 59).** The Studio lightbox's Adjust, Inspect and Manage toolbar is now a focused presentation component; ScanStudioPage retains state, permission/immutability decisions and action handlers. OCR and Compare still use mutually exclusive parent actions; accessible labels, touch-target sizing and responsive wrapping are preserved. Frontend production build passed (5,278 modules). Visual screenshots, keyboard flow, narrow-width wrapping and state/permission acceptance remain manual-pending; this is a maintainability/UI-structure slice, not final visual sign-off.

**FE-10 composition rail responsive breakpoint (Batch 78).** The persistent desktop composition rail is now shown from 1536px rather than 1280px. At 1024–1535px the lightbox keeps its existing URL-backed direct selector and Previous/Next navigation while the canvas and inspector get more width; page selection and handlers are unchanged. Frontend production build passed. Capture 1280×720, 1024, 768 and 390 screenshots in light/dark modes and verify selection/focus and preview/inspector reachability; larger-workspace and complete visual acceptance remain pending.

**FE-10 focused-page rail component (Batch 60).** The Studio lightbox composition navigator is now a presentation component, while ScanStudioPage retains URL selection and auto-scroll ownership. The `xl` breakpoint, independent rail scrolling, current-page semantics, composition/version/file/status labels and click selection are unchanged. Frontend production build passed (5,279 modules). Responsive screenshots, keyboard navigation and page-selection/scroll acceptance remain manual-pending.

**FE-10 build/reject form component (Batch 62).** The Studio PDF build and rejection forms now live in `StudioBuildForms`; page/workflow state, permission checks, stored operation recovery, and submit handlers remain in ScanStudioPage. Defaults, field validation, warning/help copy, busy/request-locked states and callbacks are preserved. Frontend production build passed (5,280 modules). Modal focus, validation, busy state, cancel/reopen and mobile screenshots remain manual-pending.

**FE-10/FE-03 persistent Studio OCR status (Batch 64).** The lightbox OCR inspector is now a focused component with the exact selected scan's persisted run status held in a non-scrolling status region while OCR text has its own scroll area. The source variant and page-level rerun/hide actions stay in the header; current saved text still comes from the parent scan query. Rerun remains disabled for immutable pages, active OCR or missing source bytes. No synthetic progress was added. Frontend production build passed (5,281 modules). Run/reconnect/partial-result updates, status visibility while text is scrolled, responsive screenshots and role states remain manual-pending.

**FE-10 compare inspector component (Batch 65).** The lightbox's Original/Processed compare pane now lives in a presentation component; ScanStudioPage continues to own the exact selected scan, source URLs and close behavior. Existing labels/alt text, narrow-to-wide grid and loading fallback are unchanged. Frontend production build passed (5,282 modules). Comparison source alignment, pane sizing and desktop/phone screenshots remain manual-pending.

**FE-11 persisted Studio PDF import status (Batch 66).** Studio now reads the selected file's latest persisted import job for each PDF attachment, with a maximum of four status reads in flight. The Import workflow distinguishes Requested, Queued, Running (actual page counts when known), Completed, Failed and status-read error; active jobs refresh every three seconds and polling stops when none remain. File/document query scope comes from `useQuery`; a failed status read has a permission-gated Retry action. Local demo mode explicitly says durable import tracking is unsupported and no retry/cancel operation is invented. Frontend production build passed (5,282 modules). Active job lifecycle, failure without scan rows, retry/error, permission and responsive acceptance remain manual-pending.

**FE-11 stored-PDF append/replace integration (Batch 87), code commit `5bbb026`; backend dependency `2c9f880`.** In API mode, importing a selected stored PDF now queues the existing durable job endpoint with an explicit `Append` or `Replace` mode. Replace includes the visible workspace revision; an empty workspace delegates capture of its canonical empty revision to the API. The UI surfaces mode, request/queue/running/completed/failed state, page counts and conflict feedback. It refreshes workspace data and draft identity only after the requested job reports completion. Local mode labels its in-memory behavior as a demo and does not claim durable staging. Frontend production build passed (5,285 modules; known SignalR annotation and empty `pretext` chunk warnings). Manual acceptance is pending for concurrent desks, reload, failures, permission changes, responsive layouts and screenshots; see Batch 87 in the manual plan. This closes the implementation slice, not final FE-11 acceptance.

**FE-10 source-specific build blocker navigation (Batch 68, commit `96fea23`).** A failed Studio PDF build now offers an **Open page** action for a blocker only when its reported scan ID, page number and version match a currently loaded scan. The action uses the existing URL-backed Studio page selection; errors without a trustworthy matching identity remain text-only. Frontend production build passed (5,283 modules); no browser or tests were run. Verify multiple blockers, stale/mismatched identities, missing scan rows, selected-page URL preservation, phone layout and keyboard/screen-reader access.

### [ ] FE-11 · P1 · Make upload, import and build stages recoverable

**Observed (initial audit; the replacement concern is superseded by Batch 87).** `NewFilePage.submit` creates the record and then uploads attachments. For images both it and Studio create metadata before attaching bytes. Studio `addPages` reports transfer progress by file and preserves retry targets. The earlier `unpackVersionIntoStudio` browser-raster path has been replaced in API mode by Batch 87's durable stored-PDF Append/Replace staging and workspace-revision guarded publication. Local mode remains explicitly a demo. `executeBuildPdf` still awaits the existing synchronous build, and build preflight/result should better explain exact order, missing bytes and eligibility.

**Change.** Keep per-item outcomes and stable retry targets after creation, including failed byte transfers against their existing row or named operation. Keep upload, import and OCR states distinct, including before scan rows exist. The stored-PDF staging/publication requirement is implemented in Batch 87; keep conflicts actionable and preserve the prior workspace on failure. Remaining code work is to use server build preflight/result data to show exact order, missing bytes and eligibility, and to tighten separate import/OCR state presentation.

**Pass when** an upload mixture of successful and failed files retries only failures against the same record, a reload during PDF import shows the pending work, a replacement conflict preserves the existing set, and build errors name the blocking pages. Dependencies FE-03/12/28 and BE-03B/09/10/11.

**FE-11.1 implementation, commit `655633c`, extended by `03cac89`.** Registration keeps a per-selected-attachment result and retry action after the record is created. PDF retries now send a stable record-scoped operation GUID; a matching replay returns the original version instead of creating a duplicate. Scan retries reuse the existing scan ID/page when available. Ambiguous server responses remain visible for review. The outcome list is still in-memory and build preflight remains open; Studio stored-PDF staging was subsequently implemented in Batch 87.

**FE-11.2 implementation.** When registration is entered from Digitization with `intent=digitize`, the page now keeps the attachment outcome and retry list visible if any upload fails. After successful transfers it retains the existing automatic Studio handoff; the result view still offers an explicit Studio action. Frontend production build passed. Manual retry and handoff checks remain pending; outcome persistence across reload and build-preflight work remain open. The separate stored-PDF server-staging gap was closed by the Batch 87 implementation slice.

**FE-11 retry clarity continuation.** A transport exception now marks the upload outcome as uncertain and tells the operator to check the known target before retry. Each row names its existing record plus stable PDF operation ID, scan ID/page, or reserved page fallback and explains that retry reuses or checks that target. Confirmed service failures remain retryable and distinguishable. Cross-tab/outcome acceptance, separate import/OCR state and build preflight remain open; durable stored-PDF staging was implemented in Batch 87.

**FE-11 scan retry identity continuation.** New File now passes the per-attachment operation ID for image/page-scan upload and reuses it on retry against the existing scan ID or recovered page number. The Studio rescan action also sends a fresh ID for each intentional upload. Cross-tab/reload persistence, manual retry outcome, and intentional concurrent distinct-operation behavior remain open.

**FE-11.3 reload recovery.** New File persists bounded account/profile-scoped recovery metadata only (up to 50 items / 64 KiB; no attachment bytes or credentials), blocks another registration while an unresolved operation remains, and restores a reselect-and-review panel after reload. A reselected file must match its saved metadata and SHA-256. Before retry, scan uploads reconcile the exact scan/page and saved content; PDF uploads reconcile the record's document list by the stable upload operation ID and content fingerprint. The API now returns that operation ID with document metadata. Feature permissions still gate retries and the API remains authoritative. This recovers registration uploads only; distinct import/OCR states, build preflight and manual acceptance remain open. Durable Studio PDF staging/publication is implemented in Batch 87. No checks were run.

**FE-11 reserved-scan checkpoint continuation (Batch 47).** Before requesting the server to create image-scan metadata, New File now persists the allocated page number and a checkpoint message in its bounded recovery record. If metadata creation commits but the response is lost, reloaded recovery still knows which exact page to reconcile. Reload/reselect/ambiguous-response acceptance and build preflight remain open; durable Studio PDF staging/publication is implemented in Batch 87.

### [ ] FE-12 · P0 · Keep pending Studio order through background refresh

**Observed.** `ScanStudioPage.reload` directly reads four endpoints with `Promise.all`, then waits for previews before applying data. It overwrites `scans` and calls `setOrderDirty(false)` on every successful reload. Any received `document.ocr.processed` event triggers reload and processing scans or pending import poll every three seconds. That can erase an unsaved reorder before Save is clicked. Preview loading starts up to 240 concurrent tasks and subsequent pages are excluded. The cache signature uses version, processed flag, enhancement and filename. Grid styling applies an additional 90° rotation for both `rotated 90` and `rotated 270` to the already processed preview; the lightbox does not apply that extra transform. `studioDraft.ts` stores naming metadata rather than an editable snapshot.

**Change.** Keep committed order and local drag order separate, reconcile status by scan ID, and show a conflict when the server's membership or composition revision changed. Use the shared async query and scoped invalidation, catch refresh failures and display stale data for the same workspace. Load thumbnails for visible and near-visible pages with a bound, key them by original/processed content revision and cancel or release obsolete work. Render the processed orientation once, consistently across grid, lightbox and PDF build. Keep conflict detection required. N4 optionally adds durable resume or edit handoff after the shared revision works.

**Pass when** a background OCR update during a drag or pending save preserves the intended order, two desks cannot silently overwrite one another, page 241 has an on-demand preview, rotate/revert refresh only the changed preview, an oriented arrow points correctly after left and right rotation in the grid, lightbox and built PDF, and a failed refresh keeps recovery available. Dependencies FE-19 and BE-09.

**FE-12.1.** Studio now merges refreshed page data into a dirty order by scan ID and protects the draft when the server order or membership changes. A conflict blocks Save and offers a server reload. Thumbnails use the processed orientation directly. Server-side revision enforcement and preview loading limits remain open.

**FE-12.2 implementation, commit `1884677`.** Preview loads now use a visible/near-visible queue with four concurrent loads, a 32-item object-URL cache, source signatures, stale-result disposal and retry. Dirty-order membership/revision changes remain explicit conflicts. Multi-desk manual acceptance and backend enforcement remain open.

**FE-12.3 implementation.** A failed workspace refresh retains the visible pages and pending order, explains that the data is stale, and pauses order saving until a successful refresh. Conflict feedback identifies the changed workspace revision and/or page membership (including added/removed page IDs), or a server order change; the explicit reload action replaces the local order only after an authoritative read succeeds. Rotate and revert now evict the affected preview immediately and invalidate in-flight work for that page, with source variant and source revision included in its cache signature. This is same-session recovery only; staged order persistence across a full reload or handoff remains the separate N4 feature and is not included. Manual acceptance remains open.

**FE-12.4 implementation.** Studio query refreshes retain the current workspace and local order on failure, identify revision and membership changes, and only replace a pending order after an explicit successful reload. Rotate/revert invalidate only the affected preview using source revision and variant. Build passed in Batch 18; visual and multi-desk acceptance remains manual-pending.

**FE-12 source review, Batch 34.** Current code inspection found no additional implementation defect: `?page=<scanId>` resolves against the loaded workspace, selected-page preview loads independently of the grid's visible thumbnail queue, URL updates preserve the active source, and dirty order survives reload. Manual validation of page 241+, refresh during reorder/import/OCR, conflict/retry and rotation through grid/lightbox/build remains open; this source review does not close FE-12.

**FE-12 order-only revision continuation (Batch 38).** Studio now uses a separate opaque order revision based on scan IDs and order indexes for reorder drafts. OCR status and source changes no longer create false order conflicts; the server still takes the workspace lock and validates the exact full membership/permutation, while replacement, reset and review retain the broader workspace revision. HTTP/local adapters and API request examples carry the matching precondition. Builds passed; multi-desk acceptance remains pending.

### [ ] FE-28 · P0 · Make Studio reset honest and recoverable

**Observed.** `ScanStudioPage.discardDraft` loops over visible scans with `digitization.remove`, ignores failed `Result` values, clears draft/order metadata and reports “Studio workspace reset.” A mixed workspace may keep approved or failed-to-remove pages after the success toast. It also has no stale-set protection at the UI action boundary.

**Change.** Prefer an atomic backend reset against the expected workspace revision if available. Until then show the eligible scope, check every result, present remaining pages and keep local draft metadata while work remains. Refresh before offering retry after an ambiguous network outcome. Preserve independent original document attachments.

**Pass when** a mixed approved/pending set, a network rejection after one successful removal and a conflicting change from another desk show the actual remaining set and avoid an unconditional success state. Dependencies FE-12 and BE-09.

**FE-28.1.** Studio checks every removal result and reloads after a rejected removal or an ambiguous response. Draft metadata clears only after all requested removals succeed. Atomic server reset and multi-desk verification remain open.

**FE-28.2 implementation, commit `1884677`.** Reset now confirms the exact eligible page scope, preserves approved pages for non-admins, checks the workspace snapshot before removal, halts on failed/ambiguous results, rereads authoritative membership, and only clears draft/order metadata after the workspace is confirmed empty. Atomic reset and multi-desk manual acceptance remain open.

**FE-28 retained-page message correction (Batch 77).** The reset success message now uses the same protected-page predicate as the controls: non-admins are told how many Approved or Active pages were retained, and admins are not told they retained protected pages. Added regression source for mixed statuses and the admin case; not executed. FE-28 reset behavior still needs the scenarios in the manual acceptance plan.


**FE-28.3 implementation.** Reset now confirms and submits one explicit eligible-page set against the loaded workspace revision. The API removes selected rows and writes audit entries in one serializable transaction, refuses stale membership and protects approved pages from non-admin removal; original attachments and built PDFs are not part of reset. The client preserves draft state on conflicts or uncertain outcomes. Page-blob cleanup occurs after commit and can leave an orphan if storage deletion fails. Build passed in Batch 18; two-desk and lost-response acceptance remains manual-pending.

**FE-28 durable cleanup continuation (Batch 99, code commit `c695e61`).** Studio reset now inserts cleanup intents for the distinct original and processed scan blob keys in the same serializable transaction as page-row removal and audit writes. The immediate best-effort post-commit delete was removed; the existing reconciler performs exact-key reference checks, lease/backoff and retry. A rolled-back reset therefore cannot enqueue cleanup, and a failed storage delete stays durable. No migration was needed. API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, SQL/API runtime or browser checks were run. Confirm reset rollback/publication, transient deletion retry, referenced-key retention and attachment/built-PDF isolation in Batch 99 of the manual plan. FE-28 remains partial pending that acceptance.

### [ ] FE-13 · P0 · Keep a review decision bound to the operator’s selection

**Observed.** `FilePagesPreview` sets selected IDs to all pending items whenever its pending membership key changes. A background refresh can make a page the operator explicitly excluded eligible for a bulk decision again. Its batch review endpoint is already scoped by file. On `/review/:fileId`, `ReviewFilePage` fetches the global pending group list and uses file-loading status to decide when to show “Review complete.” A delayed or failed group query can make that empty state false. `httpDigitizationService.pendingByFile` calls the two pending endpoints and then GETs each group's record individually.

**Change.** First keep explicit selection as the intersection of selected IDs and the eligible versioned set. Announce incoming changes and require an explicit selection before including them. Then give the single-record route its own authoritative summary, separate loading/error states, and page the queue in the service. Keep build and page decisions distinct; retain required rejection reason, exact target IDs, audit and permission handling. Use actual eligible counts. For visual review, keep Changed pages and compare to the original where that source exists.

**Pass when** another desk adds one pending page during explicit selection, the new page stays out of the action, failed group load gets Retry, a selected file opens with one scoped read, 240+ pages can be previewed and a read-only user can reach any permitted preview by keyboard. Dependencies FE-19 and BE-09/11/13.

**FE-13.1.** After an operator changes the selection, the review view keeps those choices within the eligible set and leaves newly pending pages unselected. The selection tests passed. Scoped summary reads and review queue paging remain open.

**FE-13.2 implementation.** The single-file review route now reads only that file's scans and PDF deliverables, then derives its pending summary from those records. It shows separate loading and error/retry states, so a failed summary read cannot appear as “Review complete.” These are two existing per-file reads rather than a combined summary endpoint; global queue paging and manual verification remain open.

**FE-13.3 implementation, commit `1884677`.** Preview selection is bound to scan identity/version and only submits the current eligible explicit selection; newly eligible or changed pages are not automatically added. Review queue paging is delivered in this batch under FE-14; manual stale-selection acceptance remains open.

**FE-13 accessibility continuation.** The review selection's All/Changed toggle exposes its pressed state, the page checkbox names the page and version, and the bulk-select label clarifies that it targets the current pending set. Existing selection reconciliation keeps pages newly eligible after an explicit selection out of the bulk action. Keyboard announcement and background-refresh acceptance remain manual-pending.

**FE-13 page-list failure continuation (Batch 39).** A failed child scan-list query now shows its own error and Retry action rather than the empty-page message, and review controls remain hidden until the page set is authoritative. Failed or ambiguous review responses retain the submitted identity/version selection while parent summaries and the page list reload. New or revised pending pages therefore remain unselected after a background refresh. Production build passed; error/retry and stale-selection browser acceptance remains pending.

**FE-13 global queue failure continuation (Batch 43).** When refreshing the global review queue fails, retained stale rows, counts and pagination are hidden; the heading and error panel say the queue is unavailable and offer Retry. Successfully loaded empty queues retain their distinct empty state. Frontend build passed; stale-row and retry acceptance remain manual-pending.

**FE-13 selected-version visual cue continuation (Batch 47).** In the per-file Changed-page preview, a reviewer now sees a `Selected vN` badge on each explicitly selected pending page, alongside the New/Updated state. It is permission-gated and mirrors the existing version-bound selection key; checkbox and decision behavior are unchanged. Keyboard, screen-reader and background-refresh acceptance remains pending.

**FE-13 source comparison continuation (Batch 72, code commit `a5a5c3f`).** The file-page preview exposes an accessible Original/Processed toggle when both variants exist. Changing the preview variant reloads the same scan/page identity and does not clear or alter the review selection. Frontend build passed; verify original-only/processed-only/missing variants, source switching, selected review page retention, keyboard and narrow-screen behavior. Manual/browser acceptance remains pending.

### [ ] FE-14 · P1 · Page the digitization worklist and distinguish jobs from page states

**Observed.** `DigitizationPage.Worklist` reads the full `digitization.progress({search})` array. It filters locally and tallies processing scans plus pending imports as “OCR and PDF imports running.” Attention counts rejected/duplicate pages; it has no failed attachment OCR/import state. Batches is currently the label for the Custody register tab; the nested view labels itself Custody register.

**Change.** Return a server-filtered, sorted page, total and summary with stable sort ties. Use authoritative queued/running/failed instances for job information and the existing page and deliverable states for review counts. Keep the current debounced search and Retry. Align Batches/Custody naming and old links with the current workflow. Add an exact reopen/retry entry point once supported.

**Pass when** hundreds of entries remain navigable, failed and pending imports are distinguishable with zero scan rows, totals match filters, and an event refreshes the right row without losing position. Dependencies FE-03/19 and BE-03B/13.

**FE-14 implementation, commit `1884677`.** Worklist and global Review now use bounded paged APIs and preserve search/page state in the URL. Search is debounced; totals and returned page ranges are shown; retry and empty/error states are distinct; review summaries load per-file details only on open. Persisted OCR-job counts and failed import rows without a scan record are not yet represented, so the task remains partial.

**FE-14 status-filter URL continuation (Batch 75, code commit `ceb5500`).** The Worklist status filter now reads from the `status` query parameter. Selecting or clearing it updates the URL and resets `page`; search and page-size changes retain their existing reset behavior. Missing/unsupported status values resolve to `all`. Regression source covers supported and invalid values but was not run. Frontend build passed; verify reload/deep-link and Back/Forward restoration, page reset, filter clearing, search/page-size changes, and existing permission/error handling. Aggregate job summaries, failures before scan rows and reopen/retry actions remain open.

**FE-14 continuation, Batch 24.** The Digitization worklist now reads each visible file's persisted latest attachment OCR jobs and shows queued, running and failed counts separately from scan-page processing, review and PDF-import counts. Latest-job reads are bounded to four files and four documents per file; the query is skipped without `files.view`. Frontend production build passed (5,275 modules; existing SignalR annotation and empty `pretext` chunk warnings). Aggregate server summaries and failed import jobs without scan rows remain unavailable; URL-backed paging/search and other task acceptance remain manual-pending.

**FE-14 durable Studio-import continuation.** The shared service contract now reads each PDF document's latest persisted Studio import job through the existing authorized API endpoint. The worklist shows requested/queued, running, failed and completed import states per visible file, separately from the legacy `ImportToStudio` attachment flag, attachment OCR jobs, scan processing and review counts. Reads are scoped to visible rows, bounded to four files × four PDF documents, and gated by `files.view`. Active OCR/import statuses refresh with a 3-to-30-second backoff and cancel on page/filter/unmount; local mode explicitly says durable import-job tracking is unsupported. Stats identify current-page scope. The API still requires one latest-job read per PDF and returns only the latest job for each document; aggregate batching, import paging, retry/reopen controls and manual/live checks remain open.

**FE-14 persisted OCR continuation.** The worklist now counts the latest persisted attachment OCR jobs on the current page as queued, running and failed, separate from scan-page Processing/review counts and pending PDF imports. Per-row badges and summary counts are permission-gated to `files.view`; status reads are bounded to four files and four documents per file at once. A read failure has its own retry state. No aggregate job-summary endpoint exists, so failed Studio PDF import jobs without scan rows remain unrepresented. Frontend build and manual page/search/permission checks remain pending.

**FE-14 worklist status filters (Batch 44).** Operators can filter the current worklist page to failed attachment OCR, queued/failed Studio imports, or PDFs marked for Studio. The option list follows existing `files.view` capability gates; persisted-job filters are disabled until their state query succeeds. If a selected status read is loading or fails, the worklist does not show unfiltered rows or claim there are no matches; it explains the unavailable state and exposes the existing retry. Search totals and server paging remain unchanged. Build passed; current-page, permission and failure-state acceptance remains pending. Aggregate summaries and import failures for PDFs without a scan row remain open.

### [ ] FE-15 · P2 · Optional N5 OCR quality queue

Base the queue on measurable signals such as engine error, blank OCR on a confirmed nonblank image or a reviewer flag. Open the exact source and page, preserve valid blank pages and capture a resolution. Dependency BE-05 benchmark and FE-03/04 states.

## Registry, search and physical desk

### [ ] FE-16 · P1 · Make existing registry search complete and truthful

**Observed.** `SearchPage` submits filters to `files.list`, hard-codes `pageSize: 50`, has no page control, and labels `result.total` as records shown. It ignores query errors and says filters run on browser rows even though the service does filtering. The AI toggle only changes local state and copy. Physical location is always drawn, independent of the rooms flag. Backend `FilesService.ListAsync` matches metadata plus scan OCR; standalone PDF attachment OCR is stored through a separate service.

**Change.** Add server pagination and shared, shareable query parameters with FE-17. Report actual shown range and filtered total. Expose fetch errors and retry, explain the implemented text coverage and retire the inactive AI control. Cross-link search to searchable attachment OCR when available. Match physical labels and link destinations to the enabled features. N3 optionally adds source, page, safe snippet and deep link from an authorized result.

**Pass when** a 51st result is reachable, a Hindi/English query on a standalone stored attachment finds the right record after indexing, unknown query and fetch failures have different UI, and a lower privilege user sees only approved search sources. Dependency BE-06 and FE-19.

**FE-16 implementation, commit `1884677`.** Search query/filter/page state is URL-backed, result ranges use returned totals, empty results differ from request errors, retry is available, the inert AI toggle is removed, and the UI says standalone attachment OCR is not indexed. BE-06 indexing and manual coverage remain open.

**FE-16 feature-gate continuation.** When the Rooms & Shelves feature is disabled, registry room/section/shelf filters, physical-location columns, location export fields and the rooms lookup request are now hidden/skipped. Stale location query parameters no longer silently constrain those searches, and page help text describes only currently available location data. Frontend production build passed; attachment OCR search indexing (BE-06) and role/flag profile checks remain open.

**FE-16 OCR-result clarity continuation.** Files and Search now explain that saved scan-page OCR and, in API mode, saved OCR from the newest uploaded attachment version are searchable. They disclose that legacy sidecar-only OCR can be missing and PDF bytes are not read directly. Results show an “OCR-only match” badge when the saved OCR matched and no registry detail did. The API/local behavior split and badge semantics need manual verification.

**FE-16 bounded Search page continuation (Batch 50).** Source review confirmed Search already uses the asynchronous paged `files.list` contract and a `Pagination` control, so results after the initial page are reachable. The `page` query is now restricted to positive safe integers up to 1,000,000; after a successful filtered read, an out-of-range page is replaced in the URL with the last valid page while retaining the other search filters. Page size remains bounded to the existing 10/25/50 options. A 51st-result search and stale/out-of-range bookmark checks remain manual-pending.

### [ ] FE-17 · P1 · Restore registry filters and make navigation consistent

**Observed.** `App.KeyedFilesPage` remounts on URL `q|status`; `FilesPage` initializes those values from the URL and keeps sort, other filters and pagination in component state. Browser Back can therefore lose the operator's filtered place. `FilesPage.patch` already clears page-local selection. `useBackTarget` counts path navigation types and lacks a review parent; same-path history and browser-forward need reproduction. `AppShell` scrolls to the top on each pathname. The palette declares command permissions but currently uses only the barcode feature in its command filter. Its stored search results are addressed in FE-31.

**Change.** Parse one bounded query schema for registry filters, sort and page and sync shareable state in the history. Keep selection page-local, expose errors and disable actions while an unrelated query is pending. Gate navigation entries and direct routes from the same definitions where feasible. Use only the demo's collection fallback in local mode and make HTTP counts reflect server data (BE-13B). Preserve table and mobile menus, with scroll restored for the same query when returning from a record.

**Pass when** Back from a record returns to page 3 with the same query/filter/order and Forward reopens the correct record, a network failure keeps recovery clear, and late search results cannot feed a stale bulk action. Dependencies FE-19 and FE-31.

**FE-17.1 implementation.** Registry search, status, department, record kind, file type, e-office, location, area, sort/direction, page and page size now parse from a bounded URL schema. Search edits replace the current history entry; filter, sort, and page changes create navigable history entries. Selection is scoped to the current URL query, and failed reads expose Retry while export, relocation, and selection are disabled. Command-palette registry searches preserve existing filters and reset the page. Direct-route capability parity and restoring scroll position when returning to a record remain open. Production build passed; manual checks remain pending.

**FE-17.2 presentation.** Registry pagination now labels API totals as measured and local-demo totals as an estimated demo registry size. Dashboard cards show the same source distinction; demo map coverage is based on the local sample and says so, while API coverage shows the measured shelf-assigned numerator, denominator, and UTC measurement time. Frontend production build passed; manual label and count verification remains pending.

**FE-17.3 implementation, commit `655633c`.** AppShell keeps a bounded in-memory scroll position per `/files` history key and exact query and restores it on browser Back after page content is available. Direct-route permission parity and command-palette permission filtering remain open.

**FE-17.4 implementation.** The command palette now fails closed until API caller capabilities are ready, filters commands by their declared permission and feature gates, and rechecks the selected command immediately before navigation. Local role-based behavior and search filtering are preserved. Frontend production build passed; role, capability-revocation and feature-profile checks remain manual-pending. Direct-route parity and Back/Forward plus scroll-restoration acceptance remain open.

**FE-17 sidebar permission continuation (Batch 51).** The Administration sidebar entry no longer treats `audit.fileViews` alone as sufficient to reveal the administration route; that route and its Audit tab require `audit.view`. The narrower existing route guard is unchanged. Verify representative permission combinations and direct-route denial manually.

**FE-17 review-detail parent continuation (Batch 73, code commit `a0fd853`).** The shell back target now maps a direct/reloaded `/review/:fileId` route (including an optional trailing slash) to `/review` when there is no in-app history. The review queue itself remains a root route with no parent. Regression source covers detail, trailing slash and root; frontend production build passed, but tests/browser checks were not run. Verify deep-link/reload, queue-to-detail, browser Back/Forward and shell back behavior manually. Direct-route permission parity and registry scroll restoration remain open.

**FE-17 Maps direct-route feature parity (Batch 76, code commit `781057a`).** `/files/:fileId/map` now uses the same existing Maps feature guard as `/maps`; its `files.view` guard remains inside the feature gate. This aligns direct deep links with the hidden Map tab when Maps is disabled. Frontend build passed; route/role/feature browser checks were not run. Verify maps-off direct routes never query the disabled map endpoint, maps-on viewers still require `files.view`, and normal document navigation remains available.

### [ ] FE-18 · P3 · Optional N6 saved search filters

After FE-17, allow a named filter to reopen its exact bounded query. Scope state to the account and deployment, or keep it server-side if approved. Confirm shared-terminal storage policy and test incompatible saved-filter versions.

### [ ] FE-19 · P0 · Scope query invalidation and distinguish network outcomes

**Observed.** `useQuery` combines dependencies and refresh nonce in a key but exposes previous data and error across different dependencies. The generation guard discards late responses; it cannot prevent prior data from rendering under a new selection. Each channel listener refetches on every event. `RealtimeClient.ensure` subscribes to all channels on start, shares one connection attempt, and re-subscribes on reconnect without invalidating missed data. Focus and visibility can both refetch. Several HTTP methods, including `files.get` and `files.byBarcode`, catch every failure and return null.

**Change.** First separate query identity from refresh nonce; keep stale rows only for the same identity. Preserve existing generation and unmount guards, derive loading in the hook and let known absence and intentional disabled reads stay distinct from permission and transport failures. Then use per-channel/entity subscriptions with explicit global invalidation where necessary, coalesce event bursts and re-read on reconnect. Keep the existing single-connection behavior and the refresh-loop protections. Use supported abort signals for abandoned work.

**Pass when** room, file and filter navigation never show previous-query data under new headings after an error; unrelated events leave the selected reader and draft alone; missed events recover once on reconnect; local writes still refresh. Coordinate event/entity taxonomy with BE-07B.

**FE-19.1.** `useQuery` separates the data scope from refresh requests and exposes cached rows only within that scope. Same-scope refresh failures keep existing rows. Realtime invalidation checks the query's subscribed channels. The scope and channel tests passed in the 191-test offline run. Entity-scoped events, reconnect replay and HTTP absence semantics remain open.

**FE-19.2.** File detail and barcode API lookups now treat only HTTP 404 as a missing record. Readers and scanner callers surface permission and network failures, with retry feedback where the page owns a query. A barcode miss in barcode mode stays exact. The frontend gate passed 205 tests with 30 skips including the offline-only run's live suites. Broader endpoint consistency and reconnect replay remain open.

**FE-19.3 implementation.** On an automatic SignalR reconnect, the client now restores its joined groups and then invalidates each active channel-backed query once so it can recover writes missed while disconnected. The existing notification matching remains channel-scoped. Entity-level event routing, burst coalescing and recovery after an exhausted reconnect sequence remain open; build passed and manual verification is pending.

**FE-19.4 implementation, commit `1884677`.** Query subscriptions can include entity IDs; reconnect and visibility recovery coalesce bursts before refreshing scoped queries. Exhausted-retry/new-connection recovery and live multi-user acceptance remain open.

**FE-19.5 implementation.** Entity-scoped queries retain bounded `files:<id>` and `digitization:<id>` SignalR groups and release them on unmount or query change. Reconnect restores desired groups and refreshes active queries once; wake refreshes are debounced. The attachment OCR job hook subscribes to the exact document resource. A fresh connection during a wake now counts as the recovery notification so it does not trigger a duplicate refresh. The code from the prior build did not include this final deduplication change; it will be covered by the next frontend build. Entity isolation and reconnect/wake behavior remain manual-pending.

**FE-19.6 implementation (Batch 36).** HTTP receipt lookup now maps only `404` to known absence and propagates authentication, permission, server and transport failures into the query error state. The physical return desk distinguishes a resolved missing receipt from loading. Focused regression test source was added but not executed; collection and route behavior remain manual-pending.

**FE-19 query-scope continuation (Batch 39).** File detail and review file/scan/PDF subscriptions now release their previous entity group when the file ID changes. Return receipt lists and selected receipts in both return surfaces subscribe to issue invalidations so writes on another desk refresh the open data. Existing `useQuery` request-key handling owns stale-response cleanup. Frontend production build passed; account switching, rapid file navigation and cross-desk receipt updates remain manual-pending.

**FE-19 fresh-connection recovery continuation (Batch 56).** When SignalR closes after exhausting retries, the client now clears any pending group-sync promise tied to that connection. A later fresh connection therefore waits for its own desired entity groups to be rejoined before notifying active query listeners, avoiding recovery against a stale sync promise. Reconnect/wake deduplication and entity isolation remain manual-pending.

**FE-19 group-restore failure continuation (Batch 74, code commit `c657b80`).** Reconnect recovery now distinguishes successful desired-group restoration from a swallowed Subscribe failure, retries a failed group synchronization up to three times with short backoff, and notifies active queries to refetch only after group restoration succeeds. This prevents refreshes from claiming recovered state before the client has rejoined protected event groups. Frontend build passed; no regression source or browser checks were run because the realtime connection has no fake-connection seam. Manually test transient/persistent Subscribe failures on automatic and fresh reconnect, one invalidation after eventual success, and existing event-burst/wake deduplication. Cross-node/live permission acceptance remains open.

**FE-19 employee lookup absence/error continuation (Batch 76, code commit `781057a`).** The employee HTTP lookup now returns `null` only for HTTP 404; authentication, permission, server and transport failures propagate to the owning edit flow, which shows the request error and disables duplicate Save while pending. Regression source covers 404, 401/403/500 and network rejection but was not run. Frontend build passed; verify the page distinguishes missing employees from service errors and that retry remains possible after failure.

**FE-19 barcode payload error continuation (Batch 57).** The HTTP barcode payload adapter now treats only HTTP 404 as a missing payload and propagates permission, server and transport failures. The Barcode centre reports payload loading and retryable errors, distinguishes a missing payload from no target selection, and keeps preview/print actions unavailable until a valid payload is loaded. Frontend production build passed; the API failure/retry states and missing-target behavior remain manual-pending.

**FE-19 exhausted-reconnect recovery (Batch 101, code commit `9eb4b1d`).** After SignalR exhausts automatic reconnect, a fresh connection is retried with single-flight exponential backoff from 1 to 30 seconds while a valid access token and active consumers/groups remain; the browser `online` event can accelerate a pending retry. Retries stop on token change/sign-out, reset/disconnect or final consumer/group release. Token and connection-generation guards prevent a stale start or delayed group invocation from becoming the active connection or marking stale groups joined. If the connection returns but group subscription fails, the same connection retries group restoration with capped backoff; query listeners are invalidated exactly once only after the current capped subscription set is restored. The existing client limit remains 31 groups; overflow beyond the cap is not addressed by this slice. Independent Luna high review found no blocker. Frontend `pnpm build` passed (5,285 modules; existing SignalR annotation and empty `pretext` warnings). No tests, browser or live SignalR checks were run. The group-restore retry continues at a capped 30-second interval while the live connection and consumers persist; transient/persistent failure, online acceleration and sign-out/unmount behavior remain manual-pending in Batch 101.


### [ ] FE-20 · P0/P1 · Resolve the exact physical file and show return/custody scope

**P0 observed.** `IssueReturnDeskPage.IssueSection.addScan` tries exact barcode lookup and falls back to the first result of a fuzzy registry search with page size 1. A failed lookup can add a different available file, and rapid async scans check the cart from a captured render. The HTTP barcode lookup currently translates every failure into null.

**P0 change.** Keep scans on the exact identity path and expose lookup failure. Use a deliberate selection for manual search. Suppress duplicate IDs at the point cart state changes. Show exact file/borrower/terms before issue and propagate server conflicts without an implied success. Preserve already implemented multiple-file issue and partial return.

**P1 observed.** The return picklist reads up to 100 open receipts by borrower, though the main log already has pagination. `CustodyPage` requests 50 rows with no paging and exports that slice generically as “custody register.” `MovementPage` requests 10,000 events, then pages and computes counts from the capped response; `ReadService.MovementsAsync` clamps the server response at 1,000. **P1 change.** Provide exact receipt selection, server paging or explicit latest-event scope, clear return counts and audit outcome, and current page/export extent. Preserve custody intake, counted quantity, partial handovers and sign-off.

**Optional N10.** [PRD §12.6](PRD.md) identifies a physical file that cannot be located. The registry can filter `Missing` but the existing service/controller has no dedicated missing/found transition. If approved, add a Record Room-enabled action for reason, last known holder/location and confirmation of recovery, using a scan where enabled and a manual identifier otherwise. Require an audit trail and establish the interaction with an open issue. Dependency BE-08C. Use separate wording for unavailable digital content.

**Pass when** a mistyped or ambiguous scan adds nothing, a valid scan adds once, simultaneous issues surface a conflict, a receipt past the first 100 can be found exactly, partial and final return preserve the remaining lines, and paging and export say precisely what is included. Dependencies FE-19 and BE-08/08B.
**FE-20 implementation.** Issue scans now use exact barcode lookup only; a miss stays out of the cart and tells staff to use deliberate registry search selection. Scanner requests are serialized and cart insertion deduplicates by file ID inside the state update. The return desk pages the server's open-receipt results and shows the full matching receipt count. Custody uses server paging and labels CSV export as the displayed page. The movement log requests its existing mode-specific maximum (1,000 API events or 300 demo events), states that its counts and pages cover only that returned window, and no longer requests an unachievable 10,000 rows. Production build passed; manual verification remains pending under the current no-browser policy. No optional N10 changes were made.

**FE-20 receipt picker continuation (Batch 38).** The return picker now requests 50 open receipts per server page, resets to page 1 when the borrower search changes, and uses the shared pagination control with boundary states. Receipt and outstanding-file counts explicitly apply to the visible page. Receipt coverage beyond the first 100 and return submission remain manual-pending.

**FE-20 exact file-number fallback (Batch 74, code commit `c657b80`).** When barcode feature lookup is unavailable, the issue scanner no longer adds the first fuzzy registry search result. It now adds only one exact case-insensitive file-number match; no exact match or duplicate historical matches leave the cart unchanged and direct staff to deliberate search selection. Exact barcode lookup remains the path when barcode mode is enabled. Frontend build passed and pure helper regression source was added but not executed. Verify near-prefix numbers, duplicate historical aliases, an unavailable number, scanner mode with barcode enabled/disabled and no unintended cart mutation. Server barcode path, receipt/custody behavior and manual acceptance remain open.

**FE-20 async cart deduplication continuation (Batch 75, code commit `ceb5500`).** The issue cart now keeps an immediate ref-backed snapshot for add/remove/reset operations. Concurrent barcode/file-number lookups and manual search selection check the current cart at commit time, so two unresolved requests for the same file cannot both append from the same stale render. Build passed; no runtime/browser checks were run. Trigger parallel scan/manual selection of one file and confirm it appears once; remove/reset during pending lookup and confirm no stale duplicate returns. SQL competing issue conflicts remain separately open under BE-08.

**FE-20 movement-history paging (Batch 77).** Movement history now requests a filtered server page and measured matching/collection totals instead of slicing a 1,000-row API/300-row demo window in the browser. API and local adapters use a 100-row maximum, newest-first timestamp plus stable ID ordering, and normalize out-of-range pages. The page count reflects the full filtered result, while the “Events today” card explicitly describes its current-page scope; overdue receipts remain an independent query. Existing array helpers and file-specific history remain compatible. Regression source was added but not run. Verify large histories beyond 1,000 events, kind/search/page changes, maximum and past-last-page bounds, same-timestamp ordering, local/API parity, the current-page today label, and overdue receipts. Build passed; browser/API/SQL checks remain pending.

### [ ] FE-21 · P1 · Scale location and barcode pickers and keep feature states coherent

**Observed.** `NewFilePage` fetches up to 200 registry rows to suggest the next barcode and walks the rooms→sections→units→shelves tree up front; `FilesService` has a server-side next barcode resolver. `RoomDetailPage` uses the first 200 files to calculate the displayed shelf contents. `files.byShelf` also takes the first 200, and `admin/LocationsPage` makes a request per shelf to count occupants. `BarcodesPage` offers only the first 200 file targets and shows queue action even without its print permission. `FileDetailPage` has a flag-gated tab link for Maps but the raw `/map` route falls through to Document when disabled. Other disabled entry paths should be checked with FE-31.

**Change.** Use the server-issued identifier and align the file-number workflow when barcodes are turned off (BE-13C). Then load the location branch lazily or by a bounded search endpoint. Use real occupancy totals independent of file preview slices, and reuse searchable record selection for barcode printing. Keep hierarchical active/inactive checks in the adapter/API. Align queue action, area/shelf label and map upload availability with permission and flags.

**Pass when** a file that sorts after 200 is printable and locatable, occupancy totals account for all rows, a disabled or full shelf presents the server explanation, barcode-off hides identifier-specific UI, maps off has a consistent direct-route result, and an HTTP DMS-only startup avoids location errors. Dependencies backend location/search contracts and FE-31.

**FE-21 implementation, commit `1884677`.** New File reads the existing nested location hierarchy once instead of issuing per-branch fan-out; room detail and barcode targets use shelf-scoped/searchable file reads; location counts no longer issue one capped file request per shelf; queue and direct location routes observe permissions/feature gates. Remaining: no lazy hierarchy endpoint, generated file-number flow is not fully reconciled with identifier-off mode, and full large-registry occupancy/feature-flag acceptance is pending.

**FE-21 barcode permission continuation.** Users without `barcodes.print` retain label preview, receive a clear explanation that printing is restricted, and no longer see print-sheet, queue, queue-history, or Mark printed actions. The direct route's shared feature gate still redirects to `/files` when barcode functionality is globally off; feature-off guidance, searchable targets beyond the existing endpoint scope, generated identifier-off workflow and large-registry occupancy remain open.

**FE-21 barcode search empty-state continuation.** The barcode file target picker already uses server search and pagination, so records beyond the initial page remain reachable. It now explains zero matches, no available file targets, loading and failed lookup states; the selector is disabled while loading, failed or empty. Production build and feature/role acceptance are pending in the next batch.

**FE-21 Maps-disabled direct-route continuation (Batch 49).** A direct `/files/:fileId/map` visit now retains the file header/context and shows an explicit Maps-unavailable state with an Open document action when Maps is disabled. `files.view` remains required and navigation links stay hidden while the feature is off. Maps-on/off direct-route and permission checks remain manual-pending.

**FE-21 identifier-off New File continuation (Batch 50).** New File no longer manufactures `RF-0000000000` as a barcode preview fallback. It only builds a barcode preview payload when barcode support is enabled and the entered identifier is nonblank; identifier-off creation sends the empty field and uses the existing API/local identifier allocation behavior. Barcode-enabled and identifier-off creation acceptance remains pending.

## Admin, reporting and shared UI

### [ ] FE-22 · P2 · Make existing settings, import and audit outcomes actionable

**Observed.** `OcrEngineCard` exposes the selected engine and a note; server/local adapters support Tesseract and PaddleOCR. `BulkImportPage` can validate and commit via its guarded direct route, intentionally hidden from general navigation. It lacks pending guards on validation and commit. `AuditPage` exposes groups and search but limits some reads to 300 without paging; the API separately bounds login records.

**Change.** Show configuration separately from installed/ready health where the API reports it, and state how a new engine affects future OCR actions. Protect Validate and Commit against repeat clicks, keep exact staged-job identity at commit and show committed, rejected and retriable row counts. Keep audit rows filterable and say when the date, actor or returned-event scope is bounded. N7 optionally adds authorized cross-record operations after durable backend job/read/recovery work.

**Pass when** an unavailable engine shows what staff can do, double-clicking Validate/Commit cannot create duplicates, a partial import result identifies affected rows, and audit supports older rows with the intended role. Dependencies FE-31 and BE-05/10/15/17.

**FE-22.1 implementation.** The audit page now identifies when a list reaches its existing result cap (300 audit/file-view rows, 500 API login rows or 250 local-demo login rows), states that CSV exports include only those returned rows, and tells staff how to narrow the query. The API login notice also states its one-year retention window. Paging and older-row retrieval still require a backend contract; Validate/Commit guards and engine availability details remain open.

**FE-22.2 implementation.** Bulk import now locks duplicate Validate/Commit actions, reports transport and query failures with retry/recovery guidance, and surfaces accepted, rejected and duplicate counts alongside the existing per-row details. The current contract exposes no retriable-row count, so none is inferred. OCR settings show enabled/available/languages separately from the selected engine, respect the deployment's settings-editable flag, explain that engine changes affect future actions, and provide a settings reload action after read failures. Build passed; manual verification remains pending.

### [ ] FE-23 · P1 · Render first report results and make CSV scope explicit

**Observed.** `ReportsPage.build` calls `setActive(key)`, awaits the service, then compares the result against the previous render's captured `active`. A first or new tab request is cached without being rendered; clicking it again goes through the cached branch. A failure leaves the “active with no result” skeleton condition true. The export promise has no local catch or busy state. Some live reports cap at 5,000 rows. `lib/csv.ts` quotes delimiters but does not guard formula-like spreadsheet values used by registry, custody and import exports.

**Change.** Derive report results and loading from the active report/query with a generation guard via the shared read path. Give initial, retryable failed, empty and stale states independent of loaded rows. Export only the chosen authorized scope, show busy/error and specify whether the rows are loaded, filtered or capped. Add a single export-boundary safeguard for formula-like text, preserving legitimate numbers and Hindi text. Configure the display timezone consistently for report and movement timestamps.

**Pass when** the first tab loads on its own, each new tab renders on first activation, switching quickly keeps rows titled correctly, failed load/export shows a recovery action, and 5,001 matching records and formula-like CSV fields report safely and accurately. Dependencies FE-19 and BE-15B.

**FE-23.1.** The report tab uses its selected key for query loading, results, and retry. Chromium verified that both initial and newly selected reports render on the first visit, that a delayed response cannot replace another tab, and that retry recovers after a synthetic 503. Export now handles a rejected request and indicates when work is in progress. CSV scope, server limits and spreadsheet field handling remain open.

**FE-23 CSV source review.** The shared `src/lib/csv.ts` export boundary already prefixes spreadsheet formula-like string values (including leading whitespace/control characters or BOM followed by `=`, `+`, `-` or `@`) while preserving numeric values and normal CSV quoting. Source coverage exists; Excel/LibreOffice import behavior remains manual-pending. Report scope, server limits, and HTTP export parity remain open.

**FE-23.2.** The shared CSV cell formatter now neutralizes formula-like string values, including leading control/whitespace before `=`, `+`, `-`, or `@`, while keeping numeric values numeric and preserving normal quoting/Hindi text. Reports distinguish returned result rows from the 12-row display page, identify the latest 5,000-row cap for API movement/login history, and display generation timestamps in UTC because no display timezone is configured. The HTTP report-export adapter remains missing, and the local export helper is still used in API mode; export source/authorization parity and server paging remain open. Production build passed; manual checks remain pending.

**FE-23 HTTP export continuation (Batch 49).** Report CSV export now calls the shared `ReportsApi.exportCsv` contract. API mode uses the authorized bounded export endpoint; local mode keeps its guarded export and audit entry. The UI reports returned/truncated scope without claiming unavailable counts. The API CORS policy exposes `Content-Disposition` and the `X-Report-*` count/truncation headers so an allowed browser origin can read the filename and bounded-scope metadata. Manual authorization, CSV formula and cross-origin header acceptance remains pending.

### [ ] FE-24 · P2 · Close accessible keyboard and narrow-screen gaps in the shared shell

**Observed.** `Modal` already traps and restores focus, and `usePageKeys` ignores text fields, menus and open modal dialogs. `Sidebar` renders an off-canvas drawer using a transform; check closed-mobile tab stops and focus management. `ReviewPage` desktop row uses an onClick handler and the visible Review action is a span. The Studio grid uses clickable divs and drag-only reorder. `PageTransition` uses Motion without a local reduced-motion decision. Narrow document overlays and action reachability are checked in FE-02/10.

**Change.** Make the desktop review action a real link and give Studio page open/move equivalent keyboard and touch actions. Verify focus entering and leaving the mobile menu, modal stacks and row menus, busy-dialog close, aria labels, reduced motion and sufficient contrast. Fix shared primitives before adding local overrides. Use a status announcement that surfaces major OCR transitions without announcing every internal poll.

**Pass when** a keyboard-only user can open Review and Studio, select/reorder a page and return focus after dialogs. Check 200% zoom, 390px width, screen-reader cues and light/dark contrast. Dependencies FE-02/04/10.

**FE-24.1 · Shared shell implemented.** The mobile navigation drawer is hidden from keyboard navigation while closed; when opened it receives focus, traps Tab, closes on Escape, and restores focus to its trigger. Resizing to the desktop breakpoint closes the drawer and returns focus to the persistent sidebar if the mobile trigger is no longer visible. Both mobile entry points expose expanded state and a control relationship. The data-source badge now announces Demo data, API down or Live API, including the healthy API state. Shared page transitions honor `prefers-reduced-motion`. See the FE-24.1 manual checklist in `docs/MANUAL-TEST-PLAN.md`. Studio page open/reorder controls, review-page action semantics, modal-stack edge cases and visual contrast/zoom verification remain open; FE-24 stays unchecked.

**FE-24.2 · Studio and review actions.** Studio card open controls remain real focusable buttons; reorder mode now explicitly advertises Earlier/Later controls, gives them 44px minimum touch targets and page-specific accessible names, and announces the resulting position. Review queue rows no longer use click-only navigation; desktop and mobile expose descriptive Review/View links, with View wording for read-only users. Build passed; manual checks remain pending.

**FE-24.3 implementation, commit `9d7c836`.** When a mobile navigation drawer is open and the viewport crosses the 1024px desktop breakpoint, the drawer closes. Cleanup returns focus to the opener if visible, otherwise to the persistent sidebar. Screen-reader, breakpoint and keyboard acceptance remain pending.

### [ ] FE-25 · P2 · Optional N8 archival handover

Once deliverable and archive requirements are confirmed, show validator evidence, checksum/manifest and approved handover with immutable source lineage. Exercise missing output, failed validation and role-restricted access. Requires owner agreement on standard, retention and licensed dependencies.

### [ ] FE-26 · P3 · Optional N9 Hindi and English interface

Introduce a message catalog for interface labels and statuses, an approved language preference, and Hindi font/date/number support. Preserve recorded metadata and OCR text verbatim. Test mixed scripts in buttons, tables, validation and keyboard flows.

### [ ] FE-27 · P2 · Align route and test documentation with the branch

**Observed.** Root README still lists `/digitization/:batchId` and `/admin/media`, which have no route, and points to absent `docs/TODO.md` and `docs/LEGACY-GAP-REPORT.md`. The reference-only legacy PHP directory is absent from this checkout. `AGENTS.md` mentions 19 live frontend contract assertions; the current suite defines 24 tests. `App.tsx` comments describe an eager dashboard but the route is disabled intentionally.

**Change.** Fix setup, routes, test counts, feature names and document links alongside their owning changes. Keep intentional routes hidden and inspect stale imports before removing unused variants. Add the existing format check to frontend CI and give live contract validation a distinct outcome. Preserve the reference-only PHP workflow and consult it when it becomes available for parity questions.

**Pass when** a new maintainer can find the actual DMS and physical routes, run checks in repository order and distinguish offline success from live verification. Do not count skipped cases as pass.

### [ ] FE-30 · P1 · Report the real support inquiry scope

**Observed.** `SupportPage` says inquiries stay in the browser and labels an inquiry list “Submitted in this session.” In HTTP mode `httpInquiriesService` reads/writes `/api/inquiries`; `DirectoryController.InquiriesController.List` returns the general inquiry collection for an authenticated user when enabled. The form has no in-flight submission guard and the query error gets rendered as an empty list.

**Change.** Correct persistence/visibility wording for both modes and agree who should see the list with the backend. Propagate denied/failed reads separately from empty, lock the submit while in flight, and let a failed submission retain fields. Existing support controls are the scope. An admin contact or inquiry panel requires explicit approval under repository instructions.

**Pass when** a valid HTTP submission is shown as server-stored, low-privilege users see only the agreed scope, a failed request preserves the form and a repeat click creates one submission.

**FE-30.1 implementation.** Support now labels API submissions as server-stored and states that the current endpoint exposes the general inquiry list to authenticated users; local mode identifies the local demo dataset. Submission is locked while pending, rejected or thrown failures retain the form, and list failures show an explicit retry instead of looking empty. The current backend controller uses `[Authorize]` without a narrower permission, so final role-scope acceptance still requires product/backend agreement and manual verification.

### [ ] FE-31 · P0 · Refresh capabilities, preserve protected deep links and scope browser recents

**Observed.** `useSession` and `RequirePermission` subscribe to session/local rows but do not subscribe to `permissionsStore`. The HTTP adapter fetches the full permissions matrix after sign-in, persists it, and ignores failure. The API requires `users.view` for that endpoint; `/api/auth/me` already returns caller capabilities and the frontend does not read them. `RequireFeature` can redirect before the HTTP runtime flags load, using persisted/build defaults. `RequireAuth` stores only `location.pathname` for return after login, losing document version, page, Studio source and other query state. `CommandPalette` ignores most of its declared permission/feature metadata and `recent.ts` persists file subjects and search terms in unscoped browser keys. Sign-out clears session and token but those keys remain. The sign-in form presents demo accounts in both adapter modes.

**Change.** Use authenticated caller capability snapshots for general UX and reserve the editable matrix for its admin route. Make guards react to capability and flag readiness, changes and revocation with a predictable pending/denied result. Preserve in-app pathname, query and hash across login. Apply the same permission and feature visibility to palette/sidebar/mobile/route actions and verify their actual server counterparts. Scope recents to the authorized account/deployment and clear them on session change according to shared-terminal policy. Keep demo fill and credentials available only on an explicitly designated demo deployment.

**Pass when** a signed-out `/files/<id>/ocr?v=document%3A5&p=2` link survives login, a legitimately enabled feature deep link survives slow boot configuration, and a role revocation removes the action with the API independently denying the operation. After sign-out the next account cannot see the previous account's subject or query in the palette. Check demo and production sign-in configurations. Dependencies FE-17/19 and BE-07/07B/16A.

**FE-31.1.** The route guards preserve a protected path, query and fragment through login. The login route validates that the destination is internal before navigating. Capability readiness, revocation and account-scoped recents remain open.

**FE-31.3 route capture continuation.** Both authentication and permission guards now capture the full pathname, query and hash through the shared bounded local-path validator before sending the user to login. Reader links retain source/version/page context across sign-in. Feature/capability readiness, live revocation and cross-account history acceptance remain open.

**FE-31.2.** Recent file history now uses an account and API/local profile scope, and palette commands follow their declared feature and permission gates. Offline account isolation and command filtering tests pass. Caller-capability loading and live revocation handling remain open.

**FE-31 navigation and Studio continuation (Batch 38).** The Movement log subnav now follows the same issue-or-return permission as the route, sidebar and palette. Studio treats Approved/Active pages as immutable in its controls and handlers, preserves read-only preview/OCR/compare/download, and explains the admin replacement path; reset/replacement copy preserves protected pages for non-admins. Production build passed; role/feature revocation and visual acceptance remain open.

### [ ] FE-32 · P2 · Optional N11 correct core metadata with an audit trail

**Observed.** `FilesApi` and `FilesController` support placement and an e-office reference edit. A registered subject typo or incorrect imported department lacks a general metadata update path.

**Change if approved.** Expose a small permission-gated edit of subject, description and the agreed controlled department field. Preserve file number, registry identifier, source and derivative attachments, receipts and history. Carry the record revision, show a conflict and retain the operator draft, record before/after under audit and invalidate affected search queries.

**Pass when** a corrected record is reachable via the same ID and attachments, an old search term follows the configured index semantics, two editors cannot overwrite one another, and unauthorized callers cannot edit. Dependency BE-10B.

## Acceptance and validation

| Release path | Required verification |
| --- | --- |
| Reader recovery | Real stored PDF in dev StrictMode and production. Open routes, advance pages, select another version and leave normally at desktop and narrow sizes. FE-29 |
| OCR workflow | Stored PDF and Studio page, correct original/processed revision, durable queue/progress/partial/fail/complete, refreshed saved text, blank manual correction survives, repeat and reconnect. FE-02–06 |
| Registry and Studio | Create once, attachment partial retry, process PDF, preview actual raster, reorder, two-desk update, explicit replace, build/review and read accepted version. FE-07/10–13/28 |
| Search and worklist | Hindi/English standalone attachment and mixed-engine text, 51+ results, pending/failed imports, read-only and feature-disabled roles. FE-14/16/17/19/31 |
| Physical and operations | Exact scan, competing issues, partial receipt, custody counts, larger room/print lists, failed report, safe CSV and import retry. FE-20–23 |
| UI access | Keyboard-only Review/Studio, focus and responsive behavior, clear retry/error, slow config and exact protected deep link. FE-24/30/31 |

### Frontend checks

Node 22.23.2 and pnpm 10.15.0. Ran `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` in repository order. All commands exited successfully. Vitest reported 187 passed and 30 skipped across 17 test files. Skips were 24 live contract cases and four realtime cases at the unavailable default API address, plus two browser-storage-dependent feature cases. Vite emitted non-blocking SignalR pure annotation and empty `pretext` chunk warnings. These results validate the non-browser baseline.

### Browser and API checks

Chrome 158.0.8127.89 against the isolated LocalDB-backed API and a three-page stored PDF. Production reader opened page 1 and lost the React root on Next at 1280×720 and 390×844. Development StrictMode lost the root while opening the stored version on `/preview` and `/ocr`. A browser control confirmed a Promise return from native `scrollTo`; a temporary browser-only discard-return control let the development reader render. Production rerun returned HTTP 200 with `data: true` and a toast, then re-enabled the action without progress. The rerun button was below the initial narrow viewport at y=1000px (desktop y=419px). Studio showed three black thumbnails; the imported PNGs themselves were black while the source PDF page rendered. See FE-29, FE-03 and FE-10 for reproducible implications.

With the same Chrome build, selecting **OCR text** in the Studio lightbox rendered the panel in the DOM at 390px while keeping it hidden. The panel was visible at desktop width. In Reports, the first **File registry** selection left the table absent after the request. Selecting it again displayed the cached rows. See FE-10 and FE-23.

The live TypeScript suites passed all 28 tests (24 adapter contract and 4 realtime) with the relevant feature groups enabled. The seeded DMS-only profile passed 19 and failed 9 on disabled physical and barcode flows. The browser walkthrough used one installed Chrome version and a synthetic file. Cross-browser, production-load and concurrency acceptance remain in the implementation cards.

### Source coverage

Reviewed routed DMS and Studio components, shared async service and permission behavior, review, registry/search, digitization/custody, physical desk, room and barcode flows, settings/admin, report and support pages, targeted API seams, tests and CI. Parity against PHP remains unverified because the legacy code and schema are absent from this checkout. No application code was changed. Items that describe behavior under load, user concurrency or a larger dataset include acceptance checks for later implementation.

## 9. Build-only implementation checkpoint (2026-12-05)

These implementation slices were reviewed on `v2c`, build-checked, committed and pushed. Manual/browser and automated acceptance checks remain pending until all 53 owner-approved tasks are implemented. Use the commit-matched cases in [MANUAL-TEST-PLAN.md](MANUAL-TEST-PLAN.md); no tests or browser checks were run for these commits.

### FE-03 attachment OCR reconnect and state recovery — commit `8c242345f075bcd7f29c795891d9f2cd89aaba03`

- The OCR hook rejoins the digitization feed, refreshes the selected attachment's persisted job on completion/reconnect, polls active runs, scopes errors and submission locks to the source, and distinguishes the initial status-loading state from “no job”.
- Frontend production build passed. Reconnect/reload/source-switch and final text refresh checks remain manual. Deterministic local attachment jobs remain outside the current adapter contract.

### FE-22 import recovery and commit idempotency — commit `8c242345f075bcd7f29c795891d9f2cd89aaba03`

- Bulk import job selection is encoded as `?job=`, missing links show an unavailable state, and Validate/Commit requests are synchronously locked with form controls. After every commit result, the page waits for an authoritative status read before allowing retry; a failed read keeps commit disabled until explicit status retry. HTTP 404 is distinguished from transport/API errors.
- Frontend production build passed. Lost-response, double-submit, 404 and status-read failure cases remain manual.

### FE-24 shared review, modal and touch accessibility — commit `8c242345f075bcd7f29c795891d9f2cd89aaba03`

- Review table/card breakpoint moved to extra-large widths; review controls and Studio selection actions have 44px targets and clearer names. The page zoom and reject flows now use the shared modal stack and focus management.
- Frontend production build passed. Keyboard, focus, nested modal, 200% zoom and real narrow-screen behavior remain manual; visual acceptance has not been claimed.

### FE-27 route and maintainer documentation — commit `8c242345f075bcd7f29c795891d9f2cd89aaba03`

- README/spec links and route lists were aligned with `App.tsx`; stale route references and test counts were corrected. CI now includes `pnpm format:check`, and documentation distinguishes offline skipped live contract scenarios from actual API execution.
- Frontend production build passed. Link/route comparison and GitHub workflow behavior remain manual; FE-27 remains acceptance-pending.

### FE-31 live capability/session guards — commit `8c242345f075bcd7f29c795891d9f2cd89aaba03`

- HTTP caller permissions come from login responses and `/api/auth/me`, with periodic/focus refresh and fail-closed error/retry UI. Direct routes, sidebar, mobile tabs and palette now apply permission/feature gates. Browser recents are scoped to account and API/local profile and cleared on account/session changes. Demo credentials display only in local mode.
- Frontend production build passed. Role/revocation/error, direct API authorization and account-switch browser cases remain manual. API authorization remains the security boundary; these client guards are UX only.

**FE-31 route/palette follow-up, commit `f40ccb9`.** `/movement` accepts either issue or return permission, `RequirePermission` supports an any-of guard, and palette visibility now follows route capabilities for Create a file, Barcodes and Locations designer. Deep-link return validation was already present. Frontend production build passed; role/feature combinations remain manual-pending.


## 2026-12-05 build-only implementation batch — `1884677de645be3982a557b6a2cf0821014e1278`

**Commit:** `fix(frontend): improve scan studio and operator workflows`  
**Build:** `pnpm build` passed after correcting the integrated frontend errors. No tests, lint, formatting, API harness, or browser checks were run. The recurring upstream SignalR annotation and empty `pretext` chunk notices remain non-fatal.

Implemented slices in this commit:

- **FE-05:** Attachment and scan OCR editors protect dirty text across close/navigation, preserve deliberate blanks, keep recoverable drafts scoped to user/profile/file/page, and reject stale revisions with a visible conflict and copy/rebase recovery. Local OCR re-runs now preserve manual and non-empty legacy text.
- **FE-12:** Studio loads previews on demand with a bounded queue/cache, detects stale preview and order revisions, and preserves a dirty order for conflict resolution.
- **FE-13:** Review selections remain bound to eligible page identities/versions; newly eligible pages are not silently selected.
- **FE-14:** Worklist and Review use bounded page endpoints, URL-backed paging/search, truthful page totals, and scoped review detail reads. Persisted OCR job summaries are still not aggregated.
- **FE-16:** Search state is shareable in the URL, has truthful pagination and distinct error/empty states, and no longer presents an inert AI-search toggle. Attachment indexing remains open.
- **FE-19:** Realtime invalidation supports entity-scoped subscriptions, coalesces bursts/visibility refreshes, and refreshes channel-backed queries after a recovered connection.
- **FE-21:** Location and barcode flows reduce hierarchy fan-out and use paged/scoped file reads and feature gates. The API still has no dedicated lazy hierarchy endpoint.
- **FE-28:** Studio reset snapshots the page scope, stops on failed/ambiguous removal, reloads authoritative state, protects approved pages for non-admins, and clears draft metadata only after the workspace is confirmed empty.

### Manual checks for this commit

1. Edit attachment and scan OCR, navigate away, then choose keep, recover, discard, and save; verify deliberate blank text stays blank after reload.
2. Open the same scan correction on two desks, save on one, then save on the other; verify conflict text/source revisions appear and the unsaved draft remains recoverable. Change the source during editing and repeat.
3. Re-run OCR on a manually corrected page and a legacy page with non-empty text; verify the original text is preserved and the job reports it as skipped.
4. In Studio, open a large workspace and scroll to a distant page; verify previews load on demand. Rotate/revert a page and verify stale preview URLs are not displayed. Change order during a background refresh and verify Save is blocked until conflict resolution.
5. Reset a mixed workspace as Admin and as a non-admin with approved pages. Simulate one removal failing or timing out and verify reset stops, reloads state, and preserves draft metadata if pages remain. Confirm attachments and stored PDF versions are unchanged.
6. Select review pages, then add/change eligible pages on another desk; verify only the explicit current selection is submitted.
7. Page through Worklist and Review, share/reload URL query state, use retry, and confirm totals and loading/empty/error messages are accurate. Confirm OCR job states are not mislabeled as page/import states.
8. Search with filters and page > 1, verify Back/refresh retain the query and correct total/range. Verify the AI-search control is absent and standalone attachment text is still not claimed as indexed.
9. Trigger a realtime burst and a reconnect after a missed update; confirm scoped refreshes occur without discarding drafts. Navigate as roles with different feature grants and verify denied routes fail closed.
10. Inspect Room, New File, Barcode, Location and Scan routes with a large registry fixture; confirm they use bounded/scoped reads, preserve feature gates, and show helpful empty/error results.

**Status:** Build-pass implementation slices only. Manual acceptance remains open. Keep FE-05/12/13/14/16/19/21/28 partial where report dependencies or backend seams remain open; do not mark full gap closure based on compilation.

## 2026-12-05 build-only implementation checkpoint — batch 17

- FE-07 commit `b3fad3f`: do not silently default to rejected/pending-only versions; require explicit source selection while preserving approved defaults and qualified bookmarks.
- FE-10 commit `4ffaadf`: clarify Studio page source, composition position and review state; make OCR/compare usable in narrow layouts.
- BE-13 frontend slice commit `a83d60d`: bulk history UI and adapters consume bounded paged summaries while opening full details on demand.
- `pnpm build` passed (5,274 modules). No tests, lint, format, or browser checks were run. Manual role, layout, screenshot, source-selection and paging checks are listed in `MANUAL-TEST-PLAN.md`.

## Build-only implementation checkpoint — Batch 79 (2026-12-08)

**FE-04 Studio OCR source selection and status binding — code commits `67aa52c` and `1847b40`.** The Studio OCR inspector now offers an accessible Original/Processed selector when both scan sources exist, remembers the choice for the current scan source revision, and defaults to Processed when available. Latest-job lookup, queueing, polling and status notices are bound to the selected scan ID, revision and variant. Returned job identity is checked before it can change the visible status, preventing an in-flight prior-variant response from being relabeled after a source switch. Helper copy and `aria-describedby` explain that the selected image controls rerun input while saved OCR text is shared for the scan page. Regression sources cover notice scoping and mismatched job identity; none were run. Frontend build passed. Manual checks remain required for switching variants during active/terminal jobs, persistence after closing/reopening the lightbox, responsive/keyboard access and text revision refresh.

**FE-21 shelf summary — code commit `67aa52c`.** Scan-by-shelf now requests an aggregate count/minimum/maximum position summary rather than deriving a position range from the HTTP adapter's first 200 file rows. A permission-gated API endpoint and matching async HTTP/local service contract return the same empty-shelf shape; the existing `byShelf` array method remains compatible. Regression source includes a 250-row local fixture, not executed. Frontend and API builds passed. Manually verify empty and large shelves, exact totals/range, feature/API authorization, local/API parity and SQL query shape.

Manual acceptance remains pending. Optional features N1–N11 remain deferred. This checkpoint is build-verified only; no tests, database/API runtime, SQL harness, browser, screenshots, lint or format checks were run.

## Build-only implementation checkpoint — Batch 80 (2026-12-08)

**FE-14 import-only Worklist status — code commit `ac77ec2`.** The paged digitization progress query now includes files with durable Studio PDF import jobs even if they have no scan rows. It selects only the latest job per attachment using `RequestedAt` plus a stable ID tie-break, counts Requested/Queued/Running/Failed/Completed separately, and uses finished/start/request time for last-activity ordering. Search, stable paging, scan states and the legacy `ImportToStudio` count remain distinct. Counts are hidden unless the caller has `files.view`; local mode returns zero durable-job counts and retains its unsupported-tracking message. The frontend removed per-file import job fan-out, uses the bounded progress response, shows each state, and refreshes the page while a job is active. A focused API regression source covers a failed import-only record with zero pages; it was compiled but not run. Build passed. Manual SQL/HTTP and permission acceptance remains open; status filters apply to the current page as the UI states.

**FE-10 Studio OCR layout — code commit `ac77ec2`.** With the OCR inspector open, Studio places the page preview and independently scrolling inspector beside each other from the `lg` breakpoint. At smaller widths the existing stacked layout remains. Inspector height/width are bounded at tablet/desktop sizes; the existing 1536px composition rail and direct page selector remain. No browser or screenshot check was run. Capture light/dark at 1280×720, 1024, 768 and 390 widths, with OCR open; verify preview scale, inspector scroll, sticky actions/status, focus and long text/filename wrapping.

Manual acceptance remains pending. Optional features remain deferred. No tests, SQL/API runtime, browser/screenshots, lint or format checks were run.

## Build-only implementation checkpoint — Batch 81 (2026-12-08)

**FE-02 reader context identity — code commit `17464aa`.** The shared reader context now identifies the registry record above the selected source location. Workspace OCR adds the exact scan ID, scan version and sheet number so operators can distinguish individual scans. Existing Document/Full page/Page text URLs, query keys, navigation and permissions are unchanged. Frontend production build passed (5,285 modules; recurring upstream SignalR annotation and empty `pretext` warnings). No tests or browser checks were run.

Capture 1280×720, 768 and 390×844 in Document, Full page, stored Page text and workspace Page text; include a non-default attachment version and a specific workspace scan. Confirm record identity, source/version/page/scan labels remain correct through view changes, refresh and Back/Forward, and verify wrapping/focus at narrow widths. FE-02 remains partial pending visual and browser acceptance.

## Build-only implementation checkpoint — Batch 82 (2026-12-08)

**FE-06 stale PDF Find result guard — code commit `2d04a39`.** `PdfDocumentViewer` now gives each Find request a generation. Editing the query invalidates prior work and immediately returns the search control to idle; unmount invalidates outstanding page/text-layer reads. Results, errors, matches and `finally` state updates apply only while their request is current, so an old query cannot replace newer feedback or navigate after the reader is gone. Frontend `pnpm build` passed (5,285 modules; recurring upstream SignalR annotation and empty `pretext` chunk warnings). No tests, lint, format or browser checks were run.

Manual acceptance: on a long PDF, begin a slow query, change it repeatedly and submit the new term; confirm only the latest term can report status or move the page. Navigate away during extraction and confirm no stale result appears on reopen. Repeat with OCR search, extraction failure, no-match and wraparound. FE-06 still needs large-document performance and download-entitlement acceptance.

## Build-only implementation checkpoint — Batch 83 (2026-12-08)

**FE-10 Studio OCR copy action — code commit `5ada447`.** The focused Studio OCR inspector now provides a `Copy text` action for saved page text, disables it when the text is empty, and announces clipboard success or failure in a polite status region. Feedback is keyed to the selected scan and saved text so a page switch or OCR update does not show stale feedback. Frontend `pnpm build` passed (5,285 modules; recurring upstream SignalR annotation and empty `pretext` chunk warnings). No tests, browser screenshots, lint or format checks were run.

Manual acceptance: open OCR for a page with saved text and confirm the clipboard receives the exact text including whitespace; switch scans or update OCR while feedback is visible and confirm old feedback is not attributed to the new text; confirm blank pages cannot be copied; block clipboard access and confirm the failure announcement is accessible. FE-10 overall remains partial pending complete Studio screenshots and workflow acceptance.

## Build-only implementation checkpoint — Batch 84 (2026-12-08)

**FE-14 attachment OCR status aggregate — code commit `cf09723`.** The server-paged digitization response now includes queued/running/failed status counts for the latest durable OCR job per current attachment. The frontend consumes those counts from each page row rather than listing documents and fetching latest OCR jobs one attachment at a time. API `files.view` controls redact both import and attachment OCR counts; local mode reports zero durable jobs. Search, stable paging and totals are unchanged. Frontend `pnpm build` and API solution build passed (5,285 modules; API 0 errors and 2 existing nullable warnings). No tests, SQL Server/HTTP, browser, lint or format checks were run.

Manual acceptance: use many attachments across multiple worklist pages and verify latest-job-only queued/running/failed counts follow the selected page and search; retry a job and confirm the previous failed history does not inflate counts; verify page totals/order remain stable; induce aggregate read errors and check the normal worklist retry; verify a caller without `files.view` sees no import/OCR counts while rows and paging remain available. SQL Server query plan and authorization acceptance remain open; FE-14 remains partial.

## Build-only implementation checkpoint — Batch 85 (2026-12-08)

**FE-21 lazy New File location selection — code commit `d6966e1`.** New File fetches lightweight room choices, then requests only the selected room's sections, selected section's almirahs and selected almirah's shelves. API routes are protected by the existing `recordRoom` feature gate and `locations.view`; local and HTTP adapters return the same branch shape. Existing create-time active-ancestor validation is unchanged. Each branch now exposes loading, empty and retryable failure states. Frontend `pnpm build` passed (5,285 modules; known SignalR annotation and empty `pretext` warnings); API solution build passed (0 errors, 2 existing nullable warnings; API/test projects compiled). No tests, SQL/HTTP runtime, browser, lint or format checks were run.

Manual acceptance: apply an HTTP user with `locations.view` but without it, toggle `recordRoom` off/on, and verify the four new routes follow the same feature/permission boundary; select each branch and confirm only one branch request occurs at a time; verify loading/empty/error/Retry states, clearing descendants when a parent changes, active/full/inactive shelf display, and create with/without placement. Check large room trees no longer require loading all branches. API endpoint translation and feature profiles remain pending.

## Build-only implementation checkpoint — Batch 86 (2026-12-08)

**FE-11 stored-PDF replacement source audit (Batch 86; implementation superseded by Batch 87).** The original audit found `unpackVersionIntoStudio` rasterizing the selected stored PDF in the browser and creating ordinary visible scan rows before membership replacement. Batch 87 replaced this API-mode path with durable Append/Replace jobs: Replace pages stay hidden in `StudioPdfImportStagedPages` until exact source version/hash and workspace revision/membership checks pass under the serializable workspace lock, then page publication and old membership removal commit atomically. Failed replace cleanup is bounded and intent-backed. Successful replacement's old scan-blob deletion was best-effort after commit in the Batch 87 state; Batch 94 adds durable retry intents. See Batch 87 and Batch 94 in `MANUAL-TEST-PLAN.md`; migration application, SQL concurrency/restart/permission and UI acceptance are still pending. Do not use this initial audit text as the current implementation description.
**FE-10 Studio reorder accessibility continuation (Batch 92).** Reorder mode now provides a labeled page selector and numeric 1-based destination field so users can move pages directly in long workspaces without dragging through the entire list. It reuses the existing `move` action and therefore keeps the local order draft, announcement, dirty state, conflict handling, and save workflow. Frontend production build passed (5,285 modules; known SignalR annotation and empty `pretext` warnings). No tests or browser checks were run; responsive/keyboard/screen-reader acceptance remains pending. See Batch 92 in `MANUAL-TEST-PLAN.md`.
