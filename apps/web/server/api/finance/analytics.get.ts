import { returnReasonLabels, type ReceiptPrecheck } from '@travelflow/shared/receipt';
import { fail } from '../../lib/demo-http';
import { signedInApi } from '../../lib/demo-runtime';

export default signedInApi((_event, db, actor) => {
  if (actor.role !== 'finance') fail(403, 'FINANCE_REQUIRED', '当前身份无法查看财务运营看板');

  const cases = db.prepare(`SELECT c.id, c.project_id, c.status, c.snapshot_no, s.precheck_json,
      r.signals_json, r.random_audit_hold, r.green_pool_eligible
    FROM demo_reimbursements c
    JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
    JOIN demo_reimbursement_snapshots s ON s.case_id = c.id AND s.number = c.snapshot_no
    LEFT JOIN demo_audit_risk_snapshots r ON r.case_id = c.id AND r.snapshot_no = c.snapshot_no
    WHERE c.tenant_id = ? AND f.actor_id = ? AND c.status <> 'draft'`).all(actor.tenantId, actor.actorId) as Record<string, unknown>[];

  const categoryFen: Record<string, number> = { flight: 0, rail: 0, hotel: 0, taxi: 0, meal: 0 };
  const projectMap = new Map<string, { projectId: string; caseCount: number; totalFen: number; overCapCount: number }>();
  let overCapCount = 0;
  let randomAuditHoldCount = 0;
  let greenEligibleCount = 0;

  for (const row of cases) {
    const projectId = String(row.project_id);
    const pre = JSON.parse(String(row.precheck_json)) as ReceiptPrecheck;
    const isOverCap = pre.warnings.some((w) => ['hotel_cap_exceeded', 'receipt_cap_exceeded', 'trip_budget_exceeded'].includes(w.code));
    if (isOverCap) overCapCount++;
    if (row.random_audit_hold) randomAuditHoldCount++;
    if (row.green_pool_eligible) greenEligibleCount++;
    for (const ev of pre.events) {
      if (ev.eligibleFen > 0) categoryFen[ev.category] = (categoryFen[ev.category] ?? 0) + ev.eligibleFen;
    }
    const agg = projectMap.get(projectId) ?? { projectId, caseCount: 0, totalFen: 0, overCapCount: 0 };
    agg.caseCount++;
    agg.totalFen += pre.totalFen;
    if (isOverCap) agg.overCapCount++;
    projectMap.set(projectId, agg);
  }

  const returnReasons = (db.prepare(`SELECT a.reason_code, COUNT(*) AS count
    FROM demo_reimbursement_annotations a
    JOIN demo_reimbursements c ON c.id = a.case_id
    JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
    WHERE a.tenant_id = ? AND f.actor_id = ?
    GROUP BY a.reason_code ORDER BY count DESC`).all(actor.tenantId, actor.actorId) as { reason_code: string; count: number }[])
    .map((r) => ({
      code: r.reason_code,
      label: returnReasonLabels[r.reason_code as keyof typeof returnReasonLabels] ?? r.reason_code,
      count: Number(r.count),
    }));

  const poolRows = db.prepare(`SELECT p.project_id, p.budget_month, p.remaining_fen
    FROM demo_budget_pools p
    JOIN demo_finance_project_access f ON f.tenant_id = p.tenant_id AND f.project_id = p.project_id
    WHERE p.tenant_id = ? AND f.actor_id = ?`).all(actor.tenantId, actor.actorId) as { project_id: string; budget_month: string; remaining_fen: number }[];

  const totalCases = cases.length;
  return {
    totalCases,
    overCapCount,
    overCapRatePct: totalCases ? Math.round((overCapCount / totalCases) * 100) : 0,
    greenEligibleCount,
    randomAuditHoldCount,
    samplingHoldRatePct: greenEligibleCount ? Math.round((randomAuditHoldCount / greenEligibleCount) * 100) : 0,
    categoryTotalsFen: categoryFen,
    projects: poolRows.map((pool) => ({
      ...(projectMap.get(pool.project_id) ?? { caseCount: 0, totalFen: 0, overCapCount: 0 }),
      projectId: pool.project_id,
      budgetMonth: pool.budget_month,
      remainingFen: Number(pool.remaining_fen),
    })),
    returnReasons,
  };
});
