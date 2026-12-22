CREATE TABLE demo_travel_plans (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  title TEXT NOT NULL,
  city TEXT,
  start_date TEXT,
  end_date TEXT,
  body_json TEXT NOT NULL CHECK (json_valid(body_json)),
  source_session_id TEXT,
  source_branch_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  trashed_at TEXT,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE INDEX demo_travel_plans_owner ON demo_travel_plans (tenant_id, actor_id, trashed_at, updated_at);
