import { routeInput } from '../../shared/src/assistant.ts';
import type { ReceiptAttachment, ReceiptPrecheck } from '../../shared/src/receipt.ts';
import { explore } from '../../ai-core/src/trip/optimize.ts';
import { buildReceiptLedger } from '../../ai-core/src/receipt/ledger.ts';
import { checkSupplements } from '../../ai-core/src/receipt/supplements.ts';
import { replayCandidate, replayStep } from './replay.ts';

function snapshot(order?: string, duplicate = false): ReceiptPrecheck {
  const make = (id: string, kind: 'flight_order' | 'flight_itinerary' | 'flight_change', orderRef: string, amountFen: number): ReceiptAttachment => ({
    id, name:id + '.txt', mime:'text/plain', size:20, attempt:1, status:'ready',
    fact:{ kind, orderRef, amountFen, serviceDate:'2026-12-02', confidence:'high', issues:[], locations:{},
      documentRef:kind === 'flight_change' ? 'EX-1' : id },
  });
  const attachments = [make('air','flight_order','AIR-1',120000), make('change','flight_change','AIR-1',35000)];
  if (order) attachments.push(make('proof','flight_itinerary',order,120000));
  if (duplicate) attachments.push(make('copy','flight_change','AIR-1',35000));
  const draft = buildReceiptLedger(attachments,[],{});
  const ledger = buildReceiptLedger(attachments,[],Object.fromEntries(draft.events.map(e => [e.id,e.fingerprint])));
  return { ...ledger, attachments, version:'dev', tripVersion:1, policySnapshotId:null, warnings:[], policy:[],
    budget:{ tripBudgetFen:300000, projectAvailableFen:null, additionalNeededFen:0 } };
}

export function businessChecks() {
  const group = (label:string, results:boolean[]) => ({ label, passed:results.filter(Boolean).length, total:results.length });
  const decisions:boolean[] = [];
  // Independently priced, sorted by total cost.
  const oracle = [['evening-B',292500],['evening-A',309500],['next-B',346000],['next-A',380000]] as const;
  for (const budgetFen of [300000,350000,400000]) for (const sameHotel of [true,false]) for (const latest of ['22:00','23:40']) {
    const outcome = explore({ budgetFen, sameHotel, latest, allowChange:true, acceptLate:true, priority:'cost', buffer:60, meetingEnd:'17:00' });
    const feasible = oracle.filter(([id,price]) => price <= budgetFen && (!sameHotel || id.endsWith('A'))
      && (latest === '23:40' || id.startsWith('next')));
    const actual = outcome.rows.filter(r => r.status === 'eligible' || r.status === 'needs_approval');
    decisions.push(actual.length === feasible.length && feasible.every(([id,price]) => actual.some(r => r.id === id && r.totalFen === price))
      && outcome.frontier[0] === feasible[0]?.[0]);
  }
  const before = snapshot(), wrong = snapshot('AIR-2'), correct = snapshot('AIR-1');
  const state = (now:ReceiptPrecheck) => checkSupplements(['flight_itinerary'],before,now)[0]?.state;
  const candidate = replayCandidate();
  const base = replayStep(candidate), revised = replayStep(candidate,30000);
  return [
    group('意图路由',[routeInput('怎么上传凭证') === 'upload', routeInput('会议延期三天') === 'change',
      routeInput('会议延期三天，预算最多3000元') === 'decision', routeInput('我的预算还剩多少') === 'budget']),
    group('可行方案与最低费用',decisions),
    group('计费去重',[before.totalFen === 0, correct.totalFen === 155000, snapshot('AIR-1',true).totalFen === 155000]),
    group('指定补件',[state(wrong) === 'missing' && wrong.totalFen === 0, state(correct) === 'matched']),
    group('冻结快照回放',[base.reproducible && !base.evidenceChanged && base.deltaFen === 0,
      revised.reproducible && revised.deltaFen === 4000 && !revised.effects.length]),
  ];
}
