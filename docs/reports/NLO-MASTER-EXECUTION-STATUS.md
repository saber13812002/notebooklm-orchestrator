# NLO — Master Execution Status (Continuous Autonomous Parallel Execution)

**Contract:** 2026-11-26 owner directive — "NLO — CONTINUOUS AUTONOMOUS PARALLEL EXECUTION"
**Baseline:** `main @ 08c1848` (M00 accepted)
**Production:** `172.30.0.133` (AI-TOOLS) — **ACTIVE** on `2bf4819` (forward-deployed 2026-12-01T17:52Z from `f96a9de`; rollback `f96a9de`)
**Last updated:** 2026-12-04 (post-handoff session)

---

## 1. Execution Board

Status legend: `TODO` | `READY` | `IN_PROGRESS` | `TESTING` | `DONE` | `BLOCKED` | `WAITING_FOR_OWNER`

### Wave 1 (immediate, parallel)

| ID    | Mission | Task                                                   | Status              | Branch/Worktree        | Notes                                                                                                           |
| ----- | ------- | ------------------------------------------------------ | ------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| M01-A | M01     | Diagnose + repair Python venv `0xC0000006`             | `DONE`              | `m01-live-env`         | Re-verified 11-29: Python 3.13.15, notebooklm-py 0.8.5, `0xC0000006` not reproducible                           |
| M01-B | M01     | Install/verify FFmpeg (`NLO_FFMPEG_BIN`)               | `BLOCKED`           | `m01-live-env`         | Re-verified 11-29: absent; optional (WAV fallback); defer to M02                                                |
| M01-C | M01     | Verify worker ping/validate locally                    | `DONE`              | `m01-live-env`         | Re-verified 11-29: ping -> ok:true, v0.8.5, playwright:true                                                     |
| M01-D | M01     | Check Google accounts (within existing permission)     | `DONE`              | `m01-live-env`         | Re-verified 11-29: 3 accounts, all enabled=0, sessions 14d old                                                  |
| M01-E | M01     | Diagnose + fix `no_account` cause                      | `BLOCKED`           | `m01-live-env`         | Code trace complete; root cause environmental (enabled=0 + TTL); fix needs owner                                |
| M03-A | M03     | External REST client acceptance (cURL/Python/Node)     | `DONE`              | `m03-rest-acceptance`  | v2: 19/19 in-process vitest (15 flows); v1: 23/23 cURL — both mock-verified                                     |
| M03-B | M03     | Fix any contract drift found                           | `DONE`              | `m03-rest-acceptance`  | D-M03-1 (templates gap, planned P4-2); D-M03-2 (doc omission); zero server defects                              |
| M04-A | M04     | Webhook delivery acceptance (HMAC, retry, dead-letter) | `DONE`              | `m04-webhook-polling`  | 30/30 PASS (mock-verified)                                                                                      |
| M04-B | M04     | Manual polling acceptance                              | `DONE`              | `m04-webhook-polling`  | Client poll patterns verified                                                                                   |
| M04-C | M04     | Hourly auto-retry acceptance                           | `DONE`              | `m04-webhook-polling`  | NLO_AUTO_RETRY=1, 5000ms                                                                                        |
| M04-D | M04     | Artifact download + checksum verification              | `DONE`              | `m04-webhook-polling`  | SHA-256 verified                                                                                                |
| M04-E | M04     | Webhook redelivery (G9 admin view if missing)          | `DONE`              | `m04-webhook-polling`  | Delivery log, no leak                                                                                           |
| M05-A | M05     | Durable recovery testing (crash-mid-podcast)           | `DONE`              | `m05-durable-recovery` | Crash/restart/DB-reopen verified                                                                                |
| M05-B | M05     | Job lock verification                                  | `DONE`              | `m05-durable-recovery` | Settle-once, stand-down verified                                                                                |
| M05-C | M05     | Worker restart recovery                                | `DONE`              | `m05-durable-recovery` | No duplicate execution verified                                                                                 |
| M05-D | M05     | Safe retry + checkpoint + idempotency                  | `DONE`              | `m05-durable-recovery` | Ambiguous never auto-retry verified                                                                             |
| M05-E | M05     | Fault injection (isolated env)                         | `DONE`              | `m05-durable-recovery` | 9 scenarios, no data loss                                                                                       |
| M05-F | M05     | Fix R-1 (`refresh()` return → stand down)              | `DONE`              | `m05-durable-recovery` | Defect proven + fixed (Risk A)                                                                                  |
| M05-G | M05     | Fix flaky test B-M00-1                                 | `TODO`              | `m05-durable-recovery` | Pre-existing libuv flake, deferred                                                                              |
| M07-A | M07     | MCP server: `/mcp` Streamable-HTTP endpoint            | `DONE`              | `m07-mcp`              | 12 tools, Bearer token auth                                                                                     |
| M07-B | M07     | MCP tool schemas (JSON Schema per tool)                | `DONE`              | `m07-mcp`              | Match REST routes                                                                                               |
| M07-C | M07     | MCP protocol test with Mock Provider                   | `DONE`              | `m07-mcp`              | 65/65 PASS (mock-verified)                                                                                      |
| M07-D | M07     | MCP client adapter (provider kind `mcp_client`)        | `DONE`              | `m07-mcp`              | In-repo McpClient                                                                                               |
| M07-E | M07     | Consumer docs (MCP integration guide)                  | `DONE`              | `m07-mcp`              | Report + architecture update                                                                                    |
| M09-A | M09     | Content Intake v2: PDF extraction                      | `DONE`              | `m09-intake-templates` | NLO_PDF_EXTRACTION gate, pypdf                                                                                  |
| M09-B | M09     | Content Intake v2: Markdown extraction                 | `DONE`              | `m09-intake-templates` | Always accepted, verbatim UTF-8                                                                                 |
| M09-C | M09     | Content Intake v2: URL fetch (SSRF-guarded)            | `DEFERRED`          | `m09-intake-templates` | Out of scope for M09 (Phase G)                                                                                  |
| M09-D | M09     | Template engine: versioned data store                  | `DONE`              | `m09-intake-templates` | `GET /api/v1/templates`                                                                                         |
| M09-E | M09     | Template registry + versioning API                     | `DONE`              | `m09-intake-templates` | T1-T4 catalog, job binding                                                                                      |
| M09-F | M09     | Tests + OpenAPI for intake/templates                   | `DONE`              | `m09-intake-templates` | 50+ new tests, OpenAPI documented                                                                               |
| M09-G | M09     | LLM metadata enrichment (best-effort)                  | `DONE`              | `m09-intake-templates` | NLO_LLM_ENRICHMENT gate, 9/9 tests                                                                              |
| M08-A | M08     | GitLab remote + one-way mirror                         | `WAITING_FOR_OWNER` | `m08-release-eng`      | Needs GitLab URL/creds                                                                                          |
| M08-B | M08     | GitLab CI parity + secret-scan gate                    | `DONE`              | `m08-release-eng`      | OpenAPI validation in both CIs                                                                                  |
| M08-C | M08     | README refresh (install, env, tests, deploy, API)      | `DONE`              | `m08-release-eng`      | M07/M08/M09 docs + capability table                                                                             |
| M08-D | M08     | OpenAPI validation in CI                               | `DONE`              | `m08-release-eng`      | 50 paths, structural validator                                                                                  |
| M08-E | M08     | Customer docs: Wiki.js publication                     | `WAITING_FOR_OWNER` | `m08-release-eng`      | Needs Wiki.js API creds                                                                                         |
| M08-F | M08     | Backup/Restore runbook                                 | `DONE`              | `m08-release-eng`      | 8 paths, 5 restore procedures, DR                                                                               |
| M08-G | M08     | Release engineering (tagging, Docker build verify)     | `DONE`              | `m08-release-eng`      | `scripts/release.sh` + docs                                                                                     |
| M08-H | M08     | Production forward deploy (`278273a` → `08c1848`)      | `DONE`              | `m08-release-eng`      | EXECUTED 2026-12-01: `2bf4819` live on 172.30.0.133 (from `f96a9de`); all smoke checks pass; rollback `f96a9de` |

### Wave 2 (after Wave 1 deps)

| ID    | Mission | Task                                                       | Status    | Branch/Worktree       | Notes                                                                                                                                                                                                                                                                                                                              |
| ----- | ------- | ---------------------------------------------------------- | --------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M02-A | M02     | Live podcast readiness check (post M01+M05)                | `DONE`    | `m02-live-acceptance` | 3/7 READY (venv/worker/proxies); accounts+sessions blocked; egress unknown                                                                                                                                                                                                                                                         |
| M02-B | M02     | Prepare full Live Acceptance scenario                      | `DONE`    | `m02-live-acceptance` | Text from-text scenario + 7-point checklist defined (FFmpeg-free path)                                                                                                                                                                                                                                                             |
| M02-C | M02     | Execute ≤1 real job (if permission exists)                 | `BLOCKED` | `m02-live-acceptance` | PARTIAL 2026-12-01: account enabled (0→1), xray v26.3.27 healthy, tunnels route; session verify BLOCKED by NotebookLM region/anti-abuse gate (both VLESS egress nodes unsupported region; `location=unsupported`). No live job executed. Owner: supported-region egress, then re-verify + 1 live job (NLO-M02-LIVE-ACCEPTANCE.md). |
| M02-D | M02     | Continue real acceptance: REST/UI/Webhook/Polling/Artifact | `DONE`    | `m02-live-acceptance` | Readiness assessment: REST/UI/Webhook/Polling/Artifacts test-audited; live run is the only open item                                                                                                                                                                                                                               |
| M06-A | M06     | UI acceptance: Dashboard + Job Management                  | `DONE`    | `m06-ui-acceptance`   | Code-level audit, 3,802 lines                                                                                                                                                                                                                                                                                                      |
| M06-B | M06     | UI acceptance: Account Management + Artifact Player        | `DONE`    | `m06-ui-acceptance`   | Sessions, proxies, downloads                                                                                                                                                                                                                                                                                                       |
| M06-C | M06     | UI acceptance: Retry/Recovery + Webhook Management         | `DONE`    | `m06-ui-acceptance`   | No gaps found                                                                                                                                                                                                                                                                                                                      |
| M06-D | M06     | RTL + Responsive testing                                   | `DONE`    | `m06-ui-acceptance`   | RTL + logical CSS verified                                                                                                                                                                                                                                                                                                         |
| M06-E | M06     | Fix real gaps found                                        | `DONE`    | `m06-ui-acceptance`   | No gaps — no fixes needed                                                                                                                                                                                                                                                                                                          |

### Final

| ID    | Mission | Task                                            | Status | Branch/Worktree   | Notes                                                                                    |
| ----- | ------- | ----------------------------------------------- | ------ | ----------------- | ---------------------------------------------------------------------------------------- |
| M10-A | M10     | File/commit conflict check across all branches  | `DONE` | `m10-integration` | 2-file overlap (docs only)                                                               |
| M10-B | M10     | Merge compatible changes + re-run all tests     | `DONE` | `m10-integration` | 647/647 tests, all checks pass                                                           |
| M10-C | M10     | 4-path acceptance (UI, REST, MCP, External E2E) | `DONE` | `m10-integration` | All 4 paths MOCK-verified                                                                |
| M10-D | M10     | Independent audit report                        | `DONE` | `m10-integration` | NLO-M10-INTEGRATION-AUDIT.md                                                             |
| M10-E | M10     | Merge to main + Push all 11 branches            | `DONE` | `m10-integration` | main @ c5168a4; 666 tests; 11 branches pushed; production publication = M08-H (separate) |

### Integration Delivery (post-M10, branch `nlo-integration-delivery`)

| ID    | Mission     | Task                                                                          | Status | Branch/Worktree            | Notes                                                                                                                                                                |
| ----- | ----------- | ----------------------------------------------------------------------------- | ------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| INT-1 | Integration | FFmpeg setup + live env re-audit + M02-C gate                                 | `DONE` | `nlo-integration-delivery` | FFmpeg 9.1 installed; MP3 transcode live-verified locally; accounts still disabled                                                                                   |
| INT-2 | Integration | Deploy runbook + GitLab/Wiki.js readiness + contracts                         | `DONE` | `nlo-integration-delivery` | 4 docs created; all design-stage, not executed                                                                                                                       |
| INT-3 | Integration | Bundle API + audio streaming + default prompts                                | `DONE` | `nlo-integration-delivery` | 5 routes on /api/v1; 26 new tests; 1,302 lines; mock-verified                                                                                                        |
| INT-4 | Integration | Integration docs + full verification + final report                           | `DONE` | `nlo-integration-delivery` | Contract updated; 2 wiki pages; 692/692 tests; lint+format fixed; branch pushed                                                                                      |
| INT-5 | Integration | Bridge design gaps (metadata, botGate, webhook, relay)                        | `DONE` | `nlo-integration-delivery` | 7 features impl.; 18 new tests (33 total); 705/705; docs updated; not pushed                                                                                         |
| INT-6 | Integration | Contract verification & alignment (RAG superset, relay URL, bundle.completed) | `DONE` | `nlo-integration-delivery` | RAG superset (9 fields); relay URL fixed; completedAt; 9 new tests (42 total); 714/714; merged to main                                                               |
| INT-7 | Integration | Merge `nlo-integration-delivery` → `main` + push all branches                 | `DONE` | `main`                     | 2026-12-01: merge @ `577be2b`; main `bc6086b`→`577be2b`; branch `ab9cb5d`→`74bad93`; all 12 branches pushed; PUSH_AND_MERGE_TO_MAIN=YES, owner-authorized 2026-12-01 |

---

## 2. Dependency Map

```
M01 (venv, FFmpeg, sessions) ──┐
                                ├──> M02 (live podcast, ≤1 real job)
M05 (recovery, retry) ─────────┘         │
                                          v
M03 (REST acceptance) ────────────────────┼──> M10 (4-path acceptance)
M04 (webhook/polling) ────────────────────┤
M07 (MCP server/client) ── depends: M05 retry endpoint
M09 (intake/templates) ───────────────────┤
M08 (release eng) ── WAITING_FOR_OWNER: GitLab/Wiki.js/Prod deploy
M06 (UI acceptance) ── depends: M03/M04 for cross-checks
```

**Parallel wave 1 (no shared state):** M01, M03, M04, M05, M07, M08, M09
**Wave 2 (after deps):** M02 (needs M01+M05), M06 (needs M03/M04)
**Final:** M10

---

## 3. Out of Scope (per owner directive §1)

- HTTPS/SSL completion (Gate-D RCA; edge :80)
- DNS/Firewall changes
- Prior security-risk resolution
- Production changes (forward deploy is WAITING_FOR_OWNER)

These do NOT block other missions.

---

## 4. Real Stop Conditions (per owner directive §8)

Only stop **dependent** operations for:

1. Need for new credential/access → continue other independent missions
2. Need for real job execution permission → continue other independent missions
3. Destructive/irreversible change → stop that operation only
4. Major architecture decision outside PRD → stop that operation only
5. Production change → stop that operation only
6. Merge/Deploy outside permission scope → stop that operation only
7. Serious risk to data or service → stop that operation only

**In all cases: continue other independent missions.**

---

## 5. Parallelism Honesty Statement

This execution environment has **single-agent tooling** (no true multi-process
agent parallelism). Missions are executed **sequentially** in priority order:
M01 → M03 → M04 → M05 → M07 → M09 → M08 → M06 → M02 → M10.
Each mission uses an independent branch. The "parallel" wave designation
reflects **independence** (no shared state), not simultaneous execution.

---

## 6. Mission Log

| Mission         | Start      | End        | Commit(s)                                      | Report                                                                  | Verdict                                                                                                               |
| --------------- | ---------- | ---------- | ---------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| M00             | 2026-11-26 | 2026-11-26 | `08c1848`                                      | `NLO-M00-PRODUCT-GAP-ANALYSIS.md`                                       | PASS (accepted)                                                                                                       |
| M00-Correction  | 2026-11-26 | 2026-11-26 | (this commit)                                  | §14 addendum in M00 report                                              | Production re-verified                                                                                                |
| M01             | 2026-11-26 | 2026-11-26 | `23b1324`                                      | `NLO-M01-LIVE-ENVIRONMENT-ASSESSMENT.md`                                | PASS (worker verified; account enablement BLOCKED on owner)                                                           |
| M01 (re-verify) | 2026-11-29 | 2026-11-29 | (this commit)                                  | `NLO-M01-LIVE-ENV.md`                                                   | PASS (state unchanged; `no_account` root cause = environmental: enabled=0 + 14d sessions)                             |
| M03             | 2026-11-26 | 2026-11-26 | `4211560`                                      | `NLO-M03-REST-ACCEPTANCE.md`                                            | PASS (v1 23/23 cURL + v2 19/19 in-process, mock-verified)                                                             |
| M04             | 2026-11-26 | 2026-11-26 | `473db97`                                      | `NLO-M04-WEBHOOK-POLLING-ACCEPTANCE.md`                                 | PASS (30/30, mock)                                                                                                    |
| M05             | 2026-11-26 | 2026-11-26 | `63a156d`                                      | `NLO-M05-DURABLE-RECOVERY.md`                                           | PASS (17/17, mock)                                                                                                    |
| M07             | 2026-11-26 | 2026-11-26 | `78a85ad`                                      | `NLO-M07-MCP-IMPLEMENTATION.md`                                         | PASS (65/65, mock)                                                                                                    |
| M09             | 2026-11-27 | 2026-11-27 | `199a134`                                      | `NLO-M09-INTAKE-TEMPLATES.md`                                           | PASS (462 tests, mock)                                                                                                |
| M08             | 2026-11-27 | 2026-11-27 | `1ce108d`                                      | `NLO-M08-RELEASE-ENGINEERING.md`                                        | PASS (documented)                                                                                                     |
| M06             | 2026-11-27 | 2026-11-27 | `ab3f3a7`                                      | `NLO-M06-UI-ACCEPTANCE.md`                                              | PASS (30/30, code)                                                                                                    |
| M02             | 2026-11-29 | 2026-11-29 | `bec4ca5`                                      | `NLO-M02-LIVE-ACCEPTANCE.md`                                            | PREP DONE — M02-A/B/D DONE; M02-C BLOCKED (owner: enable account + re-verify session w/ egress; then 1 live text job) |
| M10             | 2026-11-29 | 2026-11-29 | `08e89ef`                                      | `NLO-M10-INTEGRATION-AUDIT.md`                                          | PASS (647/647, mock)                                                                                                  |
| M10-E           | 2026-11-29 | 2026-11-29 | `c5168a4`                                      | `NLO-M10-INTEGRATION-AUDIT.md`                                          | DONE (main @ c5168a4; 666 tests; 11 branches pushed; production publication remains M08-H)                            |
| Integration     | 2026-11-30 | 2026-11-30 | `7305cd4` `28b0692` `cd0ac7a` `ab9cb5d` (this) | `NLO-INTEGRATION-DELIVERY-FINAL.md` + `NLO-STEP5-BRIDGE-DESIGN-IMPL.md` | DONE (5 commits; 705/705 tests; mock-verified; live NOT verified; branch not merged, not pushed)                      |

---

## 7. Central Report Rules (per owner directive §6)

After each mission:

1. Save independent mission report in `docs/reports/`
2. Run all relevant tests; record evidence
3. Check Acceptance Criteria + DoD
4. Create independent commit on mission branch
5. Record Backup + Rollback per change type
6. **Update this Execution Board**
7. Start next independent mission without waiting for owner

**Merge to main / Push / Stage publication / Production Release remain
subject to owner permission (per §7).**

---

## 8. Verification Re-run — 2026-11-30 16:50 UTC (branch `nlo-integration-delivery` @ `9ffe57b`)

### Gates

| Gate                   | Result  | Notes                                                                |
| ---------------------- | ------- | -------------------------------------------------------------------- |
| `npm run typecheck`    | PASS    | All 3 workspaces (shared, server, web)                               |
| `npm run lint`         | PASS    | eslint clean                                                         |
| `npm run format:check` | PASS    | All matched files use Prettier code style                            |
| `npm run build`        | PASS    | Vite build 6.20s, 1853 modules                                       |
| `npm test`             | 1 FLAKE | 705 tests: 704 passed, 1 failed (known M05-G libuv flake, see below) |

### Test breakdown

| Workspace | Passed  | Failed | Total   |
| --------- | ------- | ------ | ------- |
| shared    | 159     | 0      | 159     |
| server    | 515     | 1      | 516     |
| web       | 30      | 0      | 30      |
| **Total** | **704** | **1**  | **705** |

### Known flaky test (M05-G)

The single failure is `e2e-text-to-podcast.test.ts` → "negative control: no healthy
proxy → fail-closed FAILED (exit 1, no mock-verified verdict)". The Node.js child
process crashes with `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING),
file src\win\async.c, line 76` (exit 0xC0000005) instead of the expected clean
exit 1. The fail-closed behavior itself works correctly (job did not proceed to
podcast generation; 0 attempts observed). This is the pre-existing libuv flake
tracked as M05-G on the board. **Not a regression.**

### Live-job blocker state snapshot

| Blocker             | State                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google accounts     | 3 accounts, **all enabled=0**. Statuses: DEGRADED, AUTH_REQUIRED, ACTIVE. Last success: 2026-11-10 to 2026-11-15.                                                                                      |
| Auth sessions       | 3 sessions, all state=AUTHENTICATED. Last verified: 2026-11-10 to 2026-11-15 (~15 days stale). No `expires_at` column — expiry is implicit via account enablement + verification TTL.                  |
| xray / VLESS egress | Binary exists at `data/vendor/xray.exe`. Not in PATH. Last known state: crash (exit 0xC0000005). `NLO_PROXY_RUNTIME=xray` configured in `.env`. No `NLO_VLESS_*` or `NLO_PROXY_*` variables in `.env`. |
| FFmpeg              | `NLO_FFMPEG_BIN=C:/Users/s.tabatabaei/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe` — **binary exists**.                                                                                  |
| Git state           | Branch `nlo-integration-delivery`, working tree clean. HEAD: `9ffe57b feat(step5): bridge design gaps`.                                                                                                |

**Conclusion:** No state change since last recorded (705/705). The single test
failure is the known M05-G libuv flake, not a regression. All live-job blockers
remain unchanged: accounts disabled, sessions stale, xray crashed (not running).

---

## 9. Verification Re-run — 2026-11-30 21:21 UTC (branch `nlo-integration-delivery` @ `0396391`)

Safe verification-only pass (mock provider). No merge, no push, no deploy, no
live NotebookLM job.

### Gates

| Gate                   | Result | Notes                                           |
| ---------------------- | ------ | ----------------------------------------------- |
| `npm run typecheck`    | PASS   | All 3 workspaces (shared, server, web)          |
| `npm run lint`         | PASS   | eslint clean                                    |
| `npm run format:check` | PASS   | All matched files use Prettier code style       |
| `npm run build`        | PASS   | Vite build 5.87s, 1853 modules                  |
| `npm test`             | PASS   | **714/714** (no M05-G flake triggered this run) |

### Test breakdown

| Workspace | Passed  | Failed | Total   |
| --------- | ------- | ------ | ------- |
| shared    | 159     | 0      | 159     |
| server    | 525     | 0      | 525     |
| web       | 30      | 0      | 30      |
| **Total** | **714** | **0**  | **714** |

### Git + board state (read-only)

- Working tree: **clean** (nothing to commit).
- HEAD: `0396391 feat(step7): reconcile RAG metadata superset + tighten bundle contract alignment (tests)`.
- `nlo-integration-delivery` at `0396391`; **not merged** into `main` (`main` = `bc6086b`).
- **Not pushed**: `origin/nlo-integration-delivery` still at `ab9cb5d` (Step 4); `0396391` absent from all remote refs.
- `CHANGELOG.md` already reflects Step 7 at `0396391` (RAG superset, relay URL, `completedAt`, 9 new tests, 714/714 gate breakdown, "not merged / not pushed").
- Board `INT-6` row already reads "714/714; not pushed".

**Conclusion:** All 5 gates green at 714/714. The pre-existing M05-G libuv flake did
not trigger on this run. Board/changelog Step 7 records were already accurate; only
this §8→§9 re-run snapshot was appended. No state change requiring a source edit.

---

## 10. Final Acceptance & Handoff (2026-12-01)

| Item                  | Status              | Notes                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M08-H forward deploy  | `DONE`              | EXECUTED: `2bf4819` live on 172.30.0.133 (from `f96a9de`); loopback-only; migrations 0008–0010 applied; `NLO_RELAY_BASE_URL` added; 525/525 on host; rollback `f96a9de`. Report: [`NLO-M08H-FORWARD-DEPLOY-REPORT.md`](NLO-M08H-FORWARD-DEPLOY-REPORT.md)                                                                                                                    |
| M02-C live unblock    | `PARTIAL → BLOCKED` | Account `acc_f95b…` enabled (0→1); xray v26.3.27 healthy (prior crash transient); VLESS tunnels start/route; session verify FAILED — NotebookLM region/anti-abuse gate (`location=unsupported`, both egress nodes). No live job executed. Owner: supported-region egress, then re-verify + 1 controlled live job. [`NLO-M02-LIVE-ACCEPTANCE.md`](NLO-M02-LIVE-ACCEPTANCE.md) |
| Integration wiring    | `DONE`              | RAG + Bale/Telegram turnkey guide [`RAG_BALE_TELEGRAM_INTEGRATION.md`](../integrations/RAG_BALE_TELEGRAM_INTEGRATION.md) + runnable example [`bundle-rag-bot.sh`](../api/examples/bundle-rag-bot.sh)                                                                                                                                                                         |
| Wiki.js (M08-E)       | `SKIP` (per owner)  | 17 pages ready; publication readiness verified, NOT executed (needs `WIKI_URL` + `WIKI_TOKEN`)                                                                                                                                                                                                                                                                               |
| GitLab mirror (M08-A) | `SKIP` (per owner)  | Readiness doc verified, NOT executed (needs `GITLAB_URL` + `GITLAB_TOKEN`)                                                                                                                                                                                                                                                                                                   |
| Acceptance gate       | 3/5 PASS            | Code & Build ✅, API & Contract ✅, Production Runtime ✅, Live Provider ❌ BLOCKED, External Integration ⏳ WAITING_FOR_OWNER. Full report: [`NLO-FINAL-ACCEPTANCE-HANDOFF.md`](NLO-FINAL-ACCEPTANCE-HANDOFF.md)                                                                                                                                                            |

---

## 11. Admin Panel Verification & nginx Template Persistence (2026-12-03)

### 11.1 Admin panel end-to-end verification

**`https://ai.ismc.ir/nlo/`** verified **WORKING** end-to-end from the public
internet on 2026-12-03. No repair was required.

| Layer                        | Result                                                     |
| ---------------------------- | ---------------------------------------------------------- |
| DNS                          | `ai.ismc.ir` → `185.213.10.25` (public), healthy           |
| TLS                          | `*.ismc.ir` wildcard (Certum DV), valid                    |
| `GET /nlo/` (index.html)     | **200** `text/html` (498 B)                                |
| `GET /nlo/assets/*.js`       | **200** `application/javascript` (492,759 B)               |
| `GET /nlo/assets/*.css`      | **200** `text/css` (45,055 B)                              |
| `GET /nlo/api/health`        | **200** `application/json` `{"ok":true,...}`               |
| SPA fallback (client routes) | **200** `text/html` (index.html for `/nlo/settings`, etc.) |
| Auth gate                    | None at nginx; app-level admin-token gate only (by design) |

Full evidence: [`NLO_ADMIN_PANEL_DIAGNOSIS_2026-12-03.md`](NLO_ADMIN_PANEL_DIAGNOSIS_2026-12-03.md).

### 11.2 Root-cause context (2026-12-02 blank-panel incident)

The 2026-12-02 blank-panel symptom was caused by a **missing
`/nlo/assets/` rewrite** in the hand-added BT-panel vhost. Without the
rewrite `^/nlo/assets/(.*)$ → /assets/$1`, the upstream SPA fallback returned
`index.html` (text/html) for every JS/CSS request, producing a blank page.
The fix was applied manually in the BT-panel vhost on 2026-12-02.

### 11.3 nginx template persistence

To prevent recurrence on any future vhost re-render, the working
`/nlo/*` prefix configuration is now persisted in the repo:

- **New template:** `deploy/nginx/nlo-vhost.stageB-nlo-prefix.conf.tpl`
  (dedicated shared-domain `/nlo`-prefix vhost template with SPA,
  `/nlo/api/`, and `/nlo/assets/` rewrites → `127.0.0.1:4870`).
- **README incident note:** `deploy/nginx/README.md` updated with the
  2026-12-02/03 incident context and pointer to the new template.

### 11.4 Post-handoff owner actions — SKIP

The following post-handoff actions from the 2026-12-01/02/03 request were
left as placeholders and are treated as **SKIP** (readiness docs + owner
action list remain in [`NLO-FINAL-ACCEPTANCE-HANDOFF.md`](NLO-FINAL-ACCEPTANCE-HANDOFF.md)):

| Action                    | Status | Notes                                                   |
| ------------------------- | ------ | ------------------------------------------------------- |
| LIVE_TEST_M02_C           | SKIP   | Blocked on supported-region egress (unchanged)          |
| RAG_WEBHOOK_SETUP_ON_PROD | SKIP   | Not requested for execution                             |
| WIKIJS_PUBLISH            | SKIP   | Readiness verified; needs `WIKI_URL` + `WIKI_TOKEN`     |
| GITLAB_MIRROR             | SKIP   | Readiness verified; needs `GITLAB_URL` + `GITLAB_TOKEN` |

### 11.5 Verification gates (this session)

| Gate                   | Result | Notes                                        |
| ---------------------- | ------ | -------------------------------------------- |
| `npm run typecheck`    | PASS   | All 3 workspaces                             |
| `npm run lint`         | PASS   | eslint clean                                 |
| `npm run format:check` | PASS   | All matched files                            |
| `npm run build`        | PASS   | Vite build                                   |
| `npm test`             | PASS   | **718/718** (shared 159, server 525, web 34) |

**Live provider execution remains BLOCKED** on egress region (unchanged).

---

## 12. 2026-12-04 — Post-handoff session

### 12.1 `deploy.sh` automated `apps/web` frontend build — DONE

- **Commit:** `1a294c0` ("feat(deploy): automated apps/web frontend build in
  deploy.sh with fail-safe trigger"). 3 files changed, 274 insertions(+),
  9 deletions(-): `deploy/deploy.sh`, `deploy/test/deploy-web-build.test.sh`,
  `docs/deployment/RELEASE_PROCESS.md` (§9).
- **What it does:** `deploy.sh` now builds the `apps/web` frontend on deploy
  when the web manifest changed (fail-safe trigger: rebuild if the manifest
  changed, or if no prior deployed manifest is recorded). It runs a full
  `npm ci` (devDeps required for the Vite toolchain) and is **fatal-on-
  failure** — a failed web build aborts the deploy before the server
  restart.
- **Test evidence:** `deploy/test/deploy-web-build.test.sh` — **13/13
  assertions passed / 0 failed** (self-contained, throwaway fake git repo;
  extracts the decision block from `deploy.sh` and asserts `NEED_WEB_BUILD` /
  `MANIFEST_CHANGED` outcomes for the key scenarios).
- **Gates:** all green (see §12.5). Already committed and pushed to
  `origin/main`.

### 12.2 M02-C live re-check (2026-12-04 22:27 UTC, host 172.30.0.133) — still BLOCKED

- **Service healthy:** `systemctl` active since 2026-12-01 17:52:33;
  `/api/health` and `/api/health/ready` both ok; `proxyRuntime` xray
  available.
- **Still blocked:** the NotebookLM region/anti-abuse gate is still active.
  The active account is `acc_5a03a60bbda24085` ("saber (imported)", enabled,
  default). Auto-ops session-refresh has been failing continuously since at
  least 19:22 UTC through 22:27:39 UTC with:
  `NotebookLM redirected this request to its region / anti-abuse access
gate: https://notebook.google/ (location=unsupported)`.
- **Last verified-good region window:** ended 2026-12-01 ~09:14 UTC.
- **Verdict:** M02-C live job **BLOCKED** (egress VLESS IP region
  unsupported). No live job was run; no files or services were changed on
  the host. **To unblock:** the egress IP must move to a supported region
  (or the gate must clear for the current IPs); then a single manual
  re-verify confirms.

### 12.3 RAG / Wiki.js / GitLab mirror — WAITING_FOR_OWNER

These three post-handoff actions remain **WAITING_FOR_OWNER**. Per
"execute ONLY explicitly authorized items" and "do not fabricate", owner
flags/tokens were **not** provided (left as placeholders). No production
webhook was issued, no Wiki.js pages were published, and no GitLab mirror
was pushed. Ready when the owner supplies the items below.

| Action                    | Status              | What the owner must supply to proceed                                                       |
| ------------------------- | ------------------- | ------------------------------------------------------------------------------------------- |
| RAG_WEBHOOK_SETUP_ON_PROD | `WAITING_FOR_OWNER` | Confirmation to issue a scoped token, the bot's public webhook URL, and the webhook secret. |
| WIKIJS_PUBLISH            | `WAITING_FOR_OWNER` | An API token for `https://docs.ai.ismc.ir`.                                                 |
| GITLAB_MIRROR             | `WAITING_FOR_OWNER` | Project create/owner credentials for `git.ai.ismc.ir`.                                      |

### 12.4 Board state (read-only)

- HEAD: `1a294c0` on `main`; working tree clean.
- M02-C row: still `BLOCKED` (egress region) — unchanged from §11.
- M08-A / M08-E rows: still `WAITING_FOR_OWNER` — unchanged from §11.

### 12.5 Verification gates (this session)

| Gate                   | Result | Notes                   |
| ---------------------- | ------ | ----------------------- |
| `npm run typecheck`    | PASS   | All 3 workspaces        |
| `npm run lint`         | PASS   | eslint clean            |
| `npm run format:check` | PASS   | All matched files       |
| `npm run build`        | PASS   | Vite build              |
| `npm test`             | PASS   | (see commit for totals) |

**Live provider execution remains BLOCKED** on egress region (unchanged).
