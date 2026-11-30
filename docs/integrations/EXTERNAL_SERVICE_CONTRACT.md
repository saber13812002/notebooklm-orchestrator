# NLO — External Service Integration Contract (RAG + Bale/Telegram)

Status: **designed** — endpoints marked **NEW** are not yet implemented.
They are the target design for **Step 3** of the integration delivery.
Existing endpoints are grounded in the current codebase.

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

## 4.2 RAG → NLO Bundle API (NEW — designed, to be implemented in Step 3)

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
  "bundleItems": [
    "deep_dive",
    "audio_summary",
    "text_summary",
    "blog",
    "short_video"
  ],
  "webhookUrl": "https://rag.ai.ismc.ir/api/nlo/webhook",
  "metadata": {
    "ragSessionId": "rs-abc123",
    "userId": "u-456",
    "sourceDocumentIds": ["doc-1", "doc-2"]
  }
}
```

| Field          | Type         | Required | Description                                                     |
| -------------- | ------------ | -------- | --------------------------------------------------------------- |
| `question`     | `string`     | yes      | The user's question (drives content generation)                |
| `greenAnswers` | `string[]`   | yes      | RAG-verified answers (grounding content)                       |
| `language`     | `string`     | no       | Output language (`fa` default, `en`, etc.)                     |
| `bundleItems`  | `string[]`   | no       | Which items to generate. Default: `["deep_dive","audio_summary","text_summary","blog","short_video"]` |
| `webhookUrl`   | `string`     | no       | Optional webhook destination (must pass SSRF allowlist)        |
| `metadata`     | `object`     | no       | Free-form metadata, echoed back in webhook + bundle response   |

Valid `bundleItems` values:

| Value             | Maps to (existing)                                      |
| ----------------- | ------------------------------------------------------- |
| `deep_dive`       | `POST /api/jobs/notebooks/from-text` (text → notebook) |
| `audio_summary`   | `POST /api/jobs` (audio generation)                    |
| `text_summary`    | `POST /api/jobs/notebooks/from-text` (text summary)    |
| `blog`            | Template T3 (blog, M09)                                |
| `short_video`     | Template T4 (short video, M09)                         |

**Response (201):**

```json
{
  "bundleId": "bnd_a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  "status": "created",
  "items": [
    { "type": "deep_dive",     "status": "pending", "jobId": "j_xxxx" },
    { "type": "audio_summary", "status": "pending", "jobId": "j_yyyy" },
    { "type": "text_summary",  "status": "pending", "jobId": "j_zzzz" },
    { "type": "blog",          "status": "pending", "jobId": "j_wwww" },
    { "type": "short_video",   "status": "pending", "jobId": "j_vvvv" }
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
    { "type": "blog",          "status": "completed", "artifactUrl": "..." }
  ],
  "artifactUrls": {
    "audio_summary": "http://<host>:4870/api/jobs/j_yyyy/artifacts/art_123",
    "blog":          "http://<host>:4870/api/jobs/j_wwww/artifacts/art_456"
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

| Field             | Type     | Description                                                     |
| ----------------- | -------- | --------------------------------------------------------------- |
| `freeItems`       | `number` | Number of bundle items the user can access without login       |
| `requiresLogin`   | `boolean`| `true` if additional items require a bot login                   |
| `loginPrompt`     | `string` | User-facing prompt (Persian) shown when the free limit is hit   |
| `botUrl`          | `string` | Deep link to the bot (Telegram or Bale)                         |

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

| Consumer            | Auth model                                                     |
| ------------------- | --------------------------------------------------------------- |
| **Loopback (internal)** | No auth — NLO binds `127.0.0.1` by default; internal services on the same host access it directly |
| **RAG service**       | API token (target, from M00 PRD) **or** IP-whitelist + reverse proxy. The RAG service should authenticate with a scoped API token (`jobs:download`, `meta:read`) created via `POST /api/tokens`. Alternatively, an nginx reverse proxy with `allow <RAG-IP>;` in front of NLO. |
| **Bale / Telegram bots** | Bots do **not** talk to NLO directly. They fetch artifacts via the RAG service, which relays the NLO URLs. The RAG service holds the API token. |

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

| Tool               | Description                                                    |
| ------------------ | --------------------------------------------------------------- |
| `create_job`       | Create a new job (text → notebook / audio)                     |
| `get_job`          | Get job status + metadata                                       |
| `list_jobs`        | List jobs with filters + pagination                             |
| `get_job_result`   | Get the job's result (provenance, summary)                      |
| `get_job_events`   | Get the job's event timeline                                    |
| `get_job_attempts` | Get the job's attempt records (provider calls, failures)        |
| `list_job_artifacts` | List a job's artifacts with metadata + download URLs          |
| `get_artifact`     | Get a single artifact (inline base64 or download URL)           |
| `cancel_job`       | Cancel a running job                                            |
| `requeue_job`      | Requeue a failed job                                            |
| `get_capabilities` | Get the provider capability matrix                              |
| `get_provider_health` | Get provider/proxy runtime status                            |
| `list_templates`   | List content templates (T1–T4) with availability                |

---

## 4.8 Existing endpoints referenced by this contract

| Endpoint                              | Status     | Purpose                                              |
| ------------------------------------- | ---------- | ---------------------------------------------------- |
| `POST /api/jobs`                      | EXISTING   | Create a job from upload (audio/text)               |
| `POST /api/jobs/notebooks/from-text`  | EXISTING   | Create a job from text (text → notebook)            |
| `GET /api/jobs`                       | EXISTING   | List jobs with filters + pagination                 |
| `GET /api/jobs/:id`                   | EXISTING   | Get a single job                                    |
| `GET /api/jobs/:id/artifacts/:artifactId` | EXISTING | Download an artifact (binary stream)              |
| `GET /api/artifacts/:artifactId/download`   | EXISTING | Download an artifact (canonical URL)            |
| `GET /api/v1/templates`               | EXISTING   | List content templates (T1–T4)                      |
| `POST /api/webhooks`                  | EXISTING   | Register a webhook endpoint                         |
| `GET /api/webhooks`                   | EXISTING   | List webhook endpoints                              |
| `POST /api/tokens`                    | EXISTING   | Create an API token                                 |
| `GET /api/tokens`                     | EXISTING   | List API tokens                                     |
| `GET /api/health`                     | EXISTING   | Liveness probe                                      |
| `GET /api/health/ready`               | EXISTING   | Readiness probe                                     |
| `GET /api/capabilities`               | EXISTING   | Provider capability matrix                          |
| `POST /mcp`                           | EXISTING   | MCP JSON-RPC endpoint (13 tools)                    |

### NEW endpoints (Step 3)

| Endpoint                                    | Purpose                                      |
| ------------------------------------------- | -------------------------------------------- |
| `POST /api/v1/bundles`                      | Create a bundle from RAG green-answers       |
| `GET /api/v1/bundles/:bundleId`             | Get bundle status + artifacts + bot-gate     |
| `GET /api/v1/bundles/:bundleId/audio`       | Direct audio URL (302 → artifact)            |
| `GET /api/jobs/:id/artifacts/:artifactId/stream` | HTTP Range streaming for media players |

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
