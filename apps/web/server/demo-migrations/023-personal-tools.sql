CREATE TABLE demo_personal_trip_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('check', 'note', 'expense')),
  item_key TEXT,
  source_version INTEGER,
  title TEXT NOT NULL,
  body_json TEXT NOT NULL CHECK (json_valid(body_json)),
  business_date TEXT,
  amount_fen INTEGER CHECK (amount_fen IS NULL OR amount_fen > 0),
  version INTEGER NOT NULL CHECK (version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id),
  CHECK (
    (kind = 'check' AND item_key IS NOT NULL AND source_version IS NOT NULL AND amount_fen IS NULL)
    OR (kind = 'note' AND item_key IS NULL AND amount_fen IS NULL)
    OR (kind = 'expense' AND item_key IS NULL AND amount_fen IS NOT NULL AND business_date IS NOT NULL)
  )
) STRICT;

CREATE UNIQUE INDEX demo_personal_check_once
  ON demo_personal_trip_items (tenant_id, actor_id, trip_id, item_key, source_version)
  WHERE kind = 'check';

CREATE INDEX demo_personal_trip_items_owner
  ON demo_personal_trip_items (tenant_id, actor_id, trip_id, kind, updated_at DESC, id DESC);

CREATE TABLE demo_me_shortcuts (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('tool', 'trip', 'plan')),
  resource_id TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  last_opened_at TEXT,
  version INTEGER NOT NULL CHECK (version > 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, resource_type, resource_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
