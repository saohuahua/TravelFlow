-- Phase 2 (P1): Tenant invoice title, visual policy/allowance/close-day config,
-- configurable CSV/XLSX export templates, and cold-start onboarding status.

CREATE TABLE demo_tenant_configs (
  tenant_id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  invoice_title_json TEXT NOT NULL CHECK (json_valid(invoice_title_json)),
  policy_config_json TEXT NOT NULL CHECK (json_valid(policy_config_json)),
  onboarding_step INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_step >= 0 AND onboarding_step <= 3),
  onboarding_completed_at TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE demo_tenant_config_audit (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  diff_summary TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX demo_tenant_config_audit_tenant ON demo_tenant_config_audit (tenant_id, created_at DESC);

CREATE TABLE demo_export_templates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  format TEXT NOT NULL CHECK (format IN ('csv', 'xlsx')),
  columns_json TEXT NOT NULL CHECK (json_valid(columns_json)),
  account_codes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(account_codes_json)),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX demo_export_templates_tenant ON demo_export_templates (tenant_id, is_default, updated_at DESC);
