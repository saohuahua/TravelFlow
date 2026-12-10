CREATE TABLE demo_receipt_decisions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  change_json TEXT NOT NULL CHECK (json_valid(change_json)),
  previous_json TEXT CHECK (json_valid(previous_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;
CREATE INDEX demo_receipt_decisions_trip ON demo_receipt_decisions (tenant_id, actor_id, trip_id);
