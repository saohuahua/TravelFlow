import type { HomeBudgetPool, HomeOverview } from '@travelflow/shared/protocol';
import { listAllSessions, listTripsSummary } from '../lib/demo-repository';
import { employeeApi } from '../lib/demo-runtime';
import { getShowcaseStatus } from '../lib/demo-showcase';
import { resolveEmployeeAllowances } from '../lib/policy-store';
import { homeTasks, homeNotices } from '../lib/home-tasks';
import { readTripFixture } from '../lib/trip-store';
import { buildColdStartChecklist, buildMonthCloseBanner, readTenantConfig } from '../lib/tenant-config';

const projectNames: Record<string, string> = {
  'customer-delivery': '客户交付专项池',
  'east-summit': '华东峰会预算池',
  'north-bidding': '华北招投标预算池',
};

export default employeeApi((event, db, identity): HomeOverview => {
  const runtime = useRuntimeConfig(event);
  const trips = listTripsSummary(db, identity);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
  const trip = trips.find(t => t.startDate <= today && today <= t.endDate)
    ?? trips.filter(t => t.startDate > today).at(-1) ?? trips[0] ?? null;
  const terms = trip ? readTripFixture(db, identity, trip.id) : null;
  const allowanceData = resolveEmployeeAllowances(db, identity, trip?.startDate);
  const recentSessions = listAllSessions(db, identity, 6);
  const showcase = getShowcaseStatus(db, identity.tenantId);
  const tenantCfg = readTenantConfig(db, identity.tenantId);
  const monthCloseBanner = buildMonthCloseBanner(db, identity, today);
  const coldStart = buildColdStartChecklist(db, identity);

  const todos = homeTasks(db, identity);

  const budgetPools: HomeBudgetPool[] = (db.prepare(`SELECT p.project_id, p.budget_month, p.remaining_fen,
    COALESCE((SELECT SUM(t.budget_fen) FROM demo_trip_budget_refs r JOIN demo_trips t ON t.tenant_id = r.tenant_id AND t.id = r.trip_id
      WHERE r.tenant_id = p.tenant_id AND r.project_id = p.project_id AND r.budget_month = p.budget_month), 0) AS allocated_fen
    FROM demo_budget_pools p WHERE p.tenant_id = ? ORDER BY p.project_id`).all(identity.tenantId) as
    { project_id: string; budget_month: string; remaining_fen: number; allocated_fen: number }[]).map((row) => ({
    projectId: row.project_id,
    label: projectNames[row.project_id] ?? row.project_id,
    budgetMonth: row.budget_month,
    remainingFen: row.remaining_fen,
    allocatedFen: row.allocated_fen,
  }));

  const firstTier = allowanceData.items.find((item) => item.id === 'hotel-tier1');
  return {
    trip,
    trips,
    todos,
    notices: homeNotices(db, identity),
    metrics: {
      budgetUsedFen: trip?.estimatedFen ?? 0,
      budgetTotalFen: trip?.budgetFen ?? 0,
      projectAvailableFen: terms?.projectAvailableFen ?? null,
      firstTierHotelCapFen: firstTier?.amountFen ?? null,
      pendingCount: todos.filter(t => t.audience === 'mine').length,
    },
    recentSessions,
    allowances: allowanceData.items,
    budgetPools,
    showcaseActive: showcase.active,
    demoEnabled: Boolean(runtime.demoEnabled),
    invoiceTitle: tenantCfg.invoiceTitle,
    monthCloseBanner,
    coldStart,
  };
});
