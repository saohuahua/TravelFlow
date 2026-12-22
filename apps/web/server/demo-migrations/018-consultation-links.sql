CREATE TABLE demo_consultation_links (
  child_branch_id TEXT PRIMARY KEY REFERENCES demo_sessions (branch_id),
  source_branch_id TEXT NOT NULL REFERENCES demo_sessions (branch_id),
  source_run_id TEXT NOT NULL REFERENCES demo_runs (id),
  source_revision INTEGER NOT NULL CHECK (source_revision > 0),
  created_at TEXT NOT NULL,
  CHECK (child_branch_id <> source_branch_id),
  UNIQUE (source_branch_id, source_run_id, source_revision)
) STRICT;
CREATE INDEX demo_consultation_source ON demo_consultation_links (source_branch_id, source_run_id);
