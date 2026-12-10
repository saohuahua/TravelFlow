CREATE TABLE demo_trace_events (
  run_id TEXT NOT NULL REFERENCES demo_runs (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  event_json TEXT NOT NULL CHECK (json_valid(event_json)),
  PRIMARY KEY (run_id, seq)
) STRICT;

-- Keep diagnostic observations when the resumable SSE buffer expires.
CREATE VIEW demo_trace_event_projection AS
WITH source AS (
  SELECT run_id, seq, event_json, json_extract(event_json, '$.type') AS type,
    json_extract(event_json, '$.payload') AS payload
  FROM demo_run_events
)
SELECT run_id, seq, json_set(event_json, '$.payload', json(
  CASE WHEN type = 'retrieval.stage' THEN json_set(payload, '$.candidates', json((
    SELECT json_group_array(json_object('versionId', json_extract(value, '$.versionId'),
      'anchorId', json_extract(value, '$.anchorId'), 'applicableOn', json_extract(value, '$.applicableOn')))
    FROM json_each(payload, '$.candidates')
  ))) ELSE payload END
)) AS event_json
FROM source
WHERE type IN ('run.started', 'run.status', 'tool.status', 'retrieval.stage', 'revision.changed');

INSERT INTO demo_trace_events SELECT run_id, seq, event_json FROM demo_trace_event_projection;

CREATE TRIGGER demo_trace_event_written AFTER INSERT ON demo_run_events
BEGIN
  INSERT INTO demo_trace_events SELECT run_id, seq, event_json
  FROM demo_trace_event_projection WHERE run_id = NEW.run_id AND seq = NEW.seq;
END;
