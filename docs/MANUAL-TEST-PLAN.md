# Manual verification plan

This file tracks what to verify manually while implementation continues. The automated test suites and browser checks are deferred until all 53 owner-approved gap items are implemented. Successful frontend and API builds are still required before each implementation commit.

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

### FE-24.1 — shared shell keyboard and responsive navigation (commit `ea6734e`)

Frontend production build passed. Automated tests and browser checks were not run under the requested verification scope.

- At a phone viewport, tab to either navigation entry point and confirm its expanded state and `primary-navigation` relationship are announced. Open the drawer; focus should move to Close navigation. Tab and Shift+Tab should stay within the drawer, Escape and the close control should dismiss it, and focus should return to the opener.
- Close the drawer and tab through the page; no drawer link or control should receive focus. Repeat at desktop width and confirm the persistent sidebar remains reachable.
- With API mode healthy, verify the shell announces “Live API”; check “Demo data” and “API down” in their corresponding configurations. The status is text at narrow widths and available to a screen reader.
- Enable the operating-system reduced-motion setting and navigate between pages. The shared page transition should not animate; with the setting off, the normal transition remains.
- At 390px and 200% zoom, verify the topbar controls remain reachable and the navigation drawer fits within the viewport.

## Implementation commit `c51f2e9` — stale deliverable review and reader copy

The BE-09.1 and FE-06.1 changes have successful API and frontend production builds. Automated suites and browsers were not run under the current manual-test policy.

- **BE-09.1 deliverable review:** Open the same pending deliverable in two sessions. Approve it in the first, then reject it in the second using its old status. The second request should receive a conflict showing the current status. Confirm direct access still enforces the parent file.
- **FE-06 reader copy:** Open a multi-page PDF in the OCR reader, use Copy all, and verify ordered page labels and text. Cancel during a long read and verify it stops before writing to the clipboard. Use a PDF with embedded text and an attachment with an explicit blank correction. Copy must omit the blank page's old embedded text while Find may still locate it in the PDF layer.
