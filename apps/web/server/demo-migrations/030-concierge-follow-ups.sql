CREATE TABLE IF NOT EXISTS concierge_grants (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'return_review'),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS concierge_tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'return_review'),
  state TEXT NOT NULL CHECK (state IN (
    'scheduled', 'running', 'waiting_user', 'waiting_event',
    'retry_scheduled', 'blocked', 'completed', 'cancelled'
  )),
  version INTEGER NOT NULL DEFAULT 1,
  grant_ref TEXT NOT NULL,
  grant_expires_at INTEGER NOT NULL,
  strategy_version TEXT NOT NULL,
  bound_case_id TEXT,
  due_at INTEGER,
  next_at INTEGER,
  dirty_seq INTEGER NOT NULL DEFAULT 0,
  handled_seq INTEGER NOT NULL DEFAULT 0,
  last_trigger TEXT NOT NULL DEFAULT 'created',
  lease_epoch INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER,
  attempt_no INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_fact_key TEXT,
  last_reason TEXT,
  end_reason TEXT CHECK (end_reason IN ('user_stopped', 'access_revoked', 'grant_expired', 'completed')),
  checked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_concierge_tasks_active_unique
  ON concierge_tasks (tenant_id, actor_id, trip_id, kind)
  WHERE state NOT IN ('completed', 'cancelled');

CREATE INDEX IF NOT EXISTS idx_concierge_tasks_due
  ON concierge_tasks (state, next_at, id);

CREATE INDEX IF NOT EXISTS idx_concierge_tasks_lease
  ON concierge_tasks (state, lease_until);

CREATE TABLE IF NOT EXISTS concierge_attempts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  lease_epoch INTEGER NOT NULL,
  captured_seq INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN (
    'started', 'committed', 'superseded', 'interrupted', 'failed', 'cancelled', 'revoked'
  )),
  reason TEXT,
  fact_key TEXT,
  run_id TEXT,
  revision INTEGER,
  UNIQUE (task_id, attempt_no)
) STRICT;

CREATE TABLE IF NOT EXISTS concierge_todos (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  fact_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  headline TEXT NOT NULL,
  summary TEXT NOT NULL,
  trip_version INTEGER,
  precheck_version TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (task_id, fact_key)
) STRICT;
