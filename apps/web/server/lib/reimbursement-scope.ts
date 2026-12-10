import type { DatabaseSync } from 'node:sqlite';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';

export function assertEvidenceEditable(db: DatabaseSync, actor: Scope, tripId: string) {
  const locked = db.prepare(`SELECT 1 FROM demo_reimbursements WHERE tenant_id = ? AND actor_id = ? AND trip_id = ?
    AND status IN ('submitted', 'in_review', 'resubmitted')`).get(actor.tenantId, actor.actorId, tripId);
  if (locked) fail(409, 'EVIDENCE_LOCKED', '此报销正在审核，退回补件后可继续编辑');
}

export function reimbursementProject(db: DatabaseSync, owner: Scope, tripId: string) {
  const row = db.prepare(`SELECT r.project_id FROM demo_trip_budget_refs r JOIN demo_trips t
    ON t.tenant_id = r.tenant_id AND t.id = r.trip_id WHERE t.tenant_id = ? AND t.actor_id = ? AND t.id = ?`)
    .get(owner.tenantId, owner.actorId, tripId);
  return typeof row?.project_id === 'string' ? row.project_id : null;
}

export function findPriorClaims(db: DatabaseSync, owner: Scope, projectId: string, keys: readonly string[], excludedCaseId?: string) {
  const lookup = db.prepare(`SELECT 1 FROM demo_reimbursement_keys WHERE tenant_id = ? AND claim_hash = ?
    AND (project_id = ? OR actor_id = ?) AND (? IS NULL OR case_id <> ?)`);
  return keys.filter((key) => lookup.get(owner.tenantId, key, projectId, owner.actorId, excludedCaseId ?? null, excludedCaseId ?? null));
}
