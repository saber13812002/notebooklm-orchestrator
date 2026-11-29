# NLO-M03 — External REST Client Acceptance Report

**Date:** 2026-11-29 (v2 — in-process acceptance suite + contract drift audit)
**Branch:** `m03-rest-acceptance`
**Verification level:** MOCK_PROVIDER_INTEGRATION_VERIFIED (mock provider + mock proxy runtime, in-process, fresh temp data dir)
**Framework:** Vitest in-process (`app.inject()`) — no external port required
**Test file:** [`apps/server/test/rest-client-acceptance.test.ts`](../../apps/server/test/rest-client-acceptance.test.ts)

---

## 1. Verdict

**PASS** — 19/19 in-process acceptance tests passed, 0 failed.

The full `/api/v1/*` REST surface is contractually correct and externally consumable. One **planned-but-unimplemented endpoint** (templates) was confirmed as a documented gap (drift D-M03-1), not a defect. No production code changes were required.

This report supersedes the initial v1 report (2026-11-26, cURL-based, 23/23) with a more rigorous in-process vitest suite that exercises the full job lifecycle (queue running, real state transitions, artifact production) as an external client would observe.

## 2. Scope

Acceptance of the versioned REST API as consumed by an **external client**, covering 15 flows:

| #    | Flow                      | What was verified                                                                                |
| ---- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| F01  | Health / Readiness        | `GET /api/health` → 200 `{ok:true}`, `GET /api/health/ready` → 200                               |
| F02  | Job creation (from-text)  | `POST /api/v1/notebooks/from-text` → 202 with `j_<hex32>` jobId, `statusUrl`, `correlationId`    |
| F03  | Job polling to terminal   | `GET /api/v1/jobs/:id` → SUCCEEDED (queue running, real state transitions)                       |
| F04  | Job events                | `GET /api/v1/jobs/:id/events` → 200 timeline array                                               |
| F05  | Job attempts              | `GET /api/v1/jobs/:id/attempts` → 200 attempt history (one ok attempt)                           |
| F06  | Artifact list             | `GET /api/v1/jobs/:id/artifacts` → 200 array with `art_<hex>` ids                                |
| F07  | Artifact download         | `GET /api/v1/jobs/:id/artifacts/:artifactId` → 200 exact bytes + correct headers                 |
| F08  | Job list (filter + page)  | `GET /api/v1/jobs?status=&search=&limit=&offset=` → paginated envelope                           |
| F09a | Cancel (CREATED job)      | `POST /api/v1/jobs/:id/cancel` → CANCELLED; on terminal → no-op note                             |
| F09b | Cancel (RUNNING job)      | `POST /api/v1/jobs/:id/cancel` → CANCEL_REQUESTED, runner finalizes CANCELLED                    |
| F10  | Requeue (NEEDS_ATTENTION) | `POST /api/v1/jobs/:id/requeue` → QUEUED; 409 `invalid_state_transition` on other states         |
| F11  | Error envelope (404)      | `GET /api/v1/jobs/j_nonexistent` → 404 `{"error":{"code":"not_found","message":"..."}}`          |
| F12  | Accounts CRUD             | GET/POST/PATCH/DELETE `/api/v1/accounts` round-trip; 404 after delete; 400 on empty label        |
| F13  | Proxies CRUD              | POST (uri) → 201 masked node; GET list/get; PATCH; DELETE → 204; 404 after; 400 on invalid URI   |
| F14  | Settings                  | GET `/api/v1/settings` → defaults + writableKeys; PUT → updated; 400 on no fields / out-of-range |
| F15  | Templates (drift D-M03-1) | `GET/POST /api/v1/templates` → 404 (endpoint not implemented; planned P4-2)                      |

## 3. Test Environment

| Item          | Value                                                                                 |
| ------------- | ------------------------------------------------------------------------------------- |
| Provider      | `mock` (simulated)                                                                    |
| Proxy runtime | `mock` (fail-closed egress simulation)                                                |
| Data dir      | Fresh temp dir per test (via `makeAppContext()`)                                      |
| Queue         | **Started** (unlike `makeAppContext` HTTP-only mode) — jobs execute to terminal state |
| Framework     | Vitest `app.inject()` (in-process HTTP, no network port)                              |
| Node.js       | v24.x                                                                                 |
| OS            | Windows 10 Enterprise LTSC 2021                                                       |

## 4. M03-A: In-Process Acceptance Results

### 4.1 Test results

**19/19 PASS** across 15 flows. Total duration ~9s.

Key design decisions:

- `startApp()` calls `makeAppContext()` then `void ctx.queue.start()` — the queue runs, so jobs created via HTTP actually execute through the real state machine (CREATED → VALIDATING → QUEUED → WAITING_FOR_ACCOUNT → WAITING_FOR_PROXY → RUNNING → SUCCEEDED) and produce artifacts. This mirrors what an external client observes.
- F09b (cancel RUNNING) uses `provider.delayMs = 4000` to keep the job in RUNNING state long enough to issue the cancel.
- F10 (requeue) drives the job through the legal state chain to NEEDS_ATTENTION (CREATED → VALIDATING → QUEUED → WAITING_FOR_ACCOUNT → WAITING_FOR_PROXY → RUNNING → NEEDS_ATTENTION) before testing the requeue.

### 4.2 No server code defects found

All REST endpoints behave exactly as documented in the OpenAPI spec. The error envelope (`{ "error": { "code", "message" } }`) is consistent across all tested error paths. Status codes match the documented contract.

## 5. M03-B: Contract Drift Audit

### 5.1 Comparison scope

| Source file                           | What was checked                                                    |
| ------------------------------------- | ------------------------------------------------------------------- |
| `packages/shared/src/api-error.ts`    | `ApiCodes` enum values vs actual HTTP error responses               |
| `packages/shared/src/types.ts`        | `JobStatus`, `Artifact`, `ProxyNode`, `Job` shapes vs API responses |
| `packages/shared/src/e2e-contract.ts` | `E2EVerdict`, `E2EErrorCode`, stage model (runner-side, not REST)   |
| `docs/api/README.md`                  | Documented endpoints, error codes, auth model vs actual behavior    |
| `apps/server/src/api/openapi/spec.ts` | OpenAPI paths, response codes vs actual routes                      |

### 5.2 Findings

| ID      | Type              | Description                                                                                                                                                                                                                                                                                  | Severity | Action                               |
| ------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ |
| D-M03-1 | **Gap (planned)** | `GET/POST /api/v1/templates` returns 404. Templates are **planned for P4-2** per `NLO_CONTENT_INTAKE_AND_TEMPLATE_SPEC.md` (T1–T4, versioned data, `availableFor` per-provider). The endpoint is NOT in the OpenAPI spec and NOT in `docs/api/README.md` — this is an honest gap, not drift. | Low      | Documented; implement in M09-D/M09-E |
| D-M03-2 | **Doc omission**  | `docs/api/README.md` error code list omits `invalid_srt` (400) and `invalid_docx` (400) which are defined in `ApiCodes` and used by the upload validation path.                                                                                                                              | Low      | Add to docs (no code change)         |
| D-M03-3 | **Info**          | Proxy node IDs use `node_<hex>` prefix (not `pnode_`). Consistent across create, list, get, patch, delete. The OpenAPI spec says "Node (masked)" without specifying the ID prefix.                                                                                                           | None     | No action (consistent)               |
| D-M03-4 | **Info**          | `ctx.proxies.get(id)` returns `null` (not `undefined`) when a node is absent. The 404 response is correct; the internal return type is an implementation detail not exposed via REST.                                                                                                        | None     | No action                            |
| D-M03-5 | **Info**          | Created accounts have status `"UNKNOWN"` (not `"AUTH_REQUIRED"`). This is correct per `types.ts` — `AUTH_REQUIRED` is a valid `AccountStatus` but new accounts start as UNKNOWN until first session check.                                                                                   | None     | No action (documented in test)       |

### 5.3 No actual contract drift

The REST behavior **matches** the OpenAPI spec, `docs/api/README.md`, and the shared type definitions for all implemented endpoints. The only gap (D-M03-1) is a planned feature, not a broken contract.

## 6. Acceptance Criteria Check

| AC                                           | Status | Evidence                                                   |
| -------------------------------------------- | ------ | ---------------------------------------------------------- |
| External client can create a job via REST    | ✅     | F02: `POST /api/v1/notebooks/from-text` → 202, `j_<hex32>` |
| Client can poll to terminal state            | ✅     | F03: SUCCEEDED (queue running, real transitions)           |
| Client can retrieve events + attempts        | ✅     | F04, F05: both → 200                                       |
| Client can list + download artifacts         | ✅     | F06, F07: list 200, download exact bytes                   |
| Client can filter + paginate job list        | ✅     | F08: status/search/limit/offset                            |
| Client can cancel jobs (CREATED + RUNNING)   | ✅     | F09a, F09b: CANCELLED / CANCEL_REQUESTED→CANCELLED         |
| Client can requeue NEEDS_ATTENTION jobs      | ✅     | F10: → QUEUED; 409 on other states                         |
| Error envelope is consistent                 | ✅     | F11: 404 `{"error":{"code":"not_found","message":"..."}}`  |
| Account CRUD works                           | ✅     | F12: full round-trip + 404 after delete                    |
| Proxy CRUD works (masked secrets)            | ✅     | F13: 201 masked, GET, PATCH, DELETE 204, 404               |
| Settings GET/PUT works                       | ✅     | F14: defaults, updated, 400 validation                     |
| Templates endpoint documented as planned gap | ✅     | F15: 404 (D-M03-1, planned P4-2)                           |
| Health/readiness are auth-exempt             | ✅     | F01: 200 without token                                     |

## 7. Verification (full suite)

| Check               | Result                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | ✅ Clean (all 3 workspaces: shared, server, web)                                                                                                                                                                                        |
| `npm run lint`      | ✅ Clean (eslint)                                                                                                                                                                                                                       |
| `npm test`          | ✅ 375/376 server tests pass; 128/128 shared; 30/30 web. **1 flaky failure** in `e2e-text-to-podcast` negative control (known B-M00-1, Windows libuv `UV_HANDLE_CLOSING` under parallel load; passes in isolation — not related to M03) |

## 8. Limitations

- This is **mock-level** verification. Live provider acceptance (real NotebookLM, real proxy egress) is M02 scope.
- The templates endpoint (D-M03-1) is a **planned gap** (P4-2), not a defect. It will be implemented in M09-D/M09-E.
- `invalid_srt` / `invalid_docx` error codes (D-M03-2) are documented in `ApiCodes` but missing from `docs/api/README.md` — a doc update is recommended (no code change).
- Flaky test B-M00-1 (`e2e-text-to-podcast` negative control) is a known Windows platform issue tracked for M05-G.

## 9. Changed Files

| File                                              | Change                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------------------------- |
| `apps/server/test/rest-client-acceptance.test.ts` | **Created** — 19-test in-process external REST client acceptance suite (15 flows) |
| `docs/reports/NLO-MASTER-EXECUTION-STATUS.md`     | Board updated (M03-A, M03-B statuses, timestamp)                                  |
| `CHANGELOG.md`                                    | M03 v2 entry added                                                                |
| `docs/reports/NLO-M03-REST-ACCEPTANCE.md`         | This report (v2, supersedes v1 cURL-based report)                                 |

No changes under `apps/server/src/` or `packages/` — no production code modifications required.
