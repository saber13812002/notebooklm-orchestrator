# NLO — M08-H Production Forward Deploy Report (172.30.0.133 / AI-TOOLS)

- **Date:** 2026-12-01 (UTC)
- **Executor:** agent session (owner-authorized: `DEPLOY_PRODUCTION_M08_H = YES`)
- **Runbook:** [`docs/deployment/FORWARD_DEPLOY_RUNBOOK.md`](../deployment/FORWARD_DEPLOY_RUNBOOK.md)
- **Backup runbook:** [`docs/operations/BACKUP_RESTORE_RUNBOOK.md`](../operations/BACKUP_RESTORE_RUNBOOK.md)
- **Status:** ✅ **DEPLOYED — all smoke checks PASS**

---

## 1. Outcome summary

| Item                   | Value                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------- |
| Target commit          | `2bf4819eaf4ef460754eb087b4b754e4b08b9ba1` (= `origin/main` HEAD)                       |
| Previous good commit   | **`f96a9de`** (actual running commit — see §2 discrepancy note)                         |
| Service                | `nlo` (systemd) — `active` since restart at `2026-12-01T17:52:39Z`                      |
| Port binding           | `127.0.0.1:4870` ONLY (loopback invariant holds)                                        |
| Health / Ready         | `ok:true` / `ready:true`, provider `python-worker` configured, xray available           |
| DB migrations          | 0008, 0009, 0010 applied at boot `2026-12-01T17:52:35Z` (0001–0007 pre-existing)        |
| Test suite on host     | **525/525 passed** (39 files, run by `deploy.sh` step 9)                                |
| Pre-deploy backup      | `data/backups/pre-m08h-20261201T175143Z/` (integrity_check: ok, 422 jobs)               |
| Deploy-script backup   | `data/backups/nlo-20261201T175233Z-2bf4819.sqlite` + `env-20261201T175233Z-2bf4819.env` |
| `.env` change          | Added `NLO_RELAY_BASE_URL=https://rag.ai.ismc.ir` (additive, owner-authorized)          |
| `data/deployed-commit` | `2bf4819`                                                                               |

---

## 2. Pre-flight findings (evidence)

### 2.1 SSH connectivity

- Direct `ssh 172.30.0.133` failed: `Permission denied (publickey,password)` — the Windows box's
  default key is not authorized on that host, and the bare IP did not resolve the right user context.
- The `~/.ssh/config` entry **`Host s52` → `HostName 172.30.0.133`, `User saber`** works
  (ed25519 key authorized). All steps below were executed via `ssh s52`.

### 2.2 ⚠️ Discrepancy: host commit was `f96a9de`, not `278273a`

The task brief stated the host ran `278273a`. Actual findings:

| Evidence                         | Value                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------ |
| `git rev-parse HEAD` (host)      | `f96a9deb37003adc442e3d669b4c33668a39e7fb`                                                       |
| `data/deployed-commit` (host)    | `278273a` (stale — last written 2026-11-14 by the deploy script)                                 |
| Service `ExecMainStartTimestamp` | `Wed 2026-11-25 06:28:40 UTC` — after `f96a9de` commit time (2026-11-25 09:26 +0330 = 06:26 UTC) |
| `278273a` → `f96a9de`            | 21 commits (P3/P4/P5-1A/O1 work, all on `origin/main`)                                           |

Interpretation: the host was manually updated to `f96a9de` around Nov 25 (the auto-ops feature
"NLO-O1: hourly auto-retry" is visible in the pre-deploy journal), but `data/deployed-commit`
was not refreshed. **The safe rollback point is therefore `f96a9de`, not `278273a`.**
Both are ancestors of the target; deploying `2bf4819` moves forward from `f96a9de`.

### 2.3 Other pre-flight evidence

- Tracked working tree: **clean** (only untracked artifacts: empty `nul` file, two old
  `.bak` files from Oct 26 — `deploy.sh` ignores untracked files).
- `git fetch origin` OK; `2bf4819` resolves to a commit **on `origin/main`** (it is the tip).
- FFmpeg: `/usr/bin/ffmpeg` 6.1.1-3ubuntu5 (no `NLO_FFMPEG_BIN` in `.env` — default path used; fine).
- `NLO_RELAY_BASE_URL`: **missing** before this deploy → added (see §3.2).
- Migrations before deploy: 0001–0007 applied (0007 at 2026-11-25T06:03Z).
- Pre-existing journal noise (not deploy-related, present before and after):
  - hourly `op=verify code=invalid_input` on `acc_5a03a60bbda24085` (account verify failing —
    region/anti-abuse redirect, diagnosed in the runbook era; not introduced by this deploy).

---

## 3. Actions taken (chronological)

### 3.1 Pre-deploy backup — `data/backups/pre-m08h-20261201T175143Z/`

Hot backup per `BACKUP_RESTORE_RUNBOOK` §3.1 style:

```
drwx------  .                          (700)
-rw-------  env                         (600, 744 bytes)
-rw-------  nlo.sqlite                  (600, 5,701,632 bytes — sqlite3 .backup)
drwx------  sessions/                   (700)
drwx------  vault/                      (700)
-rw-------  vault.key                   (600, 64 bytes)
```

- `sqlite3 <backup> "PRAGMA integrity_check;"` → `ok`
- `SELECT COUNT(*) FROM jobs` → **422** (matches live job count)

### 3.2 `.env` — added relay base URL

```
NLO_RELAY_BASE_URL=https://rag.ai.ismc.ir
```

- Backed up first (in §3.1); `.env` perms `600`; size 744 → 872 bytes.
- Additive only; no existing variable touched. Required for
  `GET /api/v1/bundles/:id/relay?public=1` (X-Relay-Host contract, Step 5/7 of the
  integration delivery).

### 3.3 Deploy

```
bash deploy/deploy.sh 2bf4819eaf4ef460754eb087b4b754e4b08b9ba1
```

Key output (full transcript retained in session log):

```
[deploy] deploying: 2bf4819eaf4ef460754eb087b4b754e4b08b9ba1   (previous good deployment: 278273a)
[deploy] working tree: clean (tracked files)
[deploy] db backup:  data/backups/nlo-20261201T175233Z-2bf4819.sqlite (5656576 bytes)
[deploy] env backup: data/backups/env-20261201T175233Z-2bf4819.env
[deploy] git checkout: f96a9de -> 2bf4819
[deploy] dependencies: unchanged — skipping npm ci / venv sync
[deploy] restarting nlo
[deploy] health+ready: {"ok":true,"ready":true,...,"jobs":{"byStatus":{"FAILED":85,"NEEDS_ATTENTION":1,"SUCCEEDED":336}}}
[deploy] port 4870: listening
[deploy] journal: no new errors since restart
 Test Files  39 passed (39)
      Tests  525 passed (525)
[deploy] tests: PASS
[deploy] recorded deployed commit: 2bf4819
[deploy] DEPLOY SUCCESS: 2bf4819 chore: record merge to main + push (owner-authorized 2026-12-01)
```

- No `npm ci` / venv sync needed: `package.json` / `package-lock.json` /
  `apps/server/python-requirements.txt` unchanged in `f96a9de..2bf4819`.
- Migrations **0008, 0009, 0010 applied at boot** (`2026-12-01T17:52:35Z`):
  `0008_content_templates`, `0009_bundles`, `0010_bundles_metadata` (verified in `schema_migrations`).

### 3.4 Post-deploy smoke checks (independent re-verification)

| #   | Check                                    | Result                                                                                                                 |
| --- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| a   | `systemctl is-active nlo`                | ✅ `active`                                                                                                            |
| b   | `ss -tlnp \| grep 4870`                  | ✅ exactly one listener: `127.0.0.1:4870` (loopback invariant holds)                                                   |
| c   | `GET /api/health`                        | ✅ HTTP 200, `{"ok":true,...}`                                                                                         |
| d   | `GET /api/health/ready`                  | ✅ HTTP 200, `ready:true`, provider `python-worker` configured, `proxyRuntime: available (xray)`                       |
| e   | `GET /api/v1/openapi.json`               | ✅ HTTP 200, `application/json`, 109,345 bytes, `{"openapi":"3.0.3","info":{"title":"NotebookLM Orchestrator API",...` |
| f   | `GET /api/v1/bundle-prompts?language=fa` | ✅ HTTP 200, 1,074 bytes, `{"language":"fa","prompts":[...`                                                            |
| g   | `git rev-parse HEAD` on host             | ✅ `2bf4819eaf4ef460754eb087b4b754e4b08b9ba1`                                                                          |
| h   | `journalctl -u nlo -n 50`                | ✅ no crash-loop; see §4 for one transient worker incident                                                             |
| —   | `data/deployed-commit`                   | ✅ `2bf4819`                                                                                                           |
| —   | `schema_migrations`                      | ✅ versions 1–10 present                                                                                               |

`GET /api/v1/bundles` → 404 is expected (no bundle rows yet; the route responds to
`POST /api/v1/bundles` and `GET /api/v1/bundles/:id`).

---

## 4. Incidents / observations (post-deploy)

1. **One transient Python worker SIGABRT** at `17:53:55Z` — a worker child aborted during
   interpreter _shutdown_ (`Fatal Python error: _enter_buffered_busy ... at interpreter shutdown,
possibly due to daemon threads`, exit `SIGABRT`, `pending=0`). This is a CPython shutdown-race
   in the spawned `nbl_worker.py` child; it occurred once, `pending=0` (no in-flight op lost), and
   the supervisor handled it (pipes closed, service remained `active`, health stayed 200).
   **Not a deploy regression** (the same class of worker-shutdown warnings existed pre-deploy),
   but worth a follow-up ticket if it recurs (e.g., join daemon threads before exit in
   `nbl_worker.py`).
2. **Auto-retry sweep** re-queued 20 of the 85 `FAILED` jobs at boot (`NLO_AUTO_RETRY=1`,
   unlimited retries — the `f96a9de` feature). These jobs will keep cycling; the pre-existing
   `invalid_input` verify failures on `acc_5a03a60bbda24085` (region/anti-abuse redirect) will
   persist until that account's session/network situation is fixed. Not deploy-related.
3. **Stale `deployed-commit` before deploy** (`278273a` while `f96a9de` ran) — fixed now by the
   deploy script (records `2bf4819`). Future manual checkouts on the host should be done through
   `deploy/deploy.sh` to keep this file honest.

---

## 5. Rollback procedure (if needed)

> **Roll back code** — previous _actually-running_ good commit is **`f96a9de`** (full SHA
> `f96a9deb37003adc442e3d669b4c33668a39e7fb`), verified on the host before this deploy:

```bash
ssh s52
cd /home/saber/saberprojects/notebooklm-orchestrator
ROLLBACK=1 bash deploy/deploy.sh f96a9de
```

- The script re-runs the same verify steps and writes `f96a9de` back to `data/deployed-commit`.
- Migrations 0008–0010 are additive (`CREATE TABLE IF NOT EXISTS` style / new tables only);
  rolling back code leaves the new tables in the DB, unused and harmless (per runbook §5
  "known non-issues" — same pattern as `content_templates`).
- The `.env` `NLO_RELAY_BASE_URL` addition is inert on `f96a9de` (that commit does not read it).
  Optionally remove the two appended lines after rolling back (backup at
  `data/backups/env-20261201T175233Z-2bf4819.env`).

**Roll back the database — ONLY if corruption is confirmed** (not indicated by any evidence here):

```bash
sudo systemctl stop nlo
cp data/nlo.sqlite "data/nlo.sqlite.pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"
# Preferred: the manual pre-deploy backup (hot .backup, integrity-checked):
cp data/backups/pre-m08h-20261201T175143Z/nlo.sqlite data/nlo.sqlite
# (Alternative: the deploy-script backup data/backups/nlo-20261201T175233Z-2bf4819.sqlite,
#  taken seconds earlier by cp of the main file — use the pre-m08h one for WAL consistency.)
sudo systemctl start nlo
curl -sf http://127.0.0.1:4870/api/health && curl -sf http://127.0.0.1:4870/api/health/ready
```

Note: restoring the DB to the pre-deploy state while running `2bf4819` code is safe for
migrations (they are idempotent and will re-apply on next boot), but any jobs written since
`17:51:43Z` will be lost.

---

## 6. Verification level (honesty note, per AGENTS.md §5)

- **Verified on host (live):** service deploy, loopback binding, health/ready, OpenAPI,
  bundle-prompts, migrations, 525/525 server test suite (mock provider).
- **NOT verified in this deploy:** live NotebookLM job completion (`liveDisabled:true` in
  readiness; real egress via xray not exercised by smoke checks). The next real job run
  (e.g., one of the re-queued FAILED jobs) is the first live-path observation.

## 7. Files changed by this deploy operation

| Path                                                     | Change                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| host `/home/saber/saberprojects/notebooklm-orchestrator` | `f96a9de` → `2bf4819` (36 commits, git reset --hard by `deploy.sh` — target reachable from `origin/main`)                       |
| host `data/nlo.sqlite`                                   | migrations 0008–0010 applied at boot                                                                                            |
| host `.env`                                              | +2 lines (`NLO_RELAY_BASE_URL=https://rag.ai.ismc.ir`)                                                                          |
| host `data/backups/`                                     | + `pre-m08h-20261201T175143Z/` (manual), + `nlo-20261201T175233Z-2bf4819.sqlite`, + `env-20261201T175233Z-2bf4819.env` (script) |
| this repo                                                | + `docs/reports/NLO-M08H-FORWARD-DEPLOY-REPORT.md` (this file)                                                                  |

No secrets were printed in any output (`.env` values, vault keys, tokens all redacted/omitted).
