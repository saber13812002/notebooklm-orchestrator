# NLO Admin Panel — Diagnosis & Deployment Report (2026-12-03)

**Symptom reported:** owner could not open the NLO admin panel at
`https://ai.ismc.ir/nlo` to manage jobs; previous attempt was interrupted while
checking sudo on the host.

**Verdict:** **The panel is NOT broken — it is working end-to-end.** Every
required layer (DNS, TLS, HTML, CSS/JS assets, API proxy, SPA fallback) returns
correct responses over the public URL. No repair was needed; the issue was most
likely a prior mid-deploy state, browser cache, or the previous session
interruption. This report records the full evidence and the deployment layout
so the panel's configuration is no longer undocumented.

---

## 1. Evidence (exact outputs)

### 1.1 DNS

| Resolver                             | ai.ismc.ir               |
| ------------------------------------ | ------------------------ |
| Default (LAN) `172.22.6.1`           | `185.213.10.25` (public) |
| Public `8.8.8.8`                     | `185.213.10.25` (public) |
| `rag.ai.ismc.ir` / `docs.ai.ismc.ir` | `185.213.10.25`          |

> Note: an earlier local probe returned `172.30.0.133` (LAN) — the public
> resolver consistently returns the public IP `185.213.10.25`, which is the
> address the owner's browser will hit. DNS is healthy.

### 1.2 TLS

- Subject: `CN=*.ismc.ir`, SANs: `DNS:*.ismc.ir, DNS:ismc.ir`
- Issuer: Certum DV TLS G2 R39 (asymmetric `*.ismc.ir` wildcard) — valid for
  `ai.ismc.ir`. ✓

### 1.3 Public HTTPS (Windows box, outbound)

| URL                                                          | Status  | Content-Type                            | Length                                                |
| ------------------------------------------------------------ | ------- | --------------------------------------- | ----------------------------------------------------- |
| `https://ai.ismc.ir/nlo/`                                    | **200** | `text/html; charset=utf-8`              | 498 (index.html)                                      |
| `https://ai.ismc.ir/nlo` (no slash)                          | **200** | `text/html; charset=utf-8`              | 498                                                   |
| `https://ai.ismc.ir/nlo/assets/index-CUvNAf_J.js`            | **200** | `application/javascript; charset=utf-8` | 492,759                                               |
| `https://ai.ismc.ir/nlo/assets/index-ChI80gHl.css`           | **200** | `text/css; charset=utf-8`               | 45,055                                                |
| `https://ai.ismc.ir/nlo/api/health`                          | **200** | `application/json; charset=utf-8`       | `{"ok":true,"service":"notebooklm-orchestrator",...}` |
| `https://ai.ismc.ir/nlo/settings` (client route)             | **200** | `text/html`                             | 498 (SPA fallback → index.html)                       |
| `https://ai.ismc.ir/nlo/jobs/j_deadbeef` (deep client route) | **200** | `text/html`                             | 498 (SPA fallback → index.html)                       |

The index.html references exactly two assets, both `/nlo/-prefixed`:

```html
<script type="module" crossorigin src="/nlo/assets/index-CUvNAf_J.js"></script>
<link rel="stylesheet" crossorigin href="/nlo/assets/index-ChI80gHl.css" />
```

Both return 200 with the correct MIME type over the public path. ✓

### 1.4 Control check (proves the NLO vhost is selected, not the RAG catch-all)

- `https://ai.ismc.ir/api/health` (domain root) → **401** `{"error":{"message":"Authentication Error, No api key passed in.",...,"code":"401"}}` — this is the **RAG API** at `127.0.0.1:4000`, _not_ NLO.
- `https://ai.ismc.ir/nlo/api/health` → **200** NLO JSON. ✓
- `https://ai.ismc.ir/` (root) → 200, 297,038 B (the RAG Next.js app).

### 1.5 Host sanity (via `ssh s52`, user `saber`)

- `systemctl` nlo: active; `/api/health` + `/api/health/ready` both 200 JSON
  (`ready:true`, provider `python-worker` configured, xray proxy available).
- No passwordless sudo (`sudo -n true` → password required). saber is in the
  `sudo` group but needs a password. nginx vhost dir `/www/server/panel/vhost/nginx/`
  is root-owned and **readable** (0644), so diagnosis proceeded without sudo.
- `journalctl -u nlo`: no web-serving errors. The only errors are the
  **pre-existing, unrelated** NotebookLM session-refresh failures
  (`NotebookLM redirected to region/anti-abuse gate: https://notebook.google/`)
  — a provider/network issue on the worker, not a serving issue.

---

## 2. Architecture that makes the panel work

### 2.1 Vite build (subpath-aware)

- [`apps/web/vite.config.ts`](apps/web/vite.config.ts:48) — `base` is a callback:
  `env.command === "build" ? "/nlo/" : "/"`. Production builds emit
  `/nlo/assets/*` URLs; dev/vitest keep `/`.
- [`apps/web/src/lib/base-path.ts`](apps/web/src/lib/base-path.ts:15) —
  `NLO_BASE` is `/nlo` in production, `/` in dev. Used as the React Router
  `basename` so client routes (`/settings`, `/jobs/:id`) resolve under `/nlo`.
- [`apps/web/src/lib/api.ts`](apps/web/src/lib/api.ts:116) — `request()` issues
  **relative** `/api/...` fetches; same-origin in production (the SPA is served
  under `/nlo/`, so the browser resolves them to `/nlo/api/...`).

### 2.2 Nginx vhost (`/www/server/panel/vhost/nginx/ai.ismc.ir.conf`, added 2026-12-02)

The vhost proxies the `/nlo` prefix to the loopback NLO server and rewrites the
subpaths so the upstream (which serves dist at its own root) receives them:

- `location ^~ /nlo/` → `proxy_pass http://127.0.0.1:4870` (SPA + fallback)
- `location = /nlo` → `proxy_pass http://127.0.0.1:4870/nlo`
- `location ^~ /nlo/api/` → `rewrite ^/nlo/api/(.*)$ /api/$1` then proxy (API bridge)
- `location ^~ /nlo/assets/` → `rewrite ^/nlo/assets/(.*)$ /assets/$1` then proxy (asset bridge)
- `location ^~ /` → `proxy_pass http://localhost:3002` (RAG Next.js, the rest of the domain)

### 2.3 NLO server (loopback 127.0.0.1:4870)

- [`apps/server/src/main.ts`](apps/server/src/main.ts:46) — registers
  `@fastify/static` with root `apps/web/dist` when `index.html` exists.
- [`apps/server/src/api/server.ts`](apps/server/src/api/server.ts:118) —
  `setNotFoundHandler` returns the SPA `index.html` for any non-`/api` GET
  (the SPA fallback). This is what makes `/nlo/settings` and
  `/nlo/jobs/:id` resolve to the app shell.

The nginx `/nlo/assets/*` → `/assets/*` rewrite is the critical piece: without
it, the SPA fallback would return `index.html` (text/html) for every JS/CSS
request and the panel would render **blank**.

---

## 3. What was checked (and the one red herring)

During diagnosis, hitting the **upstream directly** (`curl http://127.0.0.1:4870/nlo/api/health`)
returned `text/html` (the SPA fallback), not JSON. This looked like the rewrite
was missing. **It is not** — it is expected: the rewrite happens **in nginx**,
so the upstream is only ever asked for `/api/health` (registered) or a real
asset path. A raw `/nlo/api/health` to the upstream is an unregistered route and
correctly falls through to the SPA fallback. The public path (nginx → upstream)
returns JSON, which is what the browser actually uses. No defect.

---

## 4. Repairs applied: **none required**

No files were changed. The 2026-12-02 nginx NLO block and the 2026-12-02/03
web rebuild are both correctly deployed and live:

- Host `apps/web/dist/index.html` mtime: `2026-12-03 09:58:44` (latest build).
- Asset files `index-CUvNAf_J.js` (492,759 B) + `index-ChI80gHl.css` (45,055 B)
  present in `/home/saber/saberprojects/notebooklm-orchestrator/apps/web/dist/assets/`.
- `/home/saber` is `drwxr-xr-x` (world-traversable), so the nginx workers can
  read the dist. No permission gap.
- No auth gate (BASICAUTH empty, no lua request-auth) — the panel is reachable;
  app-level auth (admin token) is enforced by the SPA, not nginx.

## 5. What the owner should open

**`https://ai.ismc.ir/nlo/`** in the browser. The SPA loads, calls
`/nlo/api/*` same-origin, and the admin-token gate is presented in-app.

If the owner still sees a blank page:

1. Hard-refresh (Ctrl+Shift+R) to bypass a stale cached bundle.
2. Confirm the devtools Network tab shows `index-CUvNAf_J.js` and
   `index-ChI80gHl.css` returning 200 (not 404/text-html).
3. Confirm the active network is the one that resolves `ai.ismc.ir` →
   `185.213.10.25` (the public IP), not a stale LAN record.

## 6. Remaining / owner action

- **No DNS, sudo, or credential action is required** for the panel to load.
- The recurring `journalctl` session-refresh failures (NotebookLM anti-abuse
  redirect) are a separate, pre-existing provider/network issue on the worker
  and do **not** affect panel loading. Worth a follow-up if job execution
  degrades, but out of scope for this admin-panel diagnosis.
- This vhost NLO block was added manually in the BT-panel vhost (not from the
  repo templates in [`deploy/nginx/`](deploy/nginx/README.md)). For durability,
  consider porting it into the repo templates so a re-render does not drop the
  `/nlo/*` rewrites.

## 7. Honest status

- **Verified (public, this session):** panel HTML, both assets, API health,
  SPA fallback, TLS, DNS — all 200/correct over `https://ai.ismc.ir/nlo/`.
- **Not verified (requires the owner's browser):** in-app admin-token login,
  job management UI interactivity. The serving layer is proven; the app-level
  auth flow is by design session-only and cannot be exercised by curl.
