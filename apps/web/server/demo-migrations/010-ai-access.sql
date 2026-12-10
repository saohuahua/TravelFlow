CREATE TABLE demo_ai_engineers (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, actor_id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_people (tenant_id, actor_id)
) STRICT;

CREATE TABLE demo_ai_grants (
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  capability TEXT NOT NULL CHECK (capability IN ('trace.read', 'eval.read', 'eval.run', 'sandbox.read', 'sandbox.run')),
  PRIMARY KEY (tenant_id, actor_id, capability),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES demo_ai_engineers (tenant_id, actor_id) ON DELETE CASCADE
) STRICT;
