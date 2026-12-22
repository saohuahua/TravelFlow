-- 020-trace-calls: 调用级观测（每次真实模型调用一行）
CREATE TABLE demo_trace_calls (
  tenant_id TEXT NOT NULL,
  trace_id TEXT NOT NULL,
  span_id TEXT NOT NULL,
  parent_span_id TEXT,
  resource_kind TEXT NOT NULL CHECK (resource_kind IN ('travel', 'policy', 'receipt')),
  resource_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  attempt INTEGER NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  safe_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, trace_id, span_id)
) STRICT;

CREATE INDEX demo_trace_calls_resource ON demo_trace_calls (tenant_id, resource_kind, resource_id, start_at);
