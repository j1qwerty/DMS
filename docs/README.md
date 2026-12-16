# DMS documentation index

Updated 2026-12-14. Source baseline [3a3f8891](https://github.com/j1qwerty/DMS/commit/3a3f8891d5a77efc487ed1e53b743f0511c16f41), v2c. New SRS is the authoritative requirements document, not a claim that new features are implemented. No application code changed in this pass.

## Active documents

| Document | Role |
|---|---|
| [SRS.md](SRS.md) | Canonical requirements, existing/target workflows, status transitions, roles, UI/API and acceptance |
| [SRS-TRACEABILITY.md](SRS-TRACEABILITY.md) | 109 requirement/NFR rows with current implementation evidence, gaps, priorities and acceptance |
| [OVERVIEW.md](OVERVIEW.md) | Current high-level scope |
| [ARCHITECTURE.md](ARCHITECTURE.md), [DATA-MODEL.md](DATA-MODEL.md), [FRONTEND-SPEC.md](FRONTEND-SPEC.md) | Updated short current references linking to SRS and source |
| [BARCODE-SWITCH.md](BARCODE-SWITCH.md), [SECURITY.md](SECURITY.md) | Current flags and security references; explicit blockers |
| [PROJECT-AND-OCR.md](PROJECT-AND-OCR.md), [scanned-document-storage.md](scanned-document-storage.md) | Current operational OCR and storage notes; source/SRS override old details |
| [PRODUCTION-BACKUP-RESTORE-RUNBOOK.md](PRODUCTION-BACKUP-RESTORE-RUNBOOK.md) | Coordinated database/byte-volume restore procedure |
| [GAP-REPORT-FRONTEND.md](GAP-REPORT-FRONTEND.md), [GAP-REPORT-BACKEND.md](GAP-REPORT-BACKEND.md) | Existing 53-task implementation findings and checkpoint history, still relevant |
| [GAP-IMPLEMENTATION-STATUS.md](GAP-IMPLEMENTATION-STATUS.md), [MANUAL-TEST-PLAN.md](MANUAL-TEST-PLAN.md), [QA.md](QA.md) | Prior verification and open acceptance; not a new test run |
| [skills/](skills/), [TASTE-SKILL-REFERENCE.md](TASTE-SKILL-REFERENCE.md) | Design and workflow references |
| [API README](../dotnet-api/README.md), [production dependency checklist](../dotnet-api/PRODUCTION-DEPENDENCY-CHECKLIST.md) | Existing setup, runtime and deployment |
| [ZILA_PANCHAYAT_CC.MD](../ZILA_PANCHAYAT_CC.MD) | Prior purchaser-scope tracker; retain as source context, do not use as latest SRS status |

## Reorganization

| Location | Treatment |
|---|---|
| [stale/](stale/) | Historical PRD, Final Scope, Work Plan, TODO-DMS-RECORDROOM, Recordroom-features, old Architecture/Data Model/Frontend Spec/Overview/Barcode Switch/Security, legacy Clarifications and Digitization Document Upload, reader refresh fix notes. Original blob content preserved. Old paths point here or contain refreshed short references. |
| [removal-candidates/](removal-candidates/) | IMPLEMENTATION-TODO and TEMP-TODO; retained, not deleted, pending owner decision |
| [ignore/](ignore/) | Compatibility pointers to moved historical files |
| docs-og/ | **Protected original materials. No changes, moves, deletes or edits.** Binary originals inventoried but not extracted in this review. |
| skills/ | Active design instructions, untouched |

Root AGENTS.md and package-specific documentation remain at their original locations. Root README-legacy-php-app.md is a legacy reference; legacy PHP tree not present in the baseline. Historical references may still point to original paths/section anchors; old-path pointers preserve discoverability but do not reproduce every old anchor. For exact historical context, read the archived original or pinned baseline. Current docs take precedence over older contradictory statements. Do not duplicate requirements in multiple tracking files; update SRS + traceability on each reviewed implementation.

## Before implementing

Read SRS, traceability, existing FE/BE gap IDs and manual plan. Prior tests were run on 2026-12-10, not this documentation pass; full browser and Windows acceptance remain open. Some protected originals and large historical files were not comprehensively line-reviewed; source and review limitations documented in SRS §22. No new application functionality has been implemented. Keep CI marker opt-in.
