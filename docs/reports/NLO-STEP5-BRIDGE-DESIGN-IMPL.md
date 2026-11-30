# NLO — Step 5: Bridge Design Gaps (RAG Metadata, BotGate, Webhook, Public Relay, Prompt Preview)

**Date:** 2026-11-30
**Branch:** `nlo-integration-delivery` (5 commits ahead of `main @ bc6086b`)
**Commits:** `7305cd4`, `28b0692`, `cd0ac7a`, `ab9cb5d`, (this commit)
**Verification:** Unit/Integration/E2E (mock provider) — **705/705 tests pass**
**Live verified:** **NO** — no real NotebookLM job was executed

---

## 1. Purpose

Steps 2–4 designed and documented the RAG → NLO → Bale/Telegram integration
contract, but several design-stage features from
`EXTERNAL_SERVICE_CONTRACT.md` §4.2/§4.4 were **not implemented** in Step 3.
Step 5 bridges that gap with backwards-compatible additions:

| Gap (Step 2 design)            | Step 3 status | Step 5 status   |
| ------------------------------ | ------------- | --------------- |
| RAG provenance metadata        | not impl.     | **implemented** |
| `botGate` metadata             | not impl.     | **implemented** |
| `bundle.completed` webhook     | not impl.     | **implemented** |
| Per-request `webhookUrl`       | not impl.     | **implemented** |
| `GET /bundle-prompts` (public) | not impl.     | **implemented** |
| `?public=1` relay mode         | not impl.     | **implemented** |
| `X-Relay-Host` hint header     | not impl.     | **implemented** |

All changes are **additive** — no existing endpoint signature, response shape,
or test is broken. The 15 pre-existing bundle tests still pass unchanged.

---

## 2. What was built

### 2.1 Task 1a — RAG green-answer metadata

- **Migration** `0010_bundles_metadata.sql`: `ALTER TABLE bundles ADD COLUMN
metadata TEXT;` (nullable, additive).
- **`bundles.repo.ts`**: `BundleRow` gains `metadata: string | null`;
  `create()` accepts optional `metadata`; `mapBundle()` returns it.
- **`bundles.ts` POST**: extended `bundleBody` zod schema with optional
  `rag` object (`source`, `query`, `answer`, `citations`).
- **`bundles.ts` GET `/:id`**: parses `bundle.metadata` JSON and returns it
  as a `metadata` field (omitted when `NULL`).

### 2.2 Task 1b — botGate + bundle.completed webhook

- **`bundles.ts` POST**: extended zod schema with optional `botGate` object
  (`bot`, `freeItems`, `requiresLogin`, `loginPrompt`, `botUrl`) and
  optional `webhookUrl` string.
- **`bundles.repo.ts`**: new `findBundleByJobId(jobId)` method — looks up
  the `bundle_items` row by `job_id`, returns `{bundleId, item}` or null.
- **`app-context.ts`**:
  - `WebhookServices` interface gains `publishCustom(eventType, jobId,
payload): number`.
  - `createAppContext` wires `bundles` and `bundleWebhookPublish` into the
    `JobRunner` constructor.
- **`job-runner.ts`**:
  - `JobRunnerDeps` gains optional `bundles` and `bundleWebhookPublish`.
  - `emitTerminal()` now calls `maybeEmitBundleCompleted(jobId)` after the
    per-job webhook.
  - New `maybeEmitBundleCompleted(jobId)`: finds the bundle, checks if **all**
    items' jobs are terminal, computes aggregate `bundleStatus`, builds the
    payload, calls `bundleWebhookPublish("bundle.completed", null, payload)`.

**`bundle.completed` payload:**

```json
{
  "event": "bundle.completed",
  "bundleId": "b_…",
  "status": "completed | partial | failed",
  "language": "fa",
  "title": "RAG 101",
  "metadata": { "rag": {…}, "botGate": {…}, "webhookUrl": "…" },
  "items": [{ "itemId": "bi_…", "type": "deep_dive", "jobId": "j_…", "status": "SUCCEEDED" }],
  "occurredAt": "2026-11-30T06:05:00.000Z"
}
```

Dispatched **once** per bundle (terminal-state check gates re-emission).
Endpoints must subscribe to `"bundle.completed"` in their `events` filter.

### 2.3 Task 1c — `GET /api/v1/bundle-prompts?language=fa`

- **`bundles.ts`**: new route `GET ${base}/bundle-prompts` — returns
  `{language, prompts: [{type, description, prompt}]}` for all 5 item types
  using `BUNDLE_PROMPTS` from `@nlo/shared`.
- **`v1.ts`**: scope `meta:read`; added to `isExempt()` (publicly
  inspectable, no auth required).
- **`spec.ts`**: OpenAPI path entry added.

### 2.4 Task 1d — Public relay + X-Relay-Host

- **`config.ts`**: `relayBaseUrl: string` from `NLO_RELAY_BASE_URL`
  (trailing-slash-stripped).
- **`bundles.ts` `/relay`**: when `?public=1` and `relayBaseUrl` is set,
  returns `200 JSON {url, sizeBytes, sha256}` instead of `302`.
- **`bundles.ts` `/stream`**: `x-relay-host` header on both `200` and `206`
  responses when `relayBaseUrl` is set.

---

## 3. Changed files (13)

| File                                                      | Change                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/db/migrations/0010_bundles_metadata.sql` | **NEW** — additive migration                                                                                        |
| `apps/server/src/config.ts`                               | `relayBaseUrl` field                                                                                                |
| `apps/server/src/domain/bundles.repo.ts`                  | `metadata` in BundleRow/create/mapBundle; `findBundleByJobId`                                                       |
| `apps/server/src/api/routes/bundles.ts`                   | zod schema (rag, botGate, webhookUrl); metadata in POST/GET; `?public=1`; `x-relay-host`; `bundle-prompts` endpoint |
| `apps/server/src/api/v1.ts`                               | scope + exempt for `/bundle-prompts`                                                                                |
| `apps/server/src/api/openapi/spec.ts`                     | `/bundle-prompts` path                                                                                              |
| `apps/server/src/app-context.ts`                          | `publishCustom` interface + impl; JobRunner wiring                                                                  |
| `apps/server/src/queue/job-runner.ts`                     | optional deps; `maybeEmitBundleCompleted`                                                                           |
| `apps/server/test/bundle-api.test.ts`                     | 18 new tests (33 total)                                                                                             |
| `docs/wiki/15-bundle-api.md`                              | metadata, botGate, bundle.completed, bundle-prompts, public relay                                                   |
| `docs/wiki/16-audio-streaming.md`                         | X-Relay-Host, ?public=1                                                                                             |
| `docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`          | I.1, I.2, I.5, I.6, I.8, I.10, I.12 updated                                                                         |
| `docs/deployment/WIKIJS_PUBLICATION_READY.md`             | file count 15→17, page map updated                                                                                  |

---

## 4. Verification (evidence)

| Check                  | Result                                             |
| ---------------------- | -------------------------------------------------- |
| `npm run typecheck`    | ✅ 3/3 workspaces clean                            |
| `npm run lint`         | ✅ clean                                           |
| `npm run format:check` | ✅ clean (after prettier --write on job-runner.ts) |
| `npm run build`        | ✅ success                                         |
| `npm test`             | ✅ **705/705** (159 shared + 516 server + 30 web)  |

**Test breakdown (server workspace, 516 total):**

- `bundle-api.test.ts`: **33 tests** (15 pre-existing + 18 new)
  - Step 5: POST with metadata (5 tests)
  - Step 5: GET /bundle-prompts (3 tests)
  - Step 5: ?public=1 relay (2 tests)
  - Step 5: X-Relay-Host header (3 tests)
  - Step 5: bundle.completed webhook (5 tests)
- `openapi-v1.test.ts`: drift check passes (new route in spec)
- All other suites: unchanged, passing

---

## 5. Honest limitations

- **LIVE NOT VERIFIED.** All Step 5 code is mock-tested. No real NotebookLM
  job was executed. The `bundle.completed` webhook, metadata persistence, and
  public relay paths are verified against the mock provider only.
- **`webhookUrl` is informational.** The per-request `webhookUrl` is stored
  in the bundle's metadata JSON and included in the `bundle.completed`
  payload, but delivery still uses the admin-registered global webhook
  endpoints. It is not a second delivery channel.
- **`?public=1` requires `NLO_RELAY_BASE_URL`.** Without it, the parameter
  is silently ignored (backwards-compatible).
- **No production deploy.** No merge to main. Branch is 5 commits ahead of
  `main @ bc6086b`.

---

## 6. Commit log (all 5 commits on `nlo-integration-delivery`)

| #   | SHA       | Message                                                                                                    |
| --- | --------- | ---------------------------------------------------------------------------------------------------------- |
| 1   | `7305cd4` | Step 1: FFmpeg setup + live env re-audit + M02-C gate documentation                                        |
| 2   | `28b0692` | Step 2: Production deploy runbook + external service integration contracts                                 |
| 3   | `cd0ac7a` | Step 3: Bundle API, audio streaming, and default prompts (3a+3b+3c)                                        |
| 4   | `ab9cb5d` | Step 4: Integration docs, full verification, final assurance report                                        |
| 5   | (this)    | Step 5: bridge design gaps — RAG metadata, botGate, bundle.completed webhook, public relay, prompt preview |

---

## 7. Related documents

- [`NLO-INTEGRATION-DELIVERY-FINAL.md`](NLO-INTEGRATION-DELIVERY-FINAL.md) — Steps 1–4 final assurance report
- [`EXTERNAL_SERVICE_CONTRACT.md`](../integrations/EXTERNAL_SERVICE_CONTRACT.md) — updated implementation section (I.1–I.12)
- [`15-bundle-api.md`](../wiki/15-bundle-api.md) — updated wiki page
- [`16-audio-streaming.md`](../wiki/16-audio-streaming.md) — updated wiki page
- [`WIKIJS_PUBLICATION_READY.md`](../deployment/WIKIJS_PUBLICATION_READY.md) — page map updated
