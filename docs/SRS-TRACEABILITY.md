# DMS SRS — requirement traceability and gap assessment

Baseline: [3a3f8891](https://github.com/j1qwerty/DMS/commit/3a3f8891d5a77efc487ed1e53b743f0511c16f41), v2c, 2026-12-11. Reviewed 2026-12-14. Parent: [SRS.md](SRS.md). This is a static source assessment, not a new test result. Implemented = relevant code present, not acceptance certified; Partial = related code but target not met or unproven; Missing = no target model/route/implementation identified; Conflict = existing behavior contradicts explicit requirement; Verify = environmental or coverage evidence missing. Priorities P0 release/security/data, P1 core workflows, P2 extensions, P3 operational validation; numbering reflects the latest owner clauses, not existing FE/BE task IDs.

Source path shorthand: **A/** = `dotnet-api/src/RecordRoom.Api/`; **W/** = `record-room-frontend/src/`; **S/** = A/Application/Services/; **C/** = A/Api/Controllers/; **D/** = A/Domain/; **I/** = A/Infrastructure/. Paths below refer to the pinned baseline, not proposed paths. Negative findings refer to inspected models/routes and tree; a complete runtime/line-by-line acceptance is outstanding.

## 1. Clause-by-clause assessment

| ID / SRS | Requested requirement | Current status and source | Required implementation / acceptance | Priority |
|---|---|---|---|---|
| RB-01 / FR-01 | Granular per-screen RBAC | Partial — W/App.tsx, W/layouts/RouteGuards.tsx; S/PermissionService.cs static catalogue | Inventory every route and its permission, hidden navigation + direct route denial, custom role matrix | P0 |
| RB-02 | Granular per-action RBAC | Partial — C/FilesController.cs uses files.edit for delete/relocate/reference; C/OperationsController.cs some authenticated-only reads | Separate all actions incl download/delete/assign/verify/export, scope every service and realtime; negative direct API tests | P0 |
| RB-03 | Seven named roles | Conflict — D/Enums.cs only Admin/Supervisor/Operator/Employee; W/types/index.ts fixed roles; I/Auth/SessionStateValidator.cs enum | DB seed seven roles, reviewed account migration, no escalation; role and UI acceptance | P0 |
| RB-04 | Super Admin creates new roles | Missing — C/PermissionsController.cs matrix/grant only; S/PermissionService.cs fixed role array | Role CRUD, protected roles, last-admin guard, custom-role auth | P0 |
| RB-05 | Super Admin edits matrix | Partial — existing users.edit matrix; Admin fixed, W/admin/UsersPage.tsx route | Super Admin-only authority; screen/action/department scopes, revision invalidation | P0 |
| RB-06 | All role/permission mappings in DB | Partial — D/Configuration.cs RolePermission/Revision; D/Identity.cs enum role; Admin fixed/code defaults | Persist role catalogue, user assignment and every effective grant; migrate, constraints, explicit empty set | P0 |
| AU-01 / FR-02 | Secure username/password | Implemented in source — C/AuthController.cs, S/AuthService.cs, I/Auth/PasswordHasher.cs | Keep, verify HTTPS and real credential policy; production demo isolation | P0 |
| AU-02 | First login forces password change | Missing — D/Identity.cs AppUser fields and C/AuthController.cs lack flag/change endpoint | MustChangePassword, restricted session, change endpoint, block protected API before change | P0 |
| AU-03 | Minimum password length configurable | Partial — S/AuthService.cs recovery length check fixed 8 | DB policy, validate create/reset/change, boundary tests | P0 |
| AU-04 | Complexity configurable | Missing in inspected identity/policy model | DB rules and bilingual errors, backend tests | P0 |
| AU-05 | Password expiry | Missing — AppUser no changed/expiry fields | Policy/changed-at, expiry transition and forced change | P0 |
| AU-06 | Password history | Missing — DbContext has no history entity | Secure hash history, reject reuse, retention and migration | P0 |
| AU-07 | Lockout threshold/duration | Partial — rate limiter exists; active flag only in AppUser | Per-account failed counter, locked-until and unlock, concurrency, generic errors | P0 |
| AU-08 | JWT access expiry configurable | Partial — S/AuthService.cs JwtOptions.ExpiryMinutes=120; appsettings.json | DB typed setting, snapshot and invalidate as policy dictates; expiry tests | P0 |
| AU-09 | JWT refresh | Missing — C/AuthController.cs no refresh; session validator checks open login | Rotating refresh family with revocation and reuse detection | P0 |
| AU-10 | Configurable idle web timeout | Missing in inspected session validator (checks open/current account, not inactivity) | Last activity, DB timeout, warning/re-auth, polling not activity | P0 |
| AU-11 | Admin lock/unlock | Partial — user Active create/update/delete; no explicit lock fields/action | Lock separate from deactivate, scoped admin, session invalidation | P0 |
| AU-12 | Admin forced reset | Partial — recovery/reset code path; user management create/update | Protected reset, temporary credential, forced change, audit, revoke | P0 |
| DA-01 / FR-03 | Total records real-time dashboard | Partial — S/ReadService.cs count/cache, C/OperationsController.cs stats, W/App.tsx overview commented out | Restore dashboard route, scoped totals/invalidation and latency acceptance | P1 |
| DA-02 | Records by status from Status Master | Missing — RecordStatus enum physical; no status master | Lifecycle master and dynamic grouped counts | P1 |
| DA-03 | Batches in progress | Missing — no Batch DbSet; worklist not durable assignment | Count active batches from new model | P1 |
| DA-04 | Pending verification count | Partial — scan PendingReview count, not record status | Count Pending Verification records, separate indexed ready | P1 |
| DA-05 | Pending upload / uploads completed | Missing — no delivery job or lifecycle state | Distinct record counts and job drill-down | P1 |
| DA-06 | Recent activity across system | Partial — S/ReadService.cs activity based on movement rows/cache | Scoped all relevant audit/business events, no sensitive details | P1 |
| RM-01 / FR-04 | Create/view/search/filter | Implemented in source — C/FilesController.cs, S/FilesService.cs, W/pages/FilesPage.tsx | Keep, add target fields/status/scope and test paginated filters | P1 |
| RM-02 | General record edit | Missing — only e-office-reference/relocate PUT/POST, no metadata update route; FE-32/BE-10B deferred before this request | Metadata amendment API/UI, concurrency, verification invalidation, audit | P1 |
| RM-03 | System-generated immutable Record Number | Partial — S/FilesService.cs generates RF when absent, FileNumber=barcode; I/Data/AppDbContext.cs unique Barcode only | Independent unique RecordNumber, sequence, immutable, idempotent concurrent tests | P0 |
| RM-04 | Configurable number prefix and format | Missing — NextBarcodeAsync uses RF- | Validated DB format/sequence, existing numbers preserved | P0 |
| RM-05 | Details metadata, document(s), page count, file size | Implemented/partial — D/Records.cs RecordFileDocument, C/RecordFileDocumentsController.cs, W/pages/FileDetailPage.tsx | All versions/aggregate semantics, null unknown, template fields, correct permissions | P1 |
| RM-06 | Complete record verification history | Missing — per-page/derivative review and audit, not record history | RecordVerificationHistory append per revision with details | P1 |
| RM-07 / FR-05 | Draft/In Progress/Captured/Indexed/Pending Verification/Verified/Rejected/Rework/Upload Pending/Uploaded/Archived | Conflict — D/Enums.cs physical Available/Issued/UnderDigitization/Missing/Archived | Independent lifecycle state machine, transition guards/history, migration | P0 |
| RM-08 | Configurable Status Master | Missing — enum and UI literals | Stable semantic codes, configurable labels/order/transitions with guarded core gates | P0 |
| RM-09 | Department master dropdown | Partial — D/Identity.cs Department, C/DepartmentsController.cs; RecordFile.Department string | Foreign-key references, safe deactivate, bilingual labels and migration | P1 |
| RM-10 | Institution/Affiliation Type/Record Type and all dropdowns master driven | Missing/partial — D/Records.cs fixed fields, W/types/index.ts enum kinds/sizes | DB masters and consistent options/validation in all forms/imports | P1 |
| BA-01 / FR-06 | Group records into batches | Missing — D/Digitization.cs says no employee batches; DbContext no batch model | Batch + membership, prevent conflicts, counts | P1 |
| BA-02 | Assign batches to Capture Operators | Missing — no assignment model | Assign/reassign user with capture grant, audit, notification | P1 |
| BA-03 | Assigned batches visible mobile | Missing — repository has web and API, no native mobile tree | Authenticated assigned-batch API/mobile view, offline scope | P2 |
| BA-04 | Batch document/page count, source/status/operator dashboard | Partial — digitization progress/worklist has scan counts but not assigned batches | Actual batch aggregate and status history; pagination | P1 |
| CA-01 / FR-07 | Automatic edge detection/manual corner adjustment | Missing for mobile acquisition; W/pages/ScanPage.tsx is barcode route; I/Imaging/ScanEnhancer.cs desktop processing | Camera quad detection and corner UI, perspective tests | P2 |
| CA-02 | OCR-based scanning | Partial — S/OcrService.cs, I/Ocr, W/pages/ScanStudioPage.tsx web OCR, not mobile capture | OCR queued from camera capture; Hindi/English, human review | P2 |
| CA-03 | Auto crop/perspective correction | Partial/unverified — ScanEnhancer operations in I/Imaging; mobile UI absent | Camera auto quad/crop/perspective fallback and source preservation | P2 |
| CA-04 | Deskew, contrast, grayscale/B&W | Partial — ScanEnhancer image processing exists; target mobile automatic flow not evidenced | Verify exact operations and defaults, integrate mobile, compare originals | P2 |
| CA-05 | Multi-page reorder/delete/retake | Partial — S/ScanStudioService.cs reorder/replace/reset/duplicate; no mobile capture | Camera capture session and page controls with stable identities | P2 |
| CA-06 | Automatic multi-page PDF | Partial — S/ScanStudioService.cs / C/DeliverablesController.cs build and approval; not mobile automatic capture | Compose in selected order and retain originals; approved version semantics | P2 |
| CA-07 | Upload over HTTPS | Conflict for current documented deployment — root README HTTP VPS; private storage service exists | Windows HTTPS binding/reverse proxy, block insecure production traffic | P0 |
| CA-08 | Offline local capture/background sync | Missing — localStorage demo is not production offline sync; no mobile project | Encrypted offline persistence, queue, reconnect/OS background restrictions | P2 |
| CA-09 | Upload queue indicators/manual retry | Partial — DocumentOcrJob/ScanOcrJob/StudioPdfImportJob, attachment recovery; no mobile upload queue | Per-upload durable client/server state, manual retry, progress, dedup | P2 |
| CA-10 | Configurable supported file types PDF/JPG/JPEG/PNG/TIFF | Conflict — S/PrivateDocumentStore.cs allows PDF/JPEG/PNG/GIF with signatures, no TIFF; fixed allowlist | DB allowlist, TIFF ingest/preview/security tests; GIF optional decision | P1 |
| CA-11 | Configurable max default 50 MB | Partial — PrivateDocumentStore clamps 48 MiB, appsettings max 50331648 bytes | DB value, exact unit signoff, proxy/client/server limits and boundaries | P1 |
| ME-01 / FR-08 | Configurable metadata templates | Missing — D/Records.cs fixed fields, no template DbSet | Versioned template CRUD and link rules | P1 |
| ME-02 | Text/numeric/date/dropdown/multiselect/Boolean | Missing configurable schema | Typed metadata definitions and values; type validation | P1 |
| ME-03 | Link Affiliation/Record Types | Missing masters/template relationship | Foreign-key linkage and precedence rules | P1 |
| ME-04 | Required/optional, length, validation DB driven | Partial fixed validation only — S/FilesService.cs | Versioned field rule engine, server validation; negative tests | P1 |
| ME-05 | Save draft/resume indexing | Missing record draft/indexed lifecycle | Partial save, resume, revision guard and submit validation | P1 |
| ME-06 | DB labels/messages/options bilingual | Missing in inspected template/locale model; FE-26 previously deferred | Hindi/English localized master and template fields/errors | P2 |
| VE-01 / FR-09 | Indexed/Pending Verification queue | Partial — C/DigitizationPagesController.cs /review-queue, S/FileScansService.cs page/derivative | New record queue with explicit submit gate, filters | P1 |
| VE-02 | Review image quality, metadata and page count | Partial — reader and page/derivative review; no template-level record decision | Single record review view bound to revision and quality checklist | P1 |
| VE-03 | Approve/Reject/Send for Rework | Partial — scan approve/reject; no record action/rework | Record decision service with three actions, maker-checker separation | P1 |
| VE-04 | Mandatory reject/rework remarks | Partial — FileScansService.ReviewAsync requires rejection note | Both record rejection and rework reason required | P1 |
| VE-05 | Complete verifier/action/remarks/timestamp history | Partial — existing audit/per-page events; no durable record revision decisions | Immutable history, prior decision visible, no delete | P1 |
| EO-01 / FR-10 | Track transfer to existing e-Office | Partial — EOfficeReference and link filter, FilesController update; no delivery job | Upload queue, receipts, attempt history, integration boundary | P1 |
| EO-02 | Manual/File Export/REST API/SFTP runtime switch | Missing — no mode/settings model | Typed DB integration settings, adapter per mode, validate secrets and snapshot | P2 |
| EO-03 | Pending/in-progress/succeeded/failed jobs and counts | Missing | Durable queue/attempt model and record state transition on confirmed delivery | P1 |
| EO-04 | Retry failed uploads | Missing for e-Office (OCR/import retries are different) | Retry/backoff, idempotency and ambiguous receipt reconciliation | P2 |
| SE-01 / FR-11 | Record Number/Department/Status multi-filter | Partial — FileQuery has Search/Department/physical Status | Target immutable number and lifecycle filters, scoped query | P1 |
| SE-02 | Institution/Affiliation Type | Missing filters/model | Master IDs and indexes | P1 |
| SE-03 | Date range, captured by, verified by | Partial data timestamps/uploader exist; FileQuery lacks these explicit filters | Filter semantic timestamps and actor IDs, UTC boundaries | P1 |
| SE-04 | Any indexed metadata field | Missing templates/indexed values | Typed indexed filters and OCR/metadata search, authorization first | P1 |
| SE-05 | Paginated results, one-click details and preview/download | Implemented/partial — FilesService ListAsync, W/pages/SearchPage.tsx, file reader/content controllers | Separate download grant, preserve query, test exact page/source and visibility | P1 |
| RE-01 / FR-12 | Productivity report | Partial — digitization-progress reports scans; no operator productivity report target | Distinct records/pages by operator/date | P2 |
| RE-02 | Batch status report | Missing — no actual batch model | Counts/status/assignment, filtered | P2 |
| RE-03 | Verification summary | Partial — digitization-progress page approvals, not record decision | Record decisions and revision history | P2 |
| RE-04 | Upload status | Missing — delivery queue absent | Job/attempt counts and receipt status | P2 |
| RE-05 | Rejection analysis | Missing target report — ReportsService fixed 8 definitions | Rejection/rework reasons, counts and trends | P2 |
| RE-06 | User activity/audit reports | Partial — login history report, audit APIs | Activity/action report and immutable audit export | P2 |
| RE-07 | Excel XLSX/PDF export | Missing in inspected ReportsService (CSV only); PDF document compression not report export | Native XLSX/PDF, Hindi fonts, formula protection, test | P2 |
| RE-08 | Date/department/user/status filters on all reports | Missing/partial — fixed report definitions BuildScoped(key) | Consistent scoped filter contract, explicit inapplicable dimensions | P2 |
| AL-01 / FR-13 | Every create/update/delete/view/download audited | Partial — S/AuditWriter.cs, S/FilesService.cs, S/DocumentAccessAudit.cs dedupe/failure nonfatal | Inventory every action, durable append, no loss/dedupe of distinct events | P0 |
| AL-02 | Login/logout success/failure and password changes | Partial — S/AuthService.cs + LoginHistory; no full policy/forced change | Immutable event stream for every outcome, session rows separate | P0 |
| AL-03 | Verification/upload jobs/settings audited | Partial — page decisions, config changes; no new record/e-office events | Add events per transition/attempt, before/after and actor | P0 |
| AL-04 | Immutable, no deletion even Super Admin | **Conflict — I/Jobs/RecordRoomJobs.cs PruneOldAuditAsync calls RemoveRange; Program schedules it** | Stop destructive retention, DB permissions/constraints, tamper tests and migration | P0 |
| AD-01 / FR-14 | User create/edit/activate/deactivate/lock/unlock/reset | Partial — C/DirectoryController.cs users CRUD, D/Identity.cs Active | Explicit protected lock/reset actions and audit, session revocation | P0 |
| AD-02 | Roles & Permissions UI | Partial — fixed roles/edit grants | Dynamic roles and matrix with Super Admin control | P0 |
| AD-03 | Department/Affiliation/Record Type/Status masters | Partial — Department managed, others absent in DbContext | Generic/master-specific CRUD, referential protection | P1 |
| AD-04 | Settings grouped by category, hot changes | Partial — W/pages/SettingsPage.tsx feature/OCR/interface/deployment; S/FeatureSettingsService.cs DB flags | Typed settings catalogue, validate/update/audit and multi-node refresh | P1 |
| AD-05 | All configurable paths/sizes/prefixes/timeouts/policies/labels/integration parameters DB stored | Partial — appsettings/env still contain many business values; FeatureSetting boolean rows | Migrate business config to DB, secure bootstrap exceptions, safe path change | P1 |
| AD-06 | Single Windows VM and future scaling | Verify/partial — .NET SQL and Redis/SignalR/Hangfire; deployment docs Linux only | Windows install/service/HTTPS/OCR/fonts/backup rehearsal and scale test | P3 |
| AD-07 | All APIs Swagger/OpenAPI documented | Partial — Program AddSwaggerGen/UseSwagger; not full schema/coverage proof | Enumerate all endpoints and operations, auth/errors/examples and lint spec | P1 |
| AD-08 | English/Hindi entire UI | Missing target localization — earlier gap FE-26 optional; OCR languages ≠ UI locale | Full UI/mobile/reports/validation translation, test Unicode | P2 |
| MA-01 / FR-04.4 | A0 as separate Maps UI | Partial — RecordKind, maps route/flag; FilesService defaults A0 if kind absent; UploadsService.AddMapAsync no A0 gate observed | Strict invariant in all ingest/edit/import paths, migration, separate Maps UI | P0 |
| MA-02 | A1/A2/A3/A4/Letter ordinary documents | Conflict/partial — W/types/index.ts size A0–A4/Other, no Letter size; explicit Map kind allowed | Add Letter, prohibit non-A0 map classification, tests across all sizes | P0 |
| FL-01 / FR-14.3 | Super Admin barcode toggle | Partial — DB flag exists, Settings Admin, API users.edit | Only Super Admin can change, protected setting/audit | P0 |
| FL-02 | No barcode-related UI when off | Partial — FeatureFlags/lib/features/guards; prior FE-21 acceptance open | Full UI/mobile/command palette/errors/report/permissions sweep and tests | P0 |
| FL-03 | No functionality hindered when barcode off | Partial — file refs fallback, internal IDs, legacy flows; new flows not built | Independent RecordNumber; issue/capture/search/import with barcode off; no loss of data | P0 |
| FL-04 | Other optional features switchable | Partial — barcode/recordRoom/maps/support known keys, OCR engine setting | Dependency matrix, optional integration/advanced groups; no security/mandatory flow bypass | P1 |

## 2. Nonfunctional acceptance matrix

| ID | Requirement | Static evidence / gap | Acceptance |
|---|---|---|---|
| NF-01 | HTTPS-only | Root README documents HTTP VPS; app code/config insufficient to prove production TLS | HTTPS-only deployment, secure proxy, redirect/block HTTP, no insecure mobile |
| NF-02 | Password hashing, JWT, RBAC, lockout | PasswordHasher/JWT/policies exist; dynamic RBAC, refresh, lockout missing | Security tests for expired/revoked tokens, wrong roles/IDs, lockout, policy |
| NF-03 | Audit logging/OWASP Top 10 | Audit writer, rate limiter, private store/signature check; pruning conflict and incomplete coverage | Immutable event tests, access/CSRF/XSS/SQLi/SSRF/upload/secret/rate-limit review |
| NF-04 | Typical web pages under 5s | Paging, cache, SQL FTS and worklists; no measured target load evidence in this review | p95 navigation usable <5s on agreed representative dataset/network/VM |
| NF-05 | Efficient resumable mobile upload | Existing server save stream and retry-safe upload operations, no mobile resumable protocol | Chunk resume after disconnect/app restart, checksum, memory and concurrency |
| NF-06 | 99% business-hours uptime | Program readiness/health, persisted Hangfire production guard; no SLA measurement | Define window, monitor availability/recovery, record incidents |
| NF-07 | Scale without rewrite | SQL indexes, cache, Redis and background jobs exist; scope/metadata/multi-node/volume limits unverified | Representative 2.5M records, concurrent users, multi-node and shared storage |
| NF-08 | DB referential integrity | DbContext FK/unique indexes, some legacy string fields and physical links | FK masters, unique immutable number, concurrency and migration tests |
| NF-09 | Document checksums | PrivateDocumentStore SHA-256 and RecordFileDocument metadata | Verify checksum on ingest/restore/resume, damaged blob detection |
| NF-10 | Daily DB + document backups documented | PRODUCTION-BACKUP-RESTORE-RUNBOOK.md coordinated staging restore; daily scheduling and Windows rehearsal not verified | Daily jobs, encrypted off-host backup, restore checks and RPO/RTO signoff |
| NF-11 | Windows single VM and future scaling | .NET 10, SQL, Redis optional; current deployment guide Linux/native OCR | Test Windows installation, OCR/Fonts/PDF, IIS/service and recovery; future multi-node plan |
| NF-12 | API documentation | Swagger registered, existing API README | Generated OpenAPI covers routes and auth; new APIs documented before feature completion |
| NF-13 | Bilingual UI and metadata | OCR bilingual but FE-26 deferred previously | Locale review across UI/mobile/errors/reports, Hindi text search |
| NF-14 | Operational observability | Health/readiness and Hangfire job records exist | Alerting, queue age, failed jobs/storage, redacted logs and restore drill |

## 3. Implementation sequencing and release checklist

1. P0 audit deletion prevention and complete audit event delivery policy; secure production configuration and identity migration; user roles/grants/session and protected settings; separate immutable Record Number and A0 rule; lifecycle state model. Do not implement a new UI role before server authorization.
2. P1 masters/templates and indexing; general edit/revision; record verification; batches and dashboard; search and delivery queue core; configurable upload allowlist and limits. Verify every transition at SQL/API/UI layer and with feature flags off/on.
3. P2 camera/offline capture and upload resumability, integration adapters, reports and bilingual interface. Obtain purchaser API/SFTP specs, exact file size unit and retention/role decisions. Avoid claiming delivery success from a file export alone.
4. P3 Windows deployment and restore, large dataset/performance, uptime measurement and full acceptance.
5. Keep existing 53-task gap plan separate. Reuse prior fixtures and add new requirement IDs to tests. Heavy CI requires explicit [CI] commit marker, current workflow has a lightweight marker job on each push/PR. No new code/tests run in this documentation pass.

## 4. Evidence and open verification

Prior record dated 2026-12-10 (GAP-IMPLEMENTATION-STATUS and MANUAL-TEST-PLAN Batch 130): API 267 passed/2 skipped; SQL smoke 362/362; live contract 24/24; frontend 258 passed/30 skipped; builds passed. No browser acceptance. These numbers belong to historical core verification before the pinned latest commit. Do not use them as proof for this new scope or later changes.

Inspected source: domain models/enums, DbContext and indexes, controllers for files/auth/permissions/config/documents/deliverables/digitization/operations/custody/users/employees, services for identity, permissions, feature flags, files, reports, scans/studio, private storage, upload/maps, audit and dashboard, job pruning and session validator, frontend routing/types/settings, CI marker, repo tree and documentation. Other files are inventoried; complete line-by-line review, protected binary content extraction and runtime acceptance not performed. For each unknown, use the relevant code path and test before changing status. No claim of fully implemented new scope.
