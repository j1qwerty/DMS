# Document Management System (DMS) — Software Requirements Specification

Version: 1.0 | Review date: 2026-12-14 | Branch: v2c

Baseline: [3a3f8891d5a77efc487ed1e53b743f0511c16f41](https://github.com/j1qwerty/DMS/commit/3a3f8891d5a77efc487ed1e53b743f0511c16f41), 2026-12-11 14:44 IST, `fix(api): recognize legacy machine OCR on rerun`. This is the newest head among the five branches inspected. This SRS separates existing source behavior from newly requested requirements; it does not certify deployment or test success. Requirements expressed as SHALL are target behavior. Current implementation evidence is indexed separately below and in the companion traceability matrix. The owner's 2026-12-14 requirements override historical plans where they conflict.

## 1. Purpose, boundaries and terminology

DMS is the primary digital register, capture, indexing, review, search, preservation and delivery workspace. Record Room is an additional optional physical inventory/custody module, not a prerequisite for digital records. The same record may link to physical storage when enabled. The application serves government staff, capture operators, reviewers, administrators and auditors; preserve Hindi/English records. Existing design capacity is approximately 2.5 million files (README/overview); validate with representative volumes before production.

- Record: a registry entity, distinct from each scanned page, attachment version, derivative, physical file, batch and e-Office upload attempt.
- Record Number: system-generated public immutable reference, independent of physical address and barcode visibility. Legacy File Number and permanent internal Barcode/RF identity remain preserved during migration.
- Map: **A0 only**, with a distinct UI category, viewer and workflow. A1, A2, A3, A4 and Letter are normal documents, even if the content is a map/drawing. Do not classify by filename, subject, drawing type or user-selected contradictory kind. Existing ambiguous rows require review, not silent destructive migration.
- Capture: acquisition/import of originals. OCR: text recognition after capture, not a substitute for image capture. Indexing: human-validated metadata entry. Verification: record-level maker–checker decision, distinct from existing scan-page/derivative review.
- Batch: a collection of records assigned to capture staff; separate from current scan worklists and custody lots. Upload: e-Office delivery, distinct from local document ingestion.
- Archive: preservation and read access according to permission; not physical deletion.
- Scope exclusions unless separately requested: replace e-Office, ERP/HRMS, legal AI decisions, uncontrolled public access, RFID/3D.

## 2. Baseline architecture and implementation

Source baseline: React 19 + TS, Vite, Tailwind v4, pnpm, React Router, typed service contract (`record-room-frontend/src/services/contracts.ts`), HTTP adapter and localStorage demo. The production authority is ASP.NET Core .NET 10, EF Core SQL Server, private file storage, Hangfire background jobs and SignalR; Redis is optional coordination/cache/backplane. Demo adapter is not a production offline-sync system. Current deployment documentation describes Linux/nginx; Windows single-VM deployment is a new acceptance requirement, not a verified capability. Do not introduce Firebase. Legacy PHP reference is not present in this baseline tree; do not edit if restored.

Main areas of source evidence:

- API root `dotnet-api/src/RecordRoom.Api/`: Api/Controllers, Application/Services, Domain, Infrastructure/Data/AppDbContext.cs, Infrastructure/Auth, Infrastructure/Features, Program.cs, appsettings.json.
- UI root `record-room-frontend/src/`: App.tsx, pages, admin, types/index.ts, services, lib/features.ts.
- Tests: `dotnet-api/tests/RecordRoom.Api.Tests/`, `dotnet-api/scripts/test-api.ps1`, frontend tests. Existing tests establish candidate checks, not evidence of a fresh successful run.
- Review procedure: pin SHA, inspect tree/docs, compare domains/controllers/services to UI, reconcile historical plans, map each requested item to current evidence and acceptance. Review is static; local Git clone failed DNS resolution, so source was read through GitHub. No live database, browser, mobile device or deployment tests executed.

## 3. Actors, scope and authorization (FR-01)

Current fixed roles: Admin, Supervisor, Operator, Employee (`Domain/Enums.cs`, `Domain/Identity.cs`). Current RolePermission/RolePermissionRevision persist grants and revisions; Admin is fixed, catalogue is static; session validator checks active account, current role and open session. Permissions are evaluated on server policies. Current keys include files.view/create/edit/bulkImport, issue.issue/return, locations.view/edit, digitization.view/upload/review, studio.use, employees.view/edit, users.view/edit, audit.view/fileViews, reports.view/export, barcodes.print. Some operations have only coarse or authenticated-only guards; full action coverage is not established.

Target seed roles and suggested default grants (matrix editable by Super Admin; final department scopes require owner approval):

| Role | Default responsibility | Explicit restrictions |
|---|---|---|
| Super Admin | All business screens, configuration, custom roles, permission matrix, recovery administration | Cannot edit/delete audit events or bypass immutable data/integrity or maker–checker rules |
| Administrator | Manage users (except protected Super Admin), departments, masters, approved operations, monitor queues | Cannot elevate self, change protected grants or disable mandatory controls |
| Data Entry Operator | Create drafts, capture when granted, index assigned records, submit, rework | Cannot verify own records or upload to e-Office without explicit separate grant |
| Verifier | Review submitted records; approve/reject/rework; view verification history | Cannot approve records they made; cannot silently alter metadata |
| Upload Operator | View verified records, create/run/retry authorized delivery jobs | Cannot approve records or modify verified versions |
| Viewer | Search, permitted record details, preview; download separately granted | No writes |
| Auditor | Read audit, records, histories and authorized reports/exports | No mutating operations or audit deletion |

Capture Operator is a business capability assigned to Data Entry Operator by default or a custom role with capture permission; no implicit eighth built-in role. Assign by user ID, not role name.

FR-01.1 SHALL provide DB Role, Permission, RolePermission, UserRole (or equivalent relational design), scope and grant revision. Stable IDs, unique normalized names/keys, protected system roles, no grant-by-name trust. One or multiple roles is a design decision; effective scope must never expand by accident. Initial migration maps existing accounts explicitly with preview and rollback, not blanket promotion; preserve audit actor history.
FR-01.2 SHALL allow Super Admin to create/rename/deactivate custom roles, clone a matrix and change individual screen/action grants with audit and confirmation. Protect last active Super Admin and privilege delegation; no user may grant permissions they are not authorized to delegate. A protected Super Admin role may not self-lock out.
FR-01.3 SHALL authorize every API request, document stream, realtime subscription, export, job and resource scope. Deny by default. UI hides disabled or denied controls; direct route/API access still fails. Distinguish view/list/create/edit/delete/archive/download/export/assign/submit/review.approve/review.reject/review.rework/restore/retry/manage. Permission changes revoke stale grants across sessions/nodes; return 401 for invalid session, 403 for denied action, 404 for absent/disabled capability, without exposing protected IDs.
FR-01.4 SHALL provide searchable matrix grouped by screen/action, user effective-permission view, scope preview, audit before/after, and tests with each role, custom role, direct URL, stale JWT, cross-department access and feature toggles.

## 4. Authentication and sessions (FR-02)

Current username/password, salted hash, JWT (configuration expiry default 120 minutes), account Active, login history, logout revocation, demo OTP/PIN/recovery code paths and rate limiting exist. Fixed role enum is still in session validation. No first-login flag, password history, lockout state or refresh token is present in the inspected identity model.

FR-02.1 Secure username/password login; inactive/locked accounts denied with non-enumerating public error. First login and administrator reset SHALL force password change before other protected screens or APIs. Store hash/salt, never plain text; no production demo credentials or demo-only recovery.
FR-02.2 DB-backed password policy: minimum length, complexity, expiry, history depth, failed-attempt threshold, lock duration. Validate both UI and API. Proposed safe defaults (not tender values): 12 chars, rate limiting and threshold 5; policy values require deployment owner confirmation, do not silently force periodic expiry unless policy requires it. Hash historical passwords using appropriate scheme; prevent reuse. Apply policy to create, reset and change; policy edits audited.
FR-02.3 JWT access token and rotating refresh token/session family with configured lifetime, revocation, reuse detection and secure storage; reject expired or revoked sessions. Preserve current server-side logout/role-change checks. Refresh must not extend idle or maximum lifetime incorrectly. Idle timeout based on actual user activity, not background polling; web warning, re-auth, safe draft handling. Admin lock/unlock/reset, revoke sessions, record reason; a self-service password change invalidates appropriate sessions.
FR-02.4 Separate failed credential attempts, lock events, login success, logout, timeout, password change/reset and session invalidation in audit. Never log tokens/passwords. Test expiry, refresh replay, concurrent login, deactivation, changed permissions, idle timeout, forced change and brute force. All password/token/time settings DB-backed except bootstrapping secrets and cryptographic keys in secret management.

## 5. Dashboard (FR-03)

Current DashboardPage and API `/api/dashboard/stats`, `/activity` exist, but `App.tsx` comments out /overview; root redirects to /files. Restore a permitted dashboard route and navigation (home preference may remain Documents if owner chooses).

FR-03.1 Cards: total accessible records, count by configurable lifecycle status, batches in progress, pending verification, pending upload, uploads completed; all from server and scope-aware. Status Master drives labels/colors/order, not fixed UI constants. Define counts as distinct records/batches, not pages or upload attempts. Pending verification = current status Pending Verification; Indexed records ready for submission shown separately. Pending upload = Upload Pending; uploads completed = Uploaded (and archived uploaded records if date-based cumulative metric, label explicitly). Batch count = nonterminal assigned/active batches. Recent activity includes actor/action/entity/time and filters confidential rows; click authorized detail.
FR-03.2 Refresh through SignalR invalidation/refetch with polling fallback; indicate stale/error/loading/empty states; no infinite refresh loop. Test count consistency after transitions, filters, feature changes and concurrent sessions.

## 6. Record registry (FR-04)

Current registry supports paginated search, validation, create, detail, relocation, e-Office reference and delete. `FilesController` lacks general metadata PUT/PATCH in inspected routes. `FilesService` generates RF identity if no barcode, assigns FileNumber from barcode, classifies default A0 as Map but permits explicit contradictory RecordKind. DB Barcode is unique, FileNumber indexed not unique. Current RecordStatus is a physical enum (Available, Issued, UnderDigitization, Missing, Archived), not the required digitization lifecycle.

FR-04.1 Create/view/search/filter/edit records; generate unique immutable Record Number in SQL transaction/sequence, configurable prefix/format (example REC-{YYYY}-{SEQ:8}, proposed only). No reuse after deletion, archive, retry or concurrent create; prefix change affects new records only. Preserve old RF identifiers and legacy File Number as searchable references, unique collisions resolved by migration review. Idempotent create on retry.
FR-04.2 Record detail shows Record Number, old references, institution, department, affiliation/record type, physical size/category, metadata template version, status and reason, actor/time, documents, versions, page count, size, checksum, preview/download, OCR text, verification timeline and e-Office delivery history; physical location/custody only if enabled. Distinguish unknown size/page count from zero; aggregate only selected current versions. Read-only verified data; a material edit creates a new revision and invalidates approval for that revision.
FR-04.3 Master data drives dropdowns, not hardcoded arrays. Department, Institution, Affiliation Type, Record Type, Document Size, Status, configurable other lists. Stable IDs, bilingual labels, uniqueness, active/inactive, ordering, effective dates where necessary. Referenced values cannot be physically deleted; retain history and validate relationship compatibility. Existing location, property, area, pincode, dealer, codal life and subject/year/description fields preserved where used.
FR-04.4 A0-only maps: separate Maps navigation/list/detail/upload/viewer, filters and report category; A1/A2/A3/A4/Letter always normal Docs. Map flag hides Map UI without losing A0 records; when off, approved owner decision needed on whether accessible A0 records remain in generic search (recommended: accessible as archived/record details, no map-specific action). No silent conversion of A0 to normal document. Validate on create/edit/import/mobile/API and migration; preserve existing A0 scan versions. Letter size must be explicit (current types A0–A4/Other). Distinguish FileKind from document size and RecordKind.
FR-04.5 Delete is separate permission; prefer soft delete/retention for records with history, prohibit loss of verification/audit/custody; confirmed irreversible retention only by policy and never audit deletion. Concurrency via record version/ETag or rowversion; field-level validation, conflict response, no lost updates.

### 6.1 Lifecycle / Status Master (FR-05)

Physical custody status, record processing status, page review status, OCR job status, delivery job status and batch status are separate dimensions. Never overwrite physical Available/Issued/Missing when OCR finishes. Current PageStatus = PendingReview, Approved, Rejected, Duplicate, Active, Processing; current record status enum above, derivative review distinct. Target processing lifecycle:

| From | To | Trigger/guard | Actor |
|---|---|---|---|
| none | Draft | Number allocated, minimum creation data; no submission yet | Maker |
| Draft | In Progress | Start capture or work | Maker/capture |
| In Progress | Captured | Required originals present and checksummed; capture queue synchronized | Capture |
| Captured | Indexed | Required metadata validated and saved | Maker/indexer |
| Indexed | Pending Verification | Explicit submit; stable document + metadata revision | Maker |
| Pending Verification | Verified | Approve current revision, review quality/count/metadata; maker ≠ checker | Verifier |
| Pending Verification | Rejected | Terminal decision for revision, mandatory reason | Verifier |
| Pending Verification | Rework | Mandatory reason, route back to assigned maker | Verifier |
| Rework | In Progress or Captured | Authorized recapture or metadata correction; prior decision retained | Maker |
| Rejected | Draft | Optional authorized reopen with reason/new revision; proposed, otherwise terminal | Authorized admin |
| Verified | Upload Pending | Enqueue approved revision, mode snapshot | Upload operator or configured automation |
| Upload Pending | Uploaded | Confirmed external/manual receipt, checksum and attempt identity | Upload service/operator |
| Uploaded | Archived | Retention/archive action, preserve references and access history | Authorized archiver |

Upload failures keep the record Upload Pending and set job Failed; retry never fabricates success. Direct edits after verification require controlled reopen/revision and re-verification. Rejected/Rework cannot upload. Archived records read-only unless explicitly restored under policy; no silent skipping. Capture/import/OCR asynchronous failures must not pretend record is Captured/Indexed. Validate server-side transition table, permission, feature, source status, revision, mandatory remarks, timestamp, idempotency; concurrent transition only one succeeds. Every transition appends history with actor, from/to, reason and revision. Status Master permits bilingual label/color/order and controlled transition configuration; stable system semantic codes and mandatory safety gates cannot be removed/renamed by UI. New status additions require explicit allowed edges, no orphan/terminal bypass; existing records retain status history.

## 7. Batch management (FR-06)

Current Digitization worklist, custody groups and per-file scan review exist; domain explicitly says no employee batches. Existing batch-like labels in frontend must not be treated as a durable assignment model.

FR-06.1 DB Batch, BatchRecord membership, BatchAssignment, BatchStatusHistory; unique batch number, institution/department, capture source, priority, planned/actual dates, assigned operator, counts and remarks. Create empty/open batch, add/remove eligible records with permission, prevent conflicting active assignments (policy may permit split work with explicit scope), assign/reassign with reason and notify operator. Mobile app lists only own authorized active assignments.
FR-06.2 Proposed batch statuses Draft → Assigned → In Progress → Ready for Review → Completed, plus On Hold / Cancelled. Assigned after eligible records+operator; In Progress on first capture; Ready when all required captures/indexes submitted; Completed only when required verification and configured delivery milestones satisfied. Rework reopens relevant batch; cancellation preserves history and already saved documents. Batch progress count distinct records, pages, captured/indexed/verified/rejected/rework/uploaded, failed queues, source and assignee. Batch assignment and record lifecycle remain independent.
FR-06.3 Filters, pagination, bulk assignment with per-record result; no batch completion if outstanding required records. Test reassignment while offline, duplicate membership, counters under concurrent capture and access scope.

## 8. Capture, uploads and scan processing (FR-07)

Current desktop/web upload and Studio pipeline: private attachment storage, versioned original pages, import PDF, append/replace staging, order separate from physical page number, original/processed assets, DPI/enhancement fields, PDF build and review, background OCR. The tree contains no separate native mobile project; existing web scan route/PIN APIs are not a camera/offline app.

FR-07.1 Provide mobile capture: assigned batch/record selection, camera permissions, live document-edge detection, manual four-corner adjustment fallback, automatic crop/perspective correction/deskew/contrast/grayscale/B&W, preview and revert; preserve original and processed image, record transformation metadata. Distinguish capture from barcode scanning; camera capture must work when barcode is disabled.
FR-07.2 Multi-page session: add, reorder, delete, rotate, retake; page identity stable, visible count, confirm destructive changes; PDF generation in display order, readable text layer where OCR available. Handle A0 via approved large-format scan/import, not assume ordinary phone camera meets quality. Original scans remain immutable. OCR Hindi/English/mixed, selectable Tesseract/PaddleOCR; low confidence/failed recognition flagged for human review, no fabricated text.
FR-07.3 Local encrypted offline queue with assigned-record snapshot and minimum metadata; persist across app kill/reboot, retry when connectivity restores subject to OS background scheduling; display Queued/Uploading/Paused/Failed/Completed, per-job progress, manual retry/cancel before completion, no duplicate uploads. Reauthenticate on expiry; no upload as wrong user after logout/reassignment; conflicts require human resolution. Idempotency key, resumable chunks with offsets/checksum, HTTPS, final server verification, clear local data only after acknowledgment and retention policy.
FR-07.4 Supported file types default PDF/JPG/JPEG/PNG/TIFF; DB configured allowlist and maximum default **50 MB (50,000,000 bytes unless purchaser confirms MiB)**. Existing ceiling 48 MiB (50,331,648 bytes) is configuration-bound; reconcile exact units, proxy/request limits and storage policy. Validate signature/mime/extension, corrupt files, empty pages, oversize, malware/quarantine where required, path traversal and safe names; no partial visible record on failed upload. Streaming/resume, bounded memory, checksum SHA-256, no base64 whole-file requirement. Show clear errors in both languages.
FR-07.5 Studio page order, insert/duplicate/replace/delete/rotate/enhance, compare original/processed, review approved-page removal guard, optimistic revision. Build immutable versioned PDF from approved pages, OCR layer with provenance, compression copy retains original and needs review. Upload/studio jobs report durable progress and preserve saved manual text on blank/failed rerun. Existing code's latest commit treats old attachment pages with OcrProcessedAt as machine unless corrected/manual; unknown legacy text without proof preserved. No OCR on reader open. Explicit reruns and corrections audited, selected version/source retained.
FR-07.6 Test offline 10+ pages, app restart, network break, retry replay, reassignment, file-type/size boundaries, A0 separation, camera deny, manual corners, OCR mixed pages, checksum, concurrent reorder/replace, approved-page protection, slow upload and queue cancellation.

## 9. Metadata & indexing (FR-08)

Current fixed record fields and department table, OCR text and search exist. No configurable template/value model in inspected DbContext.

FR-08.1 DB-driven template versions linked to Affiliation Type / Record Type (with defined precedence; reject ambiguous active template), field keys, order/section, bilingual label/help/error, data types text/number/date/dropdown/multiselect/Boolean, required/optional, min/max length/range, pattern, options/master, default and conditional visibility if needed. Stable codes, no unsafe executable rules. Existing records bind to template version; schema change creates version, no loss of old data.
FR-08.2 Maker can save partial Draft and resume, capture first or index later; required fields enforced on Indexed/submit, not partial save. Server is authoritative, rejects invalid values, inactive options for new entries, incompatible types and missing required fields. Persist normalized typed values and index searchable fields; retain original display labels/version for audit. Unsaved warning, field-level errors, focus first error, keyboard navigation, bilingual Hindi/English labels.
FR-08.3 Test template linkage, inactive values, version change, Unicode, date/time formats, required rules, draft resume, concurrent edits and search by arbitrary indexed fields.

## 10. Maker–checker verification (FR-09)

Existing review queue is scan/page/derivative-oriented with approve/reject and review preconditions; no record-level lifecycle/metadata decision history proven. Do not conflate page Approved with record Verified.

FR-09.1 Verification queue of Indexed and Pending Verification scoped to verifier; Indexed is visible readiness but only submitted Pending Verification can be decided. Show record number, batch, maker, age, document versions, OCR, pages, metadata, prior remarks; filter by department/status/date/assignee. Compare original/processed and check document quality, metadata accuracy, page count and checksums. Reuse existing viewer rather than duplicate reader.
FR-09.2 Approve, Reject or Send for Rework on current revision. Reject/Rework require nonblank reason; optional approval comment; prohibit self-verification even for Super Admin unless separately approved legal policy (default no). Decision transaction updates status, immutable history, notification and queue; stale revision, duplicate action, lost assignment rejected. Rework assigned back, highlight reason; resubmit new revision; prior history visible. Record-level history includes verifier ID/name snapshot, decision, remarks, time, source revision, before/after status; no history edits/deletes.
FR-09.3 Test all paths, same-person denial, missing reason, stale review, multiple verifiers, post-approval edit, upload gate, visibility, audit.

## 11. e-Office delivery (FR-10)

Current EOfficeReference field, update endpoint, Linked/Not linked filters, PDF export/reference copy exist. This is tracking a reference, not an integration queue.

FR-10.1 Settings DB supports mode Manual, File Export, REST API, SFTP, validated connection/credentials references, allowed endpoints, destination path, timeouts, retry limits and mapping profile. Super Admin changes without restart; each job snapshots mode/config version (secrets referenced securely, not logged). Do not assume purchaser API/SFTP contract or credentials; obtain integration specs, sandbox and authorization before live delivery.
FR-10.2 Queue only Verified current revisions with approved artifacts. Job states Pending → In Progress → Succeeded / Failed; retry Failed → Pending with new attempt and stable idempotency; optional Cancelled before external delivery, never cancel a confirmed success. Track attempt count, started/finished, actor, payload checksum/record revision, external receipt/reference, redacted error, counts. Manual success requires operator confirmation and external reference/proof; File Export success distinguishes package creation from confirmed receipt (delivery success only when receipt confirmed). API/SFTP use validated response/receipt or explicit reconciliation; ambiguous timeout not auto-success and avoid duplicate remote creation. Backoff/retry, manual retry, no secret exposure, no duplicate delivery for same destination/revision.
FR-10.3 Queue filters and drill-down, pending/in-progress/succeeded/failed totals, progress/retry, authorized exports, notifications, audit. Disabling integration hides screen/actions and pauses scheduling; preserve existing jobs/history and require explicit resume/reconciliation. Test each mode, bad credentials, timeout, partial transfer, repeated request, external duplicate, feature off, approved version changed.

## 12. Search & retrieval (FR-11)

Existing `FilesService.ListAsync` supports metadata/FTS with fallback, RF/file/e-office identifiers, OCR search, filtering by department/status/kind/type/e-office link/location/area and stable pagination/sort. Broader requested filters require new data model.

FR-11.1 Advanced filters: Record Number, Institution, Department, Affiliation Type, Status, dates (created/captured/verified/uploaded explicitly), captured by, verified by, indexed field/value, record kind and size, batch; AND across filters, explicit multi-select semantics; free-text across authorized metadata and OCR. Scoped filtering before search snippets, counts and export. Server pagination, stable sort/tie breaker, clear/reset, empty/error/loading, one-click detail/preview/download subject to distinct permissions.
FR-11.2 Search index updated after metadata/approved OCR changes, version policy documented; no deleted/restricted data snippets. FTS fallback and index lag indicated when relevant. Test Hindi/English/mixed, invalid filter, dates, 2.5M records performance, no unauthorized leak, stable pagination, exported vs visible scope.

## 13. Reports (FR-12)

Current definitions: issue register, return register, movement log, file registry, digitization progress, login history, location occupancy, overdue files; CSV output in ReportsService. Existing reports scoped by feature flags, but requested XLSX/PDF and filters need verification/implementation.

FR-12.1 Operational reports: productivity by operator and period (records/pages separately), batch status, verification summary (decisions + unique records), upload status (jobs vs attempts), rejection/rework reason analysis, user activity and audit; preserve relevant physical reports behind feature flags. Every report supports date range, department, user, status where semantically applicable; label unavailable dimensions rather than silently ignore. Role/scope enforced in data query and export.
FR-12.2 XLSX native workbook and PDF, not CSV renamed. Headers, filter criteria, generated timestamp/actor, totals, page numbers where needed, Hindi font support, escaped spreadsheet formulas; background generation for large sets, progress/error and authorized download, export audit. Test empty results, counts, filters, Unicode, large data and permission.

## 14. Audit (FR-13)

Current AuditWriter, AuditEntry, login history, file-view and document-access auditing exist. Program.cs schedules audit retention; mandatory immutability requires inspection/removal of any pruning behavior for audit events. Login history session row update is distinct from immutable audit event stream.

FR-13.1 Append-only audit for every create/update/delete/view/download, login/logout success/failure, password changes, verification, e-office jobs, settings/permission/master changes, exports, feature changes, failed security-sensitive actions. Event ID, actor ID/name/role snapshot, UTC time, action, entity/id/revision, result, request correlation, redacted before/after, reason, channel and client/IP as allowed. No passwords/tokens/document content in logs. No sampling/throttling of required events that loses required per-action evidence; avoid duplicates from same logical action with correlation.
FR-13.2 No update/delete of audit events even by Super Admin. Separate database writer insert/read-only privileges, deny update/delete, no cascade deletion, migration/restore controls, append-only verification and optional tamper-evident hash/export to protected archive. Existing scheduled retention must not delete immutable audit entries; if archival is legally allowed, owner-approved immutable copy and traceable policy, not destructive pruning. Separate mutable session/operational telemetry from audit. Application admins cannot alter audit via API/UI.
FR-13.3 Auditor filters/search/export, scope rules, paginated results, immutable history per record, safe redaction. Test direct API/database principal update/delete denial, attempted tamper evidence, user deletion, backups/restores and failed actions.

## 15. Administration, masters, settings and feature switches (FR-14)

Current Users, Employees, Departments, Locations, Bulk Import, Maps, Audit, Settings screens. Current FeatureSettings rows override config, flags barcode/recordRoom/maps/support, default fallback off in code; historical barcode docs say default on and are stale. Current Settings page hardcodes Admin and can be deployment-locked; API writes use users.edit for features and fixed Admin for OCR. Target changes must be Super Admin controlled.

FR-14.1 User management create/edit/activate/deactivate/lock/unlock/reset, role and department assignment, effective scope, search, safe last-admin guard and audit. Roles and matrix as FR-01. Master CRUD with bilingual labels, stable IDs, active/inactive, reference protection; Status Master controlled transitions as FR-05.
FR-14.2 DB-backed typed settings grouped Security, Session, Identity, Record Number, Capture/Storage, OCR, Workflow, Integration, Feature Visibility, UI/Language, Reports and Backup policy. Validation, value/default/effective value, role, version, audit, concurrency and apply without restart. Secrets stored as encrypted references, never exposed; bootstrap DB connection/signing keys/storage mount and deployment trust configuration may require infrastructure provisioning (exception to confirm, not falsely promise arbitrary hot swap). Path change validated with safe migration, not orphan existing blobs. All business-configurable paths/sizes/prefixes/timeouts/policies/labels/integration parameters DB-managed; secret material handled securely.
FR-14.3 Super Admin feature switches. When barcode disabled **nothing barcode-related is visible**: menu/routes, cards, form labels/inputs, search hint, list columns, filters, actions, keyboard shortcuts/command palette, mobile scan/print, exports/reports, permission editor, error text and empty-state messaging. Barcode endpoints 404; keep internal legacy IDs, files, issue/return, OCR, maps, search, record numbers, upload, batch and all core DMS flows functional. No compulsory barcode, regenerate display using Record Number; turning on restores existing mapping/history. Do not equate camera document capture with barcode scanner. Test both states and every dependent screen/API/report; old open tabs refresh, direct URLs denied, pending work preserved.
FR-14.4 Other suggested switches: physical Record Room, A0 Maps, Support, advanced OCR engine selection, e-Office integration, optional batch/mobile capture features (only if deployment contract allows), optional compression/advanced reports. Mandatory security, audit, record identity, core register, integrity and required maker–checker cannot be disabled by ordinary feature switch. Explicit dependency matrix: disabling Record Room does not disable DMS; disabling Barcode leaves Record Room usable by record number; maps independent of barcode; switching off e-Office pauses jobs and prevents new actions, with visible administrative reconciliation; disabling OCR means manual indexing still available only if contract permits. For tender-required modules defaults enabled unless purchaser approves exemption. Switches are non-destructive, runtime, scoped consistently on web/mobile/API, audit previous/new values, handle in-flight jobs and caches. Config endpoint exposes only safe flags.

## 16. Existing physical Record Room (FR-15)

Retain independent physical module: rooms → sections → storage units/almirahs → shelves, areas, layout revisions, occupancy/approximate position, file relocation, issue/return desk, movement log, barcode label center (when enabled), custody intake/reconciliation/return/sign-off, bulk import validation/commit. Current room statuses Operational/Restricted/Maintenance; storage Active/Maintenance/Inactive/Decommissioned. Physical RecordStatus Available/Issued/UnderDigitization/Missing/Archived; issue states Issued/Overdue/PartiallyReturned/Returned; movement kinds Issue/Return/LocationChange/Digitization/FileCreated/Relocation; employee Active/Inactive/Retired. Distinguish receipt status from each file line: partial return keeps receipt open for outstanding lines, prevents duplicate active issue; returned file available subject to other physical holds. Overdue job based on due date, not lifecycle verification. Location guard prevents invalid or inactive hierarchy placement/deletion of referenced structures. Issue uses borrower, dates, due date, purpose/remarks, selected files and receipt; return line(s) with condition/notes; movement and audit appended. Custody intake counts, reconcile mismatch with reason, return partial counts with sign-off and history; not same as batch. Bulk import two-phase validate/commit, row errors, duplicate prevention and idempotency; do not require barcode when off. Preserve physical history when feature disabled. See baseline controllers/services; exact field-level guards require runtime acceptance.

## 17. Cross-cutting interface and data behavior

All pages: permission and feature aware menus/actions, consistent loading/skeleton, empty/error states, retry, confirmation for destructive changes, form errors, pagination, accessible keyboard/focus, responsive layout, timezone display, unsaved changes guard, stable URL for detail and deep-link selection. Use reusable components and existing theme. Bilingual English/Hindi throughout, including mobile, navigation, form, master labels, validation, notifications, date/number labels and report headers; stable language-neutral identifiers, user language preference, fallback documented. OCR language is separate from UI locale.
API: OpenAPI/Swagger documented schemas, auth/security, paging/filtering, validation envelope, status codes, idempotency and concurrency, examples and file streaming; versioning/backward compatibility. HTTPS only in production; no credentials in client, signed short-lived/private document access with permission checks. Avoid query-token leak; redact logs. Server handles UTC, UI local time.

## 18. Nonfunctional requirements (NFR)

| ID | Requirement and acceptance |
|---|---|
| NFR-01 Security | HTTPS, salted password hashing, JWT/refresh, RBAC, lockout, immutable audit, OWASP Top 10 controls, CSRF appropriate to token storage, XSS/SQLi/SSRF/path traversal/file validation, secrets management, security scan and negative access tests. No demo auth or public HTTP production. |
| NFR-02 Performance | Typical authorized web page renders under 5 s; specify representative data/network/hardware and measure p95 from navigation to usable content, not just API. Streaming mobile upload with resume, bounded memory, indexed queries, stable paging, background large jobs and reports. Load test concurrent users/uploads and 2.5M metadata records, Hindi OCR and A0 files. |
| NFR-03 Availability | 99% business-hours uptime, business schedule/measurement window and exclusions purchaser-approved; health/readiness monitors, alerts, retry/backoff and restart recovery. Single VM is not HA; document recovery. |
| NFR-04 Scale | Deploy on one Windows Server VM with SQL Server, API service/IIS or equivalent, web static hosting, private storage, persisted Hangfire, OCR runtimes/fonts; provision later multi-node API/workers, shared storage/DB, Redis/SignalR coordination without code rewrite. Test restart, worker failure and multi-node config/permission invalidation. |
| NFR-05 Integrity | DB FK/unique constraints, transaction boundaries, optimistic concurrency, immutable originals, SHA-256 checksums on ingress and verified restore, no orphan bytes or duplicate logical jobs. Validate migration and backup. |
| NFR-06 Backup | Daily DB and document backup coordinated consistency point, encryption/access/retention, off-host copies, restore runbook and periodic restore drill with checksum, audit and OCR/job reconciliation. Define RPO/RTO with purchaser; no claim of tested recovery without evidence. |
| NFR-07 Localization/accessibility | English/Hindi UI and data-driven labels/errors, Unicode data/search/exports, keyboard-accessible core flows and legible responsive UI. |
| NFR-08 Observability | Structured redacted logs, correlation, queue health, worker heartbeat, storage capacity, readiness, failure metrics, time synchronization and alerts; no PII/secret leakage. |
| NFR-09 Maintainability | .NET + React typed contracts, schema migrations and rollback plan, automated unit/integration/E2E tests, API docs and current SRS; opt-in [CI] marker for heavy checks, docs-only commits do not intentionally trigger heavy CI. |

## 19. Implementation order and acceptance gates

P0: stabilize baseline, immutable audit vs retention, production HTTPS/demo isolation, DB identity/roles/session policy and permission enforcement; schema migration plan with backups; record number, A0 normalization and lifecycle transition engine. P1: master/metadata templates, indexing, record verification, feature dependencies, dashboard/batches/search; test end-to-end maker/checker. P2: mobile capture/offline/resumable uploads, robust queue; e-Office modes after purchaser contract; XLSX/PDF reports, bilingual UI. P3: Windows deployment, scale/restore drills, hardening, complete acceptance. Dependencies may require parallel planning; security/integrity cannot be deferred for production.

Each work item: read baseline + traceability row, implement smallest vertical slice including SQL/API/UI/tests, test negative paths and flags, update SRS evidence, commit with descriptive name; no application change is authorized by this documentation-only pass. Keep existing behavior except explicitly changed requirements. Do not edit docs/docs-og. Open decisions: purchaser e-Office contract, exact size unit, retention, role migration and scope, batch completion gate, archive/reopen policy, feature defaults and A0 when maps off, Windows sizing/RPO/RTO, language translations, PDF/A requirement and licence. Record decisions in SRS revision history, not scattered TODOs.

## 20. Verification status and review log

- Pass 1: branch heads, latest commit diff, repository tree, README, AGENTS, overview, scope, architecture, data model, security, barcode switch and OCR docs inspected; conflicts recorded.
- Pass 2: domain enums/entities, DbContext, identity/auth/session, permission and feature services, record/operations/document/verification controllers, frontend routes/types/settings, reports and startup configuration inspected; target requirements drafted.
- See §21–22 for the subsequent source and documentation reconciliation. No fresh runtime test claim.


## 21. Baseline screen and action inventory (revisit)

This section records existing navigation, not proposed routes. Names/guards are from `record-room-frontend/src/App.tsx`. Main user journeys remain in §6–16. Use the source permission keys until a reviewed migration replaces them.

| Current screen / route | Current read guard / feature | Existing actions and handoff | Target change |
|---|---|---|---|
| Login /login | Public | Username/password; demo mobile/recovery paths; store session, resolve protected deep link | First-login password change, refresh, idle, lockout |
| Documents /files (home) | files.view | Paginated register, filters, view, create if permitted, actions by grant | New record lifecycle, templates, batch and verification status |
| New /files/new | files.create | Validate input, generate identity, optional attachment/import, optional shelf | Number allocation independent of barcode, master-driven forms, Letter and strict A0 |
| File details /files/:fileId and /details | files.view | Metadata, physical details/history, e-office reference, tabs | General authorized edit, versioned metadata, record history |
| Document /preview and /scan | files.view | Attachment/derivative version selection, preview, open/download, page text | Distinct download permission, record verification binding |
| OCR /ocr | files.view | Attachment or workspace source, read persisted OCR, rerun and correct with upload grant | Retain source identity, no rerun on read, bilingual UI |
| Studio /studio | files.view + studio.use | PDF import, page manipulation, OCR, enhancement, build and compression | Preserve original and accepted PDF; gate capture/review mutations separately |
| File Map /map, /maps and /admin/maps | files.view + maps | Versioned map scan/import/preview | A0 strict server and UI validation; ordinary sizes remain documents |
| Search /search | files.view | Query/filter/page, detail navigation | Institution, affiliation, date/user/template field filters |
| Overview /overview | Route commented out | Dashboard component and API exist | Restore accessible route and scoped lifecycle cards |
| Digitization /digitization | digitization.view | Worklist, batches-like views and custody tab; jump to record/Studio/review | Actual durable batch assignment; new record states |
| Review /review and /review/:fileId | digitization.view (decisions separately guarded) | Group by record, inspect page/derivative, approve/reject | Record-level maker-checker, mandatory rework reason, no self-approval |
| /custody | redirects to digitization?tab=custody | Intake, reconciliation, partial return and sign-off | Preserve independent custody history |
| Rooms /rooms, /rooms/:roomId | locations.view + recordRoom | Browse hierarchy and shelf occupancy, manage if permitted | No dependency for digital creation; preserve physical IDs |
| Issue /issue | issue.issue OR issue.return | Desk search/scan, borrower/receipt, issue/return | Work without barcode; split read/write grants |
| Return /return | issue.return | Return selected receipt lines | Support partial returns; protect custody state |
| Movement /movement | issue.issue OR issue.return | History and filters | Separate read permission/scope |
| Barcode /barcodes | barcodes.print OR files.view + barcode | Labels and print jobs | Entire capability invisible when off; view/print distinct |
| Scan /scan | digitization.upload + barcode | Barcode validation/lookup | Not mobile document capture; disable only barcode scanner |
| Reports /reports | reports.view | Definitions, results, CSV export (reports.export) | XLSX/PDF, operational filters and job status |
| Settings /settings | authenticated; controls restricted | Interface, feature visibility, OCR engine, deployment card | Super Admin controls, typed DB settings and policy |
| Support /support | support | Support/inquiries | Keep optional; distinct scope/actions |
| Admin Users /admin/users | users.view | User create/edit/delete, editable existing matrix | Dynamic roles, lock/unlock/reset, protected admins |
| Admin Employees /admin/employees | employees.view | Directory CRUD | Preserve employee/user separation, scope and PII |
| Admin Departments /admin/departments | employees.view | Department CRUD | Master references, bilingual labels and safe deactivation |
| Admin Locations /admin/locations | locations.view + recordRoom | Location configuration | Optional physical module |
| Admin Bulk Import /admin/bulk-import | files.bulkImport | Validate/commit, row errors and history | Map/record/template/master validation, idempotency |
| Admin Audit /admin/audit | audit.view | Audit, file views, login history, filters | Append-only mandatory audit, paginated full scope, export |
| Proposed new routes | not current | Roles/Master/Batch/Mobile capture/Verification/e-Office settings & queue | Add only when required grants and APIs exist; integrate current screens to avoid duplicates |

### 21.1 Current data and asynchronous states

| Dimension | Current source state | Trigger / notes |
|---|---|---|
| Physical record | Available, Issued, UnderDigitization, Missing, Archived | Separate from new FR-05 status; new migration must not reinterpret these as digitization progress |
| Issue receipt | Issued, Returned, Overdue, PartiallyReturned | Overdue sweep updates eligible receipts; file lines independently returned |
| Scan page | PendingReview, Approved, Rejected, Duplicate, Active, Processing | New logical page pending; versioned duplicate possible; upload marks Processing; worker resolves; review uses expected workspace revision; approval/rejection distinct from PDF review |
| Approved scan | Approved / Active | OCR text and image edits blocked; approved removal currently Admin only; target tighter protected permissions and preservation |
| Map page | PendingReview, Approved, Duplicate etc. (PageStatus) | Add/replace version, approved prior rows marked Duplicate by existing service; current AddMapAsync does not verify A0 category |
| Derivative | Pending approval plus approved/rejected outcome | Build/Compress creates separate deliverable, preflight exact source, reviewer approves/rejects; no record-level Verified implication |
| Attachment OCR | Queued, Running, Completed, Failed | DocumentOcrJob tracks page counts/outcomes, attempts, heartbeat, selected engine/language/model, revision |
| Scan OCR | Queued, Running, Completed, Failed | Selected original/processed source revision; correction conflict protection |
| Studio PDF import | Requested, Queued, Running, Completed, Failed | Append or Replace, durable raster checkpoints; replace staged until safe publication; heartbeat/failure cleanup |
| Barcode jobs | Queued, Printed, Cancelled | Printed cannot cancel; gated by barcode |
| Login | Success, Failed, SignedOut | Existing LoginHistory row stores session attribution/logout, distinct from immutable audit |
| Room/storage/employee | See §16 | Active ancestor checks; inactive locations cannot accept files |

### 21.2 Current service workflows (revisit code)

1. Register: `FilesService.ValidateCreateAsync` checks required barcode when enabled, RF grammar/duplicate, e-Office reference length and active location ancestors. `CreateAsync` allocates a legacy barcode if absent, writes FileNumber = barcode and defaults A0 to Map unless explicit kind supplied. DB unique Barcode protects identity; FileNumber not unique by schema. Keep validation and persistence transactional; add independent record number and master-driven edit (FE-32/BE-10B).
2. Attachment: `RecordFileDocumentsController` POST validates upload; original stored private with generated key/checksum/version, optional Studio import and background OCR. GET lists/version content and OCR snapshot; PUT page correction and POST jobs are separate from reader. On failure keep previous accepted bytes/text. Jobs must be scoped to exact record/document/version.
3. Scan: `FileScansService.AddAsync/AddDocumentAsync` validates page >=1 and allowed size, persists a new version or fills empty row, marks Processing when bytes saved, records idempotency receipt. `SaveOcrTextAsync` denies edits to Approved/Active; `ReviewAsync` requires workspace revision and rejection note. `ScanStudioService` validates complete order membership, source/workspace revisions and lock before reorder/replace/reset/enhance. Build creates derivative with immutable lineage. Do not bypass approval by editing or deleting source.
4. Physical: `IssuesService`, `CustodyService`, `LocationsService` and `FileRefs` retain exact lookup and atomic operations. `RecordRoomJobs.MarkOverdueReceiptsAsync` updates receipt state. Rework and delivery must not automatically change issue or custody state.
5. Search: `FilesService.ListAsync` filters/paginates on SQL; prefix identifier match ranked first; OCR source and latest-version rules require regression against gap BE-06. No configurable indexed metadata table yet.
6. Audit: **Confirmed blocker** `Infrastructure/Jobs/RecordRoomJobs.cs::PruneOldAuditAsync` explicitly selects old Audit rows and calls `db.Audit.RemoveRange(audit)`; Program.cs schedules audit retention. `DocumentAccessAudit.RecordAsync` checks recent rows and treats audit errors as nonfatal. This conflicts with per-action immutable audit. Keep current deployment data, replace prune with approved non-destructive retention, and define fail-closed or durable audit-outbox policy for protected actions.
7. Dashboard: `ReadService.DashboardStatsAsync` caches 30s; counts issued/overdue/borrowers, scan PendingReview/Approved, total and mapped records. Activity is cached movement events (20s), not all actions. Real-time invalidation exists; new lifecycle/batch counts require new data and permission-filtered queries.
8. Map: `UploadsService.AddMapAsync` resolves file reference, validates page/name/size, versions rows and marks older approved duplicates; upload fills scan-less row or creates new version; delete removes row and audits. No explicit A0 check observed in this method. `PrivateDocumentStore` currently allows PDF/JPEG/PNG/GIF, signature checks, 48 MiB hard clamp; TIFF not accepted. Add allowlist + TIFF processing and verify native preview conversion.
9. Current bulk import and barcode services are separate from target capture batch and delivery queue; reuse idempotency and validation patterns, not status/model semantics.

### 21.3 Existing API groups and explicit current limitations

Prefixes below are actual controller routes; consult Swagger and controller source for complete parameters. Proposed operations in §3–15 are not existing endpoints.

| Prefix | Observed operations / policy |
|---|---|
| /api/auth | POST login, otp/request, otp/verify, pin, recovery/request, recovery/complete, logout; GET me; no refresh or change-password route in AuthController |
| /api/config | GET safe config; GET/PUT features (users.view/edit), PUT ocr-engine (fixed Admin) |
| /api/permissions | GET matrix (users.view), PUT {role}/{permission} (users.edit); no role CRUD |
| /api/files | GET list/departments/count/by-shelf summary/{id}/by-barcode; POST validate/create/relocate; PUT e-office-reference; DELETE {id}; general metadata update not present |
| /api/files/{fileId}/documents | GET list/content/ocr/ocr snapshot, import/OCR jobs by latest/id and failed import list; POST upload/import jobs/ocr/jobs; PUT ocr/{pageNo}; DELETE document; view/upload/edit policies |
| /api/files/{fileId}/pdf | GET list, preflight, content; POST build and derivative review; DELETE derivative; alias /api/derivatives/{id}/review/content |
| /api/digitization | GET worklist/review-queue with digitization.view |
| /api/issues | GET list/borrowers/overdue/next-receipt-number/detail; POST issue/return with action policies; several reads authenticated-only in controller |
| /api/movements | GET list/page/file history; individual policies need review |
| /api/dashboard | GET stats/activity; existing authenticated reads |
| /api/custody | GET list/returns; POST intake/reconcile/sign-off/return with review policy |
| /api/audit | GET logs/file-views/login-history/actors; audit.view plus file-view policy |
| /api/users, /api/employees | GET list, POST create, PUT update, DELETE; employee GET detail/departments; roles still enum |
| /api/admin/maintenance | POST attachment-ocr-sidecars/backfill (fixed Admin) |

Other existing controller groups for locations, content/maps/barcodes/reports, compression and departments must be kept in Swagger inventory. Do not infer coverage from route names. Future contract needs record lifecycle, role CRUD, session refresh/password policy, status/master/template CRUD, batch assignments, resumable upload protocol, record verification and e-office delivery endpoints.

## 22. Reconciliation of prior documentation and acceptance

The historical PRD contains earlier target entities, more extensive physical hierarchy, AI search and design options. It remains source context, not evidence of implemented features. Historical plans have conflicting claims (frontend-only, fixed RF number, barcode default on, outdated role and status definitions). This SRS supersedes these for the new target. The 2026-12-10 GAP-IMPLEMENTATION-STATUS and MANUAL-TEST-PLAN report API 267 pass/2 skip, SQL smoke 362/362, live API contracts 24/24, frontend 258 pass/30 skip and both builds passing for core code at `025f914`; this is prior recorded evidence, not a fresh run or certification of the later OCR fix. No browser acceptance was reported. Full 53-task tracker still has 3 done, 5 build-pass, 45 partial; preserve those independent IDs and status. User's new requirements explicitly reopen bilingual UI (N9/FE-26) and audited metadata edits (N11/FE-32/BE-10B) for requirements planning; unrelated N1–N11 proposals remain deferred, not blanket approved.

See [SRS traceability matrix](SRS-TRACEABILITY.md) for item-by-item status, exact code paths, priority, dependencies and acceptance checks. See [documentation index](README.md) for active and historical documentation. The source tree for docs/docs-og is protected and was not modified. Its binary originals were inventoried but not content-extracted; original proposal wording beyond the owner-provided clauses is not independently certified here.

### 22.1 Review log, continuation

- Pass 3: revisited gap reports, checkpoint status, manual plan, historical PRD/roadmap, deployment and backup documents, legacy ignore docs and design skills. Verified documented test limits and deferred feature boundaries.
- Pass 4: revisited source for audit pruning, document-access deduplication, storage formats/limits, map validation, dashboard counters, scan review, Studio mutation guards and queue states. Added concrete blockers and current screen/API inventory.
- Static review limitations: repository file tree enumerated and targeted source/document passages inspected, not a full line-by-line review of every large file, test or binary. No local clone/build available in this session. Unknowns explicitly marked in traceability; finish runtime acceptance and full source review before release.
