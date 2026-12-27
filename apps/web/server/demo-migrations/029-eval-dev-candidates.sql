-- Phase 3 (P2): Redacted Eval dev regression candidates promoted from VLM diffs / failed traces.
-- CHECK (split = 'dev') hard-blocks mutation of frozen holdout datasets at the DB layer.

CREATE TABLE demo_eval_dev_candidates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('vlm_correction', 'trace_failure')),
  source_id TEXT NOT NULL,
  split TEXT NOT NULL DEFAULT 'dev' CHECK (split = 'dev'),
  summary_redacted TEXT NOT NULL,
  expected_assertion TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX demo_eval_dev_candidates_src ON demo_eval_dev_candidates (tenant_id, source_kind, source_id);
CREATE INDEX demo_eval_dev_candidates_tenant ON demo_eval_dev_candidates (tenant_id, created_at DESC);
