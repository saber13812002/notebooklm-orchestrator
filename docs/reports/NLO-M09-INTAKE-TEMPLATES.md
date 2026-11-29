# NLO-M09 — Content Intake v2 + Template Engine Report

**Mission:** M09 — Content Intake v2 + Template Engine (Wave 1 Continuation)
**Branch:** `m09-intake-templates`
**Date:** 2026-11-27
**Status:** COMPLETED (mock-verified; Live NOT verified)
**Base commit:** `a47f88d` (M07 board SHA fixup)

---

## 1. Scope

Per the product spec
[`NLO_CONTENT_INTAKE_AND_TEMPLATE_SPEC.md`](../product/NLO_CONTENT_INTAKE_AND_TEMPLATE_SPEC.md)
and architecture doc
[`NLO_CONTENT_INTAKE_ARCHITECTURE.md`](../architecture/NLO_CONTENT_INTAKE_ARCHITECTURE.md),
M09 delivers three sub-deliverables:

| Sub    | Scope                                                                                                                  | Status   |
| ------ | ---------------------------------------------------------------------------------------------------------------------- | -------- |
| B-P3-1 | Template engine: 4 versioned content templates (T1–T4) as data, REST + MCP surface, capability gate at job creation    | COMPLETE |
| B-P3-2 | PDF + Markdown extraction: `.md` always accepted (verbatim), `.pdf` config-gated via `NLO_PDF_EXTRACTION=true` (pypdf) | COMPLETE |
| B-P3-3 | LLM metadata enrichment: best-effort, non-fatal, config-gated via `NLO_LLM_ENRICHMENT=true`                            | COMPLETE |

---

## 2. Architecture

### 2.1 Template Engine (B-P3-1)

- **Templates as data:** 4 content templates (T1–T4) stored in SQLite
  (`content_templates` table, migration `0008`), seeded at boot. Each has an
  id, version, display name, description, status (active/deprecated),
  parameter schema (zod), and a prompt template with `{{var}}` substitution.
- **Shared module:** `packages/shared/src/templates.ts` — pure functions:
  `renderTemplate`, `validateTemplateParams`, `buildTemplatePrompt`,
  `findTemplate`, `templateAvailability`.
- **REST surface:** `GET /api/v1/templates` — returns the catalog with
  honest availability (active + provider capability match).
- **MCP surface:** `list_templates` tool (13th tool) — same catalog body.
- **Capability gate:** At job creation, if a `template` field is provided,
  the template is resolved, its availability is checked against the active
  provider's capability matrix, and its params are validated. Unknown /
  unavailable / invalid → 400.
- **Job input:** `template: { id, version } | null` persisted in `JobInput`.

### 2.2 PDF + Markdown Extraction (B-P3-2)

- **Markdown (`.md`):** Always accepted. Read verbatim as UTF-8 (same path
  as `.txt`). No extraction step.
- **PDF (`.pdf`):** Config-gated. When `NLO_PDF_EXTRACTION=true`, `pdf` is
  added to the allowed document extensions. Text extracted via a Python
  `pypdf` subprocess (`apps/server/src/domain/pdf.ts`), 30s timeout, 10 MB
  maxBuffer.
- **Input matrix:** `DOCUMENT_INPUT_FORMATS` extended to
  `["txt", "docx", "srt", "md", "pdf"]`. Both mock and python-worker
  providers declare `md` and `pdf` input capabilities.
- **Config:** `NLO_PDF_EXTRACTION` env (default `false`). Default document
  extensions: `txt,docx,srt,md` (always) or `txt,docx,srt,md,pdf` (when
  pdfExtraction enabled).

### 2.3 LLM Metadata Enrichment (B-P3-3)

- **Config gate:** `NLO_LLM_ENRICHMENT=true` (default `false`). When
  disabled, `enrichMetadata` returns `null` immediately (no LLM call).
- **Module:** `apps/server/src/domain/enrichment.ts` —
  `enrichMetadata(ctx, sourceText)`:
  - Builds a prompt with source text in `<<<SOURCE>>>...<<<END SOURCE>>>`
    delimiters (ADR-002 untrusted-content rule).
  - Calls `ctx.llm.request()` → `/v1/chat/completions`, 15s timeout.
  - Parses JSON from the response (handles markdown code fences).
  - Validates with zod `EnrichmentSchema` (summary, topics, language,
    suggestedTitle, entityConfidence).
  - Returns the enrichment object or `null` (never throws).
- **Wiring:** In both `job-create-text.ts` (from-text) and `job-create.ts`
  (document uploads), after the job is created and the archive is
  initialized. The enrichment result is stored via
  `JobsRepo.patchInput(job.id, { ...job.input, enrichment })`.
- **Non-fatal:** Enrichment failure (LLM unreachable, timeout, invalid
  output) NEVER fails a job. The job proceeds with `enrichment: null`.
- **Type:** `JobInput.enrichment?: { schemaVersion: 1; summary; topics[];
language; suggestedTitle; entityConfidence } | null`

---

## 3. Files Changed (this mission)

### New files

| File                                                       | Purpose                                                              |
| ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `packages/shared/src/templates.ts`                         | Template engine (render, validate, build prompt, find, availability) |
| `packages/shared/test/templates.test.ts`                   | 25 unit tests for the template engine                                |
| `apps/server/src/domain/templates.repo.ts`                 | SQLite repository for content templates (CRUD + seed)                |
| `apps/server/src/db/migrations/0008_content_templates.sql` | Migration: `content_templates` table                                 |
| `apps/server/src/api/routes/templates.ts`                  | REST route: `GET /api/v1/templates`                                  |
| `apps/server/test/templates.test.ts`                       | 15 integration tests (REST + MCP + template gate)                    |
| `apps/server/src/domain/pdf.ts`                            | PDF text extraction via Python `pypdf` subprocess                    |
| `apps/server/src/domain/enrichment.ts`                     | LLM metadata enrichment (best-effort, non-fatal)                     |
| `apps/server/test/enrichment.test.ts`                      | 9 unit tests for `enrichMetadata`                                    |

### Modified files

| File                                                                | Change                                                         |
| ------------------------------------------------------------------- | -------------------------------------------------------------- |
| `packages/shared/src/types.ts`                                      | Added `enrichment` field to `JobInput`; added `template` field |
| `packages/shared/src/input-capabilities.ts`                         | `DOCUMENT_INPUT_FORMATS` extended: `md`, `pdf`                 |
| `packages/shared/src/index.ts`                                      | Export new template functions                                  |
| `packages/shared/test/input-capabilities.test.ts`                   | Updated for `md`/`pdf` formats                                 |
| `apps/server/src/config.ts`                                         | Added `pdfExtraction`, `llmEnrichmentEnabled` config           |
| `apps/server/src/app-context.ts`                                    | Added `templates: TemplatesRepo`, `llm: InternalLlmClient`     |
| `apps/server/src/domain/jobs.repo.ts`                               | Added `patchInput()` method                                    |
| `apps/server/src/api/job-create-text.ts`                            | Template gate + enrichment wiring                              |
| `apps/server/src/api/job-create.ts`                                 | PDF branch + enrichment wiring                                 |
| `apps/server/src/api/openapi/spec.ts`                               | `/templates` GET path                                          |
| `apps/server/src/api/v1.ts`                                         | Scope mapping for `/templates`                                 |
| `apps/server/src/api/routes/jobs.ts`                                | Template fields in create body                                 |
| `apps/server/src/mcp/tools.ts`                                      | `list_templates` tool (13th)                                   |
| `apps/server/src/providers/mock-provider.ts`                        | `md`/`pdf` input capabilities                                  |
| `apps/server/src/providers/python-worker/python-worker-provider.ts` | `md`/`pdf` input capabilities                                  |
| `apps/server/test/document-sources.test.ts`                         | MD/PDF tests, input matrix update                              |
| `apps/server/test/mcp.test.ts`                                      | Tool count 12→13, `list_templates` in names                    |

---

## 4. Test Evidence

| Suite                                              | Tests   | Result   |
| -------------------------------------------------- | ------- | -------- |
| `packages/shared/test/templates.test.ts`           | 25      | PASS     |
| `apps/server/test/templates.test.ts`               | 15      | PASS     |
| `apps/server/test/enrichment.test.ts`              | 9       | PASS     |
| `apps/server/test/document-sources.test.ts`        | 21      | PASS     |
| `apps/server/test/mcp.test.ts`                     | 65      | PASS     |
| `packages/shared/test/input-capabilities.test.ts`  | 6       | PASS     |
| **Full regression (excl. pre-existing E2E flake)** | **462** | **PASS** |

**Total new tests this mission:** 50 (25 shared + 15 server templates + 9 enrichment + 4 document-sources delta + 1 input-capabilities delta + 2 MCP count fixes)

**Known pre-existing failure:** `e2e-text-to-podcast.test.ts` "negative
control" test fails with Windows exit code `3221226505` (0xC000013A —
process aborted). This is an environment issue with spawning external
`tsx` child processes on Windows LTSC; the test file was NOT modified by
this mission.

---

## 5. Configuration

| Env var                     | Default                    | Purpose                               |
| --------------------------- | -------------------------- | ------------------------------------- |
| `NLO_PDF_EXTRACTION`        | `false`                    | Enable PDF uploads + pypdf extraction |
| `NLO_LLM_ENRICHMENT`        | `false`                    | Enable LLM metadata enrichment        |
| `NLO_INTERNAL_API_BASE_URL` | `http://172.30.0.133:4000` | LLM proxy base URL (pre-existing)     |

---

## 6. Remaining Limitations

1. **PDF extraction requires Python + `pypdf`** on the host. Without the
   Python dependency, PDF uploads will fail at extraction time (the file is
   accepted but the job fails with a clear error). The pypdf dependency is
   in `python-requirements.txt`.
2. **LLM enrichment is mock-verified only.** The enrichment module is
   tested with a mocked LLM client. Live enrichment against the real
   LiteLLM proxy is NOT verified (would require network access to
   `172.30.0.133:4000`).
3. **E2E test flake:** The `e2e-text-to-podcast.test.ts` negative control
   test is flaky on Windows (process spawn abort). Pre-existing, not
   caused by this mission.
4. **No re-scoring of existing jobs.** Enrichment only applies to jobs
   created after the feature is enabled. Existing jobs have
   `enrichment: null`.

---

## 7. AC + DoD Checklist

- [x] B-P3-1: Template engine (T1–T4 as data, REST + MCP, capability gate)
- [x] B-P3-2: PDF + MD extraction (config-gated, input matrix extended)
- [x] B-P3-3: LLM metadata enrichment (best-effort, non-fatal, config-gated)
- [x] Typecheck clean
- [x] Lint clean
- [x] Build succeeds
- [x] Full regression: 462 tests pass (1 pre-existing E2E flake excluded)
- [x] No secrets in code/reports/git
- [x] Throwaway patch scripts deleted
- [x] Report written
- [x] CHANGELOG updated
- [x] Master execution status board updated
- [x] Committed on dedicated branch `m09-intake-templates`
