CREATE TABLE demo_people (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  account_id TEXT NOT NULL UNIQUE,
  organization TEXT NOT NULL,
  name TEXT NOT NULL,
  department TEXT NOT NULL,
  level TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee', 'finance')),
  compact INTEGER NOT NULL DEFAULT 0 CHECK (compact IN (0, 1)),
  PRIMARY KEY (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_logins (
  token_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_trips (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  from_city TEXT NOT NULL,
  to_city TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  estimated_fen INTEGER NOT NULL CHECK (estimated_fen >= 0),
  budget_fen INTEGER NOT NULL CHECK (budget_fen >= 0),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_sessions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('travel', 'policy')),
  title TEXT NOT NULL,
  branch_id TEXT NOT NULL UNIQUE,
  trip_id TEXT,
  head_id TEXT,
  latest_run_id TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (id, branch_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;
CREATE INDEX demo_session_owner ON demo_sessions (tenant_id, actor_id, kind, updated_at DESC);

CREATE TABLE demo_runs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'waiting_approval', 'succeeded', 'failed', 'cancelled', 'interrupted')),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  last_seq INTEGER NOT NULL CHECK (last_seq >= 0),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id, branch_id) REFERENCES demo_sessions (id, branch_id)
) STRICT;
CREATE UNIQUE INDEX demo_run_one_active ON demo_runs (branch_id) WHERE status IN ('running', 'waiting_approval');
CREATE INDEX demo_run_status ON demo_runs (status, updated_at);

CREATE TABLE demo_run_events (
  run_id TEXT NOT NULL REFERENCES demo_runs (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  event_json TEXT NOT NULL CHECK (json_valid(event_json)),
  PRIMARY KEY (run_id, seq)
) STRICT;

CREATE TABLE demo_receipts (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  command TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  PRIMARY KEY (tenant_id, actor_id, command, request_key),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
