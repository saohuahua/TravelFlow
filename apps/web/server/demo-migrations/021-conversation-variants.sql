CREATE TABLE demo_conversation_variants (
  run_id TEXT PRIMARY KEY REFERENCES demo_runs (id) ON DELETE CASCADE,
  original_run_id TEXT NOT NULL REFERENCES demo_runs (id) ON DELETE CASCADE,
  original_revision INTEGER NOT NULL CHECK (original_revision >= 1),
  intent TEXT NOT NULL CHECK (intent IN ('edit', 'regenerate', 'retry')),
  CHECK (run_id <> original_run_id)
) STRICT;
