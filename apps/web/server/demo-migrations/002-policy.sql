CREATE TABLE policy_versions (
  tenant_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  family_id TEXT NOT NULL,
  title TEXT NOT NULL,
  version_label TEXT NOT NULL,
  published_at TEXT NOT NULL,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  department_id TEXT,
  markdown TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  PRIMARY KEY (tenant_id, version_id),
  CHECK (effective_to IS NULL OR effective_from < effective_to)
) STRICT;

CREATE TABLE policy_sections (
  tenant_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  anchor_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  section_json TEXT NOT NULL CHECK (json_valid(section_json)),
  PRIMARY KEY (tenant_id, version_id, anchor_id),
  FOREIGN KEY (tenant_id, version_id) REFERENCES policy_versions (tenant_id, version_id)
) STRICT;

CREATE TABLE policy_rules (
  tenant_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  anchor_id TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  rule_json TEXT NOT NULL CHECK (json_valid(rule_json)),
  PRIMARY KEY (tenant_id, rule_id),
  FOREIGN KEY (tenant_id, version_id, anchor_id) REFERENCES policy_sections (tenant_id, version_id, anchor_id)
) STRICT;
CREATE INDEX policy_rules_by_version ON policy_rules (tenant_id, version_id);

CREATE TABLE policy_snapshots (
  tenant_id TEXT NOT NULL,
  snapshot_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  PRIMARY KEY (tenant_id, snapshot_id)
) STRICT;

CREATE VIRTUAL TABLE policy_fts USING fts5(tenant_id UNINDEXED, version_id UNINDEXED, anchor_id UNINDEXED, tokens);

CREATE TABLE policy_vectors (
  tenant_id TEXT NOT NULL,
  index_revision TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  dimension INTEGER NOT NULL CHECK (dimension > 0),
  version_id TEXT NOT NULL,
  anchor_id TEXT NOT NULL,
  vector_json TEXT NOT NULL CHECK (json_valid(vector_json)),
  PRIMARY KEY (tenant_id, index_revision, provider, model, dimension, version_id, anchor_id),
  FOREIGN KEY (tenant_id, version_id, anchor_id) REFERENCES policy_sections (tenant_id, version_id, anchor_id)
) STRICT;
