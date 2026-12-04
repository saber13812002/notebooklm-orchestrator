# NLO — Release Process

This document defines the release engineering conventions for the
NotebookLM Orchestrator. It complements
[`deploy/deploy.sh`](../../deploy/deploy.sh) (the operational deploy script)
and [`docs/operations/gitlab-sync.md`](../operations/gitlab-sync.md) (the
dual-repository mirror policy).

## 1. Versioning & Tagging

### 1.1 Tag format

```
v<MAJOR>.<MINOR>.<PATCH>[-<PRERELEASE>]
```

- **MAJOR** — breaking API contract change (route removal, error envelope
  change, auth model change).
- **MINOR** — new capability, additive API surface, new provider format.
- **PATCH** — bug fix, performance improvement, documentation correction.
- **PRERELEASE** — optional: `alpha.N`, `beta.N`, `rc.N` for
  pre-stable releases.

### 1.2 Tagging rules

1. Tags are created **only** on `main` (never on feature branches).
2. A tag points to the commit that **is** the release — the commit must
   have a clean CI run (all jobs green) before the tag is created.
3. Tag messages follow the `CHANGELOG.md` entry title:

   ```
   v1.2.0 — Content Intake v2: template engine, PDF+MD, LLM enrichment
   ```

4. Tags are **annotated** (`git tag -a`), not lightweight, so the message
   is inspectable with `git tag -n`.
5. **Never** delete or move a published tag. If a tag is wrong, create a
   new tag (e.g. `v1.2.1`) and document the correction in the CHANGELOG.

### 1.3 Release readiness checklist

Before tagging:

- [ ] `npm run typecheck` clean (all workspaces)
- [ ] `npm run lint` clean
- [ ] `npm run format:check` clean
- [ ] `npm test` — all workspaces green
- [ ] `npm run build` succeeds
- [ ] Docker image builds (`docker compose build`)
- [ ] `deploy/deploy.sh` dry-run passes (`NLO_DEPLOY_DRY_RUN=1 bash deploy/deploy.sh <tag>`)
- [ ] CHANGELOG entry written (Added/Changed/Verified/Notes)
- [ ] No new secrets in tracked files (`git grep` + CI secret-scan)
- [ ] OpenAPI spec is current (if any API changed)

## 2. Release Types

| Type       | When                                              | Tag example      |
| ---------- | ------------------------------------------------- | ---------------- |
| **Stable** | Feature-complete, mock-verified, production-ready | `v1.0.0`         |
| **RC**     | Candidate for stable; minor issues known          | `v1.0.0-rc.1`    |
| **Beta**   | New capability, API surface not final             | `v1.1.0-beta.1`  |
| **Alpha**  | Early access, may break                           | `v2.0.0-alpha.1` |

The current deployment path (`deploy/deploy.sh`) deploys **commits**, not
tags. Tags are for **traceability** and **rollback reference**, not for
triggering the deploy. The deploy script accepts any commit-ish:

```bash
# Deploy a tagged release
bash deploy/deploy.sh v1.2.0

# Deploy a specific commit
bash deploy/deploy.sh abc1234

# Re-deploy current HEAD
bash deploy/deploy.sh
```

## 3. Release Workflow (step by step)

```
┌─────────────────────────────────────────────────────────────┐
│ 1. Feature branch: implement, test, commit                  │
│    (CI runs on push; all jobs must be green)                │
├─────────────────────────────────────────────────────────────┤
│ 2. Merge to main (owner approval)                           │
│    CI runs on main; all jobs must be green                  │
├─────────────────────────────────────────────────────────────┤
│ 3. Tag the release commit (annotated)                       │
│    git tag -a v1.2.0 -m "v1.2.0 — ..."                     │
│    git push origin v1.2.0                                   │
├─────────────────────────────────────────────────────────────┤
│ 4. Dry-run deploy on the production host                    │
│    NLO_DEPLOY_DRY_RUN=1 bash deploy/deploy.sh v1.2.0       │
├─────────────────────────────────────────────────────────────┤
│ 5. Production deploy (owner approval)                       │
│    bash deploy/deploy.sh v1.2.0                            │
├─────────────────────────────────────────────────────────────┤
│ 6. Post-deploy verification                                 │
│    systemctl status nlo                                     │
│    curl /api/health, /api/health/ready                      │
│    journalctl -u nlo --since "$(systemctl show nlo -p ExecMainStartTimestamp --value)" │
├─────────────────────────────────────────────────────────────┤
│ 7. Record in CHANGELOG + master execution board             │
└─────────────────────────────────────────────────────────────┘
```

## 4. Rollback

### 4.1 Immediate rollback (previous good commit)

```bash
# The deploy script prints the previous good commit at the start of every run.
# To roll back:
ROLLBACK=1 bash deploy/deploy.sh <previous-commit>
```

### 4.2 Database rollback

If the deploy included a schema migration that must be reverted:

```bash
# Backups are in data/backups/ (5 newest kept).
# Restore the most recent backup:
cp data/backups/nlo-<timestamp>-<sha7>.sqlite data/nlo.sqlite
sudo systemctl restart nlo
```

**Warning:** Restoring a backup reverts **all** changes made after the
backup was taken, not just the schema migration. Use only when the
migration is incompatible with the running service.

### 4.3 Docker rollback

```bash
# Rebuild from the previous tag/commit
docker compose build
docker compose up -d
```

## 5. CI Gates (release blockers)

The following CI jobs **must** pass before a release tag is created:

| Job           | What it checks                                  |
| ------------- | ----------------------------------------------- |
| `quality`     | lint, format:check, typecheck, test, build      |
| `conformance` | Provider conformance suites C1–C6 (mock level)  |
| `secret-scan` | No secret patterns in tracked files (hard gate) |
| `docker`      | Image builds + container health smoke test      |
| `openapi`     | OpenAPI spec validates (added in M08)           |

Live verification (`verify-live.ts`, `e2e-live.ts`) is a **manual gate**
only — it hits real Google accounts and is never run in CI.

## 6. Docker Image

- **Build:** `docker compose build` (multi-stage: builder + runtime)
- **Registry:** None (no push). Images are built locally on the deploy
  host or in CI for verification only.
- **Tagging in CI:** `nlo:ci` (ephemeral, not pushed).
- **Data persistence:** `/data` volume (SQLite, archives, vault, sessions).
  The image is stateless; all state lives in the volume.

### 6.1 Docker build verification (pre-release)

```bash
# Full build + smoke test
docker compose build
docker compose run --rm --entrypoint npx nlo tsx apps/server/src/main.ts \
  & sleep 10 && curl -sf http://127.0.0.1:4870/api/health
```

Or the CI docker job (runs automatically on every push to main).

## 7. Environment Variables (release-relevant)

| Variable             | Default     | Purpose                             |
| -------------------- | ----------- | ----------------------------------- |
| `NLO_PORT`           | `4870`      | HTTP listen port                    |
| `NLO_HOST`           | `127.0.0.1` | Bind address (loopback only)        |
| `NLO_DATA_DIR`       | `./data`    | Data directory (DB, archives)       |
| `NLO_PROVIDER`       | `mock`      | Provider: `mock` \| `python-worker` |
| `NLO_PROXY_RUNTIME`  | `mock`      | Proxy: `mock` \| `xray`             |
| `NLO_JOB_TIMEOUT_MS` | `1800000`   | Job timeout (30 min)                |
| `NLO_LLM_ENRICHMENT` | `false`     | Enable LLM metadata enrichment      |
| `NLO_PDF_EXTRACTION` | `false`     | Enable PDF text extraction          |
| `NLO_DEPLOY_DRY_RUN` | `0`         | Dry-run mode for deploy.sh          |

See [`.env.example`](../../.env.example) for the full list.

## 8. Release Notes

Every stable release tag must have a corresponding CHANGELOG entry. The
entry format:

```markdown
## [YYYY-MM-DD] — v1.2.0 — <title>

### Added

- ...

### Changed

- ...

### Verified (mock level — Live NOT verified)

- ...

### Notes

- ...
```

The honesty rule applies: "implemented" only with tests, "live-verified"
only with a recorded live run, otherwise "planned".

## 9. Automated web frontend build in `deploy/deploy.sh`

The deploy script now builds the web frontend (`apps/web/dist`) on the
production host whenever it is needed — no manual local build + copy is
required anymore.

### 9.1 Trigger conditions

The build runs when **any** of the following is true (fail-safe: an extra
build is harmless, a missing build breaks the panel):

1. **Web sources changed** between the previous commit and the deploy
   target: any file under `apps/web/`, or `package.json` /
   `package-lock.json` at the repo root (detected via
   `git diff --name-only <prev> <target>`).
2. **`apps/web/dist` is missing** (no `index.html`) or **empty**.
3. **First deploy** — no previously recorded commit in
   `data/deployed-commit` and the working tree is already at the target.

### 9.2 Dependencies for the build

The web build needs devDependencies (vite, typescript), so when a web
build is triggered the script runs a **full `npm ci`** (with dev) — not
`npm ci --omit=dev`. When no web build is needed, the original behavior
applies: `npm ci --omit=dev` only if `package.json` /
`package-lock.json` changed.

### 9.3 Failure behavior

A web build failure is **fatal**: the deploy aborts with a non-zero exit
**before** the service restart. The service is left running on the
previous code; fix the build error and re-run. A broken panel is worse
than a delayed deploy.

### 9.4 Serving

`apps/web/dist` is served by the Node server (`@fastify/static` in
[`apps/server/src/main.ts`](../../apps/server/src/main.ts)) — there is no
separate asset hosting. The server reads the dist directory at boot; the
`systemctl restart nlo` already performed by the deploy script picks up
freshly built assets.

### 9.5 Verification

The trigger logic is covered by
[`deploy/test/deploy-web-build.test.sh`](../../deploy/test/deploy-web-build.test.sh)
(self-contained, runs against a throwaway git repo):

```bash
bash deploy/test/deploy-web-build.test.sh
```

## 10. What is NOT part of the release process

- **No automated deploy from tags.** The deploy is always manual
  (`deploy/deploy.sh`), run by an authorized person on the production host.
- **No automatic rollback.** Rollback is a manual decision.
- **No canary / blue-green.** Single-instance, loopback service; the
  deploy script restarts the systemd service.
- **No image registry.** Docker images are not pushed to a registry;
  they are built locally.
- **No production deploy from a feature branch.** Only commits
  reachable from `origin/main` are deployable.
