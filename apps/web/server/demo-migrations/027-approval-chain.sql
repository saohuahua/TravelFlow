-- Phase 2 (P1): Multi-level approval chain, reporting hierarchy, and immutable delegation audit.
-- Enterprise SSO and org webhook sync remain intentionally deferred.

CREATE TABLE demo_org_reporting (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  manager_actor_id TEXT,
  director_actor_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, manager_actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, director_actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_org_reporting_manager ON demo_org_reporting (tenant_id, manager_actor_id);

CREATE TABLE demo_approval_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('trip_change', 'reimbursement')),
  min_amount_fen INTEGER NOT NULL DEFAULT 0 CHECK (min_amount_fen >= 0),
  requires_over_budget INTEGER NOT NULL DEFAULT 0 CHECK (requires_over_budget IN (0, 1)),
  requires_force_majeure INTEGER NOT NULL DEFAULT 0 CHECK (requires_force_majeure IN (0, 1)),
  steps_json TEXT NOT NULL CHECK (json_valid(steps_json)),
  priority INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX demo_approval_rules_tenant ON demo_approval_rules (tenant_id, scope_kind, enabled, priority);

CREATE TABLE demo_approval_instances (
  action_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('trip_change', 'reimbursement')),
  target_id TEXT NOT NULL,
  requester_actor_id TEXT NOT NULL,
  title TEXT NOT NULL,
  amount_fen INTEGER NOT NULL CHECK (amount_fen >= 0),
  over_budget INTEGER NOT NULL DEFAULT 0 CHECK (over_budget IN (0, 1)),
  force_majeure INTEGER NOT NULL DEFAULT 0 CHECK (force_majeure IN (0, 1)),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'returned')),
  current_step_order INTEGER NOT NULL CHECK (current_step_order >= 1),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  payload_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, requester_actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_approval_instances_owner ON demo_approval_instances (tenant_id, requester_actor_id, status, updated_at DESC);
CREATE INDEX demo_approval_instances_target ON demo_approval_instances (tenant_id, target_kind, target_id);

CREATE TABLE demo_approval_steps (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  action_id TEXT NOT NULL REFERENCES demo_approval_instances (action_id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL CHECK (step_order >= 1),
  required_capability TEXT NOT NULL,
  assignee_actor_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('waiting', 'pending', 'approved', 'rejected', 'returned')),
  decision_note TEXT,
  delegated_from TEXT,
  decided_by TEXT,
  decided_at TEXT,
  UNIQUE (action_id, step_order),
  FOREIGN KEY (tenant_id, assignee_actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_approval_steps_assignee ON demo_approval_steps (tenant_id, assignee_actor_id, status);

CREATE TABLE demo_approval_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  action_id TEXT NOT NULL REFERENCES demo_approval_instances (action_id) ON DELETE CASCADE,
  step_id TEXT,
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created', 'approved', 'rejected', 'returned', 'delegated')),
  note TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_approval_audit_action ON demo_approval_audit (tenant_id, action_id, created_at);
