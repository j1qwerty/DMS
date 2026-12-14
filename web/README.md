# Record Room web

Use Node 22.12+ and pnpm 10.15.0. Start the [new API](../api/README.md) first. From web run pnpm install --frozen-lockfile and pnpm dev. Open http://localhost:5173. Vite proxies /api and /pulse to the new API at localhost:5299. Production uses the same HTTPS origin for both. Development can show local one-click role sign-ins from the API. See [demo setup and role credentials](../api/README.md#local-installation).

Create an entry under Documents or Maps. Attach a PDF or open the studio. Once recognition completes, finish capture, index and submit. A different staff member verifies and an authorized operator queues delivery. Use File search for all document sizes and editions. Choose a page result, select OCR or PDF text, and use the arrow controls to move through matches. Text from scans requires successful server recognition. The PDF viewer paints overlays and never changes original bytes.

Camera and Web Crypto need HTTPS or localhost. Queued bytes and upload metadata are AES-GCM encrypted in IndexedDB with a non-exportable browser key. Reopen with the same account to resume. Use trusted managed devices. Clearing browser data before synchronization loses queued material. A changed assignment or revision requires reconciliation. The queue retries on reconnect when the app is open. Wait for the saved-draft indication before leaving. Offline cold start and OS background execution are not guaranteed.

Quality commands from web are pnpm format:check, pnpm lint, pnpm typecheck, pnpm test and pnpm build. See the [acceptance ledger](../docs/FRESH-IMPLEMENTATION.md).

## Page editing

1. Open a record with a current processed PDF or scan. Choose **Edit pages** in **Files & versions**. The account needs preview and studio editing permissions. Assigned batches restrict capture work to the operator. A locked revision must return through the authorized workflow before editing.
2. Drag thumbnail cards to reorder. On a touch screen drag the grip below the preview. With the keyboard, focus a thumbnail and press Alt plus Left or Right. The arrow buttons also move the selected page.
3. Use **Insert before**, **Append** or **Replace**. Choose a file from this record or upload a new PDF, JPG, PNG or TIFF. Set the first and last source pages to insert a range. The server retains uploaded sources separately and processes their text. A source is excluded from the current page total.
4. Rotate, duplicate, remove or enhance pages. Compare the original and edited previews. The shared draft saves each operation against both its layout version and the record version. Undo and redo cover the last change. Reset restores the current edition's initial order. The last page and approved source pages have removal guards.
5. With publish permission, select **Publish new PDF**, describe the changes and confirm. Wait for indexing. Earlier editions remain available for preview, search and authorized download. Unchanged PDF pages retain their native objects. Compression and image enhancements render new images and may reduce detail. The new edition requires a separate PDF review by another person before record approval. A publication creates a revision and returns the record to In Progress.
6. For a new camera session choose **Open capture studio**. Drag pages or use the arrows, adjust corners, rotate, retake, insert, replace and compose. The draft stores encrypted sources and layout locally. Reopen the same record under the same account to resume on that device. Queue the finished PDF to transfer it to the server. To edit a PDF while preserving native text and source identity, attach it to the record and use **Edit pages**.

## OCR corrections and search

Open **Preview**, go to the affected page, and choose **Edit OCR text**. Compare the page beside the editable text. Saving updates searchable text for this edition and keeps an immutable text revision. **Text history** can copy an earlier value into the editor for review and saving. Editing requires the correction grant and an editable current page. Approved pages and older editions are read-only.

**Redo page OCR** runs one page. **Redo file OCR** reprocesses a file. An equal result keeps the previous text and geometry. A different nonblank machine result gets its own text revision. A manual correction remains the preferred text, and no OCR operation creates or rewrites a PDF. Search covers native text, machine text and the active correction. File search shows one link per matching edition and the number of additional matching pages. The viewer lets you navigate matching pages, select the text source, zoom and highlight matches in both panes. Typed words without a source location may only have a text highlight.

## Activities

Authorized users can open **Activities** or **Administration → Audit log**. Select a tab, then filter by record, person, department, time, action, method, channel and outcome. Open **Details** for the event ID, actor, resource, revision, correlation ID and available change summary. One record's events can be isolated from its event detail. Refresh to include newer events after paging. Client capture actions are reported separately from authoritative server changes. They queue locally while offline and need the same signed-in account to sync.
