import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeFactKey, computeReturnReviewDueAt, decideReturnReview } from '../src/concierge/decide.ts';

function baseFacts(overrides = {}) {
  return {
    tripId: 'T1',
    tripTitle: '上海客户交付',
    tripVersion: 7,
    endDate: '2026-12-20',
    dueAt: computeReturnReviewDueAt('2026-12-20'),
    checkedAt: '2026-12-24T09:00:00+08:00',
    strategyVersion: 'return-review-v1',
    requirePairedTaxiSheet: true,
    policySnapshotId: 'snap-1',
    projectAvailableFen: 500_000,
    precheckVersion: 'a'.repeat(64),
    processingCount: 0,
    confirmedTotalFen: 0,
    events: [],
    unlinked: [],
    warnings: [],
    claim: null,
    ...overrides,
  };
}

test('deduplicates same taxi event INCOMPLETE_PAIR + itinerary_sheet into ONE issue while keeping separate events distinct', () => {
  const facts = baseFacts({
    events: [
      {
        id: 'E1',
        category: 'taxi',
        date: '2026-12-23',
        amountFen: 8650,
        eligibleFen: 0,
        status: 'blocked',
        missing: ['INCOMPLETE_PAIR', 'itinerary_sheet'],
        conflicts: [],
        pairStatus: 'incomplete_pair',
        evidenceKinds: ['taxi_receipt'],
      },
      {
        id: 'E2',
        category: 'taxi',
        date: '2026-12-23',
        amountFen: 4200,
        eligibleFen: 0,
        status: 'blocked',
        missing: ['itinerary_sheet'],
        conflicts: [],
        pairStatus: 'incomplete_pair',
        evidenceKinds: ['taxi_receipt'],
      },
    ],
    unlinked: [{ attachmentId: 'U-excluded', amountFen: 1000, reason: 'excluded' }],
  });

  const decision = decideReturnReview(facts);
  assert.equal(decision.reason, 'resolve_evidence');
  assert.equal(decision.issueCount, 2, 'E1 duplicate codes collapse to 1, E2 stays separate, excluded unlinked ignored');
  assert.equal(decision.issues[0].code, 'missing_itinerary_sheet');
  assert.match(decision.issues[0].detail, /86\.50/);
  assert.equal(decision.primaryHref, '/trips/T1#receipt-upload-section');
});

test('returned claim with annotations and empty missingItems produces one primary action to #supplements', () => {
  const decision = decideReturnReview(baseFacts({
    claim: {
      id: 'C1',
      version: 2,
      status: 'returned',
      precheckVersion: 'a'.repeat(64),
      returnReason: '票面信息需核对',
      missingItems: [],
      annotations: [{ targetType: 'event', targetId: 'E1', reasonCode: 'MISSING_ITINERARY', note: '补 12/23 打车行程单' }],
      hasPendingAction: false,
    },
    events: [{
      id: 'E1', category: 'taxi', date: '2026-12-23', amountFen: 8650, eligibleFen: 0,
      status: 'blocked', missing: ['itinerary_sheet'], conflicts: [], pairStatus: 'incomplete_pair', evidenceKinds: ['taxi_receipt'],
    }],
  }));

  assert.equal(decision.reason, 'returned');
  assert.equal(decision.primaryHref, '/trips/T1#supplements');
  assert.equal(decision.issueCount, 1);
  assert.equal(decision.issues[0].code, 'MISSING_ITINERARY');
});

test('reschedule shifts dueAt so old check time yields before_due without raising missing-receipt alert', () => {
  const rescheduled = baseFacts({
    tripVersion: 8,
    endDate: '2026-12-23',
    dueAt: computeReturnReviewDueAt('2026-12-23'),
    checkedAt: '2026-12-21T09:00:00+08:00',
    events: [{
      id: 'E1', category: 'taxi', date: '2026-12-20', amountFen: 8650, eligibleFen: 0,
      status: 'blocked', missing: ['itinerary_sheet'], conflicts: [], pairStatus: 'incomplete_pair', evidenceKinds: ['taxi_receipt'],
    }],
  });

  const before = decideReturnReview(rescheduled);
  assert.equal(before.reason, 'before_due');
  assert.equal(before.issueCount, 0);
  assert.equal(before.nextAt, '2026-12-24T09:00:00+08:00');

  const after = decideReturnReview({ ...rescheduled, checkedAt: '2026-12-24T09:00:00+08:00' });
  assert.equal(after.reason, 'resolve_evidence');
  assert.equal(after.issueCount, 1);
  assert.notEqual(computeFactKey(rescheduled), computeFactKey({ ...rescheduled, checkedAt: '2026-12-24T09:00:00+08:00' }));
});

test('confirmed events produce preview, approved ends follow-up, readError never claims no issues', () => {
  const preview = decideReturnReview(baseFacts({
    confirmedTotalFen: 8650,
    events: [{
      id: 'E1', category: 'taxi', date: '2026-12-23', amountFen: 8650, eligibleFen: 8650,
      status: 'confirmed', missing: [], conflicts: [], pairStatus: 'complete', evidenceKinds: ['taxi_receipt', 'itinerary_sheet'],
    }],
  }));
  assert.equal(preview.reason, 'preview');
  assert.equal(preview.previewReady, true);

  const approved = decideReturnReview(baseFacts({
    claim: {
      id: 'C1', version: 4, status: 'approved', precheckVersion: 'a'.repeat(64),
      missingItems: [], annotations: [], hasPendingAction: false,
    },
  }));
  assert.equal(approved.reason, 'approved');
  assert.equal(approved.nextAt, null);

  const unreadable = decideReturnReview(baseFacts({ readError: true }));
  assert.equal(unreadable.reason, 'unavailable');
  assert.match(unreadable.summary, /未判断为无缺项/);
});
