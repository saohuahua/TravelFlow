-- Phase 1 (P0) + Phase 3 (P2) foundation:
-- Deterministic audit risk signals, green pool batch pre-review receipts with samplingSeed,
-- structured return item annotations, grounded AI audit brief cache, and redacted VLM correction inbox.

CREATE TABLE demo_audit_risk_snapshots (
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id) ON DELETE CASCADE,
  snapshot_no INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  signals_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(signals_json)),
  green_pool_eligible INTEGER NOT NULL DEFAULT 0 CHECK (green_pool_eligible IN (0, 1)),
  random_audit_hold INTEGER NOT NULL DEFAULT 0 CHECK (random_audit_hold IN (0, 1)),
  sampling_seed TEXT,
  evaluated_at TEXT NOT NULL,
  PRIMARY KEY (case_id, snapshot_no)
) STRICT;
CREATE INDEX demo_audit_risk_tenant ON demo_audit_risk_snapshots (tenant_id, green_pool_eligible, random_audit_hold);

CREATE TABLE demo_finance_batch_receipts (
  batch_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  sampling_rate_bps INTEGER NOT NULL CHECK (sampling_rate_bps >= 0 AND sampling_rate_bps <= 10000),
  sampling_seed TEXT NOT NULL,
  approved_case_ids_json TEXT NOT NULL CHECK (json_valid(approved_case_ids_json)),
  held_case_ids_json TEXT NOT NULL CHECK (json_valid(held_case_ids_json)),
  kicked_case_ids_json TEXT NOT NULL CHECK (json_valid(kicked_case_ids_json)),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, actor_id, idempotency_key),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_finance_batch_tenant ON demo_finance_batch_receipts (tenant_id, created_at DESC);

CREATE TABLE demo_reimbursement_annotations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id) ON DELETE CASCADE,
  action_id TEXT NOT NULL REFERENCES demo_reimbursement_actions (id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('event', 'attachment')),
  target_id TEXT NOT NULL,
  reason_code TEXT NOT NULL CHECK (reason_code IN (
    'MISSING_ITINERARY', 'TAX_ID_ERROR', 'OVER_CAP_NEED_APPROVAL',
    'BLURRY_IMAGE', 'DATE_MISMATCH', 'DUPLICATE_SUSPECT'
  )),
  note TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX demo_reimbursement_annotations_case ON demo_reimbursement_annotations (tenant_id, case_id, created_at DESC);

CREATE TABLE demo_finance_ai_briefs (
  case_id TEXT NOT NULL REFERENCES demo_reimbursements (id) ON DELETE CASCADE,
  snapshot_no INTEGER NOT NULL,
  tenant_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  brief_json TEXT NOT NULL CHECK (json_valid(brief_json)),
  mode TEXT NOT NULL CHECK (mode IN ('deterministic', 'live', 'mock')),
  generated_at TEXT NOT NULL,
  PRIMARY KEY (case_id, snapshot_no)
) STRICT;
CREATE INDEX demo_finance_ai_briefs_tenant ON demo_finance_ai_briefs (tenant_id, generated_at DESC);

CREATE TABLE demo_eval_correction_inbox (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('vlm_correction', 'trace_failure')),
  field_name TEXT NOT NULL,
  confidence_band TEXT NOT NULL CHECK (confidence_band IN ('high', 'medium', 'low')),
  had_bbox INTEGER NOT NULL DEFAULT 0 CHECK (had_bbox IN (0, 1)),
  original_redacted TEXT NOT NULL,
  corrected_redacted TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX demo_eval_correction_tenant ON demo_eval_correction_inbox (tenant_id, created_at DESC);
