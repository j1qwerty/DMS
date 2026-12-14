# Architecture — current baseline and target

Baseline: v2c at 3a3f8891 (2026-12-11). Authoritative target: [SRS](SRS.md), particularly §2, §17–18 and [traceability](SRS-TRACEABILITY.md). Original frontend-first plan: [stale/ARCHITECTURE.md](stale/ARCHITECTURE.md).

- React/TypeScript/Vite/Tailwind, typed service contract, HTTP adapter for real API, localStorage demo only. UI route guards complement server authorization.
- ASP.NET Core .NET 10 + EF Core + SQL Server. Controllers → application services → domain and infrastructure. SQL stores identity, metadata, audit, job records; original/derived bytes in private persistent storage. Hangfire processes OCR/import/cleanup/overdue; SQL storage required for production. SignalR invalidates scoped views; Redis optional cache/backplane/rate-limit coordination.
- Existing deployment instructions are Linux/nginx. Windows single-VM installation, HTTPS, native OCR/fonts, backup/recovery and future multi-node scale are target acceptance, not certified current deployment. See [API README](../dotnet-api/README.md), [production dependencies](../dotnet-api/PRODUCTION-DEPENDENCY-CHECKLIST.md) and [restore runbook](PRODUCTION-BACKUP-RESTORE-RUNBOOK.md).
- New dynamic RBAC, record lifecycle, batch, metadata, mobile and e-Office modules must extend the current database/API/service contract, not duplicate the register or bypass server authorization. No Firebase.
