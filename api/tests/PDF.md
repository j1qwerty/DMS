# PDF upload integration tests

`PdfApiTests.cs` exercises the upload HTTP endpoints against a running Development API and a disposable SQL catalog. Follow the setup and prerequisites in the [API README](../README.md), then run the test project as described there. The tests use the seeded `DEMO-RR-001` record; use an isolated catalog and vault because successful uploads update that fixture.

The tests cover chunk upload and exact-offset resume, acceptance at the 2 MiB chunk limit and rejection above it, and capture permission checks. An incomplete finish is rejected without creating an asset; the staged bytes remain resumable. A truncated PDF and unsupported filename extension are rejected, and the tests assert that these failures leave the record's asset count and version unchanged. Empty chunks and wrong chunk content types are also rejected.

Upload identity comes from the request key in the URL. Finishing the same key again returns the already-created asset, making a retry idempotent. Uploading identical PDF bytes under the same filename with a different key creates a separate asset; filename and content alone do not deduplicate ordinary uploads. Replacement uploads have a separate rule: the API rejects replacing an asset with identical content. The current tests do not exercise that replacement case.

Storage-device failures and a connection interrupted mid-stream are not injected by this HTTP suite. The incomplete-upload case covers recovery after a partial chunk has been accepted, but does not simulate a dropped connection during the chunk write. The tests also do not probe the configured total-upload `MaxBytes` limit.
