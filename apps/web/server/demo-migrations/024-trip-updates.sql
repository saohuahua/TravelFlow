CREATE TABLE demo_trip_updates_cache (
  tenant_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  trip_version INTEGER NOT NULL CHECK (trip_version > 0),
  channel TEXT NOT NULL CHECK (channel IN ('weather', 'flight', 'rail')),
  segment_key TEXT NOT NULL,
  source TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ready', 'stale')),
  observed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  previous_payload_json TEXT CHECK (previous_payload_json IS NULL OR json_valid(previous_payload_json)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, trip_id, trip_version, channel, segment_key, source),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id) ON DELETE CASCADE
) STRICT;

CREATE INDEX demo_trip_updates_lookup
  ON demo_trip_updates_cache (tenant_id, trip_id, channel, updated_at DESC);
