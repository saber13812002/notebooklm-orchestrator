# NLO — Backup & Restore Runbook

This runbook covers backup and restore of the NLO production data on the
current host (`172.30.0.133`). It applies to the systemd deployment
(`systemctl nlo`), not the Docker Compose local setup (which has its own
`./data` volume).

## 1. What to back up

| Path              | What                                                        | Frequency                                                      | Retention                           |
| ----------------- | ----------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------- |
| `data/nlo.sqlite` | Main database (jobs, accounts, tokens, events, artifacts)   | Every deploy (automated by `deploy/deploy.sh`) + weekly manual | 5 per kind (auto), 30 days (manual) |
| `.env`            | Environment config (no secrets — secrets are in vault)      | Every deploy (automated)                                       | 5 (auto)                            |
| `data/archives/`  | Job archives (uploaded audio, documents, generated outputs) | Daily (cron)                                                   | 30 days                             |
| `data/vault/`     | Encrypted credential store (AES-256-GCM)                    | Daily (cron)                                                   | 30 days                             |
| `data/sessions/`  | Auth session files (0700)                                   | Daily (cron)                                                   | 7 days                              |
| `data/backups/`   | Deploy-time backups (sqlite + .env)                         | Every deploy                                                   | 5 (auto)                            |
| `data/venv/`      | Python virtualenv (recreatable)                             | On change                                                      | —                                   |
| `data/vendor/`    | xray binary + geo files (recreatable)                       | On change                                                      | —                                   |

### 1.1 What NOT to back up

- `node_modules/` — recreatable via `npm ci`
- `apps/web/dist/` — recreatable via `npm run build`
- `data/venv/` — recreatable via `python3 -m venv` + `pip install`
- `data/vendor/` — recreatable per `docs/deployment/s52-deploy.md` §vendor

## 2. Automated backup (deploy-time)

`deploy/deploy.sh` automatically backs up before every deploy:

```bash
# On every deploy, the script:
# 1. Copies data/nlo.sqlite → data/backups/nlo-<timestamp>-<sha7>.sqlite
# 2. Copies .env → data/backups/env-<timestamp>-<sha7>.env (chmod 600)
# 3. Keeps the 5 newest of each kind
```

This is sufficient for **deploy rollback** but does NOT cover:

- Archive files (job uploads/outputs)
- Vault (encrypted credentials)
- Sessions
- Downtime between deploys

## 3. Manual backup (recommended: daily via cron)

### 3.1 Full backup script

Create `scripts/backup.sh` (or add to an existing cron):

```bash
#!/usr/bin/env bash
# NLO — full backup (run daily via cron)
# Usage: bash scripts/backup.sh
# Destination: /backup/nlo/ (adjust per host)
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKUP_DEST="${NLO_BACKUP_DEST:-/backup/nlo}"
TS=$(date -u +%Y%m%dT%H%M%SZ)
STAMP="nlo-backup-${TS}"

mkdir -p "$BACKUP_DEST"

# 1. Database (hot copy via sqlite3 .backup if available, else cp)
if command -v sqlite3 >/dev/null 2>&1 && [ -f "$REPO/data/nlo.sqlite" ]; then
  sqlite3 "$REPO/data/nlo.sqlite" ".backup '$BACKUP_DEST/$STAMP.sqlite'"
else
  cp "$REPO/data/nlo.sqlite" "$BACKUP_DEST/$STAMP.sqlite"
fi

# 2. Archives (job uploads + outputs)
if [ -d "$REPO/data/archives" ]; then
  tar czf "$BACKUP_DEST/$STAMP-archives.tar.gz" \
    -C "$REPO/data" archives
fi

# 3. Vault (encrypted credentials — 0600 key)
if [ -d "$REPO/data/vault" ]; then
  tar czf "$BACKUP_DEST/$STAMP-vault.tar.gz" \
    -C "$REPO/data" vault
  chmod 600 "$BACKUP_DEST/$STAMP-vault.tar.gz"
fi

# 4. Sessions (auth state — 0700)
if [ -d "$REPO/data/sessions" ]; then
  tar czf "$BACKUP_DEST/$STAMP-sessions.tar.gz" \
    -C "$REPO/data" sessions
  chmod 600 "$BACKUP_DEST/$STAMP-sessions.tar.gz"
fi

# 5. .env (no secrets — secrets are in vault)
if [ -f "$REPO/.env" ]; then
  cp "$REPO/.env" "$BACKUP_DEST/$STAMP.env"
  chmod 600 "$BACKUP_DEST/$STAMP.env"
fi

# 6. Record the commit SHA
COMMIT=$(git -C "$REPO" rev-parse --short HEAD)
echo "$COMMIT" > "$BACKUP_DEST/$STAMP.commit"

# 7. Retention: keep 30 days of daily backups
find "$BACKUP_DEST" -name "nlo-backup-*" -mtime +30 -delete

echo "backup complete: $STAMP (commit: $COMMIT)"
du -sh "$BACKUP_DEST/$STAMP."* "$BACKUP_DEST/$STAMP.sqlite" 2>/dev/null || true
```

### 3.2 Cron schedule

```cron
# /etc/cron.d/nlo-backup
0 3 * * * saber bash /path/to/repo/scripts/backup.sh >> /var/log/nlo-backup.log 2>&1
```

### 3.3 Off-host backup (recommended)

Copy the backup directory to an off-host location (NFS, rsync, S3) for
disaster recovery:

```bash
# rsync to a remote host (adjust target)
rsync -az --delete /backup/nlo/ backup-user@backup-host:/backup/nlo/
```

## 4. Restore procedures

### 4.1 Restore database (single job / recent deploy)

```bash
# 1. Stop the service
sudo systemctl stop nlo

# 2. Back up current state (safety)
cp data/nlo.sqlite "data/nlo.sqlite.pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"

# 3. Restore from the most recent deploy backup
cp data/backups/nlo-<timestamp>-<sha7>.sqlite data/nlo.sqlite

# 4. Or restore from a daily backup
cp /backup/nlo/nlo-backup-<timestamp>.sqlite data/nlo.sqlite

# 5. Start the service
sudo systemctl start nlo

# 6. Verify
curl -sf http://127.0.0.1:4870/api/health
curl -sf http://127.0.0.1:4870/api/health/ready
```

### 4.2 Restore archives (job outputs)

```bash
# 1. Stop the service
sudo systemctl stop nlo

# 2. Extract archives backup
tar xzf /backup/nlo/nlo-backup-<timestamp>-archives.tar.gz -C data/

# 3. Fix ownership (if run as different user)
chown -R saber:saber data/archives/

# 4. Start the service
sudo systemctl start nlo
```

### 4.3 Restore vault (credentials)

```bash
# 1. Stop the service
sudo systemctl stop nlo

# 2. Extract vault backup
tar xzf /backup/nlo/nlo-backup-<timestamp>-vault.tar.gz -C data/
chmod 700 data/vault/
chmod 600 data/vault/*.key data/vault/*.enc 2>/dev/null || true

# 3. Start the service
sudo systemctl start nlo

# 4. Verify: check account status
#    (via API: GET /api/accounts)
```

### 4.4 Full restore (disaster recovery — fresh host)

```bash
# 1. Install prerequisites (Node 22, Python 3, xray vendor)
#    See docs/deployment/s52-deploy.md

# 2. Clone the repository
git clone git@github.com:saber13812002/notebooklm-orchestrator.git
cd notebooklm-orchestrator
git checkout <commit-from-backup>

# 3. Install dependencies
npm ci --omit=dev

# 4. Restore data
mkdir -p data
cp /backup/nlo/nlo-backup-<timestamp>.sqlite data/nlo.sqlite
tar xzf /backup/nlo/nlo-backup-<timestamp>-archives.tar.gz -C data/
tar xzf /backup/nlo/nlo-backup-<timestamp>-vault.tar.gz -C data/
tar xzf /backup/nlo/nlo-backup-<timestamp>-sessions.tar.gz -C data/
cp /backup/nlo/nlo-backup-<timestamp>.env .env

# 5. Fix permissions
chmod 600 .env data/vault/*.key 2>/dev/null || true
chmod 700 data/sessions/ 2>/dev/null || true

# 6. Install systemd service
sudo install -m 644 deploy/systemd/nlo.service /etc/systemd/system/nlo.service
sudo systemctl daemon-reload
sudo systemctl enable --now nlo

# 7. Verify
systemctl status nlo
curl -sf http://127.0.0.1:4870/api/health
curl -sf http://127.0.0.1:4870/api/health/ready
```

### 4.5 Restore from Docker volume (local dev)

```bash
# The Docker Compose setup uses ./data as a bind mount.
# To restore:
docker compose down
# Restore files into ./data/
docker compose up -d
```

## 5. Verification after restore

After any restore, run:

```bash
# 1. Service is active
systemctl is-active nlo

# 2. Health endpoints
curl -sf http://127.0.0.1:4870/api/health
curl -sf http://127.0.0.1:4870/api/health/ready

# 3. Port is listening
ss -ltn | grep 4870

# 4. No new errors in journal
JOURNAL_START=$(systemctl show nlo -p ExecMainStartTimestamp --value)
journalctl -u nlo --since "$JOURNAL_START" --no-pager | grep -iE 'error|exception|fatal'

# 5. Job count sanity check (compare to pre-restore)
#    (via API: GET /api/v1/jobs?limit=1)
```

## 6. Backup testing (quarterly)

**A backup that has not been tested is not a backup.** Perform a restore
test at least quarterly:

1. Create a fresh temporary directory.
2. Restore the latest backup into it.
3. Verify the database opens (`sqlite3 nlo.sqlite ".tables"`).
4. Verify archive files are readable (`file` command on a sample).
5. Verify vault key permissions (0600).
6. Record the test result in `docs/reports/` (date, backup timestamp, outcome).

## 7. Security notes

- **Vault backups** contain encrypted credentials. The tarball must be
  stored with `0600` permissions and never synced to a non-encrypted
  location.
- **Session backups** contain auth state. Treat with the same sensitivity
  as vault.
- **`.env` backups** do NOT contain secrets (secrets are in the vault),
  but they do contain configuration that may reveal topology. Store with
  `0600`.
- **Off-host backups** must use encrypted transfer (SSH/rsync over SSH,
  S3 with SSE, etc.).
- **Retention:** 30 days of daily backups on-host, 90 days off-host
  (adjust per organizational policy).
