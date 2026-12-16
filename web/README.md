# Record Room web

Use Node 22.12+ and pnpm 10.15.0. Start the [new API](../api/README.md) first. From web run pnpm install --frozen-lockfile and pnpm dev. Open http://localhost:5173. Vite proxies /api, /pulse and /health to localhost:5299 in local and default modes. The host listens on all interfaces for LAN testing.

The login screen supports Local, VPS and a manually entered API endpoint. With VITE_API_MODE=default, it checks the local API for up to five seconds and then selects the VPS endpoint. Copy .env.example to .env.local and set VITE_API_MODE to local, vps or default. Configure VITE_LOCAL_API_URL and VITE_VPS_API_URL as needed. VITE_PROXY_TARGET optionally overrides the Vite proxy target; by default it follows local/default versus vps mode. Production uses the secure v2 endpoint https://147.93.155.185:8443; see the root README and API deployment notes for TLS renewal, CORS and server environment details.

Create a record under **Documents**. The file name identifies one row. Attach a regular PDF with its paper size, then choose **New file** and **Map · A0** to attach a separate map PDF. The Documents and Maps columns open their own previews and show file and page counts. Each attachment has independent versions. Try **Cedar yard redevelopment** in a development catalog. Use **Edit pages** to change a single PDF. Once recognition completes, finish capture, index and submit. A different staff member verifies and an authorized operator chooses **Queue for e-Office upload**. The record shows **e-Office upload pending** until confirmation. The e-Office column displays the current job state or receipt ID. Use File search for all document sizes and editions. Choose a page result, select OCR or PDF text, and use the arrow controls to move through matches. Text from scans requires successful server recognition. The PDF viewer paints overlays and never changes original bytes.

Camera and Web Crypto need HTTPS or localhost. Queued bytes and upload metadata are AES-GCM encrypted in IndexedDB with a non-exportable browser key. Reopen with the same account to resume. Use trusted managed devices. Clearing browser data before synchronization loses queued material. A changed assignment or revision requires reconciliation. The queue retries on reconnect when the app is open. Wait for the saved-draft indication before leaving. Offline cold start and OS background execution are not guaranteed.

Quality commands from web are pnpm format:check, pnpm lint, pnpm typecheck, pnpm test and pnpm build. See the [acceptance ledger](../docs/FRESH-IMPLEMENTATION.md).

## Web UI tests

The Vitest suite runs in a happy-dom environment (configured in `vitest.config.ts`) and needs no API server or database — it tests the pure logic behind the screens. From `web/` run:

```powershell
pnpm test          # or: npm test / npx vitest run
npx vitest run tests/recordRoom.test.ts   # one file
npx vitest run -t 'occupancy'             # tests matching a name pattern
```

Install dependencies first with `pnpm install --frozen-lockfile` (or `npm install`). Current coverage:

- `tests/recordRoom.test.ts`: edit-pages reordering bounds, pastel status tones for record-room states (Issued, Partially returned, Overdue, Returned, Available), English/Hindi language switching, API error message surfacing, location tree roll-ups (rooms/sections/almirahs/shelves, occupied and capacity totals, empty rooms), almirah occupancy tier thresholds, and place-metadata packing round-trips.
- `tests/matches.test.ts`: literal phrase search geometry and OCR word highlighting.
- `tests/roomLayout.test.ts`: location layout parsing helpers.

## Navigation, recovery and settings

- Use the top **Back** button to retrace searches, tabs, file versions, viewer pages, text sources and selected studio pages. **Back to record** closes the entire page editor.
- With delete permission, choose the trash action in Documents or **Delete** on the record. Enter a reason. This covers the record, both types of attachment and every edition. Return any issued physical file and finish active e-Office transfers first.
- Under **Documents → Deleted**, review the actor, reason and deadline. Users with restore permission can select **Restore**, enter a reason and recover the previous workflow state.
- In **Administration → Settings**, a Super Admin can confirm a switch directly or use **Edit settings → Workflow → Keep deleted documents (days)**. The default is 30 days. Reducing the period can expire existing deletions.

## Page editing

1. Open a record with a current processed PDF or scan. Choose **Edit pages** on the attachment. The account needs preview and studio editing permissions. Assigned batches restrict capture work to the operator. A locked revision must return through the authorized workflow before editing.
2. Drag thumbnail cards to reorder. On a touch screen drag the grip below the preview. With the keyboard, focus a thumbnail and press Alt plus Left or Right. The arrow buttons also move the selected page.
3. Use **Insert before**, **Append** or **Replace**. Choose a file from this record or upload a new PDF, JPG, PNG or TIFF. Set the first and last source pages to insert a range. The server commits the source and layout together. Imported sources are available in the editor and only published editions appear in the register. Map and regular document pages cannot be combined.
4. Rotate, duplicate, remove or enhance pages. Compare the original and edited previews. The shared draft saves each operation against both its layout version and the record version. Undo and redo cover the last change. Reset restores the current edition's initial order. The last page and approved source pages have removal guards.
5. With publish permission, select **Publish new PDF**, describe the changes and confirm. Wait for indexing. Earlier editions remain available for preview, search and authorized download. Unchanged PDF pages retain their native objects. Compression and image enhancements render new images and may reduce detail. The new edition requires a separate PDF review by another person before record approval. A publication creates a revision and returns the record to In Progress.
6. For a new camera session choose **Open capture studio**. Drag pages or use the arrows, adjust corners, rotate, retake, insert, replace and compose. The draft stores encrypted sources and layout locally. Reopen the same record under the same account to resume on that device. Queue the finished PDF to transfer it to the server. To edit a PDF while preserving native text and source identity, attach it to the record and use **Edit pages**.

## OCR corrections and search

Open **Preview**, go to the affected page, and choose **Edit OCR text**. Compare the page beside the editable text. Saving updates searchable text for this edition and keeps an immutable text revision. **Text history** can copy an earlier value into the editor for review and saving. Editing requires the correction grant and an editable current page. Approved pages and older editions are read-only.

**Redo page OCR** runs one page. **Redo file OCR** reprocesses a file. An equal result keeps the previous text and geometry. A different nonblank machine result gets its own text revision. A manual correction remains the preferred text, and no OCR operation creates or rewrites a PDF. Search covers native text, machine text and the active correction. File search shows one link per matching edition and the number of additional matching pages. The viewer lets you navigate matching pages, select the text source, zoom and highlight matches in both panes. Typed words without a source location may only have a text highlight.

## Activities

Authorized users can open **Activities** or **Administration → Audit log**. Select a tab, then filter by record, person, department, time, action, method, channel and outcome. Open **Details** for the event ID, actor, resource, revision, correlation ID and available change summary. One record's events can be isolated from its event detail. Refresh to include newer events after paging. Client capture actions are reported separately from authoritative server changes. They queue locally while offline and need the same signed-in account to sync.
