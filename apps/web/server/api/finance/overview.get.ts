import { fail } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';
import { getShowcaseStatus } from '../../lib/demo-showcase';

const poolLabels: Record<string, string> = {
  'customer-delivery': '华南客户交付专项池',
  'east-summit': '华东医疗峰会预算池',
  'north-bidding': '华北政企招标预算池',
};

export default signedInApi((_event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法访问财务工作台');
  const rows = db.prepare(`SELECT p.project_id, p.budget_month, p.remaining_fen,
    COALESCE((SELECT SUM(json_extract(a.payload_json, '$.deltaFen'))
      FROM demo_trip_actions a
      WHERE a.tenant_id = p.tenant_id AND a.stage = 'finance' AND a.status = 'pending'
        AND json_extract(a.payload_json, '$.projectId') = p.project_id), 0) AS pending_delta_fen,
    COALESCE((SELECT COUNT(*) FROM demo_reimbursements r
      WHERE r.tenant_id = p.tenant_id AND r.project_id = p.project_id AND r.status = 'approved'), 0) AS approved_claims_count
    FROM demo_budget_pools p
    JOIN demo_finance_project_access f ON f.tenant_id = p.tenant_id AND f.project_id = p.project_id
    WHERE p.tenant_id = ? AND f.actor_id = ?
    ORDER BY p.project_id`).all(actor.tenantId, actor.actorId) as {
      project_id: string;
      budget_month: string;
      remaining_fen: number;
      pending_delta_fen: number;
      approved_claims_count: number;
    }[];

  return {
    showcaseActive: getShowcaseStatus(db, actor.tenantId).active,
    pools: rows.map((row) => ({
      projectId: row.project_id,
      label: poolLabels[row.project_id] ?? row.project_id,
      budgetMonth: row.budget_month,
      remainingFen: row.remaining_fen,
      pendingDeltaFen: row.pending_delta_fen,
      approvedClaimsCount: row.approved_claims_count,
    })),
  };
});
