import type { DecisionInput, DecisionRow, TripDecision } from '@travelflow/shared/trip';
import type { TripCalculation } from './calculate.ts';

export function maxNightFen(budget: number, base: number, fixed: number, nights: number) {
  if (![budget, base, fixed, nights].every(n => Number.isSafeInteger(n) && n >= 0) || !nights) return null;
  const available = budget - base - fixed;
  return available < 0 ? null : Math.floor(available / nights);
}

type Candidate = { id: string; totalFen: number; arrival: number; hotel: 'same' | 'alt'; valid: boolean };
export function rankTrips<T extends Candidate>(rows: readonly T[], latest: number, same: boolean) {
  return rows.filter(r => r.valid && r.arrival <= latest && (!same || r.hotel === 'same'))
    .sort((a,b) => a.totalFen - b.totalFen || a.arrival - b.arrival || a.id.localeCompare(b.id));
}

type Option = DecisionRow & { arrival?: number };
function frontier(rows: Option[], priority: DecisionInput['priority']) {
  const allowed = rows.filter(r => r.status === 'eligible' || r.status === 'needs_approval');
  const axes = {
    cost: (r: Option) => r.totalFen,
    changes: (r: Option) => r.changes,
    arrival: (r: Option) => r.arrival ?? 0,
  };
  const metrics = Object.values(axes);
  const best = allowed.filter(r => !allowed.some(other =>
    metrics.every(f => f(other) <= f(r)) && metrics.some(f => f(other) < f(r))));
  // Equal weight per objective, normalized over the feasible set.
  const scales = metrics.map(f => {
    const low = Math.min(...allowed.map(f));
    const range = Math.max(...allowed.map(f)) - low;
    return (r: Option) => range ? (f(r) - low) / range : 0;
  });
  const score = (r: Option) => priority === 'balanced'
    ? scales.reduce((sum,f) => sum + f(r), 0) : axes[priority](r);
  return best.sort((a,b) => score(a) - score(b) || a.totalFen - b.totalFen || a.id.localeCompare(b.id))
    .slice(0,3).map(r => r.id);
}

/** Vary one user requirement at a time, retaining evidence and policy gates. */
function alternatives(rows: Option[]) {
  const candidates = rows.filter(r => r.reasons.length === r.relax.length);
  const costs = (allowed: string[]) => candidates.filter(r => r.relax.every(k => allowed.includes(k)))
    .sort((a,b) => a.totalFen - b.totalFen || a.id.localeCompare(b.id));
  const original = costs(['budget'])[0];
  if (!original?.gapFen) return [];
  return ['hotel','arrival','late','ticket'].flatMap(condition => {
    const other = costs(['budget',condition])[0];
    if (!other || other.totalFen >= original.totalFen) return [];
    return [{ condition, id: other.id, gapFen: other.gapFen, savingFen: original.totalFen - other.totalFen }];
  });
}

function evaluate(row: Option, limits: DecisionInput, approved: number, unknown: string[], blocked: string[]) {
  if (row.gapFen > 0) row.relax.push('budget');
  if (limits.sameHotel && row.hotel === 'alt') row.relax.push('hotel');
  if (!limits.allowChange) row.relax.push('ticket');
  if (limits.latest && row.arrivalText && row.arrivalText.slice(-5) > limits.latest) row.relax.push('arrival');
  const labels: Record<string,string> = { budget: '超过目标预算', hotel: '需换酒店', arrival: '抵达晚于要求', ticket: '需改签', late: '晚班交通' };
  row.reasons.push(...blocked, ...unknown, ...row.relax.map(k => labels[k]!));
  if (row.totalFen > approved) row.risks.push('超过批准预算，需财务审批');
  row.status = blocked.length || row.relax.length ? 'blocked' : unknown.length ? 'unknown'
    : row.risks.length ? 'needs_approval' : 'eligible';
  return row;
}

export function compareTrials(calculations: TripCalculation[], limits: DecisionInput, basis: 'snapshot' | 'trial'): TripDecision {
  const { budget, hotel, transport, incidentals, schedule } = calculations[0]!.nodes;
  const target = limits.budgetFen ?? budget.budgetFen;
  const rows = calculations.map(({ nodes: n }) => {
    const same = n.hotel.lodging === 'standard';
    const risks: string[] = [];
    const unknown: string[] = [];
    if (limits.latest || limits.meetingEnd || limits.buffer !== undefined || !limits.acceptLate || limits.priority === 'arrival')
      unknown.push('缺少出发、到达时刻和接驳依据，无法验证时间');
    if (n.policy.status === 'unverified') unknown.push('缺少适用住宿标准');
    if (n.policy.status === 'exceeds_limit') risks.push('住宿超标，需财务审批');
    const blocked = n.budget.deltaFen > n.budget.projectAvailableFen ? ['项目余额不足'] : [];
    return evaluate({
      id: same ? 'A' : 'B', hotel: same ? 'same' : 'alt', changes: same ? 1 : 2,
      totalFen: n.budget.totalFen, gapFen: Math.max(0, n.budget.totalFen - target),
      nightFen: n.hotel.nightFen, nights: n.hotel.nights, feeFen: n.transport.deltaFen,
      extrasFen: n.incidentals.deltaFen, risks, relax: [], reasons: [], status: 'unknown',
    }, limits, budget.budgetFen, unknown, blocked);
  });
  return { basis, baseFen: budget.baselineFen, budgetFen: target, approvedFen: budget.budgetFen,
    meetingDate: schedule.meetingDate, returnDate: schedule.returnDate, rows, frontier: frontier(rows, limits.priority), alternatives: alternatives(rows),
    minimumDeltaFen: Math.min(...rows.map(r => r.totalFen - budget.baselineFen)),
    maxNightFen: maxNightFen(target, budget.baselineFen, transport.deltaFen + incidentals.deltaFen, hotel.nights) };
}

// Frozen Shanghai clock and synthetic inventory are exclusive to the read-only experiment.
const at = (day: string, clock: string) => Date.parse('2026-12-' + day + 'T' + clock + ':00+08:00');
const asOf = at('03', '12:00');
export function fixtureOffers() {
  return [
    { id: 'evening', day: '04', departure: '20:00', arrival: '23:40', fee: 12000, nights: 1, late: true },
    { id: 'next', day: '05', departure: '10:00', arrival: '13:40', fee: 35000, nights: 2, late: false },
  ].map(o => ({ ...o, stock: true, quotedAt: at('03','10:00'), expiresAt: at('03','14:00'), transfer: 60 }));
}

export function explore(limits: DecisionInput, offers = fixtureOffers()): TripDecision {
  const target = limits.budgetFen ?? 300000;
  const rows: Option[] = [];
  for (const o of offers) {
    const depart = at(o.day, o.departure);
    const arrival = at(o.day, o.arrival);
    const blocked: string[] = [];
    if (!o.stock || !(o.quotedAt <= asOf && asOf < o.expiresAt)) blocked.push('无库存或报价失效');
    if (!Number.isFinite(depart) || !Number.isFinite(arrival) || arrival < depart) blocked.push('时刻无效');
    if (!Number.isSafeInteger(o.fee) || o.fee < 0) continue;
    const unknown: string[] = [];
    if (!limits.meetingEnd || limits.buffer === undefined || !Number.isFinite(o.transfer)) unknown.push('缺少会议结束或缓冲时间');
    else if (at('04', limits.meetingEnd) + (o.transfer + limits.buffer) * 60000 > depart) blocked.push('接驳和候车时间不足');
    for (const same of [false, true]) {
      const nightFen = same ? 45000 : 28000;
      const extrasFen = 2500 * o.nights;
      const totalFen = 250000 + o.fee + nightFen * o.nights + extrasFen;
      rows.push(evaluate({
        id: o.id + (same ? '-A' : '-B'), hotel: same ? 'same' : 'alt', totalFen, arrival,
        arrivalText: '12/' + o.day + ' ' + o.arrival, changes: same ? 1 : 2, nights: o.nights,
        nightFen, feeFen: o.fee, extrasFen, gapFen: Math.max(0,totalFen - target),
        relax: o.late && !limits.acceptLate ? ['late'] : [], reasons: [],
        risks: nightFen > 50000 ? ['住宿超标，需财务审批'] : [], status: 'unknown',
      }, limits, 300000, unknown, blocked));
    }
  }
  rows.sort((a,b) => a.totalFen - b.totalFen || a.id.localeCompare(b.id));
  return { basis: 'fixture', baseFen: 250000, approvedFen: 300000, budgetFen: target,
    rows, frontier: frontier(rows, limits.priority), alternatives: alternatives(rows), maxNightFen: null, minimumDeltaFen: null };
}
