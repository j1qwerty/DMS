# Record Room web

Use Node 22.12+ and pnpm 10.15.0. Start the [new API](../api/README.md) first. From web run pnpm install --frozen-lockfile and pnpm dev. Open http://localhost:5173. Vite proxies /api and /pulse to the new API at localhost:5299. Production uses the same HTTPS origin for both. The client has no demo adapter or standalone login credentials.

Create an entry under Documents or Maps. Attach a PDF or open the studio. Once recognition completes, finish capture, index and submit. A different staff member verifies and an authorized operator queues delivery. Use File search for all document sizes and editions. Choose a page result, select OCR or PDF text, and use the arrow controls to move through matches. Text from scans requires successful server recognition. The PDF viewer paints overlays and never changes original bytes.

Camera and Web Crypto need HTTPS or localhost. Queued bytes and upload metadata are AES-GCM encrypted in IndexedDB with a non-exportable browser key. Reopen with the same account to resume. Use trusted managed devices. Clearing browser data before synchronization loses queued material. A changed assignment or revision requires reconciliation. The queue retries on reconnect when the app is open. Unqueued edits, offline cold start and OS background execution are not guaranteed.

Quality commands from web are pnpm format:check, pnpm lint, pnpm typecheck, pnpm test and pnpm build. See the [acceptance ledger](../docs/FRESH-IMPLEMENTATION.md).
