# PDF upload integration tests

`PdfApiTests.cs` exercises the upload HTTP endpoints against a running Development API and a disposable SQL catalog. Follow the [API setup guide](../README.md#api-integration-tests) before running the tests.

Each upload and Studio test creates its own record. The tests read the two-page PDF and classification from `DEMO-RR-003` without modifying it. The duplicate replacement and Studio cases wait for the specific uploaded asset to finish processing before using it. Neither case depends on a filename or the latest upload from a previous run.

After each PDF test, xUnit removes staged chunks through the API and checks for HTTP 200. The API moves each temporary record to the recycle bin, where normal retention rules apply. An interrupted test process can leave records titled `API test document <guid>`.

The tests cover chunk upload and exact-offset resume, acceptance at the 2 MiB chunk limit and rejection above it, and capture permission checks. An incomplete finish is rejected without creating an asset; the staged bytes remain resumable. A truncated PDF and unsupported filename extension are rejected, and the tests assert that these failures leave the record's asset count and version unchanged. Empty chunks and wrong chunk content types are also rejected.

Upload identity comes from the request key in the URL. Finishing the same key again returns the already-created asset, making a retry idempotent. Uploading identical PDF bytes under the same filename with a different key creates a separate asset; filename and content alone do not deduplicate ordinary uploads. A separate replacement attempt with identical content returns `409 Conflict`; the test checks that the record's asset count and version remain unchanged.

Storage-device failures and a connection interrupted mid-stream are not injected by this HTTP suite. The incomplete-upload case covers recovery after a partial chunk has been accepted, but does not simulate a dropped connection during the chunk write. The tests also do not probe the configured total-upload `MaxBytes` limit.
