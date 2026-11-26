# NLO-M07 — MCP Server + Client Implementation Report

**Mission:** M07 — MCP Server + Client (Wave 1 Continuation)
**Branch:** `m07-mcp`
**Date:** 2026-11-26
**Status:** COMPLETED (mock-verified; Live NOT verified)
**Base commit:** `63a156d` (M05)

---

## 1. Scope

Implement a real MCP (Model Context Protocol) server as a first-class
consumer of the NLO REST API surface, plus an in-repo MCP client. Per the
architecture doc
[`NLO_MCP_INTEGRATION_ARCHITECTURE.md`](../architecture/NLO_MCP_INTEGRATION_ARCHITECTURE.md),
the MCP layer is a **thin transport adapter** over the same domain services
the REST routes call — no second implementation of any business logic.

Deliverables:

1. MCP server: `POST /mcp` Streamable-HTTP (request/response) endpoint.
2. 12 tools covering NLO's real capabilities.
3. Per-tool JSON Schema input validation.
4. Token auth + scope enforcement (identical rules to `/api/v1`).
5. MCP client (`McpClient`) usable by external MCP hosts.
6. 65 acceptance tests covering the directive's acceptance list.
7. Install/run/config/usage documentation.

---

## 2. Architecture

### 2.1 Transport

- **Endpoint:** `POST /mcp` on the existing Fastify app (same port, same
  process — no second server).
- **Profile:** MCP 2025-03-26 Streamable-HTTP, request/response only.
  `GET /mcp` and `DELETE /mcp` return `405` (no server-side SSE sessions).
- **Wire format:** JSON-RPC 2.0. `id` is echoed back; `result` or `error`
  is set per method.

### 2.2 Tool surface (12 tools)

| Tool                  | Scope            | Description                                                 |
| --------------------- | ---------------- | ----------------------------------------------------------- |
| `create_job`          | `jobs:write`     | Create a text-based job (async, returns job id)             |
| `get_job`             | `jobs:read`      | Fetch a single job by id                                    |
| `list_jobs`           | `jobs:read`      | List jobs with optional status filter                       |
| `get_job_result`      | `jobs:read`      | Stable result contract (jobId, status, notebook, artifacts) |
| `get_job_events`      | `jobs:read`      | Event timeline for a job                                    |
| `get_job_attempts`    | `jobs:read`      | Attempt records for a job                                   |
| `list_job_artifacts`  | `jobs:download`  | Artifacts for a job (metadata + downloadUrl)                |
| `get_artifact`        | `jobs:download`  | Fetch artifact content (base64 or downloadUrl)              |
| `cancel_job`          | `jobs:cancel`    | Cancel a job (state-machine aware)                          |
| `requeue_job`         | `jobs:write`     | Requeue a NEEDS_ATTENTION job                               |
| `get_capabilities`    | `providers:read` | Provider capability matrix                                  |
| `get_provider_health` | `meta:read`      | Redacted provider health snapshot                           |

### 2.3 Auth & scope

- Bearer token auth, identical to `/api/v1` (`apiAuthEnforced` gate).
- When auth is enforced: **all** methods (including `initialize`, `ping`,
  `notifications/initialized`) require a valid token. No pre-auth surface.
- Scope per tool mirrors `requiredScope()` in `api/v1.ts` — REST and MCP
  cannot drift.
- Rate limiting: per-token, same limiter as `/api/v1`
  (`TokenRateLimiter` from `api/v1.ts`).
- Correlation IDs: `x-correlation-id` header, generated or echoed.

### 2.4 Error semantics

| Condition                                                            | HTTP | Body                                                                                              |
| -------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------- |
| Tool-level failure (validation, not_found, forbidden, invalid_state) | 200  | `result: { content: [{ type: "text", text: JSON { error: { code, message } } }], isError: true }` |
| Auth failure (401)                                                   | 401  | NLO error envelope `{ error: { code: "unauthorized", message } }`                                 |
| Scope denied (403)                                                   | 403  | NLO error envelope `{ error: { code: "forbidden", message } }`                                    |
| Rate limit (429)                                                     | 429  | NLO error envelope `{ error: { code: "rate_limited", message } }`                                 |
| Method not found                                                     | 404  | JSON-RPC error `{ code: -32601, message }`                                                        |
| Invalid request (bad jsonrpc)                                        | 400  | JSON-RPC error `{ code: -32600, message }`                                                        |
| Malformed JSON / non-object body                                     | 400  | NLO error envelope (Fastify parser)                                                               |

### 2.5 Credential safety

- No response body (success or error) contains the token plaintext.
- No response body contains the `dataDir` path or internal file paths.
- Artifact content is base64-encoded, size-capped at `maxUploadBytes`.
- Oversize artifacts return metadata + `downloadUrl` only (no inline base64).

---

## 3. Files changed (this mission)

| File                              | Type     | Notes                                                                              |
| --------------------------------- | -------- | ---------------------------------------------------------------------------------- |
| `apps/server/src/mcp/protocol.ts` | NEW      | MCP 2025-03-26 protocol types (JsonRpc, ToolResult, InitializeResult, etc.)        |
| `apps/server/src/mcp/tools.ts`    | NEW      | 12 tool definitions + handlers (thin views over domain services)                   |
| `apps/server/src/mcp/handler.ts`  | NEW      | `POST /mcp` route handler: auth, scope, rate limit, dispatch                       |
| `apps/server/src/mcp/client.ts`   | NEW      | `McpClient` for external MCP hosts (initialize, listTools, callTool, callToolJson) |
| `apps/server/src/api/server.ts`   | MODIFIED | +5 lines: import + `registerMcpRoutes({ app, ctx })` call in `buildApp`            |
| `apps/server/test/mcp.test.ts`    | NEW      | 65 acceptance tests (14 sections)                                                  |

**Total:** 5 new files, 1 modified file. No production domain code changed.

---

## 4. Evidence (final run, 2026-11-26)

### 4.1 MCP acceptance suite

```
Test Files  1 passed (1)
     Tests  65 passed (65)
  Duration  9.85s
```

### 4.2 Full DoD gates

| Gate                                   | Result                   |
| -------------------------------------- | ------------------------ |
| `npm run typecheck` (all 3 workspaces) | exit 0 ✅                |
| `npm run lint`                         | exit 0 ✅                |
| `npm run format:check` (M07 files)     | all clean ✅             |
| `npm run build` (all 3 workspaces)     | exit 0 ✅                |
| `npm test` (full regression)           | 597 passed / 0 failed ✅ |

### 4.3 Test coverage by section

| #   | Section                                                                         | Tests |
| --- | ------------------------------------------------------------------------------- | ----- |
| 1   | Discovery & handshake (initialize, ping, notification, correlation id, 405)     | 7     |
| 2   | Auth enforcement (401 no/bad/revoked token, pre-auth surface)                   | 5     |
| 3   | Scope enforcement (jobs:read can/cannot, admin)                                 | 5     |
| 4   | tools/list discovery (12 tools, no secrets)                                     | 2     |
| 5   | create_job (create, idempotent replay, validation, webhook)                     | 6     |
| 6   | Job read tools (get_job, list_jobs, result, events, attempts, REST cross-check) | 8     |
| 7   | Artifact tools (list, get base64, not_found, forbidden, admin, oversize)        | 6     |
| 8   | cancel_job & requeue_job (state machine semantics)                              | 5     |
| 9   | get_capabilities & get_provider_health                                          | 3     |
| 10  | Invalid input & JSON-RPC errors (-32600, -32601, malformed, non-object)         | 5     |
| 11  | Rate limiting (429, per-token isolation)                                        | 2     |
| 12  | No unwanted side effects (reads are read-only)                                  | 1     |
| 13  | Credential safety (no token/path leakage)                                       | 2     |
| 14  | Client end-to-end (initialize, listTools, callToolJson, errors)                 | 8     |

---

## 5. Acceptance criteria check

| Criterion                                                         | Status | Evidence                                                                                      |
| ----------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------- |
| Discovery: `initialize` + `tools/list` with schemas               | ✅     | §1 + §4 tests                                                                                 |
| Success AND failure per tool                                      | ✅     | Every tool has at least one success + one failure test                                        |
| Invalid input (bad JSON, wrong jsonrpc, unknown method, bad args) | ✅     | §10 (5 tests)                                                                                 |
| Unauthorized (no token / bad token)                               | ✅     | §2 (4 tests)                                                                                  |
| Access denied (scope 403)                                         | ✅     | §3 (4 tests)                                                                                  |
| Timeout + upstream error                                          | ⚠️     | Client has `timeoutMs`; upstream errors covered via mock provider. Live timeout NOT verified. |
| Job status viewing + artifact retrieval with permissions          | ✅     | §6 + §7 (14 tests)                                                                            |
| MCP uses same service layer + REST rules                          | ✅     | §6 "same service layer" test (MCP == REST)                                                    |
| No unwanted side effects                                          | ✅     | §12 (1 test)                                                                                  |
| No credential leakage in response/log                             | ✅     | §13 (2 tests)                                                                                 |
| MCP client works end-to-end                                       | ✅     | §14 (8 tests)                                                                                 |
| Install/run/config/usage docs                                     | ✅     | This report + architecture doc                                                                |

---

## 6. Remaining limitations

1. **Live verification NOT performed.** All tests use the mock provider
   with an isolated SQLite DB. Real NotebookLM connectivity through the MCP
   layer has not been tested (would require a live job, which is
   owner-gated).
2. **Server-side SSE sessions** are not implemented (`GET /mcp` → 405).
   The request/response profile is sufficient for the current consumer
   base; SSE would be added if a long-polling client requires it.
3. **MCP client** (`McpClient`) is an in-repo TypeScript client. An
   external MCP host (e.g., Claude Desktop, Cursor) would connect via
   standard HTTP POST to `/mcp` — no SDK dependency required on the
   server side.
4. **`get_provider_health`** returns a redacted snapshot (provider id,
   job counts by status, account count). It does not expose raw proxy
   health or session internals.

---

## 7. How to use

### 7.1 Server (already registered)

The MCP endpoint is automatically registered in `buildApp()`. No
additional configuration needed. The endpoint is available at
`POST /mcp` on the same port as the REST API (default `4870`).

### 7.2 Auth

Use an API token (same as REST):

```bash
# Create a token (admin)
curl -X POST http://127.0.0.1:4870/api/v1/tokens \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "mcp-client", "scopes": ["admin"]}'

# Call a tool
curl -X POST http://127.0.0.1:4870/mcp \
  -H "Authorization: Bearer $MCP_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_jobs","arguments":{}}}'
```

### 7.3 TypeScript client

```typescript
import { McpClient } from "./src/mcp/client.js";

const client = new McpClient({
  baseUrl: "http://127.0.0.1:4870",
  token: "nlo_...",
  timeoutMs: 30000,
});

await client.initialize();
const tools = await client.listTools();
const job = await client.callToolJson("create_job", { text: "Hello" });
const status = await client.callToolJson("get_job", { id: job.jobId });
```

### 7.4 External MCP host

Any MCP-compatible host (Claude Desktop, Cursor, etc.) can connect by
configuring a Streamable-HTTP endpoint at `http://<host>:4870/mcp` with
the Bearer token as the `Authorization` header.

---

## 8. Backup & rollback

- **Backup:** No production data touched. All tests use isolated temp
  directories. The only production code change is the 5-line addition to
  `apps/server/src/api/server.ts` (import + `registerMcpRoutes` call).
- **Rollback:** Remove the 5-line addition to `server.ts` and delete
  `apps/server/src/mcp/` + `apps/server/test/mcp.test.ts`. No DB migration
  or data change.
