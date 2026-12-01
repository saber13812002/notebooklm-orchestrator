# NLO — RAG + Bale/Telegram Integration (Turnkey)

Status: **implemented + unit/integration/E2E tested (mock provider)**. The Bundle
API, webhook model, relay, and Range streaming described here are grounded in the
implemented code:

- [`apps/server/src/api/routes/bundles.ts`](../../apps/server/src/api/routes/bundles.ts)
- [`apps/server/src/webhooks/dispatcher.ts`](../../apps/server/src/webhooks/dispatcher.ts)
- [`apps/server/src/api/v1.ts`](../../apps/server/src/api/v1.ts) (auth/scope map)

> **Authoritative contract.** This guide is a _turnkey wiring_ document. The full
> implementation detail — request/response shapes, scopes, error envelope, and
> verification level — is in
> [`docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`](EXTERNAL_SERVICE_CONTRACT.md).
> **See §I.7–§I.12** for the canonical spec; where this guide and that document
> could differ, the contract wins. This guide is consistent with it by design.

---

## Overview + architecture

The RAG service at `rag.ai.ismc.ir` turns a verified green-answer into a bundle of
generated content (audio + text + blog + short). NLO generates each item as a
child job, notifies RAG via a signed webhook (or RAG polls), and RAG surfaces the
results to the user. The Bale/Telegram bots deliver the files to end users; they
**never** talk to NLO directly — RAG holds the NLO API token and relays the
artifacts.

```
  RAG Service (rag.ai.ismc.ir)                        Bale / Telegram Bots
  ┌────────────────────────────┐                       ┌────────────────────────┐
  │ 1. POST /api/v1/bundles    │                       │ sendAudio / file send  │
  │    (content, fa, 5 items,  │                       │   to the end user      │
  │     rag{…}, botGate{…})    │                       └──────────▲─────────────┘
  │                            │                                  │
  │ 2. NLO fans out 5 child    │                                  │
  │    jobs (deep_dive, audio, │                                  │
  │    text, blog, short)      │                                  │
  │                            │                                  │
  │ 3. Webhook bundle.completed│                                  │
  │    (HMAC-signed)  OR       │                                  │
  │    poll GET /bundles/:id   │                                  │
  │                            │                                  │
  │ 4. Surface to user:        │                                  │
  │    • NLO tab =             │                                  │
  │      rag.notebookPublicUrl │                                  │
  │    • publish blog_post +   │                                  │
  │      text_summary outputs  │                                  │
  │    • Radio tab = audio     │                                  │
  │      items (deep_dive /    │                                  │
  │      audio_summary) linked │                                  │
  │      to Q&A + userId       │                                  │
  │                            │                                  │
  │ 5. botGate: if requested   │                                  │
  │    items > freeItems(3) →  │                                  │
  │    require bot login first │                                  │
  │                            │                                  │
  │ 6. File delivery:          │                                  │
  │    GET /bundles/:id/relay  │                                  │
  │      ?type=&public=1 →     │                                  │
  │      {url,sizeBytes,sha256}│                                  │
  │    OR Range-stream the     │                                  │
  │      artifact (200/206)    │──────────────────────────────────┘
  └────────────────────────────┘
        │
        ▼
  NLO Bundle API  (127.0.0.1:4870, behind nginx reverse proxy for external access)
```

**Key invariants** (same as the contract):

- All consumers talk **only** to `/api/*`. Bots fetch through RAG, never NLO.
- Long operations are **asynchronous**: create → trackable `b_…` id → webhook or
  poll to a terminal status.
- NLO is **loopback-only by default**; external access requires an authenticated
  reverse proxy (see [`deploy/nginx/`](../../deploy/nginx/README.md)).

---

## Step 1 — Token bootstrap

One-time: bootstrap the very first admin token offline on the host, then create a
scoped token for the RAG service.

```bash
# 1a. Bootstrap the first admin token (one-time, offline on the NLO host):
npm run bootstrap:admin --workspace @nlo/server
#     → prints a plaintext admin token (nlo_admin_<hex>). Store it now; it is
#       shown only once.

# 1b. Create a scoped token for the RAG service (requires the admin token):
curl -X POST http://127.0.0.1:4870/api/v1/tokens \
  -H "Authorization: Bearer <admin-token>" \
  -H 'Content-Type: application/json' \
  -d '{"name":"rag-service","scopes":["jobs:write","jobs:read","jobs:download"]}'
```

Response (`201`):

```json
{
  "token": {
    "id": "tok_…",
    "name": "rag-service",
    "scopes": ["jobs:write", "jobs:read", "jobs:download"],
    "enabled": true,
    "createdAt": "…"
  },
  "plaintext": "nlo_rag-service_<64hex>",
  "note": "Store the plaintext now: it is shown only once and cannot be read back."
}
```

- **Plaintext token is returned exactly once** (`plaintext`). Store it in RAG's
  secret store; it can never be read back.
- Token format: `nlo_<name-slug>_<64hex>`.
- The three scopes cover every bundle/relay/stream call the RAG service makes:
  `jobs:write` (create bundle), `jobs:read` (status/relay/audio), `jobs:download`
  (Range streaming). `admin` implies all.

Use it on every subsequent call:

```
Authorization: Bearer nlo_rag-service_<64hex>
```

---

## Step 2 — Webhook registration

Register RAG's receiver **once** (admin token) so it is notified of job results
and bundle completion.

```bash
curl -X POST http://127.0.0.1:4870/api/v1/webhooks \
  -H "Authorization: Bearer <admin-token>" \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "rag-nlo",
    "url": "https://rag.ai.ismc.ir/hooks/nlo",
    "events": ["job.succeeded", "job.failed", "bundle.completed"],
    "secret": "rag-nlo-webhook-secret-min-16-chars"
  }'
```

Response (`201`) returns the **`secret` exactly once** (shown again here because
you supplied it; if you omit `secret`, NLO generates one and returns it once):

```json
{
  "id": "whk_…",
  "name": "rag-nlo",
  "url": "https://rag.ai.ismc.ir/hooks/nlo",
  "hasSecret": true,
  "events": ["job.succeeded", "job.failed", "bundle.completed"],
  "enabled": true,
  "secret": "rag-nlo-webhook-secret-min-16-chars"
}
```

> **`bundle.completed` and the event filter.** The `POST /webhooks` body validates
> `events` against the job-lifecycle enum
> (`job.created`, `job.running`, `job.succeeded`, `job.failed`, `job.cancelled`,
> `job.needs_attention`). `bundle.completed` is **not** in that enum, so pass the
> three job events above and rely on **no event filter** (or `[]`) for
> `bundle.completed` deliveries, which are matched separately by the dispatcher.
> The simplest, always-correct registration is to omit `events` (receive all
> events) — RAG then just ignores any event it does not handle.

### SSRF allowlist (fail-closed)

Webhook destinations are checked against a fail-closed SSRF allowlist. The RAG
receiver must be allowlisted **before** it can receive deliveries:

- **Production:** add the RAG host to `NLO_WEBHOOK_ALLOWLIST` (comma-separated
  `host[:port]` entries):
  ```
  NLO_WEBHOOK_ALLOWLIST=rag.ai.ismc.ir
  ```
- **Local / dev:** allow loopback targets (test receivers):
  ```
  NLO_WEBHOOK_ALLOW_LOOPBACK=true
  ```
- Private targets additionally need an `allowPrivate` entry; a plain public host
  like `rag.ai.ismc.ir` only needs the host on the allowlist.

### HMAC verification (Node.js)

Every delivery is signed with HMAC-SHA256. **RAG must verify the signature before
processing the payload.**

Headers sent on every delivery:

```
x-nlo-signature: t=<unix>,v1=<hex(hmac-sha256(secret, t + "." + rawBody))>
x-nlo-event: <job.succeeded | job.failed | bundle.completed | …>
x-nlo-delivery-id: <delivery id>
x-nlo-timestamp: <unix>
```

```js
// RAG webhook receiver (Node.js). Verify before trusting the payload.
import crypto from "node:crypto";

const WEBHOOK_SECRET = process.env.NLO_WEBHOOK_SECRET; // the secret from Step 2
const MAX_AGE_SECONDS = 300; // reject if timestamp older than 5 minutes

function verifyNloSignature(rawBody, signatureHeader) {
  const m = signatureHeader.match(/t=(\d+),v1=([0-9a-f]+)/i);
  if (!m) throw new Error("missing or malformed x-nlo-signature");
  const t = parseInt(m[1], 10);
  const v1 = m[2];

  // Replay protection: reject stale timestamps.
  const now = Math.floor(Date.now() / 1000);
  if (now - t > MAX_AGE_SECONDS) throw new Error("timestamp older than 5 min (replay?)");

  // Recompute: hmac-sha256(secret, t + "." + rawBody). rawBody is the EXACT
  // bytes received (the dispatcher re-sends byte-identical bodies on retry).
  const expected = crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(`${t}.${rawBody}`)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(v1);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error("HMAC mismatch");
  }
  return true; // signature valid — process the payload
}
```

In a Fastify/Express handler, read the **raw** body (not the parsed object) and
pass it to `verifyNloSignature` before `JSON.parse`.

---

## Step 3 — End-to-end RAG → NLO → Bot flow

### 3a. RAG creates the bundle — `POST /api/v1/bundles`

Complete, realistic body (Persian sample). All five items are requested; `rag`
carries provenance; `botGate` carries the freemium-gate policy.

```bash
curl -X POST http://127.0.0.1:4870/api/v1/bundles \
  -H "Authorization: Bearer <rag-service-token>" \
  -H 'Content-Type: application/json' \
  -d '{
    "content": "رگر (RAG) روشی برای پاسخ‌دهی به سؤالات با استفاده از اسناد خارجی است که در زمان اجرا بازیابی می‌شوند. برخلاف fine-tuning که وزن‌های مدل را تغییر می‌دهد، رگر به مدل اجازه می‌دهد بر اساس اسناد به‌روز پاسخ بدهد و ارجاع‌دهی داشته باشد.",
    "language": "fa",
    "title": "RAG در مقابل fine-tuning",
    "items": ["deep_dive", "audio_summary", "text_summary", "blog_post", "short_video"],
    "rag": {
      "source": "rag.ai.ismc.ir",
      "query": "تفاوت RAG و fine-tuning چیست؟",
      "answer": "رگر اسناد را در زمان اجرا بازیابی می‌کند و پاسخ را به آن‌ها نسبت می‌دهد؛ fine-tuning وزن‌های مدل را برای یک دامنه خاص تغییر می‌دهد.",
      "citations": ["doc-7f3a", "doc-9c11"],
      "question": "تفاوت RAG و fine-tuning چیست؟",
      "greenAnswers": ["رگر بازیابی و نسبت‌دهی به اسناد خارجی را انجام می‌دهد.", "fine-tuning مدل را برای یک دامنه تطبیق می‌دهد."],
      "userId": "u-1042",
      "notebookPublicUrl": "https://notebooklm.google.com/notebook/abc123",
      "radioTab": { "channel": "ایس‌ام‌سی", "program": "پادکست هفتگی", "linked": true }
    },
    "botGate": {
      "bot": "telegram",
      "freeItems": 3,
      "requiresLogin": true,
      "loginPrompt": "برای دریافت مابقی محتوا، ربات تلگرام/بله را استارت کنید و وارد شوید.",
      "botUrl": "https://t.me/nlo_rag_bot"
    },
    "webhookUrl": "https://rag.ai.ismc.ir/hooks/nlo"
  }'
```

Response (`201`):

```json
{
  "bundleId": "b_a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "status": "created",
  "items": [
    {
      "itemId": "bi_a1b2c3d4e5f60718",
      "type": "deep_dive",
      "jobId": "j_a1b2…",
      "status": "queued"
    },
    {
      "itemId": "bi_b2c3d4e5f6071829",
      "type": "audio_summary",
      "jobId": "j_b2c3…",
      "status": "queued"
    },
    {
      "itemId": "bi_c3d4e5f60718293a",
      "type": "text_summary",
      "jobId": "j_c3d4…",
      "status": "queued"
    },
    {
      "itemId": "bi_d4e5f60718293a4b",
      "type": "blog_post",
      "jobId": "j_d4e5…",
      "status": "queued"
    },
    {
      "itemId": "bi_e5f60718293a4b5c",
      "type": "short_video",
      "jobId": "j_e5f6…",
      "status": "queued"
    }
  ],
  "createdAt": "2026-12-01 17:40:00"
}
```

Field notes (zod-validated):

- `content` (required, min 1) and `language` (required, `^[a-z]{2}(-[a-z]{2,4})?$`)
  are the only required fields.
- `items` defaults to all five when omitted. Valid values: `deep_dive`,
  `audio_summary`, `text_summary`, `blog_post`, `short_video`.
- `rag` is a superset: both the owner shape (`source`/`query`/`answer`/`citations`)
  and the existing shape (`question`/`greenAnswers`/`userId`/`notebookPublicUrl`/
  `radioTab`) are accepted simultaneously and stored verbatim.
- `botGate` fields: `bot` (≤64), `freeItems` (int 0–100), `requiresLogin` (bool),
  `loginPrompt` (≤500), `botUrl` (≤500).
- `webhookUrl` (≤2048) is **informational** — stored in the bundle `metadata`;
  actual delivery goes to the admin-registered webhook endpoints (Step 2).

### 3b. On `bundle.completed` (HMAC-verified) — or poll

RAG is notified by the `bundle.completed` webhook **once**, when the last child
job reaches a terminal state. Alternatively, poll until the aggregate status is
terminal.

**`bundle.completed` payload** (HMAC-verified per Step 2):

```json
{
  "event": "bundle.completed",
  "bundleId": "b_a1b2c3d4e5f60718293a4b5c6d7e8f90",
  "status": "completed",
  "items": [
    { "itemId": "bi_a1b2…", "type": "deep_dive", "jobId": "j_a1b2…", "status": "SUCCEEDED" },
    { "itemId": "bi_b2c3…", "type": "audio_summary", "jobId": "j_b2c3…", "status": "SUCCEEDED" },
    { "itemId": "bi_c3d4…", "type": "text_summary", "jobId": "j_c3d4…", "status": "SUCCEEDED" },
    { "itemId": "bi_d4e5…", "type": "blog_post", "jobId": "j_d4e5…", "status": "SUCCEEDED" },
    { "itemId": "bi_e5f6…", "type": "short_video", "jobId": "j_e5f6…", "status": "SUCCEEDED" }
  ],
  "language": "fa",
  "title": "RAG در مقابل fine-tuning",
  "metadata": {
    "rag": { "…": "…" },
    "botGate": { "…": "…" },
    "webhookUrl": "https://rag.ai.ismc.ir/hooks/nlo"
  },
  "completedAt": "2026-12-01T17:45:00.000Z"
}
```

The `status` is the aggregate: `completed` (all succeeded), `partial` (some
failed, none in flight), `failed` (all failed). The `metadata` object is the
stored JSON — it contains `rag` and `botGate` for RAG to render context.

**Polling alternative** — `GET /api/v1/bundles/:id` until `status` is terminal
(`completed` / `partial` / `failed`):

```bash
curl -s http://127.0.0.1:4870/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90 \
  -H "Authorization: Bearer <rag-service-token>"
```

Per-item `status` is derived from the child job: `completed` (SUCCEEDED),
`failed` (FAILED/CANCELLED/NEEDS_ATTENTION), `processing` (RUNNING/…), else
`queued`. `artifacts` (with `id`, `filename`, `mediaType`, `size`, `sha256`,
`downloadUrl`) is included on an item **only** when its job is `SUCCEEDED`.

#### What RAG surfaces to the user

- **NLO tab** = `metadata.rag.notebookPublicUrl` (the linked Notebook).
- **Publish** the `blog_post` + `text_summary` outputs (via their `downloadUrl`
  or relay, §3d).
- **Radio tab** = the audio items (`deep_dive` / `audio_summary`), each linked to
  the Q&A (`rag.query`/`rag.question`) and `rag.userId` (from `radioTab`
  `channel`/`program`/`linked`).

### 3c. botGate enforcement

`botGate` is stored and relayed by NLO; **NLO does not enforce the gate** — RAG
and the bot do, on the client side.

- If the number of items the user requests **exceeds `freeItems`** (here `3`) and
  `requiresLogin` is `true`, RAG stops short delivery and shows
  `loginPrompt`, linking to `botUrl`.
- The user starts the Bale/Telegram bot and logs in. After login, RAG releases
  the remaining items and the bot delivers the files (§3d).
- NLO stores `botGate` in the bundle `metadata` and echoes it in
  `GET /api/v1/bundles/:id` and the `bundle.completed` payload — RAG reads it
  from there, it is not re-sent per item.

### 3d. File delivery to the user

For each audio item, RAG obtains a public artifact URL (or streams it) and hands
the file/link to the bot, which delivers it.

**Option A — public relay URL** (`?public=1`, requires `NLO_RELAY_BASE_URL` set):

```bash
curl -s "http://127.0.0.1:4870/api/v1/bundles/b_a1b2c3d4e5f60718293a4b5c6d7e8f90/relay?type=deep_dive&public=1" \
  -H "Authorization: Bearer <rag-service-token>"
# 200 {
#   "url": "https://relay.ai.ismc.ir/nlo/relay/b_a1b2…?type=deep_dive",
#   "sizeBytes": 14515,
#   "sha256": "abcdef…"
# }
```

`url` = `<NLO_RELAY_BASE_URL>/nlo/relay/<bundleId>?type=<type>`; `sizeBytes` and
`sha256` let RAG/bots verify the download. Without `NLO_RELAY_BASE_URL`,
`?public=1` is ignored and the call returns a `302` redirect to the artifact
download URL instead.

**Option B — Range streaming** (`200` full / `206` partial). Fetch the artifact
id from `GET /api/v1/bundles/:id` (each succeeded item lists `artifacts[].id`)
and stream it:

```bash
# First 1024 bytes → 206 Partial Content
curl -s -D - -o chunk.bin \
  -H "Authorization: Bearer <rag-service-token>" \
  -H "Range: bytes=0-1023" \
  http://127.0.0.1:4870/api/v1/jobs/j_a1b2…/artifacts/art_1234/stream
# HTTP/1.1 206 Partial Content
# content-type: audio/mpeg
# accept-ranges: bytes
# content-range: bytes 0-1023/14515
# content-length: 1024
# x-relay-host: https://relay.ai.ismc.ir     (present when NLO_RELAY_BASE_URL is set)
```

No `Range` header → `200` full file. Suffix `Range: bytes=-N` → last `N` bytes.
Unsatisfiable → `416`; malformed → `400`.

#### Telegram `sendAudio` (Node.js)

```js
// RAG/bot: send the MP3 to the user once it is downloaded or URL is known.
import crypto from "node:crypto";

async function sendTelegramAudio(botToken, chatId, filePath, title) {
  const form = new FormData();
  form.append("chat_id", chatId);
  form.append("audio", new Blob([await readFile(filePath)], { type: "audio/mpeg" }), "podcast.mp3");
  form.append("title", title);
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendAudio`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) throw new Error(`sendAudio failed: ${res.status} ${await res.text()}`);
  return res.json();
}
```

#### Range-request download (Node.js)

```js
import { createWriteStream } from "node:fs";

// Stream the whole file in chunks via 206 responses (or one 200 if no Range).
async function downloadWithRange(url, dest, token, chunk = 1024 * 1024) {
  let offset = 0;
  let total = null;
  const out = createWriteStream(dest);
  for (;;) {
    const res = await fetch(url, {
      headers: {
        authorization: `Bearer ${token}`,
        range: total === null ? `bytes=${offset}-` : `bytes=${offset}-${offset + chunk - 1}`,
      },
    });
    if (res.status === 416) break; // done (offset === total)
    if (res.status === 200) total = Number(res.headers.get("content-length"));
    else if (res.status === 206) {
      const m = res.headers.get("content-range")?.match(/\/(\d+)/);
      if (m) total = Number(m[1]);
    } else throw new Error(`unexpected ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    out.write(buf);
    offset += buf.length;
    if (total !== null && offset >= total) break;
  }
  out.end();
}
```

#### Bale delivery

Bale has no public `sendAudio`-equivalent Bot API documented in this repo; the
pragmatic path is the same as Telegram — RAG downloads the MP3 (Option A or B),
then the Bale bot sends the file (or a relay `url` link) to the user via the
Bale Bot API file/message call. Keep the NLO token and relay logic in RAG; the
Bale bot only receives the file bytes/link from RAG.

---

## Step 4 — Verification checklist

Verify each step before going live. Commands assume a running NLO (mock or live)
on `BASE_URL` and the RAG token in `$TOKEN`.

| #   | Check                                 | Command / expected                                                                                                                                            |
| --- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Server healthy                        | `curl $BASE/api/health` → `{"ok":true}`; `curl $BASE/api/health/ready` → ready                                                                                |
| 2   | Admin token works                     | `curl $BASE/api/v1/tokens -H "Authorization: Bearer $ADMIN"` → `200` (list)                                                                                   |
| 3   | RAG token created + scoped            | `POST /api/v1/tokens` → `201` with `plaintext`; confirm `scopes` include `jobs:write/read/download`                                                           |
| 4   | RAG token authorized on bundle routes | `GET $BASE/api/v1/bundle-prompts` → `200` (token accepted)                                                                                                    |
| 5   | Webhook registered                    | `POST /api/v1/webhooks` → `201` with `id` (`whk_…`); `GET /api/v1/webhooks/:id` shows `hasSecret:true` and the event filter                                   |
| 6   | SSRF allowlist ok                     | With `NLO_WEBHOOK_ALLOWLIST=rag.ai.ismc.ir` (prod) or `NLO_WEBHOOK_ALLOW_LOOPBACK=true` (local), a test delivery is **not** `ssrf_blocked`                    |
| 7   | Webhook test event + HMAC             | `POST /api/v1/webhooks/:id/test` → `202 {deliveryId}`; receiver logs `x-nlo-signature` that verifies via the Step 2 Node snippet; `x-nlo-event: webhook.test` |
| 8   | Bundle created                        | `POST /api/v1/bundles` → `201` with `bundleId` (`b_…`) and 5 `queued` items                                                                                   |
| 9   | Poll to terminal                      | `GET /api/v1/bundles/:id` until `status` ∈ {`completed`,`partial`,`failed`}                                                                                   |
| 10  | `bundle.completed` received           | receiver got a `bundle.completed` delivery (HMAC valid), `items` all terminal                                                                                 |
| 11  | Relay 200/206                         | `GET /api/v1/bundles/:id/relay?type=deep_dive` → `302` (or `200 {url,sizeBytes,sha256}` with `?public=1` + `NLO_RELAY_BASE_URL`)                              |
| 12  | Range 200/206                         | `GET /api/v1/jobs/:id/artifacts/:aid/stream` no Range → `200`; `Range: bytes=0-1023` → `206` with `content-range`                                             |
| 13  | sha256 match                          | Download the artifact; `sha256sum` (or Node `crypto`) equals `sha256` from the bundle `artifacts` / relay `sha256`                                            |

A runnable end-to-end script covering steps 1, 3, 5, 7, 8, 9, 11, 12, 13 on
loopback is in [`docs/api/examples/bundle-rag-bot.sh`](../api/examples/bundle-rag-bot.sh).

---

## Related documents

- [`docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`](EXTERNAL_SERVICE_CONTRACT.md)
  — authoritative contract (§I.1–§I.12).
- [`docs/api/examples/bundle-rag-bot.sh`](../api/examples/bundle-rag-bot.sh)
  — runnable loopback example (token → webhook → bundle → relay → Range).
- [`docs/api/examples/webhook-acceptance.sh`](../api/examples/webhook-acceptance.sh)
  — full webhook delivery + HMAC acceptance harness.
- [`docs/wiki/15-bundle-api.md`](../wiki/15-bundle-api.md) — customer docs for the
  Bundle API.
- [`deploy/nginx/README.md`](../../deploy/nginx/README.md) — reverse proxy for
  external access.
