# NLO — Engineering & Integration Delivery: Final Assurance Report (Steps 1–4)

**Date:** 2026-11-30
**Branch:** `nlo-integration-delivery` (from `main @ bc6086b`)
**Commits:** `7305cd4` → `28b0692` → `cd0ac7a` → (this commit)
**Baseline:** 666/666 tests at branch base
**Final state:** 692/692 tests passing (159 shared + 503 server + 30 web)

---

## 1. Executive Summary

The NLO Engineering & Integration Delivery is complete across four sequential
steps, executed on branch `nlo-integration-delivery` and **not merged to main**
(owner-gated).

- **Step 1** installed and verified FFmpeg 9.1 (MP3 transcode live-verified
  locally), re-audited the live environment (read-only), and documented the
  M02-C gate.
- **Step 2** produced the production forward-deploy runbook, GitLab mirror
  readiness doc, Wiki.js publication readiness doc, and the external service
  integration contract (RAG + Bale/Telegram) — all design-stage, not executed.
- **Step 3** implemented the Bundle API (one input → N child jobs), HTTP Range
  audio streaming, and default bundle prompts. 1,302 lines added across 10
  files; 26 new tests. Mock-verified.
- **Step 4** (this step) documented the ACTUAL implementation in the external
  contract doc, created two new customer wiki pages (15-bundle-api,
  16-audio-streaming), updated the wiki TOC, fixed a pre-existing lint
  violation and formatting across 14 files, and ran full verification:
  typecheck ✅, lint ✅, format:check ✅, build ✅, tests **692/692** ✅.

**Verification level (honest):** all Step 3 product code is
**implemented + mock-tested**. No live NotebookLM job was executed
(`ALLOW_M02_C_LIVE_JOB = NO`). FFmpeg MP3 transcode was **live-verified
locally** (WAV → MP3, exact `buildFfmpegArgs` argv). The xray proxy crash
still blocks live egress; Google accounts remain disabled (enabled=0,
sessions 14 d old).

---

## 2. Per-Step Breakdown

### Step 1 — FFmpeg + Live Environment Re-Audit (commit `7305cd4`)

| Item              | Detail                                                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FFmpeg installed  | `ffmpeg 9.1-essentials_build-www.gyan.dev` at `C:/Users/s.tabatabaei/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe` (direct download; no winget/choco available) |
| `NLO_FFMPEG_BIN`  | Set in `.env` to the absolute path. `.env.example` already documented it.                                                                                                    |
| MP3 transcode     | **Live-verified**: 2 s WAV (172 KiB) → MP3 (14,515 bytes) using the exact `buildFfmpegArgs` command (`libmp3lame -b:a 56k -ar 44100 -ac 2`).                                 |
| Live env re-audit | Read-only DB: 3 Google accounts, all `enabled=0`, sessions 14 d old. No egress (xray crash). No job consumed.                                                                |
| M02-C gate        | Documented in `docs/reports/NLO-STEP1-FFMPEG-LIVE-AUDIT.md` — owner must enable account + re-verify session before any live job.                                             |
| Tests             | 666/666 still passing (no product code changed in this step).                                                                                                                |

### Step 2 — Deploy Runbook + Integration Contracts (commit `28b0692`)

| Document                                              | Purpose                                                                                                                                                                                   | Status                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `docs/deployment/FORWARD_DEPLOY_RUNBOOK.md` (M08-H)   | Pre-deploy checklist, deploy steps, post-deploy verification, rollback (code + DB), risk assessment                                                                                       | Documented, NOT executed (`ALLOW_M08_H_PROD_DEPLOY = NO`)                |
| `docs/deployment/GITLAB_MIRROR_READY.md` (M08-A)      | Ready-to-run GitLab mirror steps (project, remote, initial push, ongoing mirror, CI)                                                                                                      | Documented, NOT executed (`GITLAB_MIRROR_CONFIG = SKIP`)                 |
| `docs/deployment/WIKIJS_PUBLICATION_READY.md` (M08-E) | Ready-to-run Wiki.js publication (15 source files, cURL + Node batch script, page map)                                                                                                    | Documented, NOT executed (`WIKIJS_CONFIG = SKIP`)                        |
| `docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`      | RAG + Bale/Telegram integration contract: architecture, bundle API design, audio streaming model, bot-gate metadata, auth model, cURL examples, MCP tools, error envelope, security notes | **Design stage** at this commit (implementation section added in Step 4) |

No product code changed in Step 2. 665/666 tests passing (1 pre-existing
Windows libuv flake).

### Step 3 — Bundle API + Audio Streaming + Prompts (commit `cd0ac7a`)

1,302 lines added across 10 files. 26 new tests (20 server + 6 shared).

| File                                             | Lines | Role                                                                                                                                         |
| ------------------------------------------------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/server/src/api/routes/bundles.ts`          | 389   | 5 bundle routes: POST /bundles, GET /bundles/:id, GET /bundles/:id/audio, GET /bundles/:id/relay, GET /jobs/:id/artifacts/:artifactId/stream |
| `apps/server/src/domain/bundles.repo.ts`         | 142   | `BundlesRepo` — SQLite CRUD for bundles + bundle_items                                                                                       |
| `apps/server/src/db/migrations/0009_bundles.sql` | 31    | `bundles` + `bundle_items` tables                                                                                                            |
| `apps/server/test/bundle-api.test.ts`            | 480   | 20 integration tests (mock provider)                                                                                                         |
| `packages/shared/src/bundle-prompts.ts`          | 71    | `BUNDLE_ITEM_TYPES` (5 types) + `getBundlePrompt()`                                                                                          |
| `packages/shared/test/bundle-prompts.test.ts`    | 63    | 6 unit tests                                                                                                                                 |
| `apps/server/src/api/openapi/spec.ts`            | 114   | OpenAPI paths + schemas for bundle routes                                                                                                    |
| `apps/server/src/api/v1.ts`                      | 6     | Scope map: `POST /bundles→jobs:write`, `GET /bundles/*→jobs:read`, stream→`jobs:download`                                                    |
| `apps/server/src/app-context.ts`                 | 5     | `BundlesRepo` wiring                                                                                                                         |
| `packages/shared/src/index.ts`                   | 1     | Re-export `bundle-prompts`                                                                                                                   |

**Key design decisions (actual implementation, vs. Step 2 design):**

| Aspect                  | Step 2 Design                               | Step 3 Actual                                                            |
| ----------------------- | ------------------------------------------- | ------------------------------------------------------------------------ |
| Request body            | `question` + `greenAnswers` + `bundleItems` | `content` (string) + `items?` (enum array) + `title?`                    |
| Per-request webhook     | `webhookUrl` field in request               | **Not implemented** — per-job webhooks only (existing outbox dispatcher) |
| Bot-gate metadata       | `botGate` metadata object in response       | **Not implemented** — no bot-gate field in any bundle response           |
| Bundle completion event | `bundle.completed` webhook event            | **Not implemented** — per-job events only (`job.succeeded`, etc.)        |
| ID schemes              | `bundle_<hex>`, `item_<hex>`                | `b_<hex32>`, `bi_<hex16>` (jobs use existing `j_<hex32>`)                |

### Step 4 — Integration Docs + Verification (this commit)

| File                                             | Action                                                                                                                                                                                                                              |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/integrations/EXTERNAL_SERVICE_CONTRACT.md` | Updated: header status → "implemented", §4.2 marker, appended "## Implementation (Step 3 — 2026-11-30)" section (I.1–I.12) documenting ACTUAL endpoints, schemas, auth, webhooks, error envelope, cURL examples, verification level |
| `docs/wiki/15-bundle-api.md`                     | **Created** — Bundle API customer page (English): what bundles are, 5 item types, create/poll/download, webhooks, errors, auth, rate limits                                                                                         |
| `docs/wiki/16-audio-streaming.md`                | **Created** — Audio Streaming & Download page (English): /stream endpoint, Range support, MP3 transcode, artifact metadata, relay, HTML5/fetch/Python/VLC examples                                                                  |
| `docs/wiki/README.md`                            | Updated TOC: rows 15 and 16 added                                                                                                                                                                                                   |
| `apps/server/test/bundle-api.test.ts`            | **Lint fix**: replaced `scopes as any` with typed `TokenScope[]` (imported from `api-tokens.repo.js`)                                                                                                                               |
| 14 files                                         | **Prettier reformat** (Step 3 product code was never formatted + new docs)                                                                                                                                                          |

---

## 3. Full Verification Results (Step 4)

| Gate                   | Result                | Notes                                                                                |
| ---------------------- | --------------------- | ------------------------------------------------------------------------------------ |
| `npm run typecheck`    | ✅ PASS               | All 3 workspaces (shared, server, web)                                               |
| `npm run lint`         | ✅ PASS               | After fixing `no-explicit-any` in `bundle-api.test.ts:61` (pre-existing from Step 3) |
| `npm run format:check` | ✅ PASS               | After `npx prettier --write` on 14 files                                             |
| `npm run build`        | ✅ PASS               | Vite build (web)                                                                     |
| `npm test`             | ✅ PASS — **692/692** | 159 shared + 503 server + 30 web                                                     |

**Test failure encountered and resolved:**
`e2e-text-to-podcast.test.ts:240` (negative control: expected exit 1, got 3221226505) — this is the documented pre-existing Windows libuv flake.
Confirmed flaky: passed in isolation (2/2) and on full server re-run (503/503).
No code change required. Recorded as a known flake, not a regression.

---

## 4. New API Surface (Step 3, now documented in Step 4)

All routes registered on `/api/v1` (NOT on legacy `/api`). Bearer token auth
required when `NLO_API_AUTH` is enabled.

| Method | Path                                            | Scope           | Status codes                 | Description                                                 |
| ------ | ----------------------------------------------- | --------------- | ---------------------------- | ----------------------------------------------------------- |
| POST   | `/api/v1/bundles`                               | `jobs:write`    | 201, 400, 422                | Create a content generation bundle (1 input → N child jobs) |
| GET    | `/api/v1/bundles/:id`                           | `jobs:read`     | 200, 404                     | Get bundle status + item/job/artifact list                  |
| GET    | `/api/v1/bundles/:id/audio`                     | `jobs:read`     | 202, 302, 404                | 302 redirect to deep_dive audio artifact download           |
| GET    | `/api/v1/bundles/:id/relay?type=`               | `jobs:read`     | 202, 302, 404, 400           | 302 redirect for external service (RAG bot) by item type    |
| GET    | `/api/v1/jobs/:id/artifacts/:artifactId/stream` | `jobs:download` | 200, 206, 416, 400, 403, 404 | Range-capable artifact streaming (audio, text, etc.)        |

**Request schema (POST /bundles):**

```json
{
  "content": "string (required, min 1)",
  "language": "string (required, 2–16 chars)",
  "items": ["deep_dive" | "audio_summary" | "text_summary" | "blog_post" | "short_video"],
  "title": "string (optional, max 200, nullable)"
}
```

**Response (201 POST /bundles):**

```json
{
  "bundleId": "b_<32hex>",
  "status": "created",
  "items": [
    { "itemId": "bi_<16hex>", "type": "deep_dive", "jobId": "j_<32hex>", "status": "queued" }
  ],
  "createdAt": "ISO-8601"
}
```

**Webhook model:** per-job events only (`job.created`, `job.running`,
`job.succeeded`, `job.failed`, `job.cancelled`, `job.needs_attention`) via the
existing outbox dispatcher. No per-bundle completion event. HMAC-SHA256
signing: `x-nlo-signature: t=<unix>,v1=hex(hmac-sha256(secret, t + "." + rawBody))`.

---

## 5. New Data Model (Step 3)

Migration `0009_bundles.sql`:

```sql
CREATE TABLE bundles (
  id            TEXT PRIMARY KEY,          -- b_<32hex>
  status        TEXT NOT NULL DEFAULT 'created',
  content       TEXT NOT NULL,
  language      TEXT NOT NULL,
  title         TEXT,
  created_at    TEXT NOT NULL,
  completed_at  TEXT
);

CREATE TABLE bundle_items (
  id          TEXT PRIMARY KEY,            -- bi_<16hex>
  bundle_id   TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,               -- one of BUNDLE_ITEM_TYPES
  job_id      TEXT NOT NULL,               -- j_<32hex>
  status      TEXT NOT NULL DEFAULT 'queued',
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_bundle_items_bundle ON bundle_items(bundle_id);
```

---

## 6. Integration Readiness (RAG + Bale/Telegram)

| Requirement                        | Status                       | Notes                                                                          |
| ---------------------------------- | ---------------------------- | ------------------------------------------------------------------------------ |
| Create bundle from RAG service     | ✅ Implemented + mock-tested | `POST /api/v1/bundles` with scoped `jobs:write` token                          |
| Poll bundle status                 | ✅ Implemented + mock-tested | `GET /api/v1/bundles/:id`                                                      |
| Download audio (deep_dive)         | ✅ Implemented + mock-tested | 302 → artifact download; Range-capable stream                                  |
| Relay by item type (bot gate)      | ✅ Implemented + mock-tested | `GET /bundles/:id/relay?type=`                                                 |
| Webhook notification on completion | ⚠️ Per-job only              | No `bundle.completed` event; RAG must poll or subscribe to all item job events |
| Bot-gate metadata in response      | ❌ Not implemented           | No `botGate` field; RAG must infer from item type + job status                 |
| Per-request webhook URL            | ❌ Not implemented           | Global webhook endpoints only (admin-managed)                                  |

**Bottom line:** The RAG service can create bundles, poll status, and download
audio via the API. For real-time notification, it must either (a) poll
`GET /bundles/:id` or (b) subscribe to per-job webhook events for each child
job. The bot-gate metadata response format from the Step 2 design was **not
implemented** — this is an honest gap, not a silent omission.

---

## 7. Honest Limitations

1. **LIVE NOT VERIFIED.** All Step 3 product code is mock-tested. No real
   NotebookLM job was executed. The mock provider does not exercise real
   NotebookLM audio generation, real egress, or real Google account sessions.
2. **FFmpeg transcode verified locally only.** MP3 transcode was confirmed on
   this development machine (WAV → MP3, exact `buildFfmpegArgs` argv). It has
   not been verified on the production host (`172.30.0.133`).
3. **xray proxy crash still blocks live egress.** Until the proxy is
   repaired and verified, no live job can complete the audio pipeline.
4. **Google accounts still disabled.** 3 accounts, all `enabled=0`, sessions
   14 d old. M02-C gate remains open: owner must enable an account and
   re-verify the session before any live job.
5. **Bot-gate metadata not implemented.** The Step 2 design specified a
   `botGate` metadata object in bundle responses. The Step 3 implementation
   does not include it. RAG services must infer bot-gate behavior from item
   type + job status.
6. **No per-bundle webhook event.** The Step 2 design specified a
   `bundle.completed` event. The implementation uses per-job events only.
7. **Pre-existing Windows libuv flake.** `e2e-text-to-podcast.test.ts`
   negative control intermittently returns exit code 3221226505 instead of
   1. Not caused by this delivery. Deferred (M05-G).

---

## 8. File Manifest (All 4 Steps)

### Step 1 (`7305cd4`) — 1 file

| File                                          | Action              |
| --------------------------------------------- | ------------------- |
| `docs/reports/NLO-STEP1-FFMPEG-LIVE-AUDIT.md` | Created (268 lines) |

### Step 2 (`28b0692`) — 4 files

| File                                             | Action           |
| ------------------------------------------------ | ---------------- |
| `docs/deployment/FORWARD_DEPLOY_RUNBOOK.md`      | Created          |
| `docs/deployment/GITLAB_MIRROR_READY.md`         | Created          |
| `docs/deployment/WIKIJS_PUBLICATION_READY.md`    | Created          |
| `docs/integrations/EXTERNAL_SERVICE_CONTRACT.md` | Created (design) |

### Step 3 (`cd0ac7a`) — 10 files

| File                                             | Action                |
| ------------------------------------------------ | --------------------- |
| `apps/server/src/api/routes/bundles.ts`          | Created (389 lines)   |
| `apps/server/src/domain/bundles.repo.ts`         | Created (142 lines)   |
| `apps/server/src/db/migrations/0009_bundles.sql` | Created (31 lines)    |
| `apps/server/test/bundle-api.test.ts`            | Created (480 lines)   |
| `packages/shared/src/bundle-prompts.ts`          | Created (71 lines)    |
| `packages/shared/test/bundle-prompts.test.ts`    | Created (63 lines)    |
| `apps/server/src/api/openapi/spec.ts`            | Modified (+114 lines) |
| `apps/server/src/api/v1.ts`                      | Modified (+6 lines)   |
| `apps/server/src/app-context.ts`                 | Modified (+5 lines)   |
| `packages/shared/src/index.ts`                   | Modified (+1 line)    |

### Step 4 (this commit) — 16 files

| File                                             | Action                                              |
| ------------------------------------------------ | --------------------------------------------------- |
| `docs/integrations/EXTERNAL_SERVICE_CONTRACT.md` | Modified (header + Implementation section I.1–I.12) |
| `docs/wiki/15-bundle-api.md`                     | **Created**                                         |
| `docs/wiki/16-audio-streaming.md`                | **Created**                                         |
| `docs/wiki/README.md`                            | Modified (TOC rows 15, 16)                          |
| `docs/reports/NLO-INTEGRATION-DELIVERY-FINAL.md` | **Created** (this file)                             |
| `CHANGELOG.md`                                   | Modified (Step 4 entry)                             |
| `docs/reports/NLO-MASTER-EXECUTION-STATUS.md`    | Modified (integration delivery row)                 |
| `apps/server/test/bundle-api.test.ts`            | Modified (lint fix: `TokenScope` type)              |
| `apps/server/src/api/openapi/spec.ts`            | Reformatted (prettier)                              |
| `apps/server/src/api/routes/bundles.ts`          | Reformatted (prettier)                              |
| `apps/server/src/domain/bundles.repo.ts`         | Reformatted (prettier)                              |
| `docs/deployment/FORWARD_DEPLOY_RUNBOOK.md`      | Reformatted (prettier)                              |
| `docs/deployment/GITLAB_MIRROR_READY.md`         | Reformatted (prettier)                              |
| `docs/deployment/WIKIJS_PUBLICATION_READY.md`    | Reformatted (prettier)                              |
| `docs/reports/NLO-STEP1-FFMPEG-LIVE-AUDIT.md`    | Reformatted (prettier)                              |
| `packages/shared/src/bundle-prompts.ts`          | Reformatted (prettier)                              |
| `packages/shared/test/bundle-prompts.test.ts`    | Reformatted (prettier)                              |

---

## 9. Commit Log (all 4 commits on `nlo-integration-delivery`)

| #   | SHA       | Message                                                                      |
| --- | --------- | ---------------------------------------------------------------------------- |
| 1   | `7305cd4` | `Step 1: FFmpeg setup + live env re-audit + M02-C gate documentation`        |
| 2   | `28b0692` | `Step 2: Production deploy runbook + external service integration contracts` |
| 3   | `cd0ac7a` | `feat(step3): Bundle API, audio streaming, and default prompts (3a+3b+3c)`   |
| 4   | _(this)_  | `feat(step4): Integration docs, full verification, final assurance report`   |

Base: `main @ bc6086b`
Branch is **4 commits ahead of main**, not merged, pushed to origin.

---

## 10. Verification Level Summary (honest)

| Component                 | Level                     | Evidence                                                            |
| ------------------------- | ------------------------- | ------------------------------------------------------------------- |
| Bundle API (5 routes)     | implemented + mock-tested | 20 integration tests (`bundle-api.test.ts`)                         |
| Bundle prompts (5 types)  | implemented + mock-tested | 6 unit tests (`bundle-prompts.test.ts`)                             |
| Audio streaming (Range)   | implemented + mock-tested | Integration tests in `bundle-api.test.ts`                           |
| MP3 transcode (FFmpeg)    | **live-verified locally** | Step 1: WAV → MP3 (14,515 bytes), exact `buildFfmpegArgs` argv      |
| Live NotebookLM execution | **NOT verified**          | `ALLOW_M02_C_LIVE_JOB = NO`; accounts disabled; xray egress blocked |
| Production deployment     | **NOT executed**          | `ALLOW_M08_H_PROD_DEPLOY = NO`                                      |
| GitLab mirror             | **NOT executed**          | `GITLAB_MIRROR_CONFIG = SKIP`                                       |
| Wiki.js publication       | **NOT executed**          | `WIKIJS_CONFIG = SKIP`                                              |
