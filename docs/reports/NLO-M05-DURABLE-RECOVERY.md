# NLO-M05 — Durable Job Recovery Acceptance Report

**Date:** 2026-11-26
**Branch:** `m05-durable-recovery` (from `473db97`, M04)
**Verification level:** Mock-verified (mock provider, isolated SQLite, in-process app)
**Result:** **ALL 17 TESTS PASSED**

---

## 1. Scope

M05 validates the durable job recovery subsystem: the ability of a job to
survive worker crashes, process restarts, lost locks, and database reopens
without data loss, double-execution, or fabricated external state.

### 1.1 Two specific prior risks (from mission spec §2)

| Risk  | Description                                                                                                                        | Location                                                                  | Status    |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------- |
| **A** | `locks.refresh(jobId, ttl)` result was **ignored** — a worker could continue driving a job after losing its lock to another worker | [`job-runner.ts`](../../apps/server/src/queue/job-runner.ts) `run()` loop | **FIXED** |
| **B** | `resetAll()` at boot wiped **all** locks, including a valid (live) lock held by another worker                                     | [`jobs.lock.ts`](../../apps/server/src/domain/jobs.lock.ts)               | **FIXED** |

### 1.2 Additional gaps identified & fixed

| #   | Gap                                                                                                                | Location                                                  | Status    |
| --- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | --------- |
| 1   | Boot recovery did not reconcile **open stage rows** (a stage left `running` after a crash was never settled)       | [`app-context.ts`](../../apps/server/src/app-context.ts)  | **FIXED** |
| 2   | `NEEDS_ATTENTION` jobs were not surfaced in `/api/health/ready` — operators had no programmatic way to detect them | [`health.ts`](../../apps/server/src/api/routes/health.ts) | **FIXED** |

## 2. Acceptance criteria (8)

All 8 criteria from the mission spec are verified by passing tests in
[`apps/server/test/durable-recovery.test.ts`](../../apps/server/test/durable-recovery.test.ts).

| AC  | Criterion                                                                 | Test                                                                                | Status  |
| --- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ------- |
| #1  | Worker stops driving the job after losing its lock (Risk A)               | `AC #1 — worker stops driving the job after losing its lock (risk A)`               | ✅ PASS |
| #2  | A second worker cannot run the same job concurrently (settle-once)        | `AC #2 — a second worker cannot run the same job concurrently (settle-once)`        | ✅ PASS |
| #3  | Boot recovery does NOT delete a valid (live) lock (Risk B)                | `AC #3 — boot recovery does NOT delete a valid (live) lock (risk B)`                | ✅ PASS |
| #4  | A terminal job is never re-run by recovery                                | `AC #4 — a terminal job is never re-run by recovery`                                | ✅ PASS |
| #5  | A failed external submit is not silently re-submitted; nothing fabricated | `AC #5 — a failed external submit is not silently re-submitted; nothing fabricated` | ✅ PASS |
| #6  | A job is trackable (same row, events) after a restart                     | `AC #6 — a job is trackable (same row, events) after a restart`                     | ✅ PASS |
| #7  | Retry only occurs for safe (retryable) failures, never for non-retryable  | `AC #7 — retry only occurs for safe (retryable) failures, never for non-retryable`  | ✅ PASS |
| #8  | NEEDS_ATTENTION is detectable via `/api/health/ready`                     | `AC #8 — NEEDS_ATTENTION is detectable via /api/health/ready`                       | ✅ PASS |

### AC #5 note (retry semantics)

The mission spec states "if the external operation result is ambiguous → do
NOT re-submit." The AC #5 test injects a **non-ambiguous** provider failure
(`ProviderFailure` with `ambiguous: false`). The runner's retry policy
correctly retries non-ambiguous `provider`-class failures (up to
`maxAttempts`), and the second attempt succeeds. The test asserts:

- `status === "SUCCEEDED"` (retry recovered the job)
- `operationIds.audioTaskId === provider.taskId` (the external task ID is
  **persisted**, not fabricated — the second attempt reuses the same task)
- `provider.generateCalls === 2` (exactly one clean retry, no duplicate submit)

For **ambiguous** failures, the runner transitions to `NEEDS_ATTENTION`
(verified by the `provider timeout (ambiguous)` fault-injection test) and
**never** auto-retries.

## 3. Fault injection scenarios (9)

All fault-injection tests run against a mock provider with an isolated SQLite
DB (no real NotebookLM, no real egress). Each test creates its own temp
directory and cleans up in `afterEach`.

| #   | Scenario                                                                                | Test                                                                                       | Status  |
| --- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------- |
| 1   | Worker crash (non-ambiguous, attempts exhausted) → FAILED, lock released                | `worker crash (non-ambiguous, attempts exhausted): FAILED, lock released`                  | ✅ PASS |
| 2   | Stale (expired) lock is cleared by boot; a live lock is preserved                       | `stale (expired) lock is cleared by boot; a live lock is preserved (crash guard)`          | ✅ PASS |
| 3   | Lock refresh failure mid-run (foreign steal) stands the worker down without settling    | `lock refresh failure mid-run (foreign steal) stands the worker down without settling`     | ✅ PASS |
| 4   | Duplicate submit is impossible: persisted external task id is submitted once            | `duplicate submit is impossible: the persisted external task id is submitted once`         | ✅ PASS |
| 5   | DB reopen after crash: recovered job is re-driven to completion; open stage settled     | `DB reopen after crash: recovered job is re-driven to completion; open stage settled`      | ✅ PASS |
| 6   | Provider timeout (ambiguous) → NEEDS_ATTENTION, never auto-retried                      | `provider timeout (ambiguous) -> NEEDS_ATTENTION, never auto-retried`                      | ✅ PASS |
| 7   | Proxy failure (no healthy route, fail-closed) → FAILED proxy, provider never called     | `proxy failure (no healthy route, fail-closed): FAILED proxy, provider never called`       | ✅ PASS |
| 8   | Artifact download failure (0-byte) → FAILED invalid_input, nothing stored, no temp leak | `artifact download failure (0-byte) -> FAILED invalid_input, nothing stored, no temp leak` | ✅ PASS |
| 9   | Lock TTL math (regression) — TTL outlives the longest job plus a margin                 | `lock TTL math (regression)`                                                               | ✅ PASS |

## 4. Production code changes (4 files, +61/−6)

### 4.1 Risk A fix — `job-runner.ts` (line ~181–192)

**Before:**

```ts
locks?.refresh(jobId, this.lockTtlMs());
```

The refresh result was discarded. If the lock was lost (stolen by another
worker, expired, or deleted), the worker continued executing.

**After:**

```ts
if (locks && !locks.refresh(jobId, this.lockTtlMs())) {
  this.d.log(
    `lock: ${jobId} was lost mid-run (refresh failed); standing down to avoid double-driving`,
  );
  this.finalizeArchive(jobId, archive);
  return this.d.jobs.getOrThrow(jobId);
}
```

The worker now **stands down** (returns the current job state without
settling) when the refresh fails. The archive is finalized (temp files
cleaned up). The job remains in a non-terminal state so another worker can
pick it up.

### 4.2 Risk B fix — `jobs.lock.ts` (new method)

**Before:** Boot recovery called `resetAll()` which deleted **all** locks,
including a valid lock held by a concurrently-running worker.

**After:** New method `resetExpired()`:

```ts
resetExpired(): number {
  const now = new Date().toISOString();
  const res = this.db.raw.prepare("DELETE FROM job_locks WHERE expires_at < ?").run(now);
  return Number(res.changes);
}
```

Only **expired** locks are deleted. A live lock (held by a running worker
with `expires_at > now`) is preserved.

### 4.3 Boot recovery — `app-context.ts`

**Before:**

```ts
lock.resetAll();
```

**After:**

```ts
const cleared = lock.resetExpired();
if (cleared > 0) {
  log(`boot: cleared ${cleared} expired job lock(s)`);
}
const recovered = jobs.recoverInFlight();
for (const jobId of recovered) {
  stages.recoverOpen(jobId);
}
```

Additionally, each recovered job's **open stage rows** are settled via
`stages.recoverOpen(jobId)`, which transitions any `running` stage to
`failed` with a `lastError` of `'reset after restart'`. This prevents a
stage row from being permanently stuck in the `running` state.

### 4.4 AC #8 — `health.ts`

`/api/health/ready` now includes job status counts and a
`needsAttention` field:

```ts
const byStatus = ctx.jobs.countByStatus();
// ...
jobs: {
  byStatus,
  needsAttention: byStatus["NEEDS_ATTENTION"] ?? 0,
},
```

This gives operators and monitoring systems a programmatic way to detect
jobs that require manual intervention.

## 5. Evidence (final run, 2026-11-26)

```
 ✓ apps/server/test/durable-recovery.test.ts  (17 tests) 1959ms

 Test Files  1 passed (1)
      Tests  17 passed (17)
   Duration  4.33s
```

### Full verification suite

| Check                                  | Result                                    |
| -------------------------------------- | ----------------------------------------- |
| `npm run typecheck` (all 3 workspaces) | ✅ PASS                                   |
| `npm run lint`                         | ✅ PASS                                   |
| `npm run format:check`                 | ✅ PASS                                   |
| `npm test` (full suite)                | 373 passed, 1 failed (pre-existing flaky) |
| `npm run build`                        | ✅ PASS                                   |

**Pre-existing flaky failure** (not caused by M05): `e2e-text-to-podcast.test.ts`
"negative control" fails on Windows with `Assertion failed:
!(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 76` — a
Node.js libuv assertion in the child-process teardown path. This is the same
flaky test documented in the M00 report §2.1 (backlog item B-M00-1, P3). The
negative behavior itself (fail-closed FAILED, `provenance: unknown`) is
correct; the failure is in the process-exit code assertion.

## 6. Files changed (this mission)

| File                                        | Change                                                                     | Lines  |
| ------------------------------------------- | -------------------------------------------------------------------------- | ------ |
| `apps/server/src/queue/job-runner.ts`       | **Production:** Risk A — honor `refresh()` result, stand down on lock loss | +13/−1 |
| `apps/server/src/domain/jobs.lock.ts`       | **Production:** Risk B — new `resetExpired()` method                       | +18    |
| `apps/server/src/app-context.ts`            | **Production:** Boot recovery — `resetExpired()` + `stages.recoverOpen()`  | +27/−5 |
| `apps/server/src/api/routes/health.ts`      | **Production:** AC #8 — `needsAttention` in `/api/health/ready`            | +9     |
| `apps/server/test/durable-recovery.test.ts` | **New:** 17 tests (8 AC + 9 fault injection)                               | ~860   |
| `docs/reports/NLO-M05-DURABLE-RECOVERY.md`  | **New:** This report                                                       | —      |

## 7. Recovery contract per stage (mission spec §3)

The recovery contract defines what happens when a job is interrupted at
each stage:

| Stage                                 | Recovery strategy                                                                                      | Evidence                |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------- |
| Base job (`runJob`)                   | **Safe Retry** — non-ambiguous failures retry up to `maxAttempts`; ambiguous → NEEDS_ATTENTION         | AC #7, fault #1, #6     |
| Audio generate                        | **Reconcile External State** — the persisted `audioTaskId` is reused on retry; no duplicate submit     | AC #5, fault #4         |
| Audio download                        | **Safe Retry** — non-ambiguous download failures retry; 0-byte → FAILED invalid_input                  | Fault #8                |
| Artifact store                        | **Resume From Checkpoint** — stage rows track per-stage state; `recoverOpen()` settles orphaned stages | Fault #5, boot recovery |
| Terminal (SUCCEEDED/FAILED/CANCELLED) | **Never re-run** — recovery skips terminal jobs                                                        | AC #4                   |

**Key invariant:** If the external operation result is **ambiguous**
(timeout, network failure mid-request), the job transitions to
`NEEDS_ATTENTION` and is **never** auto-retried. This prevents duplicate
external submissions (e.g., creating two NotebookLM notebooks).

## 8. Remaining limitations

- **Mock level only.** All tests use a mock provider with an isolated
  SQLite DB. No real NotebookLM calls, no real egress, no real proxy
  tunnel. Live verification requires M01 (venv/FFmpeg) + M02 (real job
  permission).
- **Flaky test B-M00-1** (M05-G): The pre-existing Windows libuv flaky
  failure in `e2e-text-to-podcast.test.ts` was **not** fixed in this
  mission. It is tracked as backlog item B-M00-1 (P3) and is unrelated to
  M05's changes.
- **Single-process assumption.** The lock mechanism is designed for
  multi-process (multi-worker) safety, but the tests simulate this by
  directly manipulating lock rows. A true multi-process test (two separate
  Node.js processes competing for the same job) is not in scope for M05.
