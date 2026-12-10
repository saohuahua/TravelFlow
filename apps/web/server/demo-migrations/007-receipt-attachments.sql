CREATE TABLE demo_attachments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL CHECK (mime IN ('text/plain', 'application/pdf', 'image/png', 'image/jpeg')),
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  content_hash TEXT NOT NULL,
  active_attempt INTEGER NOT NULL CHECK (active_attempt > 0),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, actor_id, trip_id, content_hash),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;

CREATE TABLE demo_attachment_attempts (
  attachment_id TEXT NOT NULL REFERENCES demo_attachments (id),
  attempt INTEGER NOT NULL CHECK (attempt > 0),
  status TEXT NOT NULL CHECK (status IN ('processing', 'ready', 'needs_review', 'failed')),
  result_json TEXT CHECK (json_valid(result_json)),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  PRIMARY KEY (attachment_id, attempt)
) STRICT;
