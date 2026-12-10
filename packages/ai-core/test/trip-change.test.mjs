import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateTripChange, invalidateTripResults, resolveTripChange } from '../src/trip/calculate.ts';
import { runTripHarness } from '../src/trip/harness.ts';

const baseline = {
  tripId: 'TRIP-001', version: 1, startDate: '2026-12-01', endDate: '2026-12-03', meetingDate: '2026-12-02',
  returnDate: '2026-12-03', transportFen: 120_000, hotelFen: 90_000, incidentalsFen: 40_000,
  changeFeeFen: 35_000, standardNightFen: 45_000, agreementNightFen: 28_000,
  extraIncidentalsDayFen: 2_500, budgetFen: 300_000, projectAvailableFen: 500_000,
};
const constraints = { extendDays: 2, keepOriginalTicket: false };
const policy = { snapshotId: 'policy-v3', hotelNights: ['2026-12-03', '2026-12-04'].map((date) => ({ date,
  capFen: 50_000, source: { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: date } })) };

test('A and B share the frozen V3 policy and recalculate only the quoted hotel difference', () => {
  const change = resolveTripChange(baseline, constraints);
  assert.deepEqual(change, { kind: 'ready', schedule: { meetingDate: '2026-12-04', returnDate: '2026-12-05',
    extensionDays: 2, extraNights: ['2026-12-03', '2026-12-04'] } });
  const first = calculateTripChange(baseline, change.schedule, 'standard', policy);
  const second = calculateTripChange(baseline, change.schedule, 'agreement', policy);
  assert.deepEqual(first.nodes.budget, { baselineFen: 250_000, totalFen: 380_000, deltaFen: 130_000,
    budgetFen: 300_000, excessFen: 80_000, projectAvailableFen: 500_000 });
  assert.deepEqual(second.nodes.budget, { ...first.nodes.budget, totalFen: 346_000, deltaFen: 96_000, excessFen: 46_000 });
  assert.deepEqual(first.lines.map(({ deltaFen }) => deltaFen), [35_000, 90_000, 5_000]);
  assert.deepEqual(second.lines.map(({ deltaFen }) => deltaFen), [35_000, 56_000, 5_000]);
  assert.equal(second.nodes.policy.status, 'within_limit');
});

test('keeping the original ticket clashes with the shifted date; invalid requests create no schedule', () => {
  assert.equal(resolveTripChange(baseline, { ...constraints, keepOriginalTicket: true }).kind, 'conflict');
  assert.equal(resolveTripChange(baseline, { extendDays: 0, keepOriginalTicket: false }).kind, 'missing');
  assert.equal(resolveTripChange(baseline, { extendDays: 1.5, keepOriginalTicket: false }).kind, 'missing');
  assert.equal(resolveTripChange(baseline, { meetingDate: '2026-02-30', keepOriginalTicket: false }).kind, 'missing');
});

test('policy gaps preserve the estimate without claiming compliance, and fixed nodes propagate invalidation', () => {
  const change = resolveTripChange(baseline, constraints);
  const result = calculateTripChange(baseline, change.schedule, 'standard', { ...policy, hotelNights: policy.hotelNights.slice(1) });
  assert.equal(result.nodes.policy.status, 'unverified');
  assert.equal(result.nodes.budget.totalFen, 380_000);
  assert.deepEqual(invalidateTripResults(['standardNightFen']), ['hotel', 'policy', 'budget']);
  assert.deepEqual(invalidateTripResults(['meetingDate']), ['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget']);
});

test('Pi loads only the change skill and calls the authorized read port before trial calculation', async () => {
  const events = [];
  const observed = await runTripHarness('会议延期两天，帮我试算', {
    readTrip: () => baseline,
    hotelPolicy: (dates) => {
      assert.deepEqual(dates, ['2026-12-03', '2026-12-04']);
      return policy;
    },
  }, AbortSignal.timeout(3_000), (event) => events.push(event));
  assert.equal(observed.skill.id, 'trip-change');
  assert.equal(observed.outcome.kind, 'trial');
  assert.equal(observed.outcome.scenarios[1].nodes.budget.totalFen, 346_000);
  assert.deepEqual(events.map(({ status }) => status), ['running', 'succeeded']);
  const general = await runTripHarness('你好', { readTrip: () => assert.fail('trip accessed'), hotelPolicy: () => assert.fail('policy accessed') },
    AbortSignal.timeout(3_000), () => assert.fail('tool invoked'));
  assert.equal(general.skill.id, 'trip-overview');
});

test('Pi respects a read refusal, conflicting dates and a timed-out tool', async () => {
  const noRead = () => assert.fail('policy accessed');
  const accessDenied = await runTripHarness('会议延期两天', { readTrip: () => null, hotelPolicy: noRead }, AbortSignal.timeout(3_000), () => {});
  assert.equal(accessDenied.outcome.kind, 'no_trip');
  const conflict = await runTripHarness('会议延期两天但保留原机票', { readTrip: () => baseline, hotelPolicy: noRead },
    AbortSignal.timeout(3_000), () => {});
  assert.equal(conflict.outcome.kind, 'conflict');
  const deadline = setTimeout(() => {}, 2300);
  try {
    const stalled = await runTripHarness('会议延期两天', { readTrip: () => new Promise(() => {}), hotelPolicy: noRead },
      AbortSignal.timeout(3_000), () => {});
    assert.equal(stalled.outcome.kind, 'unavailable');
  } finally { clearTimeout(deadline); }
});
