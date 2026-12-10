CREATE TABLE demo_budget_pools (
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  budget_month TEXT NOT NULL,
  remaining_fen INTEGER NOT NULL CHECK (remaining_fen >= 0),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY (tenant_id, project_id, budget_month)
) STRICT;

CREATE TABLE demo_trip_budget_refs (
  tenant_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  budget_month TEXT NOT NULL,
  PRIMARY KEY (tenant_id, trip_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id),
  FOREIGN KEY (tenant_id, project_id, budget_month) REFERENCES demo_budget_pools (tenant_id, project_id, budget_month)
) STRICT;

CREATE TABLE demo_finance_project_access (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, project_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_trip_actions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES demo_runs (id),
  revision INTEGER NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('employee', 'finance')),
  change_id TEXT,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  payload_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'applied', 'rejected', 'stale', 'expired')),
  decision TEXT CHECK (decision IN ('approve', 'reject')),
  result_json TEXT CHECK (json_valid(result_json)),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE UNIQUE INDEX demo_trip_pending_per_run ON demo_trip_actions (run_id) WHERE status = 'pending';
CREATE INDEX demo_trip_actions_scope ON demo_trip_actions (tenant_id, stage, status);

CREATE TABLE demo_trip_change_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  submitted_action_id TEXT NOT NULL UNIQUE REFERENCES demo_trip_actions (id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'stale', 'expired')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;

CREATE TABLE demo_trip_action_audit (
  action_id TEXT PRIMARY KEY REFERENCES demo_trip_actions (id),
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied', 'rejected', 'stale', 'expired')),
  at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
