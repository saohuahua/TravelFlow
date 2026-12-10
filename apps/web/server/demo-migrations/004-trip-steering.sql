CREATE TABLE demo_run_steering (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES demo_runs (id),
  revision INTEGER NOT NULL CHECK (revision > 1),
  constraints_json TEXT NOT NULL CHECK (json_valid(constraints_json)),
  UNIQUE (run_id, revision)
) STRICT;
