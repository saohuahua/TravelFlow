import { DecisionSchema, type TripDecision } from '@travelflow/shared/trip';
import { compareTrials } from '@travelflow/ai-core/trip/optimize';
import { recalculateTripChange, resolveTripChange } from '@travelflow/ai-core/trip/calculate';
import { fail, input } from '../../../lib/demo-http';
import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { readRun, readSession } from '../../../lib/demo-repository';
import { policyScope, policySnapshot } from '../../../lib/policy-store';
import { readHotelPolicy, readTripCheckpoint, readTripFixture } from '../../../lib/trip-store';

export default employeeApi(async (event, db, identity): Promise<TripDecision> => {
  const limits = await input(event, DecisionSchema);
  const base = readTripFixture(db, identity, resourceId(event));
  if (!base) fail(404, 'TRIP_NOT_FOUND', '该行程没有可用的费用基线');
  const run = limits.context ? readRun(db, identity, limits.context.runId).snapshot : null;
  if (run) {
    const session = readSession(db, identity, run.sessionId, run.branchId);
    if (run.mode === 'replay' || session.latestRunId !== run.runId || run.revision !== limits.context?.revision
      || !['waiting_approval','succeeded'].includes(run.status)) fail(409, 'STALE_RUN', '请核对最新试算');
  }
  const prior = run ? readTripCheckpoint(db, run)?.prior : undefined;
  if (run && (!prior || prior.baseline.tripId !== base.tripId || prior.baseline.version !== base.version
    || prior.baseline.projectAvailableFen !== base.projectAvailableFen)) fail(409, 'STALE_TRIAL', '行程或余额有变化，请重新试算');
  const budgetFen = limits.budgetFen ?? base.budgetFen;
  const baseFen = base.transportFen + base.hotelFen + base.incidentalsFen;
  if (!prior && !limits.meetingDate && !limits.extendDays) return {
    basis: 'trial', baseFen, budgetFen, approvedFen: base.budgetFen, maxNightFen: null,
    rows: [], alternatives: [], frontier: [], minimumDeltaFen: null, meetingDate: base.meetingDate, returnDate: base.returnDate,
  };
  if (prior && !limits.meetingDate && !limits.extendDays && !limits.quotes) {
    const [a, b] = prior.scenarios;
    if (!a || !b) fail(409, 'STALE_TRIAL', '计算版本已更新，请重新试算');
    return compareTrials([a.result, b.result], limits, 'snapshot');
  }
  const constraints = limits.meetingDate || limits.extendDays
    ? { meetingDate: limits.meetingDate, extendDays: limits.extendDays, keepOriginalTicket: false } : prior!.constraints;
  const change = resolveTripChange(base, constraints);
  if (change.kind !== 'ready') fail(422, 'DATE_REQUIRED', '请选择原会议日之后的有效日期');
  const snapshotId = run?.policySnapshotId ?? policySnapshot(db, policyScope(identity))?.id;
  if (!snapshotId) fail(409, 'NO_POLICY', '缺少制度快照');
  const policy = readHotelPolicy(db, identity, snapshotId, base.cityTier, change.schedule.extraNights);
  const trials = (['A','B'] as const).map((name, index) => {
    const quote = limits.quotes?.[name] ?? prior?.constraints.hotelQuotes?.[name];
    return recalculateTripChange(base, change.schedule, name === 'A' ? 'standard' : 'agreement',
      policy, quote, prior?.scenarios[index]).result;
  });
  return compareTrials(trials, limits, 'trial');
});
