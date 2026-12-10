import type { HomeOverview, HomeTodoItem } from '@travelflow/shared/protocol';
import { listAllSessions, listTrips } from '../lib/demo-repository';
import { employeeApi } from '../lib/demo-runtime';
import { resolveEmployeeAllowances } from '../lib/policy-store';
import { listTripCalculations, readTripFixture } from '../lib/trip-store';

export default employeeApi((_event, db, identity): HomeOverview => {
  const trip = listTrips(db, identity)[0] ?? null;
  const terms = trip ? readTripFixture(db, identity, trip.id) : null;
  const allowanceData = resolveEmployeeAllowances(db, identity, trip?.startDate);
  const recentSessions = listAllSessions(db, identity, 4);
  const calculations = trip ? listTripCalculations(db, identity, trip.id) : [];

  const todos: HomeTodoItem[] = [];
  for (const session of recentSessions) {
    if (!session.latestRunId) continue;
    const basePath = session.kind === 'policy' ? '/ask' : '/agent';
    const to = `${basePath}?session=${encodeURIComponent(session.id)}&branch=${encodeURIComponent(session.branchId)}&run=${encodeURIComponent(session.latestRunId)}`;
    if (session.latestStatus === 'interrupted' || session.latestStatus === 'failed') {
      todos.push({
        id: `run-${session.latestRunId}`,
        kind: 'interrupted_run',
        label: `恢复${session.kind === 'policy' ? '制度' : '差旅'}对话：${session.title}`,
        meta: session.latestStatus === 'interrupted' ? '服务重启中断' : '运行未完成',
        to,
      });
    } else if (session.latestStatus === 'running' || session.latestStatus === 'waiting_approval') {
      todos.push({
        id: `active-${session.latestRunId}`,
        kind: 'active_run',
        label: `查看进行中会话：${session.title}`,
        meta: session.latestStatus === 'waiting_approval' ? '待确认' : '处理中',
        to,
      });
    }
  }
  const latestCalculation = calculations[0];
  if (trip && latestCalculation) {
    todos.push({
      id: `calc-${latestCalculation.runId}`,
      kind: 'trip_comparison',
      label: `核对「${trip.title}」A/B 变更试算方案`,
      meta: `返程延至 ${latestCalculation.returnDate}`,
      to: `/agent?session=${encodeURIComponent(latestCalculation.sessionId)}&branch=${encodeURIComponent(latestCalculation.branchId)}&run=${encodeURIComponent(latestCalculation.runId)}`,
    });
  }

  const firstTier = allowanceData.items.find((item) => item.id === 'hotel-tier1');
  return {
    trip,
    todos,
    metrics: {
      budgetUsedFen: trip?.estimatedFen ?? 0,
      budgetTotalFen: trip?.budgetFen ?? 0,
      projectAvailableFen: terms?.projectAvailableFen ?? null,
      firstTierHotelCapFen: firstTier?.amountFen ?? null,
      pendingCount: todos.length,
    },
    recentSessions,
    allowances: allowanceData.items,
  };
});
