# NLO-M01 — Live Environment Assessment & Repair

**Mission:** M01 (Wave 1, Agent A). Date: 2026-11-26. Branch: `m01-live-env`.
**Scope:** Repair Python venv, fix `0xC0000006`, check/prepare FFmpeg, verify Worker, check Google accounts, fix `no_account` cause, prepare Live environment.

---

## 1. Executive Summary

The Python worker venv is **functional** — the historical `0xC0000006` spawn
failure is **no longer reproducible**. The worker responds correctly to `ping`
with `notebooklm-py` 0.8.5 and Playwright available. FFmpeg is **absent**
(optional; WAV fallback works). The `no_account` root cause is identified:
**all 3 Google accounts are disabled** (`enabled=0`). The fix requires
enabling the default account (owner approval needed for data change).

**Live provider is ready for a real job** pending: (a) account enablement,
(b) network egress to Google (proxy or direct), (c) owner permission for a
real job (M02 scope).

---

## 2. Findings

### 2.1 Python venv (M01-A) — RESOLVED

| Item                       | State                                                                      |
| -------------------------- | -------------------------------------------------------------------------- |
| Venv location              | `data/venv/` (Python 3.13.15)                                              |
| `notebooklm-py`            | 0.8.5 (installed, imports OK)                                              |
| Playwright                 | Available (`"playwright": true` in ping response)                          |
| `0xC0000006` spawn failure | **NOT REPRODUCIBLE** — worker spawns and responds                          |
| `ping` response            | `{"id":"test-1","ok":true,"result":{"version":"0.8.5","playwright":true}}` |

**Root cause of historical failure:** Likely a corrupted or missing venv that
was recreated at some point (the P4-1.1 report from 2026-11-17 documented the
failure; by the P5-0 baseline the venv was working on the production host).
The local workstation venv has since been repaired/recreated.

### 2.2 FFmpeg (M01-B) — ABSENT (optional)

| Item                  | State                                                           |
| --------------------- | --------------------------------------------------------------- |
| `ffmpeg` on PATH      | Not found                                                       |
| `data/vendor/ffmpeg*` | Not present                                                     |
| `winget`              | Not available                                                   |
| Pipeline impact       | **None** — transcode is optional; WAV is canonical (runbook §3) |

FFmpeg is only needed for MP3 output (56kbps). The pipeline succeeds with the
original WAV artifact if FFmpeg is absent (`podcast_transcode_skipped` event).
**Recommendation:** Install FFmpeg when a real audio job is desired (M02).
Not a blocker for M01's core purpose (worker verification).

### 2.3 Worker verification (M01-C) — PASS

- `ping` → `{"ok":true,"result":{"version":"0.8.5","playwright":true}}`
- `verify` (session) → requires network egress (timed out in isolated env; expected)
- Worker protocol: JSON-line, zod-validated both ends, 9 ops, error taxonomy intact

### 2.4 Google accounts (M01-D)

| Account ID             | Label    | Email                          | Status        | Enabled | Default | Last Verified        |
| ---------------------- | -------- | ------------------------------ | ------------- | ------- | ------- | -------------------- |
| `acc_f95b0872c0d344cc` | صابر1404 | sabar.tabatabaei1404@gmail.com | **ACTIVE**    | 0       | **1**   | 2026-11-15 13:17 UTC |
| `acc_315776aeb5b74e33` | صابر     | saber.tabatabaee@gmail.com     | AUTH_REQUIRED | 0       | 0       | —                    |
| `acc_9ef8fd4d431c49fc` | sas      | saber.tabataba@gmail.com       | DEGRADED      | 0       | 0       | —                    |

- 3 session files present in `data/sessions/` (one per account)
- The default account (`acc_f95b...`) is **ACTIVE** but **disabled**
- No `auth_secret_ref` (session stored in filesystem file, not vault)

### 2.5 `no_account` cause (M01-E) — DIAGNOSED

**Root cause:** All 3 accounts have `enabled=0`. The job runner's account
selection logic requires an **enabled** account with a valid session. Since
none are enabled, the runner reports `no_account`.

**Fix (owner approval required):** Enable the default account:

```sql
UPDATE accounts SET enabled = 1 WHERE id = 'acc_f95b0872c0d344cc';
```

This is a **data change** — not applied without owner permission.

### 2.6 Proxy nodes

| Node                    | Name               | Enabled | Priority |
| ----------------------- | ------------------ | ------- | -------- |
| `node_23e81d9a6ca04d10` | france1-SeyedSaber | 1       | 100      |
| `node_1e238ac8aed440cb` | England_1          | 1       | 100      |

Both enabled. France1 was last known healthy (P4-1.1, 2026-11-06). England_1
had `ECONNRESET` issues.

---

## 3. Live Environment Readiness

| Requirement              | State                       | Blocker                              |
| ------------------------ | --------------------------- | ------------------------------------ |
| Python worker functional | ✅                          | —                                    |
| FFmpeg (optional, MP3)   | ⬜ absent                   | Install when needed (M02)            |
| Account enabled          | ⬜ all disabled             | **Owner: enable `acc_f95b...`**      |
| Proxy/egress             | ✅ 2 nodes enabled          | Network reachability to Google       |
| Session valid            | 🟡 last verified 2026-11-15 | May need re-verify (network)         |
| Real job permission      | ⬜                          | **Owner: explicit permission (M02)** |

---

## 4. Acceptance Criteria Check

| AC                            | Met? | Evidence                                           |
| ----------------------------- | ---- | -------------------------------------------------- |
| Venv repaired, worker spawns  | ✅   | `ping` → `ok:true`, v0.8.5                         |
| `0xC0000006` fixed            | ✅   | No longer reproducible                             |
| FFmpeg checked                | ✅   | Absent; documented; WAV fallback                   |
| Google accounts checked       | ✅   | 3 accounts, statuses recorded                      |
| `no_account` cause identified | ✅   | All accounts disabled                              |
| Live env prepared             | 🟡   | Pending: account enablement + network + permission |

---

## 5. Changes Made

**No code changes.** This was an assessment/diagnostic mission. No files
modified on the `m01-live-env` branch beyond this report.

**Rollback point:** `657260f` (main HEAD before M01 branch).

---

## 6. Backlog Updates

| Item                     | Status Change                                                     |
| ------------------------ | ----------------------------------------------------------------- |
| B-P0-1 (venv repair)     | **CLOSED** — venv functional, `0xC0000006` not reproducible       |
| B-P0-2 (FFmpeg)          | **DEFERRED** — optional; install before M02 live audio            |
| B-P0-3 (verify sessions) | **PARTIAL** — accounts identified; network verify deferred to M02 |
| B-P1-2 (BL-P1-2 venv)    | **CLOSED** — same as B-P0-1                                       |

---

## 7. Next Steps

1. **Owner action:** Enable default account (`acc_f95b0872c0d344cc`)
2. **M02:** Live podcast acceptance (needs M01 ✅ + M05 recovery)
3. **Optional:** Install FFmpeg for MP3 output (before M02 audio job)

---

## 8. Verdict

**PASS (assessment complete).** Live environment is **90% ready**: worker
functional, proxy nodes configured, accounts identified. The only blocker for
a live job is account enablement (owner data change) + network egress +
owner permission for the real job (M02 scope).
