# Fresh DMS implementation ledger

Branch `fresh` · React and TypeScript in `web/` · ASP.NET Core 10, SQL Server and private documents in `api/`. Read [requirements](SRS.md), [acceptance matrix](SRS-TRACEABILITY.md) and [UI rules](skills/design.md). The historical assessment describes another application. Do not copy that application, run its checks, change its data or edit its folders.

## How to continue

1. Check out fresh and read this ledger and git status. Keep unrelated work. Pick the first planned step whose dependencies are present. Search this document by SRS ID. Use a new isolated database and document root. Never connect to a historical database.
2. For each step below, implement the listed files and interactions. Author automated checks alongside the changes. Mark **implemented** only for source present, **partial** for missing items. Record exceptions at the bottom. Commit only the intended paths with a conventional message and push origin fresh at each milestone.
3. Do not execute tests, builds, lint, smoke requests or browser runs during implementation. Wait for a new explicit instruction from the owner to start testing, even after implementation. Then delegate verification only to GPT-6 Luna low. Give that agent the acceptance sequence below. Record actual commands, environment, pass/fail and skips. Fix findings on fresh and have Luna repeat affected checks. A successful build alone never means accepted.
4. Keep the model, API descriptions, React contract, navigation and action gating aligned. A missing permission means denied. Scope first, then aggregate, search, preview and export. When adding a new write, verify revision, authorization and state on the server, commit history and audit atomically, then invalidate reads.

## Work queue

| Step | SRS / trace IDs | State | Concrete implementation and exit condition |
|---|---|---|---|
| 01 | All | implemented | Commit this plan before writing application code. Choose an independent SQL catalog, HTTPS deployment and same-origin API. |
| 02 | FR-01/02/13, RB, AU, AL, NF-01/02/03/08/12 | implemented | Create api project, SQL schema installer, uniqueness, foreign keys, sequence, append-only triggers, policy and seven role seeds. Add JWT login, mandatory change, history, lockout, idle, rotation, logout, audit and request guards. Expose OpenAPI and Scalar at /scalar. |
| 03 | FR-14, AD, FL | implemented | Add scoped user directory and access administration, protected matrix, deactivation, bilingual masters, versioned templates, typed hot settings. Prevent delegation outside caller scope. Hide disabled actions and reject direct requests. |
| 04 | FR-03/04/05/08/09/11, DA, RM, MA, ME, VE, SE | implemented | Implement registry create, partial save, versioned typed fields, A0 rule, transitions, decision checks and notifications. Add dashboard, filters, exact-source all-version search and detail history. A revision race has one winner. |
| 05 | FR-07/11, CA, SE, NF-05/09 | implemented | Upload in resumable hashed chunks, verify signatures and decode in quarantine. Store original, immutable versions, page text and normalized word boxes. Extract PDF text and recognize scans page by page. Save progress, corrections, review and retry. Never run OCR on a read. |
| 06 | FR-06/10, BA, EO | implemented | Add scoped batch membership, assignments, counts and lifecycle. Queue verified versions, snapshot delivery configuration and hashes, distinguish package from receipt and log attempts. Keep external connections disabled without provisioning. |
| 07 | FR-12/13/15, RE, AL, FL | partial | Add physical hierarchy, relocation, partial receipts, movement, custody, import preview and commit, employees, optional labels. Implement scoped report filters, XLSX and PDF, immutable audit views. |
| 08 | §17, FR-01/02/03/14, NF-13 | implemented | Scaffold web with pnpm, React, Tailwind v4, shared UI, authenticated query client, routes, themes, translations, responsive navigation, tour, dashboard, admin layout and forms. File search only per owner. |
| 09 | FR-04/05/08/09/11 | implemented | Wire register, maps, filters, metadata, review and timeline. Deep-link hit by record, file version, page and phrase. Draw highlights on actual zoomed PDF/image and highlight text in synchronized OCR pane. Navigate multiple hits and pages. |
| 10 | FR-06/07, CA, BA | partial | Build assignment workspace, camera and studio. Retain originals, adjust corners, transform, order and compose pages. Encrypt durable browser queue with retry, restart, cancellation and assignment checks. |
| 11 | FR-10/12/13/14/15 | implemented | Wire delivery, reports, audit, physical and bulk workflows to authorized routes. Cover confirmations, mobile layouts, Hindi and feature toggles. |
| 12 | §18, NF-01–14 | implemented | Supply isolated setup, Windows deployment, backup/restore, scale and monitoring runbook, test fixtures and reproducible verification steps. Identify commissioning decisions. |
| 13 | FR-07.5, SE-04/05 | implemented | Keep prior OCR on equal, blank or failed reruns. Add a page editor with before/after comparison, manual precedence, history, restore and a separate per-page retry. No PDF mutation for OCR alone. |
| 14 | FR-07.1/2/5 | implemented | Add sortable thumbnails for scans and persisted files, page insert, append, replace, duplicate, rotation, enhancements, delete, undo and version-aware publishing. Reject stale work and preserve approved pages, originals, previous PDF bytes, OCR lineage and user attribution. |
| 15 | FR-13 | implemented | Provide Activities with tabs, date, department, user, result, resource, action and free-text filters. Record server actions and editor operations without copying document text or secrets into logs. |
| 16 | §19 | on hold | No testing until explicit owner authorization. Then use Luna low only. Record actual results and limitations. |

## Acceptance sequence for the testing agent

1. Restore and build api, install locked pnpm dependencies, typecheck and build web. Start with disposable SQL Server and private root. Check health, OpenAPI paths, Scalar and absence of public file access. Never touch historical projects.
2. Log in as a newly provisioned administrator. Attempt a protected request before mandatory change. Exercise policy, bad login, revoke, refresh replay, idle timeout, logout. Create separate maker, checker and limited viewer. Test direct denial, scope, obsolete grants, last-admin guard and immutable audit.
3. Configure bilingual required fields. Save an incomplete draft, retry its creation, race edits, exercise each size and map toggle. Assign a batch. Upload native, scanned, mixed, rotated, multiple-version PDF and TIFF/JPEG/PNG, broken data and size boundaries. Interrupt and resume a chunk. Check SHA-256 and stale assignments.
4. Search by Hindi, English, exact phrase, punctuation, field, operator and date. Match a non-first page of a non-first attachment and an older version. Compare actual painted boxes with text hits after zoom and turn. Check restricted/deleted rows and manual corrections. Check ten-page mobile offline reconnect on supported devices.
5. Index and submit. Deny self-review and stale review. Rework with reason, submit again, approve, enqueue, fail, retry and confirm once with a reference. Check counters, audit, history and exports. Never send real e-Office traffic without purchaser sandbox authorization.
6. Toggle physical and labels independently. Exercise inactive ancestors, duplicate issue, partial return, overdue calculation, custody mismatch and sign-off. Commit a validated import twice. Exercise both locales, themes, small screens, keyboard and first-run tour.
7. Separate local evidence from deployment acceptance. Rehearse restore on a separate VM, compare checksums, measure p95 against 2.5 million records and collect uptime. Keep unexecuted checks pending with reasons.

## Fresh design decisions and external dependencies

- Greenfield database. No automatic account promotion, legacy import or data deletion. Any migration needs a reviewed mapping and isolated dry run. One role per account, optional department restriction, explicit Super Admin bootstrap. Default upload cap 50,000,000 bytes. Disabled maps leave A0 readable through search. Batch completion uses verification. Camera capture is responsive web.
- External service contract, authorized sandbox, credentials, retention, recovery objectives, representative load, production TLS and final language review require commissioning. File generation alone is never an external receipt.
- Search all authorized retained attachment versions. Metadata uses current values. Machine text, corrected text and native PDF text retain provenance. Preserve source geometry and make unavailable geometry explicit.

## Implementation notes and remaining acceptance

- The new code is in [web](../web/README.md) and [api](../api/README.md). The implementation status describes source only. No build or runtime acceptance is implied.
- OCR edits and version history landed in 1dee5b8. The English and Hindi models copied from the owner-specified directory are included in d199105. The saved layout and versioned PDF publication work is in 832cb75. Activity filters and capture event logging are in d6debc9. Encrypted in-progress drafts and per-edition search links are in 6842103.
- During authorized acceptance, compare hashes before and after equal, changed, failed and manually corrected OCR. Check inherited corrections after reordering and verify the previous PDF remains byte-identical. Try saving stale layouts, removing approved pages, replacing a range, combining TIFF and PDF pages, compression, Hindi search, touch reordering, offline event replay and the Activities failure tab.
- Step 07 remains partial. Reports currently have a synchronous row limit. Large asynchronous report jobs and operational scheduling are outstanding. Step 10 remains partial. A saved capture can resume on the same device after signing in, but a cold offline application start and arbitrary mobile OS background processing are not provided.
- Some administration terms, status codes and validation messages remain English. A final Hindi pass is needed. The server uses explicit guarded workflow edges. Configurable labels and ordering do not enable arbitrary new transition rules. Search uses SQL substring queries and requires a representative scale benchmark. Captured sources and edits need operational retention decisions.
- The account migration, live e-Office agreement, production storage scanning, security review, Windows installation, backup restore, and load and availability measurements remain commissioning tasks.

## Execution evidence

The owner deferred all tests until a separate instruction. Dependency installation and source formatting are not test evidence.
