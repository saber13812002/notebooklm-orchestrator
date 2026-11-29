# NLO-M02 — Live Acceptance Prep (M02-A/B/C/D)

**Mission:** M02 (Wave 2). Date: 2026-11-29. Branch: `m02-live-acceptance` (from `main @ 657260f`).
**Context:** Built directly on M01 re-verification (`bf2968f`, branch `m01-live-env` — unmerged into `main`; its report is carried into this branch at `docs/reports/NLO-M01-LIVE-ENV.md` and cited as evidence).
**Authorization:** Owner granted permission for **at most 1 real live job** (M02-C). No production changes, no merge to main, no push.
**Verdict: M02-C BLOCKED** — prerequisites (account enablement + fresh session verification with Google egress) are not met on this workstation. See §4 for the exact unblock steps.

---

## 1. M02-A — Live Readiness Check

Each item re-verified against `data/nlo.sqlite` (read-only, `node:sqlite`) and on-disk checks at 2026-11-29 20:34 UTC.

| #   | Item                     | State        | Evidence                                                                                                                                                                                                                                                                                |
| --- | ------------------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Python venv              | ✅ READY     | `data/venv/Scripts/python.exe --version` → `Python 3.13.15`; `notebooklm-py 0.8.5`, `playwright 1.64.0` (M01 §2.1, re-confirmed venv present + same version this run)                                                                                                                   |
| 2   | FFmpeg                   | ⬜ NOT READY | `where ffmpeg` → not found; `NLO_FFMPEG_BIN` not set in `.env`. **Affects MP3 output only** — WAV is canonical (podcast artifact is always the WAV; MP3 transcode is best-effort, `job-runner.ts:1021-1028` records `transcode.status: "not_configured"` and is non-fatal)              |
| 3   | Worker (ping)            | ✅ READY     | M01 §2.3: `{"id": "test-1", "ok": true, "result": {"version": "0.8.5", "playwright": true}}`; worker script `apps/server/src/providers/python-worker/nbl_worker.py` present; `NLO_PYTHON_BIN` set in `.env`                                                                             |
| 4   | Accounts (enabled)       | ❌ NOT READY | `data/nlo.sqlite` `accounts` (read 2026-11-29 20:34 UTC): all 3 rows `enabled = 0` — `acc_f95b0872c0d344cc` (default, ACTIVE), `acc_315776aeb5b74e33` (AUTH_REQUIRED), `acc_9ef8fd4d431c49fc` (DEGRADED)                                                                                |
| 5   | Sessions (fresh)         | ❌ NOT READY | `auth_sessions`: all 3 `state = AUTHENTICATED` but `last_verified_at` = 2026-11-15 (default) / 2026-11-10 / 2026-11-15 → **14 days old**, far beyond the 10-minute TTL in `isUsable()` (`auth-sessions.repo.ts`, cited in M01 §2.5). `eligibleAccountIds()` therefore returns `∅`       |
| 6   | Network egress to Google | ❓ UNKNOWN   | 2 VLESS proxy nodes are configured + enabled (see #7), but **reachability to `notebook.google.com` through them was NOT tested** this run (testing requires a live `verify` op, which needs the account/session prerequisites first). Last known-good egress evidence: 2026-11-15 (M01) |
| 7   | Proxy nodes              | ✅ READY     | `proxy_nodes`: `node_23e81d9a6ca04d10` (france1-SeyedSaber, `api3.av-up.ir:443`, ws+tls, enabled=1, priority 100) and `node_1e238ac8aed440cb` (England_1, `eng1.av-up.ir:443`, ws+tls, enabled=1, priority 100). Both carry vault UUID refs (no raw secret in DB rows)                  |

**Readiness score: 3/7 READY.** The two hard blockers are #4 (all accounts disabled) and #5 (no session inside TTL). #6 is unknown, not disproved.

---

## 2. M02-B — Live Acceptance Scenario

**Job type:** Text (from-text). Chosen over audio because it is the simplest end-to-end live path: no upload, no FFmpeg dependency, and it exercises the full provider workflow (create notebook → add text source → run prompt → return answer).

**API flow (contract per [`apps/server/src/api/routes/jobs.ts:163`](../../apps/server/src/api/routes/jobs.ts), shared core [`apps/server/src/api/job-create-text.ts`](../../apps/server/src/api/job-create-text.ts)):**

1. `POST /api/notebooks/from-text`
   - Body: `{ "text": "<short real passage>", "title": "M02 live acceptance", "summary": { "enabled": true } }`
   - Expected: `202 Accepted` → `{ jobId: "j_<hex32>", status: "QUEUED", statusUrl: "/api/jobs/<id>", correlationId, createdAt }`
2. Poll `GET /api/jobs/:id` every 15 s (client-side; the UI's auto-refresh does this too)
3. Terminal state: `SUCCEEDED`
4. `GET /api/jobs/:id/result` → verify:
   - `status: "SUCCEEDED"`
   - `provenance: "real"` — set from the provider's own report, never assumed: `job-runner.ts:396` → `resultProvenance: sim === false ? "real" : …`; the python-worker provider **always** reports `simulated: false` for a real run (`python-worker-provider.ts:549`), so a job that completed on the python worker MUST yield `provenance: "real"`. A `"mock"` result would prove the mock provider ran — that is NOT this scenario.
   - `notebook` / `source` identities non-null (real NotebookLM IDs from the worker: `notebookId`, `notebookTitle`, `sourceId`, `conversationId` — `job-runner.ts:397-400`)
   - `summary.answer` non-empty and coherent (a non-empty prompt returning an empty answer is a provider failure by design, `python-worker-provider.ts:537-544`)
5. Artifacts: for a plain text job (no `podcast.enabled`), the notebook workflow stores no media artifacts; the archive at `data/jobs/<id>/` holds `input/text-source.md` + `answer.md`. (If the scenario were upgraded to include `podcast.enabled: true`, expect `output/podcast-<hex>.wav` + `podcast_artifact_stored` event + honest `transcode: { status: "not_configured" }` since FFmpeg is absent.)

**Checklist (definition of done for M02-C):**

| #   | Check                                                  | How to verify                                                                               |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| 1   | Account enabled + session inside TTL (prerequisite)    | `SELECT enabled, status FROM accounts` + `SELECT last_verified_at FROM auth_sessions` fresh |
| 2   | Proxy available (egress)                               | One enabled node resolves + tunnels; worker op completes without `Connection failed`        |
| 3   | Job created with a real prompt                         | `202` response, `j_` id returned                                                            |
| 4   | Job completes `SUCCEEDED` (not FAILED/cancelled)       | `GET /api/jobs/:id` status                                                                  |
| 5   | Provenance badge = `"real"` (not `"mock"`/`"unknown"`) | `GET /api/jobs/:id/result` → `provenance` field                                             |
| 6   | Artifacts/answer present and downloadable              | `result.summary.answer` non-empty; archive files on disk                                    |
| 7   | Response quality: answer coherent, on-topic, not empty | Human review of the answer text                                                             |

**Expected duration:** 1–5 minutes (real NotebookLM notebook + source + conversation).
**Cost:** 1 real NotebookLM run on 1 Google account (within existing quota; text job, no audio download).
**Failure handling:** if the job FAILS, record the `error_class`/`error_message`, job events, and attempt row verbatim — a live FAILURE with honest evidence is still a valid (and informative) M02-C outcome; do NOT retry with a second real job (the grant is ≤1).

---

## 3. M02-C — Prerequisite Gate

Gate executed at 2026-11-29 20:34 UTC by direct read-only DB inspection (`node:sqlite`, `data/nlo.sqlite`):

| Prerequisite                             | Required                              | Actual (evidence)                                                                                                  | Pass? |
| ---------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----- |
| ≥1 account `enabled = 1`                 | `enabled = 1`                         | `acc_f95b…` = 0, `acc_3157…` = 0, `acc_9ef8…` = 0                                                                  | ❌    |
| ≥1 session inside 10-min TTL             | `Date.now() - lastVerifiedAt < 10min` | latest = `2026-11-15T13:17:37Z` (14 d 7 h old)                                                                     | ❌    |
| Egress route (proxy or direct) available | tunnel to Google                      | 2 enabled VLESS nodes configured; reachability untested (cannot test without an enabled account to drive `verify`) | ❓    |
| Real-job permission                      | owner grant                           | Granted in the M02 task brief (≤1 job)                                                                             | ✅    |

**Result: prerequisites NOT met → M02-C is BLOCKED. No live job was executed.** Attempting one anyway would deterministically fail at account selection with `no_account` (the exact fail-closed path traced in M01 §2.5, `job-runner.ts:571-578`) — consuming the single authorized attempt on a guaranteed environmental failure, and producing no live evidence.

### Exact unblock steps (owner action)

1. **Enable the default account** (data change on `data/nlo.sqlite`):

   ```sql
   UPDATE accounts SET enabled = 1 WHERE id = 'acc_f95b0872c0d344cc';
   ```

   (Chosen because it is the only account with `status = ACTIVE`; `acc_3157…` is AUTH_REQUIRED and `acc_9ef8…` is DEGRADED — both would additionally trip the `accounts.eligible()` status filter, `accounts.repo.ts:170-174`.)

2. **Re-verify the session** (needs working egress to `notebook.google.com`, via one of the two enabled VLESS nodes or a direct route): run the worker `verify` op for `acc_f95b0872c0d344cc` (the same path `validateConfiguration`/session-refresh uses; it updates `auth_sessions.last_verified_at` and the account's `last_verified_at`). After this, the session is usable for 10 minutes — the live job must start within that window (or rely on the hourly session keep-alive added in NLO-O1, `f96a9de`).

3. **Run the §2 scenario within the TTL window**, with the server pointed at the real provider (`NLO_PROVIDER=python-worker`, the `.env` default) so the job reaches the python worker, not the mock.

**Note on why I did not do steps 1–2 myself:** they are data changes to a shared local DB plus live network egress to a Google account — the M01 mission explicitly left them owner-gated ("Both steps are **data changes** — not applied without owner permission"), and this task's binding rules limit my scope to "NO production changes / evidence-backed steps". The live-job permission covers the _job_, not the credential repair.

---

## 4. M02-D — Readiness Assessment (job not executed)

Since M02-C did not run, M02-D is the readiness assessment rather than a post-run verification:

| Area       | State on this branch                                                     | Notes                                                                                                                     |
| ---------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| REST       | ✅ Contract verified by M03 (23/23 + 19/19, mock-verified)               | The exact routes the scenario uses (`/api/notebooks/from-text`, `/api/jobs/:id`, `/api/jobs/:id/result`) are M03-accepted |
| UI         | ✅ M06 code-level acceptance (30/30, audit) on `m06-ui-acceptance`       | Dashboard/history rendering of a live job will use the same job-status path verified in M03                               |
| Webhook    | ✅ M04 implementation + tests (30/30 on `m04-webhook-polling`)           | `job.created` is published on creation (`jobs.ts:193`); delivery runbook in `docs/operations/WEBHOOK_DELIVERY_RUNBOOK.md` |
| Polling    | ✅ Client poll patterns accepted in M03/M04                              | 15 s interval is the documented pattern                                                                                   |
| Artifacts  | ✅ Download + checksum acceptance done in M04-D (mock)                   | For a text job, the archive holds `input/text-source.md` + `answer.md` (`job-runner.ts:717-719`)                          |
| Provenance | ✅ Code path verified: python-worker run ⇒ `simulated: false` ⇒ `"real"` | `python-worker-provider.ts:549` → `job-runner.ts:396`                                                                     |
| Live run   | ❌ NOT verified — this is the open item                                  | Ready for 1 live job once §3 unblock steps 1–3 are done                                                                   |

**Readiness level:** _ready for 1 live text job once (a) `acc_f95b0872c0d344cc` is enabled, (b) its session is re-verified within the 10-minute TTL via a working egress route, and (c) the server runs with the real python-worker provider._ Everything else (API contract, UI, webhook, polling, artifact delivery, provenance wiring) is already tested or audited on sibling branches.

---

## 5. Verification

| Check               | Result     | Details                                                                                             |
| ------------------- | ---------- | --------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | ✅ PASS    | shared + server + web, zero errors (run on this branch, 2026-11-29)                                 |
| `npm run lint`      | ✅ PASS    | `eslint .`, zero errors                                                                             |
| `npm test` (shared) | ✅ PASS    | 128/128                                                                                             |
| `npm test` (server)   | ✅ 357/357 | 33 test files passed (the B-M00-1 Windows libuv flake did not reproduce this run) |
| `npm test` (web)    | ✅ PASS    | 30/30                                                                                               |

No product code was changed by this mission (docs-only), matching M01's scope.

---

## 6. Changes Made (this branch)

- `docs/reports/NLO-M01-LIVE-ENV.md` — carried in from `m01-live-env @ bf2968f` (M01 was never merged to `main`; needed as the evidence base for M02-A).
- `docs/reports/NLO-M02-LIVE-ACCEPTANCE.md` — this report (new).
- `docs/reports/NLO-MASTER-EXECUTION-STATUS.md` — M02 board rows + mission log updated.
- `CHANGELOG.md` — M02 entry.

**Rollback point:** `main @ 657260f` (branch base; nothing on this branch is product code, so reverting the whole branch is loss-free).

---

## 7. Acceptance Criteria Check

| AC                                                     | Met?         | Evidence                                                                                           |
| ------------------------------------------------------ | ------------ | -------------------------------------------------------------------------------------------------- |
| M02-A: readiness state documented per item w/ evidence | ✅           | §1 table, 7 items, DB read 2026-11-29 20:34 UTC                                                    |
| M02-B: exact scenario defined (flow, checklist, cost)  | ✅           | §2                                                                                                 |
| M02-C: live job executed **or** honestly BLOCKED       | ✅ (BLOCKED) | §3 — prerequisite gate failed on 2 of 4; no job executed; no fake evidence                         |
| M02-C: exact unblock SQL + steps provided              | ✅           | §3.1-3.3                                                                                           |
| M02-D: verification or readiness assessment            | ✅           | §4 readiness assessment matrix                                                                     |
| Honesty rule: no unsupported capability claimed ready  | ✅           | Live run explicitly "NOT verified" everywhere it is mentioned                                      |
| No secrets in report/git                               | ✅           | Only vault refs (`vless-uuid:…` opaque ids), emails as stored in DB, no UUID values/cookies/tokens |
| No production changes / no merge / no push             | ✅           | Docs-only branch; nothing deployed                                                                 |
| Typecheck + lint clean                                 | ✅           | §5                                                                                                 |

---

## 8. Verdict

**M02-A: DONE** (readiness matrix, 3/7 READY — env + worker + proxies good; accounts + sessions blocked; egress unknown).
**M02-B: DONE** (scenario fully specified, text from-text, 7-point checklist).
**M02-C: BLOCKED** — prerequisites not met (all accounts `enabled=0`; newest session 14 days old vs 10-min TTL). Exact unblock steps in §3. The single authorized real job was **not** consumed.
**M02-D: DONE as readiness assessment** — everything except the live run itself is test-audited on sibling branches.

**Remaining blockers (owner actions):** (1) `UPDATE accounts SET enabled=1 WHERE id='acc_f95b0872c0d344cc'`; (2) session re-verification with working Google egress (within 10-min TTL window before the job starts); (3) then re-run M02-C per §2.
