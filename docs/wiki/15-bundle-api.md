# Bundle API — Content Generation Bundles

## What is a bundle?

A **bundle** is a single API call that turns **one input** (a block of text,
e.g. a RAG green-answer) into **multiple content outputs** at once. Instead of
creating a separate job for each kind of output, you create one bundle and the
server fans it out into one **child job per requested item type**.

- One `POST /api/v1/bundles` → 1 parent bundle + N child jobs.
- Each child job runs through the normal job lifecycle (validate → queue →
  run → succeed/fail) and produces its own artifacts.
- You track everything with a single `bundleId` and poll one status endpoint.

This is the primary entry point for external services (RAG at
`rag.ai.ismc.ir`, Bale/Telegram bots) that need to produce several deliverables
from one answer in one step.

Status: **implemented + integration-tested (mock provider)**. Live
NotebookLM execution is not covered by the test suite.

## The 5 item types

| Item type       | What it generates                           | Default prompt (from `bundle-prompts.ts`)         |
| --------------- | ------------------------------------------- | ------------------------------------------------- |
| `deep_dive`     | Podcast-style deep-dive conversation        | Two hosts discussing/exploring the topic in depth |
| `audio_summary` | Concise audio summary (3–5 min, 1 narrator) | Clear, informative single-narrator summary        |
| `text_summary`  | Comprehensive text summary                  | Key points, structure, conclusions                |
| `blog_post`     | SEO-friendly blog post                      | Title, intro, body sections, conclusion           |
| `short_video`   | Short video script (60–90 s)                | Hook, key points, call-to-action; energetic       |

If you omit `items`, **all 5** are generated.

### Language-only short video

`short_video` is **language-only by design**: you pass only `language` (and the
shared `content`); the server supplies the deterministic prompt. There is no
way to override the short-video prompt via the API — keep the request minimal.

## Create a bundle

`POST /api/v1/bundles`

| Field        | Type           | Required | Notes                                                            |
| ------------ | -------------- | -------- | ---------------------------------------------------------------- |
| `content`    | `string`       | yes      | min length 1 — the source text / green-answer                    |
| `language`   | `string`       | yes      | must match `^[a-z]{2}(-[a-z]{2,4})?$` (e.g. `en`, `fa`, `fa-IR`) |
| `items`      | `string[]`     | no       | subset of the 5 types; default = all 5                           |
| `title`      | `string\|null` | no       | optional prefix for child-job titles (max 200)                   |
| `rag`        | `object`       | no       | optional RAG provenance metadata (see below)                     |
| `botGate`    | `object`       | no       | optional bot-gate metadata (see below)                           |
| `webhookUrl` | `string\|null` | no       | optional per-request webhook URL (max 2048, valid URL)           |

```bash
# All 5 items (default)
curl -X POST http://<host>/api/v1/bundles \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"content":"RAG retrieves and grounds answers in external documents.","language":"en"}'

# A subset with a title
curl -X POST http://<host>/api/v1/bundles \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"content":"What is RAG?","language":"fa","items":["deep_dive","text_summary"],"title":"RAG 101"}'

# With RAG provenance + bot-gate metadata
curl -X POST http://<host>/api/v1/bundles \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{
    "content":"RAG retrieves and grounds answers in external documents.",
    "language":"en",
    "items":["deep_dive","audio_summary"],
    "rag":{
      "source":"rag.ai.ismc.ir",
      "query":"What is RAG?",
      "answer":"RAG combines retrieval with generation…",
      "citations":["doc-42","doc-17"]
    },
    "botGate":{
      "bot":"@ismc_rag_bot",
      "freeItems":2,
      "requiresLogin":true,
      "loginPrompt":"Log in to unlock all content types",
      "botUrl":"https://t.me/ismc_rag_bot"
    },
    "webhookUrl":"https://rag.ai.ismc.ir/webhooks/nlo"
  }'
```

### Optional metadata fields

**`rag`** — provenance metadata from the calling RAG service. Accepts a
**superset** of fields (Step 7): both the owner's shape and the existing
Step-5 shape are accepted simultaneously. Each sub-field is optional; fields
are stored as-given and returned verbatim.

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

> `query` is treated as an alias of `question` and `answer` as related to
> `greenAnswers`, but the server does **not** force one onto the other — each
> field is stored verbatim in the `metadata` JSON column and returned verbatim
> in `GET /api/v1/bundles/:id`.

**`botGate`** — freemium-gate metadata for the downstream bot:

| Sub-field       | Type      | Max | Notes                            |
| --------------- | --------- | --- | -------------------------------- |
| `bot`           | `string`  | 64  | bot identifier (e.g. `@my_bot`)  |
| `freeItems`     | `number`  | 100 | how many items are free          |
| `requiresLogin` | `boolean` | —   | whether the bot requires login   |
| `loginPrompt`   | `string`  | 500 | prompt shown to logged-out users |
| `botUrl`        | `string`  | 500 | bot deep-link URL                |

**`webhookUrl`** — a per-request webhook destination URL (max 2048). Stored
in the bundle's `metadata` JSON and included in the `bundle.completed`
payload. The global admin-registered webhook endpoints remain the primary
delivery mechanism; this field is informational for the caller.

All metadata is persisted as a JSON string in the `bundles.metadata` column
(migration `0010_bundles_metadata.sql`) and returned verbatim in
`GET /api/v1/bundles/:id` under the `metadata` field.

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

Keep the `bundleId` and each item's `jobId` — you need the `jobId`s to
correlate webhook events and to address the `/stream` endpoint directly.

## Poll status

`GET /api/v1/bundles/:id`

```bash
curl http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90 \
  -H "Authorization: Bearer <token>"
```

**Response (200):**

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
  "metadata": {
    "rag": {
      "source": "rag.ai.ismc.ir",
      "query": "What is RAG?"
    },
    "botGate": {
      "bot": "@ismc_rag_bot",
      "freeItems": 2
    },
    "webhookUrl": "https://rag.ai.ismc.ir/webhooks/nlo"
  },
  "createdAt": "2026-11-30 06:00:00"
}
```

The `metadata` field is **omitted** when no metadata was provided at creation
time (the `bundles.metadata` column is `NULL`).

- Per-item `status`: `queued` → `processing` → `completed` / `failed`.
- `artifacts` appears on an item **only after its job is `SUCCEEDED`**.
- Aggregate bundle `status`: `created`, `processing`, `completed` (all done),
  `partial` (some failed, none in flight), `failed` (all failed).
- `completedAt` is present once the bundle reaches a terminal aggregate state.

Poll until `status` is `completed`/`partial`/`failed`, or key off the
`job.succeeded` webhook (see below).

## Download audio (302 redirect pattern)

There are two stable URLs that resolve to the bundle's audio via a **`302`
redirect** to the canonical artifact download URL.

**Primary audio (the `deep_dive` item):**

```bash
curl -L -o podcast.mp3 \
  http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90/audio \
  -H "Authorization: Bearer <token>"
```

**Any item by type (the relay — this is what Bale/Telegram fetch):**

```bash
curl -L -o podcast.mp3 \
  "http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90/relay?type=deep_dive" \
  -H "Authorization: Bearer <token>"
```

Behavior:

- **`202 {"status":"processing"}`** — the item's job has not finished yet. Keep polling / retrying.
- **`302 Found`** — `Location: /api/v1/artifacts/<artifactId>/download`. Follow it (`curl -L`) to get the bytes.
- **`404`** — bundle unknown, no item of that type, or no artifact produced.
- **`400`** (relay only) — missing/invalid `type`.

For `deep_dive`/`audio_summary` the server picks an **audio** artifact
(MP3 preferred); for the text types it picks the first artifact.

> Bots should not hit NLO directly — the RAG service relays these URLs. The
> RAG service holds the API token.

#### Public relay mode (`?public=1`)

When `NLO_RELAY_BASE_URL` is configured (the public-facing base URL for the
relay), appending `&public=1` to the relay URL returns a **`200` JSON**
payload instead of a `302` redirect:

```bash
curl "http://<host>/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90/relay?type=deep_dive&public=1" \
  -H "Authorization: Bearer <token>"
```

**Response (200):**

```json
{
  "url": "https://relay.example.com/api/v1/artifacts/art_1234/download",
  "sizeBytes": 14515,
  "sha256": "abcdef…"
}
```

- `url` — the **absolute** artifact download URL (constructed from
  `NLO_RELAY_BASE_URL` + the canonical download path), suitable for passing
  to a bot or external consumer that cannot follow server-side 302 redirects.
- `sizeBytes` / `sha256` — artifact metadata for display and integrity
  verification.

If `NLO_RELAY_BASE_URL` is **not** set, `?public=1` is ignored and the
endpoint falls through to the normal `302` behavior.

> **`X-Relay-Host` header:** when `NLO_RELAY_BASE_URL` is configured, the
> `/stream` endpoint also emits an `x-relay-host` response header carrying the
> relay base URL, so streaming clients can discover the public relay origin
> without a second round-trip.

## Webhook notification

The platform emits **per-job** webhooks (`job.created`, `job.running`,
`job.succeeded`, `job.failed`, `job.cancelled`, `job.needs_attention`) **and**
a **`bundle.completed`** event dispatched once when **all** bundle items have
reached a terminal state.

### Per-job webhooks (unchanged)

1. Register a webhook endpoint (admin) filtered to `["job.succeeded","job.failed"]`.
2. On each `job.succeeded`, match the payload's `jobId` to the `jobId`s in your
   `POST /api/v1/bundles` response / `GET /api/v1/bundles/:id` item list.
3. When all of the bundle's `jobId`s have reported success, the bundle is done —
   then fetch via `/relay` (302) or each item's `downloadUrl`.

### `bundle.completed` webhook (Step 5)

When the **last** child job of a bundle reaches a terminal state
(`SUCCEEDED` / `FAILED` / `CANCELLED` / `NEEDS_ATTENTION`), the platform
publishes a **`bundle.completed`** event to all webhook endpoints that
subscribe to it.

**Payload:**

```json
{
  "event": "bundle.completed",
  "bundleId": "b_a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "status": "completed",
  "language": "en",
  "title": "RAG 101",
  "metadata": {
    "rag": { "source": "rag.ai.ismc.ir", "query": "What is RAG?" },
    "botGate": { "bot": "@ismc_rag_bot", "freeItems": 2 },
    "webhookUrl": "https://rag.ai.ismc.ir/webhooks/nlo"
  },
  "items": [
    { "itemId": "bi_a1b2...", "type": "deep_dive", "jobId": "j_a1b2...", "status": "SUCCEEDED" },
    { "itemId": "bi_c3d4...", "type": "audio_summary", "jobId": "j_c3d4...", "status": "SUCCEEDED" }
  ],
  "completedAt": "2026-11-30T06:05:00.000Z"
}
```

- `status` — aggregate: `completed` (all succeeded), `partial` (some
  succeeded, some failed), `failed` (all failed).
- `metadata` — the bundle's stored metadata JSON (`rag`, `botGate`,
  `webhookUrl`), or `null` if none was provided.
- `items` — per-item terminal status.

**To receive it:** register a webhook endpoint (admin) with
`events` including `"bundle.completed"`. The event is dispatched **once**
per bundle (idempotent — the terminal-state check gates re-emission).

Deliveries are HMAC-SHA256 signed (`x-nlo-signature: t=<unix>,v1=…`); verify
the signature before processing.

## Default prompts (public endpoint)

`GET /api/v1/bundle-prompts?language=<lang>`

Returns the **deterministic default prompts** for all 5 item types, rendered
for the requested language. This endpoint is **exempt from auth** (no token
required) so that external services and documentation tools can preview the
prompts without credentials.

```bash
curl "http://<host>/api/v1/bundle-prompts?language=fa"
```

**Response (200):**

```json
{
  "language": "fa",
  "prompts": [
    { "type": "deep_dive", "description": "Podcast-style deep-dive conversation", "prompt": "…" },
    { "type": "audio_summary", "description": "Concise audio summary", "prompt": "…" },
    { "type": "text_summary", "description": "Comprehensive text summary", "prompt": "…" },
    { "type": "blog_post", "description": "SEO-friendly blog post", "prompt": "…" },
    { "type": "short_video", "description": "Short video script", "prompt": "…" }
  ]
}
```

- `language` — the language code used for rendering (defaults to `fa`).
- `prompts` — one entry per item type, with the prompt template with the
  `[content]` placeholder intact (the server substitutes the actual content
  at job creation time).

Scope: `meta:read` (exempt — no token required).

## Error handling

All errors use the consistent envelope:

```json
{ "error": { "code": "validation_error", "message": "invalid language code" } }
```

| HTTP | `code`             | Meaning                                           |
| ---- | ------------------ | ------------------------------------------------- |
| 400  | `validation_error` | bad body, invalid language, bad/missing `type`    |
| 401  | `unauthorized`     | token required (enforced mode) or invalid/revoked |
| 403  | `forbidden`        | missing scope / artifact owned by another token   |
| 404  | `not_found`        | unknown bundle / job / artifact                   |
| 429  | `rate_limited`     | per-token rate limit exceeded                     |

## Auth

All bundle routes are on the **versioned `/api/v1`** surface and use Bearer API
tokens:

- `POST /api/v1/bundles` → scope `jobs:write`
- `GET /api/v1/bundles/:id`, `/audio`, `/relay` → scope `jobs:read`
- `GET /api/v1/bundle-prompts` → scope `meta:read` (**exempt** — no token
  required)

With `NLO_API_AUTH=1` a valid token is **required**; by default (loopback) it
is optional. See [API Authentication](08-api-authentication.md).

## Rate limits / notes

- **Per-token rate limit** applies to every `/api/v1` request (sliding window,
  default 120/min, `NLO_API_RATE_LIMIT_MAX` / `NLO_API_RATE_LIMIT_WINDOW_MS`) →
  `429` when exceeded. A chatty bundle consumer cannot starve the loopback UI
  because it is on top of the global per-IP limit.
- **`bundle.completed` webhook** is dispatched once per bundle when all items
  reach terminal state. Register a webhook endpoint with
  `events: ["bundle.completed"]` to receive it.
- **`?public=1` relay mode** requires `NLO_RELAY_BASE_URL` to be set; without
  it the parameter is ignored and the normal 302 behavior applies.
- **Honesty:** these endpoints are integration-tested with the **mock
  provider**. Real NotebookLM generation (accounts enabled, live egress) is a
  separate, live-verified step.

## Related

- [Audio Streaming & Download](16-audio-streaming.md)
- [API Authentication](08-api-authentication.md)
- [API Guide](09-api-guide.md)
- [Common Errors](11-common-errors.md)
