# NotebookLM Orchestrator (NLO)

اپلیکیشن **تک‌کاربر** (loopback) برای مدیریت درخواست‌های «صوت + دستور» به NotebookLM،
مدیریت حساب‌های گوگل و نودهای VLESS، اجرای نوبتی کارها، آرشیو و نمایش فارسی RTL.

سرویس عملیاتی (سرویس `nlo`، پورت `4870`) با اتصال واقعی NotebookLM و
پردازش واقعی صوت به متن **live-verify شده** است. **وضعیت (۲۰۲۶-۱۱-۰۶):**
یک شغل صوتی فارسی واقعی (MP3) از طریق UI/API روی سرور محلی `4871` تا
پاسخ نوشتاری فارسی کامل از NotebookLM واقعی **live-verify شد**
(`provenance:"real"` — گزارش:
[`PHASE_2_AUDIO_LIVE_ACCEPTANCE.md`](docs/reports/PHASE_2_AUDIO_LIVE_ACCEPTANCE.md)).
هاست قدیمی s52 (`172.20.1.52`) از سرویس خارج شده (دسترسی‌ناپذیر)؛
استقرار مجدد NLO روی هاست جدید `172.30.0.133` هنوز انجام نشده (فاز G).
هدف: محصول **API-First**، قابل‌استقرار، مستند و قابل‌اتصال به سامانه‌های ثالث.

## مستندات

- قوانین دائمی توسعه (مربوط به همه Agentها): [`AGENTS.md`](AGENTS.md)
- مشارکت: [`CONTRIBUTING.md`](CONTRIBUTING.md) · امنیت: [`SECURITY.md`](SECURITY.md) ·
  تغییرات: [`CHANGELOG.md`](CHANGELOG.md)
- شروع سریع (نصب + mock + حالت زنده + Docker): [`docs/development/quick-start.md`](docs/development/quick-start.md)
- معماری: [`docs/architecture/overview.md`](docs/architecture/overview.md)،
  [`proxy-design.md`](docs/architecture/proxy-design.md)،
  [`provider-evaluation.md`](docs/architecture/provider-evaluation.md)،
  [`AUDIO_PIPELINE_ARCHITECTURE.md`](docs/architecture/AUDIO_PIPELINE_ARCHITECTURE.md)
  (پیپ‌لاین صوتی NLO-P2: پادکست + artifacts + webhooks)
- طراحی P4 (پلتفرم ماژولار):
  معماری هدف [`docs/architecture/NLO_P4_TARGET_ARCHITECTURE.md`](docs/architecture/NLO_P4_TARGET_ARCHITECTURE.md)،
  ADRها [`docs/architecture/decisions/`](docs/architecture/decisions/) (ADR-001…ADR-007)،
  نقشه‌ی راه اجرا [`docs/roadmap/NLO_P4_IMPLEMENTATION_PROMPT_ROADMAP.md`](docs/roadmap/NLO_P4_IMPLEMENTATION_PROMPT_ROADMAP.md)
- MCP Server (M07): [`docs/architecture/NLO_MCP_INTEGRATION_ARCHITECTURE.md`](docs/architecture/NLO_MCP_INTEGRATION_ARCHITECTURE.md)
- Content Intake v2 (M09): [`docs/architecture/NLO_CONTENT_INTAKE_ARCHITECTURE.md`](docs/architecture/NLO_CONTENT_INTAKE_ARCHITECTURE.md)،
  spec محصول [`docs/product/NLO_CONTENT_INTAKE_AND_TEMPLATE_SPEC.md`](docs/product/NLO_CONTENT_INTAKE_AND_TEMPLATE_SPEC.md)
- استقرار: [`docs/deployment/s52-deploy.md`](docs/deployment/s52-deploy.md)
- فرآیند ریلیز: [`docs/deployment/RELEASE_PROCESS.md`](docs/deployment/RELEASE_PROCESS.md)
- بکاپ/ریستور: [`docs/operations/BACKUP_RESTORE_RUNBOOK.md`](docs/operations/BACKUP_RESTORE_RUNBOOK.md)
- GitLab mirror: [`docs/operations/gitlab-sync.md`](docs/operations/gitlab-sync.md)
- امنیت (threat model): [`docs/security/threat-model.md`](docs/security/threat-model.md)
- برنامه توسعه: [`docs/development/plan.md`](docs/development/plan.md)
- گزارش‌های بازرسی: [`docs/reports/`](docs/reports/) — شامل
  [`PHASE_2_AUDIO_LIVE_ACCEPTANCE.md`](docs/reports/PHASE_2_AUDIO_LIVE_ACCEPTANCE.md)
  (پذیرش زنده‌ی صوت ۲۰۲۶-۱۱-۰۶: یک شغل صوتی فارسی واقعی روی سرور محلی،
  `provenance:"real"`، ۵۰ ثانیه) و
  [`PHASE_C_LIVE_ACCEPTANCE.md`](docs/reports/PHASE_C_LIVE_ACCEPTANCE.md)
  (پذیرش زنده‌ی فاز C: استقرار `b5e9ad3` روی s52 در ۲۰۲۶-۱۰-۲۸T13:43Z؛
  OpenAPI/Swagger + auth + idempotency + نمونه‌های cURL/TS/Python تأیید شدند؛
  **شغل زنده‌ی NotebookLM انجام نشد** — دروازه‌ی region خروجی، گزارش §8.2/F7) و
  [`PHASE_NLO_P2_IMPLEMENTATION.md`](docs/reports/PHASE_NLO_P2_IMPLEMENTATION.md)
  (پیپ‌لاین صوتی NLO-P2: متن/فایل → پادکست واقعی → اعتبارسنجی → MP3 → دانلود →
  webhook؛ **implemented + integration-tested**؛ زنده: **NOT TESTED** —
  دروازه‌ی Gate E بازم است)
- مستندات مشتری (Wiki): [`docs/wiki/`](docs/wiki/)
- مستندات API (OpenAPI/Swagger/`/api/v1`/Token Auth):
  [`docs/api/README.md`](docs/api/README.md) — spec روی `/api/openapi.json`،
  Swagger UI روی `/api/docs`، مثال‌های cURL/TypeScript/Python.
- Wiki.js سازمانی: **در دست ساخت** — صفحات Markdown در `docs/wiki/` آماده
  هستند و پس از صدور دسترسی API منتشر می‌شوند (لینک واقعی پس از انتشار در
  همین فایل ثبت می‌شود).
- مخازن مرجع (فقط مرجع، اجرا نمی‌شوند): `../research/`

## معماری (سطح بالا)

```
apps/web (React+Vite, RTL) ──HTTP──▶ apps/server (Fastify + node:sqlite)
                                          │  API (zod, rate-limit, loopback)
                                          ├── domain: jobs / accounts / proxies / queue / archive
                                          ├── providers: Mock (default) | PythonWorker (live)
                                          └── proxy: EgressGuard → Xray → VLESS → NotebookLM
```

- Queue پایدار بر پایه SQLite (jobهای ناقص بعد از restart به `QUEUED` برمی‌گردند).
- Provider به‌صورت interface کپسوله شده؛ جزئیات Playwright/Python Worker هرگز
  به API و Frontend نریزیده.
- جزئیات: [`docs/architecture/overview.md`](docs/architecture/overview.md)

## پیش‌نیازها

| چیز                   | نسخه   | لازم برای                             |
| --------------------- | ------ | ------------------------------------- |
| Node.js               | ≥ 22.5 | همه (سرور + وب)                       |
| Python 3              | 3.10+  | فقط حالت زنده (venv جدا: `data/venv`) |
| Chrome/Edge روی سیستم | —      | فقط ورود تعاملی حساب گوگل             |
| Docker                | —      | جایگزین نصب Node/Python (اجرای محلی)  |

## اجرا

**ساده‌ترین راه (Docker):**

```bash
docker compose up --build -d     # UI روی http://127.0.0.1:4870
```

**بدون Docker:**

```bash
npm install
npm run build
npm run start --workspace @nlo/server   # UI + API روی http://127.0.0.1:4870
```

server همان `apps/web/dist` را با SPA fallback سرو می‌کند (یک پورت برای همه:
API + وب). مسیرهای /api در 404، envelope JSON نگه می‌مانند.
حالت پیش‌فرض **mock** است؛ حالت زنده (حساب گوگل واقعی + پراکسی Xray) در بخش
زیر و در [`docs/development/quick-start.md`](docs/development/quick-start.md) توضیح داده شده.

**توسعه:**

```bash
npm run dev          # server روی 127.0.0.1:4870 + web روی 127.0.0.1:5173 (proxy /api به server)
```

قرارداد توسعه‌ی محلی: اگر ۴۸۷۰ درگیر باشد، سرور را با `NLO_PORT` روی ۴۸۷۱
باز کنید (مثال ویندوز):

```bash
set NLO_PORT=4871 && npx tsx apps/server/src/main.ts > tmp\dev4871-h1.log 2>&1
```

Swagger UI: `http://127.0.0.1:4871/api/docs` · OpenAPI:
`http://127.0.0.1:4871/api/openapi.json` (هر دو بدون احراز هویت).

## تنظیم Environment Variables

فایل نمونه: [`.env.example`](.env.example) (کپی به `.env` برای override).
مهم‌ترین‌ها:

| متغیر                          | پیش‌فرض                    | توضیح                                                                                   |
| ------------------------------ | -------------------------- | --------------------------------------------------------------------------------------- |
| `NLO_HOST`                     | `127.0.0.1`                | binding؛ غیر-loopback فقط پشت reverse proxy با احراز هویت                               |
| `NLO_PORT`                     | `4870`                     | پورت HTTP                                                                               |
| `NLO_DATA_DIR`                 | `./data`                   | SQLite + آرشیو jobها + vault + sessionها                                                |
| `NLO_PROVIDER`                 | `mock`                     | `mock` (پیش‌فرض امن) یا `python-worker` (live، صریح)                                    |
| `NLO_PROXY_RUNTIME`            | `mock`                     | `mock` یا `xray` (نیاز به `data/vendor/xray`)                                           |
| `NLO_PYTHON_BIN`               | `python3`                  | python venv کارگر برای حالت زنده                                                        |
| `NLO_VAULT_KEY`                | —                          | کلید vault (hex 64 کاراکتر)؛ در نبودش فایل `0600` ساخته می‌شود                          |
| `NLO_MAX_UPLOAD_BYTES`         | `209715200`                | سقف حجم آپلود صوت                                                                       |
| `NLO_ALLOWED_AUDIO_EXTENSIONS` | `wav,mp3,m4a,ogg,flac`     | whitelist پسوند                                                                         |
| `NLO_FFMPEG_BIN`               | —                          | اختیاری: مسیر باینری ffmpeg برای transcode پادکست به MP3 (در نبود آن غیرفعال می‌ماند)   |
| `NLO_MP3_TARGET_KBPS`          | `56`                       | بیت‌ریت هدف MP3 (کامل‌شده به بازه‌ی 8..320)                                             |
| `NLO_WEBHOOK_ALLOWLIST`        | —                          | پیش‌پیشوند URLهای مجاز برای egress webhook (fail-closed؛ خالی = هیچ URLی مجاز نیست)     |
| `NLO_LIVE_TESTS`               | `0`                        | درگه تست‌های زنده (فقط توسعه)                                                           |
| `NLO_ALLOW_DIRECT_EGRESS`      | `0`                        | **فقط توسعه**: رفع fail-closed — در عملیات نگه‌دارید                                    |
| `NLO_API_AUTH`                 | `0`                        | `1` = اجبار توکن برای روت‌های غیرمعاف `/api/v1` (پیش‌فرض: اختیاری)                      |
| `NLO_API_RATE_LIMIT_MAX`       | `120`                      | سقف درخواست هر توکن در هر پنجره (per-token)                                             |
| `NLO_API_RATE_LIMIT_WINDOW_MS` | `60000`                    | طول پنجره‌ی rate limit (ms)                                                             |
| `NLO_INTERNAL_API_BASE_URL`    | `http://172.30.0.133:4000` | پراکسی LLM داخلی (LiteLLM، سازگار با OpenAI؛ مسیرها زیر `/v1`) — **نه** آدرس وب/SSH NLO |

هیچ مقدار واقعی Secret نباید در `.env` commit شده یا در کد قرار بگیرد.

## تست‌ها

```bash
npm test             # همه workspaces (server, web, shared) — بدون شبکه، بدون Google
npm run typecheck    # بررسی تایپ همه‌ی workspaces
npm run lint         # eslint
npm run format:check # prettier
npm run build        # build وب + typecheck سرور
```

سطح‌ها: Unit / Feature-Integration / E2E (mock) / **Live** (manual gate —
هرگز در CI). تست mock اثبات اجرای واقعی NotebookLM نیست؛ شواهد live جداگانه
ثبت می‌شوند. جزئیات: [`docs/testing/`](docs/testing/) و
`apps/server/scripts/` (`e2e-live.ts`, `verify-live.ts`).

CI: GitHub Actions (lint → format → typecheck → test → build → **OpenAPI
validation** → **conformance C1–C6** → **secret-scan** → **Docker build
smoke**) و `.gitlab-ci.yml` آماده برای GitLab داخلی (mirror همان jobها).
Conformance فقط mock level است؛ C7 (live) manual gate است و هرگز در CI اجرا
نمی‌شود (جزئیات: [`docs/testing/E2E_TEST_STRATEGY.md`](docs/testing/E2E_TEST_STRATEGY.md) §5).
فرآیند ریلیز: [`docs/deployment/RELEASE_PROCESS.md`](docs/deployment/RELEASE_PROCESS.md)

## استقرار روی سرور production (عملیات)

**وضعیت (۲۰۲۶-۱۱-۰۱):** هاست قدیمی s52 (`172.20.1.52`) از سرویس خارج
شده است؛ سرویس NLO روی هاست جدید `172.30.0.133` هنوز استقرار نشده
(فاز G). GitLab و Wiki.js روی هاست جدید فعال‌اند.

مسیر رسمی (هاست-مستقل): git-based deploy از روی commitهای review‌شده‌ی
`origin/main`:

```bash
# روی سرور production
cd /home/saber/saberprojects/notebooklm-orchestrator
bash deploy/deploy.sh origin/main
# rollback: ROLLBACK=1 bash deploy/deploy.sh <commit-قبلی>
```

بکاپ DB+`.env` (5 آخر)، verify کامل (health/ready/port/journal) و اجرای
تست‌های regression بعد از restart، همه داخل اسکریپت است. جزئیات:
[`docs/deployment/s52-deploy.md`](docs/deployment/s52-deploy.md) ·
[`docs/operations/`](docs/operations/)

**فرآیند ریلیز و بکاپ:**
- فرآیند ریلیز (tagging، workflow، rollback): [`docs/deployment/RELEASE_PROCESS.md`](docs/deployment/RELEASE_PROCESS.md)
- بکاپ/ریستور (DB، data/، .env، DR): [`docs/operations/BACKUP_RESTORE_RUNBOOK.md`](docs/operations/BACKUP_RESTORE_RUNBOOK.md)
- GitLab mirror (one-way، DRY-RUN): [`docs/operations/gitlab-sync.md`](docs/operations/gitlab-sync.md)

## API

دو سطح:

- **Legacy (loopback):** Base `http://127.0.0.1:4870/api` — بدون تغییر.
- **Versioned (Phase C):** Base `http://127.0.0.1:4870/api/v1` — همان منابع +
  **OpenAPI 3.x** روی `/api/openapi.json` (و `/api/v1/openapi.json`) +
  **Swagger UI** روی `/api/docs` + **Token Auth** (اختیاری؛ با `NLO_API_AUTH=1`
  اجباری) + **per-token rate limit** + **Idempotency-Key** (روی `POST /jobs`)
  - **`x-correlation-id`** + **audit trail** (`GET /api/v1/audit`).
  - **توکن اول (bootstrap — Phase 2):** فقط با CLI آفلاین روی هاست ساخته
    می‌شود (`npm run bootstrap:admin --workspace @nlo/server`) — هیچ
    endpoint عمومی (حتی احراز‌شده) برای صدور توکن اول وجود ندارد؛ یک‌بار
    مصرف و با لغو همه‌ی توکن‌های فعال قابل‌اجرای مجدد است.

Envelope خطای یکنواخت: `{"error":{"code","message","details?"}}` (کدها:
`validation_error`، `unauthorized`، `forbidden`، `not_found`، `conflict`،
`rate_limited`، … در `packages/shared/src/api-error.ts`).

مستندات کامل + مثال‌های cURL/TypeScript/Python: [`docs/api/README.md`](docs/api/README.md).

| گروه     | روت‌ها                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job      | `POST /api/jobs` (multipart: `prompt`, `title?`, `preferredAccountId?`, `preferredNodeId?` + فایل `audio`) → `201 {id, status}`؛ `GET /api/jobs` (فیلتر+pagination)؛ `GET /api/jobs/:id`؛ `…/events`؛ `…/attempts`؛ `…/artifacts`؛ `GET /api/jobs/:id/artifacts/:artifactId` (دانلود)؛ `GET /api/artifacts/:artifactId/download` (دانلود artifact)؛ `GET /api/jobs/:id/audio` / `…/audio/download`؛ `POST /api/jobs/:id/cancel`؛ `POST /api/jobs/:id/requeue` |
| Account  | `POST /api/accounts`، `GET /api/accounts`، `GET /api/accounts/:id`، `POST /api/accounts/:id/health` + روت‌های session                                                                                                                                                                                                                                                                                                                                         |
| Proxy    | `POST /api/proxies` (URI VLESS)، `POST /api/proxies/manual`، `GET /api/proxies`، `POST /api/proxies/ping-all`، `GET /api/proxies/runtime`                                                                                                                                                                                                                                                                                                                     |
| Webhooks | `POST /api/v1/webhooks` (ایجاد؛ secret یک‌بار برگردانده می‌شود)، `GET /api/v1/webhooks`، `GET/PATCH/DELETE /api/v1/webhooks/:id`، `GET /api/v1/webhooks/:id/deliveries`، `POST /api/v1/webhooks/:id/test` (admin) — outbox + HMAC + egressِ fail-closed                                                                                                                                                                                                       |
| Templates| `GET /api/v1/templates` (لیست T1–T4)، `GET /api/v1/templates/:id`، `GET /api/v1/templates/:id/versions` — نسخه‌های prompt template                                                                                                                                                                                                                                                                                                  |
| MCP      | `POST /mcp` (Streamable-HTTP؛ Bearer token auth؛ 12 tools: jobs CRUD, accounts, proxies, capabilities, templates)                                                                                                                                                                                                                                                                                                             |
| دیگه     | `GET/PUT /api/settings`، `GET /api/secrets` (redacted)، `GET /api/provider`، `GET /api/health`، `GET /api/health/ready`، `POST /api/health/account`، `POST /api/health/egress`                                                                                                                                                                                                                                                                                |

عملیات طولانی **async** هستند: ایجاد job شناسه‌ی قابل‌پیگیری `j_<hex32>`
می‌دهد و وضعیت/رودیدار/خروجی‌ها از API قابل‌دسترسی‌اند. Webhook:
**implemented + tested** (NLO-P2 — outbox، امضای HMAC، egressِ fail-closed؛
تحویل زنده‌ی خارجی: NOT TESTED). مدل اعتماد پیش‌فرض هنوز loopback است؛
برای مصرف‌کننده‌های بیرونی، Token Auth روی `/api/v1` (اختیاری یا اجباری)
از فاز C موجود است.

## وضعیت واقعی قابلیت‌ها (صادقانه)

| قابلیت                                                                                                                               | وضعیت                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job audio + prompt → پاسخ (provider واقعی)                                                                                           | implemented + **live-verified**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Pipeline پادکست: متن/فایل → پادکست واقعی → artifact → MP3 (اختیاری) → دانلود → webhook                                               | implemented + **integration-tested** (NLO-P2؛ matrix 19 سناریوی fault) — پذیرش زنده **BLOCKED** (Gate E)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Mock provider (توسعه آفلاین)                                                                                                         | implemented + tested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| مدیریت حساب گوگل (cookie/storage-state)                                                                                              | implemented + live-verified                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Nودهای VLESS + پروکسی Xray + fail-closed egress                                                                                      | implemented + live-verified (egress guard: unit-tested)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| آرشیو job (manifest/timeline/artifacts) + دانلود                                                                                     | implemented + tested                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Docker (اجرای محلی)                                                                                                                  | implemented (image self-contained)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| استقرار git-based + rollback                                                                                                         | implemented + verified on s52 (۲۰۲۶-۱۰-۲۸)؛ هاست قدیمی — استقرار مجدد روی هاست جدید در فاز G                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| OpenAPI / Swagger / `/api/v1`                                                                                                        | implemented + tested + production-smoke-verified (Phase C؛ spec↔live drift-checked؛ پذیرش زنده ۲۰۲۶-۱۰-۲۸ روی s52)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Token Auth برای مصرف‌کنندگان بیرونی (scopes + rate limit + audit)                                                                    | implemented + tested + verified on deployed code (Phase C؛ optional/enforced؛ حالت اجباری روی نسخه‌ی استقرارشده آزمایش شد)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| First-admin bootstrap (CLI آفلاین، بدون endpoint عمومی)                                                                              | implemented + tested (Phase 2؛ فعال‌سازی اجباری auth روی s52 هنوز انجام نشده — مقرر در Phase بعد)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Idempotency-Key / Correlation IDs                                                                                                    | implemented + tested + verified on deployed code (Phase C)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Webhooks (outbox + امضای HMAC + API مدیریت)                                                                                          | implemented + tested (NLO-P2) — تحویل زنده‌ی خارجی: **NOT TESTED**                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| MCP Server (Streamable-HTTP، 12 tools، Bearer token auth)                                                                              | implemented + tested (M07؛ 65/65 tests، mock level) — Live NOT verified                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Content Intake v2 (PDF/MD extraction، template engine T1–T4، LLM enrichment)                                                           | implemented + tested (M09؛ 462 tests، mock level) — Live NOT verified                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Release engineering (tagging، Docker build verify، OpenAPI CI gate، backup/restore runbook)                                            | implemented + documented (M08)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| انتشار API به بیرون (`nlo.ai.ismc.ir` + TLS)                                                                                         | **planned** (Phase F؛ DNS A record وجود دارد، مسیر proxy نه)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| انتشار مستندات در Wiki.js                                                                                                            | **in progress** (محتوای Markdown در `docs/wiki/`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Google Drive / خروجی‌های Studio / Download Manager                                                                                    | **planned** (Phase G)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| P4: پلتفرم ماژولار (Provider Registry، Egress Gateway، Job locks، Conformance C1–C6، MCP، Intake v2) | **IN PROGRESS** (P4-1A/B/C/D: implemented + tested ۲۰۲۶-۱۱-۱۶؛ M07 MCP + M09 Intake v2: implemented + tested ۲۰۲۶-۱۱-۲۷؛ P4-2…P4-8 در نوبت؛ جزئیات: [`NLO_P4_0_ARCHITECTURE_DISCOVERY.md`](docs/reports/NLO_P4_0_ARCHITECTURE_DISCOVERY.md)) |

محدودیت‌های شناخته‌شده و وضعیت دقیق پیاده‌سازی:
[`docs/architecture/provider-evaluation.md`](docs/architecture/provider-evaluation.md) (بخش ۵).

## ایمنی — خلاصه‌ی خط‌مشی

- binding پیش‌فرض **loopback**؛ هیچ دسترسی عمومی.
- ترافیک provider **fail-closed**: بدون پروکسیِ تأییدشده، direct egress نمی‌شود (تست‌شده با mock transport).
- secretها در vault با **AES-256-GCM**؛ UUID VLESS masked؛ logها redact.
- پیش‌فرض **mock** است؛ حالت زنده فقط با انتخاب صریح (`NLO_PROVIDER=python-worker` +
  `NLO_PROXY_RUNTIME=xray`) روشن می‌شود.
- جزئیات: [`SECURITY.md`](SECURITY.md) و [`docs/security/threat-model.md`](docs/security/threat-model.md)

## حالت زنده (live mode) — ورود واقعی + پراکسی واقعی + شغل واقعی

سیستم پیش‌فرض mock اجرا می‌شود و همه‌ی خروجی‌هایش با برچسب mock نمایش داده می‌شوند.
برای اجرای **واقعی** (درخواست به NotebookLM واقعی از طریق پروکسی واقعی):

```bash
# ۱) آماده‌سازی کارگر پایتونی (یک‌بار) — venv جدا از سیستم
npm run worker:setup --workspace @nlo/server
#    → data/venv با notebooklm-py + playwright chromium

# ۲) پیکربندی
cp .env.example .env
#    NLO_PROVIDER=python-worker
#    NLO_PROXY_RUNTIME=xray
#    NLO_PYTHON_BIN=$PWD/data/venv/bin/python

# ۳) باینری Xray (یک‌بار) — در data/vendor/xray/xray
#    (خروجی رسمی xray؛ بدون آن، runtime «not_configured» گزارش می‌دهد)

# ۴) راه‌اندازی
npm run dev

# ۵) در UI: یک حساب بسازید ← «دریافت از مرورگر واقعی» (کوکی‌های نشست گوگل
#    از مرورگر خودت روی همین دستگاه خوانده و verify می‌شود) یا «ورود پیشرفته
#    (storage-state)» برای آپلود storage-state JSON
#    یک نود VLESS بسازید ← «سلامت (امتحان خروج)» و «سلامت (مقصد NotebookLM)»

# ۶) اعتبارسنجی زنده (manual gate؛ هرگز در CI اجرا نمی‌شود)
npm run verify:live --workspace @nlo/server
```

**صادقانه بودن نتیجه:** هر شغل `resultProvenance` دارد — `real` فقط وقتی خود
provider گزارش کند که خروجی واقعی است؛ `mock` برای شبیه‌ساز؛ در غیر این صورت
`unknown`. صفحه‌ی جزئیات شغل این برچسب را کنار «پاسخ» نشان می‌دهد و هیچ‌جای UI
ادعای «زنده» بدون این مدرک نمی‌کند.

## مشارکت

خونده [`AGENTS.md`](AGENTS.md) و [`CONTRIBUTING.md`](CONTRIBUTING.md). هر
تغییر: هدف مشخص، تست متناسب، به‌روزرسانی مستندات، بدون secret، Commit با
پیام شفاف. CI: lint/typecheck/test/build.
