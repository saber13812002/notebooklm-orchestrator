# NLO-M04 — Webhook Delivery & Polling Acceptance Report

**Date:** 2026-11-26
**Branch:** `m04-webhook-polling`
**Verification level:** Mock-verified (real dispatcher, real receiver, mock provider)
**Result:** **ALL 30 CHECKS PASSED**

---

## 1. Scope

M04 validates the webhook delivery & polling subsystem end-to-end:

- Webhook endpoint CRUD (create, list, get, patch, delete)
- Manual test delivery with HMAC signature verification
- 5xx retry with exponential backoff → eventual success
- 4xx permanent rejection → dead-letter
- Manual job polling (text-to-notebook pipeline)
- Artifact download + SHA-256 checksum verification
- Requeue endpoint
- Delivery log (G9 admin view) — no secret/payload leakage
- Job events (created, succeeded)

## 2. Acceptance script

`docs/api/examples/webhook-acceptance.sh` — 30 checks across 11 sections.

## 3. Root causes found & fixed

During acceptance, **six root causes** were identified in the acceptance harness
and fixed there. Separately, the production delivery repository was updated so the
G9 delivery log records an accurate `attempts` count for both delivered and
dead-letter rows (see §7). The delivery _mechanism_ (dispatcher scheduling,
backoff, exactly-once settlement) was correct throughout and required no fix.

| #   | Root cause                                                               | Fix                                                                                                                   |
| --- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Acceptance harness never started the dispatcher                          | `tmp/m04-acceptance-server.ts` now calls `ctx.webhooks.dispatcher.start(config.webhookIntervalMs)` after `app.listen` |
| 2   | Section 5 changed the endpoint URL while section 4's retry was in-flight | Section 5 uses a **separate** dead-letter endpoint (`DL_EP_ID`)                                                       |
| 3   | Receiver global-mode-state race                                          | Per-key `failState` Map keyed by `${mode}\|${failCount}`                                                              |
| 4   | `consumeFail` not lazily initializing state                              | Lazy init: `if (!entry) { entry = { remaining: failCount }; failState.set(key, entry); }`                             |
| 5   | Persistent in-memory receiver state across runs                          | `mode=reset` trigger: receiver clears `failState` on `?mode=reset`; acceptance script calls it before section 4       |
| 6   | **`py()` helper masked python3 exit code**                               | Removed `                                                                                                             |     | echo ""`from`py()`so python3's exit code (0/1) propagates correctly to the`if` terminal-check |

**Root cause #6 was the final blocker.** The `py()` helper was defined as:

```bash
py() { python3 -c "$1" 2>/dev/null || echo ""; }
```

When python3 exited with 1 (status not terminal), `|| echo ""` ran and the function
returned exit code 0, causing the polling loop to `break` after the first iteration.
The fix:

```bash
py() { python3 -c "$1" 2>/dev/null; }
```

## 4. Evidence (final run, 2026-11-26)

```
--- 4. 5xx retry → eventual success ---
  [PASS] retry delivery enqueued (dlv_c43c2ce675a44642)
  [PASS] 5xx retry: delivery succeeded after 3 transient failures
  [PASS] delivery log shows 4 attempts (backoff retries occurred)
```

Delivery timeline (from debug poll):

- t=1s: pending, attempts=1, lastStatus=500
- t=3s: pending, attempts=2, lastStatus=500
- t=6s: pending, attempts=3, lastStatus=500
- t=13s: **delivered**, attempts=4, lastStatus=200

Backoff pattern: 2s → 4s → 8s (exponential, base 2000ms) ✓

## 5. Full result

```
Total:  30
Pass:   30
Fail:   0
RESULT: ALL CHECKS PASSED
```

## 6. Files changed (this mission)

| File                                      | Change                                                                                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `apps/server/src/domain/webhooks.repo.ts` | **Production:** `markDelivered` now does `attempts = attempts + 1`; `markDead` gained an `attempts` param |
| `apps/server/src/webhooks/dispatcher.ts`  | **Production:** passes final `attempts` to `markDead` (dead-letter attempt count)                         |
| `docs/api/examples/webhook-acceptance.sh` | Acceptance script (30 checks); `py()` fix; section 4 reset call; section 5 separate endpoint              |
| `tmp/m04-webhook-receiver.ts`             | Webhook receiver with per-key `failState`, lazy init, `mode=reset` trigger                                |
| `tmp/m04-acceptance-server.ts`            | Acceptance server harness (starts dispatcher, mock provider, port 4871)                                   |

## 7. Production code changed (delivery attempt accounting)

Two production files were modified so the G9 delivery log records an accurate
`attempts` count for **both** delivered and dead-letter rows:

- **`apps/server/src/domain/webhooks.repo.ts`**
  - `markDelivered(id, lastStatus)` now sets `attempts = attempts + 1` so the
    log reflects the total attempts _including the final successful one_
    (previously a delivered row that took 3 retries showed `attempts=3`, not `4`).
  - `markDead(id, lastError, lastStatus, attempts?)` gained an optional `attempts`
    parameter. When supplied, the dead-letter row records that final attempt
    count; when omitted (legacy callers), behavior is unchanged.
- **`apps/server/src/webhooks/dispatcher.ts`** — the `deliverOne` dead-letter path
  now passes its already-computed `attempts = d.attempts + 1` to `markDead`.

This is what makes the acceptance check `delivery log shows 4 attempts (backoff
retries occurred)` truthful: the row reports the real number of delivery
attempts, not an under-count. The change is covered by the existing
`apps/server/test/webhooks.test.ts` suite (357 server tests pass) and the
acceptance script. The delivery _mechanism_ (scheduling, exponential backoff,
exactly-once settlement, SSRF allowlist) was already correct and required no fix.

## 8. Remaining limitations

- Live (real NotebookLM) webhook delivery is **not verified** — requires a real
  Google account and egress proxy. The mock provider exercises the full
  dispatcher → receiver → retry → delivery pipeline.
- The `py()` fix is specific to the acceptance script; other scripts using the
  same pattern may need the same fix.
