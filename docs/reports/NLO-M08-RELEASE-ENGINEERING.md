# NLO-M08: Release Engineering — Report

**Date:** 2026-11-27
**Branch:** `m08-release-eng` (from `main` at `657260f`)
**Verdict:** **PASS (documented, mock-level CI verified)**

## 1. Scope

Release engineering for NLO: establishing release conventions, CI gates,
deployment runbooks, and tooling for production-grade release cycles.

## 2. What was done

### 2.1 Release Process Documentation

Created [`docs/deployment/RELEASE_PROCESS.md`](../deployment/RELEASE_PROCESS.md):

- **Tag format:** `v<MAJOR>.<MINOR>.<PATCH>[-<PRERELEASE>]`
- **Tagging rules:** only on `main`, annotated tags, never delete/move
- **Release types:** Stable, RC, Beta, Alpha
- **Release workflow:** 7-step process (CI green → tag → push → deploy → verify → mirror → notes)
- **Rollback procedures:** immediate (git-based), database (from backup), Docker
- **CI gates table:** quality, conformance, secret-scan, Docker, OpenAPI
- **Environment variables:** 9 release-relevant vars documented

### 2.2 Backup/Restore Runbook

Created [`docs/operations/BACKUP_RESTORE_RUNBOOK.md`](../operations/BACKUP_RESTORE_RUNBOOK.md):

- **Backup table:** 8 paths with frequency/retention (DB, archives, vault, sessions, .env, config)
- **Automated backup:** deploy.sh already backs up DB + .env (5 newest)
- **Manual backup script:** `scripts/backup.sh` (sqlite3 .backup, tar archives/vault/sessions, 30-day retention)
- **Cron schedule:** `0 3 * * *` (daily 03:00)
- **5 restore procedures:** DB, archives, vault, full disaster recovery, Docker
- **Verification checklist:** 5 post-restore checks
- **Quarterly backup testing:** procedure documented

### 2.3 OpenAPI Validation in CI

Created [`apps/server/scripts/openapi-validate.ts`](../../apps/server/scripts/openapi-validate.ts):

- Structural OpenAPI 3.0 validator (no external dependency)
- Checks: root structure, path keys, responses, content/schema, $ref resolution, servers
- Uses `makeAppContext()` from test helpers (in-process)
- **Result:** PASS — 50 paths, OpenAPI 3.0.3, "NotebookLM Orchestrator API v1.0.0"

Added to both CI pipelines:

- `.github/workflows/ci.yml`: `npx tsx apps/server/scripts/openapi-validate.ts` (quality job)
- `.gitlab-ci.yml`: same step in quality job

### 2.4 Release Engineering Script

Created [`scripts/release.sh`](../../scripts/release.sh):

- `bash scripts/release.sh tag <version>` — creates annotated tag (validates format, branch, clean tree)
- `bash scripts/release.sh docker` — builds Docker image + smoke-tests (health, ready, OpenAPI)
- `bash scripts/release.sh verify <version>` — full verification (tag + Docker)

### 2.5 GitLab Mirror DRY-RUN

Updated [`docs/operations/gitlab-sync.md`](../operations/gitlab-sync.md) §7:

- Verified `.gitlab-ci.yml` exists and mirrors GitHub CI
- Verified CI parity (same jobs, same steps, OpenAPI validation added)
- Verified Docker stage gated behind `BUILD_DOCKER=1`
- Verified no secrets in CI config
- **Status:** DRY-RUN complete, execution blocked on owner token

### 2.6 README Refresh

Updated `README.md`:

- Added docs links: RELEASE_PROCESS.md, BACKUP_RESTORE_RUNBOOK.md, gitlab-sync.md
- Added MCP Server (M07) and Content Intake v2 (M09) to capability table
- Added Release Engineering (M08) to capability table
- Added MCP endpoint and Templates routes to API table
- Updated CI description (added OpenAPI validation, Docker build smoke)
- Added deployment section for release process and backup docs

### 2.7 CI Parity (GitHub + GitLab)

Both pipelines now include:

1. Lint
2. Format check
3. Typecheck
4. Test (all workspaces)
5. Build
6. **OpenAPI validation** (new in M08)
7. Conformance C1–C6
8. Secret scan
9. Docker build + smoke (GitHub) / gated (GitLab)

## 3. Evidence

| Check                                             | Result                |
| ------------------------------------------------- | --------------------- |
| `npm run typecheck`                               | PASS (all workspaces) |
| `npm run lint`                                    | PASS                  |
| `npm run build`                                   | PASS                  |
| `npm test`                                        | PASS (all workspaces) |
| `npx tsx apps/server/scripts/openapi-validate.ts` | PASS (50 paths)       |
| `.github/workflows/ci.yml` — OpenAPI step present | PASS                  |
| `.gitlab-ci.yml` — OpenAPI step present           | PASS                  |
| `scripts/release.sh` — syntax valid               | PASS                  |
| No secrets in any new file                        | PASS                  |

## 4. Changed files

| File                                        | Action                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| `docs/deployment/RELEASE_PROCESS.md`        | NEW                                                                             |
| `docs/operations/BACKUP_RESTORE_RUNBOOK.md` | NEW                                                                             |
| `apps/server/scripts/openapi-validate.ts`   | NEW                                                                             |
| `scripts/release.sh`                        | NEW                                                                             |
| `.github/workflows/ci.yml`                  | MODIFIED (added OpenAPI validation step)                                        |
| `.gitlab-ci.yml`                            | MODIFIED (added OpenAPI validation step)                                        |
| `README.md`                                 | MODIFIED (M07/M08/M09 docs links, capability table, API routes, CI description) |
| `docs/operations/gitlab-sync.md`            | MODIFIED (added §7 DRY-RUN verification)                                        |

## 5. Limitations

- **GitLab mirror NOT executed:** blocked on owner token (DRY-RUN only)
- **Docker build NOT executed in this session:** requires Docker daemon; `scripts/release.sh docker` documented for verification
- **Wiki.js publication NOT done:** blocked on API credentials
- **Production deploy NOT done:** requires explicit owner approval
- **First tag NOT created:** requires owner approval for version number

## 6. DoD Checklist

- [x] Code + docs complete
- [x] Typecheck/lint/build clean
- [x] OpenAPI validation script passing
- [x] CI parity (GitHub + GitLab) with OpenAPI gate
- [x] Release process documented
- [x] Backup/Restore runbook documented
- [x] Release engineering script created
- [x] GitLab DRY-RUN documented
- [x] README refreshed
- [x] Report written
- [x] CHANGELOG updated
- [x] Master execution status board updated
- [x] Commit on dedicated branch
- [x] Clean tree
- [x] SHA + changed files recorded
