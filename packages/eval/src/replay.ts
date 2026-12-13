import { recalculateTripChange, resolveTripChange, tripRuleEngineVersion } from '../../ai-core/src/trip/calculate.ts';
import { policyHash } from '../../ai-core/src/policy/rules.ts';
import { createPolicyInputForDates, tripBaseline } from './fixtures.ts';

// Fixed synthetic inputs only. A Trace ID alone never grants access to a user's data.
function frozenInput() {
  const baseline = structuredClone(tripBaseline);
  const change = resolveTripChange(baseline, { extendDays: 2, keepOriginalTicket: false });
  if (change.kind !== 'ready') throw new Error('REPLAY_FIXTURE_INVALID');
  const policy = createPolicyInputForDates(change.schedule.extraNights);
  return { baseline, schedule: change.schedule, policy, quoteFen: 28000 };
}

export function replayCandidate() {
  const input = frozenInput();
  return { kind: 'trip_calculation', fixtureId: 'trip-001-steering-b', ruleVersion: tripRuleEngineVersion,
    inputHash: policyHash(input), expected: { totalFen: 346000, anchors: ['hotel-v3:sec-4.2:p5-tier1'] },
    allowedEffects: [] as string[] };
}
export function replayStep(candidate: ReturnType<typeof replayCandidate>, quoteFen?: number) {
  const known = replayCandidate();
  if (candidate.kind !== known.kind || candidate.fixtureId !== known.fixtureId || candidate.ruleVersion !== known.ruleVersion
    || candidate.inputHash !== known.inputHash || candidate.allowedEffects.length || policyHash(candidate.expected) !== policyHash(known.expected))
    return { reproducible:false as const, reason:'未找到匹配的夹具、版本或输入摘要' };
  const input = frozenInput();
  if (quoteFen !== undefined) {
    if (!Number.isSafeInteger(quoteFen) || quoteFen <= 0 || quoteFen > 1000000) throw new RangeError('quoteFen');
    input.quoteFen = quoteFen;
  }
  const calculation = recalculateTripChange(input.baseline,input.schedule,'agreement',input.policy,input.quoteFen);
  const anchors = [...new Set(input.policy.hotelNights.flatMap(n => n.source ? [n.source.anchorId] : []))];
  const totalFen = calculation.result.nodes.budget.totalFen;
  return { reproducible:true as const, inputHash:policyHash(input), totalFen, deltaFen: totalFen-known.expected.totalFen,
    anchors, evidenceChanged: policyHash(anchors) !== policyHash(known.expected.anchors), effects:[] as string[] };
}
