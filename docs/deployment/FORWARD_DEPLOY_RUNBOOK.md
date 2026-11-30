# NLO — Production Forward Deploy Runbook (M08-H)

Status: **documented, NOT executed** (`ALLOW_M08_H_PROD_DEPLOY = NO`).
This runbook is ready to execute on the production host
(`172.30.0.133`, `AI-TOOLS`) once the owner authorizes the deploy.

> **Scope:** forward-deploy the service `nlo` on `172.30.0.133` from its
> current production commit (`278273a`) to the target commit `bc6086b`
> (main after the M10-E merge). The legacy host s52 is decommissioned;
> this runbook is for the **new host only**.

---

## 0. At a glance

| Field                  | Value                                                                  |
| ---------------------- | ---------------------------------------------------------------------- |
| Production host        | `172.30.0.133` (`AI-TOOLS`)                                             |
| Service                | `nlo` (systemd), loopback port `4870`                                   |
| Current prod commit    | `278273a`                                                               |
| Target commit          | `bc6086b` (main, post-M10-E)                                            |
| Deploy mechanism       | `deploy/deploy.sh` (git-based, auto-backup, verify, rollback)          |
| DB                     | `data/nlo.sqlite` (SQLite, git-ignored)                                |
| Rollback risk          | **LOW** — all changes additive; no destructive migrations             |
| Test baseline          | 666/666 passing on the target branch                                   |

---

## 1. Pre-deploy checklist

Run every item on the production host **before** starting the deploy.
Record the output in the deploy log (no secrets).

### 1.1 Verify production state

```bash
# Service must be active
systemctl status nlo

# Liveness — expect 200 with {"ok":true,...}
curl -s http://127.0.0.1:4870/api/health

# Readiness — expect "ready":true, provider configured, proxy runtime available
curl -s http://127.0.0.1:4870/api/health/ready
```

### 1.2 Check the current commit

```bash
cd /opt/nlo
git log --oneline -1
# Expected: 278273a  (current production commit)
git status --porcelain --untracked-files=no
# Expected: empty (clean tree) — the deploy script aborts otherwise
```

### 1.3 Verify backup directory exists

The deploy script auto-backs up `data/nlo.sqlite` + `.env` to
`data/backups/` before any file change. Confirm the directory is present:

```bash
ls -la /opt/nlo/data/backups/
```

If the directory does not exist, the script creates it automatically.
No manual action required, but note it in the deploy log.

---

## 2. Deploy steps

### Option A: Deploy script (recommended)

```bash
cd /opt/nlo
git fetch origin
git checkout bc6086b
bash deploy/deploy.sh bc6086b
```

The script performs, in order (see [`deploy/deploy.sh`](../../deploy/deploy.sh)):

| Step | Action                                                                                                        |
| ---- | -------------------------------------------------------------------------------------------------------------- |
| 1    | `git fetch origin`; resolve target; warn if not on `origin/main`                                               |
| 2    | Refuse if tracked working tree is dirty                                                                        |
| 3    | Prerequisite warnings: service active, `.env` present, `data/vendor/xray` present                             |
| 4    | Back up `data/nlo.sqlite` + `.env` → `data/backups/` (0600, prune to 5)                                        |
| 5    | `git reset --hard <target>`                                                                                    |
| 6    | `npm ci --omit=dev` **only if** `package*.json` changed; venv sync only if `python-requirements.txt` changed   |
| 7    | `sudo systemctl restart nlo`                                                                                   |
| 8    | Verify: unit active, `/api/health`, `/api/health/ready` (`ready:true`), port 4870, journal free of new errors |
| 9    | `apps/server` vitest suite (failures reported, not fatal)                                                      |
| 10   | Record deployed commit to `data/deployed-commit`                                                               |

### Option B: Manual (equivalent)

```bash
cd /opt/nlo
git fetch origin
git checkout bc6086b
npm ci --omit=dev
npm run build
sudo systemctl restart nlo
```

### Dry run (no restart, no backup, no checkout)

```bash
NLO_DEPLOY_DRY_RUN=1 bash deploy/deploy.sh bc6086b
```

---

## 3. Post-deploy verification

Run **all** of these after the deploy script completes (the script itself
checks most of them; re-verify independently):

```bash
# 1. Service active
systemctl is-active nlo
# Expected: active

# 2. Liveness
curl -s http://127.0.0.1:4870/api/health
# Expected: {"ok":true,...}  HTTP 200

# 3. Readiness
curl -s http://127.0.0.1:4870/api/health/ready
# Expected: "ready":true, provider configured, proxyRuntime available

# 4. DB readable — list one job
curl -s "http://127.0.0.1:4870/api/jobs?limit=1"
# Expected: HTTP 200, JSON array (may be empty)

# 5. Port bound to loopback only
ss -ltnp | grep 4870
# Expected: exactly one listener on 127.0.0.1:4870

# 6. Recent journal — no new errors
journalctl -u nlo --since "5 min ago" --no-pager

# 7. Deployed commit recorded
cat /opt/nlo/data/deployed-commit
# Expected: bc6086b (short SHA)
```

---

## 4. Rollback

Rollback is a deploy. The previous good commit is printed at the top of
every `deploy/deploy.sh` run and stored in `data/deployed-commit`.

### 4.1 Roll back application code

```bash
cd /opt/nlo
# Option A: deploy script at the previous commit
ROLLBACK=1 bash deploy/deploy.sh 278273a

# Option B: manual
git checkout 278273a
npm ci --omit=dev
npm run build
sudo systemctl restart nlo
```

### 4.2 Roll back the database (only if data corruption is confirmed)

```bash
sudo systemctl stop nlo
# Choose the backup taken just before the deploy (timestamp + short SHA in name)
ls -la data/backups/nlo-*.sqlite
cp data/backups/nlo-<TIMESTAMP>-<SHA7>.sqlite data/nlo.sqlite
sudo systemctl start nlo
```

> **Caution:** DB restore is destructive to any data written since the
> backup. Use only when the new code is confirmed to have corrupted the
> schema or data. The rollback risk for this deploy is **LOW** (see §5).

---

## 5. Risk assessment

| Factor                          | Assessment                                                                                              |
| ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Commits in delta                | 21 new commits (`278273a` → `bc6086b`)                                                                     |
| Files changed                   | ~61 files, +10,354 / −194 lines                                                                           |
| Breaking API changes            | **None** — all changes are additive (new endpoints, new tools, new tables)                                |
| New features in delta           | MCP server (M07, 13 tools at `/mcp`), templates T1–T4 (M09), content intake v2, release tooling (M08)    |
| DB schema changes               | New table `content_templates` (M09, seeded idempotently at boot — no migration, no data loss)           |
| Existing data migration         | **None** — no existing columns renamed, dropped, or re-typed                                              |
| Rollback risk                   | **LOW** — additive changes only; rollback restores code without touching data                             |
| Test coverage                   | 666/666 tests passing on the target branch (unit + integration + e2e-mock)                               |
| Live verification               | **Not yet performed** — this runbook is documentation only (`ALLOW_M08_H_PROD_DEPLOY = NO`)              |

### Known non-issues

- **`content_templates` table** is created by `TemplatesRepo.seedFromCatalog()`
  at boot via a plain `CREATE TABLE IF NOT EXISTS` — no SQLite migration
  framework, no data loss. On rollback to `278273a`, the table remains in the
  DB but is unused (harmless).
- **MCP endpoint** (`/mcp`) is a new route; it does not interfere with
  existing `/api/*` routes.
- **Templates** (`/api/v1/templates`) is a new read-only route.

---

## 6. Post-deploy monitoring (first 24 h)

- Watch `journalctl -u nlo -f` for the first hour after deploy.
- Monitor webhook deliveries: `GET /api/webhooks` should show no dead-letter
  spikes.
- Verify the first real job (if any) completes and its artifacts are
  downloadable.
- Confirm `data/deployed-commit` matches the running SHA.

---

## 7. Related documents

- [`docs/deployment/s52-deploy.md`](s52-deploy.md) — canonical host-agnostic deploy procedure
- [`docs/deployment/RELEASE_PROCESS.md`](RELEASE_PROCESS.md) — release engineering process
- [`deploy/deploy.sh`](../../deploy/deploy.sh) — the deploy script
- [`docs/operations/gitlab-sync.md`](../operations/gitlab-sync.md) — dual-repo mirror policy
- [`docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`](../integrations/EXTERNAL_SERVICE_CONTRACT.md) — external service integration
