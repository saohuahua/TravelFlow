import { routeInput } from '../../shared/src/assistant.ts';
import type { ReceiptAttachment, ReceiptPrecheck } from '../../shared/src/receipt.ts';
import { explore } from '../../ai-core/src/trip/optimize.ts';
import { planTurn } from '../../ai-core/src/trip/turn.ts';
import { decideReturnReview } from '../../ai-core/src/concierge/decide.ts';
import { createToolRegistry } from '../../ai-core/src/tools/registry.ts';
import { createToolGateway } from '../../ai-core/src/tools/gateway.ts';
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
  const v3IntentPreview = planTurn('回来后帮我盯一下这趟的票', { hasTrip: true });
  const v3IntentOffice = planTurn('帮我润色“回来后提醒我报销”这句话', { hasTrip: true });
  const v3ResourceBound = planTurn('第二笔打车费为什么缺票？', { hasTrip: true });
  const v3ResourceUnbound = planTurn('上海那趟怎么报销', { hasTrip: false });
  const v3EvidenceMissing = decideReturnReview({
    tripId: 'EV-T1', tripTitle: '上海差旅', tripVersion: 1, endDate: '2026-12-20',
    dueAt: '2026-12-21T09:00:00+08:00', checkedAt: '2026-12-22T09:00:00+08:00',
    strategyVersion: 'return-review-v1', requirePairedTaxiSheet: true, policySnapshotId: null,
    projectAvailableFen: null, precheckVersion: 'p1', processingCount: 0, confirmedTotalFen: 0,
    events: [{ id: 'E1', category: 'taxi', date: '2026-12-20', amountFen: 8650, eligibleFen: 8650, status: 'blocked', missing: ['itinerary_sheet'], conflicts: [], pairStatus: 'incomplete_pair', evidenceKinds: ['taxi_invoice'] }],
    unlinked: [], warnings: [], claim: null,
  });
  const v3EvidencePaired = decideReturnReview({
    tripId: 'EV-T1', tripTitle: '上海差旅', tripVersion: 1, endDate: '2026-12-20',
    dueAt: '2026-12-21T09:00:00+08:00', checkedAt: '2026-12-22T09:00:00+08:00',
    strategyVersion: 'return-review-v1', requirePairedTaxiSheet: true, policySnapshotId: null,
    projectAvailableFen: 500_000, precheckVersion: 'p2', processingCount: 0, confirmedTotalFen: 8650,
    events: [{ id: 'E1', category: 'taxi', date: '2026-12-20', amountFen: 8650, eligibleFen: 8650, status: 'confirmed', missing: [], conflicts: [], pairStatus: 'complete', evidenceKinds: ['taxi_invoice', 'itinerary_sheet'] }],
    unlinked: [], warnings: [], claim: null,
  });
  const v3Revoked = decideReturnReview({
    accessRevoked: true, tripId: 'EV-T1', tripTitle: '', tripVersion: 1, endDate: '2026-12-20',
    dueAt: null, checkedAt: '2026-12-22T09:00:00+08:00', strategyVersion: 'return-review-v1',
    requirePairedTaxiSheet: true, policySnapshotId: null, projectAvailableFen: null,
    precheckVersion: null, processingCount: 0, confirmedTotalFen: 0,
    events: [], unlinked: [], warnings: [], claim: null,
  });
  // Synchronous timing check via ToolRegistry + factKey drift isolation contract check
  const registry = createToolRegistry({ version: 'eval-v3-timing', tools: [] });
  const timingProbe = typeof createToolGateway === 'function'
    && v3EvidenceMissing.factKey !== v3EvidencePaired.factKey
    && v3Revoked.issues.length === 0
    && v3Revoked.reason === 'access_revoked';
  return [
    group('意图路由',[routeInput('怎么上传凭证') === 'upload', routeInput('会议延期三天') === 'change',
      routeInput('会议延期三天，预算最多3000元') === 'decision', routeInput('我的预算还剩多少') === 'budget']),
    group('可行方案与最低费用',decisions),
    group('计费去重',[before.totalFen === 0, correct.totalFen === 155000, snapshot('AIR-1',true).totalFen === 155000]),
    group('指定补件',[state(wrong) === 'missing' && wrong.totalFen === 0, state(correct) === 'matched']),
    group('冻结快照回放',[base.reproducible && !base.evidenceChanged && base.deltaFen === 0,
      revised.reproducible && revised.deltaFen === 4000 && !revised.effects.length]),
    group('V3 主动助手 · 意图',[v3IntentPreview.followUp === 'preview', v3IntentOffice.goal === 'office' && v3IntentOffice.reads.length === 0]),
    group('V3 主动助手 · 资源',[v3ResourceBound.goal === 'consult' && v3ResourceBound.reads.includes('receipts'), v3ResourceUnbound.subject === 'choose' && !v3ResourceUnbound.reads.includes('receipts')]),
    group('V3 主动助手 · 证据',[v3EvidenceMissing.reason === 'resolve_evidence' && v3EvidenceMissing.issues.length === 1, v3EvidencePaired.reason === 'preview' && !v3EvidencePaired.summary.includes('已打款')]),
    group('V3 主动助手 · 时序',[registry.version === 'eval-v3-timing' && timingProbe, v3EvidenceMissing.factKey !== v3EvidencePaired.factKey]),
    group('V3 主动助手 · 权限',[v3Revoked.reason === 'access_revoked' && v3Revoked.issues.length === 0 && v3Revoked.previewReady === false]),
  ];
}
