ALTER TABLE demo_trace_context ADD COLUMN provider_json TEXT CHECK (provider_json IS NULL OR json_valid(provider_json));

CREATE TABLE demo_eval_runs (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  experiment TEXT NOT NULL CHECK (experiment IN ('all', 'E1', 'E2', 'E3', 'E4')),
  split TEXT NOT NULL CHECK (split IN ('dev', 'holdout', 'all')),
  mode TEXT NOT NULL CHECK (mode IN ('mock', 'live')),
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  dataset_version TEXT NOT NULL,
  holdout_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT,
  error_code TEXT,
  summary_json TEXT CHECK (summary_json IS NULL OR json_valid(summary_json)),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_ai_engineers (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_eval_commands (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  run_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, request_key),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_ai_engineers (tenant_id, actor_id)
) STRICT;

CREATE INDEX demo_eval_runs_recent ON demo_eval_runs (tenant_id, created_at DESC);
