CREATE TABLE demo_showcase_state (
  tenant_id TEXT PRIMARY KEY,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  pack_version TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
