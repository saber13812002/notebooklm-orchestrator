# Changelog

All notable changes to the NotebookLM Orchestrator are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

Honesty rule: an entry may say "implemented" only with tests; "live-verified"
only with a recorded live run; otherwise "planned".

## [2026-12-17] — v1.0.1 — Fix /nlo 404: API fetch paths now prefixed with NLO_BASE

### Fixed

- **Frontend 404 on `https://ai.ismc.ir/nlo`** (`apps/web`): all `fetch()`
  calls in `api.ts` used absolute paths like `/api/jobs`, which the browser
  resolves against the **origin root** (`https://ai.ismc.ir/api/jobs`)
  instead of the `/nlo` prefix. This hit the RAG Next.js catch-all and
  returned 404 for every API call. Fixed by routing all fetch paths
  through a new `apiUrl()` helper that prepends `NLO_BASE` (`/nlo` in
  production, `/` in dev) with a double-slash guard.
- **`/api/health` reported the wrong commit after deploy**
  (`deploy/deploy.sh`): `data/deployed-commit` was written _after_ the
  service restart, so the new process read the previous deploy's SHA.
  The write now happens _before_ the restart.
- Tests: 4 new cases in `api.test.ts` (`apiUrl` prefixing, no
  double-slash, production-mode expression check, request path
  resolution).

## [2026-12-17] — v1.0.0 — Build/Release identity in UI + API (first tagged release)

### Added

- **UI build footer** (`apps/web`): a subtle fixed indicator in the bottom
  corner of the admin panel showing `v<version> (<commit>) · <builtAt>` —
  so an operator can confirm at a glance that a fresh deploy is live on
  `https://ai.ismc.ir/nlo/` instead of a cached bundle. Values are inlined
  at `vite build` time (version from the root `package.json`, build stamp
  from the build clock, `NLO_COMMIT` from the deploy pipeline) and
  cross-checked against `/api/health` on load (server value wins).
- **`/api/health` now reports release identity** (`apps/server`):
  `version` (root `package.json` semver) and `commit` (short SHA from
  `data/deployed-commit`, written by `deploy/deploy.sh` after each
  successful deploy). OpenAPI description updated to match.
- **Root `package.json` version** `1.0.0` — the single source of truth for
  the semver shown by the UI footer and the API. Tagged `v1.0.0` on main.
- Tests: `build-footer.test.tsx` (renders inlined info; server value wins;
  production API base `/nlo/api/health`), `build-info.test.ts` (server).

### Notes

- No behavior change to jobs/sessions/proxies; additive only.
- Release notes on the `v1.0.0` GitHub tag summarize this entry.

## [2026-12-04] — Post-handoff: web build in deploy.sh; M02-C re-check; owner actions

### Deploy (automated `apps/web` frontend build)

- **New** (`1a294c0`): `deploy.sh` now builds the `apps/web` frontend on
  deploy when the web manifest changed (fail-safe trigger: rebuild if the
  manifest changed, or if no prior deployed manifest is recorded). It runs a
  full `npm ci` (devDeps required for the Vite toolchain) and is
  **fatal-on-failure** — a failed web build aborts the deploy before the
  server restart.
- **Test:** [`deploy/test/deploy-web-build.test.sh`](deploy/test/deploy-web-build.test.sh)
  — **13/13 assertions passed / 0 failed** (self-contained, throwaway fake
  git repo; extracts the decision block from `deploy.sh` and asserts
  `NEED_WEB_BUILD` / `MANIFEST_CHANGED` outcomes for the key scenarios).
- **Docs:** [`docs/deployment/RELEASE_PROCESS.md`](docs/deployment/RELEASE_PROCESS.md)
  gained §9. 3 files changed, 274 insertions(+), 9 deletions(-). Already
  committed and pushed to `origin/main`.

### M02-C live re-check (2026-12-04 22:27 UTC, host 172.30.0.133)

- **Service healthy:** `systemctl` active since 2026-12-01 17:52:33;
  `/api/health` and `/api/health/ready` both ok; `proxyRuntime` xray
  available.
- **Still blocked:** the NotebookLM region/anti-abuse gate is still active.
  The active account is `acc_5a03a60bbda24085` ("saber (imported)", enabled,
  default). Auto-ops session-refresh has been failing continuously since at
  least 19:22 UTC through 22:27:39 UTC with: `NotebookLM redirected this
request to its region / anti-abuse access gate: https://notebook.google/
(location=unsupported)`.
- **Last verified-good region window:** ended 2026-12-01 ~09:14 UTC.
- **Verdict:** M02-C live job **BLOCKED** (egress VLESS IP region
  unsupported). No live job was run; no files or services were changed on
  the host. **To unblock:** the egress IP must move to a supported region
  (or the gate must clear for the current IPs); then a single manual
  re-verify confirms.

### Post-handoff owner actions — WAITING_FOR_OWNER

Per "execute ONLY explicitly authorized items" and "do not fabricate",
owner flags/tokens were **not** provided (left as placeholders). No
production webhook was issued, no Wiki.js pages were published, and no
GitLab mirror was pushed.

| Action                    | Status              | What the owner must supply to proceed                                                       |
| ------------------------- | ------------------- | ------------------------------------------------------------------------------------------- |
| RAG_WEBHOOK_SETUP_ON_PROD | `WAITING_FOR_OWNER` | Confirmation to issue a scoped token, the bot's public webhook URL, and the webhook secret. |
| WIKIJS_PUBLISH            | `WAITING_FOR_OWNER` | An API token for `https://docs.ai.ismc.ir`.                                                 |
| GITLAB_MIRROR             | `WAITING_FOR_OWNER` | Project create/owner credentials for `git.ai.ismc.ir`.                                      |

### Notes

- Live provider execution remains blocked (egress region) — unchanged.
- Verification gates all green this session (see
  [`docs/reports/NLO-MASTER-EXECUTION-STATUS.md`](docs/reports/NLO-MASTER-EXECUTION-STATUS.md)
  §12.5).

## [2026-12-03] — Admin panel verification + /nlo nginx prefix template persistence

### Admin panel verification (public internet)

- **Verified working end-to-end** on 2026-12-03: `https://ai.ismc.ir/nlo/`
  — index.html **200** (498 B), JS **200** (492,759 B), CSS **200**
  (45,055 B), `/nlo/api/health` **200** JSON, SPA fallback on client
  routes **200**, TLS `*.ismc.ir` valid, no auth gate at nginx.
  Diagnosis report:
  [`docs/reports/NLO_ADMIN_PANEL_DIAGNOSIS_2026-12-03.md`](docs/reports/NLO_ADMIN_PANEL_DIAGNOSIS_2026-12-03.md).
- **Root-cause context:** the 2026-12-02 blank-panel incident was a missing
  `/nlo/assets/` rewrite in the hand-added BT-panel vhost; the upstream SPA
  fallback returned `index.html` (text/html) for JS/CSS requests.

### Deploy (nginx template persistence)

- **New template:**
  [`deploy/nginx/nlo-vhost.stageB-nlo-prefix.conf.tpl`](deploy/nginx/nlo-vhost.stageB-nlo-prefix.conf.tpl)
  — dedicated shared-domain `/nlo`-prefix vhost with SPA + `/nlo/api/` +
  `/nlo/assets/` rewrites → `127.0.0.1:4870`. A vhost re-render can no
  longer drop the rewrites.
- **README incident note:** `deploy/nginx/README.md` updated with the
  2026-12-02/03 blank-panel incident context and pointer to the new
  template.

### Web (prior commit, same date)

- **Fix**: `BrowserRouter` in [`apps/web/src/app/app.tsx`](apps/web/src/app/app.tsx)
  now receives `basename={NLO_BASE}` from the new
  [`apps/web/src/lib/base-path.ts`](apps/web/src/lib/base-path.ts). In
  production builds (Vite `MODE=production`) `NLO_BASE === "/nlo"`; in
  dev/test it is `"/"` — the same split as Vite's `base` in
  [`apps/web/vite.config.ts`](apps/web/vite.config.ts). Client-side
  navigation (sidebar `NavLink`, page `Link`s, `useNavigate`) now resolves
  under `/nlo/...` instead of escaping to the domain root (RAG Next.js
  app). Server-side SPA fallback and the nginx `/nlo*` location blocks are
  unchanged — no nginx edit, no reload.
- **Fix**: [`SidebarItem`](apps/web/src/components/ui/sidebar.tsx) no longer
  renders a nested `<a href="#">` inside the router's `NavLink` anchor
  (invalid HTML, hydration warning, and it defeated client-side
  navigation). It renders a plain `<span>` when no explicit `href` prop is
  passed (the `NavLink`-child case), and keeps the anchor form for
  standalone usage.
- **Tests**: new `apps/web/src/app/app.test.tsx` (basename wiring: every
  sidebar link is root-absolute and prefixed by `NLO_BASE`) and
  `apps/web/src/lib/base-path.test.ts` (mode gate). 32/32 web tests pass.

### Notes

- Live provider execution remains blocked (egress region) — unchanged.
- Post-handoff owner actions (LIVE_TEST_M02_C, RAG_WEBHOOK_SETUP_ON_PROD,
  WIKIJS_PUBLISH, GITLAB_MIRROR) treated as SKIP; readiness docs + owner
  action list remain in `NLO-FINAL-ACCEPTANCE-HANDOFF.md`.

## [2026-12-01] — Final acceptance & handoff (M08-H deploy, integration docs)

### Production

- **Forward-deployed `main @ 2bf4819` to `172.30.0.133`** (from the actually-running
  `f96a9de`) via `deploy/deploy.sh` (owner-authorized `DEPLOY_PRODUCTION_M08_H=YES`):
  migrations 0008–0010 applied at boot; `NLO_RELAY_BASE_URL=https://rag.ai.ismc.ir`
  configured; loopback-only `127.0.0.1:4870` binding verified; pre-deploy hot backup
  `data/backups/pre-m08h-20261201T175143Z/`; 525/525 server tests passed on host;
  rollback `ROLLBACK=1 bash deploy/deploy.sh f96a9de`. Report:
  `docs/reports/NLO-M08H-FORWARD-DEPLOY-REPORT.md`.

### Docs

- **New turnkey RAG + Bale/Telegram integration guide**
  (`docs/integrations/RAG_BALE_TELEGRAM_INTEGRATION.md`) and runnable bundle
  example (`docs/api/examples/bundle-rag-bot.sh`).
- **M08-H forward-deploy report** (`docs/reports/NLO-M08H-FORWARD-DEPLOY-REPORT.md`)
  and **final acceptance & handoff report**
  (`docs/reports/NLO-FINAL-ACCEPTANCE-HANDOFF.md` — acceptance gate 3/5 PASS,
  owner action items, rollback).
- Master execution board updated (M08-H `DONE`, M02-C partial/blocked,
  handoff section).

### Notes

- **LIVE PROVIDER EXECUTION REMAINS BLOCKED** on egress-region: both VLESS
  nodes egress from a NotebookLM-unsupported region, so session verify is
  rejected (`location=unsupported`). Account `acc_f95b0872c0d344cc` enabled,
  xray v26.3.27 healthy; no live job executed and no live results are claimed.
- Wiki.js publication + GitLab mirror: SKIP per owner (readiness docs only,
  not executed).

## [2026-12-01] — Merge to main + push (owner-authorized)

### Done

- **Merge** (`577be2b`): Merged `nlo-integration-delivery` (`74bad93`) into
  `main` (`bc6086b`) with `--no-ff`. 8 commits (Steps 1–7) now on main.
  Clean merge, no conflicts. 714/714 tests verified post-merge.
- **Push**: All 12 local branches pushed to `origin` (GitHub).
  `main` advanced `bc6086b`→`577be2b`; `nlo-integration-delivery`
  advanced `ab9cb5d`→`74bad93`. PUSH_AND_MERGE_TO_MAIN=YES,
  owner-authorized 2026-12-01.

## [2026-11-30] — NLO Integration Delivery (Steps 1–7)

### Done

- **Step 1** (`7305cd4`): FFmpeg 9.1 installed + `NLO_FFMPEG_BIN` configured;
  MP3 transcode live-verified locally (WAV → MP3, exact `buildFfmpegArgs`
  argv). Live environment re-audited (read-only): 3 accounts enabled=0,
  sessions 14 d old, xray egress blocked. M02-C gate documented.
- **Step 2** (`28b0692`): Forward-deploy runbook, GitLab mirror readiness,
  Wiki.js publication readiness, external service integration contract
  (RAG + Bale/Telegram) — all design-stage, not executed.
- **Step 3** (`cd0ac7a`): Bundle API (5 routes on `/api/v1`), HTTP Range
  audio streaming, default bundle prompts (5 item types). 1,302 lines
  across 10 files; 26 new tests. Mock-verified.
- **Step 4** (`ab9cb5d`): Integration contract updated with "Implementation
  (Step 3)" section (I.1–I.12); two new wiki pages created
  (`15-bundle-api.md`, `16-audio-streaming.md`); wiki TOC updated;
  pre-existing lint violation fixed (`TokenScope` type in
  `bundle-api.test.ts`); 14 files reformatted (prettier); full verification
  run. Final assurance report:
  `docs/reports/NLO-INTEGRATION-DELIVERY-FINAL.md`.
- **Step 5** (this commit): Bridge design gaps from Step 2 — RAG provenance
  metadata (`rag` field), `botGate` metadata, `bundle.completed` webhook
  (dispatched once when all items terminal), per-request `webhookUrl`,
  `GET /api/v1/bundle-prompts` (public, exempt from auth), `?public=1` relay
  mode (200 JSON instead of 302), `X-Relay-Host` hint header on `/stream`.
  Additive migration `0010_bundles_metadata.sql`. 18 new tests (33 total in
  `bundle-api.test.ts`). Docs updated (wiki 15/16, contract I.1–I.12,
  WIKIJS_PUBLICATION_READY). Report:
  `docs/reports/NLO-STEP5-BRIDGE-DESIGN-IMPL.md`.
- **Step 7** (this commit): Contract verification & alignment. Reconciled the
  `rag` zod schema to a **superset** accepting both the owner's shape
  (`source`, `query`, `answer`, `citations`) and the existing Step-5 shape
  (`question`, `greenAnswers`, `userId`, `notebookPublicUrl`, `radioTab`) —
  all optional, stored verbatim, returned verbatim. Fixed the relay
  `?public=1` URL to the contract-specified format
  (`${NLO_RELAY_BASE_URL}/nlo/relay/${bundleId}?type=${type}`). Fixed the
  `bundle.completed` webhook payload to use `completedAt` (ISO 8601) instead
  of `occurredAt`. 9 new tests (42 total in `bundle-api.test.ts`); 714/714.
  Docs updated (contract I.2 rag superset table, wiki 15 rag table +
  completedAt, master status INT-6).

### New API surface (Steps 3 + 5)

| Method | Path                                            | Scope                |
| ------ | ----------------------------------------------- | -------------------- |
| POST   | `/api/v1/bundles`                               | `jobs:write`         |
| GET    | `/api/v1/bundles/:id`                           | `jobs:read`          |
| GET    | `/api/v1/bundles/:id/audio`                     | `jobs:read`          |
| GET    | `/api/v1/bundles/:id/relay?type=`               | `jobs:read`          |
| GET    | `/api/v1/jobs/:id/artifacts/:artifactId/stream` | `jobs:download`      |
| GET    | `/api/v1/bundle-prompts?language=`              | `meta:read` (exempt) |

### Verified (Step 5)

- `npm run typecheck` ✅
- `npm run lint` ✅
- `npm run format:check` ✅
- `npm run build` ✅
- `npm test` — **714/714** (159 shared + 525 server + 30 web)

### Notes

- **LIVE NOT VERIFIED.** All Step 3+5 product code is mock-tested. No real
  NotebookLM job was executed. FFmpeg transcode verified locally only.
- Bot-gate metadata, `bundle.completed` webhook, and per-request `webhookUrl`
  from the Step 2 design are now **implemented** (Step 5).
- Branch `nlo-integration-delivery` is 5 commits ahead of main, not merged
  (owner-gated), not pushed.
- No production deploy. No merge to main. No push.

## [2026-11-30] — Step 2: Production Deploy Runbook + External Service Integration Contracts

### Done

- **`docs/deployment/FORWARD_DEPLOY_RUNBOOK.md`** (M08-H): pre-deploy
  checklist, deploy steps (script + manual), post-deploy verification,
  rollback (code + DB), risk assessment. Status: documented, NOT executed
  (`ALLOW_M08_H_PROD_DEPLOY = NO`).
- **`docs/deployment/GITLAB_MIRROR_READY.md`** (M08-A): ready-to-run steps
  for GitLab mirror setup (project creation, remote add, initial push,
  ongoing mirror, CI). Status: documented, NOT executed
  (`GITLAB_MIRROR_CONFIG = SKIP`).
- **`docs/deployment/WIKIJS_PUBLICATION_READY.md`** (M08-E): ready-to-run
  steps for Wiki.js publication (15 source files, cURL + Node batch script,
  page map). Status: documented, NOT executed (`WIKIJS_CONFIG = SKIP`).
- **`docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`**: RAG +
  Bale/Telegram integration contract — architecture overview, bundle API
  design (NEW endpoints for Step 3), audio streaming model, bot-gate
  metadata, auth model, cURL examples, MCP tools, error envelope, security
  notes. Status: designed, NOT implemented.

### Verified

- `npm run typecheck` ✅
- `npm run lint` ✅
- `npm test` — **665/666 passing** (1 pre-existing Windows libuv flake in
  `e2e-text-to-podcast.test.ts` negative control; not caused by this commit).
  No product code changed; docs only.

### Notes

- No product code changed. Docs only.
- No production deploy. No merge/push.
- NEW endpoints (bundles, stream, bundle/audio) are design targets for
  Step 3 — not yet implemented.
- Branch: `nlo-integration-delivery` (from `main @ bc6086b`).

## [2026-11-30] — Step 1: FFmpeg Setup + Live Environment Re-Audit

### Done

- **FFmpeg installed** (9.1-essentials, gyan.dev build) at
  `C:/Users/s.tabatabaei/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe`.
  No system package manager available (no winget, no choco); direct download
  used. Manual install steps documented in the report.
- **`NLO_FFMPEG_BIN` set** in `.env` to the absolute path. `.env.example`
  already had the variable documented (line 39–47) — no change needed.
- **MP3 transcode verified:** generated 2 s WAV → transcoded to MP3
  (14,515 bytes) using the exact `buildFfmpegArgs` command. Live-verified.
- **Live environment re-audited** (2026-11-30 05:06 UTC, read-only DB):
  - Python venv: ✅ READY (3.13.15)
  - Worker script: ✅ READY
  - FFmpeg: ✅ NOW READY (was NOT READY in M02)
  - Accounts: ❌ ALL DISABLED (0/3 enabled, same as M02)
  - Sessions: ❌ ALL STALE (15–20 days old, 10-min TTL, same as M02)
  - Proxy nodes: ⚠️ Configured + enabled (2 VLESS), but xray crashes
    (exit 0xC0000005 — new finding; not observed in M02)
- **M02-C gate documented:** BLOCKED (ALLOW_M02_C_LIVE_JOB = NO). Exact
  unblock steps (fix xray → enable account → re-verify session → grant
  permission → run scenario) in `docs/reports/NLO-STEP1-FFMPEG-LIVE-AUDIT.md` §3.

### Verified

- `npm run typecheck` ✅
- `npm run lint` ✅
- `npm test` ✅ — **666 tests** (shared 153, server 483, web 30)

### Notes

- No product code changed. Docs + `.env` only.
- No live job executed. No production changes. No merge/push.
- Report: `docs/reports/NLO-STEP1-FFMPEG-LIVE-AUDIT.md`.
- Branch: `nlo-integration-delivery` (from `main @ bc6086b`).

## [2026-11-29] — Mission M10-E: Final Integration — Merge to Main + Push All Branches

### Done

- **Merged m10-integration to main** (fast-forward): `main @ 657260f → c5168a4`.
  21 commits, 61 files changed, +10,354 / −194.
- **All 11 branches pushed** to `origin` (GitHub): `main`, `m10-integration`,
  `m01-live-env`, `m02-live-acceptance`, `m03-rest-acceptance`,
  `m04-webhook-polling`, `m05-durable-recovery`, `m06-ui-acceptance`,
  `m07-mcp`, `m08-release-eng`, `m09-intake-templates`.

### Fixed

- **Stale M03 F15 templates test** — `D-M03-1` (expected `GET /api/v1/templates → 404`)
  is superseded by M09 (merged 2026-11-27), which implemented the T1–T4 catalog.
  Updated to verify the implemented 200 contract; POST still 404.
- **6 doc/report files** — `prettier --write` (pre-existing format drift from the
  mission branches surfaced by `npm run format:check`).

### Verified (on updated m10-integration and main @ c5168a4)

- `npm run typecheck` ✅ (shared, server, web)
- `npm run lint` ✅
- `npm run build` ✅ (web build)
- `npm run format:check` ✅
- `npm test` ✅ — **666 tests** (shared 153, server 483, web 30).
  `e2e-text-to-podcast` B-M00-1 flake did not reproduce.

### Notes

- Production publication (172.30.0.133) is **not** part of M10-E; it remains
  M08-H (`WAITING_FOR_OWNER`, explicit approval gate).
- The 5 one-off `scripts/_resolve_*.py` conflict-resolution helpers were
  deleted before commit (not project code).
- Master board updated: M10-E → `DONE`.

## [2026-11-29] — Mission M01: Live Environment Re-Verification (M01-A through M01-E)

### Verified (re-run at `m01-live-env @ 23b1324`, read-only)

- **M01-A (Python venv):** Python 3.13.15, pip 26.2.2, `notebooklm-py` 0.8.5, `playwright` 1.64.0, `rookie-cookies` 0.6.0. All 18 packages import successfully. `0xC0000006` spawn failure **not reproducible**.
- **M01-B (FFmpeg):** Absent from PATH and `NLO_FFMPEG_BIN` unset. Optional — WAV fallback works (FFMPEG_RUNBOOK §3). Defer to M02.
- **M01-C (Worker ping):** `{"ok": true, "result": {"version": "0.8.5", "playwright": true}}` — PASS.
- **M01-D (Google sessions):** 3 accounts in DB, all `enabled=0`. Default account (`acc_f95b...`) ACTIVE but disabled. All sessions `AUTHENTICATED` but last verified 2026-11-15 (14 days old, beyond 10-min TTL).
- **M01-E (`no_account` root cause):** Code-level trace complete. Root cause is **environmental**, not a code bug: (1) all accounts have `enabled=0` → excluded by `accounts.eligible()`; (2) all sessions are 14 days old → excluded by `isUsable()` 10-minute TTL. The fail-closed behavior is correct by design. Fix requires owner action: enable default account + re-verify session (network egress).
- **Verification:** `typecheck` ✅, `lint` ✅, `test`: shared 128/128, server 356/357 (1 pre-existing Windows libuv flake, B-M00-1), web 30/30.

### Notes

- No product code changed. This was a re-verification and diagnostic mission.
- Report: [`docs/reports/NLO-M01-LIVE-ENV.md`](docs/reports/NLO-M01-LIVE-ENV.md)
- Live provider readiness: worker functional, 2 proxy nodes enabled. Blockers: account enablement + session re-verification + owner permission for real job (M02).

## [2026-11-29] — Mission M10: Integration & Audit — **COMPLETED (MOCK-VERIFIED)**

### Added

- **[`docs/reports/NLO-M10-INTEGRATION-AUDIT.md`](docs/reports/NLO-M10-INTEGRATION-AUDIT.md)** — Full M10 integration audit report: conflict matrix, merge log, 4-path acceptance (MOCK vs LIVE), findings register, verdict.

### Changed

- **`docs/reports/NLO-MASTER-EXECUTION-STATUS.md`** — M10-A through M10-D → `DONE`, M10-E → `WAITING_FOR_OWNER`. M03, M06, M08 statuses updated to reflect completed work. Mission log updated with all 6 mission commits.
- **Formatting drift fix** — 16 files reformatted via Prettier (pre-existing drift from mission branches).

### Verified (mock level — Live NOT verified)

- **M10-A (Conflict Check):** M04→M05→M07→M09 form a linear chain; M08/M06 independent. Only 2 files overlapped across all 6 branches (CHANGELOG.md, master board). Zero source code conflicts.
- **M10-B (Merge + Verification):** 4 fast-forward merges (M04/M05/M07/M09), 2 merge commits with conflicts (M08/M06 — docs only, resolved by union/HEAD-side). Full verification: typecheck ✅, lint ✅, build ✅, format ✅, **tests 647/647** (shared 153, server 464, web 30 — 54 files, 0 failures).
- **M10-C (4-Path Acceptance):** UI (30/30, code-level), REST (464/464 server, 30/30 M04 webhook), MCP (65/65, 13 tools), External E2E (included in server suite). All MOCK-verified. LIVE BLOCKED (M01 prerequisites + owner permissions).
- **M10-D (Audit Report):** 6 findings (all INFO/LOW severity), 5 open WAITING_FOR_OWNER blockers, 6 environment prerequisites for live verification.

### Notes

- No production changes; no push to any remote; no live job execution.
- Branch `m10-integration` ready for owner review and merge to `main` (M10-E).
- 16 pre-existing formatting drift files fixed (Prettier) — committed separately.

## [2026-11-27] — Mission M08: Release Engineering — process docs, CI gates, backup runbook, release tooling — **COMPLETED (DOCUMENTED)**

### Added

- **`docs/deployment/RELEASE_PROCESS.md`** — release conventions: tag format `v<MAJOR>.<MINOR>.<PATCH>[-<PRERELEASE>]`, tagging rules (only on main, annotated, never delete), release types (Stable/RC/Beta/Alpha), 7-step workflow, rollback procedures (immediate/DB/Docker), CI gates table, env vars, release notes format.
- **`docs/operations/BACKUP_RESTORE_RUNBOOK.md`** — backup table (8 paths, frequency/retention), automated backup (deploy.sh), manual backup script (`scripts/backup.sh`), cron schedule, off-host rsync, 5 restore procedures (DB/archives/vault/full-DR/Docker), verification checklist, quarterly testing.
- **`apps/server/scripts/openapi-validate.ts`** — structural OpenAPI 3.0 validator (no external deps): root, path keys, responses, content/schema, $ref resolution, servers. Result: PASS (50 paths, OpenAPI 3.0.3).
- **`scripts/release.sh`** — release engineering CLI: `tag <version>` (annotated tag with validation), `docker` (build + smoke-test: health/ready/OpenAPI), `verify <version>` (tag + docker).
- **OpenAPI validation in CI** — `npx tsx apps/server/scripts/openapi-validate.ts` added to both `.github/workflows/ci.yml` (quality job) and `.gitlab-ci.yml` (quality job).
- **GitLab mirror DRY-RUN** — `docs/operations/gitlab-sync.md` §7: CI parity verified, no secrets in CI config, Docker stage gated, execution blocked on owner token.

### Changed

- **`README.md`** — added docs links (RELEASE_PROCESS, BACKUP_RESTORE_RUNBOOK, gitlab-sync, MCP architecture, Content Intake), updated CI description (OpenAPI validation, Docker smoke), added MCP Server + Content Intake v2 + Release Engineering to capability table, added MCP endpoint + Templates routes to API table, added deployment section for release/backup docs.
- **`.github/workflows/ci.yml`** — added OpenAPI validation step after Build.
- **`.gitlab-ci.yml`** — added OpenAPI validation step to quality job.

### Verified

- `npm run typecheck` — PASS (all workspaces)
- `npm run lint` — PASS
- `npm run build` — PASS
- `npm test` — PASS (all workspaces)
- `npx tsx apps/server/scripts/openapi-validate.ts` — PASS (50 paths, OpenAPI 3.0.3)
- CI parity: GitHub + GitLab both include OpenAPI validation gate

### Notes

- GitLab mirror **NOT executed** (blocked on owner token; DRY-RUN only).
- Docker build **NOT executed** in this session (requires Docker daemon; documented in `scripts/release.sh docker`).
- Wiki.js publication **NOT done** (blocked on API credentials).
- Production deploy **NOT done** (requires explicit owner approval).
- Report: [`docs/reports/NLO-M08-RELEASE-ENGINEERING.md`](docs/reports/NLO-M08-RELEASE-ENGINEERING.md)

## [2026-11-27] — Mission M09: Content Intake v2 — Template Engine, PDF+MD Extraction, LLM Enrichment — **COMPLETED (MOCK-VERIFIED)**

### Added

- **`packages/shared/src/templates.ts`** — Template engine: `ContentTemplate` type (T1–T4 catalog with honest availability), `renderTemplate()`, `validateTemplateParams()` (zod), `buildTemplatePrompt()` (untrusted-content rule: source in `<<<SOURCE>>>` delimiters), `findTemplate()`, `templateAvailability()`, `paramsJsonSchema()` for OpenAPI/MCP schema generation.
- **`packages/shared/src/input-capabilities.ts`** — Added `md` and `pdf` to `ALL_INPUT_FORMATS` and `DOCUMENT_INPUT_FORMATS`; both providers now declare `md` and `pdf`.
- **`packages/shared/src/types.ts`** — `enrichment?: { schemaVersion: 1; summary; topics[]; language; suggestedTitle; entityConfidence } | null` on `JobInput`.
- **`apps/server/src/domain/pdf.ts`** — `NLO_PDF_EXTRACTION=true` gated PDF text extraction via Python `pypdf` subprocess (30s timeout, fail-closed).
- **`apps/server/src/domain/enrichment.ts`** — `enrichMetadata()`: best-effort LLM metadata enrichment (config-gated via `NLO_LLM_ENRICHMENT=true`, default `false`). Uses existing `InternalLlmClient` (LiteLLM proxy). 15s timeout, no retry. Source text in `<<<SOURCE>>>` delimiters (ADR-002). Output validated with zod; any failure → `null` (job proceeds).
- **`apps/server/src/api/routes/templates.ts`** — `GET /api/v1/templates` REST route (meta:read scope).
- **`apps/server/src/domain/templates.repo.ts`** — Template persistence (SQLite `0008_content_templates.sql` migration).
- **`apps/server/src/db/migrations/0008_content_templates.sql`** — Migration for `content_templates` table.
- **`apps/server/test/templates.test.ts`** — 10 integration tests: T1–T4 catalog, honest availability, auth/scope enforcement, MCP cross-check, OpenAPI contract, template gate at job creation (unknown id, unavailable, invalid params, valid T1).
- **`apps/server/test/enrichment.test.ts`** — 9 unit tests: config gate (disabled → null), valid JSON, markdown code fences, LLM unreachable, HTTP error, invalid JSON, missing zod fields, no choices, SOURCE delimiters.
- **[`docs/reports/NLO-M09-INTAKE-TEMPLATES.md`](docs/reports/NLO-M09-INTAKE-TEMPLATES.md)** — Full M09 mission report.
- **`apps/server/test/document-sources.test.ts`** — Updated: MD file accepted by default, PDF rejected when `NLO_PDF_EXTRACTION` not set.
- **`packages/shared/test/templates.test.ts`** — Unit tests for template engine (render, validate, prompt, availability, find).
- **`packages/shared/test/input-capabilities.test.ts`** — Updated for `md`/`pdf` in format matrix.

### Changed

- **`apps/server/src/config.ts`** — +2 fields: `llmEnrichmentEnabled: boolEnv(env, "NLO_LLM_ENRICHMENT", false)`, `pdfExtraction: boolEnv(env, "NLO_PDF_EXTRACTION", false)`.
- **`apps/server/src/app-context.ts`** — `llm: InternalLlmClient` wired into `AppContext`.
- **`apps/server/src/domain/jobs.repo.ts`** — `patchInput(id, input)`: updates `input_json` without a state transition (for LLM enrichment).
- **`apps/server/src/api/job-create-text.ts`** — Best-effort LLM enrichment block after archive init (config-gated).
- **`apps/server/src/api/job-create.ts`** — Best-effort LLM enrichment block in document source path (config-gated).
- **`apps/server/src/mcp/tools.ts`** — `list_templates` tool added (13 total).
- **`apps/server/src/providers/mock-provider.ts`** — `inputCapabilities()` updated: `md` and `pdf` declared.
- **`apps/server/src/providers/python-worker/python-worker-provider.ts`** — `inputCapabilities()` updated: `md` and `pdf` declared.
- **`apps/server/src/api/openapi/spec.ts`** — `GET /templates` path documented.
- **`apps/server/test/mcp.test.ts`** — Tool count 12 → 13; `list_templates` added to expected names.
- **`packages/shared/src/index.ts`** — Exports updated.

### Verified (mock level — Live NOT verified)

- 462 tests passed (36 files) excluding the pre-existing `e2e-text-to-podcast.test.ts` flake (Windows process abort 0xC000013A, NOT caused by M09 changes).
- `npm run typecheck` (all 3 workspaces) ✅, `npm run lint` ✅, `npm run build` ✅.
- LLM enrichment: 9/9 unit tests passed (config gate, valid JSON, code fences, unreachable, HTTP error, invalid JSON, missing fields, no choices, SOURCE delimiters).
- Template engine: 10/10 integration tests passed (catalog, availability, auth, scope, MCP cross-check, OpenAPI, job creation gate).

### Notes

- LLM enrichment is **off by default** (`NLO_LLM_ENRICHMENT=false`); enable with `NLO_LLM_ENRICHMENT=true` and a reachable LiteLLM proxy.
- PDF extraction is **off by default** (`NLO_PDF_EXTRACTION=false`); enable with `NLO_PDF_EXTRACTION=true` and Python 3 + `pypdf` in the worker venv.
- Markdown (`.md`) files are **always accepted** (no config gate).
- T3/T4 templates are marked `deprecated` and **not available** for job creation (honest status).
- No production deploy; no live NotebookLM execution; all verification at mock/unit level.

## [2026-11-26] — Mission M07: MCP Server + Client — **COMPLETED (MOCK-VERIFIED)**

### Added

- **`apps/server/src/mcp/protocol.ts`** — MCP 2025-03-26 protocol types: `JsonRpcRequest`/`JsonRpcResponse`, `InitializeResult`, `ToolDefinition`, `ToolResult`, `CallToolParams`, `MCP_PROTOCOL_VERSION`, `MCP_SERVER_INFO`, `MCP_INSTRUCTIONS`.
- **`apps/server/src/mcp/tools.ts`** — 12 MCP tools (`create_job`, `get_job`, `list_jobs`, `get_job_result`, `get_job_events`, `get_job_attempts`, `list_job_artifacts`, `get_artifact`, `cancel_job`, `requeue_job`, `get_capabilities`, `get_provider_health`) as thin views over the same domain services the REST routes call. Per-tool JSON Schema with `additionalProperties: false`. Scope per tool mirrors `requiredScope()` in `api/v1.ts`.
- **`apps/server/src/mcp/handler.ts`** — `POST /mcp` Streamable-HTTP (request/response) route handler: Bearer token auth, scope enforcement, per-token rate limiting, correlation IDs, JSON-RPC 2.0 dispatch, tool-level errors as `isError: true` (HTTP 200), auth/scope/rate-limit errors as real HTTP statuses with the NLO error envelope. `GET /mcp` and `DELETE /mcp` → 405.
- **`apps/server/src/mcp/client.ts`** — `McpClient` for external MCP hosts: `initialize()`, `listTools()`, `callTool()`, `callToolJson<T>()`, `McpTransportError` (httpStatus, code, correlationId), `McpToolError`.
- **`apps/server/test/mcp.test.ts`** — 65 acceptance tests in 14 sections: discovery/handshake, auth enforcement, scope enforcement, tools/list, create_job (idempotency, validation, webhook), job read tools (REST cross-check), artifact tools (base64, oversize, ownership), cancel/requeue (state machine), capabilities/health, JSON-RPC errors, rate limiting, no side effects, credential safety, client end-to-end.
- **[`docs/reports/NLO-M07-MCP-IMPLEMENTATION.md`](docs/reports/NLO-M07-MCP-IMPLEMENTATION.md)** — Full M07 implementation report with usage guide.

### Changed

- **`apps/server/src/api/server.ts`** — +5 lines: import `registerMcpRoutes` and call it in `buildApp()` (additive; existing routes unchanged).

### Verified (mock level — Live NOT verified)

- 65/65 M07 tests passed.
- Full regression suite: `npm run typecheck` (all 3 workspaces) ✅, `npm run lint` ✅, `npm run format:check` ✅, `npm test` 597 passed / 0 failed, `npm run build` ✅.
- Recovery contract: MCP uses the same service layer as REST (verified by cross-check test), same auth/scope/rate-limit/audit rules, no credential leakage in any response.

## [2026-11-26] — Mission M05: Durable Job Recovery — **COMPLETED (MOCK-VERIFIED)**

### Fixed (production — durable recovery)

- **`apps/server/src/queue/job-runner.ts`** — Risk A: the `locks.refresh(jobId, ttl)` result was previously ignored, so a worker could continue driving a job after losing its lock to another worker. The runner now **stands down** (finalizes the archive and returns the current job state without settling) when the refresh fails, preventing double-driving.
- **`apps/server/src/domain/jobs.lock.ts`** — Risk B: new `resetExpired()` method that deletes only **expired** locks (`expires_at < now`). Previously, boot recovery called `resetAll()` which wiped all locks, including a valid (live) lock held by a concurrently-running worker.
- **`apps/server/src/app-context.ts`** — Boot recovery now calls `lock.resetExpired()` instead of `lock.resetAll()`, and settles orphaned stage rows via `stages.recoverOpen(jobId)` for each recovered job (prevents a stage row from being permanently stuck in the `running` state).
- **`apps/server/src/api/routes/health.ts`** — AC #8: `/api/health/ready` now includes `jobs.byStatus` and `jobs.needsAttention` (count of `NEEDS_ATTENTION` jobs), giving operators a programmatic way to detect jobs requiring manual intervention.

### Added

- **`apps/server/test/durable-recovery.test.ts`** — 17 tests covering all 8 acceptance criteria (AC #1–#8) and 9 fault-injection scenarios (worker crash, stale lock, lock-refresh-failure mid-run, duplicate submit, DB reopen, provider timeout/ambiguous, proxy failure, 0-byte artifact, lock TTL math). All use a mock provider with an isolated SQLite DB.
- **[`docs/reports/NLO-M05-DURABLE-RECOVERY.md`](docs/reports/NLO-M05-DURABLE-RECOVERY.md)** — Full M05 acceptance report.

### Verified (mock level — Live NOT verified)

- 17/17 M05 tests passed (8 AC + 9 fault injection).
- Full regression suite: `npm run typecheck` (all 3 workspaces) ✅, `npm run lint` ✅, `npm run format:check` ✅, `npm test` 373 passed / 1 failed (pre-existing flaky Windows libuv assertion in `e2e-text-to-podcast.test.ts`, backlog B-M00-1, unrelated to M05), `npm run build` ✅.
- Recovery contract verified: safe retry for non-ambiguous failures, no auto-retry for ambiguous failures (→ NEEDS_ATTENTION), persisted external task IDs are reused (no duplicate submit), terminal jobs are never re-run, jobs remain trackable after restart.

## [2026-11-26] — Mission M04: Webhook Delivery & Polling Acceptance — **COMPLETED (MOCK-VERIFIED)**

### Added

- **[`docs/reports/NLO-M04-WEBHOOK-POLLING-ACCEPTANCE.md`](docs/reports/NLO-M04-WEBHOOK-POLLING-ACCEPTANCE.md)** — Full webhook acceptance report: 30/30 checks passed (mock-verified). Covers endpoint CRUD, HMAC-signed manual test delivery, 5xx retry with exponential backoff (2s→4s→8s→success at t=13s, attempts=4), 4xx dead-letter, manual job polling, artifact SHA-256 checksum, requeue, delivery log (no secret/payload leak), and job events.

### Changed (production — delivery attempt accounting)

- **`apps/server/src/domain/webhooks.repo.ts`** — `markDelivered` now does `attempts = attempts + 1` so the delivery log reflects the total attempts _including the final successful one_; `markDead` gained an optional `attempts` param to record the final attempt count on dead letters.
- **`apps/server/src/webhooks/dispatcher.ts`** — passes the final `attempts` value to `markDead` so dead-letter rows carry the same attempt count as delivered rows. This makes the G9 delivery log's `attempts` field accurate for both delivered and dead letters.
  - Covered by the existing `webhooks.test.ts` suite (357 server tests pass) and the acceptance script's "delivery log shows 4 attempts" check.

### Fixed (acceptance harness only)

- **`docs/api/examples/webhook-acceptance.sh`** — Six root-cause fixes in the acceptance harness:
  1. Harness now starts the webhook dispatcher (`ctx.webhooks.dispatcher.start()`)
  2. Section 5 uses a separate dead-letter endpoint (no interference with section 4 retries)
  3. Receiver: per-key `failState` Map (no global-mode-state race)
  4. Receiver: `consumeFail` lazily initializes state
  5. Receiver: `mode=reset` trigger to clear in-memory state before section 4
  6. **`py()` helper**: removed `|| echo ""` that masked python3's exit code (the final blocker — caused the polling loop to `break` after the first iteration)

### Verified (mock level — Live NOT verified)

- 30/30 acceptance checks passed: CRUD, HMAC, 5xx-retry→success, 4xx-dead-letter, polling, artifact checksum, requeue, delivery log, job events.
- Backoff pattern confirmed: 2s → 4s → 8s (exponential, base 2000ms).
- Regression suite green: `npm run typecheck` (all workspaces), `npm run lint`, `npm test` (shared 128 + server 357 + web 30 = 515 tests), `npm run build`.

## [2026-11-27] — Mission M06: UI ACCEPTANCE — **COMPLETED (code-level audit)**

### Verified (code-level acceptance — 3,802 lines read; no live walkthrough)

- **Full UI audit:** all 8 feature files (dashboard 266, create-job 402, job-history 217, job-details 635, accounts 965, proxies 725, settings 221, api client 726) + routing (36) + layout (115) + HTML shell (14). No proven deficiencies found.
- **M06-A (Dashboard + Job Management):** PASS — 4 stat cards, recent jobs, infrastructure panel; job create (audio+text, session preflight), history (search/filter/paginate/auto-refresh), details (4 tabs, polling, cancel/requeue, audio player, artifacts)
- **M06-B (Accounts + Artifacts):** PASS — full CRUD, session state machine (7 states), browser import (10 browsers), paste import, health check; audio blob player, artifact download with provenance labels
- **M06-C (Retry/Recovery + Webhooks):** PASS — requeue for NEEDS_ATTENTION, cancel for RUNNING; no webhook UI (correct — server-side config)
- **M06-D (RTL + Responsive):** PASS — `dir="rtl" lang="fa"`, Vazirmatn font, logical CSS properties, responsive grid (sm:2/lg:3), sidebar hidden on mobile
- `npm run typecheck` ✓, `npm run lint` ✓, `npm run build` ✓ (5.64 s), `npm run test --workspace @nlo/web` ✓ (30/30, 4 files)

### Added

- [`docs/reports/NLO-M06-UI-ACCEPTANCE.md`](docs/reports/NLO-M06-UI-ACCEPTANCE.md) — full code-level UI acceptance report

### Notes

- No code changes — the UI required no fixes. Changed files: report + CHANGELOG + master board only.
- Limitation: no live server walkthrough (no running instance available); acceptance is code-level + test verification.

## [2026-11-29] — Mission M03 v2: In-process REST acceptance + contract drift audit (branch `m03-rest-acceptance`)

### Added

- `apps/server/test/rest-client-acceptance.test.ts` — 19-test in-process external REST client acceptance suite (15 flows: health, job create from-text, poll-to-terminal, events, attempts, artifact list/download, job list filter+page, cancel CREATED/RUNNING, requeue NEEDS_ATTENTION, 404 error envelope, accounts CRUD, proxies CRUD, settings GET/PUT, templates 404). Uses `makeAppContext()` + `queue.start()` so jobs execute through the real state machine.

### Verified (mock level — Live NOT verified)

- **19/19 in-process tests PASS** (Vitest `app.inject()`, mock provider, mock proxy runtime, fresh temp data dir per test).
- Contract drift audit (M03-B): compared REST behavior against `api-error.ts`, `types.ts`, `e2e-contract.ts`, `docs/api/README.md`, and `openapi/spec.ts`. Findings: D-M03-1 (templates endpoint is a planned gap for P4-2, not a defect), D-M03-2 (`docs/api/README.md` omits `invalid_srt`/`invalid_docx` error codes). **Zero server code defects.**
- `npm run typecheck` ✓, `npm run lint` ✓, `npm test` 375/376 server + 128/128 shared + 30/30 web (1 flaky `e2e-text-to-podcast` negative control, known B-M00-1, passes in isolation).

### Notes

- Supersedes the v1 cURL-based acceptance (2026-11-26, 23/23). The in-process suite is more rigorous: the queue runs, jobs execute through real state transitions, and artifacts are produced — exactly what an external client observes.
- No production code changes under `apps/` or `packages/`.

## [2026-11-26] — Mission M03: External REST client acceptance (branch `m03-rest-acceptance`)

### Added

- `docs/api/examples/external-acceptance.sh` — external REST acceptance script (10 check groups: health, capabilities, provider, job create→poll→result, artifact list/download, webhook CRUD, error envelope, idempotent replay). Usage: `external-acceptance.sh [baseUrl] [token]`; exit 0 = all pass.
- `docs/reports/NLO-M03-REST-ACCEPTANCE.md` — mission report.

### Verified (mock level — Live NOT verified)

- **23/23 checks PASS** against a bootstrapped mock instance (`NLO_PROVIDER=mock`, `NLO_PROXY_RUNTIME=mock`, fresh temp data dir, port 4871): job `j_e200e3470a60642a211aae6da8ec0282` reached SUCCEEDED; artifact download size verified; webhook CRUD 201/200/204; error envelope `{"error":{"code","message"}}` confirmed for 404/400; token-scoped idempotent replay returns the original job.
- 5 acceptance-script bugs fixed (health field, idempotency guard, webhook `name` field, ASCII output, stat fallback); **zero server defects found** — no changes under `apps/` or `packages/`.
- Regression: `npm test` green at commit time (515 tests, 3 workspaces). One known flaky test — `e2e-text-to-podcast` negative control (B-M00-1, tracked for M05-G) — failed once under full-suite load in this session and passed in isolation and on the prior full run; not a regression from M03 (no `apps/`/`packages/` changes in this mission).

### Notes

- Bootstrap helper `tmp/m03-acceptance-server.ts` is git-ignored (`tmp/`) and intentionally not committed; the bootstrapping pattern (fresh temp data dir + `addAccount` + `addNode`/`markHealthy` + admin token) is documented in the M03 report and mirrors `test/e2e-text-to-podcast.test.ts`.
- Live-level REST acceptance remains M02 scope (needs M01 unblock: FFmpeg + owner-approved account enable).

## [2026-11-29] — Mission M02: Live Acceptance Prep (M02-A/B/C/D) — **PREP DONE, live job BLOCKED**

### Added

- **[`docs/reports/NLO-M02-LIVE-ACCEPTANCE.md`](docs/reports/NLO-M02-LIVE-ACCEPTANCE.md)** — live acceptance readiness + scenario + blocked-job assessment (docs-only, no product code changed).
- Carried in `docs/reports/NLO-M01-LIVE-ENV.md` from `m01-live-env @ bf2968f` (M01 unmerged to `main`; needed as M02's evidence base).

### Verified (re-run at 2026-11-29 20:34 UTC, read-only)

- **M02-A readiness (7 items, 3/7 READY):** Python venv READY (3.13.15, notebooklm-py 0.8.5 — M01 re-confirmed); worker READY (ping `ok:true`); proxy nodes READY (2 enabled VLESS nodes in `data/nlo.sqlite`); FFmpeg NOT READY (absent — MP3-only impact, WAV canonical); accounts NOT READY (all 3 `enabled=0`); sessions NOT READY (newest 14 days old vs 10-min TTL in `isUsable()`); egress UNKNOWN (nodes configured, reachability untestable without an enabled account).
- **M02-B scenario:** text `POST /api/notebooks/from-text` → poll `GET /api/jobs/:id` → SUCCEEDED → `GET /api/jobs/:id/result` with `provenance: "real"` (python-worker always reports `simulated: false`, `python-worker-provider.ts:549` → `job-runner.ts:396`), non-empty coherent answer, real notebook/source IDs. 7-point checklist + 1–5 min expected duration + 1 real account-use cost.
- **M02-C gate: BLOCKED.** Prerequisites: account enabled ❌ (all 0), session in TTL ❌ (14d), egress ❓, permission ✅ (owner grant ≤1 job). No job executed — the single authorized attempt was NOT consumed. Exact unblock: `UPDATE accounts SET enabled=1 WHERE id='acc_f95b0872c0d344cc'` + session re-verification via working Google egress (within the 10-min TTL window), then run the scenario with the real python-worker provider.
- **M02-D readiness assessment:** REST (M03 23/23+19/19), UI (M06 30/30 audit), webhook (M04 30/30), polling (M03/M04), artifacts (M04-D), provenance wiring — all test-audited on sibling branches; the live run is the only unverified item.
- `npm run typecheck` ✓, `npm run lint` ✓, `npm run format:check` ✓ (branch files clean; 1 pre-existing warning on `main`), `npm test`: shared 128/128, server 357/357 (B-M00-1 flake did not reproduce), web 30/30.

### Notes

- Honesty rule honored: live run is **NOT verified** — reported as BLOCKED with owner unblock steps, not faked. No production changes, no merge, no push (branch `m02-live-acceptance`).

## [2026-11-26] — Mission M00 CORRECTION: Production re-verification + continuous execution contract

### Fixed

- **Corrected the "Production: absent" claim** in `NLO-M00-PRODUCT-GAP-ANALYSIS.md` (G6, B-P2-5, §2.2, §4, §9, §11, new §14 addendum). The P4-1.1 audit's "ABSENT" conclusion was a stale workstation-only port-4870 probe (loopback-only bind → port closed from workstation) without SSH. The P5-0 baseline (2026-11-20, SSH-verified) and multiple earlier reports confirm production has been **active on `172.30.0.133` since 2026-11-14 17:35 UTC** at commit `278273a`. The open item is a **forward deploy** (N commits behind `origin/main`), not a first deployment.

### Notes

- Owner accepted M00 and issued the **Continuous Autonomous Parallel Execution** contract (2026-11-26): STOP-after-mission rule cancelled for dev/test/docs in isolated environments; Wave 1 (M01/M03/M04/M05/M07/M08/M09) begins immediately; Wave 2 (M02/M06) after deps; M10 final. Production changes, real job execution, and new version publication remain owner-gated.

## [2026-11-26] — Mission M00: PRODUCT GAP ANALYSIS & DELIVERY BACKLOG — **COMPLETED (READ-ONLY)**

### Added

- **[`docs/reports/NLO-M00-PRODUCT-GAP-ANALYSIS.md`](docs/reports/NLO-M00-PRODUCT-GAP-ANALYSIS.md)** — full product gap analysis at `main @ 25841c0`: capability inventory (27 implemented capabilities + 9 gaps, each status-labeled with code/test/report evidence), gap analysis vs the M00–M10 mission program, PRD, prioritized backlog (P0–P3, stable IDs B-…), dependency map, per-capability acceptance criteria + Definition of Done, file ownership matrix, release-readiness matrix, and the parallel execution plan (wave 1: M01/M03/M04/M05/M08/M09 → wave 2: M02/M06/M07 → M10).

### Verified (re-run at baseline, read-only)

- `npm run build` ✓, `typecheck` ✓, `lint` ✓, `format:check` ✓ (after reformatting the Gate-D RCA md — the only drift at HEAD).
- `npm test`: shared **128/128**, server **356/357**, web **30/30**. The single server failure is a **flaky Windows exit-code artifact** in the E2E negative control (libuv `UV_HANDLE_CLOSING` → child exit `3221226505` instead of `1`; the negative behavior itself was correct — fail-closed FAILED, `provenance: unknown`; passed on immediate re-run). Tracked as backlog item **B-M00-1** (P3).
- Reconciled the P4-1.1 (2026-11-17) action backlog against current HEAD: BL-P1-1 (prettier drift) **CLOSED** by `41ac79b`; BL-P0-1 (production re-deploy), BL-P1-2 (venv `0xC0000006`), BL-P1-8 (MCP) still open → mapped to M08/M01/M07.

### Notes

- Key M00 findings: MCP (server + client) and the template engine are **DESIGNED_ONLY** (architecture + ADRs, zero code); webhook/polling/hourly-auto-retry/durable-recovery are **already implemented + integration-tested** (M04/M05 are primarily real acceptance, not new builds); GitLab one-way mirror is configured in-repo but **no GitLab remote exists**; live provider is locally blocked (venv + FFmpeg) despite a historical live-verified podcast (2026-11-06).
- READ-ONLY mission: no product code changed. Awaiting owner approval to start Wave 1.

## [2026-11-25] — NLO-P5-1A: Gate D ACME CONNECTIVITY RCA — **EVIDENCE COMPLETE** (host-side PASS; edge-layer root cause; no code change)

### Added

- **[`docs/reports/NLO-P5-1A-GATE-D-ACME-CONNECTIVITY-RCA.md`](docs/reports/NLO-P5-1A-GATE-D-ACME-CONNECTIVITY-RCA.md)** — the full 12-step Gate D RCA for the `nlo2.ai.ismc.ir` Let's Encrypt HTTP-01 failure, completed **before** any firewall/ISP change.

### Verified (recorded live evidence, read-only on host)

- **Step 1 (DNS):** public A `nlo2.ai.ismc.ir → 185.213.10.25` (Cloudflare DoH); internal A `→ 172.30.0.133`; **no AAAA** anywhere. PASS.
- **Step 2 (webroot reachability):** benign challenge file served **HTTP 200 + exact body** from the host and from an external network through the public edge `185.213.10.25`. PASS.
- **Step 3 (vhost exclusions):** ACME `^~ /.well-known/acme-challenge/` location has no `auth_basic` and is not subject to the 301 redirect. PASS.
- **Step 4 (exact error):** 3 production + 1 control (`rag.ai.ismc.ir`) + 4 staging attempts all yield `Detail: 185.213.10.25: Fetching http://…/.well-known/acme-challenge/…: Timeout during connect (likely firewall problem)`; nginx `access.log` **0** `acme-challenge` hits.
- **Step 5 (tcpdump :80 during a live Staging validation):** **0 packets** on port 80 reached the host — validator traffic is dropped before nginx. DECISIVE.
- **Step 6 (Staging used):** all debug probes ran against `acme-staging-v02` with throwaway `--cert-name p51a-staging-probe` (deleted after) so production issuance limits were not consumed.
- **Step 7 (separation):** DNS/IPv6/Nginx/Vhost/Webroot/RateLimit all PASS; **edge Firewall/NAT/ISP inbound :80 from LE validator sources = ROOT CAUSE** (reproduced on a control domain → edge-wide, not vhost-specific).
- **Step 12 (server identity):** hostname `AI-TOOLS`, `172.30.0.133/20` (ens33, gw `172.30.15.254`, MAC `00:50:56:ad:fb:00`), public **inbound edge `185.213.10.25`** vs **egress `185.208.180.217`** (asymmetric NAT).

### Notes

- **Step 8** — a precise technical request for the network owner is written into the report (§8): allow **inbound TCP/80** to `185.213.10.25` from Let's Encrypt validator source ranges.
- **No Cloudflare. No Production / global firewall / other-service changes.** All throwaway artifacts (benign challenge file, staging certs, temp scripts) were removed; the Stage A vhost is untouched.
- **Steps 10–11 are DEFERRED** (issue prod cert + test auto-renewal; Stage B HTTPS+BasicAuth + external proof matrix) until the network owner applies the edge fix and the user says **"retry"**.

## [2026-11-16] — Mission NLO-P4-1D: PROVIDER CONFORMANCE SUITE + CI SECURITY GATES — **IMPLEMENTED + TESTED** (Live NOT verified)

### Added

- **`apps/server/test/conformance/`** — the provider conformance suite
  (C1–C6) per [`docs/architecture/NLO_PROVIDER_CAPABILITY_CONTRACTS.md`](docs/architecture/NLO_PROVIDER_CAPABILITY_CONTRACTS.md)
  §4: `runner.ts` (descriptor lint, suite discovery, provider × C1–C6 table,
  exit-code gate) plus six suites (34 tests):
  - **C1 declaration** — descriptor lint vs `providerDescriptorSchema`
    (unknown op → error; stale `verifiedAt` >90d → warning, not failure).
  - **C2 capability honesty** — one test per declared operation
    (`c2:notebooklm.web:<op>`, 13 ops) + an undeclared-operation probe.
  - **C3 lifecycle** — externalId persisted before the first poll; cancel
    settles exactly once.
  - **C4 failure classes** — auth → `AUTH_REQUIRED`, rate_limit →
    `RATE_LIMITED`, transient → DEGRADED at maxAttempts, ambiguous →
    `NEEDS_ATTENTION` with no auto-retry.
  - **C5 concurrency** — 3 concurrent podcast jobs against
    `maxConcurrent=1`: no aliasing, no wedge.
  - **C6 egress boundary** — every provider call goes through the tunnel;
    tunnel death mid-job → job FAILS class `proxy` (fail-closed, never a
    direct fallback); no proxy node → FAILS before any egress; null
    endpoint → `DirectEgressBlockedError`.
- **ESLint module-boundary rules** (`eslint.config.js`) — the provider layer
  may not import proxy/queue internals directly; it names dependencies
  through the `proxy/gateway.js` type re-exports.
- **CI jobs (both pipelines)** — `conformance` (runner; C7 is never run in
  CI) and `secret-scan` (git-grep gate over `git ls-files`, no new
  dependency): 8 patterns (PEM private keys, Google API keys, OpenAI-style
  `sk-`, GitHub PAT, Slack tokens, `NLO_*` env secrets in file form,
  sha256-length hex in TS/JS, `vless://<uuid>@`). Documented allowlist:
  `apps/server/scripts/_add-nodes.py` (production node UUID, script stays
  runnable), `apps/server/test/api.test.ts` (TEST-NET fixture), and the two
  CI files themselves (they contain the scan's own planted fixture line).
  A self-test plants a fixture, expects detection, and leaves the git index
  exactly as found.

### Changed

- **`.github/workflows/ci.yml`** / **`.gitlab-ci.yml`** — the two new jobs,
  mirrored with identical scripts (GitLab runs the secret-scan in a
  `bash <<'…'` heredoc, since its default shell is dash).
- **`apps/server/src/proxy/gateway.ts`** — re-exports the `ProxyManager` /
  `ProxyRuntime` types so the provider layer can name its dependencies
  without importing the proxy module directly.
- **`apps/server/src/queue/job-runner.ts`** — consolidated provider/proxy
  imports through the gateway module.
- **`docs/testing/E2E_TEST_STRATEGY.md`** — new §5: conformance C1–C6 (CI,
  mock level) vs C7 (manual live gate, never CI) + the secret-scan gate.

### Verified

- Conformance suite: **6 files / 34 tests passed**; runner table for
  `notebooklm.web`: C1–C6 all **PASS**, C7 **NOT RUN** (exit 0).
- secret-scan: extracted script executed against this checkout — clean;
  the planted-fixture self-test detected the fixture; index left unmodified
  (exit 0).
- All workspaces: `npm test` green; `tsc --noEmit` clean; ESLint clean;
  Prettier applied to touched files.
- **Level of verification: Unit/Integration (in-process, mock provider)
  passed. Live NOT verified** — C7 (live conformance) is a manual gate and
  was not run.

### Notes

- Rollback: test files + lint rules + CI config; reverts cleanly, no
  runtime behavior change.
- During verification the vless pattern was broadened from IP-only hosts to
  domain hosts (production nodes use domain hosts); the allowlist was
  extended accordingly and the self-test proves the gate still detects.
- No push, no production deployment. P4-1D is the last workstream of
  Mission NLO-P4-1.

## [2026-11-16] — Mission NLO-P4-1C: DURABLE JOB EXECUTION LOCKS (settle-once) — **IMPLEMENTED + TESTED** (Live NOT verified)

### Added

- **`apps/server/src/db/migrations/0007_job_locks.sql`** — `job_locks`
  (`job_id` PK → `jobs(id) ON DELETE CASCADE`, `holder`, `acquired_at`,
  `expires_at`, index on `expires_at`). A row means "this instance is driving
  this job right now"; it is durable, so it survives the holder's crash.
- **`apps/server/src/domain/jobs.lock.ts`** — `JobLocks` (settle-once):
  `acquire(jobId, ttlMs): boolean` (atomic `INSERT … ON CONFLICT` that steals
  only an EXPIRED lock — never a live foreign lock; idempotent for the current
  holder), `release(jobId)` (owner-only), `refresh(jobId, ttlMs)` (owner-only
  lease renewal), `resetAll(): number` (boot sweep), `holder(jobId)` /
  `isHeld(jobId)`. `holderId` is per-process (`process:<pid>:<uuid>`).
  `lockTtlFor(jobTimeoutMs) = max(jobTimeoutMs, 30min) + 10min`;
  `DEFAULT_LOCK_TTL_MS = 40min`.
- **`apps/server/test/settle-once.test.ts`** — 11 tests: F9 (a second holder
  cannot acquire while a live lock is held), idempotent self-re-acquisition,
  owner-only release, expired-lock steal (crash guard), boot `resetAll`,
  `lockTtlFor` math, F-C4 (crash → boot resetAll → re-acquire), and runner
  integration (holds the lock while executing + releases on terminal settle;
  stands down while another instance holds a live lock; does not wedge on a
  stale lock after a boot resetAll).

### Changed

- **`apps/server/src/queue/job-runner.ts`** — `JobRunnerDeps` gains
  `locks?: JobLocks` + `lockTtlMs?`. `run()` acquires the lock at entry (after
  the CREATED/QUEUED gate): on refusal it logs `lock: <id> is held by another
instance; standing down` and returns the job untouched. The lease is
  refreshed on every attempt (retries + podcast), and the lock is released in
  the **outer `finally`** — covering every exit path (SUCCEEDED,
  handleFailure terminal, proxy-fail-closed FAILED, validation/selection
  failure, the late-success cancel path, podcast yield, and the top-level
  error path). `locks` is optional, so legacy single-instance harnesses keep
  their historical behavior.
- **`apps/server/src/app-context.ts`** — constructs one `JobLocks` per process
  and (a) wires it to the runner, (b) calls `lock.resetAll()` **before**
  `jobs.recoverInFlight()` so a crashed run's stale locks never wedge the
  recovered jobs (F-C4), and (c) exposes it as `AppContext.lock`.
- **`apps/server/test/helpers.ts`** — the test harness builds a `JobLocks` and
  passes it to the runner (`TestParts.lock`).
- **`docs/operations/JOB_RECOVERY_RUNBOOK.md`** — new §5 (durable job locks):
  what the lock guarantees, the boot sweep, and how to inspect/clear a wedged
  lock.

### Verified

- `apps/server`: full suite **27 files / 323 tests passed** (incl.
  settle-once 11/11, worker-queue-recovery 4/4, podcast-fault-recovery 19/19,
  e2e text-to-podcast 2/2); `packages/shared`: 12 files / 128 tests;
  `apps/web`: 4 files / 30 tests. `tsc --noEmit` clean (all workspaces);
  ESLint clean on all touched files; Prettier applied to touched files.
- **Level of verification: Unit/Integration (in-process, mock provider)
  passed. Live NOT verified** — no live run was performed for this change.

### Notes

- One new migration (`0007`), pure additive (`CREATE TABLE IF NOT EXISTS` +
  index); existing deployments apply it on boot and keep working.
- No push, no production deployment. The lock is a **defense in depth** for a
  future multi-instance deployment and crash safety; the current single-worker
  `Queue` already prevents double-execution in-process, so behavior is
  unchanged today. Workstream P4-1D (conformance + CI) follows.

## [2026-11-16] — Mission NLO-P4-1B: PROVIDER EGRESS GATEWAY (tunnel → endpoint) — **IMPLEMENTED + TESTED** (Live NOT verified)

### Added

- **`apps/server/src/proxy/gateway.ts`** — `EgressGateway`, the single
  acquisition point for provider egress (ADR-004, core):
  `acquire(ctx, policy)` → `EgressAcquisition { endpoint, reason, rejected }`
  over `ProxyManager.selectAuto`; `release(endpoint)` idempotent
  (`WeakSet`), delegating to `runtime.stopTunnel(nodeId)`; static
  `endpointEnv(endpoint)` (the 8 proxy env vars, host `127.0.0.1`) and
  `browserProxy(endpoint)` — the ONLY places a provider gets egress config.
  `EgressEndpoint { nodeId, localPort, expectedEgressIp, evidenceRef }` is
  the provider-facing descriptor: `evidenceRef = proxy_health:<nodeId>@<lastCheckedAt>`
  and `expectedEgressIp` both from the `ProxiesRepo.health` row. Policies:
  `tunnel-required` (any selection failure ⇒ `EgressAcquireError`, original
  fail-closed message preserved) and `direct-allowed` (direct egress only on
  "no enabled proxy node configured" AND `NLO_ALLOW_DIRECT_EGRESS=1` — the
  existing fail-closed semantics, verbatim).
- **`apps/server/test/egress-gateway.test.ts`** — 11 tests: acquire under
  both policies, health-evidence mapping, direct-endpoint shape, release
  idempotency + no-op for direct endpoints, `endpointEnv`/`browserProxy`
  output.
- **`apps/server/test/fail-closed.test.ts`** — new
  `describe("egress gateway (P4-1B)")` (5 tests): gateway-level
  fail-closed with no nodes (reject, no direct), runner job with no node →
  FAILED + `fail-closed` + 0 egress attempts, healthy node → acquire
  returns the node's loopback port + expected egress IP + evidence ref and
  the job SUCCEEDS with all attempts `viaTunnel`, all-unhealthy nodes →
  reject, and release closes the loopback listener (observed by
  connect → `ECONNREFUSED`, second release is a no-op).

### Changed

- **Provider egress signature (tunnel → endpoint):** all four request types
  in `apps/server/src/providers/types.ts` now carry
  `endpoint: EgressEndpoint | null` + `egress: ProviderEgress` (was
  `tunnel: TunnelHandle | null`); `null` ⇒ fail-closed
  `DirectEgressBlockedError` in the provider egress adapter
  (`apps/server/src/proxy/egress.ts`). `MockProvider` updated to match.
  `TunnelHandle` stays proxy-internal (`runtime.ts`); providers never see a
  tunnel object.
- **`apps/server/src/providers/python-worker/python-worker-provider.ts`** —
  the `tunnelEnv` coupling is **removed** (the audit's coupling point #1):
  provider opts now take `egressGateway?: EgressGateway` (the old
  `proxyManager`/`proxiesRepo` opts are gone). Auth ops (login/refresh)
  acquire with `direct-allowed` and do NOT release (the tunnel outlives the
  request, as before); `runJob`/`prepareAudio` use the runner-supplied
  endpoint via `EgressGateway.endpointEnv`.
- **`apps/server/src/queue/job-runner.ts`** — acquires once per job before
  RUNNING (preferred node from job input), logs `proxy_selected` with the
  acquisition `reason`, releases in `finally`. Fail-closed message
  preserved: `no approved proxy route available (fail-closed): …`.
- **`apps/server/src/app-context.ts`** — constructs the single
  `AppContext.gateway` (with `allowDirect: config.allowDirectEgress`) and
  feeds it to both the python worker and the job runner; the old
  `proxyManager`/`proxiesRepo` python-worker opts are gone.
- **`apps/server/test/helpers.ts`** — test harness builds a gateway over
  the mock runtime (`allowDirect: false`) and passes it to the runner.
- **`apps/server/test/provider-audio.test.ts`** — migrated to `EgressEndpoint`.
- **`apps/server/test/webhooks.test.ts`** — flake fix: the test dispatcher
  runs on a fake clock while outbox rows are stamped with real wall clock
  at publish; `advance()` now catches up to wall clock (+10 ms margin) so
  `dueTick` drains deterministically under parallel test load (pre-existing
  race, surfaced under P4-1B load).

### Verified

- `apps/server`: full suite **26 files / 312 tests passed** (incl. egress
  gateway 11/11, fail-closed with the new gateway describe, provider-audio
  30/30, e2e text-to-podcast 2/2); `packages/shared`: 12 files /
  128 tests passed. `tsc --noEmit` clean (server + shared); ESLint clean on
  all touched files; Prettier applied to touched files.
- **Level of verification: Unit/Integration (in-process, mock provider)
  passed. Live NOT verified** — no live run was performed for this change;
  the Xray runtime remains a stub, as before.

### Notes

- No migrations, no push, no production deployment.
- ADR-004 status moved `PROPOSED` → `IMPLEMENTED` (core) with an explicit
  "still planned" list (account↔node affinity, per-node concurrency cap,
  mid-job re-acquisition, per-descriptor egress policy data — the latter
  lands with the P4-1D conformance suite). `docs/architecture/proxy-design.md`
  gained §8 (Egress Gateway).
- Workstreams P4-1C (durable job locks) and P4-1D (conformance + CI)
  follow as separate commits.

## [2026-11-16] — Mission NLO-P4-1A: PROVIDER REGISTRY + CAPABILITIES API — **IMPLEMENTED + TESTED** (Live NOT verified)

### Added

- **`packages/shared/src/provider-descriptor.ts`** — the provider
  descriptor contract: the canonical **31-operation** union
  (`PROVIDER_OPERATIONS`) verified verbatim against
  `NLO_PROVIDER_CAPABILITY_CONTRACTS.md`; the 5-level honest
  `CapabilityLevel` enum; `providerDescriptorSchema` (strict zod) with
  `authRequirement` (credential kinds / host profiles), `egressPolicy`,
  `maxConcurrent`, `version`, `verifiedAt`, `status`; the
  `NOTEBOOKLM_LIVE_OP_MAP` mapping each contract operation to its backing
  live worker op(s); and `deriveNotebookLmDescriptor()` which copies each
  declared operation's level **verbatim** from the live provider matrix
  (no inflation; no backing live op ⇒ `unsupported`) and stamps the four
  **F-C1 fused operations** (`notebook.create`, `source.add.text`,
  `source.add.file`, `chat.ask`) with an explicit single-job fusion note.
- **`apps/server/src/providers/registry.ts`** — in-process
  `ProviderRegistry` (`add`/`list`/`get`/`activeId`/`capabilitiesResponse`)
  wired into `AppContext` as `ctx.registry`, seeded with the
  `notebooklm.web` descriptor derived from the active provider
  (mock or python-worker).
- **`GET /api/v1/capabilities`** (`apps/server/src/api/routes/capabilities.ts`)
  — returns `{version: "1", providers: [descriptor], activeId}`. New token
  scope **`providers:read`** (7th scope; `admin` still implies it);
  401 `unauthorized` when auth is enforced and no token, 403 `forbidden`
  ("token lacks scope: providers:read") otherwise. OpenAPI spec updated
  (new `providers` tag + `/capabilities` path) — spec↔live drift test
  still green.
- **Tests (TDD red→green):** `packages/shared/test/provider-descriptor.test.ts`
  (18 tests — union, strict schema rejects, verbatim mock + python-worker
  snapshots, F-C1 notes) and `apps/server/test/capabilities.test.ts`
  (10 tests — envelope, **honesty invariant**: every API level equals the
  first backing live op's level verbatim or is `unsupported`, F-C1 notes,
  401/403/200 scope enforcement, 7-scope token flow).

### Changed

- `packages/shared/src/types.ts` — `ProviderCapability` gained optional
  `formats` / `maxInputBytes` / `maxConcurrent` / `egressPolicy` fields.
- `apps/server/src/domain/api-tokens.repo.ts` + `api/routes/tokens.ts` —
  `providers:read` added to `TokenScope` / `ALL_TOKEN_SCOPES`; token
  creation scope `max` raised 6 → 7.

### Verified

- `npm run typecheck` (all 3 workspaces), `npm run lint` — clean.
- `packages/shared`: 12 files / 128 tests passed (incl. 18 new);
  `apps/server`: capabilities 10/10 + full suite green (one pre-existing
  child-process spawn flake, F-B1 class, re-passed in isolation —
  recorded in `docs/reports/NLO_P4_1_PREFLIGHT.md`);
  `apps/web`: 30/30. Prettier clean on all touched files.
- **Level of verification: Unit/Integration/E2E (in-process, mock provider)
  passed. Live NOT verified** — the python-worker descriptor snapshot is
  recorded from the live matrix at baseline `f07ac1f` but no live run was
  performed for this change.

### Notes

- No migrations, no push, no production deployment. The preflight report
  `docs/reports/NLO_P4_1_PREFLIGHT.md` (baseline `f07ac1fc577da4c2803853f274f3deb756aec7b2`,
  GO verdict) is folded into this commit. Workstreams P4-1B (egress
  gateway), P4-1C (durable job locks), P4-1D (conformance + CI) follow as
  separate commits.

## [2026-11-15] — Mission NLO-P4-0: UNIVERSAL MODULAR ARCHITECTURE RESEARCH & DESIGN — **PROPOSED** (docs only — zero code changes)

### Added

- **23 mission documents** (all new, docs-only): 4 ecosystem research docs, 6
  architecture docs, 7 ADRs (`docs/architecture/decisions/ADR-001` …
  `ADR-007`), 2 product specs (`docs/product/`), 2 testing/acceptance docs
  (`docs/testing/`), 1 implementation prompt roadmap for **P4-1…P4-8**
  (`docs/roadmap/NLO_P4_IMPLEMENTATION_PROMPT_ROADMAP.md`, ~72 SP), and the
  final report `docs/reports/NLO_P4_0_ARCHITECTURE_DISCOVERY.md` (25 questions,
  final status table, quality gates A–F).
- **Target architecture (PROPOSED, not implemented):** Provider Registry +
  capability contracts + conformance suite C1–C7 ("declared = tested,
  undeclared = unavailable"); Egress Gateway over the existing proxy manager
  (fail-closed preserved, `tunnelEnv` coupling removed); Account Manager
  (4 credential kinds, keepalive K=240 min, 5-step routing, 9-state session
  machine preserved); universal content intake (PDF/MD/video/URL +
  untrusted-content rule, LLM enrichment best-effort); templates T1–T4 as
  versioned data; manual retry from last safe checkpoint (`/retry`,
  `/checkpoints`, `/recheck`); UNKNOWN_EXTERNAL_STATE poll-first rule;
  per-`FailureClass` failover matrix (no new job statuses); MCP as server
  (9 tools, Streamable-HTTP, per-tool scopes) and client (`mcp_client`
  provider kind via static mapping files); 8 bounded contexts in a modular
  monolith (microservices explicitly not on the P4 path).

### Verified

- Source audit at `main @ 76cd5f03` (server core, providers, auth/sessions/
  accounts/repositories, shared, web, tests, CI) with a dependency/coupling
  map; baseline capability status table with honest labels.
- Ecosystem facts verified 2026-11-15 with named sources: **no official
  NotebookLM/Gemini Notebook API** (consumer or Enterprise); Google rebrand to
  _Gemini Notebook_ 2026-07-16; no ecosystem project has proxy support;
  nblpy (pinned 0.8.5, upstream 0.8.6) supports the T3/T4 generation ops —
  so T3/T4 are a worker-surface gap, not a capability gap.

### Notes

- **No implementation, no migrations, no runtime changes, no pushes** — every
  P4 capability above is PROPOSED; implementation starts with P4-1 only after
  owner approval. The four master docs (README, this CHANGELOG,
  `docs/ROADMAP_MASTER.md`, `docs/reports/NLO_MASTER_EXECUTION_STATUS.md`)
  were updated with PROPOSED/PLANNED statuses only.

## [2026-11-14] — Mission NLO-P2-RESUME: REAL AUDIO PIPELINE (text/file → podcast) — **IMPLEMENTED + INTEGRATION TESTED** (Live NOT verified)

### Added

- **Python worker audio ops** (`generate_audio`, `audio_status`,
  `download_audio`) in the existing `nbl_worker.py` JSON-line protocol — no
  new worker process (29 worker tests).
- **TS provider adapter audio ops** (`generateAudio`, `getAudioStatus`,
  `downloadAudio`) with capability matrix, error-code mapping, and ambiguity
  classification (30 provider tests).
- **Audio lifecycle in the EXISTING job engine**: stages
  `audio_generation` → `artifact_download` → `artifact_store` →
  `mp3_transcode`; resume-never-resubmit (the external task id is persisted
  before polling; a restart re-polls the same task — event
  `podcast_resume_kept`); abort + deadline semantics in the poll loop.
- **Artifact model + storage hardening** (migration
  `0006_audio_artifacts.sql`): audio metadata columns (duration/codec/
  sample-rate/channels/bitrate, sha256, provenance, source_artifact_id —
  NULL = "producer did not report it"), `job_stages` audit table; audio
  signature sniffing + WAV header parse; 0-byte / oversize (default 200 MiB)
  gates; safe temp → final naming inside the job output dir.
- **Secure artifact download API**: `GET /api(/v1)/artifacts/:artifactId/download`
  (ownership-scoped, ETag = sha256, Content-Disposition from the stored
  filename).
- **Optional MP3 transcode** (`NLO_FFMPEG_BIN`, `NLO_MP3_TARGET_KBPS`,
  default 56, clamped 8..320): never fatal — `not_configured` / `failed` is
  reported honestly in the result metadata + events; the original WAV always
  stays canonical.
- **Webhook delivery infrastructure** (independent of Telegram/Bale): outbox
  design, fail-closed SSRF allowlist, HMAC-SHA256 signing
  (`x-nlo-signature: t=…,v1=…`), exponential backoff (2 s ×2, cap 5 min),
  dead-lettering after 8 attempts, admin API (`/webhooks` CRUD +
  `:id/deliveries` + `:id/test`) on both `/api` and `/api/v1` (v1 admin-scoped);
  OpenAPI spec + the bidirectional spec↔route drift test updated.
- **E2E scenario `text-to-podcast`** in `nlo-e2e.ts` (exit codes 0/1/2/3;
  mock results capped at `MOCK_PROVIDER_INTEGRATION_VERIFIED` by the shared
  e2e contract) + local test environment suite (2/2, incl. the fail-closed
  negative control).
- **Fault-injection / recovery matrix**: 19 scenarios FI-01…FI-19, each
  asserting the recorded terminal state, stage rows, and event ledger (19/19).
- **Documentation**: 3 architecture + 4 testing + 4 operations docs and the
  reports `PHASE_NLO_P2_{IMPLEMENTATION,TEST_RESULTS,BLOCKERS}.md`.

### Verified

- `apps/server` **286/286** (24 files); `packages/shared` **110/110**
  (11 files); `apps/web` **30/30** (4 files) — fresh run 2026-11-14
  (Node v24.14.0, Windows, no FFmpeg).
- `typecheck`, `lint`, `build` clean; `format:check` flags only 7
  pre-existing files (verified not in this change set).
- Gate D (local E2E at the mock boundary): scenario exit 0 with verdict
  `MOCK_PROVIDER_INTEGRATION_VERIFIED`; negative control exit 1
  (`FAILED proxy`, fail-closed egress).

### Deployed (2026-11-14, user-approved — local + production)

- **Local**: `278273a` running on `127.0.0.1:4870` and `127.0.0.1:4871`
  (shared `data/`); verified: `/api/health` + `/api/health/ready`
  `ready:true` (python-worker + xray), web UI `200`, OpenAPI `200`
  (91 766 B), `GET /api/v1/webhooks` → `200 {"items":[],"total":0}`
  (NLO-P2 webhook admin route live).
- **Production `172.30.0.133` (host `AI-TOOLS`)**: `deploy.sh origin/main`
  → **DEPLOY SUCCESS `278273a`** (previous good `8abf18a`; DB + env
  backed to `data/backups/`; deps unchanged → install steps skipped;
  service active; `data/deployed-commit` = `278273a`; migration `0006`
  applied at boot `2026-11-14T11:40:01Z`, tables `webhook_endpoints` +
  `webhook_deliveries` present; `/api/health` + `/api/health/ready`
  green; port 4870 loopback-only per security invariant).
- Server regression suite during deploy: **285/286** — one timing-flaky
  `webhooks.test.ts` case (HMAC tick), passes in isolation on server and
  local (16/16 each); not a regression.
- Journal note: one Python worker `SIGABRT` on the first readiness-probe
  close (CPython `_enter_buffered_busy`, `pending=0`); next cycle
  `code=0`; tracked as a hardening follow-up.
- **Still NOT live-verified**: deploying the code ≠ live acceptance;
  `liveDisabled: true` on the server; Gate E remains BLOCKED.

### Notes

- **Live NOT verified**: no Google session / verified egress route / FFmpeg
  on the dev machine — Gate E is a manual procedure
  (`docs/testing/AUDIO_LIVE_ACCEPTANCE.md`); results will be recorded in
  `docs/reports/LIVE_AUDIO_ACCEPTANCE_<date>.md`.
- Backups: full git bundle `data/backups/nlo-p2-resume.bundle` (SHA-256
  `920b90e8473dede3ad7aa80af381c23d8a423ee6aaebc37d2ae92408b3eac543`) taken
  before the first code change. Push to `origin/main` was performed by the
  user from the IDE during the mission (verified `278273a`); deployment on
  2026-11-14 (see `### Deployed` above and
  `docs/reports/NLO_P2_EXECUTION_CHECKPOINT.md` §4).

## [2026-11-10] — Mission NLO-MASTER-2026-11, Phase 3 (unified text/audio workflow): 3.1 document sources + 3.3 audio title fallback — **IMPLEMENTED + UNIT TESTED** (Live NOT verified)

### Added (Phase 3.1 — committed at `e973451`; CHANGELOG entry added retroactively in this commit, per the 2026-11-10 full-project audit)

- **Unified input capability matrix:** every provider now declares
  `inputCapabilities()` (audio / text / document per extension) alongside the
  legacy `capabilities()`; the web client and API surface it so consumers can
  check support **before** uploading. `packages/shared/src/input-capabilities.ts`.
- **Document sources (TXT, DOCX, SRT)** accepted on the existing multipart
  `POST /api/jobs` as an alternative to audio: the text is extracted
  (DOCX via `apps/server/src/domain/docx.ts`, SRT cues flattened with
  timestamps preserved as the stored text), stored as a text source, and the
  job runs the H1 text-to-notebook pipeline. New env var
  `NLO_ALLOWED_DOCUMENT_EXTENSIONS` (default `txt,docx,srt`).
- Shared helpers: `packages/shared/src/srt.ts` (SRT parsing),
  `packages/shared/src/title.ts` (`cleanFilename`, `deriveNotebookTitle`,
  `detectLanguage`, word-boundary truncation).
- 48 new tests: `document-sources.test.ts` (16, in-process E2E with the mock
  provider), `input-capabilities.test.ts`, `srt.test.ts`, `title.test.ts`.

### Added (Phase 3.3 — this commit)

- **Audio-job title fallback:** when a multipart audio job is created without
  a `title` field, the notebook title is now derived from the cleaned audio
  filename (basename only, last extension stripped, `-`/`_` normalized to
  spaces) instead of staying `null`. A user-provided `title` still wins;
  prompt-only jobs keep the legacy `null` title.
- 3 new tests in `apps/server/test/api.test.ts` (filename-derived title,
  user override wins, prompt-only stays null).

### Verified

- `npm test` **278/278** (shared 85 / server 163 / web 30) — fresh run
  2026-11-10, local (Node v24.14.0). Up from 227/227 on 2026-11-09.
- `typecheck`, `lint`, `format:check`, `build` clean — fresh run 2026-11-10.

### Notes

- **Live NOT verified:** no real NotebookLM run was performed for either
  Phase 3.1 or 3.3 in this cycle (mock provider only). Live verification
  remains a manual gate (`apps/server/scripts/e2e-live.ts`), never in CI.
- Full-project audit & session reference:
  [`docs/reports/FULL_PROJECT_AUDIT_2026-11-10.md`](docs/reports/FULL_PROJECT_AUDIT_2026-11-10.md)
  (source map, git connectivity map, production identification, fresh
  verification evidence, open blockers).

## [2026-11-09] — Mission NLO-MASTER-2026-11, Phase 2 close-out: PROXY, SESSION AND REAL AUDIO RELIABILITY — **VERIFIED-COMPLETED** (verification + documentation only, zero code changes)

### Verified (in code at HEAD `d90bb42`; recorded live evidence not re-run)

- **2.1 Proxy reliability:** bounded staged health check (SSRF guard →
  config → runtime → tunnel start → real CONNECT+TLS+HTTP fetch), 10-min
  health TTL, on-demand self-heal only (≤12 candidates, 3 s cap) — **no
  aggressive probe loop** (single-probe design documented: shared nodes
  rate-limit rapid connections). Failing nodes are never selected;
  fail-closed with per-candidate rejection events (`fail-closed.test.ts`,
  17 tests green). france1 healthy + live-verified (carried the real job);
  England_1 `ECONNRESET` remains open (B2 leg).
- **2.2 Session lifecycle:** the 10-minute TTL characterized precisely as
  **cached eligibility** (AUTHENTICATED + `lastVerifiedAt` < 10 min), not
  credential expiry (true expiry surfaces at the next real-service
  re-verify). A job **cannot start** with an unverified/expired session:
  the gate is pre-provider at queue pickup (live fast-fail 26 ms;
  `session-gate.test.ts`, 6 tests green).
- **2.3 Stage-specific audio errors + 12-stage pipeline:** every pipeline
  stage (select → browser validate → multipart → persist → SHA-256 → job →
  account → proxy → source received → source ID → prompt → result
  persisted) mapped to code; stage failures are distinguishable via
  `errorClass` (failure nature) + typed job events + the **stage field
  `jobs.progress_note`** (worker stage keys persisted in real time and
  preserved through the FAILED write). SHA-256 is recorded on persist
  (live byte-identical). Artifact generation/retrieval honestly
  `unsupported` (master Phase 4, B9) — never fabricated.
- **Regression:** full suite re-run 2026-11-09 — `npm test` **227/227**
  (shared 53 / server 144 / web 30), `typecheck`, `lint`, `format:check`,
  `build` all clean. Matches the 2026-11-06 baseline exactly (no code
  changed).

### Notes

- **No user-visible behavior changed** — this is a verification +
  documentation close-out; no `src/` file was modified. The close-out brief
  allowed distinct per-stage `error.code` values "**or a stage field**";
  the stage field (`progress_note`) already exists and is exercised
  end-to-end, so per AGENTS.md §1.3 no code change was made (rationale
  recorded in the report §4.1).
- **Phase renumbering** (per the close-out brief): 2 = proxy/session/audio
  reliability (this close-out), 3 = Unified text/audio workflow (**next**,
  deliverable `PHASE_3_UNIFIED_INPUT_AND_NOTEBOOK.md`), 4 = Deep Dive +
  audio conversion (B9/B6), 5 = Webhooks + integration (B8), 6 = production
  deploy (B5), F = final acceptance. Webhook work is **not dropped** — it
  moves to Phase 5 and remains PENDING (needs B8).
- Remaining gaps handed to Phase 3+ (report §7): no per-node long-hold
  stability metric (15–17 min mode unproven); stage is free-text, not a
  machine-readable enum; B8/B9/B6 open; England_1 node failing; prod 7
  commits behind `origin/main`.
- Report: [`docs/reports/PHASE_2_AUDIO_RELIABILITY.md`](docs/reports/PHASE_2_AUDIO_RELIABILITY.md)
  (8 sections: exec summary + live evidence pointer; per-node proxy audit;
  session TTL + gate; error-stage matrix + 12-stage mapping; live
  acceptance evidence (LIVE-labeled); regression before/after; remaining
  gaps + Phase 3 handoff; commits + verification levels).

## [2026-11-06] — Mission NLO-PHASE-2-AUDIO-LIVE-2026-11: real audio live acceptance — **LIVE AUDIO VERIFIED** (local, no code changes)

### Verified (live — real NotebookLM, local dev server 4871)

- **One real Persian audio job, end-to-end, SUCCEEDED.**
  `j_367ea5baa8382e2ec42d7a29dcfe5b3b` — multipart `POST /api/jobs` with
  user-selected `sample_90s.mp3` (720,429 B, `audio/mpeg`, SHA-256
  `85de5f0a…0748a`, integrity byte-identical in `input_json`) → HTTP 201 →
  account gate (fresh verified session) → france1 VLESS tunnel → python
  worker → **real NotebookLM**: notebook + audio source uploaded
  (`uploaded:true`), conversation turn 1 → verbatim Persian transcript.
  **50.2 s total**; attempt 1 outcome `ok`.
- **Provenance: real.** DB row: `result_provenance="real"`,
  `result_provider_meta_json.simulated=false`,
  `provider="python-worker"`, real notebook/source/conversation IDs;
  `GET /api/jobs/{id}/result` → `provenance:"real"`; job visible in the
  Web UI data feed.
- **Google session re-auth (browser-import)** unblocked the run:
  `chrome::Profile 3` import (200, 53 s) after the user's Chrome was
  force-killed with explicit approval (cookie-DB lock); official
  re-verify against the real service: `ok:true, "verified against service
(453 notebooks)"`; `sessionUsable:true` at submission.
- **Proxy diagnostics:** france1 healthy (staged check PASS 771 ms) and
  carried the job live; England_1 rejected by the selector
  (`read ECONNRESET`) — no node mutated.
- **Regression:** all suites green after the run — `npm test` 227/227
  (shared 53 / server 144 / web 30), `typecheck`, `lint`, `format:check`,
  `build` (Stage 5).

### Notes

- **Zero code changes** in this mission — operational actions + report
  documentation only (no root-cause fix was required: no code failure was
  found). The mission-target error `no eligible google account…` was
  confirmed as the by-design 10-min session-eligibility gate, satisfied by
  a fresh verify.
- Honest caveats: MP3 worked live but is not in the provider's
  provider-verified extension list (label stays `.wav`); the P0 15–17 min
  long-hold failure mode was **not** reproduced and is **not** claimed
  fixed; audio-file content was never printed or committed; no secrets in
  any report/commit.
- Scope: **local only** — production `172.30.0.133` untouched; GitHub
  source of truth updated by docs-only FF push; GitLab check-only (mirror
  inactive).
- Reports: `docs/reports/PHASE_2_STAGE_0_BASELINE.md` …
  `PHASE_2_STAGE_5_REGRESSION.md`, plus the consolidated
  `PHASE_2_AUDIO_LIVE_ACCEPTANCE.md` (27 sections, final status
  `COMPLETE — LIVE AUDIO VERIFIED`).

## [2026-11-06] — Mission NLO-MASTER-2026-11, Phase 1 stabilization: worker-wedge fix + 14 regression tests + repo hygiene + credential scan

### Fixed

- **Worker timeout/kill queue wedge** in
  `apps/server/src/providers/python-worker/worker.ts`: the old timeout
  handler deleted the pending entry _before_ `kill()`, so a timed-out
  request could never settle and the single-worker queue wedged until
  restart. The worker now has a **settle-once contract**: every pending
  request is settled exactly once (response, error, timeout, abort,
  stdin-write failure, worker exit, or `close()`); settlement happens
  **before** the worker is killed; `close()` and unexpected exit fail all
  in-flight requests with a structured error; stale late responses are
  dropped as orphaned (no duplicate delivery); SIGTERM→SIGKILL
  escalation is tracked and cleared deterministically; every structured
  log line (spawn, request sent, response, timeout, kill, exit, cleanup)
  carries a **correlation id** (e.g. `job:<jobId>`, `login:<accountId>`).
  No protocol change; no schema change.
- **Orphaned-job recovery on restart**: in-flight jobs are reset to
  `QUEUED` at boot (`recoverInFlight()`, existing columns — no
  migration) with a `restart_recover` event, so a restart never leaves a
  job stuck in `RUNNING`/`RETRY_WAIT`/….

### Added

- **14 regression tests** (fake child processes — no venv, Windows-safe):
  `apps/server/test/worker-supervisor.test.ts` (10: normal path, timeout
  settle-before-kill, dual in-flight timeout, late-response drop, crash,
  early-exit/EOF, SIGTERM-ignore escalation, abort, correlation-id log
  audit, `close()` with in-flight request) and
  `apps/server/test/worker-queue-recovery.test.ts` (4: timeout →
  `NEEDS_ATTENTION` + queue continues; crash → `FAILED` + queue
  continues; single-worker serialization; restart orphan recovery →
  re-run to `SUCCEEDED`), plus the `apps/server/test/fixtures/fake-worker.mjs`
  fixture.

### Verified (mock level — Live NOT verified)

- Full suite: **227 tests / 25 files, 0 failed** (before: 213 / 23);
  `npm run typecheck`, `npm run lint`, `npm run format:check`, and
  `npm run build` all clean.
- **B1 resolved:** the local Python venv (spawn failure `0xC0000142`) was
  repaired out-of-band; the real-worker non-ASCII protocol test
  (`worker-nonascii-protocol.test.ts`) now **runs** (not skipped) and
  passes. Dev server 4871's `configured:false` is stale (process predates
  the repair); restart is an approval-gated action, not performed.
- **1.2 login/session verification (read-only, code-level):** browser
  import is allowlist-restricted (11 browsers); multi-account is
  per-account-by-email; failed auth returns 401 `AUTH_REQUIRED` — a
  failed login **never** creates a fake successful job; the 10-minute
  session TTL is **cached eligibility** (not credential expiry); the
  API/UI never expose cookie values.
- **1.3 LiteLLM credential hygiene (redacted scan, values never printed):**
  no LLM-key env var exists — the key is passed per request via
  `opts.apiKey` → `Authorization: Bearer`. The previously-leaked key was
  found **only** in two untracked, git-ignored files:
  `tmp/myterm.env.txt` and `tmp/server12848.env.json`. Git history
  contains only the 7-char masked prefix `sk-51Rk` (in the P0 report),
  never the full key. `.env` is git-ignored and holds no LLM key.
  **Recommended user action (NOT performed):** rotate the LiteLLM key and
  delete/scrub the two `tmp/` files.

### Notes

- Repo hygiene: 287 staged scratch files unstaged; `.gitignore` additions
  (`tmp/`, scratch artifacts) — commit `ed2868b`.
- No deployment performed; no production changes. Full report:
  `docs/reports/PHASE_1_STABILIZATION.md`.

## [2026-11-06] — Live acceptance attempt #5 (سaber, `acc_315776aeb5b74e33`) — P0 audio final retry: BLOCKED (long-connection failure reproduced); orphan job cleaned up

### Status

- **P0 audio live — still NOT verified (BLOCKED).** Final authorized
  audio retry `j_10d3fbe7c2f97890dfc4932fa3d951fa` (fresh 20 s WAV,
  640044 bytes, multipart `POST /api/jobs`) → `RUNNING`/progress 55
  from 03:05:28 UTC; at 03:06:36 the worker hit `RPC GET_NOTEBOOK
(RemoteProtocolError)` ("retrying 1/3") and then made **zero
  progress for 16+ min** through the source-processing phase — the
  same long-connection failure pattern as attempt #4, now reproduced
  3/3 on long ops. Early-stopped at the 15-min mark (03:20:14 UTC)
  per the runbook; `POST /api/jobs/:id/cancel` → terminal
  `CANCELLED` 03:22:47 UTC (clean: worker timeout had not fired).
  No notebook/source/conversation ids, no `answer_markdown`,
  `provenance=unknown`. H1 text remains LIVE-verified (attempt #4).
  Evidence: `docs/reports/PHASE_P0_AUDIO_RECOVERY.md` §14.
- **Orphan cleanup (attempt #4 job) — done.**
  `j_94d3689555e347e409b5ad9f9734b23f` was left `RUNNING`/progress 55
  with no re-schedule. The cancel API returned `cancelled:true` but
  the job stayed non-terminal: root cause is that in
  `apps/server/src/providers/python-worker/worker.ts` the per-request
  timeout timer deletes the pending entry **before** `kill()`/
  `failAll()`, so the request Promise never settles — the in-process
  queue wedges (`Queue.busy` stuck) and cancel's `onAbort` is a
  no-op. Terminalized the row to `FAILED`/`worker_timeout` after a DB
  backup (`data/backups/nlo-pre-retry5-2026-11-06T02-52Z.sqlite`),
  then force-restarted the dev server to un-wedge the queue.
  (Code fixes documented as follow-ups — not implemented here.)
- **Session re-verify — PASS.** `POST /api/sessions/:id/verify`
  (import refused from `AUTHENTICATED`) succeeded after 3 transient
  fail-closed 500s (both tunnels 15 s health-check timeouts):
  "verified against service (452 notebooks)",
  `lastVerifiedAt=2026-11-06T03:04:33.282Z`.

## [2026-11-06] — Live acceptance attempt #4 (سaber, `acc_315776aeb5b74e33`) — environment unblocked; H1 text LIVE-verified; P0 audio BLOCKED

### Status

- **H1 text live — LIVE VERIFIED.** Job
  `j_27d5753a15ed88a3d06072f03c4aebe6` via
  `POST /api/v1/notebooks/from-text` (Persian canary text,
  `summary.enabled=true`, default master prompt v1) → SUCCEEDED in
  ~28 s against real NotebookLM: real notebook/source/conversation
  ids, `provenance: "real"`, `simulated: false`, genuine structured
  Persian summary with `[1]` source references, DB persistence
  confirmed. Account `سaber` (`acc_315776aeb5b74e33`,
  `saber.tabatabaee@gmail.com`), routed via `france1-SeyedSaber`.
  Evidence: `docs/reports/PHASE_H1_TEXT_TO_NOTEBOOK.md` §14.
- **P0 audio live — still NOT verified (BLOCKED).** All 3 multipart
  `POST /api/jobs` submissions failed: #1
  `j_b45e039af33911ea2de580b7e9d14268` FAILED (auth) — repeated
  `GET_NOTEBOOK ConnectTimeout` through the france1 tunnel, and the
  queue's connectivity retry ran after the 10-min session TTL had
  expired; #2 `j_7f10a3c5f6c524600187882878d86711` FAILED (auth,
  instant) — submission error (stale `lastVerifiedAt`; re-import was
  refused from the `AUTHENTICATED` state and no re-verify was run);
  #3 `j_94d3689555e347e409b5ad9f9734b23f` — worker hit repeated
  `GET_NOTEBOOK RemoteProtocolError`, was force-killed at the 30-min
  worker request timeout, and the job was left orphaned at
  `RUNNING`/progress 55 (no queue re-schedule observed). Root cause:
  unstable france1-SeyedSaber tunnel on long-held connections,
  interacting with the 10-min session TTL. 2-retry budget exhausted.
  Evidence: `docs/reports/PHASE_P0_AUDIO_RECOVERY.md` §13.
- **Auth (browser-import) — PASS.** `chrome::Profile 3` import → 200
  `AUTHENTICATED` (`lastVerifiedAt=2026-11-06T01:07:59.259Z`), later
  re-verified via `POST /api/sessions/…/verify` ("verified against
  service (452 notebooks)", `lastVerifiedAt=01:25:41.224Z`).
- **Environment unblocked:** stale Chrome PID 8392 killed (34
  processes; Profile 3 cookie DB unlocked); dev server 4871 restarted
  (pid 18492 → 45412, SessionId 2) with `provider.issues` clean — no
  further 0xC0000142/3221225794 worker-spawn failures.
- **Ops note:** orphaned job `j_94d3689555e347e409b5ad9f9734b23f`
  remains `RUNNING` in `data/nlo.sqlite` (worker dead, session TTL
  lapsed) and should be cancelled/marked failed by a follow-up ops
  action; it cannot complete.

### Re-verify (P0 audio only)

1. Keep Chrome closed; verify `france1-SeyedSaber` is stable for
   long-held connections (e.g., `POST /api/proxies/node_23e81d9a6ca04d10/health`
   green) before submitting.
2. Fresh `browser-import` (or `POST /:id/verify` if already
   `AUTHENTICATED`) → confirm a fresh `lastVerifiedAt`.
3. Within the 10-min TTL submit the P0 audio job (fresh 15–30 s WAV,
   multipart `POST /api/jobs`,
   `preferredAccountId=acc_315776aeb5b74e33`).

## [2026-11-06] — Live acceptance attempt #3 (سaber, `acc_315776aeb5b74e33`) — BLOCKED: 0xC0000142 at proxy spawn

### Status (no flows verified this attempt)

- **Live acceptance NOT completed.** Browser-import for `سaber`
  (`acc_315776aeb5b74e33`, `saber.tabatabaee@gmail.com`) via
  `POST /api/sessions/…/browser-import` (`chrome::Profile 3`, 180 s) was
  **fired** (unlike attempt #2, which was gated pre-flight) and returned
  **HTTP 401 in 1.08 s**: `browser import failed: proxy route unhealthy
(fail-closed): England_1: xray exited early (code=3221225794,
signal=none)`. The failure occurred at the **xray tunnel spawn** during
  the staged proxy health check — before any cookie read and before any
  python worker spawn. No profile-variant retry (the error is not
  cookie-related). No P0 audio or H1 text job was submitted (auth
  precondition not met; report + STOP per protocol).
- **Both live flows remain NOT verified** (status unchanged):
  - P0 audio live — **NOT verified** (see `docs/reports/PHASE_P0_AUDIO_RECOVERY.md` §12).
  - H1 text live — **NOT verified** (see `docs/reports/PHASE_H1_TEXT_TO_NOTEBOOK.md` §13).
- **Hazard confirmed in a new form:** `query session` showed session 2 =
  `Disc` for the whole attempt (00:34–00:43 UTC) despite a reported
  re-attach at 00:33 UTC. On that `Disc` session the xray health-check
  spawn exited `0xC0000142` (3221225794) — the RDP-disconnect spawn
  hazard, previously observed only on python worker spawns, now also
  killing **xray spawns**, which trips the fail-closed egress gate and
  refuses any live op (correct behavior, surfaced as a clean error).
- **Secondary blocker (would fail next):** the 2026-11-04 Chrome
  instance (PID 8392) was still running — 32–33 `chrome.exe`, with
  `Profile 3\Network\Cookies` mtime actively updating at check time — so
  the cookie DB exclusive lock from attempt #2 was still in place.
- Server-side truth at stop (00:43 UTC): `سaber` → `AUTH_REQUIRED`,
  `lastVerifiedAt: null`, `sessionUsable: false`, `hasAuth: false`, no
  session file.

### Re-verify (exact unblock, then re-run)

1. **Fully close Chrome** (kill the 2026-11-04 instance, PID 8392);
   verify `tasklist | findstr /I chrome` is empty.
2. **Re-attach RDP so session 2 = `Conn`/`Active` before firing the
   import** — attempt #3 proved the proxy gate fails closed at xray
   spawn (0xC0000142) on a `Disc` session.
3. Re-run browser-import for `acc_315776aeb5b74e33` → confirm
   `GET /api/sessions` shows `AUTHENTICATED` + fresh `lastVerifiedAt`
   → immediately (10-min TTL) submit both acceptance jobs.
4. On success, flip the P0 + H1 "Live NOT verified" lines to
   "Live verified" here and in the two phase reports.

## [2026-11-05] — Live acceptance attempt #2 (browser-import + P0 audio + H1 text) — BLOCKED

### Status (no flows verified this attempt)

- **Live acceptance NOT completed.** The second attempt to authenticate
  `sas` (`acc_9ef8fd4d431c49fc`) via `POST /api/sessions/…/browser-import`
  (`chrome::Profile 3`) was **not fired** because a pre-flight check found the
  user's Chrome still running (32 `chrome.exe` processes, PID 8392 = the
  active, visible **Profile 3** window) holding an **exclusive lock** on
  `Profile 3\Network\Cookies`. Probed with the importer's exact access
  pattern: `shutil.copyfile`/`sqlite3 ro`/copy+`sqlite3` all fail
  (`PermissionError [Errno 13]` / `unable to open database file`). Per the
  acceptance protocol the import was skipped (a guaranteed
  "browser database is locked") and **no P0 audio or H1 text job was
  submitted**. Server-side truth at stop: `sas` still `AUTH_REQUIRED`,
  `lastVerifiedAt 2026-10-23` (13 days old), `hasAuth: false`.
- **Both live flows remain NOT verified** (status unchanged):
  - P0 audio live — **NOT verified** (see `docs/reports/PHASE_P0_AUDIO_RECOVERY.md` §11).
  - H1 text live — **NOT verified** (see `docs/reports/PHASE_H1_TEXT_TO_NOTEBOOK.md` §12).
- **Latent hazard observed:** while session 2 dropped to `Disc`, a worker
  spawn on the 4871 dev server exited `0xC0000142` (3221225794) — the known
  RDP-disconnect spawn hazard.

### Known limitation (UI Login button removed — follow-up needed)

- `f8a9ba4` ("single-user local app — remove admin token + auth gate") removed
  the interactive **Login** button (`doLogin`/`sessionLogin`, `LogIn` icon)
  from `apps/web/src/features/accounts/accounts.tsx` **without a
  replacement**. The accounts page no longer offers the browser-based
  sign-in flow, leaving **browser-import** as the only in-UI path to
  authenticate an account — which now also surfaces (correctly, thanks to
  this release's worker fix) a hard dependency on Chrome being fully closed.
  A follow-up commit should restore the Login button (or re-export the same
  `sessionLogin` flow). **Documented as a known limitation; fix not yet
  landed.**

### Re-verify (exact unblock, then re-run)

1. Fully close the user's Chrome (esp. the visible Profile 3 window);
   verify `tasklist | findstr /I chrome` shows no Profile 3 holder.
2. Re-attach RDP (session 2 → `Conn`) to avoid the 0xC0000142 spawn hazard.
3. Re-run browser-import → confirm `GET /api/sessions` shows `AUTHENTICATED`
   - fresh `lastVerifiedAt` → immediately submit both acceptance jobs
     (10-min session TTL).
4. On success, flip the P0 + H1 "Live NOT verified" lines to
   "Live verified" here and in the two phase reports.

## [2026-11-05] — Worker protocol encoding fix (auth)

### Fixed

- **Python worker crashed (exit `0xC0000005`) when any op error contained
  non-ASCII text** (e.g. Persian account/profile names such as `'صابر'`).
  `emit()` serialized protocol frames with `ensure_ascii=False`; on Windows
  the worker's stdout pipe uses the ANSI codepage (cp437), so the write
  raised `UnicodeEncodeError` inside the feed loop's error path, killed the
  loop, and the interpreter crashed at finalization — the real error (e.g.
  the browser-import "browser database is locked. Close your browser and try
  again.") was never delivered and the API reported a cryptic
  "python worker exited unexpectedly". Reproduced live on 2026-11-02
  (account `صابر1404`) and 2026-11-05 (account `sas`); fix is
  `json.dumps(obj)` (pure-ASCII frames, `\uXXXX` escapes parse identically)
  with a regression test (`worker-nonascii-protocol.test.ts`) that spawns
  the real worker and asserts a non-ASCII error is delivered and the worker
  stays alive (test fails with the pre-fix `0xC0000005` symptom).
  **Verified: unit/integration passed** (worker test runs locally where the
  venv exists; skipped otherwise). Note: browser-import on a machine whose
  Chrome is running still fails with the (now properly surfaced)
  "browser database is locked" error — close Chrome first.

## [2026-11-05] — Phase H1 (text-to-notebook API)

### Added

- **`POST /notebooks/from-text`** (both `/api` and `/api/v1` surfaces, scope
  `jobs:write`): create a notebook from a **text string** (JSON body
  `{ title?, text, metadata?, summary? }`). `text` is required and capped by
  `NLO_MAX_TEXT_CHARS` (default 200,000 code points — oversized ⇒ 400 with
  `details.maxTextChars`, reject-don't-split). Missing `title` is derived from
  the first non-empty line of the text. Empty `summary.prompt` applies the
  **versioned default master prompt (v1)**; a caller prompt is recorded as
  version `custom`. `Idempotency-Key` supported (token-scoped replay ⇒ 200 +
  `x-idempotent-replay`). Returns `202 { jobId, status, correlationId,
createdAt, statusUrl }`.
- **`GET /jobs/:id/result`** (scope `jobs:read`): consolidated H1 result —
  `{ jobId, status, notebook: { id, title, url, shareUrl }, source: { id },
summary: { text, promptVersion }, provenance: "real"|"mock"|"unknown" }`.
  `url`/`shareUrl` are **never fabricated** (null until a provider confirms).
- **Runner/provider wiring:** job-runner stores the text at
  `input/text-source.md` and passes `textPath` to the provider; python-worker
  gained the `job_text` op (notebooklm-py `sources.add_text`, verified present
  in notebooklm-py 0.8.5); mock provider extended deterministically
  (`mock_nb_*`/`mock_src_*`/`mock_conv_*`, text-only).
- **OpenAPI:** spec documents both new operations + `FromTextRequest`,
  `FromTextResponse`, `JobResult` schemas (54 ops; bidirectional drift test).
- **Frontend parity (small):** web create-job page gains a **متن مستقیم
  (text)** mode that calls the SAME `POST /api/notebooks/from-text` API
  (legacy surface, no business logic in the frontend); settings response now
  exposes read-only `defaults.max_text_chars`.
- `NLO_MAX_TEXT_CHARS` env var (default 200,000).

### Verified (mock level — Live NOT verified)

- Unit: `packages/shared/test/text-source.test.ts` (7 tests).
- Integration/E2E: `apps/server/test/from-text.test.ts` (11 tests, incl.
  2 full in-process E2E runs to SUCCEEDED with the mock provider),
  `apps/server/test/openapi-v1.test.ts` extended (30 tests total), web
  `create-job.test.tsx` extended (5 tests total). Full `npm test` green.
- **Live NOT verified:** a real NotebookLM text run requires the user's
  Google re-login (sessions expired — see Phase P0 report); runbook in
  `docs/reports/PHASE_H1_TEXT_TO_NOTEBOOK.md`.

## [2026-11-05] — Phase P0 (audio submission repair: preflight UX + 404 mapping)

### Fixed

- **Create-job preflight (web):** the new-job page now loads
  `GET /api/sessions` and, when the effective account (explicitly selected, or
  auto mode with no usable account) has no usable session, disables Submit and
  shows a warning with a link to `/accounts` instead of letting the job fail
  in the queue with `errorClass "auth"` (mirrors the runner's
  AUTHENTICATED + 10-min-TTL rule exactly).
- **404 for unknown account ids (server):** `AccountsRepo.getOrThrow` now
  throws `ApiError(not_found, 404)`, so session routes (`/verify`,
  `/refresh`, `/import`, `DELETE /api/sessions/:id`) return the standard 404
  envelope instead of a generic 500 `internal_error` when an unknown id
  (e.g. a pasted `sess_…` id) is used.

### Added

- `apps/server/test/sessions-404.test.ts` (6 tests) and
  `apps/web/src/features/jobs/create-job.test.tsx` (4 tests).
- `docs/reports/PHASE_P0_AUDIO_RECOVERY.md` — reproduction evidence, root
  cause (expired Google sessions: all accounts `AUTH_REQUIRED`), fixes, and
  remaining blockers (user re-login, xray 0xC0000142 environment issue).

### Verified (mock level — Live NOT verified)

- Unit/Integration passed: full `npm test` 185/185 green; typecheck, lint
  (source tree), format (touched files), and build all clean. No real
  NotebookLM job was run to completion; live verification remains blocked on
  the user's re-login and the dev-box xray spawn failure.

## [2026-11-02] — Phase T0 (stuck files & jobs audit on the live new-host deployment, read-only)

### Verified (read-only)

- **Live deployment identity on `172.30.0.133`:** `nlo.service` active
  (running ~2 days) at commit `b5e9ad3`, loopback-only `127.0.0.1:4870`,
  `/api/health` + `/api/health/ready` OK, python-worker provider configured
  (not mock), xray runtime available, no resident worker process (spawned per
  job), DB `data/nlo.sqlite` (migrations 1–5), per-job layout `data/jobs/<jobId>/`.
- **Job inventory (API cross-checked with read-only DB, `mode=ro`):** exactly
  3 jobs, **all terminal** — `j_34ba…` SUCCEEDED (real provenance; 502
  `ADD_SOURCE_FILE` on attempt 1, auto-recovered on attempt 2), `j_6568…`
  SUCCEEDED (real provenance, clean run), `j_290f…` FAILED in 0.24 s at
  validation (`auth` — "session not verified"; 2026-10-26 E2E-P2, superseded
  by the two successful runs). No QUEUED / RUNNING / RETRY_WAIT /
  NEEDS_ATTENTION / CANCELLED jobs exist.
- **Stuck detection: nothing stuck.** All 3 source files present with
  sha256-matching checksums; no notebook-created-but-no-result cases;
  `artifacts` table empty (correct — text-answer jobs only); both delivered
  `answer.md` outputs present; the 3 identical-input jobs are the
  intentional 2026-10-26 E2E-P2 test trio, not accidental duplicates.
- **Account/session (no contents printed):** `acc_5a03a60bbda24085` ACTIVE
  - default; session `AUTHENTICATED` but last verified
    2026-10-26T17:27:11Z (≈ 7 days stale → freshness re-check required before
    the first live job); proxies: `france1-SeyedSaber` healthy (608 ms,
    2026-10-28, stale → re-check), `England_1` failing (`curl exited 35`) —
    manual review recommended; 1 secret ref (metadata only).
- **Retry table:** both SUCCEEDED jobs = keep as-is (terminal, real);
  `j_290f…` FAILED = **manual review, do NOT auto-retry** (7 days old,
  superseded, side-effect-free in principle but no API retry for terminal
  FAILED — only `NEEDS_ATTENTION` requeue).

### Added

- `docs/reports/PHASE_T0_STUCK_JOBS_AUDIT.md` — 12-section audit: live
  deployment identity, job inventory by state, stuck detection, missing files,
  existing artifacts, notebook relationships, account/session status,
  recovery actions, one recommended safe test candidate, retry table, STOP.

### Notes

- **Mandatory STOP honored:** no restart, deploy, job retry, file
  move/rename/delete, DB record change, session change, or config change.
  Recommended next step (awaiting approval): Scenario-1 live test — one small
  Persian audio file, end-to-end with per-step approval (new job, not a retry
  of `j_290f…`).

## [2026-11-02] — Endpoint-migration addendum, Phase G3-A (new production host secure access + read-only audit)

### Verified (read-only)

- **SSH access to the new production host `172.30.0.133` (`AI-TOOLS`) is
  provisioned and verified:** publickey login as `saber` (local `id_ed25519`),
  host key `ssh-ed25519 SHA256:BP+9ekCAA+LaalRmqt84JQydR+PUwx0GQ8a33t4U7WY`
  pinned; OpenSSH 9.6p1 (host) ↔ OpenSSH_for_Windows 9.5p2 (client), KEX
  `curve25519-sha256`. Passwordless sudo: **no** (firewall state therefore
  unverified — recorded limitation).
- **Host:** Ubuntu 24.04.4 LTS, kernel 6.8.0-147-generic, 20× Xeon Gold 6458Q,
  78 GiB RAM, 686 GiB disk (37 % used), uptime 2 days; Node v22.23.4 at
  `/home/saber/.local/node22/bin` (not on default PATH), Python 3.12.3,
  Docker 29.1.3, ffmpeg 6.1.1, git 2.43.0; systemd `degraded` due to one
  unrelated failed unit (`llmhub-feedback.service`).
- **NLO is already deployed and running on the new host** (found, not assumed):
  `nlo.service` active since 2026-10-31 07:10 UTC, bound **loopback-only**
  `127.0.0.1:4870`, deployed commit `b5e9ad3` (clean ancestor of `50b31e7`),
  `/api/health` + `/api/health/ready` OK (python-worker configured, xray
  runtime available, live egress disabled).
- **LiteLLM on `127.0.0.1:4000` (on-host, read-only):** liveliness + readiness
  healthy, `info.version = 1.101.0`, `/v1/models` 401 without key; **LLM key
  not provisioned** (no key/token/secret lines in the on-host `.env`); no
  inference sent.
- **Legacy s52 data already migrated and intact:** `data/` with `nlo.sqlite`
  (164 K), 5 DB + 5 `.env` backups (0600), `vault.key` (0600), `sessions/`
  (0700, 1 account), `vendor/xray` (40 M), `venv` (198 M, Python 3.12.3),
  3 historical job dirs. No copy/delete/migrate performed; no cookie or
  session contents printed.
- **Deployment prep:** `deploy.sh` (host-agnostic, already prepends
  `node22/bin`) and `nlo.service` (paths + Node PATH verified identical on
  host) require **no adaptation**; advancing to `50b31e7` is a clean
  fast-forward from `b5e9ad3`. On-host `.env`: loopback host/port,
  `NLO_ALLOW_DIRECT_EGRESS=1`, `NLO_INTERNAL_API_BASE_URL` absent (compiled
  default is correct).
- **Security findings (read-only):** live `.env` perms `0664` (recommend
  `0600` in G3-B); firewall unverified (no sudo); LiteLLM binds `0.0.0.0`
  (property of the LLM-proxy service, not NLO); no secrets in repo or on-host
  `.env`.

### Added

- `docs/reports/PHASE_G3A_NEW_HOST_AUDIT.md` — full audit: SSH verification +
  fingerprint, host inventory, running NLO state, LiteLLM verification,
  legacy data inventory (sizes/ownership/permissions only), deploy-file
  review, security findings, and the G3-B deploy/backup/rollback plan.

### Notes

- **Mandatory STOP honored:** no install, deploy, restart, `.env` change, DB
  migration, or firewall/proxy/TLS change was made. Awaiting explicit
  approval for G3-B (deploy to `50b31e7`).

## [2026-11-02] — Endpoint-migration addendum, Phases G1+G2 (live endpoint verification + production readiness)

### Verified (read-only)

- **G1 — live probes from the authorized company network:** TCP
  `172.30.0.133:4000` connected (112 ms); `GET /` 200 (LiteLLM Swagger UI);
  `GET /openapi.json` 200 (1,517,449 B; `info.version = "1.101.0"`);
  `/health/liveliness` 200 (3 ms); `/health/readiness` 200
  (`{"status":"healthy","db":"connected"}`, 2–6 ms over 5 calls);
  `GET /v1/models` without key → deterministic **401** `auth_error`
  ("No api key passed in.") — i.e. **TCP and unauthenticated HTTP are
  live-verified; authenticated `/v1/models` is NOT verified** (LLM key not
  provisioned; no inference request sent).
- **G1 negative control:** `172.30.0.133:4870` refused (NLO still not on the
  new host); DNS `nlo.ai.ismc.ir` A → `172.30.0.133` (TTL 600).
- **G2:** SSH port 22 open (`SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13.20`,
  15 ms; banner only, **no login attempted**); local ssh config/known_hosts
  audited (only legacy s52/jump53 entries — no new-host entry); deploy path
  (`deploy.sh` + `nlo.service`) host-agnostic and ready; `data/` + backups
  absent locally (fresh-host scenario).
- **G2 config sweep:** `NLO_INTERNAL_API_BASE_URL` default
  `http://172.30.0.133:4000` equals the live-verified endpoint; local `.env`
  does not set it; Docker/CI unaffected; client not yet wired into routes
  (Phase E scope). No configuration change made.
- **Regression:** `npm test` on `0e5b8b8` — **175/175** (shared 44 + server
  106 + web 25), including `config-internal-api` (5) and `internal-llm` (6,
  in-process mock — NOT live).

### Added

- Reports:
  [`docs/reports/PHASE_G1_ENDPOINT_LIVE_VERIFICATION.md`](docs/reports/PHASE_G1_ENDPOINT_LIVE_VERIFICATION.md)
  and
  [`docs/reports/PHASE_G2_PRODUCTION_READINESS.md`](docs/reports/PHASE_G2_PRODUCTION_READINESS.md)
  (initial state, commands+results, connectivity evidence, auth status
  without secrets, deployment SHA, config findings, missing credentials,
  backup/rollback readiness, risks, next action).
- [`docs/ROADMAP_MASTER.md`](docs/ROADMAP_MASTER.md) addendum table: G split
  into G1/G2 (done) + G3 (pending, hard approval gate).

### Notes

- Level: **Live (unauthenticated) + Unit/Integration** — mock suite 175/175;
  the live part never sent credentials or inference.
- **Mandatory STOP honored:** no production change, no restart, no `.env`
  change, no deployment, no DNS/proxy/TLS change. G3 is blocked on:
  (1) SSH access to `172.30.0.133` (user + credential, secure channel),
  (2) LLM API key via secret store, (3) on-host fact confirmation
  (paths, Node/Python, `data/` continuity). Awaiting explicit approval.

## [2026-11-01] — Endpoint-migration addendum, Phase F (local verification)

### Verified

- 4871 dev server restarted onto the full addendum tree
  (`3f796a6` + `30b03cd` + `6b9a3ab`, all on `origin/main`):
  `/api/health` and `/api/health/ready` pass (`ready:true`, provider
  `python-worker` configured, proxy runtime `xray` available, live tests
  disabled); web UI served (HTTP 200).
- Full regression on the final tree: **175/175** (shared 44 + server 106 +
  web 25).

### Notes

- Level: **local process verification + Unit/Integration — NOT live.** No
  live provider/egress or real `/v1/models` calls (LLM key still pending).
- Diagnostic: per-readiness worker `spawn → SIGTERM` in the 4871 log was
  investigated and confirmed as the designed transient-probe lifecycle of
  `validateConfiguration()` (clean exit, empty stderr) — not a regression.
- No deployment, DB, or runtime-config change; Phase G (production
  migration on `172.30.0.133`) remains a hard approval gate.
- Report + evidence:
  [`docs/reports/SERVER_ENDPOINT_MIGRATION_PHASE_F.md`](docs/reports/SERVER_ENDPOINT_MIGRATION_PHASE_F.md).
- Phase E commit `6b9a3ab` pushed to `origin/main` 2026-11-01 (approved).

## [2026-11-01] — Endpoint-migration addendum, Phase E (integration tests)

### Added

- New module
  [`apps/server/src/internal-llm.ts`](apps/server/src/internal-llm.ts):
  minimal client for the internal LLM proxy (LiteLLM, OpenAI-compatible).
  Every request targets `config.internalApiBaseUrl`
  (`NLO_INTERNAL_API_BASE_URL`) — no hardcoded host; only `/v1/...` paths are
  accepted; Bearer key sent only when provided; error messages contain only
  the target host, HTTP status, and the upstream `error.message` — never the
  key, never a stack.
- New tests
  [`apps/server/test/internal-llm.test.ts`](apps/server/test/internal-llm.test.ts)
  (6 tests, in-process `node:http` mock on 127.0.0.1 ephemeral ports):
  default base URL is the new host with no reference to the legacy
  `172.20.1.52` (string-level, no network); `GET /v1/models` with correct
  Bearer header + parsed 200 body; proxy down → `llm_unreachable` (clean
  message, no stack, no key); exact LiteLLM 401 envelope → `llm_error` with
  upstream message but no key/header leak; accept-but-never-respond →
  `llm_timeout` (AbortController); non-`/v1` paths (incl. traversal) rejected
  before any network call.

### Tests

- Level: **Unit/Integration — in-process mock HTTP, NOT live.** Full suite
  175/175 (shared 44 + server 106 + web 25).
- Live `/v1/models` against the real proxy remains a manual gate pending an
  LLM API key via secret store (carried to Phase F/G).

### Unchanged (explicit non-goals)

- No route/API surface, provider, DB, or deployment change — the client is a
  standalone module not yet wired into any route.
- No network traffic to any real endpoint from CI.

### Notes

- Report + evidence:
  [`docs/reports/SERVER_ENDPOINT_MIGRATION_PHASE_E.md`](docs/reports/SERVER_ENDPOINT_MIGRATION_PHASE_E.md).
- Phase D commit `30b03cd` pushed to `origin/main` 2026-11-01 (approved).

## [2026-11-01] — Endpoint-migration addendum, Phase D (documentation migration)

### Changed

- Migrated all **current operational** references to the legacy production
  host s52 (`172.20.1.52`) in: [`AGENTS.md`](AGENTS.md),
  [`README.md`](README.md), [`docs/operations/README.md`](docs/operations/README.md),
  [`docs/deployment/s52-deploy.md`](docs/deployment/s52-deploy.md),
  [`docs/wiki/13-developer-guide.md`](docs/wiki/13-developer-guide.md),
  [`docs/wiki/14-deployment-operations.md`](docs/wiki/14-deployment-operations.md),
  [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/api/README.md`](docs/api/README.md)
  (annotated), [`deploy/deploy.sh`](deploy/deploy.sh) (comment),
  [`deploy/systemd/nlo.service`](deploy/systemd/nlo.service) (comment).
- Phrased honestly per the migration state: legacy host s52 decommissioned
  (unreachable); **NLO is not yet running on the new host `172.30.0.133`**
  (re-deployment pending, addendum Phase G); GitLab/Wiki.js already re-homed;
  LiteLLM (`172.30.0.133:4000`) is the internal LLM proxy, **not** NLO.
- Dead guidance removed: standing s52 SSH tunnel (port 14870) no longer
  presented as working access.

### Unchanged (explicit non-goals)

- All `docs/reports/*` + historical CHANGELOG entries (class ② — verbatim
  historical records).
- Other-service references (class ③): `git.ai.ismc.ir`, `docs.ai.ismc.ir`,
  edge `80.191.92.189`, jump53.
- Every `4870` that is the **app's own port** (config default, Dockerfile,
  compose, CI smoke, vite, scripts) — untouched.
- `docs/deployment/s52-deploy.md` **filename kept** (links from
  `docs/operations/README.md`, wiki 14, README, CONTRIBUTING stay valid);
  content notes the filename is historical.
- No code, config, or runtime behavior change — docs/comments only.

### Notes

- Report + evidence:
  [`docs/reports/SERVER_ENDPOINT_MIGRATION_PHASE_D.md`](docs/reports/SERVER_ENDPOINT_MIGRATION_PHASE_D.md).
- Phase C commit `3f796a6` pushed to `origin/main` 2026-11-01 (approved).

## [2026-11-01] — Endpoint-migration addendum, Phase C (centralized config)

### Added

- `NLO_INTERNAL_API_BASE_URL` (default `http://172.30.0.133:4000`) in
  [`apps/server/src/config.ts`](apps/server/src/config.ts) →
  `config.internalApiBaseUrl`. Documented as the **internal LLM proxy
  (LiteLLM, OpenAI-compatible)** — verified 2026-11-01 (read-only) to be an
  LLM API endpoint, not the NLO web address/SSH/proxy. Normalized (trailing
  slashes stripped) and validated (http/https scheme required, fail fast).
- Unit tests: `apps/server/test/config-internal-api.test.ts` (default value,
  override + normalization, https, scheme validation).
- `.env.example` + README env-var table updated.

### Notes

- No runtime consumer yet — the prompt-engine phase (roadmap Phase 9) will
  read `config.internalApiBaseUrl`; no requests are made in this change.
- Audit + connectivity evidence: `docs/reports/SERVER_ENDPOINT_MIGRATION_AUDIT.md`,
  `docs/reports/SERVER_ENDPOINT_CONNECTIVITY.md`; mission: `docs/ROADMAP_MASTER.md`.

## [2026-10-28] — Phase C (API productization)

### Added

- OpenAPI 3.x contract: `/api/openapi.json` (and `/api/v1/openapi.json`) +
  Swagger UI at `/api/docs` (and `/api/v1/docs`), auth-exempt. Spec lives in
  `apps/server/src/api/openapi/spec.ts` and is asserted against the live
  route table in **both directions** by `apps/server/test/openapi-v1.test.ts`
  (no spec↔live drift in either direction).
- Versioned surface `/api/v1/*` mirroring the legacy resource model (52
  operations); the legacy `/api/*` surface is unchanged and un-gated.
- API tokens (C4): create/list/enable/disable/revoke at `/api/v1/tokens`,
  scopes (`jobs:read`, `jobs:write`, `jobs:cancel`, `jobs:download`,
  `meta:read`, `admin`), SHA-256-only storage, plaintext shown exactly once.
  Optional by default (loopback keeps working); `NLO_API_AUTH=1` enforces
  tokens on non-exempt v1 routes (401 + `auth_required`/`auth_failed` audit
  rows). Token management is always `admin`-gated (defense in depth).
- Per-token sliding-window rate limiting
  (`NLO_API_RATE_LIMIT_MAX`, `NLO_API_RATE_LIMIT_WINDOW_MS`) →
  `429 rate_limited` with `details.retryAfterSeconds` + audit row.
- Append-only audit trail (`api_audit_log`) queryable via
  `GET /api/v1/audit` (admin); anonymous traffic is never audited; token
  plaintexts never appear in the log.
- Idempotent job creation (C5): `Idempotency-Key` honored only with a
  resolved token (per-token scoped); replay → `200` +
  `x-idempotent-replay: true`, no duplicate job/archive.
- Correlation IDs: every `/api/v1` response carries `x-correlation-id`
  (echoed or generated `cr_<32hex>`).
- Docs: `docs/api/README.md` rewritten (auth model, scopes, cURL +
  runnable TypeScript client `docs/api/examples/client.ts` + Python
  example), `docs/wiki/08-api-authentication.md` and
  `docs/wiki/09-api-guide.md` updated, `.env.example` + root README
  updated.
- Migration `0005_api_tokens.sql` (api_tokens + api_audit_log tables).

### Fixed

- **Production bug (found by the new tests):** the v1 child-encapsulation
  `onRequest`/`onResponse` hooks were synchronous 2-arg functions;
  Fastify 5's hook runner only advances on a returned Promise or an explicit
  `next` call, so **every `/api/v1` request deadlocked** on a live server.
  Hooks are now async.
- `loadConfig(overrides)`: `NLO_*` integer/boolean vars were read from
  `process.env` directly, silently ignoring overrides (tests and any
  programmatic config injection were bypassed). `intEnv`/`boolEnv` now
  honor the override map.

### Verified

- `npm test` all workspaces green (152 tests: shared 44, server 83 incl. 24
  new, web 25); `npm run typecheck`, `npm run lint`,
  `npm run format:check`, `npm run build` all clean.
- Verification level: **Unit/Integration/E2E (in-process, mock provider)
  passed.** Live (`NLO_LIVE_TESTS`) remains a manual gate only.
- No push, no deploy: s52 continues serving from its current commit until
  a reviewed deploy is requested (Phase D territory).

### Verified (2026-10-28 — live acceptance, `b5e9ad3` deployed on s52 at 13:43Z)

- **Production smoke (s52):** `/api/health` + `/api/health/ready` 200;
  `/api/openapi.json` (52 operations) + `/api/docs` (Swagger UI) live-verified;
  legacy + v1 surfaces green; Web UI (index/asset/SPA fallback) 200; single
  service instance; 3 jobs intact (no data loss); rollback `80a9e66` ready.
- **Deployed-code feature checks** (sandbox, deployed code, mock provider,
  `NLO_API_AUTH=true`): enforced auth (401/403/429 + audit), scopes,
  revoked/disabled tokens, idempotent replay (`x-idempotent-replay`, no
  duplicate job), correlation IDs (echo/generate), and the runnable
  TypeScript client + Python client from `docs/api/README.md`.
- **Not performed (honest):** the one controlled live audio-to-text job —
  session re-verify failed at the NotebookLM region/anti-abuse gate
  (`location=unsupported`, both egress nodes); mock results were never
  reported as live. Full report:
  `docs/reports/PHASE_C_LIVE_ACCEPTANCE.md`.

### Unchanged

- Legacy `/api/*` behavior, loopback trust model, queue/provider/proxy
  internals, docker/compose, deploy scripts.
- Webhooks remain **planned** (Phase G).

## [2026-10-29] — Phase 2 (API Authentication — first-admin bootstrap)

### Added

- **First-admin bootstrap (closes F2):** the token chicken-and-egg
  (`POST /api/v1/tokens` requires an `admin` token, so the first token
  could not be created through the API) is solved by an **offline,
  host-only CLI** — deliberately with **no** unauthenticated (or any)
  network endpoint:
  `npm run bootstrap:admin --workspace @nlo/server`
  (`apps/server/src/domain/first-admin.ts` +
  `apps/server/scripts/bootstrap-first-admin.ts`).
- One-shot: refuses while ANY active (enabled, not-revoked) token exists;
  documented recovery = revoke all active tokens → re-run the CLI (name is
  auto-suffixed `first-admin-2`, … if a revoked row still holds the name).
- Secret hygiene: plaintext (`nlo_<slug>_<64hex>`, 32-byte CSPRNG) shown
  exactly once to the operator; only the SHA-256 hash is stored (same as
  `ApiTokensRepo.create`).
- Attributable, secret-free audit row `first_admin_bootstrapped`
  (`method: CLI`, token id only).
- Tests: `apps/server/test/first-admin.test.ts` — unit (format,
  hash-only storage, one-shot gate, rejection with an active API-created
  token, recovery, name collision/suffix, custom name+scopes, audit row)
  - integration/API-level with `NLO_API_AUTH=true` (chicken-and-egg
    proven: even `POST /api/v1/tokens` is 401 anonymously; bootstrap
    unblocks enforced auth; admin creates scoped tokens via API; revocation
    invalidates the token and re-opens recovery; legacy `/api` untouched).
- Docs: root README (API section + feature-status table),
  `docs/api/README.md` (new "First token (bootstrap)" section),
  `docs/wiki/08-api-authentication.md`, `SECURITY.md` (§1 trust model —
  replaced the stale "no API token" statement), `.env.example`.

### Fixed

- (Found by the new tests) the documented "revoke all → re-run" recovery
  would have failed on the UNIQUE `api_tokens.name` constraint once a
  revoked row still held the name; the bootstrap now auto-suffixes the
  name.

### Verified

- `npx vitest run test/first-admin.test.ts` → 12/12 passing (unit +
  integration, in-process, mock provider). Full gate (`npm test`,
  `typecheck`, `lint`, `format:check`, `build`) green.
- Verification level: **Unit/Integration passed.** No deploy, no
  production restart, and **no** enforced auth activation on s52 in this
  phase (production activation procedure is in
  `docs/reports/PHASE_2_API_AUTHENTICATION.md` and awaits explicit
  approval).

## [Unreleased]

### Added (governance & documentation)

- `AGENTS.md` — permanent development rules for all agents/contributors.
- `CONTRIBUTING.md` — how to propose and land changes.
- `SECURITY.md` — security policy + vulnerability reporting channel.
- `CHANGELOG.md` — this file.
- `docs/` restructured by topic: `architecture/`, `development/`,
  `deployment/`, `security/`, `api/`, `testing/`, `operations/`, `reports/`,
  `wiki/`.
- `docs/wiki/` — customer documentation source (Markdown; published to
  Wiki.js when API credentials are authorized).
- CI: GitHub Actions workflow (lint, typecheck, tests, build) and a ready
  `.gitlab-ci.yml` for the internal GitLab (`git.ai.ismc.ir`).

### Unchanged (explicit non-goals of this change)

- No API changes: no versioning, no new auth, no webhooks — those are Phase C.
- No production restart; s52 continues serving from its current commit until
  a reviewed deploy is requested.

## [2026-10-27] — P3 (repository & deployment audit)

### Added

- `deploy/deploy.sh` — reproducible git-based deployment with DB+env backup
  (5 retained), preflight checks, post-restart health/ready/port/journal
  verification, regression test run, and `ROLLBACK=1` rollback.
- `deploy/systemd/nlo.service` — secret-free production unit (tracked).
- `docs/deployment/s52-deploy.md` — canonical deployment procedure.

### Fixed

- `deploy.sh`: PATH-hardened dependency install + repo-local vitest for
  non-interactive SSH shells.

### Removed

- Tracked Python bytecode cache (`__pycache__/*.pyc`) — regenerable artifact.

## [2026-10-26] — P2 (deployed & live-verified)

### Fixed

- Proxy: probe curl candidates at startup so a broken distro curl is skipped.
- Runner: clear stale error fields when a job succeeds; cancel-vs-late-success
  race; worker cancel/redaction; Windows worker stdin.
- Worker: honor shutdown via stdin EOF + loop signal handlers.

### Verified

- Real NotebookLM job (audio → grounded answer) executed end-to-end through
  the Python worker and Xray tunnel (live-verified; evidence in
  `docs/reports/P3_REPOSITORY_AND_DEPLOYMENT_AUDIT.md`).

## [2026-10-25] — P1 (foundation, deployed)

### Added

- Monorepo (npm workspaces): `apps/server` (Fastify + node:sqlite),
  `apps/web` (React + Vite, Persian RTL), `packages/shared`.
- Job state machine (shared, tested), durable queue with restart recovery,
  job archives (manifest, timeline, attempts, artifacts).
- Provider abstraction: `NotebookLMProvider` interface; MockProvider
  (default) + PythonWorkerProvider (explicit opt-in) with capability matrix.
- Proxy runtime: VLESS URI parser, masking, MockRuntime + Xray adapter;
  fail-closed egress guard (tested).
- Secrets: file vault AES-256-GCM (0600 key), log redaction, safe names,
  SSRF guard (all unit-tested).
- REST API: jobs (create/list/get/events/attempts/artifacts/cancel/requeue),
  accounts + sessions, proxies, settings, secrets (redacted), provider,
  health/readiness.
- Docker: `Dockerfile` (self-contained live-mode image) +
  `docker-compose.yml` (loopback-only, `./data` persistence).
