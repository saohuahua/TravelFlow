CREATE TABLE demo_reimbursements (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'submitted', 'in_review', 'approved', 'returned', 'resubmitted')),
  version INTEGER NOT NULL CHECK (version >= 1),
  snapshot_no INTEGER NOT NULL CHECK (snapshot_no >= 1),
  reviewer_id TEXT,
  return_reason TEXT,
  missing_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(missing_json)),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, reviewer_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;
CREATE UNIQUE INDEX demo_one_open_reimbursement ON demo_reimbursements (tenant_id, trip_id) WHERE status <> 'approved';
CREATE INDEX demo_reimbursement_queue ON demo_reimbursements (tenant_id, project_id, status, updated_at);

CREATE TABLE demo_reimbursement_snapshots (
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id),
  number INTEGER NOT NULL,
  precheck_json TEXT NOT NULL CHECK (json_valid(precheck_json)),
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  PRIMARY KEY (case_id, number)
) STRICT;

CREATE TABLE demo_reimbursement_actions (
  id TEXT PRIMARY KEY,
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id),
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  case_version INTEGER NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'applied', 'rejected', 'stale', 'expired')),
  expires_at TEXT NOT NULL,
  decision TEXT CHECK (decision IN ('approve', 'reject')),
  result_json TEXT CHECK (json_valid(result_json)),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE UNIQUE INDEX demo_reimbursement_pending ON demo_reimbursement_actions (case_id) WHERE status = 'pending';

CREATE TABLE demo_reimbursement_audit (
  action_id TEXT PRIMARY KEY REFERENCES demo_reimbursement_actions (id),
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id),
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  outcome TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_reimbursement_expenses (
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id),
  event_id TEXT NOT NULL,
  amount_fen INTEGER NOT NULL CHECK (amount_fen >= 0),
  PRIMARY KEY (case_id, event_id)
) STRICT;

CREATE TABLE demo_reimbursement_keys (
  tenant_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  claim_hash TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id),
  PRIMARY KEY (tenant_id, project_id, claim_hash),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_reimbursement_owner_keys ON demo_reimbursement_keys (tenant_id, actor_id, claim_hash);
