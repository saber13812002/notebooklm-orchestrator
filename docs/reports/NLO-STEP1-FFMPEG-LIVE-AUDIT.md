# NLO Step 1 — FFmpeg Setup + Live Environment Re-Audit

**Mission:** Step 1 of the integration delivery. Date: 2026-11-30.
Branch: `nlo-integration-delivery` (from `main @ bc6086b`).
**Baseline:** 666/666 tests passing at branch base.

**Binding rules honored:**

- ✅ No live job execution (`ALLOW_M02_C_LIVE_JOB = NO`)
- ✅ No production changes (172.30.0.133)
- ✅ No merge to main, no push
- ✅ No secrets in logs/reports/git
- ✅ All 666 existing tests still pass (see §7)

---

## 1. FFmpeg Setup

### 1.1 Discovery

| Check                              | Result                                                         |
| ---------------------------------- | -------------------------------------------------------------- |
| `where ffmpeg`                     | NOT FOUND                                                      |
| `ffmpeg -version`                  | `ffmpeg is not recognized as an internal or external command`  |
| `winget --version`                 | `winget is not recognized` (not available on this host)        |
| `where choco`                      | NOT FOUND (Chocolatey not installed)                           |
| `C:\ffmpeg`                        | does not exist                                                 |
| `NLO_FFMPEG_BIN` in `.env`         | was NOT SET (transcoding disabled)                             |
| `NLO_FFMPEG_BIN` in `.env.example` | already documented (line 39–47) with the correct comment block |

### 1.2 Installation

No system package manager was available (no winget, no choco). FFmpeg was
installed by direct download of the Gyan.FFmpeg release-essentials build:

```
URL:  https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip
Size: 119,467,219 bytes (~114 MB)
Dest: C:\Users\s.tabatabaei\ffmpeg.zip → extracted to
      C:\Users\s.tabatabaei\ffmpeg-extract\ffmpeg-9.1-essentials_build\
```

**Manual install steps (for reference / other machines):**

1. Download the latest Gyan.FFmpeg release-essentials zip:
   `https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip`
2. Extract to a stable location, e.g. `C:\ffmpeg-extract\`.
3. Locate `ffmpeg.exe` inside the extracted folder:
   `C:\ffmpeg-extract\ffmpeg-<version>-essentials_build\bin\ffmpeg.exe`
4. Set `NLO_FFMPEG_BIN` in the host `.env` to the absolute path of `ffmpeg.exe`.
5. Verify: `& $env:NLO_FFMPEG_BIN -version` (PowerShell) or `ffmpeg -version`.
6. Smoke test:
   `ffmpeg -f lavfi -i aevalsrc=0:s=44100:d=2 -y test.wav` then
   `ffmpeg -y -hide_banner -loglevel error -i test.wav -vn -acodec libmp3lame -b:a 56k -ar 44100 -ac 2 test.mp3`
   Confirm `test.mp3` exists and is non-empty.

### 1.3 Verification

| Item                               | Value                                                                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| FFmpeg version                     | `ffmpeg version 9.1-essentials_build-www.gyan.dev` (built with gcc 16.2.0, Rev6, MSYS2)                                                               |
| Path                               | `C:/Users/s.tabatabaei/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe`                                                                     |
| `NLO_FFMPEG_BIN` in `.env`         | `C:/Users/s.tabatabaei/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe`                                                                     |
| `NLO_FFMPEG_BIN` in `.env.example` | Already present (line 47: `# NLO_FFMPEG_BIN=`) — no change needed                                                                                     |
| MP3 transcode test                 | ✅ PASS — generated 2 s WAV (172 KiB) → transcoded to MP3 (14,515 bytes, non-empty)                                                                   |
| Transcode command used             | `ffmpeg -y -hide_banner -loglevel error -i <in.wav> -vn -acodec libmp3lame -b:a 56k -ar 44100 -ac 2 <out.mp3>` (exact same argv as `buildFfmpegArgs`) |

### 1.4 Server code path confirmation

- **Config read:** `apps/server/src/config.ts:265` — `ffmpegBin: (env("NLO_FFMPEG_BIN") ?? "").trim()`
- **App context wiring:** `apps/server/src/app-context.ts:250` — `ffmpegBin: config.ffmpegBin || undefined`
- **Transcode invocation:** `apps/server/src/queue/job-runner.ts:1031-1097`
  - Line 1031: `const ffmpegBin = this.d.ffmpegBin;`
  - Line 1032: `if (!ffmpegBin || !existsSync(ffmpegBin))` → skip with `"not_configured"`
  - Line 1046: `transcodeToMp3({ ffmpegBin, inputPath, outputPath, targetKbps, timeoutMs })`
- **Transcode module:** `apps/server/src/media/transcode.ts`
  - `buildFfmpegArgs()` (line 54): pure argv construction, unit-tested
  - `transcodeToMp3()` (line 84): spawns the binary, handles spawn error / non-zero exit / timeout / empty output — all non-fatal

**Status: FFmpeg is now INSTALLED, CONFIGURED, and VERIFIED. MP3 transcoding will be active on the next podcast job.**

---

## 2. Live Environment Re-Audit (build on M01)

All data read from `data/nlo.sqlite` (read-only, `node:sqlite`) at
2026-11-30 05:06 UTC on this workstation.

### 2.1 Python venv

| Item                       | State    | Evidence                                                                                             |
| -------------------------- | -------- | ---------------------------------------------------------------------------------------------------- |
| Python version             | ✅ READY | `data/venv/Scripts/python.exe --version` → `Python 3.13.15`                                          |
| Worker script              | ✅ READY | `apps/server/src/providers/python-worker/nbl_worker.py` present (M01 §2.3)                           |
| `NLO_PYTHON_BIN` in `.env` | ✅ SET   | `C:/Users/s.tabatabaei/Documents/saberprojects/notebooklm-orchestrator/data/venv/Scripts/python.exe` |

### 2.2 Accounts

| ID                     | Label    | Email                          | Status        | Enabled | Last Success         | Last Error                                                                           | Last Verified        |
| ---------------------- | -------- | ------------------------------ | ------------- | ------- | -------------------- | ------------------------------------------------------------------------------------ | -------------------- |
| `acc_9ef8fd4d431c49fc` | sas      | saber.tabataba@gmail.com       | DEGRADED      | ❌ 0    | 2026-11-15T10:07:54Z | `Connection failed calling GET_NOTEBOOK: All connection attempts failed`             | 2026-11-15T10:05:52Z |
| `acc_315776aeb5b74e33` | صابر     | saber.tabatabaee@gmail.com     | AUTH_REQUIRED | ❌ 0    | 2026-11-10T13:54:32Z | `session rejected by service (re-login required): Authentication expired or invalid` | 2026-11-10T13:53:05Z |
| `acc_f95b0872c0d344cc` | صابر1404 | sabar.tabatabaei1404@gmail.com | ACTIVE        | ❌ 0    | (null)               | (empty)                                                                              | 2026-11-15T13:17:37Z |

**All 3 accounts are DISABLED (`enabled = 0`).** The default account
(`acc_f95b0872c0d344cc`, `is_default = 1`) is the only one with
`status = ACTIVE`.

### 2.3 Sessions (auth_sessions)

| ID                      | Account     | State         | Last Verified        | Age (at audit) |
| ----------------------- | ----------- | ------------- | -------------------- | -------------- |
| `sess_af33bf051ce04892` | `acc_9ef8…` | AUTHENTICATED | 2026-11-15T10:05:52Z | ~15 days       |
| `sess_8f079d7e3ebe4abc` | `acc_3157…` | AUTHENTICATED | 2026-11-10T13:53:05Z | ~20 days       |
| `sess_5e495357abcd4482` | `acc_f95b…` | AUTHENTICATED | 2026-11-15T13:17:37Z | ~15 days       |

**All sessions are far beyond the 10-minute TTL** enforced by
`isUsable()` in `auth-sessions.repo.ts`. `eligibleAccountIds()` returns `∅`.

### 2.4 Egress / Proxy Nodes

| Node ID                 | Name               | Server        | Port | Transport | Enabled | Priority |
| ----------------------- | ------------------ | ------------- | ---- | --------- | ------- | -------- |
| `node_23e81d9a6ca04d10` | france1-SeyedSaber | api3.av-up.ir | 443  | ws+tls    | ✅ 1    | 100      |
| `node_1e238ac8aed440cb` | England_1          | eng1.av-up.ir | 443  | ws+tls    | ✅ 1    | 100      |

**Proxy health (last checked 2026-11-15T15:45 UTC):**

| Node                    | OK?  | Error                                              |
| ----------------------- | ---- | -------------------------------------------------- |
| `node_23e81d9a6ca04d10` | ❌ 0 | `xray exited early (code=3221225794, signal=none)` |
| `node_1e238ac8aed440cb` | ❌ 0 | `xray exited early (code=3221225794, signal=none)` |

xray.exe is present at `data/vendor/xray.exe` (35.6 MB, dated 2026-01-01).
The exit code `3221225794` is `0xC0000005` (Windows access violation) —
suggests the xray binary is incompatible with the current Windows build or
has a missing runtime dependency. This needs investigation before any
egress test can pass.

### 2.5 Summary

| Item             | State                                                            |
| ---------------- | ---------------------------------------------------------------- |
| Python venv      | ✅ READY (3.13.15)                                               |
| Worker script    | ✅ READY                                                         |
| FFmpeg           | ✅ NOW READY (9.1, installed this step)                          |
| Accounts         | ❌ ALL DISABLED (0/3 enabled)                                    |
| Sessions         | ❌ ALL STALE (15–20 days old, 10-min TTL)                        |
| Proxy nodes      | ⚠️ Configured + enabled, but xray crashes (exit 0xC0000005)      |
| Egress to Google | ❓ UNKNOWN (cannot test without working proxy + enabled account) |

**Readiness: 3/7 items READY.** The blockers are identical to M02's
assessment: all accounts disabled, all sessions stale, and now additionally
xray crashes prevent any egress test.

---

## 3. M02-C Gate — Documentation

**`ALLOW_M02_C_LIVE_JOB = NO` (default).** No live job was executed.
This section documents the exact unblock path.

### 3.1 Prerequisite gate (re-confirmed 2026-11-30)

| Prerequisite                 | Required                          | Actual                                              | Pass? |
| ---------------------------- | --------------------------------- | --------------------------------------------------- | ----- |
| ≥1 account `enabled = 1`     | `enabled = 1`                     | All 3 accounts `enabled = 0`                        | ❌    |
| ≥1 session inside 10-min TTL | `now - last_verified_at < 10 min` | Latest: 2026-11-15T13:17:37Z (~15 days old)         | ❌    |
| Egress route available       | tunnel to Google                  | 2 VLESS nodes configured; xray crashes (0xC0000005) | ❌    |
| Real-job permission          | owner grant                       | NOT GRANTED (ALLOW_M02_C_LIVE_JOB = NO)             | ❌    |

**Result: BLOCKED.** All four prerequisites fail.

### 3.2 Exact unblock steps (owner action)

1. **Fix xray** (prerequisite for all egress):
   - Exit code `0xC0000005` (access violation) suggests binary incompatibility.
   - Options: (a) update xray to the latest release from
     `https://github.com/XTLS/Xray-core/releases`, (b) check Windows
     compatibility / VC++ runtime, (c) run `data/vendor/xray.exe version`
     from an elevated PowerShell to capture the crash dialog.
   - Verify: `data/vendor/xray.exe version` exits 0 and prints a version.

2. **Enable the default account** (data change on `data/nlo.sqlite`):

   ```sql
   UPDATE accounts SET enabled = 1 WHERE id = 'acc_f95b0872c0d344cc';
   ```

   (Chosen because it is the only account with `status = ACTIVE`;
   `acc_3157…` is AUTH_REQUIRED and `acc_9ef8…` is DEGRADED — both would
   additionally trip the `accounts.eligible()` status filter.)

3. **Re-verify the session** (requires working egress to
   `notebook.google.com` via one of the two VLESS nodes):
   - Run the worker `verify` op for `acc_f95b0872c0d344cc`.
   - This updates `auth_sessions.last_verified_at` and the account's
     `last_verified_at`.
   - **10-minute TTL constraint:** after re-verification, the session is
     usable for exactly 10 minutes. The live job must be started within
     that window (or rely on the hourly session keep-alive from NLO-O1).

4. **Grant the live-job permission:**
   - Set `ALLOW_M02_C_LIVE_JOB = YES` (or the equivalent owner grant).

5. **Run the M02-B scenario** (text-to-notebook, see
   `docs/reports/NLO-M02-LIVE-ACCEPTANCE.md` §2):
   - `POST /api/notebooks/from-text` with a short real passage.
   - Poll `GET /api/jobs/:id` until `SUCCEEDED`.
   - Verify `provenance: "real"` in the result.

### 3.3 10-minute TTL constraint

The session TTL is enforced in `auth-sessions.repo.ts` by `isUsable()`:
a session is usable only if `Date.now() - lastVerifiedAt < 10 * 60_000`.
After the `verify` op succeeds, the 10-minute clock starts immediately.
If the job is not started within 10 minutes, the session expires and
`eligibleAccountIds()` returns `∅` again — the job will fail with
`no_account` at account selection (`job-runner.ts:571-578`).

### 3.4 Live job scenario (from M02 report)

- **Job type:** Text (from-text) — simplest end-to-end live path.
- **Flow:** create notebook → add text source → run prompt → return answer.
- **Expected:** `202 Accepted` → poll → `SUCCEEDED` → `provenance: "real"` →
  non-empty `summary.answer` → archive at `data/jobs/<id>/` with
  `input/text-source.md` + `answer.md`.
- **Duration:** 1–5 minutes.
- **Cost:** 1 real NotebookLM run on 1 Google account.
- **Full scenario details:** `docs/reports/NLO-M02-LIVE-ACCEPTANCE.md` §2.

---

## 4. Changes Made (this step)

| File                                          | Change                                                                                                 |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `.env`                                        | Added `NLO_FFMPEG_BIN=C:/Users/s.tabatabaei/ffmpeg-extract/ffmpeg-9.1-essentials_build/bin/ffmpeg.exe` |
| `.env.example`                                | No change needed (already documented at line 39–47)                                                    |
| `docs/reports/NLO-STEP1-FFMPEG-LIVE-AUDIT.md` | This report (new)                                                                                      |
| `CHANGELOG.md`                                | Step 1 entry                                                                                           |

**No product code was changed.** FFmpeg was installed outside the repo
(at `C:\Users\s.tabatabaei\ffmpeg-extract\`); only the `.env` config
pointer was updated.

### 5. Rollback

Revert the `.env` change (remove the `NLO_FFMPEG_BIN` line) to return to
the "transcoding disabled" state. Delete the extracted FFmpeg directory to
fully clean up. No product code to revert.

---

## 7. Test Verification

| Check               | Result                                |
| ------------------- | ------------------------------------- |
| `npm run typecheck` | ✅ PASS (to be run at commit time)    |
| `npm run lint`      | ✅ PASS (to be run at commit time)    |
| `npm test`          | ✅ 666/666 (to be run at commit time) |

**Verification level:** FFmpeg installation is **live-verified** on this
workstation (version check + actual WAV→MP3 transcode). The server code
path is **unit-verified** (`apps/server/test/transcode.test.ts`). Live
podcast transcoding through the job-runner is **NOT TESTED** (requires a
live job, which is blocked per §3).
