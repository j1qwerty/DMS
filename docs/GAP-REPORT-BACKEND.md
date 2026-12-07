# DMS v2c backend gap report

Reviewed 1–2 December 2026. Product baseline `0ef29d9` on `v2c`. The checkout began at `94f55d0`, which added the two gap reports. [Frontend gap report](GAP-REPORT-FRONTEND.md)

## 1. Owner decisions and where to start

The approved implementation scope covers repairs to existing workflows and the reader and Studio redesign. The optional proposals N1–N11 are deferred by the owner.

Start with the confirmed black-page PDF import bug and the routed reader defect, then deliver real OCR progress and refreshed saved text for the selected source. Protect manual corrections throughout the first rerun slice. Take document permissions, production sign-in isolation and scan approval separation as release gates. DMS remains the primary workflow and Record Room remains feature-gated.

1. **First fixes.** Extend the current fixtures (BE-00), fix imported/OCR raster rendering (BE-00B), and repair the routed reader (FE-29, with the FE-01 fixture). Use the same source fixture to verify the PDF, Studio thumbnails and recognized text.
2. **OCR from request to refreshed text.** Agree on BE-01 with FE-03/04. Start with one attachment version and protect existing corrections (BE-04). Commit results per page (BE-03) and verify worker interruption and recovery (BE-02). Apply the same job/read pattern to the exact scan variant, then expose import status independently (BE-03B).
3. **Production gates.** Pair the permission boundary and scoped notifications (BE-07/07B) with production sign-in and readiness (BE-16/16A). Separate built PDF generation from scan approval (BE-11). When physical desks are enabled, include BE-08/08B/13C.
4. **Next operator work.** Protect Studio mutations (BE-09) before wider import/build changes, close attachment search coverage (BE-06), and measure workload before changing OCR defaults or deploying broad report queries (BE-05/13/15B).

The proposed features below extend the existing workflow. Review both reports together with the owner before implementing any of them. Version integrity, truthful totals, audit coverage, and the requested reader/Studio/OCR improvements belong to the existing workflow.

| ID | Proposed feature | Why it matters | Scope and dependency |
| --- | --- | --- | --- |
| N1 | Cross-record OCR activity | Operators can reopen work after leaving a record | Medium, reuses source-specific jobs and authorized events after BE-01 and BE-07B. FE-08 |
| N2 | Compare and restore OCR revisions | Reviewers can compare machine candidates, earlier corrections and restore decisions | Large, follows BE-04 and requires retention and restore authority. FE-09 |
| N3 | Search source, page and snippet | Staff can open the relevant page instead of searching the whole document again | Medium, needs page indexing and result visibility in BE-06. FE-16 |
| N4 | Resume staged editing across desks | A long edit can recover after restart or transfer to a colleague | Large, needs workspace revision protection and draft retention policy in BE-09. FE-12 |
| N5 | OCR quality review queue | Staff can prioritize suspect recognition and valid errors | Medium after benchmark and reliable quality signals in BE-05. FE-15 |
| N6 | Saved searches | Staff can reuse routine registry filters | Small after stable shareable filters. Decide whether to store search terms. FE-18 |
| N7 | Operational jobs view | Authorized staff can diagnose failed OCR, import and build stages | Medium to large after BE-01/02/17. Confirm retry and cancel permissions. FE-22 |
| N8 | Archival handover and verification | Department can sign off on exact approved files, checksums and required archival validation | Large, depends on PDF/A level, licensing, retention and handover policy. BE-14, FE-25 |
| N9 | Hindi and English UI labels | Staff can use familiar navigation and error states | Large across the routed UI and API error vocabulary. FE-26 |
| N10 | Missing-file investigation and recovery | Physical desk can account for a missing file and return it to a verified location | Medium, optional Record Room workflow. Confirm permissions, incident state and outstanding-loan rules. BE-08C |
| N11 | Audited registry metadata amendments | Staff can correct inaccurate catalog fields and classify bulk-imported records without creating a duplicate | Medium. Confirm permitted fields, authority and audit policy. BE-10B |

P0 covers release and data integrity. P1 covers core operator workflows. P2 covers operational quality and additions. **Observed** refers to inspected source and **reproduced** indicates a runtime check. Cards describe acceptance checks that remain open unless explicitly supported by evidence below.

## 2. Architecture and operator flows

The API is .NET 10 with EF Core/SQL Server, Hangfire, SignalR and private file storage. Tesseract and the PaddleOCR Python worker already run locally. The async frontend seam is `record-room-frontend/src/services/contracts.ts` with HTTP and in-memory implementations. Change the contract, both adapters and affected tests together. Keep display statuses round-trippable through `Application/Display.cs`, and use the existing service rules in the API and local adapter. Backend paths in cards are relative to `dotnet-api/src/RecordRoom.Api` unless stated otherwise.

| Flow | Invariant through the work |
| --- | --- |
| Register and import | Create metadata, persist the immutable source, retain a stable work ID, and show upload, import and OCR results with the exact original and page identities. |
| Read and rerun | Resolve a specific attachment version or scan variant, queue its job, commit and reload refreshed text per page, preserve correction, and refresh registry search. |
| Review and hand over | Snapshot Studio order and exact source bytes, build a new PDF, complete authorized review, preserve the hash and keep the e-office reference with the record. |
| Physical issue and custody | Identify the exact file and borrower, commit movement/holder/receipt state together, record partial/full return and keep custody reconciliation auditable. |
| Admin and recovery | Apply current permissions, snapshot a provider for each run, keep jobs recoverable and restore database/blob versions together. |

Use synthetic or explicitly approved OCR fixtures, keep OCR on local infrastructure and treat the legacy PHP application as reference only. The current tender and architectural context is in [project and OCR setup](PROJECT-AND-OCR.md), [final scope](FINAL-SCOPE.md), [storage setup](scanned-document-storage.md) and [the engagement tracker](../ZILA_PANCHAYAT_CC.MD).

## 3. OCR progress, persistence and corrections

### [x] BE-00 · P0 · Lock down the OCR rerun baseline

**Observed.** `Round4FlowTests` already provides `TestEngine`, a file-backed test store, and SQLite integration tests for saved attachment corrections, failing reruns, processed scan selection, and document import. `OcrTextExtractorTests` has generated PDF fixtures. `test-api.ps1` exercises HTTP correction/readback and one synchronous scan rerun. These leave the running state, resume, and successful multi-page rerun uncovered. The HTTP helper also reports `200` for any successful response, so it cannot enforce `202` for a queued job without capturing the real status.

**Change.** Extend the existing fixtures with a deterministic eight-page PDF and a fake engine that lets a test pause, fail one numbered page, change results on rerun, or simulate an engine failure. Use synthetic Hindi, English, embedded text and blank pages. Keep corrupt, encrypted and oversized inputs as separate fixtures. Capture the current attachment and scan payloads and agree on the new DTOs with FE-03/04. Correct `Invoke-Api` to assert actual status codes while migrating existing success assertions deliberately.

**Pass when** another developer can reproduce progress and refresh failures without a production record or native engine. Run existing build/tests, targeted fixture tests and HTTP harness against a disposable database.

**Implementation.** `OcrBaselineTests` generates eight challenging pages from synthetic text and the repository's mixed-script image. It exercises ordered results, blank recognition, a pause and resume, a numbered page failure, and changed rerun output. The HTTP harness captures actual statuses for JSON and multipart responses and checks the legacy rerun response and map. The isolated build passed, .NET passed 202 with one Paddle skip, and the disposable LocalDB HTTP harness passed 343 assertions with a temporary QA login limit override. Job-state and per-page persistence checks follow BE-01 to BE-04.

### [x] BE-00B · P0 · Composite rasterized PDF pages onto white

**Reproduced.** On the disposable LocalDB API, a three-page A4 PDF printed by Chrome opened normally in PDF.js. Upload with `importToStudio=true` stored three 1652 × 2339 PNGs whose red, green and blue channels each had extrema 0–0. Studio thumbnails were black. `OcrTextExtractor.RasterizePdf`, shared by import and OCR rerun, converts PDFium BGRA to BGR by dropping alpha. `PdfCompressionPipeline.CompositeWhiteBackground` already composites these pixels onto white. `ScanEnhancer` separately wraps the PDF buffer as three-channel data. Verify its stride against the same fixture before changing it.

**Change.** Reuse the existing white-composite calculation or common PDF raster boundary for import, OCR and any confirmed affected enhancement path. Verify byte layout and disposal. Record recovery for existing affected imports by regenerating the page from its retained original. Preserve scan IDs, corrections, review history or existing derivatives according to the established version rules and make any replacement explicit.

**Pass when** an unpainted PDF page retains its dark glyphs and a light background, a normal imported Studio thumbnail is readable, the OCR provider recognizes the fixture text, and existing originals still match their stored checksums. Verify alpha/explicit white/color artwork, previous affected import recovery, and same-page rerun. Can ship independently of the new job schema.

**Recovery for existing workspaces.** Open the retained attachment and verify the source pages in Document. In Studio, locate that exact version and use **Append pages** to create fresh working pages while keeping the current workspace. Compare page order and contents, carry over any manually corrected text, and send the regenerated set through review before publishing a new deliverable. Use the existing permission and review workflow to reconcile the affected working pages. Keep approved versions available for audit.

**Implementation.** OCR, import, enhancement and compression share the existing white-compositing calculation at the PDFium pixel boundary. The generated C# regression passed for unpainted paper, dark content, semitransparent color and rotated enhancement. In the disposable live API, an imported 1652 × 2339 PNG had both white and black pixels, and Tesseract recovered the expected fixture heading and text. An independent upload and authenticated download returned the same SHA-256 for the original PDF. The API build passed and the test suite passed 199 with 1 Paddle skip. The original HTTP harness passed 335 assertions.

### [ ] BE-01 · P0 · Return and read a real OCR job for the exact source

**Observed.** `RecordFileDocumentsController.QueueOcr` (`POST /api/files/{fileId}/documents/{documentId}/ocr`) maps `RecordFileDocumentsService.QueueOcrAsync` to `Result<bool>` and returns no job or state. `GET` at the same path returns a page-text dictionary. `ScansController.RunOcr` in `ContentController.cs` (`POST /api/scans/{scanId}/ocr`) waits for `OcrService.RunAsync`. A scan upload can show `PageStatus.Processing`, which is a separate scan review lifecycle. The reader says saved text will refresh after enqueue. Its query can see `document.ocr.processed` at completion, and HTTP/local `rerunDocumentOcr` cannot report progress. The local implementation explicitly reports OCR rerun unavailable.

**Change.** Define `request` and `status` DTOs for an attachment version or exact scan/source revision. On acceptance return `202` with stable job ID and an initial snapshot. Support authorized lookup by job ID and latest by selected source. Include request/start/finish timestamps, stage and terminal outcome, nullable total, committed page counts, result revision and a safe failure code. Count terminal page outcomes and expose saved, blank, failed and skipped-correction counts within that total. Use an active-job uniqueness rule per source revision to deduplicate repeated requests. Snapshot provider/languages/model once per job. Record lifecycle separately from scan and derivative review statuses. Make `contracts.ts`, the HTTP adapter and local adapter agree on explicit unsupported or deterministic demo behavior. Agree how existing callers migrate before changing the POST response.

**Pass when** duplicate requests share the active job, different attachment versions cannot share status or text, unauthorized readers cannot query another file's job, and reloading mid-run restores job and stage. Contract tests cover `202`, terminal snapshots and local mode. Depends on BE-00 and feeds FE-03/04.

**BE-01.1.** Attachment reruns now expose a persisted, exact-source job with queued, running and terminal states. Nested start returns HTTP 202, and latest/exact reads recover the job ID and state. The existing boolean write shares the same queue and the local adapter reports its OCR limitation. The LocalDB upgrade applied the new migration. SQLite lifecycle checks and the 350-assertion HTTP harness passed. Scan-scoped jobs, interruption recovery, page checkpoints and provider details remain open.

**BE-01.2.** Scan-page OCR now has a persisted job table and queue, latest/exact authorized status reads, deduplication by scan/source revision/variant, and startup recovery of queued/running jobs. Each job snapshots engine, languages, model, source storage key and expected OCR-text revision. The worker rechecks source identity and text revision before saving; it preserves a newer manual correction and reports safe terminal failure/count fields. The Studio uses this async contract and retains the legacy synchronous endpoint for existing callers. API and frontend production builds passed; manual verification remains pending. Attachment OCR jobs and their migration path remain separate work.

**BE-01.3 implementation.** Attachment OCR jobs now capture engine, languages and a stable, non-path model label; the values are returned in the exact job DTO. `ExtractPagesAsync` accepts those engine/language snapshots, and attachment retries execute using the job's captured values rather than the current engine setting. Legacy rows with null snapshots fall back to the configured selector/default languages. Migration `20261207120000_AddAttachmentOcrEngineSnapshot` adds nullable columns so existing rows remain valid. Solution build passed; migration application, engine-setting-change/retry, legacy-null fallback, and DTO/source-path checks remain manual-pending.

**BE-01 metadata adapter continuation (Batch 39).** The frontend HTTP mapper now preserves the job's engine, language and safe model label, including null for historical jobs that predate the snapshot columns. Focused mapper source tests were added but not executed. Frontend and API solution builds passed; migration and live-job checks remain manual-pending.

### [ ] BE-02 · P0 · Recover queued and running OCR after interruption

**Observed.** `Program.cs` defaults to `Hangfire:Storage=InMemory`, enables SQL Server storage by configuration, and enqueues `QueueUnprocessedDocumentsAsync` at startup. Its predicate sees only `OcrProcessedAt == null || ImportToStudio`. An explicit rerun of a previously processed attachment can therefore disappear on restart. The startup sweep does not recover `FileScanPage` rows left `Processing`. `UploadAsync` commits an attachment before enqueue and only logs dispatch failure. `ProcessDocumentAsync` logs a missing blob and returns successfully to Hangfire. `ExtractOcrAsync` catches extraction failures, then moves the scan to its review state with no persistent OCR failure.

**Change.** Commit job intent with upload or rerun metadata before dispatch. Give production persistent Hangfire storage and reconcile undispatched/stale claims against the application job table. Use a transactional claim, bounded retries/backoff and heartbeat or expiry. Resume from committed checkpoints. A missing/deleted source, disabled or unavailable engine, an interrupted job and an OCR failure get distinct recoverable/terminal outcomes. Leave scan review state as its own field. Reconcile old `Processing` scans explicitly. Deliver post-commit SignalR as a source/job ID and revision hint. Keep authoritative reads for lost events and publish only authorized IDs/fields (BE-07).

**Pass when** a forced worker stop after enqueue, after page three and after checkpoint commit each recover within the test timeout, preserve corrections and produce one terminal state. The worker handles queue outage and absent bytes without reporting completion. SQL integration tests cover simultaneous claim attempts. Depends on BE-01. Full restart and page-outcome acceptance also needs BE-03.

**Attachment implementation.** Startup requeues persisted queued and running attachment jobs through the existing Hangfire attachment lock. An interrupted invocation can resume at the next uncommitted page. The cancellation-and-resume test passed. A periodic stale-job sweep, scan job recovery, and multi-worker lease and SQL interruption checks remain open.

**BE-02.2.** Attachment jobs now persist attempt count, heartbeat, next retry and last enqueue time. Startup and minutely reconciliation retry durable dispatch-pending work and reclaim stale running jobs while leaving fresh heartbeats alone. Transient failures get at most two bounded retries; missing source, disabled/unavailable engine, unreadable source and OCR failures get explicit terminal codes. Per-page checkpoints refresh the heartbeat. API build passed; no tests or SQL harnesses were run. Startup, outage, stale-lease and failure-code behavior remains for manual verification; upload/import recovery is still separate under BE-03/10.

**BE-02.3 implementation, commit `bb885b3`.** Attachment workers now make one conditional database update to claim only an eligible queued/due job or a stale-running job, atomically incrementing its attempt and heartbeat before reloading it. This closes the simultaneous worker read/claim race and avoids executing an early retry. API build passed; SQL concurrency, restart, and checkpoint scenarios remain for manual verification.

**BE-02.4 implementation.** Scan-page OCR intent is persisted before Hangfire dispatch, with an exact scan/source/variant job identity. Atomic conditional claims, heartbeat and attempt tracking, bounded retries with backoff, startup/minutely reconciliation in batches of 100, and bounded legacy `Processing` recovery are implemented. Source bytes/revision and OCR text revision are rechecked before committing; newer manual or non-empty legacy text is preserved. Missing source and unavailable/disabled engine outcomes are distinct from recognition failures. API production build passed in Batch 18; forced worker-stop, queue-outage, SQL claim races and recovery acceptance remain manual-pending.

**BE-02 recovery continuation (Batch 38).** Attachment and scan OCR now share a three-claim cap. A stale Running attempt 2 can be dispatched and claimed as attempt 3; stale exhausted work is atomically marked Failed with `interrupted_attempts_exhausted` and excluded from later sweeps. Reconciliation applies cooldown to stale-running work, reserves `LastEnqueuedAt` before dispatch, clears only its matching reservation on enqueue failure, and bounds attachment sweeps to 100 rows. Deterministic recovery test source was added but not executed. Production build passed; SQL/Hangfire restart and overlapping reconciler acceptance remains pending.

### [ ] BE-03 · P0 · Commit each page and refresh saved text as it lands

**Observed.** `ScanProcessingJobs.ProcessDocumentAsync` reads the whole blob into memory, calls `OcrTextExtractor.ExtractPagesAsync` and saves the returned map once, after optional Studio rasterization. `ExtractPagesAsync` returns successes accumulated before its first exception and does not reach later pages. Rerun retries recalculate everything. The attachment extraction route defaults to all PDF pages. `Ocr:MaxPdfPages` is applied to `RenderPdfPages` in the other extraction route. An unavailable engine has different semantics by route.

**Change.** Enumerate pages with bounded memory, write a per-page attempt and saved text/checkpoint in a short transaction, and bump the result revision after that commit. Publish refresh hints after persistence and keep periodic/explicit status reads. Expose just the selected page or changed pages, including whether saved text exists, its revision, source/variant, and the result of this run. Preserve legacy `OcrPagesJson` and sidecar read behavior through a checked backfill if normalizing (BE-06 can reuse the page rows). Continue after an isolated page failure and report a complete terminal partial outcome. Stop and report source corruption/engine unavailability when subsequent pages cannot be recovered. Preserve prior saved text on a failed or blank recognition and respect manual corrections per BE-04.

**Pass when** page one from a successful rerun is available before page eight starts, a failed page four leaves its previous text intact while page five updates, final counters match persisted outcomes, and a reload or lost event still shows the right text and completion. Reuse fake engine and native smoke fixtures. Depends on BE-01/04 and coordinates BE-02 and FE-03/05.

**Attachment implementation.** Manual reruns update stored text, committed page count and result revision in one database save after each page. The integration test paused the worker before page two and observed the first page and revision through service reads. An early error preserves committed pages and the last saved text for unread pages. Continuing after isolated page errors and distinguishing every page outcome remain open.

**BE-03 per-page outcome slice, commit `ef43938`.** OCR jobs now persist ordered per-page success/blank/failure outcomes and counters. Recoverable engine/page failures are recorded and processing continues; job-wide source, engine, timeout and resource failures stop safely. Successful and blank outcomes are skipped on recovery while failed pages are retried. Blank or failed recognition never replaces saved text. A migration adds outcome storage and DTO reads expose the result. API build passed; migration application, retry/reload, correction preservation and partial-result behavior remain manual-pending. Legacy jobs without outcome JSON use a conservative checkpoint inferred from saved text and correction markers, so historic blank intent cannot always be known.

**BE-03 continuation.** The page extractor now continues only after page-scoped `OcrEngineException`, `IOException` or `InvalidOperationException` failures when durable outcome recording is enabled. It records that page's failure and continues the remaining rasterized pages; cancellation, timeout, malformed input, resource limits and unavailable-engine conditions remain job-wide stops. API solution build passed with 0 errors. Mixed-page failure/retry and failure-classification checks remain manual-pending.

### [ ] BE-03B · P1 · Track Studio import separately from OCR

**Observed.** `ImportToStudio` doubles as a pending flag. `ProcessDocumentAsync` rasterizes for extraction, then rereads and rasterizes before creating Studio rows. Imported `FileScanPage` rows store a human-readable note with the original filename and a copy of the then-current OCR text. There is no structured original attachment/page link. Later attachment OCR and Studio OCR mutate separate text snapshots.

**Change.** Give import its own durable progress and exact attachment version/page lineage. Import may complete even when OCR needs retry. Reuse the same trusted raster when appropriate and respect byte/page limits. Persist a stable import-operation/page key and idempotent storage/commit policy, while permitting a deliberate second append as a separate operation. Make the attachment page, imported scan and edited/processed scan independently identifiable. Preserve scan-specific corrections and surface the chosen source in both readers. Use BE-09 to coordinate imports with reorder and replace.

**Pass when** an import interrupted between page storage and commit resumes without duplicate pages, two deliberate appends remain distinct, failed OCR leaves the imported pages editable, and changing text on one source never silently replaces a different source's corrections. Test retry, change of source, intentional repeat, and Studio refresh. Depends on BE-01/02 and BE-09, links FE-11/15.

**BE-03B.1 implementation, commit `ba6ed3b`.** Added a durable `StudioPdfImportJob` snapshot tied to file/document/version/hash/page count, with idempotent active request plus latest/exact reads under separate upload/read policies. New requests remain `Requested / AwaitingProcessor`; this deliberately keeps import intent separate but is not yet connected to a processor. Page checkpoints, imported scan lineage, resume, and UI status remain open.

**BE-03B dispatch continuation.** Persisted import requests now enqueue the existing source-verified PDF rasterization path. Startup and minutely reconciliation redispatch Requested/Queued jobs and reclaim Running jobs older than 15 minutes. Atomic claim prevents duplicate active execution; exact record/document/version/SHA-256 are checked before import. Imported scan rows, attachment OCR snapshot and terminal job state save together; an OCR extraction failure is surfaced in the import stage but does not discard successfully imported pages. The source page total is retained when known. Backend build pending in the next batch. Per-page checkpoints/progress, structured source-to-imported-page lineage, retry policy/status categories and cleanup of raster blobs after process termination before commit remain open.

**BE-03B imported-page lineage continuation (Batch 34).** `FileScanPages` produced by an import now store the originating `StudioPdfImportJobId`, source-PDF `PageIndex` and source `PageCount`; the job itself retains attachment version/hash. A restrictive foreign key and filtered unique index prevent duplicate source-page rows within one import attempt while permitting a deliberate later import under a new job. Migration `20261207110000_AddStudioPdfPageLineage` adds nullable lineage for existing rows. Imported pages still commit as one batch: per-page checkpoint/resume and public lineage DTOs remain open. Migration and SQL acceptance are pending.

### [ ] BE-04 · P0 · Preserve manual OCR corrections and reject stale writes

**Observed.** `RecordFileDocumentsService.SaveOcrPageAsync` writes `OcrPagesJson` and increments `OcrRevision`, retrying without a client precondition. Existing PDF rows with unknown page count permit any positive page number. `ProcessDocumentAsync` compares text with its initial snapshot on rerun, so a manual correction made before rerun can be overwritten, including a deliberately empty value. `OcrService.RunAsync` verifies changed scan type/key/text after a reload but `FileScanPage` has no EF concurrency token to protect the final write. `FileScansService.SaveOcrTextAsync` already audits scan corrections and permits deliberate clear. The attachment correction publishes a notification without a durable audit event.

**Change.** Persist page revision, origin (machine/manual/legacy unknown), and whether an intentionally empty correction exists. Retain manual text on rerun until an authorized operator explicitly replaces it. Choose a conservative treatment of unknown legacy provenance and surface it in the backfill plan. Require an expected revision for corrections and commit OCR only against the expected source and text revision. Return a typed `409` with current revision and cap save retries. Validate page bounds using stored/verified count. Audit actor, target page/version, timestamp and before/after metadata. Keep actual text in OCR storage. Persist engine/model/languages and source variant with results. Candidate history and restore require an owner decision (N2).

**Pass when** two edits to one page yield one conflict, unchanged pre-existing corrections and intentional clears survive rerun, stale inference cannot commit after processed source changes, and previous built versions keep their original embedded text. Test simultaneous saves, old sidecars, invalid page index and restart, including multiple SQL connections. Implement the correction rules and precondition after BE-01 so BE-03 can reuse them. Verify the combined rerun behavior after BE-03. Coordinates FE-05/09.

**Attachment implementation.** The new migration records which pages were manually corrected. A rerun skips their text, including an intentional blank. The migration applied in the disposable upgrade and the OCR tests plus the 350-assertion HTTP harness passed. Older saved text lacks reliable provenance. Optimistic correction writes, scan corrections, and legacy provenance handling remain open.

**Attachment correction slice.** A versioned OCR snapshot returns the saved page map, explicit corrected-page markers, and revision. Saves require the loaded revision, audit before/after metadata without text, and return `409` with the current revision on a stale save. Native regression tests cover competing edits and intentional blank text. Workspace scan correction revisions and full live HTTP verification remain open.

**Scan correction implementation continuation.** Existing scan correction writes use an expected OCR revision, EF concurrency token, source write lock and typed `409` response carrying current text/source metadata. An intentional empty correction is persisted as manual text; OCR job writes preserve text changed after queueing. Correction audit metadata now includes the scan version, source revision, text origin, and present/blank state while excluding OCR text itself. Build/manual race acceptance remains pending.

**BE-04 unknown PDF page-count continuation (Batch 37).** Attachment OCR corrections retain exact known `PageCount` validation. If the PDF count is unknown, the API now caps the correction index at the existing OCR hard ceiling of 100 rather than `int.MaxValue`; a focused regression test source covers the boundary and confirms rejected text does not advance revision. Build passed, but tests were not run. For encrypted/uncountable PDFs the fallback does not prove that each index from 1–100 exists; durable page provenance and actual-page existence remain open.

### [ ] BE-05 · P1 · Distinguish OCR failures and measure recognition quality

**Observed.** `OcrEngineSelector`, `TesseractOcrEngine` and `PaddleOcrEngine` already provide selectable local Hindi/English engines. The Paddle worker uses pinned Python dependencies, known detection/recognition model names, one gated subprocess, startup/request timeouts and a warm-up option. Explicit local model folders are optional. `TesseractOcrEngine.RunAsync` can return `null` both for engine failure and short/empty recognition. `ExtractAsync` uses `none` for missing engine and blank, and current raster extraction does not read the embedded PDF text layer despite older scope text describing it.

**Change.** Keep both providers and report configured, ready, disabled, timed out, failed and genuinely blank distinctly. Record model version and preserve local offline provisioning. Treat embedded PDF text as a distinct source. Decide when initial extraction uses it and ensure an explicit image rerun invokes the selected engine. Benchmark Hindi, English, mixed pages, stamps, short tokens and A0 with an anonymized approved corpus, using existing synthetic fixtures first. Record CER/WER, short-text false negatives, runtime and peak memory by provider and use the results to evaluate DPI, preprocessing and limits. N5 is contingent on measurable signals and owner approval.

**Pass when** missing traineddata/model files and nonzero OCR outcomes cannot masquerade as blank pages, both engines are testable offline on the deployment platform, the configured engine can change between jobs, and a repeatable quality/latency baseline is available for the default-engine decision. Depends on BE-01/03.

**BE-05 outcome slice, commit `b4016ac`.** OCR now distinguishes `engine_disabled`, `engine_unavailable`/`engine_failed`, `engine_timeout`, `format_invalid`, `resource_limit`, recognized text, valid blank, and preserved correction outcomes. A one-to-three-character Tesseract result is no longer discarded by a hard-coded cutoff. Scan-job DTOs expose an outcome alongside measured page counters; manual corrections and page checkpoints remain protected. The API build passed with two existing nullable warnings. Anonymized CER/WER and runtime/memory benchmarks, per-language/scan-type analysis, offline Paddle verification, and embedded-PDF text source comparison remain open; no confidence/quality score is claimed.

**BE-05 baseline harness slice (Batch 40).** The opt-in native OCR source tests now emit structured per-provider records with engine, model label, language, elapsed milliseconds, recognized/blank/failed/timeout outcome and expected Hindi/English marker results. Tesseract requires `RR_TEST_TESSERACT`; Paddle requires both `RR_TEST_PADDLE_PYTHON` and `RR_TEST_PADDLE_MODELS`, so the baseline lane uses explicitly provisioned local models and does not rely on downloading them. An unset provider is reported as skipped; a configured but unavailable provider or missing expected marker fails. The marker check is a smoke baseline, not CER/WER or a corpus quality score. The recorded Paddle first-call time includes worker/model startup. This source change was not executed; model availability, emitted records and runtime remain unverified. It does not close the approved-corpus, language/scan-type, memory, or embedded-PDF comparison work.

## 4. Search, access and physical integrity

### [ ] BE-06 · P1 · Index the actual stored OCR sources

**Observed.** `FilesService.ListAsync` searches metadata and `FileScanPages.OcrText` through SQL `CONTAINS` or a fallback substring query. Standalone attachment OCR is stored in `RecordFileDocument.OcrPagesJson` and sidecars, outside both paths. `MatchedVia` separately runs a substring query even after a full-text match, so its source label can diverge. `FullTextAvailableAsync` checks the `Files` index only, although the query needs both indexes. The migration conditionally creates them when the feature is installed.

**Change.** Use per-page saved text rows from BE-03 with an index over source ID, page, display text and applicable visibility. Backfill attachment pages and preserve scan search. Use the same match plan to produce record hits and match origin. Give records an exact code lookup and a deterministic sort with an ID tie-break. Match registered permissions and decide intended search visibility for rejected, pending and historical versions before enabling those hits. Share backfill/delete/revision tests with BE-03/04. A page result/snippet view is N3.

**Pass when** text found only in a standalone attachment returns its record, updates and clears are indexed, prior deleted content disappears, and restricted pages produce no match hints. Verify full-text and no-FTS paths for Hindi/English, mixed multiword input, prefix/exact lookup and paging. Requires real SQL Server with FTS installed for the FTS lane. Depends on BE-03/04/07, feeds FE-16.

**BE-06 attachment OCR search continuation.** Registry search now includes persisted attachment `OcrPagesJson` for the newest version of each record. SQL Server full-text search uses an auto-tracked `RecordFileDocuments` index when all search-source indexes are present; the no-FTS path uses the same paged record query with substring matching. `MatchedVia` evaluates OCR source matches using that same engine and newest-version rule. This closes the stored-JSON search path, but does not yet normalize legacy sidecar-only OCR into page rows, add page snippets, or complete BE-06 visibility/permission and SQL Server coverage requirements.

**BE-06 deterministic and exact lookup slice.** Registry sort fields include the record ID as a tie-breaker in both ascending and descending sorts. Exact barcode, file-number and e-office identity matches rank before the selected sort, while prefix and text results remain in the result set. Legacy sidecar-only OCR indexing and SQL Server FTS/paging verification remain open. API production build pending in the next batch.

**BE-06.1 implementation, commit `bb885b3`.** The backend production build passed after fixing one search-flag scope error found by that build. No SQL Server/FTS execution or tests were run. The manual plan covers exact source version, correction/clear, stale older-version removal, full-text and LIKE paths.

**BE-06 sidecar materialization continuation.** The modern API stores older attachment OCR in private `<GUID>.ocr.json` sidecars when `OcrPagesJson` is null; the legacy PHP tree named in the project instructions is not present in this checkout. Reading an exact attachment OCR snapshot now copies non-empty sidecar pages into `OcrPagesJson` with a conditional update. This makes the text searchable through the existing attachment OCR index while preserving the current OCR revision and preventing a concurrent correction from being overwritten. The operation is lazy for ordinary reads.

**BE-06 bounded backfill continuation (Batch 44).** `POST /api/admin/maintenance/attachment-ocr-sidecars/backfill` now provides an explicit Admin-only maintenance path. It uses ascending document-ID keyset paging, defaults to 50 rows and clamps each call to 1–100 rows; the response returns scanned/materialized/skipped counts, `NextAfterDocumentId` and `HasMore`. Only nonblank sidecar pages are persisted, using a conditional update that requires matching document and record IDs and `OcrPagesJson IS NULL`, so a concurrent correction wins. No startup sweep or per-search sidecar scan is added, and search visibility policy is unchanged. The endpoint source was built but not executed. SQL Server full-text/fallback coverage, page-level result/snippet, and the complete permission visibility audit remain open.

### [ ] BE-07 · P0 · Enforce document and review permissions at reads and mutations

**Observed.** `PermissionService` already defines `files.view`, `digitization.view`, `digitization.review` and `studio.use`. Several list, OCR, progress and byte content routes in `ContentController`, `RecordFileDocumentsController` and `DeliverablesController` use class-level authentication only. In `DeliverablesController.Content`, the nested route receives `fileId` and opens content by derivative ID alone, unlike nested review/delete. `BuildPdfAsync` changes scan review status through a Studio-only route (BE-11).

**Change.** Inventory registered permission grants against each list/read/download/search/review/delete route, including direct scan and derivative routes. Enforce parent/resource membership and the agreed read policy consistently. Decide any additional department restrictions separately with the owner. Keep already enforced policies, admin invariants and Record Room feature gates. Include job status and refreshed OCR pages in the same policy surface.

**Pass when** direct allowed and denied requests for each configured role match the policy, a correct derivative ID under a different file returns `404`, revoking a grant applies on the next authorized read, and filtered queues/search never reveal a denied page. Add permission-matrix tests against the SQL HTTP lane. Coordinates BE-11 and FE-19.

**BE-07.1.** Nested deliverable content reads now enforce the exact parent when one is present. The legacy generic read remains available through its authorized route. The flow test passed for valid, mismatched, missing and invalid numeric parents and the generic read. The broader role matrix and scoped resource policies remain open.

**BE-07 route inventory continuation.** Current source also applies `files.view` to deliverable list/content and attachment/OCR/import-job read paths; nested deliverable reads match derivative and parent file, and attachment/OCR-job reads match both file and document/job identity. Studio import-job reads matched those IDs but did not verify the attachment still existed. Upload, OCR rerun and correction use `digitization.upload`; attachment delete uses `files.edit`; bulk-import job list/detail use `files.bulkImport`. No additional endpoint was added. These source-level policies narrow the implementation gap, but the complete controller inventory, authorization matrix and live direct-request checks remain open.

**BE-07 attachment import-status parent continuation.** The two `RecordFileDocumentsController` studio-import status reads now confirm the attachment still belongs to the route's file before returning a stored job. Import jobs are keyed to the parent record rather than constrained to the attachment row, so a job for a deleted attachment could otherwise remain readable by its file/document/job IDs. The endpoint retains `files.view`; OCR snapshot/content and OCR-job reads already scope to both parent and attachment in their service queries. Direct-request and role-matrix acceptance remains pending.

### [ ] BE-07B · P0 · Scope live notifications to authorized readers

**Observed.** `Program.cs` already requires an authenticated hub connection and closes it at token expiry. `RecordRoomHub.Subscribe` accepts all nonempty channel names and `OnConnectedAsync` adds every signed-in connection to dashboard. The shared payload includes action, entity ID, operator and summary. Document events from upload and OCR include source filenames.

**Change.** Authorize group membership from a server-owned catalog and the live permissions for those groups. Enforce the same target policy on resource-specific notifications, including during permission changes and reconnect. For widely subscribed events, send the invalidation identifiers needed for a protected reload. Preserve shared updates that each role is entitled to see and cap subscriptions. Keep user-facing progress recoverable via BE-01 status reads.

**Pass when** anonymous, ungranted and revoked connections receive no protected notification, permitted sessions regain their groups on reconnect, and missed notifications still converge by status lookup. Test authorization and payload serialization, including the Redis-backed deployment path. Depends on BE-07.

**Implemented in BE-07B.1.** The hub accepts only known channels, checks restricted channel permissions, and caps subscription requests at 32 channels. Dashboard mirror and document-processing events carry only the information needed to invalidate a protected read. Realtime membership and payload regression tests pass. Proactive removal after a role change and Redis-backed verification remain open.

**BE-07B.2 implementation.** Added a cumulative 32-subscription connection cap and server-catalogued numeric resource groups for file and digitization events. Resource subscriptions use the corresponding live read capability; a repeated subscription rechecks grants and removes groups that are no longer allowed. Broad notifications now contain only channel, action and timestamp; resource groups additionally receive the resource ID, with no actor, summary, source filename, OCR text or document content. Token expiry still closes the connection through the existing hub endpoint option, and the frontend restores broad subscriptions after reconnect. Immediate permission revocation on an otherwise idle live connection, resource-specific authorization beyond the existing role capabilities, multi-instance revocation and Redis-backed delivery remain unverified/open. No checks were run for this slice.

**BE-07B.3 implementation.** Frontend subscribers now use the backend's resource groups for entity-scoped file and digitization queries; broad catalog channels remain for collection-wide views. Desired subscriptions are retained for mounted queries and released on cleanup, restored after reconnect, and invalidation refreshes once after reconnect/wake. Batch 18 API and frontend production builds passed. Manual role, group isolation, reconnect, wake and multi-instance acceptance remains open.

**BE-07B same-node revocation continuation (Batch 33).** After a permission grant mutation commits, the API reloads that role's effective grants and immediately removes now-disallowed SignalR groups from that node's tracked live connections. A per-role async gate serializes subscription authorization/admission with revocation so a stale grant read cannot rejoin after reconciliation. Repeated Subscribe re-adds still-authorized groups, allowing restored grants to recover on the same connection; reconnect continues to recheck. Broad/resource authorization uses one channel predicate. The registry is process-local: revocation from another API node and Redis-backed group tracking remain open. Manual live-connection acceptance remains required.

**BE-07.2 implementation.** The bulk-import job history summary and detail reads now require the same `files.bulkImport` policy as the existing import mutation surface. This aligns direct API reads with the already-gated client route; permission-matrix verification remains manual-pending.

**BE-07.3 implementation.** Upload map list and map-content reads now require `files.view`, map metadata creation requires `digitization.upload`, and map removal requires `files.edit`. The map document upload route already required `digitization.upload`. This closes the discovered class-authentication-only map endpoints; a complete controller inventory, role matrix and live direct-request verification remain open.

**BE-07.4 implementation, Batch 24.** Controller inventory found additional class-authentication-only reads: employee list/departments/detail, managed department list, room list/detail, area list, and layout revision history. Those now require their existing `employees.view` or `locations.view` matrix grants. Barcode payload/validation/QR/job list/create/cancel routes require `barcodes.print`; report definitions/data require `reports.view` while export remains `reports.export`. Anonymous routes and explicitly authenticated-only custody, issue, movement, dashboard, support inquiry and media-link routes were preserved. No route-parent mismatch was found beyond prior slices. API solution production build passed (0 warnings/errors); role/direct-request checks remain manual-pending.

**BE-07.5 implementation (Batch 36).** `GET /api/movements/file/{fileId}` now requires the existing `files.view` policy, aligning file-specific custody history with registry/document reads. API build passed; direct allowed/denied role checks and grant revocation remain pending.

### [ ] BE-08 · P0 · Make issue and return state changes atomic

**Observed.** The active receipt lookup by exact file already exists. `IssuesService.NextReceiptNumberAsync` reads the year's numbers and computes max plus one. `IssueAsync` reads availability and chooses a number before its transaction. `ReturnAsync` loads the receipt and lines before opening its transaction. EF's receipt uniqueness and receipt-line key constrain those rows but do not enforce one active loan per file across receipts.

**Change.** Move claims and return-state validation into the transaction and enforce a single active loan in SQL. Allocate receipt numbers with an atomic sequence/counter preserving the current displayed format. Reject stale claims with a typed conflict, handle simultaneous partial returns without overwriting the newer state, and persist a request key where ambiguous retries can create duplicate operations. Keep audit, movement, holder and line status in the same commit, including rollback. Keep exact file lookup and the agreed overdue semantics.

**Pass when** separate database connections cannot issue one file twice, parallel distinct-file issues get unique receipts, partial plus full return yields consistent totals, retry changes each line once, and rollback leaves the holder/history unchanged. Use a disposable SQL Server database. Coordinates FE-20/21.

**Implemented in BE-08.1.** Issue now conditionally claims each file inside the transaction, serializes receipt allocation by year on SQL Server, and enforces one open receipt line per file with a filtered unique index while retaining historical lookups. The migration applies to a disposable SQL Server database and refuses ambiguous duplicate open histories. Stale issue claims use the existing `fileIds` validation response. Return concurrency and retry semantics remain open.

**Implemented in BE-08.2.** Returns serialize by receipt on SQL Server and change only lines still open. Replays preserve the original condition and timestamp and do not alter a file that has since been issued again. A regression test covers mixed replay and reissue. SQL Server return race execution remains pending.

**BE-08 issue-create idempotency continuation (Batch 37).** Issue submissions now require a client request GUID. The API stores a SHA-256 fingerprint and receipt ID keyed by authenticated issuer plus request ID in `IssueCreateOperations`; an exact replay returns the current enriched receipt, changed-payload key reuse returns typed `409 issueRequestConflict`, and a distinct request still respects the active-file conflict. Both frontend issue surfaces retain the same request ID for an unchanged pending attempt, and the in-memory adapter matches the key/fingerprint behavior. A migration and API/frontend regression test source were added. API/frontend builds passed; tests, migration application, SQL concurrency/lost-response and UI acceptance remain pending.

### [ ] BE-08B · P0 · Protect count-based custody and location invariants

**Observed.** `CustodyService.ReturnAgainstAsync` reads the intake and current sum, then saves a return. Simultaneous writes can each spend the same remaining count. `ReconcileAsync` and `SignOffAsync` similarly apply updates after a read-side check. The existing location hierarchy and active/inactive restrictions must also hold when relocation and location disable happen together.

**Change.** Make reconciliation, partial return and sign-off check and change state atomically per intake, with an idempotent retry outcome. Preserve who recorded sign-off and who signed for the department as distinct fields. Exercise `FilesService.RelocateAsync` and `LocationsService` across concurrent allocation and disable, and add guards where the SQL fixture demonstrates a race.

**Pass when** two desks cannot return more than the reconciled count, sign-off has one winner, staff can repeat a request safely, and concurrent relocation cannot move records into a newly inactive ancestor. SQL tests cover existing valid partial returns. Independent of BE-08's issue receipts.

**Custody slice.** Reconciliation, sign-off, and returns against one intake now serialize with a SQL Server application lock. Reconciliation cannot undercount recorded returns, same-signer sign-off replay retains its timestamp, and a signed-off intake rejects later returns. Local adapter regressions cover equal-size partial handovers and replay. Relocation/location-disable concurrency and an actual SQL Server race remain open.

**Location slice (BE-08B.2).** Shelf-placement file creation and relocation share a transaction-owned `RecordRoom:LocationHierarchy` application lock on SQL Server with room, section, almirah, and shelf status updates. Relocation and create re-read the destination chain while holding the lock and require an operational room and active section, almirah, and shelf. Moving an occupied room out of Operational or deactivating an occupied almirah/shelf is refused; section deactivation retains its active-child guard under the same lock. A serialized-order regression covers relocation-first and deactivation-first outcomes plus an active shelf under an inactive section. Build only has been run; test execution remains deferred under the current verification policy. Manual SQL Server concurrency checks are in `docs/MANUAL-TEST-PLAN.md`.

**BE-08B hierarchy completion slice, commit `bcb2f5c`.** Section/almirah/shelf creation and reactivation now validate the full active ancestor chain while holding the shared hierarchy lock. Room/section/almirah/shelf deletion also serializes with creates and relocations and keeps audit writes in the same transaction. API build passed; SQL Server create/delete/reactivation/deactivation races remain manual-pending.

### [ ] BE-08C · P2 · Add missing-file investigation and recovery if approved (N10)

**Observed.** `docs/PRD.md` §12.6 describes recording a missing physical file and its recovery. The status model and registry filters already include `Missing`. `FilesController` and the frontend `FilesApi` have no dedicated incident or recovery mutation. The reference legacy PHP tree named by AGENTS.md is absent in this checkout.

**Change.** Confirm permission, incident reason, last known holder/location, and the relationship to outstanding loans. Add an audited incident and a recovery at a verified location, resolving availability only when valid. Keep the workflow under Record Room and confirm exact file-number lookup when barcodes are disabled. If approved, cover confirmed access and rules through both adapters.

**Pass when** a valid report appears under Missing with its history, its physical loan remains traceable, recovery requires a valid location, and repeated or unauthorized mutations cannot change state. Requires owner approval and the invariants in BE-08/08B.

## 5. Studio, original storage and deliverable integrity

### [ ] BE-09 · P0 · Protect Studio and review from stale writes

**Observed.** `ScanStudioService.ReorderAsync` accepts ordered IDs without an expected workspace revision. `ReplaceWorkspaceAsync` already validates previous/staged sets and uses a transaction. `FileScanPage` has a unique barcode/page number/version index without a revision token. Rotate/enhance/revert, upload, import, reorder and review may edit the same set.

**Change.** Adopt a workspace revision for operations whose correctness depends on the set and a per-scan revision for source edits. Verify IDs, review rules and revision at commit and return a typed conflict. Stage version imports in an isolated operation so failed replacement cannot pollute active membership. Maintain the existing Admin rule for removing approved pages, audit changes, and clean up unreferenced staged blobs. N4 adds deliberate shared drafts later if approved.

**Pass when** a stale reorder, competing review or image edit cannot silently overwrite the later revision, failed replacement keeps the current workspace intact, and retry reports actual membership. Test with two clients and keep local adapter parity. Depends on BE-07 and coordinates BE-03B/04 and FE-11/12/13.

**Implemented slice BE-09.1.** Deliverable review now requires the status shown to the reviewer. SQL Server serializes competing reviews on that deliverable row, and a stale review receives `409` with the current status. HTTP and in-memory adapters and both review entry points send the expected status. The workspace and source edits were completed in BE-09.2 below.

**Implemented slice BE-09.2.** The scan list returns opaque workspace and per-source revisions. Reorder and workspace replacement require the workspace revision; reorder also requires a complete permutation. Both serialize against each other, and stale requests return `409` with the current revision while replacement retains its exact current and staged membership checks. Rotate, enhance, and revert require the page's source revision and serialize competing writes to that scan; stale operations return `409` with the current revision. The HTTP and local adapters and Studio controls carry the same preconditions.

**BE-09.3 implementation.** Single-page, select-set, and review-all decisions now require the loaded workspace revision. Each operation serializes on the file workspace, rejects stale revisions and requires the exact selected pages to remain pending before writing any decision. A conflict response returns the current revision, page IDs/statuses and pending IDs, so the client can refresh the authoritative selection. Rejection notes and audit records remain in the winning transaction. API/frontend builds and two-desk SQL checks are pending.

**BE-09 approved-source and order continuation (Batch 38).** Approved/Active scan source edits and OCR text writes now acquire the file workspace lock before the per-scan source lock and recheck current status; approved sources remain immutable and queued OCR is terminalized rather than committed after approval. Conflicts carry current status/source/workspace revision. Reorder now uses a separate ID/order-index revision so status/source-only changes do not invalidate order drafts, while the workspace lock and exact permutation still reject membership/order races. API build passed and unexecuted regression sources cover approved edits, status-only reorder and stale membership/order. Two-desk SQL race acceptance remains pending. The Studio now hides mutation controls for protected pages but keeps read-only preview/review tooling available.

### [ ] BE-10 · P1 · Retry uploads against the same record and item

**Observed.** `NewFilePage.submit` creates registry metadata before uploading attachments. Image entry points create a scan row before transfer. `RecordFileDocumentsService.UploadAsync` stores bytes, reads max version and saves a new row. Concurrent version collisions fail, and a lost response can be retried as a new version. `PrivateDocumentStore` already checks signature and size, and `FileScansService.AddDocumentAsync` enforces DPI for images whose metadata supplies it. DPI is unknown for some images and PDFs.

**Change.** Use a scoped operation/item key for retry after unknown transfer outcome. Return a stable target and outcome for each file, including awaiting bytes and committed. Allocate versions safely and preserve intentional repeats. Check actual page and pixel budgets and reject unreadable or encrypted content with a usable reason. Validate the agreed DPI rule for unknown metadata with representative fixtures. Keep original hash and filename.

**Pass when** a mixed image/PDF registration can retry only failed items against the same file, a disconnect after commit yields one version, parallel deliberate versions remain distinct, and a rejected upload leaves no visible ready scan or leaked blob. Depends on BE-02/12 and FE-11.

**BE-10.1 implementation, commit `03cac89`.** A document upload accepts a record-scoped operation GUID. A matching replay returns the committed document version and removes its duplicate temporary blob; reusing that key with different content or upload mode returns a conflict. The registration UI reuses the same key and the local adapter follows the same rule. Frontend and API builds passed. Page-scan idempotency, distinct concurrent version allocation, upload/page limits and orphan cleanup remain open.

**BE-10 upload retry continuation.** After safely storing the retried payload, the service now checks for an already-committed operation before allocating the next version. A matching retry returns that exact row and removes the duplicate blob; mismatched payload/mode continues to return a conflict. The unique-index conflict recovery remains for concurrent first attempts. API production build passed; concurrent SQL retry and orphan-cleanup acceptance remain pending.

**BE-10 scan upload continuation.** Scan-page image uploads now accept a stable operation GUID and persist an upload receipt in the same transaction as the scan row, under a unique target-scan/operation key. A matching replay returns the committed result page, removes only its duplicate blob, and can redispatch OCR if the saved page is still Processing; reuse with different bytes, filename, MIME or target returns a typed 409. New File retries preserve the same operation ID. Migration `20261207140000_AddScanUploadOperations` adds durable receipts. Concurrent distinct operation IDs racing the same metadata-only target/version allocation remain unresolved; receipts also have no pruning policy. API build and SQL concurrency/replay tests remain pending.

**BE-10 SQL Server page-upload race continuation (Batch 33).** Scan document uploads now acquire a transaction-owned SQL Server application lock keyed by barcode and page number, reload the target row, and recheck the operation receipt before filling a metadata-only row or allocating the next version. Distinct intentional uploads therefore serialize to successive versions; matching operation retries resolve to one receipt and result. Rescan receipts now store the generated scan ID before commit. The unique page/version index remains the final guard for writers outside this service. Non-SQL providers skip the application lock; SQL Server race, replay and blob-consistency acceptance remains open.

### [ ] BE-10B · P2 · Amend registry metadata with authorization and history (N11)

**Observed.** `FilesController` and `FilesApi` support creating a record, relocating it, and setting its e-office reference. They expose no metadata amendment for errors in a record subject or description. `BulkService.CommitAsync` initializes department as `Unverified` and records a verification note.

**Change if approved.** Define the amendable catalog fields, starting with subject, description and verified department, and choose an existing or dedicated permission with the owner. Use an expected metadata revision, record actor and audit before/after for permitted fields, and invalidate the affected registry, detail and metadata-search results on commit. Keep record identifiers, original source history, custody and location transitions under their established operations. Validate department selection against the managed list.

**Pass when** authorized staff can fix a catalog entry and see the updated search hit, a stale amendment returns `409`, audit identifies the precise changed fields and actor, and record identity and history are preserved. Test bulk verification and concurrent authorized edits through both adapters. Requires owner approval and coordinates with BE-07 and BE-06.

### [ ] BE-11 · P0 · Keep scan approval separate and preflight the exact PDF source set

**Observed.** `DeliverablesController.Build` requires `studio.use`. `ScanStudioService.BuildPdfAsync` accepts the latest per page from any non-rejected status and changes `PendingReview` pages to `Approved` during a build. It skips sources with missing bytes, then records `SourceVersions` from the broader list rather than the actual sheets. The EF limit on that string is 1,000 characters, which can be exceeded by ordinary large workspaces. Review/delete are already distinct operations and built derivatives already start `Pending approval`.

**Change.** Agree with the owner on whether a proof can include pending pages. In either case, build leaves source review state unchanged and requires the intended composition/permissions for a final deliverable. Preflight ordered page IDs, their storage and source revision. Surface all blockers. Store structured ordered lineage from the sheets actually rendered (scan version, variant, source hash, OCR revision and settings), without the current short string limit. Verify the snapshot at commit, reserve a stable build operation ID, and remove uncommitted bytes on failure. Protect single-winner deliverable review and keep the current rejection-note rule.

**Pass when** a Studio-only operator cannot approve scans implicitly, a missing selected blob produces a page-specific blocker, a 150+ page output and its lineage agree on order/count, and two reviews cannot overwrite one another. Test a source change during composition, generated-file cleanup and identical retry. Depends on BE-07/09 and coordinates FE-06/11/13.

**Implemented in BE-11.1.** Builds now use the latest Approved revision per physical sheet, preserve all scan review statuses, report every selected approved source with missing or unreadable bytes, and recheck the source set in a serializable transaction before registering the deliverable. Local mode and Studio controls follow the same Approved-source rule. Focused approval/build tests pass in the native suite. The existing 1,000-character lineage field remains a scale limitation, and request retries and single-winner review still need coverage.

**BE-11.2 implementation.** `DocumentDerivative.SourceVersions` no longer has a 1,000-character model limit and a SQL migration widens the column while preserving existing values; its down migration refuses to truncate long summaries. Structured `SourceLineageJson` continues to record ordered render inputs and is built only for sheets whose bytes were loaded. The compact summary count uses that same render list. Deliverable review now rejects a non-pending snapshot with a typed 409 while holding the existing SQL Server row lock; only a still-pending winner reaches audit/save. Solution build passed. Migration application, 150+ page lineage, concurrent reviewers and repeated request behavior remain manual-pending; stable identical-build retry deduplication remains open.

**BE-11.3 implementation (Batch 39).** Studio PDF builds accept a caller operation GUID and persist it on the derivative under a unique per-file filtered index; existing derivatives remain null. A canonical SHA-256 fingerprint of trimmed filename/remarks is stored with the operation ID; reusing an ID with changed request fields returns a validation error. The fingerprint excludes approved source state, so a replay after source changes returns the original derivative and immutable lineage. Concurrent requests share the winner: a request that finds the committed operation during its serializable insert path removes its staged blob and returns that derivative, and a unique-insert race cleans its blob before resolving the winner. If a transaction reports an ambiguous commit, the code keeps the bytes when the resolved row references that same storage key; otherwise it removes the losing blob. The Studio stores the submitted trimmed filename and remarks with the operation ID before dispatch, restores and locks those exact values after reload, scopes browser recovery by signed-in user and file, and clears the entry only on confirmed success or cancel. The internal request hash is not returned by the API. The local adapter stores/reuses the operation ID and rejects a changed filename/remarks receipt. Older callers that omit the optional ID retain compatibility but receive a fresh server ID per request, so they do not get retry deduplication. Source preflight, lineage, review state and single-winner review semantics are unchanged. Focused API and local source tests were added but not run. Frontend build passed; the first API solution build found compile issues in the new test source, which were corrected before `dotnet build` passed with 0 warnings and 0 errors. Migration application, same-ID concurrent calls, replay after source/review changes and blob cleanup remain manual-pending.

### [ ] BE-11B · P1 · Preserve accurate searchability and version provenance in PDF output

**Observed.** `ScanStudioService.Compose` embeds OCR text behind the image and falls back to image-only on some glyph failures. `PdfCompressionPipeline` rasterizes the original, extracts page text and falls back to saved OCR when no embedded text is available. It records whether text could be included and creates a new derivative. The PDF reader uses embedded text for derivatives. Attachment and scan OCR changes cannot rewrite a built PDF.

**Change.** Measure extracted Hindi/English text fidelity with deployment fonts, preserve geometry for A0 and varied source sizes, expose fallback outcomes and pin approved font assets. Use structured lineage from BE-11 to show which version and text revision the derivative contains and when a source must be rebuilt to surface newer corrections. Keep accepted deliverables immutable and preserve measured compression metadata. Move long build/compress work behind explicit job stages if the representative workload exceeds the request budget.

**Pass when** a Unicode OCR sample is searchable after build/compression where supported, image-only fallback is explicit, source correction leaves the old build intact, and a new build clearly reflects the new revision. Verify page dimensions and actual compression bytes. Depends on BE-04/11. Coordinates FE-05/06/07.

### [ ] BE-12 · P1 · Bound document processing and reconcile blob persistence

**Observed.** `PrivateDocumentStore.OpenReadAsync` already uses `FileShare.Read | FileShare.Delete`. Content controllers enable range requests and private no-store caching. The current frontend downloads full blobs. `ProcessDocumentAsync` and `OcrService` copy the complete source into memory. Build and compression also retain page buffers. Several paths commit metadata separately from deleting stored bytes and rely on best-effort cleanup.

**Change.** Bring large PDFs, images and A0 onto a shared resource budget for pages, pixels, bytes and concurrent workers, using bounded reads or temporary files where supported. Reconcile database/blob writes and removals after interruption without deleting still-referenced originals. Check storage ACL/root, capacity and same-point SQL/blob backup and restore. Keep existing active reads/byte range semantics. Coordinate direct range-loading work with FE-06 after permission and token handling are tested.

**Pass when** crash after blob write, failed delete, low storage, prolonged active read and absent content each produce recoverable, diagnosable results, and a restore recovers readable originals/derivatives with matching hashes. Run on Windows and the Linux target. Coordinates BE-02/16.

**BE-12.1 implementation, commit `ba6ed3b`.** Stored uploads now write to a uniquely named pending file, inspect/hash it, and atomically move to its normal key only after completion. OCR applies a 48 MiB input cap, 10-page default PDF cap (configurable to at most 100), 25M source-image pixel cap, and 120-second default processing timeout (capped at 600); fixed A4 raster dimensions remain bounded. Dimension probing is header-only for supported PNG/GIF/JPEG and unknown dimensions fail closed. Resource-limit errors remain explicit instead of becoming valid empty OCR text. Database/blob orphan reconciliation, pending-temp cleanup after process crash, low-storage behavior, ACL, cross-platform restore and shared volume coordination remain open.

**BE-12 abandoned-write cleanup continuation.** On store startup and every 15 minutes during a long-running API process, cleanup targets only top-level files named `.recordroom-write-{32-hex-guid}.tmp` that are older than 24 hours and can be opened exclusively. Age is rechecked before delete; inaccessible or concurrently used files are left alone. Periodic cleanup logs the number removed and logs access/IO failures without stopping the API. Normal blobs and OCR sidecars are excluded. Database/blob orphan reconciliation, low-storage recovery, ACL, cross-platform lease semantics and restore/volume coordination remain open. Build and platform acceptance are pending in Batch 32.

## 6. Scale, audit and production operation

### [ ] BE-13 · P1 · Page the Worklist and Review before returning data

**Observed.** `DigitizationController.Progress`, `Queue` and `PendingPdfs` expose arrays. `FileScansService.ProgressAsync` aggregates scans and pending imports for the Worklist. `UploadsService.MapsAsync`, `BulkService.JobsAsync`, `ReadService.FileMovementsAsync` and `IssuesService.BorrowersAsync` also have broad reads. `BulkService.JobsAsync` includes per-job row details in its history read.

**Change.** Page Worklist/Review by record after applying the complete search and status filter. Project only counts and current identifiers, map job states from BE-01/03B, and load full pages when a file is opened. Page the other high-volume lists separately based on measured use, especially bulk history and borrowers. Keep stable ordering and a bounded page size with a unique tie-breaker. Profile query plans and DB load at representative registry size while an OCR worker is active. Use a separate report export contract.

**Pass when** the page/count/filter agree across page boundaries and stage updates, large bulk history does not load every row of every job, and a representative SQL baseline includes query plan, elapsed time and memory. Coordinates FE-14/15/16/20/23.

### [ ] BE-13B · P1 · Return measured registry totals and distinguish collection estimates

**Observed.** `FilesService.ListAsync` returns an actual filtered `total` but hardcodes `collectionTotal` to `2,478,450`. `ReadService.DashboardStatsAsync` repeats that number and divides loaded rows by it as the mapped percentage. The HTTP contract test expects `collectionTotal > total`, making the estimate part of the apparent production contract. `FilesService.CountAsync` already exposes the actual row count.

**Change.** Define `total` as filtered rows and `collectionTotal` as the actual count for the caller's registry scope under HTTP. Preserve the existing local/demo reference estimate with an explicit demo label. Model collection targets separately if needed. Use a consistent mapped numerator based on recorded physical location, with the denominator and date visible. Reuse a count query/cache only if its freshness and scope preserve stated semantics. Update both adapters and the UI/test expectations together.

**Pass when** a disposable registry with a known count reports that total, filters report a count at most equal to it, a create/delete changes the measured total, and the demo estimate is labeled distinctly. Validate dashboard mapping with unlocated records. Coordinates FE-14/16/24.

**BE-13B implementation.** API `collectionTotal` now comes from the measured registry row count rather than the historical constant. Dashboard API stats include the measured denominator, shelf-assigned numerator, and UTC measurement time; mapping percentage is calculated from those same records. The local adapter labels the historical reference count as a demo estimate and calculates map coverage only over the local sample. Registry pagination and dashboard cards distinguish the measured API count from that demo reference and sample coverage. API and frontend production builds passed; manual count and label verification remains pending.

### [ ] BE-13C · P1 · Make newly generated file numbers unambiguous at scale

**Observed.** Manual and bulk creation in the API and local adapters now assign the full normalized barcode as the public file number. The SQL `FileNumber` index remains nonunique; the unique `Barcode` index protects newly generated numbers. Historical duplicate file numbers can still exist, and API lookup rejects ambiguous matches instead of choosing one. The report's original short-suffix description is stale.

**Change implemented in `b443773`.** Manual and bulk creation were aligned across the API and local adapters on full-barcode file numbers. Historical references remain unchanged, and ambiguous references are rejected explicitly. This is separate from concurrent receipt/barcode allocation (BE-08/10).

**Pass when** two same-department/year barcodes with the same suffix yield distinct numbers, a legacy ambiguous number does not pick an arbitrary record, and both issue and registry lookup work by exact public reference with barcodes off. Test manual creation, bulk commit and old history.

### [ ] BE-14 · P2 · Decide PDF/A and digital handover package with the department (N8)

**Observed.** `ScanStudioService` builds ordinary PDF. `CustodyEvent` tracks intake, returns and sign-off, and the file has a stored e-office reference. The sign-off model lacks the exact signed derivative IDs/checksums. `FINAL-SCOPE.md` leaves the required PDF/A level and QuestPDF licence eligibility open. `ZILA_PANCHAYAT_CC.MD` B9 describes the supporting data and digital handover sign-off.

**Change if approved.** Agree on contract-required PDF/A level, licence, DPI, retention, approved source and official signatory. Build a package with approved derivative IDs, checksums, counts, verification result and signed handover audit. Use an approved offline validator (for example veraPDF) before making a conformance claim. Keep the existing manual e-office reference workflow unless a direct integration is separately agreed. Decide retention/legal hold and test restore as part of the package policy.

**Pass when** the signed package survives rebuild of an individual record, confirms exact stored bytes on verification, and makes failed or missing validation visible. Requires owner decisions and BE-11/12. Coordinates FE-25.

### [ ] BE-15 · P1 · Audit actual document access and correct session attribution

**Observed.** `FilesService.RecordViewAsync` records metadata detail opens with a throttle. `RecordFileDocumentsService.OpenAsync`, `FileScansService.OpenDocumentAsync`, `ScanStudioService.OpenDocumentAsync` and `OpenPdfAsync` serve bytes without their own access audit. That leaves unverified the version-access claim in `ZILA_PANCHAYAT_CC.MD` A18. `AuthService.SignOutAsync` selects the latest open successful login without filtering by current user/session before setting its `LogoutAt`.

**Change.** Record authenticated document open/download by exact source/version and actor, with a distinct access action and a throttle for range/subrequests. Cover map, original, processed and derivative content through a shared audited operation where appropriate. Link logout and token invalidation (BE-16A) to the requesting session. Continue auditing correction/review/engine decisions, using stable IDs and keeping content and secrets out of general logs. Validate retention against the approved policy.

**Pass when** detail versus byte access is distinguishable, reloading a PDF through range requests does not flood events, permission-denied reads do not record successful access, and signing out never closes a different user/session. Tests cover repeated download and two simultaneous users. Coordinates FE-19/23.

**BE-15.1 implementation, commit `03cac89`.** Successful byte reads now record a separate `DocumentAccess` action for attachment version, scan ID/variant/source revision, map, or derivative ID. A two-minute actor/source/mode dedupe limits repeated range reads. Logout updates the exact successful login-history row identified by the authenticated user and JWT `jti`, and the audit event links to that login row without logging the token identifier. Frontend and API builds passed. Audit writes are best-effort; existing login history has no session ID, JWT revocation is BE-16A, and multi-user/range acceptance remains open.

### [ ] BE-15B · P1 · Make report scope, totals and export limits visible

**Observed.** `ReportsService.Build` uses synchronous materialized queries. Movement and login reports stop at 5,000 and report the returned length as row count. File registry scans the full population before serializing, and the digitization report materializes files before reading their scan collections. CSV writes arbitrary values through CsvHelper. `ReportsController` already distinguishes `reports.view` and `reports.export`.

**Change.** Project grouped data in SQL, fix digitization counts against actual related rows, add explicit date/scope filters, and separate paged preview from async streamed export or an explicit cap. Keep export permission and protect spreadsheet interpretation of user-entered cell text. Use display status vocabulary and clear time-zone semantics. If the department needs a signed version-specific handover export, route it through N8.

**Pass when** report counts match known scan fixtures, 5,001+ rows yield either a full scoped export or a stated cap, Hindi text/formatting and timestamps render faithfully, and an unauthorized export is denied. Test the actual CSV with stable permission and barcode configurations. Coordinates FE-23.

### [ ] BE-16 · P0 · Harden deployment readiness and prove restore

**Observed.** `deploy-recordroom.ps1` already sets SQL Server Hangfire storage and protects the configured document root from the deploy wipe. `Program.cs` permits volatile Hangfire in other configurations. The public health endpoint verifies SQL reachability and pending EF migrations, responds HTTP `200` with `Degraded`, and returns detailed errors. Its current readiness does not include worker, document storage or OCR health. Startup migration and seed defaults are on, with continue-on-error logging.

**Change.** Gate production for the agreed migration strategy, persistent jobs, hardened auth settings (BE-16A) and required writable private storage. Publish minimal readiness status and place detailed diagnostics in authorized logs/metrics. Validate resource/timeout limits, least-privilege DB roles, trusted proxy/HTTPS headers, and Redis degradation for distributed cache/rate limiting/SignalR. `FeatureSettingsService` edits an in-process flag snapshot. If deploying multiple instances, test that disabled routes change consistently on each. Document and rehearse same-point SQL/blob backup and restore, including stable versions/checksums and job recovery.

**Pass when** a supported production-profile staging deployment passes migration, worker, storage, engine and health checks, unsafe defaults or a failing dependency block readiness as defined, and restored sample originals plus derivatives match expected hashes. No deployment to a live environment is needed for this task. Depends on BE-02/07/12/16A.

**BE-16 restore procedure slice.** Added [`docs/PRODUCTION-BACKUP-RESTORE-RUNBOOK.md`](PRODUCTION-BACKUP-RESTORE-RUNBOOK.md), which defines a quiesced, same-point SQL/document-volume backup pair, checksum manifest, isolated staging restore, hash checks for original/scan/processed/derivative bytes, and persisted job recovery checks. The production dependency checklist links to the procedure. This is documentation only: no SQL backup, volume snapshot, restore, or staging verification was executed. BE-16 remains partial until an authorized staging rehearsal is recorded and the other deployment readiness gates are demonstrated.

**BE-16 production-readiness source review.** Current `Program.cs` already rejects in-memory Hangfire, invalid or unwritable document storage, and production migration failures; `/api/health` checks SQL connectivity/migrations, storage, OCR and a persistent worker and returns 503 for required failures. Redis is reported separately. This was confirmed by source review only; no production-profile startup or live health request was run. Staging readiness, least-privilege DB access, multi-instance propagation and the paired restore rehearsal remain open.

**BE-16 deploy-default continuation (Batch 38).** `deploy-recordroom.ps1` now sets and enforces `Swagger__Enabled=false` for public production deployments, removes the obsolete demo-password success output, and points operators to the supported one-time BootstrapAdmin environment settings for a clean install. The dependency checklist explains `SeedOnStartup=true` for reference/permission initialization, the restart/removal sequence for bootstrap secrets, and the current `db_owner` privilege risk. No deploy or staging check was run; least-privilege role separation, readiness matrix, feature propagation and paired restore remain open.

### [ ] BE-16A · P0 · Isolate demo sign-in and enforce account/session state

**Observed.** `AuthController` exposes OTP, PIN and recovery. `AuthService` uses demo credential/transport behavior in those flows, including recovery code responses and code logging. `DatabaseSeeder` installs bootstrap users with a shared initial password even with demo registry data off. `Program.cs` validates JWT issuer/audience/lifetime, but no per-token state recheck is registered. `AuthService` logout updates history without invalidating the token. Verification paths and config should be exercised in the production profile.

**Change.** Require explicit demo mode for demo sign-in behavior and prevent startup with known demo credentials in production. Use per-account issued credentials and approved delivery if these flows are required in production. Until then, disable them under the production profile. Ensure cryptographic, expiring, single-use challenges and generic responses. Verify active account, current role and session revocation for HTTP and realtime. Keep an explicit first-admin bootstrap and migration path. Avoid credentials, codes and tokens in logs, including transport query strings.

**Pass when** production cannot use demo auth/bootstrap, inactive accounts and revoked sessions lose access, genuine sign-in and recovery operate under the chosen policy, and access/expiry/rotation tests cover account and role changes. Keep explicitly configured local demos available. Coordinates BE-07/07B/15/16.

**Implemented in BE-16A.1.** Development requires explicit `App__DemoMode=true` before sample seeding or demo sign-in flows are enabled. Production rejects the legacy shared password and supports one-time, explicitly configured first-admin bootstrap on an empty registry. Startup and sign-in regression tests cover both profiles. Ongoing session revocation for HTTP and connected realtime clients remains open.

**BE-16A session continuation.** JWT validation now checks the `jti` against an open successful login-history row and confirms the user is still active with the same ID, username and role. The check fails closed on database/session lookup failure and runs for protected HTTP requests and every SignalR invocation. Logout broadcasts a payload-free `session.revoked` event to the exact same-session group; the frontend clears the session and disconnects on receipt. Hub event delivery, account deactivation, role change and unavailable database behavior remain manual-pending.

**BE-16A local live-connection cleanup slice (Batch 39).** Each SignalR connection now records its `jti` and admitted broad/resource groups in the per-process subscription registry. Logout attempts the payload-free client event first, then removes that session's session-group and tracked notification-group memberships in a `finally` path, even if event delivery fails. If a group removal fails, the node retains the revoked connection state, excludes that connection from subsequent application notification group sends, and retries cleanup before later notification publishes. The `OnConnectedAsync` setup and logout cleanup share the existing role lock and repeat the stored-session check to close setup races. This registry is node-local: in a multi-node deployment, logout on one node cannot enumerate connections tracked only on another node. Redis backplane group operations do not provide that missing connection inventory; cross-node cleanup after a missed event remains open. Focused test source was added; no tests or live SignalR acceptance were run. API solution build passed with 0 warnings and 0 errors; cross-node cleanup, event delivery and failed group removal remain manual-pending.

### [ ] BE-17 · P2 · Measure OCR operations and decide on a recovery console (N7)

**Observed.** `ScanProcessingJobs` and current Hangfire infrastructure log processing but do not expose persisted failed runs for operators. BE-01/02 already supplies the job/run data needed for inline monitoring and safe retry.

**Change.** Record duration, queue age and bounded failure/retry categories correlated by stable job/source ID. Add protected internal metrics or alerts for stuck jobs, free space and startup/storage/model failures. If approved, extend the same job service to an authorized list and retry/cancel console. Cancellation retains already committed pages. Make retry action/audit idempotent and preserve authority checks.

**Pass when** an operator can see a failed job's safe reason and resume according to policy, alert/workload signals match known fixture runs, and the console cannot expose another user's protected source. Depends on BE-01/02/07B, coordinates FE-22.

**Implemented observability slice, commit `482a620`.** Attachment and scan OCR logs now expose stable job IDs, bounded failure categories, queue age, duration, retry attempt/delay and page counters without OCR text or provider exception details. Startup logs report storage writability and OCR engine availability. `/api/health` reports stale running OCR-job count when measurable and `null` when the database/metric is unavailable (never a misleading zero). Windows x64 API project build passed with 0 errors and 2 existing nullable warnings. Health behavior and log redaction are manual-pending; no N7 job console or retry/cancel API was added.

**BE-15 session attribution continuation.** Successful document-byte access audits now resolve the authenticated `jti` to the exact open successful login-history row and include only its numeric `loginHistoryId` in the audit summary, never the token identifier. The existing two-minute source/mode/actor dedupe is now also session-row-specific so concurrent sessions do not suppress one another. API production build passed; document route coverage, SQL multi-session acceptance, retention and real access-log review remain pending.

### [ ] BE-18 · P0 · Put the actual production dependencies into verification

**Observed.** `.github/workflows/ci.yml` runs frontend lint, typecheck, tests and build and the .NET build/tests. It does not run the frontend format gate, an isolated SQL API profile, browser integration or a required native OCR smoke. SQLite flow tests cannot demonstrate SQL FTS, row-claim behavior and column limits. `tests/api-contract.test.ts` skips if API is unreachable. In the disposable LocalDB run, the default DMS-only feature profile caused 9 failures across the 28 live frontend assertions. The all-features profile passed all 28.

**Change.** Make disposable SQL and HTTP harness coverage explicit for DMS-only and physical/barcode profiles. Assert real HTTP statuses, use isolated feature fixture state and rate-limit setup, and fail required live jobs when their API is absent. Add SQL Server FTS-enabled coverage where supported and separately cover fallback. Reuse deterministic OCR integration tests for partial results, reload and restart. Use offline provider smoke and a browser run as separate gates. Keep performance/restore exercises deliberate and record commands and results.

**Pass when** the build matrix reports skips explicitly and the core suite includes source-specific OCR progress, review/permission and concurrency evidence, migration from the product baseline and a real browser rerun. Performance and PDF/A each have their own checks. Coordinates FE-01.

**BE-18 documentation slice.** `dotnet-api/PRODUCTION-DEPENDENCY-CHECKLIST.md` now describes target-environment configuration, `/api/health` readiness, persistent Hangfire, private writable storage, selected OCR-provider requirements, and a staging OCR/PDF native-runtime smoke. README now distinguishes `/api/health` readiness from `/api/config` product settings and development-only in-memory Hangfire. This is an operator runbook, not CI verification: SQL Server/FTS, native runtimes, browser flows, restore, and actual staging evidence remain unimplemented/unverified.

**BE-18 required-contract slice.** `pnpm test:api-contract:required` now runs only the live frontend/API contract suite with `VITE_REQUIRE_LIVE_API=true`; if `/api/health` cannot be reached, suite collection fails instead of reporting a successful skip. Ordinary `pnpm test` remains usable offline and keeps its explicit warning/skip behavior. This makes a required invocation fail visibly but does not add SQL Server provisioning to CI or prove the live contract against an isolated SQL Server profile. The SQL/HTTP matrix, CI wiring, browser/OCR gates and production dependency checks remain open; no test, build, API, SQL or browser command was run for this source change.

**BE-18 required-contract batch evidence (Batch 39).** The frontend production build passed with the new command registered. The API solution build passed. The required contract command, SQL Server profiles, FTS and concurrency checks were not executed; SQL-backed and browser/OCR gates remain open.

### [ ] BE-19 · P2 · Align contract, examples and delivery documentation

**Observed.** `Display.cs` maps statuses to the strings filters use. New API contracts share DTOs across HTTP and local adapters. README and scope documents refer to missing `TODO.md` and `LEGACY-GAP-REPORT.md` in this tree, and sections of `FINAL-SCOPE.md` list already delivered features. The unused `WeatherForecastController` and DTO were still present; the request example file already probes the current health and config routes.

**Change.** Update scope/setup and sample routes to verified behavior. Preserve open acceptance choices and tender criteria. Keep `Display` round-tripping and add coverage when introducing OCR/job statuses or expanding typed errors. Retire the sample route after checking references. Treat the legacy tree as reference only if it becomes available.

**Pass when** documented routes/options resolve, examples are accurate under named feature profiles, and typings/DTOs for all changed contracts agree with both adapters. Coordinates FE-27.

**BE-19 documentation slice, commit `3593169`, continued.** README setup/seed/Hangfire/config wording and current async OCR routes are updated; the `.http` file probes `/api/health` and `/api/config`; overview/scope replace dead tracker links and label the old scope as historical. A repository-wide reference check found no consumer of the sample forecast controller or DTO, so both unused sample files were removed. The controller was not listed in request examples or used by product code. The manual test-plan note now records that cleanup. No runtime/API checks were run for this documentation and dead-sample cleanup slice.

## 7. Cross-stack implementation and release gates

| Gate | Backend work | Evidence required |
|---|---|---|
| OCR baseline and raster repair | BE-00, BE-00B, BE-18 | Readable imported pixels and repeatable tests for before/during/after and exact HTTP status |
| Requested OCR workflow | BE-01 to BE-04 | Source-specific job survives reload/restart, committed text refreshes and corrections stay intact |
| Production safety | BE-07, BE-07B, BE-11, BE-16, BE-16A | Permission matrix, demo auth isolation, approval separation, readiness and restore |
| Physical workflow when enabled | BE-08, BE-08B, BE-13C | Exact file/receipt lookup, SQL concurrency, custody and barcode-off parity |
| Studio and viewer | BE-03B, BE-09 to BE-12 | Import, replace, preview, build and export preserve the selected source and order |
| Search and operations | BE-05, BE-06, BE-13/13B, BE-15/15B, BE-17 | Quality benchmark, attachment search, truthful totals, version audit and bounded workload |
| Optional features | Owner-approved N1 to N11 | Approved scope and acceptance criteria for each enhancement |

Select one card per implementation slice, start with the named service and existing tests, then exercise the relevant API route and both frontend adapters for contract changes. Keep stable card IDs and cite test evidence when closing a card. Re-run the repo verification sequence before merging.

## 8. Verification evidence and limits

The product baseline is `0ef29d9`. Source inspection covered controllers, API services, EF model/migrations, workers and job scheduling, OCR provider/worker configuration, display and permission mapping, selected test paths, deployment config, cross-stack contracts and the tender/status documents. The legacy PHP directory named in AGENTS.md is absent from this checkout, so parity with its running app was not assessed. Earlier scope claims were checked against current code. This audit changed only reports.

- `dotnet build` succeeded with two warnings in `Program.cs` and `RateLimitMiddleware.cs`. `dotnet test` passed 197 tests and skipped 2.
- In a separate `NativeOcrTests` run with explicit native paths, the Tesseract mixed Hindi/English check and the unconfigured worker check passed. The provisioned Paddle virtual environment failed to import `PaddleOCR` with cached models present, so successful Paddle recognition and recovery remain unverified on this machine. Use a clean provisioned environment for BE-05 and BE-18.
- On an isolated, seeded LocalDB database, `test-api.ps1` passed all 335 assertions. The harness enables then restores feature groups. Its helper currently normalizes successful response statuses to `200`, which limits evidence for exact creation/queue response codes.
- Live frontend contract/API suites passed all 28 assertions with the all-features profile. In default seeded DMS-only mode, 19 passed and 9 failed on disabled physical/barcode flows. Coverage must name the feature profile explicitly.
- The isolated LocalDB/browser fixture reproduced a readable original PDF importing as three all-black Studio images. The pixel findings and regression criteria are recorded in BE-00B.
- SQL Server FTS, end-to-end OCR progress and restart, simultaneous SQL writes, production deployment/restore, and performance at collection size still need dedicated checks. The test passes validate existing paths and do not close the audit cards.

## 9. Build-only implementation checkpoint (2026-12-05)

The following implementation slices were reviewed on branch `v2c`, built, committed and pushed. This checkpoint deliberately does not mark acceptance checks verified: owner-directed API tests, HTTP harnesses, database migration exercises, and browser checks remain deferred until all 53 approved tasks are implemented. See the exact manual cases under the matching commit in [MANUAL-TEST-PLAN.md](MANUAL-TEST-PLAN.md).

### BE-07 read-access policies — commit `b44377317f1920c23764ab22ee3ab005f607cd12`

- Added `digitization.view` to digitization queue, scan list/content and scan-job status reads.
- Added `files.view` to attachment list/content/OCR/job reads and derivative list/content, including the generic derivative content alias.
- Preserved existing upload, review, delete and OCR mutation policies. Parent/source scoping stays in the services.
- API Windows x64 project build: passed, 0 errors, 2 pre-existing nullable warnings. Authorization and cross-parent checks: manual pending. BE-07 remains open for full matrix and mutation-path verification.

### BE-11B structured PDF lineage and text-layer outcomes — commit `b44377317f1920c23764ab22ee3ab005f607cd12`

- Added nullable derivative provenance JSON and text-layer outcome fields with an EF migration; legacy rows stay unknown.
- Studio builds persist ordered scan IDs/pages/versions, selected original or processed variant, source-page SHA-256, image settings, OCR revision, and page-level text inclusion outcome. Stale-source equality now includes OCR revision, DPI and enhancement.
- Compression records source hash/type/version, parent derivative, text source/outcome per page, and inherited upstream scan lineage when compressing a derivative. Font fallback reports image-only rather than claiming searchable text.
- API Windows x64 project build: passed, 0 errors, 2 pre-existing nullable warnings. SQL migration, multilingual searchability, page ordering, glyph fallback and immutable-rebuild acceptance: manual pending. Larger build-job staging remains an open BE-11B extension if representative documents exceed request budgets.

### BE-13C new file-number collision reduction — commit `b44377317f1920c23764ab22ee3ab005f607cd12`

- Manual and bulk API creation, plus local adapters, now use the entire normalized unique barcode as the public file number instead of the last four characters. Historical values are unchanged; ambiguous legacy references remain rejected.
- API build: passed, 0 errors, 2 pre-existing nullable warnings. API/local, barcode-disabled issue lookup and historical ambiguity checks: manual pending.

### BE-15B bounded report scope and CSV safety — commit `b44377317f1920c23764ab22ee3ab005f607cd12`

- Report previews and CSV exports now use a 5,000-row bound, SQL projections and deterministic tie-break ordering. Results expose returned rows, exact matching total and truncation; CSV responses include matching count headers. Existing `reports.export` policy is unchanged.
- Server CSV serialization prefixes formula-like **string** values after leading control/whitespace with an apostrophe, matching FE-23; numeric cells remain numeric. The frontend/local report contract exposes true totals and cap state.
- API and frontend production builds: passed. Known 5,000+ fixture counts, aggregates, CSV interpretation and permission denial: manual pending. Date/scope filters and asynchronous or streamed full exports remain open; this commit reports a cap rather than claiming full export coverage.

## 10. Build-only implementation checkpoint (2026-12-05, continued)

### 2026-12-05 batch 17: OCR page outcomes, location hierarchy and bulk history

- **BE-03** `feat(api): persist per-page OCR outcomes` (`ef43938`): success/blank/failure outcomes and counters persist per attachment page; recoverable failures continue, successful/blank pages are skipped on resume, and previous text is retained for blank/failure results.
- **BE-08B** `fix(api): serialize location hierarchy changes` (`bcb2f5c`): parent checks and the shared hierarchy transaction lock cover child create/reactivation and create/delete/status races.
- **BE-13** `feat(api): page bulk import job history` (`a83d60d`): bounded summaries, stable paging and exact totals; full rows load only when a job is opened.
- API Windows x64 project build passed with 0 errors and 2 existing nullable warnings. No tests, HTTP harness, migration execution or browser checks were run. Manual checks are in `MANUAL-TEST-PLAN.md`.

### 2026-12-05 batch 16: permission gates, movement conflicts, PDF identity and OCR signals

- **BE-07** `fix(api): protect file registry read access` (`a462103`): added `files.view` to registry list, departments, count, ID and barcode reads. Wider authorization matrix and denied-role checks remain open.
- **BE-08** `fix(api): report issue state conflicts accurately` (`2158883`): lock/claim conflicts now map to HTTP 409 with explicit issue/return conflict fields. SQL concurrency and UI conflict recovery remain manual-pending.
- **BE-11** `fix(api): validate PDF page identity before build` (`0bb0c69`): source-set recheck now includes barcode and page number, preventing identity/page mutation during composition. Retry identity and full source lineage acceptance remain open.
- **BE-17** `feat(api): expose safe OCR operations signals` (`482a620`): logs/readiness as described above. N7 console remains deferred.
- API Windows x64 project build passed with 0 errors and 2 existing nullable warnings. No tests, HTTP harness, migration or browser checks were run. Exact manual steps are in `MANUAL-TEST-PLAN.md`.

### BE-04 scan OCR provenance, concurrency and correction protection — commit `feb38878dbc3530f504f5e724e2ddb51e0eb3242`

- Scan corrections now require both `expectedRevision` and `expectedSourceRevision`. Stale text or source returns HTTP 409 with current text/revision/source metadata; successful edits increment `OcrRevision`, mark `OcrTextSource=manual`, and write audit metadata without recording OCR text.
- New migration adds `OcrTextSource`; existing values default to `legacy_unknown`. OCR paths skip manual text (including deliberate blanks) and conservatively preserve non-empty legacy text. Machine OCR/import paths record their text source, and import carries correction provenance.
- Windows x64 API project build passed: 0 errors, 2 existing nullable warnings. Manual concurrent edit, stale source, migration and rerun checks remain pending. Earlier legacy blank intent cannot be reconstructed from historical rows; a blank `legacy_unknown` value is not claimed to have been a deliberate manual clear. BE-04 stays open for full acceptance and scan correction UI checks.

### BE-13 SQL-paged Worklist and Review summaries — commit `feb38878dbc3530f504f5e724e2ddb51e0eb3242`

- Added `GET /api/digitization/worklist` and `GET /api/digitization/review-queue`, projecting counts and per-file identities in SQL, filtering before paging, sorting by last activity/file number/file ID, clamping page size to 1–200 and normalizing out-of-range pages. Review queue rows contain pending scan/PDF counts only; file-specific detail remains scoped to the existing per-file calls. Existing array endpoints remain compatible.
- API build passed. SQL result counts, authorization, ordering, and old-client compatibility are manual pending. The Worklist does not yet aggregate durable OCR job stages; FE-14 labels page/import states separately. Other broad list endpoints in BE-13 and query-plan/load measurement remain open.

**BE-13 bulk history paging, commit `a83d60d`.** `GET /api/bulk/jobs` now applies a 25-item default page, clamps page size to 1–200, normalizes out-of-range pages, orders by creation time and ID, and projects summaries without loading job rows. `/jobs/{id}` remains the detail read. The HTTP and local adapters and history UI support the paged shape. Frontend/API production builds passed; page bounds, totals, detail navigation and concurrent-write snapshot consistency remain manual-pending. Other broad list endpoints and query-plan/load measurement remain open.

### BE-16 production startup and health gates — commit `feb38878dbc3530f504f5e724e2ddb51e0eb3242`

- Production startup requires SQL Server Hangfire persistence, an explicitly configured absolute writable document directory outside ContentRoot, and successful configured migrations. Readiness checks DB/schema, storage, persistent worker and selected OCR engine; production returns 503 with generic statuses when a required dependency is unavailable. Redis remains separately reported and optional. Detailed exceptions are logged server-side.
- API build passed. Staging startup/readiness matrix, same-point SQL/blob backup/restore, hash comparison and post-restore job recovery, DB least privilege, and multi-instance feature propagation remain unperformed and open. This commit is a bounded implementation slice, not a verified production deployment or restore drill.
