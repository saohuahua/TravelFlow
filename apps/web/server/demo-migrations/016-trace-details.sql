CREATE TABLE demo_trace_span_details (
  run_id TEXT NOT NULL REFERENCES demo_runs (id) ON DELETE CASCADE,
  span_key TEXT NOT NULL,
  detail_json TEXT NOT NULL CHECK (json_valid(detail_json)),
  PRIMARY KEY (run_id, span_key)
) STRICT;
