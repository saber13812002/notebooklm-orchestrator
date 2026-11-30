-- 0009: Step 3a — Bundle API (RAG Green-Answer → NLO Bundle Pipeline).
--   * bundles: one row per bundle request. A bundle orchestrates multiple
--     content-generation jobs (deep_dive, audio_summary, text_summary,
--     blog_post, short_video) from a single green-answer input.
--   * bundle_items: one row per requested output within a bundle. Each item
--     maps to a child job (job_id) and tracks its own status.
--
-- Compatibility: pure CREATE TABLE IF NOT EXISTS + CREATE INDEX. Existing
-- deployments apply this on boot and keep working.

CREATE TABLE IF NOT EXISTS bundles (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'created',
  content TEXT NOT NULL,
  language TEXT NOT NULL,
  title TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS bundle_items (
  id TEXT PRIMARY KEY,
  bundle_id TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  job_id TEXT REFERENCES jobs(id),
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bundle_items_bundle ON bundle_items(bundle_id);
CREATE INDEX IF NOT EXISTS idx_bundle_items_job ON bundle_items(job_id);
