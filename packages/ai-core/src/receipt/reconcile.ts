import type { ApprovedCost, CostSplit, ReceiptPrecheck, Reconciliation } from '@travelflow/shared/receipt';

export function variance(approved: number | null, actual: readonly (number | null)[]) {
  if (approved === null || !actual.length || actual.some(n => n === null)) return null;
  const diff = actual.reduce<number>((sum, n) => sum + (n ?? 0), 0) - approved;
  if (!Number.isSafeInteger(diff)) throw new RangeError('amount');
  return diff;
}
const total = (item: CostSplit) => item.transportFen + item.hotelFen + item.incidentalsFen;
const groups = { flight: 'transportFen', rail: 'transportFen', hotel: 'hotelFen', taxi: 'unallocated', meal: 'unallocated' } as const;

export function buildReconciliation(ledger: Pick<ReceiptPrecheck,'tripVersion'|'events'|'unlinked'>,
  original: CostSplit | null, approvals: ApprovedCost[], pending = false): Reconciliation {
  const baselineFen = original ? total(original) : null;
  const chain = [...approvals].sort((a,b) => a.tripVersion - b.tripVersion);
  const ambiguous = chain.length !== ledger.tripVersion - 1 || chain.some((item,i) =>
    item.tripVersion !== i+1 || item.baselineFen !== (i ? chain[i-1]!.totalFen : baselineFen) || total(item) !== item.totalFen);
  const approved = ambiguous ? undefined : chain.at(-1);
  const approvedFen = approved?.totalFen ?? null;
  const confirmed = ledger.events.filter(e => e.status === 'confirmed');
  const partial = confirmed.length !== ledger.events.length || ledger.unlinked.some(e => e.reason !== 'excluded')
    || ledger.events.some(e => e.conflicts.length > 0);
  const amounts = confirmed.map(e => e.amountFen);
  const lines = (['transportFen','hotelFen','incidentalsFen','unallocated'] as const).map(category => {
    const items = ledger.events.filter(e => groups[e.category] === category);
    const checked = items.filter(e => e.status === 'confirmed');
    const costs = checked.map(e => e.amountFen);
    const plan = category === 'unallocated' ? null : approved?.[category] ?? null;
    const status: Reconciliation['lines'][number]['status'] = !items.length ? 'missing'
      : items.some(e => e.status !== 'confirmed' || e.conflicts.length) ? 'conflict'
      : items.length > 1 || category === 'unallocated' ? 'ambiguous' : 'grouped';
    return { category, status, baselineFen: category === 'unallocated' ? null : original?.[category] ?? null,
      approvedFen: plan, actualFen: variance(0,costs), eligibleFen: variance(0,checked.map(e => e.eligibleFen)),
      deltaFen: status === 'grouped' ? variance(plan,costs) : null,
      eventIds: items.map(e => e.id), evidenceIds: items.flatMap(e => e.evidence.map(v => v.attachmentId)) };
  });
  return { baselineFen, approvedFen, actualFen: variance(0,amounts), changeFen: variance(baselineFen,[approvedFen]),
    deltaFen: partial ? null : variance(approvedFen,amounts), partial, chain: ambiguous ? [] : chain, ambiguous, pending, lines };
}
