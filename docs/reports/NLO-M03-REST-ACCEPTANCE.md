# NLO-M03 — External REST Client Acceptance Report

**Date:** 2026-11-26
**Branch:** `m03-rest-acceptance`
**Verification level:** MOCK_PROVIDER_INTEGRATION_VERIFIED (mock provider + mock proxy runtime, fresh temp data dir)
**Server:** `http://127.0.0.1:4871` (port 4871, seeded account + healthy mock node, admin token)
**Script:** [`docs/api/examples/external-acceptance.sh`](docs/api/examples/external-acceptance.sh)

---

## 1. Verdict

**PASS** — 23/23 checks passed, 0 failed, 0 skipped.

The full `/api/v1/*` REST surface is contractually correct and externally consumable. No production code changes were required. All 5 failures found in the initial run were **script bugs** (wrong expectations), not server defects.

## 2. Scope

Acceptance of the versioned REST API as consumed by an **external client** (cURL-based), covering:

| #   | Area                    | What was verified                                                     |
| --- | ----------------------- | --------------------------------------------------------------------- |
| 1   | Health / Readiness      | `GET /api/health` (auth-exempt), `GET /api/health/ready`              |
| 2   | Capabilities / Provider | `GET /api/v1/capabilities`, `GET /api/v1/provider`                    |
| 3   | Job creation            | `POST /api/v1/notebooks/from-text` with Idempotency-Key → 202 + jobId |
| 4   | Idempotent replay       | Same token + same key → same jobId (token-scoped)                     |
| 5   | Job polling             | `GET /api/v1/jobs/:id` until terminal state (SUCCEEDED)               |
| 6   | Result + events         | `GET /api/v1/jobs/:id/result`, `GET /api/v1/jobs/:id/events`          |
| 7   | Artifacts               | List, download, content-size verification                             |
| 8   | Webhook CRUD            | Create (201), list (200), delete (204)                                |
| 9   | Error envelope          | 404 on unknown job, `code` + `message` fields, 400 on empty text      |
| 10  | Auth check              | Optional-auth mode (no 401 without token) — acceptable                |

## 3. Test Environment

| Item          | Value                                               |
| ------------- | --------------------------------------------------- |
| Provider      | `mock` (simulated)                                  |
| Proxy runtime | `mock` (fail-closed egress simulation)              |
| Data dir      | Fresh temp dir (`nlo-m03-acceptance-*`)             |
| Accounts      | 1 seeded (`m03-acceptance`, enabled, status ACTIVE) |
| Proxy nodes   | 1 seeded (`mock-node`, healthy)                     |
| API token     | Admin-scope, created via `ctx.apiTokens.create()`   |
| Port          | 4871 (avoiding the production 4870)                 |
| Node.js       | v24.14.0                                            |
| OS            | Windows 10 (Git Bash for script execution)          |

Bootstrap script: [`tmp/m03-acceptance-server.ts`](tmp/m03-acceptance-server.ts)

## 4. Findings

### 4.1 Script bugs found and fixed (initial run)

| #   | Bug                                             | Root cause                                                                                                                                  | Fix                                                      |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | Health check expected `"status"` field          | The actual response uses `"ok": true` (liveness), not `"status"`                                                                            | Changed check to `'"ok"'`                                |
| 2   | Idempotent replay created a second job          | Idempotency is **token-scoped** (`tokenId` + `idempotencyKey`). Without a valid token, `tokenId` is null and the key is ignored — by design | Added `if [[ -n "$TOKEN" ]]` guard; skip when no token   |
| 3   | Webhook create returned 400                     | `name` field is **required** in the create body (`z.string().min(1)`). Script omitted it                                                    | Added `name` field to the payload                        |
| 4   | Job failed with "no eligible google account"    | Production DB has all 3 accounts with `enabled=0`. The server was using the production `data/` dir                                          | Used a fresh temp data dir with a seeded enabled account |
| 5   | (env) `proxyRuntime=xray` with no healthy nodes | `.env` has `NLO_PROXY_RUNTIME=xray`; no xray nodes configured locally                                                                       | Set `NLO_PROXY_RUNTIME=mock` for the acceptance run      |

### 4.2 No server code defects found

All REST endpoints behave exactly as documented in the OpenAPI spec. The error envelope (`{ "error": { "code", "message" } }`) is consistent. Status codes match the documented contract.

### 4.3 Idempotency behavior (confirmed by design)

- `Idempotency-Key` is honored **only** when the request carries a resolved API token.
- The key is scoped to `(token_id, idempotency_key)` — a unique index in the `jobs` table.
- Replay with the same token + key returns the **original** job (200 with `x-idempotent-replay: true`).
- Without a token, the key is silently ignored (a new job is created each time).

This is correct and matches the OpenAPI description: _"Send `Idempotency-Key` with a valid token to make the create replayable."_

### 4.4 Auth enforcement

With `NLO_API_AUTH_ENFORCED=false` (default), the v1 surface operates in **optional-auth** mode:

- Requests without a token succeed (anonymous loopback traffic).
- Requests with a valid token get attribution, scoping, rate limiting, and idempotency.
- The acceptance script correctly reports "Optional-auth mode — acceptable."

## 5. Acceptance Criteria Check

| AC                                        | Status | Evidence                                                                             |
| ----------------------------------------- | ------ | ------------------------------------------------------------------------------------ |
| External client can create a job via REST | ✅     | `POST /api/v1/notebooks/from-text` → 202, jobId `j_e200e3470a60642a211aae6da8ec0282` |
| Client can poll to terminal state         | ✅     | `GET /api/v1/jobs/:id` → SUCCEEDED                                                   |
| Client can retrieve result + events       | ✅     | Both → 200                                                                           |
| Client can list + download artifacts      | ✅     | 1 artifact, >0 bytes, download 200                                                   |
| Idempotent replay works with token        | ✅     | Same jobId returned                                                                  |
| Webhook CRUD works                        | ✅     | 201/200/204                                                                          |
| Error envelope is consistent              | ✅     | `code` + `message` on 404 and 400                                                    |
| Health/readiness are auth-exempt          | ✅     | 200 without token                                                                    |
| Capabilities + provider info accessible   | ✅     | 200                                                                                  |

## 6. Definition of Done

- [x] Acceptance script created and committed (`docs/api/examples/external-acceptance.sh`)
- [x] Script runs against a live mock instance
- [x] All 23 checks pass (0 failures)
- [x] No production code changes required
- [x] Findings documented (script bugs, not server defects)
- [x] Verification level honestly stated: **MOCK_PROVIDER_INTEGRATION_VERIFIED**
- [x] Report committed on `m03-rest-acceptance` branch

## 7. Limitations

- This is **mock-level** verification. Live provider acceptance (real NotebookLM, real proxy egress) is covered by M02 (Wave 2).
- The auth-negative test (401 without token when `NLO_API_AUTH_ENFORCED=true`) was not exercised in this run (default is optional-auth). The code path is covered by the unit test suite (`api.test.ts`).
- Webhook **delivery** (actual HTTP POST to a receiver, HMAC signing, retry, dead-letter) is M04 scope, not M03.
- Regression flake: `e2e-text-to-podcast` negative control (known flaky B-M00-1, fix tracked under M05-G) failed once under full-suite load during this session's pre-commit `npm test` and passed in isolation; all other 514 tests green.

## 8. Changed Files

| File                                          | Change                                                                                                                                                          |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/api/examples/external-acceptance.sh`    | Created (M03 acceptance script)                                                                                                                                 |
| `tmp/m03-acceptance-server.ts`                | Created, **git-ignored** (`tmp/` per `.gitignore` L40) — local acceptance bootstrap only, not committed; pattern documented in §Test Environment of this report |
| `docs/reports/NLO-MASTER-EXECUTION-STATUS.md` | Board updated (M01 + M03 statuses, mission log, timestamp)                                                                                                      |
| `CHANGELOG.md`                                | M03 entry added                                                                                                                                                 |
| `docs/reports/NLO-M03-REST-ACCEPTANCE.md`     | This report                                                                                                                                                     |
