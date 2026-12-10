ALTER TABLE demo_sessions ADD COLUMN root_session_id TEXT REFERENCES demo_sessions (id);
ALTER TABLE demo_sessions ADD COLUMN parent_branch_id TEXT REFERENCES demo_sessions (branch_id);
ALTER TABLE demo_sessions ADD COLUMN fork_node_id TEXT;
CREATE INDEX demo_session_branches ON demo_sessions (root_session_id, updated_at);

CREATE TABLE demo_session_checkpoints (
  node_id TEXT PRIMARY KEY,
  session_row_id TEXT NOT NULL REFERENCES demo_sessions (id),
  run_id TEXT NOT NULL REFERENCES demo_runs (id),
  revision INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  UNIQUE (run_id, revision)
) STRICT;
CREATE INDEX demo_session_checkpoint_branch ON demo_session_checkpoints (session_row_id);

INSERT INTO demo_session_checkpoints
SELECT json_extract(r.snapshot_json, '$.messages[#-1].id'), s.id, r.id, r.revision, r.snapshot_json
FROM demo_runs r JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id
WHERE s.kind = 'travel' AND r.status = 'succeeded'
  AND json_extract(r.snapshot_json, '$.messages[#-1].role') = 'assistant';
