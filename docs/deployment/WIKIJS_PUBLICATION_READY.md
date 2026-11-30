# Wiki.js Publication — Ready-to-Run Steps (M08-E)

Status: **documented, NOT executed** (`WIKIJS_CONFIG = SKIP`).
All steps below are ready to run once the owner provides the Wiki.js
URL and API token. No publication has been performed.

> **Source:** 15 Markdown files in [`docs/wiki/`](../wiki/) (01–14 + README).
> These are the customer-facing documentation pages, authored as repo
> source. Publication to Wiki.js is a one-time (or re-run) push via the
> Wiki.js REST API.

---

## 1. Current state

| Item                              | Status                                                              |
| --------------------------------- | ------------------------------------------------------------------- |
| Wiki source files                 | **Present** — 15 files in `docs/wiki/` (01–14 + README.md)          |
| Wiki.js instance                  | `docs.ai.ismc.ir` (Wiki.js 2.5.307, on `172.30.0.133`)             |
| Wiki.js API token                 | **Not provided** — no token available locally                       |
| Publication                       | **Not performed** — no pages published to Wiki.js yet              |
| New integration docs (Step 4a)    | To be added to `docs/wiki/` and published in the same batch         |

---

## 2. What's needed from the owner

| Item             | Detail                                                                 |
| ---------------- | ----------------------------------------------------------------------- |
| Wiki.js URL      | Base URL, e.g. `https://docs.ai.ismc.ir` (confirm with owner)           |
| Wiki.js API token | An API token with page-create/edit permissions (Admin → API Tokens)  |

The token is used only for the publish operation. It is passed as a
`Bearer` token in the `Authorization` header — **never committed, never
logged**.

---

## 3. Ready-to-run steps

### Option A: Manual cURL (per file)

For each file in `docs/wiki/`, publish via the Wiki.js v2 Pages API:

```bash
WIKI_URL="https://docs.ai.ismc.ir"   # confirm with owner
WIKI_TOKEN="<token>"                  # from owner, untracked env

# Example: publish 01-service-introduction.md
curl -fsS -X POST "${WIKI_URL}/api/v2/pages" \
  -H "Authorization: Bearer ${WIKI_TOKEN}" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Service Introduction",
    "content": "<base64-or-raw markdown content>",
    "format": "markdown",
    "slug": "01-service-introduction"
  }'
```

> The Wiki.js v2 API expects `content` as a string. For large files,
> use `jq` to build the JSON payload from the file to avoid shell
> escaping issues:

```bash
# Build JSON payload with jq (avoids manual escaping):
jq -n \
  --arg title "Service Introduction" \
  --arg content "$(cat docs/wiki/01-service-introduction.md)" \
  --arg slug "01-service-introduction" \
  '{title: $title, content: $content, format: "markdown", slug: $slug}' | \
curl -fsS -X POST "${WIKI_URL}/api/v2/pages" \
  -H "Authorization: Bearer ${WIKI_TOKEN}" \
  -H "Content-Type: application/json" \
  -d @-
```

### Option B: Node batch-publish script (recommended)

A small Node script to publish all 15 files in one pass:

```javascript
// scripts/publish-wiki.mjs — ready-to-run (not committed yet)
// Usage: NODE_ENV=prod npx tsx scripts/publish-wiki.mjs
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const WIKI_URL = process.env.WIKI_URL ?? "https://docs.ai.ismc.ir";
const TOKEN = process.env.WIKI_TOKEN;
if (!TOKEN) {
  console.error("WIKI_TOKEN is required");
  process.exit(1);
}

const wikiDir = "docs/wiki";
const files = readdirSync(wikiDir)
  .filter((f) => f.endsWith(".md") && !f.startsWith("README"))
  .sort();

for (const file of files) {
  const content = readFileSync(join(wikiDir, file), "utf-8");
  // Derive title from filename: 01-service-introduction.md → "Service Introduction"
  const title = file
    .replace(/^\d+[-_]/, "")
    .replace(/\.md$/, "")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  const slug = file.replace(/\.md$/, "");

  const res = await fetch(`${WIKI_URL}/api/v2/pages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ title, content, format: "markdown", slug }),
  });

  if (!res.ok) {
    console.error(`FAIL ${file}: ${res.status} ${await res.text()}`);
    process.exitCode = 1;
    continue;
  }
  const data = await res.json();
  console.log(`OK   ${file} → /wiki/${data.page?.slug ?? slug}`);
}
```

Run:

```bash
export WIKI_URL="https://docs.ai.ismc.ir"
export WIKI_TOKEN="<token>"
npx tsx scripts/publish-wiki.mjs
```

> **Note:** The script above is a template. It should be committed to
> `scripts/` only when the owner is ready to execute publication.
> The token must never appear in the script or in git.

---

## 4. Page map

| File                              | Wiki.js slug                    | Title                       |
| --------------------------------- | ------------------------------- | --------------------------- |
| `01-service-introduction.md`      | `01-service-introduction`       | Service Introduction         |
| `02-quick-start.md`               | `02-quick-start`                | Quick Start                  |
| `03-jobs-create-manage.md`        | `03-jobs-create-manage`         | Jobs: Create & Manage        |
| `04-files-sources.md`             | `04-files-sources`              | Files & Sources              |
| `05-prompts-language.md`          | `05-prompts-language`           | Prompts & Language           |
| `06-processing-status.md`         | `06-processing-status`          | Processing & Status          |
| `07-outputs-download.md`          | `07-outputs-download`           | Outputs & Download           |
| `08-api-authentication.md`        | `08-api-authentication`         | API Authentication           |
| `09-api-guide.md`                 | `09-api-guide`                  | API Guide                    |
| `10-webhook-integration.md`       | `10-webhook-integration`        | Webhook Integration          |
| `11-common-errors.md`             | `11-common-errors`              | Common Errors                |
| `12-limits-capabilities.md`       | `12-limits-capabilities`        | Limits & Capabilities        |
| `13-developer-guide.md`           | `13-developer-guide`            | Developer Guide              |
| `14-deployment-operations.md`     | `14-deployment-operations`      | Deployment & Operations      |

> **New integration docs (Step 4a):** When the RAG/Bale/Telegram
> integration docs are written, add them to `docs/wiki/` (e.g.
> `15-external-integration.md`) and re-run the publish script.

---

## 5. What's blocked

| Item              | Blocker                              |
| ----------------- | ------------------------------------ |
| Publication       | Owner Wiki.js URL + API token        |
| New integration docs | Authoring (Step 4a) then publish |

**No code changes are needed** — the 15 source files are already in
`docs/wiki/`. Once the token is available, only the publish steps in §3
are required.

---

## 6. Related documents

- [`docs/wiki/README.md`](../wiki/README.md) — wiki source index
- [`docs/deployment/FORWARD_DEPLOY_RUNBOOK.md`](FORWARD_DEPLOY_RUNBOOK.md) — production deploy
- [`docs/integrations/EXTERNAL_SERVICE_CONTRACT.md`](../integrations/EXTERNAL_SERVICE_CONTRACT.md) — external service integration
