-- 0010: Step 5 (bridge) — bundle metadata column.
-- Adds a single additive JSON TEXT column to the bundles table to carry
-- RAG green-answer metadata, botGate metadata, and per-request webhook URL.
-- Purely additive: existing rows get NULL; existing deployments apply this
-- on boot and keep working.

ALTER TABLE bundles ADD COLUMN metadata TEXT;
