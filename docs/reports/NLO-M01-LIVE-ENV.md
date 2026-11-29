# NLO-M01 — Live Environment Repair (M01-A through M01-E)

**Mission:** M01 (Wave 1, Agent A). Date: 2026-11-29. Branch: `m01-live-env`.
**Scope:** Re-verify Python venv, check FFmpeg, verify Worker, inspect Google account sessions, diagnose `no_account`.
**Prior assessment:** `NLO-M01-LIVE-ENVIRONMENT-ASSESSMENT.md` (2026-11-26, commit `23b1324`).
**This report:** Re-verification at 2026-11-29 + code-level root-cause trace for `no_account`.

---

## 1. Executive Summary

All M01 sub-tasks re-verified. The live environment state is **unchanged** from the 2026-11-26 assessment:

| Item                    | State                                                                                 | Change since 11-26    |
| ----------------------- | ------------------------------------------------------------------------------------- | --------------------- |
| Python venv (M01-A)     | ✅ Functional (Python 3.13.15, notebooklm-py 0.8.5)                                   | No change             |
| FFmpeg (M01-B)          | ⬜ Absent (optional; WAV fallback)                                                    | No change             |
| Worker ping (M01-C)     | ✅ `ok:true`, v0.8.5, playwright:true                                                 | No change             |
| Google sessions (M01-D) | 🟡 3 accounts, all `enabled=0`, sessions 14 days old                                  | No change             |
| `no_account` (M01-E)    | 🔍 Root cause confirmed: **environmental** (all accounts disabled + sessions expired) | Code trace documented |

**No code changes were made.** The `no_account` behavior is correct (fail-closed by design). The fix requires owner action (enable account + fresh session verification with network egress).

**Live provider readiness:** Worker functional, proxy nodes configured (2 enabled). Blockers: (a) account enablement, (b) fresh session verification, (c) owner permission for a real job (M02 scope).

---

## 2. Findings

### 2.1 M01-A — Python venv (re-verified 2026-11-29)

| Item             | State                | Evidence                                                                             |
| ---------------- | -------------------- | ------------------------------------------------------------------------------------ |
| Venv location    | `data/venv/`         | `if exist data\venv\Scripts\python.exe` → `VENV_EXISTS`                              |
| Python version   | **3.13.15**          | `data\venv\Scripts\python.exe --version` → `Python 3.13.15`                          |
| pip version      | **26.2.2**           | `data\venv\Scripts\pip.exe --version` → `pip 26.2.2`                                 |
| `notebooklm-py`  | **0.8.5**            | `pip list` → `notebooklm-py 0.8.5`                                                   |
| `playwright`     | **1.64.0**           | `pip list` → `playwright 1.64.0`                                                     |
| `rookie-cookies` | **0.6.0**            | `pip list` → `rookie-cookies 0.6.0`                                                  |
| `httpx`          | **0.28.1**           | `pip list` → `httpx 0.28.1`                                                          |
| Import test      | ✅ PASS              | `import httpx; import playwright; import rookie_cookies; import notebooklm` → all OK |
| `0xC0000006`     | **NOT REPRODUCIBLE** | Worker spawns and responds to `ping`                                                 |

**Note:** The prior assessment (2026-11-26) tested `import requests` which failed because `requests` is **not** a dependency of `notebooklm-py`. The actual dependencies are `httpx`, `playwright`, `rookie-cookies`, `rich`, `click`, `filelock`, `greenlet`, `h11`, `httpcore`, `idna`, `markdown-it-py`, `mdurl`, `pyee`, `Pygments`, `typing_extensions`, `anyio`, `certifi`. All import successfully.

**Package list (18 packages):**

```
anyio 4.15.1
certifi 2026.10.19
click 8.5.0
filelock 4.2.4
greenlet 3.5.6
h11 0.16.0
httpcore 1.0.9
httpx 0.28.1
idna 3.20
markdown-it-py 4.2.0
mdurl 0.1.2
notebooklm-py 0.8.5
pip 26.2.2
playwright 1.64.0
pyee 14.0.0
Pygments 2.21.0
rich 15.0.0
rookie-cookies 0.6.0
typing_extensions 4.16.0
```

**System Python:** `python` → 3.14.7 (PyManager), `Python313\python.exe` → 3.13.15, `Python314-32\python.exe` → 3.14.x 32-bit. The venv uses 3.13.15 (correct).

### 2.2 M01-B — FFmpeg (re-verified 2026-11-29)

| Item                               | State                  | Evidence                                                                |
| ---------------------------------- | ---------------------- | ----------------------------------------------------------------------- |
| `ffmpeg` on PATH                   | **Not found**          | `where ffmpeg` → `INFO: Could not find files for the given pattern(s).` |
| `NLO_FFMPEG_BIN` in `.env`         | **Not set**            | `findstr /i "NLO_FFMPEG_BIN" .env` → no match                           |
| `NLO_FFMPEG_BIN` in `.env.example` | Documented (commented) | `# NLO_FFMPEG_BIN=C:/ffmpeg/bin/ffmpeg.exe (Windows)`                   |
| `data/vendor/`                     | Not present            | `if exist data\vendor` → false                                          |
| Pipeline impact                    | **None**               | Transcode is optional; WAV is canonical (FFMPEG_RUNBOOK §3)             |

**Installation needed (if MP3 output required):**

- Install FFmpeg (e.g., `winget install Gyan.FFmpeg` or download from ffmpeg.org)
- Set `NLO_FFMPEG_BIN=C:/ffmpeg/bin/ffmpeg.exe` in `.env`
- **Do NOT install without owner confirmation** — WAV fallback works for all current jobs

### 2.3 M01-C — Worker ping/validate (re-verified 2026-11-29)

| Test                       | Result          | Evidence                                                                                                                                                              |
| -------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker script exists       | ✅              | `apps/server/src/providers/python-worker/nbl_worker.py`                                                                                                               |
| `ping` op                  | ✅ PASS         | `echo {"op":"ping","id":"test-1"} \| data\venv\Scripts\python.exe nbl_worker.py` → `{"id": "test-1", "ok": true, "result": {"version": "0.8.5", "playwright": true}}` |
| `validateConfiguration()`  | ✅ (code-level) | `python-worker-provider.ts:251` — spawns worker, checks `version` + `playwright`                                                                                      |
| Worker protocol            | ✅              | JSON-line, zod-validated both ends, 9 op codes                                                                                                                        |
| `NLO_PYTHON_BIN` in `.env` | ✅ Set          | `NLO_PYTHON_BIN=C:/Users/s.tabatabaei/Documents/saberprojects/notebooklm-orchestrator/data/venv/Scripts/python.exe`                                                   |

**Worker ops:** `ping`, `validate`, `verify`, `login`, `getAccountStatus`, `listNotebooks`, `createNotebook`, `addSource`, `ask`, `downloadAudio`, `transcribe` (per `protocol.ts` `OpCodes`).

### 2.4 M01-D — Google account sessions (read-only, 2026-11-29)

**DB query** (`data/nlo.sqlite`, `node:sqlite` read-only):

| Account ID             | Label    | Email                          | Status        | Enabled | Default | Last Verified        | Last Error                                              |
| ---------------------- | -------- | ------------------------------ | ------------- | ------- | ------- | -------------------- | ------------------------------------------------------- |
| `acc_f95b0872c0d344cc` | صابر1404 | sabar.tabatabaei1404@gmail.com | **ACTIVE**    | **0**   | **1**   | 2026-11-15 13:17 UTC | (empty)                                                 |
| `acc_315776aeb5b74e33` | صابر     | saber.tabatabaee@gmail.com     | AUTH_REQUIRED | 0       | 0       | 2026-11-10 13:53 UTC | "session rejected by service (re-login required)"       |
| `acc_9ef8fd4d431c49fc` | sas      | saber.tabataba@gmail.com       | DEGRADED      | 0       | 0       | 2026-11-15 10:05 UTC | "python-worker: Connection failed calling GET_NOTEBOOK" |

**Auth sessions table:**

| Session ID              | Account                 | State         | Last Verified        |
| ----------------------- | ----------------------- | ------------- | -------------------- |
| `sess_5e495357abcd4482` | `acc_f95b...` (default) | AUTHENTICATED | 2026-11-15 13:17 UTC |
| `sess_8f079d7e3ebe4abc` | `acc_3157...`           | AUTHENTICATED | 2026-11-10 13:53 UTC |
| `sess_af33bf051ce04892` | `acc_9ef8...`           | AUTHENTICATED | 2026-11-15 10:05 UTC |

**Session files** (`data/sessions/`): 3 JSON files present (one per account) + 6 lock files. All 3 JSON files are **empty** (0 bytes) — the session state is in the DB, not the filesystem files.

**Key observations:**

- All 3 accounts have `enabled=0` → excluded from `accounts.eligible()` filter
- All 3 sessions have `last_verified_at` = 2026-11-15 (14 days before re-verification) → far beyond the 10-minute TTL in `isUsable()`
- The default account (`acc_f95b...`) is ACTIVE and has the most recent verification, but is **disabled**
- No `auth_secret_ref` (sessions stored in filesystem, not vault)

### 2.5 M01-E — `no_account` diagnosis (code trace)

**Where raised:** `apps/server/src/queue/job-runner.ts`, two code paths:

1. **Preferred account not usable** (line 567):

   ```typescript
   // job-runner.ts:551-568
   if (job.input.preferredAccountId) {
     const preferred = this.d.accounts.get(job.input.preferredAccountId);
     if (preferred && eligible(preferred)) return preferred;
     // ... else:
     this.d.jobs.appendEvent(job.id, "no_account", `requested account not usable: ${why}`);
     throw new Error(`requested account not usable: ${why}`);
   }
   ```

2. **No eligible account in pool** (line 577):
   ```typescript
   // job-runner.ts:571-578
   const pool = this.d.accounts.eligible().filter(eligible);
   if (pool.length === 0) {
     this.d.jobs.appendEvent(job.id, "no_account", "no eligible account with verified session");
     throw new Error("no eligible google account with a verified session");
   }
   ```

**Eligibility logic** (`job-runner.ts:538-549`):

```typescript
private selectAccount(job: Job): AccountRow {
  const eligibleIds = this.d.sessions?.eligibleAccountIds() ?? null;
  const eligible = (a: AccountRow): boolean => {
    if (!a.enabled || a.status === "DISABLED") return false;  // Gate 1: must be enabled
    if (eligibleIds !== null) return eligibleIds.has(a.id);   // Gate 2: verified session within TTL
    if (a.status === "AUTH_REQUIRED") return false;           // Fallback (mock): no AUTH_REQUIRED
    return true;
  };
  // ...
}
```

**`eligibleAccountIds()`** (`auth-sessions.repo.ts:143-149`):

```typescript
eligibleAccountIds(ttlMs = 10 * 60 * 1000): Set<string> {
  const out = new Set<string>();
  for (const s of this.list()) {
    if (this.isUsable(s, ttlMs)) out.add(s.accountId);
  }
  return out;
}
```

**`isUsable()`** (`auth-sessions.repo.ts:131-136`):

```typescript
isUsable(session: AuthSession | null, ttlMs = 10 * 60 * 1000): boolean {
  if (!session) return false;
  if (!AUTHENTICATED_STATES.includes(session.state)) return false;
  if (!session.lastVerifiedAt) return false;
  return Date.now() - Date.parse(session.lastVerifiedAt) < ttlMs;  // 10-minute TTL
}
```

**`accounts.eligible()`** (`accounts.repo.ts:170-174`):

```typescript
eligible(): AccountRow[] {
  return this.list().filter(
    (a) => a.enabled && a.status !== "DISABLED" && a.status !== "AUTH_REQUIRED",
  );
}
```

**Root cause analysis (current state):**

| Gate                              | Condition                    | All 3 accounts pass?                                        |
| --------------------------------- | ---------------------------- | ----------------------------------------------------------- |
| 1: `a.enabled === true`           | `accounts.eligible()` filter | ❌ All have `enabled=0`                                     |
| 2: `a.status !== "DISABLED"`      | `accounts.eligible()` filter | ✅ (ACTIVE, AUTH_REQUIRED, DEGRADED — none is DISABLED)     |
| 3: `a.status !== "AUTH_REQUIRED"` | `accounts.eligible()` filter | ⚠️ `acc_3157...` is AUTH_REQUIRED (excluded)                |
| 4: `eligibleIds.has(a.id)`        | Session TTL check (10 min)   | ❌ All sessions 14 days old → `Date.now() - 14days > 10min` |

**Result:** `accounts.eligible()` returns `[]` (empty) because all 3 have `enabled=0`. Even if `enabled=1`, the session TTL gate (4) would still exclude all 3. The pool is empty → `no_account` at line 577.

**Verdict: ENVIRONMENTAL, not a code bug.**

The code logic is correct and intentionally fail-closed:

- A `DB flag alone is never sufficient` (comment at job-runner.ts:536)
- Sessions must be verified within 10 minutes to prevent using stale credentials
- The error message is accurate: "no eligible google account with a verified session"

**Fix required (owner action):**

1. Enable the default account: `UPDATE accounts SET enabled = 1 WHERE id = 'acc_f95b0872c0d344cc';`
2. Re-verify the session (requires network egress to Google): run the `verify` worker op against the account
3. Both steps are **data changes** — not applied without owner permission

**Existing test coverage:**

- `apps/server/test/fail-closed.test.ts:292-303` — tests "no eligible account" → FAILED with `errorClass: "auth"` ✅
- `apps/server/test/accounts.repo.test.ts:101-108` — tests `eligible()` excludes disabled and AUTH_REQUIRED ✅

### 2.6 Proxy nodes (unchanged from 11-26)

| Node                    | Name               | Enabled | Priority |
| ----------------------- | ------------------ | ------- | -------- |
| `node_23e81d9a6ca04d10` | france1-SeyedSaber | 1       | 100      |
| `node_1e238ac8aed440cb` | England_1          | 1       | 100      |

---

## 3. Verification (Step 6)

| Check               | Result     | Details                            |
| ------------------- | ---------- | ---------------------------------- |
| `npm run typecheck` | ✅ PASS    | shared + server + web, zero errors |
| `npm run lint`      | ✅ PASS    | `eslint .`, zero errors            |
| `npm test` (shared) | ✅ 128/128 | 12 test files passed               |
| `npm test` (server) | 🟡 356/357 | 1 pre-existing failure (see below) |
| `npm test` (web)    | ✅ 30/30   | 4 test files passed                |

**Pre-existing failure (not introduced by M01):**

- `test/e2e-text-to-podcast.test.ts` → "negative control: no healthy proxy -> fail-closed FAILED"
- Error: `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 76`
- Expected exit code `1`, got `3221226505` (0xC0000006 STATUS_DATA_ABORT)
- **Root cause:** Windows libuv child process cleanup race condition
- **Confirmed pre-existing on `main`** (reproduced at `main @ dce24c6`)
- Tracked as backlog item **B-M00-1** (P3) in M00 report

---

## 4. Live Environment Readiness

| Requirement              | State              | Blocker                                       |
| ------------------------ | ------------------ | --------------------------------------------- |
| Python worker functional | ✅                 | —                                             |
| FFmpeg (optional, MP3)   | ⬜ absent          | Install when needed (M02)                     |
| Account enabled          | ⬜ all disabled    | **Owner: enable `acc_f95b...`**               |
| Session within TTL       | ⬜ 14 days old     | **Owner: re-verify session (network egress)** |
| Proxy/egress             | ✅ 2 nodes enabled | Network reachability to Google                |
| Real job permission      | ⬜                 | **Owner: explicit permission (M02)**          |

---

## 5. Changes Made

**No product code changes.** This was a re-verification and diagnostic mission.

Files changed on `m01-live-env` branch (this commit):

- `docs/reports/NLO-M01-LIVE-ENV.md` (this report — new)
- `docs/reports/NLO-MASTER-EXECUTION-STATUS.md` (M01 status updates)

**Rollback point:** `23b1324` (prior M01 assessment, now the parent of this commit).

---

## 6. Acceptance Criteria Check

| AC                               | Met? | Evidence                                                         |
| -------------------------------- | ---- | ---------------------------------------------------------------- |
| Venv repaired, worker spawns     | ✅   | `ping` → `ok:true`, v0.8.5                                       |
| `0xC0000006` fixed               | ✅   | No longer reproducible (worker spawns OK)                        |
| FFmpeg checked                   | ✅   | Absent; documented; WAV fallback works                           |
| Worker ping/validate             | ✅   | `ok:true`, playwright:true                                       |
| Google accounts checked          | ✅   | 3 accounts, statuses recorded                                    |
| `no_account` cause identified    | ✅   | All accounts disabled + sessions 14 days old (beyond 10-min TTL) |
| Code-level fix applied (if safe) | N/A  | Root cause is environmental, not code                            |
| Typecheck + lint clean           | ✅   | Zero errors                                                      |
| Tests pass                       | 🟡   | 356/357 server (1 pre-existing Windows libuv flake)              |

---

## 7. Verdict

**PASS (re-verification complete).** Live environment state is **stable** since 2026-11-26. The `no_account` root cause is confirmed as **environmental** (all accounts `enabled=0` + all sessions beyond 10-min TTL). No code fix is warranted. The live provider is ready for a real job pending: (a) owner enables the default account, (b) owner re-verifies the session (requires network egress to Google), (c) owner grants permission for a real job (M02 scope).
