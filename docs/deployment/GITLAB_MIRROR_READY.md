# GitLab Mirror — Ready-to-Run Steps (M08-A)

Status: **documented, NOT executed** (`GITLAB_MIRROR_CONFIG = SKIP`).
All steps below are ready to run once the owner provides the required
credentials. No infrastructure changes have been made.

> **Policy:** one-way mirror, **GitHub → GitLab** (see
> [`docs/operations/gitlab-sync.md`](../operations/gitlab-sync.md) and
> `AGENTS.md` §2). Commits are never created first on GitLab. GitLab is a
> push target only.

---

## 1. Current state

| Item                                      | Status                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| `.gitlab-ci.yml` in repo                  | **Present** (from M08) — mirrors GitHub Actions: quality, conformance, secret-scan, docker |
| GitLab remote (`gitlab`)                  | **Not configured** — no `git remote` entry for `git.ai.ismc.ir`                            |
| GitLab project                            | **Not created** — no `notebooklm-orchestrator` project on `git.ai.ismc.ir`                 |
| GitLab runner                             | **Not provisioned** — pipeline will not run until a runner is registered                  |
| Secret scan                               | **Ready** — `secret-scan` job in `.gitlab-ci.yml` (same gate as GitHub CI)                 |
| GitLab instance                           | `git.ai.ismc.ir` (GitLab CE, on `172.30.0.133`)                                            |

---

## 2. What's needed from the owner

| Item                    | Detail                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| GitLab PAT              | Personal Access Token, scope **`api`**, 30–90 day expiry, for the maintainer account          |
| GitLab project namespace | The group/namespace path to create the project under (e.g. `group/nlo`)                     |
| Runner approval         | Explicit approval to provision a GitLab runner (infrastructure change, separate gate)         |

The token is used **only** to create the project and authenticate pushes.
It is stored as a masked CI/CD variable or in an untracked env file —
**never committed, never logged**.

---

## 3. Ready-to-run steps

### Step 1 — Create the GitLab project

```bash
# Replace $GITLAB_TOKEN with the value from an untracked env file.
# Never paste it into a recorded command or commit.
curl -fsS --request POST "https://git.ai.ismc.ir/api/v4/projects" \
  --header "PRIVATE-TOKEN: $GITLAB_TOKEN" \
  --header "Content-Type: application/json" \
  --data '{
    "path": "notebooklm-orchestrator",
    "name": "notebooklm-orchestrator",
    "visibility": "private",
    "description": "One-way mirror of github.com/saber13812002/notebooklm-orchestrator (source of truth: GitHub)",
    "default_branch": "main"
  }'
```

Expected: `201 Created`. Record the project `id`, `web_url`, and
`ssh_url_to_repo` in this file (no secrets).

### Step 2 — Add the remote and push the initial mirror

```bash
cd /opt/nlo   # or the working repo directory

# HTTPS (with token embedded for one-time push, then removed):
git remote add gitlab https://git.ai.ismc.ir/<group>/notebooklm-orchestrator.git

# OR SSH (port 2222 on this GitLab instance):
# git remote add gitlab git@git.ai.ismc.ir:<group>/notebooklm-orchestrator.git

git fetch gitlab --prune   # expect: empty/new remote
git push gitlab main --follow-tags   # initial mirror
```

> If the GitLab instance uses a self-signed or internal CA, verify the
> certificate first. Do **not** blanket-disable TLS verification; configure
> `http.<url>.extraHeader` or the CA bundle instead.

### Step 3 — Ongoing mirror (manual, one-way)

After each merge to `origin/main`:

```bash
git push gitlab main
```

Automation (optional, later): a cron that runs `git fetch origin &&
git push gitlab main` when `origin/main` is ahead of `gitlab/main`.
Append-only pushes only — **no force-push automation**.

### Step 4 — GitLab CI

`.gitlab-ci.yml` is already committed and mirrors
`.github/workflows/ci.yml`:

| Job          | Stage   | What it runs                                                          |
| ------------ | ------- | --------------------------------------------------------------------- |
| `quality`    | quality | `npm ci` → lint → format:check → typecheck → test → build → OpenAPI  |
| `conformance`| quality | C1–C6 provider conformance suites (mock level; C7 is live, never CI)  |
| `secret-scan`| quality | git-grep gate over tracked files (no new dependency)                  |
| `docker`     | docker  | `docker build` + smoke test (gated behind `BUILD_DOCKER=1`)           |

**No runner has been created.** Once the owner provisions a runner:

1. Register the runner for this project (tag it, e.g. `nlo`).
2. If the docker stage should run, set the `BUILD_DOCKER=1` CI/CD variable.
3. Store `$GITLAB_TOKEN` (or a dedicated deploy token with
   `read_repository`/`write_repository`) as a **masked, protected** CI/CD
   variable — never in the repo.

### Step 5 — Verification checklist

- [ ] Project exists, `visibility=private`, description states mirror role
- [ ] `git ls-remote gitlab main` shows the same SHA as `origin/main`
- [ ] `gitlab` remote present locally; `origin` unchanged
- [ ] Token used only interactively / as CI variable; `git status` clean of secret files
- [ ] First internal pipeline (once runner exists): quality stage green

---

## 4. What's blocked

| Item                    | Blocker                                              |
| ----------------------- | ---------------------------------------------------- |
| Project creation        | Owner PAT (scope `api`)                               |
| First mirror push       | Project must exist first                              |
| CI pipeline             | Runner must be provisioned (infrastructure approval)  |

**No code changes are needed** — `.gitlab-ci.yml` is already committed and
valid. Once the token and runner are available, only the one-time setup
steps in §3 are required.

---

## 5. Related documents

- [`docs/operations/gitlab-sync.md`](../operations/gitlab-sync.md) — full mirror policy + evidence
- [`AGENTS.md`](../../AGENTS.md) §2 — dual-repository policy
- [`.gitlab-ci.yml`](../../.gitlab-ci.yml) — the CI pipeline (ready, not active)
