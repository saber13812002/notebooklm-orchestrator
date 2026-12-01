# NLO — External Service Integration Contract (RAG + Bale/Telegram)

Status: **implemented** — the endpoints marked **NEW** in §4.2/§4.3 were
implemented in **Step 3** (commit `cd0ac7a`, 2026-11-30). The
**[Implementation (Step 3)](#implementation-step-3--2026-11-30)** section at
the end of this document records the _actual_ implemented contract
(request/response shapes, scopes, cURL examples, webhook + error model) and
supersedes the design sketches in §4.2–§4.4 where they differ. Design
sections §4.2–§4.4 remain as the historical target; existing endpoints are
grounded in the current codebase.

> **Scope:** the REST API contract, streaming model, bot-gate metadata,
> auth, and cURL examples for external services (RAG at
> `rag.ai.ismc.ir`, Bale and Telegram bots) that consume NLO artifacts.

---

## 4.1 Architecture overview

```
RAG Service (rag.ai.ismc.ir)
    │
    ├──► NLO REST API (POST /api/v1/bundles, GET /api/v1/bundles/:id)   [NEW]
    │         │
    │         ├──► Job creation (audio / text / blog / shorts)
    │         ├──► Webhook (on job completion, HMAC-signed)
    │         └──► Artifact download (MP3, text, blog, shorts)
    │
    ├──► NLO MCP (/mcp) — 13 tools for AI-agent integration            [EXISTING]
    │
    └──► Artifact relay: NLO serves MP3 / text at an HTTP endpoint
              │
              ├──► Bale bot fetches audio URL → sends to user
              └──► Telegram bot fetches audio URL → sends to user
```

**Key invariants:**

- The frontend and all external consumers talk **only** to `/api/*`.
  No consumer touches the database, the Python worker, MCP internals,
  or provider details directly.
- Long operations are **asynchronous**: a job/bundle is created, a
  trackable ID is returned, and completion is delivered via webhook or
  polled via status.
- NLO is **loopback-only by default** (`127.0.0.1:4870`). External
  access requires a reverse proxy (nginx) — see §4.5 and
  [`deploy/nginx/README.md`](../../deploy/nginx/README.md).

---

## 4.2 RAG → NLO Bundle API (NEW — implemented in Step 3)

> **Implementation note:** the contract below was the _design_. The
> **actual** implemented request/response shapes (which differ — e.g. a
> single `content` string instead of `question` + `greenAnswers`, `items`
> instead of `bundleItems`, no per-request `webhookUrl`) are documented in
> [Implementation (Step 3)](#implementation-step-3--2026-11-30).

A **bundle** groups multiple content-generation jobs (audio, text, blog,
shorts) under a single trackable ID. This is the primary entry point for
the RAG service.

### `POST /api/v1/bundles`

Create a bundle from RAG green-answers.

**Request:**

```json
{
  "question": "What is the difference between RAG and fine-tuning?",
  "greenAnswers": [
    "RAG retrieves and grounds answers in external documents...",
    "Fine-tuning adapts model weights to a specific domain..."
  ],
  "language": "fa",
  "bundleItems": ["deep_dive", "audio_summary", "text_summary", "blog", "short_video"],
  "webhookUrl": "https://rag.ai.ismc.ir/api/nlo/webhook",
  "metadata": {
    "ragSessionId": "rs-abc123",
    "userId": "u-456",
    "sourceDocumentIds": ["doc-1", "doc-2"]
  }
}
```

| Field          | Type       | Required | Description                                                                                           |
| -------------- | ---------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `question`     | `string`   | yes      | The user's question (drives content generation)                                                       |
| `greenAnswers` | `string[]` | yes      | RAG-verified answers (grounding content)                                                              |
| `language`     | `string`   | no       | Output language (`fa` default, `en`, etc.)                                                            |
| `bundleItems`  | `string[]` | no       | Which items to generate. Default: `["deep_dive","audio_summary","text_summary","blog","short_video"]` |
| `webhookUrl`   | `string`   | no       | Optional webhook destination (must pass SSRF allowlist)                                               |
| `metadata`     | `object`   | no       | Free-form metadata, echoed back in webhook + bundle response                                          |

Valid `bundleItems` values:

| Value           | Maps to (existing)                                     |
| --------------- | ------------------------------------------------------ |
| `deep_dive`     | `POST /api/jobs/notebooks/from-text` (text → notebook) |
| `audio_summary` | `POST /api/jobs` (audio generation)                    |
| `text_summary`  | `POST /api/jobs/notebooks/from-text` (text summary)    |
| `blog`          | Template T3 (blog, M09)                                |
| `short_video`   | Template T4 (short video, M09)                         |

**Response (201):**

```json
{
  "bundleId": "bnd_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  "status": "created",
  "items": [
    { "type": "deep_dive", "status": "pending", "jobId": "j_xxxx" },
    { "type": "audio_summary", "status": "pending", "jobId": "j_yyyy" },
    { "type": "text_summary", "status": "pending", "jobId": "j_zzzz" },
    { "type": "blog", "status": "pending", "jobId": "j_wwww" },
    { "type": "short_video", "status": "pending", "jobId": "j_vvvv" }
  ]
}
```

### `GET /api/v1/bundles/:bundleId`

Get bundle status + all artifacts.

**Response (200):**

```json
{
  "bundleId": "bnd_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  "status": "completed",
  "items": [
    {
      "type": "audio_summary",
      "status": "completed",
      "jobId": "j_yyyy",
      "artifactUrl": "http://<host>:4870/api/jobs/j_yyyy/artifacts/art_123",
      "checksum": "sha256:abcdef...",
      "size": 12345678,
      "duration": 142
    },
    {
      "type": "blog",
      "status": "completed",
      "jobId": "j_wwww",
      "artifactUrl": "http://<host>:4870/api/jobs/j_wwww/artifacts/art_456",
      "checksum": "sha256:...",
      "size": 45678
    }
  ],
  "notebookUrl": "https://notebooklm.google.com/...",
  "radioMetadata": {
    "codec": "mp3",
    "sampleRate": 44100,
    "channels": 2,
    "bitrate": 128
  },
  "botGate": {
    "freeItems": 3,
    "requiresLogin": true,
    "loginPrompt": "برای ادامه، ربات بله/تلگرام را استارت کنید",
    "botUrl": "https://t.me/nlo_bot"
  }
}
```

### Webhook payload (on bundle completion)

Delivered via the existing webhook mechanism
([`apps/server/src/webhooks/dispatcher.ts`](../../apps/server/src/webhooks/dispatcher.ts))
with HMAC-SHA256 signing.

**Headers:**

```
x-nlo-signature: t=<unix>,v1=<hex(hmac-sha256(secret, t + "." + rawBody))>
x-nlo-event: bundle.completed
x-nlo-delivery-id: <delivery id>
x-nlo-timestamp: <ISO 8601>
```

**Body:**

```json
{
  "event": "bundle.completed",
  "bundleId": "bnd_...",
  "status": "completed",
  "items": [
    { "type": "audio_summary", "status": "completed", "artifactUrl": "..." },
    { "type": "blog", "status": "completed", "artifactUrl": "..." }
  ],
  "artifactUrls": {
    "audio_summary": "http://<host>:4870/api/jobs/j_yyyy/artifacts/art_123",
    "blog": "http://<host>:4870/api/jobs/j_wwww/artifacts/art_456"
  },
  "metadata": {
    "question": "What is the difference between RAG and fine-tuning?",
    "greenAnswers": ["...", "..."],
    "language": "fa",
    "botGate": {
      "freeItems": 3,
      "requiresLogin": true,
      "loginPrompt": "برای ادامه، ربات بله/تلگرام را استارت کنید",
      "botUrl": "https://t.me/nlo_bot"
    }
  }
}
```

---

## 4.3 Audio streaming / download for bots

### Existing endpoint

**`GET /api/jobs/:id/artifacts/:artifactId`**
([`apps/server/src/api/routes/jobs.ts`](../../apps/server/src/api/routes/jobs.ts) line 273)

Returns the artifact as a binary stream with:

```
Content-Type: audio/mpeg          (or the artifact's mediaType)
Content-Length: <bytes>
Content-Disposition: attachment; filename="<safe-name>"
```

Ownership: if the artifact is token-owned, only the owning token (or an
admin token) may download it. Loopback traffic is unrestricted.

### NEW: HTTP Range streaming

**`GET /api/jobs/:id/artifacts/:artifactId/stream`**

Adds `Accept-Ranges: bytes` support for media players and bots that need
to seek within a large audio file:

```
Content-Type: audio/mpeg
Content-Length: <total bytes>
Accept-Ranges: bytes
Content-Range: bytes <start>-<end>/<total>
```

This is a thin wrapper over the existing `sendArtifact` — it adds
`Range` header parsing and a partial-response path. No new storage;
same file, same ownership check.

### NEW: Direct audio URL for a bundle

**`GET /api/v1/bundles/:bundleId/audio`**

Returns the bundle's primary audio artifact (the first completed
`audio_summary` item) directly. Response is a `302` redirect to the
canonical artifact URL, or a `200` with the audio stream if the client
follows redirects.

```
302 Found
Location: http://<host>:4870/api/jobs/<jobId>/artifacts/<artifactId>
```

This gives bots a single stable URL per bundle for the primary audio.

### For external hosting

The RAG service can proxy/relay these URLs. The public HTTPS URL
requires a reverse proxy (nginx) in front of NLO — documented in
[`deploy/nginx/`](../../deploy/nginx/). The nginx vhost templates
(`nlo-vhost.stageA.conf.tpl`, `nlo-vhost.stageB-auth.conf.tpl`) already
support TLS termination and optional Basic-auth.

---

## 4.4 Bot-gate metadata

Every bundle response and webhook payload includes a `botGate` object
that bots use to enforce a freemium gate:

```json
{
  "botGate": {
    "freeItems": 3,
    "requiresLogin": true,
    "loginPrompt": "برای ادامه، ربات بله/تلگرام را استارت کنید",
    "botUrl": "https://t.me/nlo_bot"
  }
}
```

| Field           | Type      | Description                                                   |
| --------------- | --------- | ------------------------------------------------------------- |
| `freeItems`     | `number`  | Number of bundle items the user can access without login      |
| `requiresLogin` | `boolean` | `true` if additional items require a bot login                |
| `loginPrompt`   | `string`  | User-facing prompt (Persian) shown when the free limit is hit |
| `botUrl`        | `string`  | Deep link to the bot (Telegram or Bale)                       |

**Bot flow:**

1. RAG calls `POST /api/v1/bundles` with the question + green-answers.
2. NLO generates the bundle items asynchronously.
3. On completion, NLO sends a webhook to RAG with `botGate` metadata.
4. RAG passes `botGate` to the Bale/Telegram bot.
5. Bot shows the first `freeItems` items to the user for free.
6. When the user requests more, the bot shows `loginPrompt` and redirects
   to `botUrl`.
7. After login, the bot fetches the remaining artifacts via the
   `artifactUrl` in the bundle response (through the RAG relay, not
   directly from NLO).

The full bundle metadata (question, greenAnswers, userId, language,
jobIds, artifactUrls) is available in the bundle response and webhook
payload for the bot to render context.

---

## 4.5 Auth for external services

| Consumer                 | Auth model                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Loopback (internal)**  | No auth — NLO binds `127.0.0.1` by default; internal services on the same host access it directly                                                                                                                                                                              |
| **RAG service**          | API token (target, from M00 PRD) **or** IP-whitelist + reverse proxy. The RAG service should authenticate with a scoped API token (`jobs:download`, `meta:read`) created via `POST /api/tokens`. Alternatively, an nginx reverse proxy with `allow <RAG-IP>;` in front of NLO. |
| **Bale / Telegram bots** | Bots do **not** talk to NLO directly. They fetch artifacts via the RAG service, which relays the NLO URLs. The RAG service holds the API token.                                                                                                                                |

**Token creation (existing):**

```bash
# Create a scoped API token for the RAG service
curl -X POST http://127.0.0.1:4870/api/tokens \
  -H "Content-Type: application/json" \
  -d '{"name":"rag-service","scopes":["jobs:download","meta:read"]}'
```

The returned token is used as:

```
Authorization: Bearer <token>
```

on all subsequent NLO API calls.

> **Note:** The API-token system is implemented (M00/M08). The `auth`
> middleware in [`apps/server/src/api/v1.ts`](../../apps/server/src/api/v1.ts)
> checks the `Authorization` header and matches the token's scopes against
> the route's required scope.

---

## 4.6 cURL examples

> Replace `<host>` with the NLO host (e.g. `172.30.0.133`) and `<token>`
> with the RAG service's API token. All examples assume the reverse proxy
> is in place for external access; loopback examples use `127.0.0.1`.

### Create a bundle

```bash
curl -X POST http://<host>:4870/api/v1/bundles \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{
    "question": "What is the difference between RAG and fine-tuning?",
    "greenAnswers": [
      "RAG retrieves and grounds answers in external documents.",
      "Fine-tuning adapts model weights to a specific domain."
    ],
    "language": "fa",
    "bundleItems": ["deep_dive", "audio_summary", "text_summary", "blog", "short_video"],
    "webhookUrl": "https://rag.ai.ismc.ir/api/nlo/webhook"
  }'
```

### Get bundle status

```bash
curl http://<host>:4870/api/v1/bundles/bnd_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6 \
  -H "Authorization: Bearer <token>"
```

### Download bundle audio (redirects to artifact)

```bash
curl -L -o podcast.mp3 \
  http://<host>:4870/api/v1/bundles/bnd_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6/audio \
  -H "Authorization: Bearer <token>"
```

### Download a specific artifact (existing)

```bash
curl -o artifact.mp3 \
  http://<host>:4870/api/jobs/j_yyyy/artifacts/art_123 \
  -H "Authorization: Bearer <token>"
```

### Stream an artifact with Range (NEW)

```bash
# Request bytes 0–1023 (first 1 KB)
curl -H "Range: bytes=0-1023" \
  -H "Authorization: Bearer <token>" \
  -o chunk.bin \
  http://<host>:4870/api/jobs/j_yyyy/artifacts/art_123/stream
```

### MCP: create a job (existing)

```bash
curl -X POST http://<host>:4870/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "create_job",
      "arguments": {
        "prompt": "Create a podcast about RAG vs fine-tuning",
        "language": "fa"
      }
    }
  }'
```

### MCP: list templates (existing)

```bash
curl -X POST http://<host>:4870/mcp \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": { "name": "list_templates", "arguments": {} }
  }'
```

---

## 4.7 MCP tools (existing, 13 tools)

The MCP server at [`/mcp`](../../apps/server/src/mcp/handler.ts) exposes
13 tools for AI-agent integration. These are **existing** and available
now:

| Tool                  | Description                                              |
| --------------------- | -------------------------------------------------------- |
| `create_job`          | Create a new job (text → notebook / audio)               |
| `get_job`             | Get job status + metadata                                |
| `list_jobs`           | List jobs with filters + pagination                      |
| `get_job_result`      | Get the job's result (provenance, summary)               |
| `get_job_events`      | Get the job's event timeline                             |
| `get_job_attempts`    | Get the job's attempt records (provider calls, failures) |
| `list_job_artifacts`  | List a job's artifacts with metadata + download URLs     |
| `get_artifact`        | Get a single artifact (inline base64 or download URL)    |
| `cancel_job`          | Cancel a running job                                     |
| `requeue_job`         | Requeue a failed job                                     |
| `get_capabilities`    | Get the provider capability matrix                       |
| `get_provider_health` | Get provider/proxy runtime status                        |
| `list_templates`      | List content templates (T1–T4) with availability         |

---

## 4.8 Existing endpoints referenced by this contract

| Endpoint                                  | Status   | Purpose                                  |
| ----------------------------------------- | -------- | ---------------------------------------- |
| `POST /api/jobs`                          | EXISTING | Create a job from upload (audio/text)    |
| `POST /api/jobs/notebooks/from-text`      | EXISTING | Create a job from text (text → notebook) |
| `GET /api/jobs`                           | EXISTING | List jobs with filters + pagination      |
| `GET /api/jobs/:id`                       | EXISTING | Get a single job                         |
| `GET /api/jobs/:id/artifacts/:artifactId` | EXISTING | Download an artifact (binary stream)     |
| `GET /api/artifacts/:artifactId/download` | EXISTING | Download an artifact (canonical URL)     |
| `GET /api/v1/templates`                   | EXISTING | List content templates (T1–T4)           |
| `POST /api/webhooks`                      | EXISTING | Register a webhook endpoint              |
| `GET /api/webhooks`                       | EXISTING | List webhook endpoints                   |
| `POST /api/tokens`                        | EXISTING | Create an API token                      |
| `GET /api/tokens`                         | EXISTING | List API tokens                          |
| `GET /api/health`                         | EXISTING | Liveness probe                           |
| `GET /api/health/ready`                   | EXISTING | Readiness probe                          |
| `GET /api/capabilities`                   | EXISTING | Provider capability matrix               |
| `POST /mcp`                               | EXISTING | MCP JSON-RPC endpoint (13 tools)         |

### NEW endpoints (Step 3)

| Endpoint                                         | Purpose                                  |
| ------------------------------------------------ | ---------------------------------------- |
| `POST /api/v1/bundles`                           | Create a bundle from RAG green-answers   |
| `GET /api/v1/bundles/:bundleId`                  | Get bundle status + artifacts + metadata |
| `GET /api/v1/bundles/:bundleId/audio`            | Direct audio URL (302 → artifact)        |
| `GET /api/jobs/:id/artifacts/:artifactId/stream` | HTTP Range streaming for media players   |

### NEW endpoints (Step 5)

| Endpoint                               | Purpose                                       | Scope (v1)           |
| -------------------------------------- | --------------------------------------------- | -------------------- |
| `GET /api/v1/bundle-prompts?language=` | Default prompts for all 5 item types (public) | `meta:read` (exempt) |

---

## 4.9 Error envelope

All API errors use the consistent envelope
([`packages/shared/src/api-error.ts`](../../packages/shared/src/api-error.ts)):

```json
{
  "error": {
    "code": "not_found",
    "message": "job not found"
  }
}
```

| HTTP | `code` values (common)                        |
| ---- | --------------------------------------------- |
| 400  | `invalid_input`, `validation_failed`          |
| 401  | `unauthorized`                                |
| 403  | `forbidden`                                   |
| 404  | `not_found`                                   |
| 409  | `conflict`                                    |
| 429  | `rate_limited`                                |
| 500  | `internal_error`                              |
| 503  | `service_unavailable`, `provider_unavailable` |

---

## 4.10 Security notes

- **No secrets in logs.** The webhook dispatcher redacts secrets in all
  log output (`redactSecrets`). The deploy script reads and prints no
  credentials.
- **SSRF guard.** Webhook destinations must pass the fail-closed SSRF
  allowlist (`assertAllowedDestination`). The RAG webhook URL must be
  added to the allowlist before it can receive deliveries.
- **Artifact ownership.** Token-owned artifacts are served only to the
  owning token or an admin token. Loopback traffic is unrestricted.
- **Loopback-only binding.** NLO binds `127.0.0.1` by default. External
  access requires a reverse proxy with auth (documented in
  `deploy/nginx/`).
- **HMAC-signed webhooks.** Every webhook delivery is signed with
  `x-nlo-signature: t=<unix>,v1=<hmac-sha256>`. The RAG service should
  verify this signature before processing the payload.

---

## 4.11 Related documents

- [`docs/deployment/FORWARD_DEPLOY_RUNBOOK.md`](../deployment/FORWARD_DEPLOY_RUNBOOK.md) — production deploy
- [`docs/architecture/WEBHOOK_ARCHITECTURE.md`](../architecture/WEBHOOK_ARCHITECTURE.md) — webhook design
- [`docs/architecture/NLO_MCP_INTEGRATION_ARCHITECTURE.md`](../architecture/NLO_MCP_INTEGRATION_ARCHITECTURE.md) — MCP design
- [`docs/architecture/ARTIFACT_DELIVERY_ARCHITECTURE.md`](../architecture/ARTIFACT_DELIVERY_ARCHITECTURE.md) — artifact delivery
- [`docs/architecture/NLO_CONTENT_INTAKE_ARCHITECTURE.md`](../architecture/NLO_CONTENT_INTAKE_ARCHITECTURE.md) — content intake + templates
- [`deploy/nginx/README.md`](../../deploy/nginx/README.md) — reverse proxy for external access
- [`docs/wiki/README.md`](../wiki/README.md) — customer documentation (Wiki.js source)

---

## Implementation (Step 3 — 2026-11-30)

The endpoints marked **NEW** in §4.2/§4.3 were implemented in **Step 3**
(branch `nlo-integration-delivery`, commit `cd0ac7a`). This section records
the **actual** implemented contract, grounded in
[`apps/server/src/api/routes/bundles.ts`](../../apps/server/src/api/routes/bundles.ts),
[`apps/server/src/api/v1.ts`](../../apps/server/src/api/v1.ts) (auth/scope
map), [`packages/shared/src/bundle-prompts.ts`](../../packages/shared/src/bundle-prompts.ts)
(item types + default prompts),
[`apps/server/src/db/migrations/0009_bundles.sql`](../../apps/server/src/db/migrations/0009_bundles.sql)
(data model) and the OpenAPI
[`apps/server/src/api/openapi/spec.ts`](../../apps/server/src/api/openapi/spec.ts).
Where this section and §4.2–§4.4 disagree, **this section is authoritative**.

Verified level: **Unit/Integration/E2E (mock provider)**. `bundle-api.test.ts`
exercises every endpoint in-process against the mock provider; live
NotebookLM execution is **not** covered (see limitations below).

### I.1 Implemented endpoints

All routes are registered under the **`/api/v1`** versioned group only (the
legacy loopback `/api` surface does not expose bundles).

| Endpoint                                             | Purpose                                      | Scope (v1)           |
| ---------------------------------------------------- | -------------------------------------------- | -------------------- |
| `POST /api/v1/bundles`                               | Create a bundle (parent + child jobs)        | `jobs:write`         |
| `GET  /api/v1/bundles/:id`                           | Bundle status + per-item status (+ metadata) | `jobs:read`          |
| `GET  /api/v1/bundles/:id/audio`                     | 302 → deep_dive audio artifact (202 if busy) | `jobs:read`          |
| `GET  /api/v1/bundles/:id/relay?type=`               | 302 → an item's artifact (202 if not ready)  | `jobs:read`          |
| `GET  /api/v1/jobs/:id/artifacts/:artifactId/stream` | HTTP Range-capable streaming (200/206)       | `jobs:download`      |
| `GET  /api/v1/bundle-prompts?language=`              | Default prompts for all 5 item types         | `meta:read` (exempt) |

### I.2 `POST /api/v1/bundles` — request / response

Request body (zod-validated):

| Field        | Type           | Required | Notes                                                                  |
| ------------ | -------------- | -------- | ---------------------------------------------------------------------- |
| `content`    | `string`       | yes      | min length 1 — the green-answer / source text                          |
| `language`   | `string`       | yes      | max 16; must match `^[a-z]{2}(-[a-z]{2,4})?$`                          |
| `items`      | `string[]`     | no       | subset of the 5 types; default = all 5                                 |
| `title`      | `string\|null` | no       | optional, max 200, used as a child-job prefix                          |
| `rag`        | `object`       | no       | RAG provenance — superset (see below)                                  |
| `botGate`    | `object`       | no       | Bot-gate metadata (bot, freeItems, requiresLogin, loginPrompt, botUrl) |
| `webhookUrl` | `string\|null` | no       | per-request webhook URL (max 2048)                                     |

The 5 valid `items` values (`BUNDLE_ITEM_TYPES`): `deep_dive`,
`audio_summary`, `text_summary`, `blog_post`, `short_video`.

Each item is fanned out into a **child job** via `createJobFromText`
(`summary.enabled = true`, a deterministic default prompt per item type from
[`bundle-prompts.ts`](../../packages/shared/src/bundle-prompts.ts),
`metadata.language` set). The owning API token (if any) is recorded on each
child job.

**`rag` superset (Step 7):** the `rag` object accepts and stores **all** of the
following sub-fields (each optional; fields are stored as-given, not
normalized):

| Sub-field           | Type           | Max   | Shape    | Notes                                             |
| ------------------- | -------------- | ----- | -------- | ------------------------------------------------- |
| `source`            | `string`       | 200   | owner    | origin service identifier                         |
| `query`             | `string`       | 5000  | owner    | the user's original question (≈`question`)        |
| `answer`            | `string`       | 50000 | owner    | the green-answer text (≈`greenAnswers`)           |
| `citations`         | `string[]`     | 20    | owner    | citation identifiers (max 500 each)               |
| `question`          | `string`       | 5000  | existing | alias for `query`; stored independently           |
| `greenAnswers`      | `string[]`     | 50    | existing | array of answer texts (≈`answer`)                 |
| `userId`            | `string`       | 200   | existing | RAG caller's user identifier                      |
| `notebookPublicUrl` | `string` (URL) | 2048  | existing | public URL of the linked Notebook                 |
| `radioTab`          | `object`       | —     | existing | `{ channel?, program?, linked? }` — radio linkage |

Both the **owner's shape** (`source`/`query`/`answer`/`citations`) and the
**existing Step-5 shape** (`question`/`greenAnswers`/`userId`/
`notebookPublicUrl`/`radioTab`) are accepted simultaneously. `query` is
treated as an alias of `question` and `answer` as related to `greenAnswers`,
but the server does **not** force one onto the other — each field is stored
verbatim in the `metadata` JSON column and returned verbatim in
`GET /api/v1/bundles/:id`.

**Response (201):**

```json
{
  "bundleId": "b_a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "status": "created",
  "items": [
    {
      "itemId": "bi_a1b2c3d4e5f60718",
      "type": "deep_dive",
      "jobId": "j_a1b2...",
      "status": "queued"
    },
    {
      "itemId": "bi_b2c3d4e5f6071829",
      "type": "audio_summary",
      "jobId": "j_b2c3...",
      "status": "queued"
    },
    {
      "itemId": "bi_c3d4e5f60718293a",
      "type": "text_summary",
      "jobId": "j_c3d4...",
      "status": "queued"
    },
    {
      "itemId": "bi_d4e5f60718293a4b",
      "type": "blog_post",
      "jobId": "j_d4e5...",
      "status": "queued"
    },
    {
      "itemId": "bi_e5f60718293a4b5c",
      "type": "short_video",
      "jobId": "j_e5f6...",
      "status": "queued"
    }
  ],
  "createdAt": "2026-11-30 06:00:00"
}
```

ID schemes: bundle `b_` + 32 hex; item `bi_` + 16 hex; child job `j_` + 32 hex.

### I.3 `GET /api/v1/bundles/:id` — response (200)

```json
{
  "bundleId": "b_a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "status": "processing",
  "items": [
    {
      "itemId": "bi_a1b2c3d4e5f60718",
      "type": "deep_dive",
      "jobId": "j_a1b2...",
      "status": "completed",
      "artifacts": [
        {
          "id": "art_1234",
          "filename": "podcast.mp3",
          "mediaType": "audio/mpeg",
          "size": 14515,
          "source": "application",
          "durationSeconds": 142,
          "codec": "mp3",
          "sha256": "abcdef…",
          "createdAt": "2026-11-30 06:03:00",
          "downloadUrl": "/api/v1/artifacts/art_1234/download"
        }
      ]
    },
    {
      "itemId": "bi_c3d4e5f60718293a",
      "type": "text_summary",
      "jobId": "j_c3d4...",
      "status": "queued"
    }
  ],
  "createdAt": "2026-11-30 06:00:00"
}
```

- Per-item `status` is derived from the child job status: `completed`
  (SUCCEEDED), `failed` (FAILED/CANCELLED/NEEDS_ATTENTION), `processing`
  (RUNNING/CANCEL_REQUESTED), else `queued`.
- `artifacts` is included on an item **only** when its job is `SUCCEEDED`.
- Aggregate bundle `status`: `created` (no items), `completed` (all
  completed), `partial` (some failed, none in flight), `processing` (any
  queued/processing), `failed` (all failed). `completedAt` is present once
  the bundle reaches a terminal aggregate state.
- `404` with `{"error":{"code":"not_found","message":"bundle not found"}}`
  for an unknown id.

### I.4 `GET /api/v1/bundles/:id/audio` — 302 redirect pattern

Resolves the bundle's **`deep_dive`** item (the primary audio) and returns:

- **`202 {"status":"processing"}`** — the deep_dive job has not yet
  `SUCCEEDED` (or any item is still in flight while no deep_dive exists).
- **`302 Found`** — `Location: /api/v1/artifacts/<artifactId>/download`,
  pointing at the deep_dive's audio artifact (MP3 preferred, then any
  `audio/*`).
- **`404`** — bundle unknown, no `deep_dive` item exists, or no audio
  artifact was produced.

The `302` is a redirect to the **canonical artifact download URL** (not an
inline stream). Ownership: if the artifact is token-owned, only the owning
token (or an `admin` token) may follow it; loopback traffic is unrestricted.

### I.5 `GET /api/v1/bundles/:id/relay?type=` — 302 redirect for external services

Same redirect pattern, but for **any** item type (this is the entry point for
the RAG → Bale/Telegram relay):

| `type`          | Artifact selection             |
| --------------- | ------------------------------ |
| `deep_dive`     | audio artifact (MP3 preferred) |
| `audio_summary` | audio artifact (MP3 preferred) |
| `text_summary`  | first artifact (any)           |
| `blog_post`     | first artifact (any)           |
| `short_video`   | first artifact (any)           |

Responses: `202 {"status":"processing"}` (job not SUCCEEDED), `302` (ready),
`404` (no item of that type / no artifact / unknown bundle), `400` (missing
or invalid `type` query param).

**`?public=1` (Step 5):** when `NLO_RELAY_BASE_URL` is set, appending
`&public=1` returns **`200` JSON** instead of `302`:

```json
{
  "url": "https://relay.example.com/api/v1/artifacts/art_1234/download",
  "sizeBytes": 14515,
  "sha256": "abcdef…"
}
```

`url` is the absolute artifact download URL (relay base + canonical path).
Without `NLO_RELAY_BASE_URL`, `?public=1` is ignored.

### I.6 `GET /api/v1/jobs/:id/artifacts/:artifactId/stream` — Range streaming

A Range-capable streaming endpoint (registered in the same route module under
the jobs path, so it inherits the `/api/v1` auth/scope/audit group).

- No `Range` header → **`200`** full file, `Accept-Ranges: bytes`,
  `Content-Length: <total>`, `Content-Disposition: inline; filename="…"`.
- `Range: bytes=<start>-<end>` → **`206 Partial Content`**,
  `Content-Range: bytes <start>-<end>/<total>`,
  `Content-Length: <chunk>`.
- Suffix range `Range: bytes=-N` → last `N` bytes.
- Unsatisfiable range → **`416`** with `Content-Range: bytes */<total>`.
- Malformed `Range` header → **`400`**.
- `404` unknown job / artifact / missing file; `403` token-owned artifact not
  owned by the caller.

**`x-relay-host` header (Step 5):** when `NLO_RELAY_BASE_URL` is configured,
both `200` and `206` responses include `x-relay-host: <relay-base-url>` so
streaming clients can discover the public relay origin.

This is what media players (VLC, HTML5 `<audio>`), download managers, and
chunking bots use to seek within a large audio file.

### I.7 Auth model (API tokens, Bearer)

Auth is enforced by the **v1 `onRequest` hook**
(`[`apps/server/src/api/v1.ts`](../../apps/server/src/api/v1.ts)`), not by the
bundle routes themselves.

- **Token format:** `Authorization: Bearer nlo_…`.
- **Enforced mode** (`NLO_API_AUTH=1`): a valid token is **required** on all
  non-exempt `/api/v1` requests → `401 {"error":{"code":"unauthorized"}}`
  otherwise. Exempt (no token): `GET /health`, `GET /health/ready`,
  `GET /openapi.json`, `GET /docs`.
- **Optional mode** (default): token optional on the loopback surface; a
  present token is used for attribution, scoping, rate limiting, and audit.
- **Scopes** (per the v1 `requiredScope` map): `POST /bundles` → `jobs:write`;
  `GET /bundles/*` (incl. `/audio`, `/relay`) → `jobs:read`;
  `GET /jobs/:id/artifacts/:id/stream` → `jobs:download`. `admin` implies all.
- **Per-token rate limit:** sliding window
  (`NLO_API_RATE_LIMIT_MAX` / `NLO_API_RATE_LIMIT_WINDOW_MS`, default 120/min)
  → `429 {"error":{"code":"rate_limited"}}` when exceeded.
- **Audit:** every token-attributed v1 request appends a redacted row
  (`GET /api/v1/audit`, admin). Token value is never logged.

**Token creation** (admin):

```bash
# Bootstrap the very first admin token (offline, on the host):
npm run bootstrap:admin --workspace @nlo/server

# Create a scoped token for the RAG service (admin token required):
curl -X POST http://<host>/api/v1/tokens \
  -H "Authorization: Bearer <admin-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"rag-service","scopes":["jobs:write","jobs:read","jobs:download"]}'
```

### I.8 Webhook notification model (how RAG is notified)

The platform emits **per-job** webhooks (`job.created`, `job.running`,
`job.succeeded`, `job.failed`, `job.cancelled`, `job.needs_attention`) **and**
a **`bundle.completed`** event (Step 5).

**Per-job webhooks:**

1. Each bundle item is a **child job**. As a child job advances, the platform
   publishes `job.created`, `job.running`, `job.succeeded`, `job.failed`
   (see [`apps/server/src/queue/job-runner.ts`](../../apps/server/src/queue/job-runner.ts)).
2. **RAG registers a webhook endpoint once** (admin) via
   `POST /api/v1/webhooks`, filtered to the events it cares about, e.g.
   `["job.succeeded","job.failed"]`, with an HMAC signing secret.
3. When a child job succeeds, RAG receives a **`job.succeeded`** delivery.
   To know which _bundle_ a job belongs to, RAG correlates by `jobId`.

**`bundle.completed` webhook (Step 5):**

When the **last** child job of a bundle reaches a terminal state, the platform
publishes **`bundle.completed`** once to all endpoints subscribed to that
event. The payload includes the bundle id, aggregate status (`completed` /
`partial` / `failed`), per-item terminal status, language, title, `completedAt`
(ISO 8601), and the stored `metadata` JSON (rag, botGate, webhookUrl).

To receive it: register a webhook endpoint with `events` including
`"bundle.completed"`.

> **Per-request `webhookUrl`:** accepted in the `POST /api/v1/bundles` body
> and stored in the bundle's `metadata` JSON. It is **informational** — the
> caller can use it to know where they registered for notifications. Delivery
> still goes through the admin-registered global webhook endpoints.

**Webhook delivery headers (HMAC-SHA256):**

```
x-nlo-signature: t=<unix>,v1=<hex(hmac-sha256(secret, t + "." + rawBody))>
x-nlo-event: job.succeeded
x-nlo-delivery-id: <delivery id>
x-nlo-timestamp: <ISO 8601>
```

**`job.succeeded` payload** (snapshotted from real DB rows by
[`apps/server/src/webhooks/dispatcher.ts`](../../apps/server/src/webhooks/dispatcher.ts)):

```json
{
  "event": "job.succeeded",
  "jobId": "j_a1b2...",
  "status": "SUCCEEDED",
  "errorClass": null,
  "errorMessage": null,
  "notebookId": "nb_…",
  "sourceId": null,
  "resultProvenance": {},
  "artifacts": [
    { "id": "art_1234", "filename": "podcast.mp3", "mediaType": "audio/mpeg", "size": 14515 }
  ],
  "occurredAt": "2026-11-30T06:03:00.000Z"
}
```

Delivery is outbox-style with exponential backoff (base 2s, ×2, cap 5 min,
8 attempts), 2xx → delivered, 408/429/5xx/network → retry, other 4xx → dead,
attempts exhausted → dead. Destinations must pass the fail-closed SSRF
allowlist. **RAG must verify the HMAC signature** before processing.

> **Design → implementation alignment (Step 5):** the `bundle.completed`
> event, `botGate` metadata, and per-request `webhookUrl` field are now
> **implemented**. The `bundle.completed` webhook is dispatched once when all
> bundle items reach terminal state; `botGate` and `rag` metadata are stored
> in the bundle's `metadata` JSON column and returned in
> `GET /api/v1/bundles/:id` and the `bundle.completed` payload. The
> per-request `webhookUrl` is stored in metadata for the caller's reference;
> delivery still uses the admin-registered global webhook endpoints.

### I.9 Error envelope

All errors use the consistent envelope
([`packages/shared/src/api-error.ts`](../../packages/shared/src/api-error.ts)):

```json
{ "error": { "code": "not_found", "message": "bundle not found" } }
```

Codes actually used by the bundle/stream routes:

| HTTP | `code`             | Raised when                                              |
| ---- | ------------------ | -------------------------------------------------------- |
| 400  | `validation_error` | bad body (zod), bad language, bad/missing `type`         |
| 401  | `unauthorized`     | token required (enforced mode) or invalid/revoked        |
| 403  | `forbidden`        | token-owned artifact not owned by caller / missing scope |
| 404  | `not_found`        | unknown bundle / job / artifact / file                   |
| 416  | `validation_error` | unsatisfiable `Range` (with `Content-Range: */n`)        |
| 429  | `rate_limited`     | per-token rate limit exceeded                            |
| 500  | `internal_error`   | unexpected (message never leaked)                        |

### I.10 Bot-gate metadata — implementation status

**`botGate` is implemented (Step 5).** The `botGate` object is accepted in
`POST /api/v1/bundles` and stored in the bundle's `metadata` JSON column. It
is returned in `GET /api/v1/bundles/:id` under the `metadata` field and
included in the `bundle.completed` webhook payload.

Fields: `bot` (string, max 64), `freeItems` (int 0–100), `requiresLogin`
(boolean), `loginPrompt` (string, max 500), `botUrl` (string, max 500).

Bots consume this metadata to implement their freemium-gate policy on the
client side. The NLO server does **not** enforce the gate — it only stores
and relays the metadata.

### I.11 cURL examples (implemented)

> Replace `<host>` with the NLO host and `<token>` with the RAG API token.

**Create a bundle** (all 5 items by default):

```bash
curl -X POST http://<host>/api/v1/bundles \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"content":"RAG retrieves and grounds answers in external documents.","language":"en"}'
```

**Create a bundle (subset + title):**

```bash
curl -X POST http://<host>/api/v1/bundles \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"content":"What is RAG?","language":"fa","items":["deep_dive","text_summary"],"title":"RAG 101"}'
```

**Get bundle status:**

```bash
curl http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90 \
  -H "Authorization: Bearer <token>"
```

**Get bundle audio (302 redirect → artifact):**

```bash
curl -L -o podcast.mp3 \
  http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90/audio \
  -H "Authorization: Bearer <token>"
```

**Get relay for a specific item (302 redirect):**

```bash
curl -L -o summary.txt \
  "http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90/relay?type=text_summary" \
  -H "Authorization: Bearer <token>"
```

**Stream an artifact with a Range request:**

```bash
# First 1024 bytes
curl -H "Authorization: Bearer <token>" -H "Range: bytes=0-1023" -o chunk.bin \
  http://<host>/api/v1/jobs/j_a1b2.../artifacts/art_1234/stream
```

### I.12 Verification level (honest)

- **Implemented + unit/integration/E2E tested (mock provider):** all six
  endpoints (incl. `GET /bundle-prompts`), validation, auth (enforced/optional),
  302/202/404/400/416 paths, Range full + partial + suffix + unsatisfiable,
  metadata (rag/botGate/webhookUrl), `?public=1` relay mode, `x-relay-host`
  header, `bundle.completed` webhook. See
  [`apps/server/test/bundle-api.test.ts`](../../apps/server/test/bundle-api.test.ts)
  (33 tests) and
  [`packages/shared/test/bundle-prompts.test.ts`](../../packages/shared/test/bundle-prompts.test.ts).
- **NOT live-verified:** bundle → child-job → real NotebookLM execution was
  not run against a real provider in this step (accounts still disabled;
  xray egress crash blocks live egress). The mock provider proves the API
  surface, orchestration, and artifact delivery plumbing — not real
  generation.
- **FFmpeg MP3 transcode:** verified locally in Step 1 (2 s WAV → MP3,
  `NLO_FFMPEG_BIN`). Transcode is best-effort/non-fatal; a missing ffmpeg
  leaves the original artifact canonical.
