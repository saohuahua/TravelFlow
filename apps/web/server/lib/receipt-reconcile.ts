import type { DatabaseSync } from 'node:sqlite';
import type { ApprovedCost, CostSplit, ReceiptPrecheck } from '@travelflow/shared/receipt';
import { buildReconciliation } from '@travelflow/ai-core/receipt/reconcile';
import type { Scope } from './demo-identity';

// Called only after trip ownership has been checked. Finance consumes the saved projection.
export function reconcileTrip(db: DatabaseSync, owner: Scope, tripId: string, ledger: ReceiptPrecheck) {
  const scope = [owner.tenantId, owner.actorId, tripId] as const;
  const first = db.prepare(`SELECT b.snapshot_json FROM demo_trip_business_snapshots b
    JOIN demo_runs r ON r.id = b.run_id JOIN demo_sessions s ON s.id = r.session_id
    WHERE b.tenant_id = ? AND s.tenant_id = b.tenant_id AND s.actor_id = ? AND b.trip_id = ?
      AND b.base_trip_version = 1 AND s.kind = 'travel'
    ORDER BY b.rowid LIMIT 1`).get(...scope);
  const original = first ? JSON.parse(String(first.snapshot_json)) as CostSplit : null;
  const requests = db.prepare(`SELECT c.status, a.run_id, a.payload_json,
      (SELECT json_extract(other.calculation_json,'$.result.nodes.budget.totalFen')
       FROM demo_trip_drafts d JOIN demo_trip_calculations other ON other.draft_id = d.id
       WHERE d.run_id = a.run_id AND d.revision = a.revision AND other.id <> k.id LIMIT 1) AS alternative
    FROM demo_trip_change_requests c JOIN demo_trip_actions a ON a.id = c.submitted_action_id
    JOIN demo_trip_calculations k ON k.id = json_extract(a.payload_json,'$.calculationId') AND k.run_id = a.run_id
    WHERE c.tenant_id = ? AND a.tenant_id = c.tenant_id AND a.actor_id = ? AND c.trip_id = ?
      AND a.status = 'applied' AND c.status IN ('pending','approved')`).all(...scope);
  const approvals = requests.filter(row => row.status === 'approved').map(row => {
    const { tripVersion, baselineFen, totalFen, scenario, calculationId, transportFen, hotelFen, incidentalsFen } =
      JSON.parse(String(row.payload_json)) as ApprovedCost;
    return { runId: String(row.run_id), tripVersion, baselineFen, totalFen, scenario, calculationId, transportFen, hotelFen, incidentalsFen,
      ...(typeof row.alternative === 'number' ? { alternativeFen: row.alternative } : {}) };
  });
  return buildReconciliation(ledger, original, approvals, requests.some(row => row.status === 'pending'));
}
