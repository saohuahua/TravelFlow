CREATE TABLE demo_trace_context (
  run_id TEXT NOT NULL REFERENCES demo_runs (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  skill_tokens INTEGER NOT NULL CHECK (skill_tokens >= 0),
  history_before INTEGER NOT NULL CHECK (history_before >= 0),
  history_after INTEGER NOT NULL CHECK (history_after >= 0),
  evidence_tokens INTEGER NOT NULL CHECK (evidence_tokens >= 0),
  tool_tokens INTEGER NOT NULL CHECK (tool_tokens >= 0),
  PRIMARY KEY (run_id, revision)
) STRICT;

CREATE INDEX demo_sessions_tenant_kind ON demo_sessions (tenant_id, kind);
CREATE INDEX demo_attachments_tenant ON demo_attachments (tenant_id, created_at);
