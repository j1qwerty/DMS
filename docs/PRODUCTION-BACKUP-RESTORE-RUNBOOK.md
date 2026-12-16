# Production SQL and document restore runbook

This is an operator procedure for a **staging restore rehearsal**. It does not authorize a production restore. Use the same-point pair of a SQL Server database backup and the private `FileStorage:RootPath` volume. A database-only or document-volume-only restore can leave valid metadata with missing bytes, or bytes with no record that references them.

## Scope and safety

- Use a dedicated staging SQL database and a separate staging document directory. Never restore over the live database or live document volume during a rehearsal.
- Do not paste connection strings, JWT keys, account details, OCR text, original filenames, or production document bytes into logs or this runbook.
- Use an approved maintenance window and the deployment's existing change process. Confirm the backup destination is encrypted, access-controlled, has enough capacity, and is outside both the API publish directory and the source document volume.
- This procedure intentionally stops API writers and Hangfire workers to create a quiescent point. If the service cannot be stopped, use a storage and database snapshot mechanism with a documented cross-volume consistency guarantee instead.
- Record the release commit, target OS/runtime, UTC start and finish, database name, storage-root identifier (not secret values), backup artifact identifiers, and sanitized outcomes.

## Create one consistent recovery point

1. Announce the maintenance window and stop routing user writes to the API. Stop **every** API instance and worker that can mutate the database or document store. Verify no deployment, bulk import, upload, Studio build, delete, OCR or cleanup task is still running. Persisted OCR jobs and checkpoints are in SQL; do not delete them.
2. Record the UTC quiesce time and the API release commit. Confirm the exact SQL database and private document root from the service's approved configuration and startup log. Do not print the environment file.
3. With an authorized SQL Server operator account, take a checksummed database backup to the protected backup destination. Example shape (replace bracketed placeholders; do not place credentials in the command):

   ```sql
   BACKUP DATABASE [<DatabaseName>]
   TO DISK = N'<ProtectedBackupPath>\\<DatabaseName>-<UTCStamp>.bak'
   WITH COPY_ONLY, CHECKSUM, STATS = 5;
   ```

   Record the backup path, SQL Server version, recovery model, UTC completion time, and completion status. The application database includes persisted OCR/Studio import jobs and Hangfire storage when configured to use the same SQL Server database.
4. While all writers remain stopped, take a filesystem or volume snapshot of the complete private document root. If using a file copy, copy all files and metadata to a new, access-controlled destination; preserve directory structure and do not use a mirror operation that could delete existing backup data. Include generated deliverable PDFs, original uploads, Studio page bytes, processed variants and OCR sidecars.
5. Generate a SHA-256 manifest for the copied volume and a separate protected copy of the manifest. Do not include original filenames or OCR text in a broadly accessible manifest. Compare source and destination file count and total bytes. Record only totals and manifest checksums in the change record.
6. Verify the SQL backup checksum with SQL Server before restarting services. Example shape:

   ```sql
   RESTORE VERIFYONLY
   FROM DISK = N'<ProtectedBackupPath>\\<DatabaseName>-<UTCStamp>.bak'
   WITH CHECKSUM;
   ```

   Store the result beside the database backup. Verify the two artifacts share the same recorded quiesce interval. Only after both snapshots and manifests finish, restart all API instances and workers and restore traffic.

## Restore into an isolated staging target

1. Confirm the target is staging, obtain the approved restore ticket, and identify a **new** staging database name and a **new empty** staging document root. Stop the staging API and workers. Ensure no staging configuration can point at the production database or production document root.
2. Verify the source database backup checksum. Restore it to the new staging database using the target SQL Server's approved `MOVE` paths for its data/log files. Do not restore to a live database name. Record whether this restore includes the production Hangfire tables and ensure the staging workers cannot contact any production queue or external service.
3. Restore the document-volume snapshot into the new staging root. Keep the original recovery artifacts immutable. Recompute the SHA-256 manifest and compare it with the source manifest; resolve every missing or changed file before starting the API.
4. Configure the staging API with the new staging database and absolute staging storage root, persistent Hangfire storage, staging secrets, restricted network access, and the intended OCR provider. Do not copy production environment files or credentials. Confirm `App__DemoMode=false` unless the isolated staging policy explicitly permits a separate demo profile. Follow `dotnet-api/PRODUCTION-DEPENDENCY-CHECKLIST.md` for required production-profile settings.
5. Start one staging API instance with traffic isolated. Confirm `/api/health` reports a healthy database, expected migration state, writable staging storage, persistent Hangfire and the selected OCR dependency. Review sanitized service logs for the effective storage root. If migrations are part of the deployment plan, confirm they run only against the staging database.

## Integrity and recovery acceptance

Use a small, approved set of non-sensitive records whose expected checksums were captured before backup. Do not print document contents in the change record.

1. Read an original attachment, a Studio source page, a processed page variant and a built PDF through the authenticated staging API. Compare each returned byte stream's SHA-256 and size with the database metadata or pre-backup approved evidence.
2. Confirm the database rows still identify the expected file, document version, scan ID/source variant, derivative ID and page order. Confirm a deliberately corrected OCR page remains the same revision and text source; record only revision, origin and match/mismatch, not OCR text.
3. Inspect persisted queued/running OCR and import jobs using the supported authorized status endpoints. Confirm the staging worker resumes due jobs, applies the configured stale-running recovery policy, preserves per-page checkpoints and does not dispatch to production. Confirm terminal or failed jobs retain their safe failure category.
4. Confirm API health remains healthy after worker startup and that no public route exposes the staging document root. Delete only the disposable staging database and files through the approved cleanup process after evidence is reviewed; keep the immutable recovery pair per the organization's retention policy.

## Rehearsal record

| Field | Value |
|---|---|
| Change / rehearsal ID | |
| API release commit | |
| SQL Server version | |
| Recovery point UTC | |
| Database backup ID and checksum result | |
| Document snapshot ID and manifest checksum | |
| Staging database/root identifiers | |
| Attachment / scan / variant / derivative hash checks | |
| OCR / import job recovery result | |
| Health and sanitized log result | |
| Operator and reviewer | |
| Follow-up issues | |

This runbook defines a reproducible procedure; it is not evidence that a restore rehearsal has passed. Record actual rehearsal evidence separately after an authorized staging run.
