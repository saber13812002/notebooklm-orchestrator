-- 0008: M09 (B-P3-1) — content templates as versioned DATA (ADR-002 decision 4).
--   * content_templates: one row per (id, version) template. Templates are DATA,
--     not code: the prompt, the settable params, the required capabilities, and
--     the artifact contract are all stored as rows. A job snapshot freezes
--     template + template_version, so later edits never change a running or
--     finished job.
--   * prompt: the master prompt with {{language}}/{{length}}/{{style}}/
--     {{instructions}}/{{source}} placeholders. The {{source}} placeholder marks
--     the single untrusted-content region (delimited at render time by
--     <<<SOURCE>>>…<<<END SOURCE>>>).
--   * params / capabilities / input_kinds / artifacts: JSON text (canonical
--     serialization of the shared ContentTemplate fields). Parsed back to
--     ContentTemplate by the TemplatesRepo.
--   * status: 'active' | 'deprecated'. T1/T2 are active (podcast pipeline);
--     T3/T4 are deprecated (worker ops not yet implemented — P4-5) and are
--     listed but marked unavailable by the honesty rule.
--
-- Compatibility: pure CREATE TABLE IF NOT EXISTS + CREATE UNIQUE INDEX +
-- idempotent seed INSERTs. Existing deployments apply this on boot and keep
-- working. The seed rows mirror packages/shared/src/templates.ts
-- (CONTENT_TEMPLATE_CATALOG); the repo re-seeds on boot only when a (id, version)
-- pair is absent, so an operator-edited row is never clobbered.

CREATE TABLE IF NOT EXISTS content_templates (
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  display_name TEXT NOT NULL,
  description TEXT NOT NULL,
  input_kinds TEXT NOT NULL,        -- JSON array of InputKind
  prompt TEXT NOT NULL,             -- master prompt with {{...}} placeholders
  params TEXT NOT NULL,             -- JSON array of TemplateParamSpec
  capabilities TEXT NOT NULL,       -- JSON array of provider operation ids
  artifacts TEXT NOT NULL,          -- JSON array of TemplateArtifact
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  PRIMARY KEY (id, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_templates_id_version
  ON content_templates(id, version);
CREATE INDEX IF NOT EXISTS idx_content_templates_status ON content_templates(status);
