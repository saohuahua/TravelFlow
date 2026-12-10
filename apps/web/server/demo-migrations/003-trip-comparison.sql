ALTER TABLE demo_trips ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1);

CREATE TABLE demo_trip_change_terms (
  tenant_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  meeting_date TEXT NOT NULL,
  return_date TEXT NOT NULL,
  city_tier INTEGER NOT NULL CHECK (city_tier >= 1),
  transport_fen INTEGER NOT NULL CHECK (transport_fen >= 0),
  hotel_fen INTEGER NOT NULL CHECK (hotel_fen >= 0),
  incidentals_fen INTEGER NOT NULL CHECK (incidentals_fen >= 0),
  change_fee_fen INTEGER NOT NULL CHECK (change_fee_fen >= 0),
  standard_night_fen INTEGER NOT NULL CHECK (standard_night_fen >= 0),
  agreement_night_fen INTEGER NOT NULL CHECK (agreement_night_fen >= 0),
  extra_incidentals_day_fen INTEGER NOT NULL CHECK (extra_incidentals_day_fen >= 0),
  project_available_fen INTEGER NOT NULL CHECK (project_available_fen >= 0),
  PRIMARY KEY (tenant_id, trip_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;

CREATE TABLE demo_trip_business_snapshots (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL UNIQUE REFERENCES demo_runs (id),
  tenant_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  base_trip_version INTEGER NOT NULL CHECK (base_trip_version >= 1),
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;

CREATE TABLE demo_trip_drafts (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES demo_runs (id),
  business_snapshot_id TEXT NOT NULL REFERENCES demo_trip_business_snapshots (id),
  branch_id TEXT NOT NULL REFERENCES demo_sessions (branch_id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  scenario TEXT NOT NULL CHECK (scenario IN ('A', 'B')),
  draft_json TEXT NOT NULL CHECK (json_valid(draft_json)),
  UNIQUE (run_id, revision, scenario)
) STRICT;

CREATE TABLE demo_trip_calculations (
  id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL UNIQUE REFERENCES demo_trip_drafts (id),
  run_id TEXT NOT NULL REFERENCES demo_runs (id),
  calculation_json TEXT NOT NULL CHECK (json_valid(calculation_json))
) STRICT;
CREATE INDEX demo_trip_calculations_run ON demo_trip_calculations (run_id);

CREATE TABLE demo_trip_evidence (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES demo_runs (id),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json))
) STRICT;

CREATE TABLE demo_trip_calculation_evidence (
  calculation_id TEXT NOT NULL REFERENCES demo_trip_calculations (id),
  evidence_id TEXT NOT NULL REFERENCES demo_trip_evidence (id),
  PRIMARY KEY (calculation_id, evidence_id)
) STRICT;
