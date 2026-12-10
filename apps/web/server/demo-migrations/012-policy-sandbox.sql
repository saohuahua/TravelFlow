CREATE TABLE sandbox_drafts (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  projection_json TEXT NOT NULL CHECK (json_valid(projection_json)),
  frozen_json TEXT NOT NULL CHECK (json_valid(frozen_json)),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_ai_engineers (tenant_id, actor_id)
) STRICT;

CREATE TABLE sandbox_runs (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  projection_json TEXT NOT NULL CHECK (json_valid(projection_json)),
  result_json TEXT NOT NULL CHECK (json_valid(result_json)),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, draft_id) REFERENCES sandbox_drafts (tenant_id, id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_ai_engineers (tenant_id, actor_id)
) STRICT;

CREATE TABLE sandbox_commands (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  command TEXT NOT NULL,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  result_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, command, request_key),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_ai_engineers (tenant_id, actor_id)
) STRICT;

CREATE INDEX sandbox_drafts_recent ON sandbox_drafts (tenant_id, created_at DESC);
CREATE INDEX sandbox_runs_recent ON sandbox_runs (tenant_id, created_at DESC);
