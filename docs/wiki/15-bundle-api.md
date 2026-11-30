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

| Field      | Type           | Required | Notes                                                            |
| ---------- | -------------- | -------- | ---------------------------------------------------------------- |
| `content`  | `string`       | yes      | min length 1 — the source text / green-answer                    |
| `language` | `string`       | yes      | must match `^[a-z]{2}(-[a-z]{2,4})?$` (e.g. `en`, `fa`, `fa-IR`) |
| `items`    | `string[]`     | no       | subset of the 5 types; default = all 5                           |
| `title`    | `string\|null` | no       | optional prefix for child-job titles (max 200)                   |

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
```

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
  "createdAt": "2026-11-30 06:00:00"
}
```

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

## Webhook notification

The platform emits **per-job** webhooks (`job.created`, `job.running`,
`job.succeeded`, `job.failed`, `job.cancelled`, `job.needs_attention`). There
is no `bundle.completed` event. To know a bundle is done:

1. Register a webhook endpoint (admin) filtered to `["job.succeeded","job.failed"]`.
2. On each `job.succeeded`, match the payload's `jobId` to the `jobId`s in your
   `POST /api/v1/bundles` response / `GET /api/v1/bundles/:id` item list.
3. When all of the bundle's `jobId`s have reported success, the bundle is done —
   then fetch via `/relay` (302) or each item's `downloadUrl`.

Deliveries are HMAC-SHA256 signed (`x-nlo-signature: t=<unix>,v1=…`); verify
the signature before processing.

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

With `NLO_API_AUTH=1` a valid token is **required**; by default (loopback) it
is optional. See [API Authentication](08-api-authentication.md).

## Rate limits / notes

- **Per-token rate limit** applies to every `/api/v1` request (sliding window,
  default 120/min, `NLO_API_RATE_LIMIT_MAX` / `NLO_API_RATE_LIMIT_WINDOW_MS`) →
  `429` when exceeded. A chatty bundle consumer cannot starve the loopback UI
  because it is on top of the global per-IP limit.
- **No per-request `webhookUrl`**: webhook destinations are registered
  globally (admin) and pass the SSRF allowlist.
- **`botGate` metadata is not implemented** — the design doc's freemium-gate
  object is a planned feature; implement gating on the bot side using the
  per-item `status`/`artifacts`.
- **Honesty:** these endpoints are integration-tested with the **mock
  provider**. Real NotebookLM generation (accounts enabled, live egress) is a
  separate, live-verified step.

## Related

- [Audio Streaming & Download](16-audio-streaming.md)
- [API Authentication](08-api-authentication.md)
- [API Guide](09-api-guide.md)
- [Common Errors](11-common-errors.md)
