# مستندات مشتری (Wiki.js) — Source of Truth

این پوشه **منبع Markdown** مستندات مشتری NLO است. هر فایل = یک صفحه در
Wiki.js. انتشار به Wiki.js (`docs.ai.ismc.ir`) **فقط پس از صدور دسترسی API**
انجام می‌شود (فاز E)؛ تا آن زمان هیچ صفحه‌ای به‌صورت خودکار منتشر نشده است.

## نگاشت صفحه‌ها

| فایل                          | عنوان صفحه Wiki.js                      | وضعیت                                                      |
| ----------------------------- | --------------------------------------- | ---------------------------------------------------------- |
| `01-service-introduction.md`  | معرفی سرویس                             | آماده                                                      |
| `02-quick-start.md`           | شروع سریع                               | آماده                                                      |
| `03-jobs-create-manage.md`    | ایجاد و مدیریت Job                      | آماده                                                      |
| `04-files-sources.md`         | دریافت فایل و مدیریت Source             | آماده                                                      |
| `05-prompts-language.md`      | تنظیم Prompt و زبان                     | آماده                                                      |
| `06-processing-status.md`     | دریافت وضعیت پردازش                     | آماده                                                      |
| `07-outputs-download.md`      | مشاهده و دانلود خروجی‌ها                | آماده                                                      |
| `08-api-authentication.md`    | احراز هویت API                          | آماده (با وضعیت واقعی: فعلاً loopback)                     |
| `09-api-guide.md`             | راهنمای API با مثال‌های واقعی           | آماده (cURL)                                               |
| `10-webhook-integration.md`   | Webhook Integration                     | **planned** (هنوز پیاده‌سازی نشده)                         |
| `11-common-errors.md`         | خطاهای متداول                           | آماده                                                      |
| `12-limits-capabilities.md`   | محدودیت‌ها و قابلیت‌های پشتیبانی‌شده    | آماده                                                      |
| `13-developer-guide.md`       | راهنمای توسعه‌دهندگان                   | آماده                                                      |
| `14-deployment-operations.md` | راهنمای استقرار و عملیات                | آماده                                                      |
| `15-bundle-api.md`            | Bundle API — Content Generation Bundles | آماده (implemented + integration-tested, mock)             |
| `16-audio-streaming.md`       | Audio Streaming & Download              | آماده (implemented + mock-tested؛ transcode live-verified) |

## قوانین نگارشی

- صادقانه بودن: هر قابلیت با وضعیت واقعی‌اش ذکر می‌شود
  (`آماده/تست‌شده`، `live-verify شده`، `planned`).
- مثال‌ها باید با API واقعی کار کنند (روت‌های فعلی: `POST /api/jobs` و
  بقیه جدول در `09-api-guide.md`).
- هیچ Secret، توکن یا مقدار واقعی حساب در این صفحات نمی‌آید.
- پس از انتشار، لینک واقعی هر صفحه در جدول بالا و در `README.md` ثبت می‌شود.
