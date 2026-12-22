-- Phase 1 (P0): Native invoice metadata, smart wallet inbox, bill fuzzy pairing,
-- settlement split (personal_advance / corporate_card / company_direct),
-- deterministic per-diem allowance claims, and plan promotion (trip.create HITL).

CREATE TABLE demo_attachment_meta (
  attachment_id TEXT PRIMARY KEY REFERENCES demo_attachments (id) ON DELETE CASCADE,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actual_mime TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('native_xml', 'native_ofd', 'native_pdf', 'vlm', 'text', 'pdf')),
  tax_fen INTEGER CHECK (tax_fen IS NULL OR tax_fen >= 0),
  buyer_tax_id TEXT,
  seller_tax_id TEXT,
  is_red_offset INTEGER NOT NULL DEFAULT 0 CHECK (is_red_offset IN (0, 1)),
  is_voided INTEGER NOT NULL DEFAULT 0 CHECK (is_voided IN (0, 1)),
  replaced_by_attachment_id TEXT,
  replaced_by_doc_ref TEXT,
  subtype TEXT NOT NULL DEFAULT 'standard' CHECK (subtype IN ('standard', 'refund_fee', 'itinerary_sheet', 'aggregated_taxi')),
  payment_method TEXT NOT NULL DEFAULT 'personal_advance' CHECK (payment_method IN ('personal_advance', 'corporate_card', 'company_direct')),
  pair_status TEXT NOT NULL DEFAULT 'not_required' CHECK (pair_status IN ('not_required', 'complete', 'incomplete_pair')),
  occurred_at TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_attachment_meta_owner ON demo_attachment_meta (tenant_id, actor_id, source_kind);
CREATE INDEX demo_attachment_meta_replace ON demo_attachment_meta (tenant_id, replaced_by_doc_ref) WHERE replaced_by_doc_ref IS NOT NULL;

CREATE TABLE demo_smart_wallet_items (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  item_kind TEXT NOT NULL CHECK (item_kind IN ('receipt_file', 'bill_text', 'plan_text', 'xml', 'ofd', 'pdf', 'image')),
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  content_hash TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('native_xml', 'native_ofd', 'native_pdf', 'vlm', 'text', 'pdf')),
  status TEXT NOT NULL CHECK (status IN ('unassigned', 'assigned', 'dismissed', 'failed')),
  detected_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(detected_json)),
  warnings_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(warnings_json)),
  recommended_trip_id TEXT,
  recommended_confidence REAL CHECK (recommended_confidence IS NULL OR (recommended_confidence >= 0 AND recommended_confidence <= 1)),
  assigned_trip_id TEXT,
  assigned_attachment_id TEXT,
  storage_ref TEXT,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_smart_wallet_owner ON demo_smart_wallet_items (tenant_id, actor_id, status, updated_at DESC);
CREATE INDEX demo_smart_wallet_hash ON demo_smart_wallet_items (tenant_id, actor_id, content_hash);

CREATE TABLE demo_payment_bills (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('wechat', 'alipay', 'bank', 'other')),
  tx_date TEXT NOT NULL,
  amount_fen INTEGER NOT NULL CHECK (amount_fen >= 0),
  merchant TEXT NOT NULL,
  payment_ref TEXT,
  matched_attachment_id TEXT,
  match_score REAL CHECK (match_score IS NULL OR (match_score >= 0 AND match_score <= 1)),
  raw_summary TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_payment_bills_owner ON demo_payment_bills (tenant_id, actor_id, trip_id, tx_date);

CREATE TABLE demo_trip_payment_overrides (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('personal_advance', 'corporate_card', 'company_direct')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, trip_id, event_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;

CREATE TABLE demo_trip_allowance_claims (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  daily_rate_fen INTEGER NOT NULL CHECK (daily_rate_fen >= 0),
  client_hosted_meals_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(client_hosted_meals_json)),
  total_fen INTEGER NOT NULL CHECK (total_fen >= 0),
  breakdown_json TEXT NOT NULL CHECK (json_valid(breakdown_json)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id, trip_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;

CREATE TABLE demo_trip_promote_actions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES demo_travel_plans (id),
  plan_version INTEGER NOT NULL CHECK (plan_version >= 1),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'applied', 'rejected', 'stale', 'expired')),
  expires_at TEXT NOT NULL,
  decision TEXT CHECK (decision IN ('approve', 'reject')),
  result_json TEXT CHECK (json_valid(result_json)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;
CREATE INDEX demo_trip_promote_plan ON demo_trip_promote_actions (tenant_id, actor_id, plan_id, status);

CREATE TABLE demo_plan_promotions (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  plan_id TEXT PRIMARY KEY REFERENCES demo_travel_plans (id),
  action_id TEXT NOT NULL UNIQUE REFERENCES demo_trip_promote_actions (id),
  trip_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, trip_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, trip_id) REFERENCES demo_trips (tenant_id, id)
) STRICT;
