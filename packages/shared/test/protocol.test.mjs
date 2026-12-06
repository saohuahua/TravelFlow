import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppEventSchema, AgentUIBlockSchema, PendingActionSchema, PolicyRuleSchema, reimbursementStatuses } from '../src/protocol.ts';

const block = {
  id: 'progress', kind: 'execution_progress', schemaVersion: 1, revision: 1,
  data: { steps: [{ id: 'trip', label: '读取行程', status: 'succeeded' }] },
};
const event = {
  schemaVersion: 1, type: 'ui.block.upsert', runId: 'run', sessionId: 'session', branchId: 'branch',
  revision: 1, seq: 1, at: '2026-12-06T01:00:00Z', payload: { block },
};

test('events and blocks require supported versions, known kinds and matching revisions', () => {
  assert.deepEqual(AppEventSchema.parse(event), event);
  for (const invalid of [
    { ...event, seq: 0 }, { ...event, revision: 2 }, { ...event, at: '2026-12-06' },
    { ...event, type: 'stream.reset' }, { ...event, extra: 'untrusted' },
  ]) assert.equal(AppEventSchema.safeParse(invalid).success, false);
  assert.equal(AgentUIBlockSchema.safeParse({ ...block, kind: 'custom_html' }).success, false);
  assert.equal(AgentUIBlockSchema.safeParse({ ...block, schemaVersion: 2 }).success, false);
  assert.equal(AgentUIBlockSchema.safeParse({ ...block, data: { steps: [], html: '<input>' } }).success, false);
});

test('pending actions validate approved capability, expiry and immutable references', () => {
  const action = {
    id: 'action', tenantId: 'tenant', kind: 'trip.change', targetId: 'TRIP-001', targetVersion: 1,
    runId: 'run', branchId: 'branch', revision: 1, draftId: 'draft', calculationId: 'calculation',
    payloadHash: 'a'.repeat(64), requiredCapability: 'trip.change.approve',
    status: 'pending', expiresAt: '2026-12-06T03:00:00Z', payload: { reason: '会议延期' },
  };
  assert.deepEqual(PendingActionSchema.parse(action), action);
  for (const invalid of [{ ...action, payloadHash: 'bad' }, { ...action, status: 'confirmed' },
    { ...action, branchId: undefined }, { ...action, requiredCapability: 'admin' }]) {
    assert.equal(PendingActionSchema.safeParse(invalid).success, false);
  }
});

test('policy rules enforce named fields, typed operands and integer amounts', () => {
  const rule = {
    id: 'hotel-v3-p5', versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1',
    slot: 'hotel.cap', priority: 10, category: 'hotel', unit: 'night',
    conditions: [{ field: 'level', op: 'in', values: ['P5', 'P6'] },
      { field: 'serviceDate', op: 'dateRange', from: '2026-01-01' }],
    effect: { kind: 'capFen', amountFen: 50000 },
  };
  assert.deepEqual(PolicyRuleSchema.parse(rule), rule);
  for (const invalid of [
    { ...rule, conditions: [{ field: 'serviceDate', op: 'dateRange', from: '2026-12-31', to: '2026-01-01' }] },
    { ...rule, conditions: [{ field: 'actorId', op: 'eq', value: 'me' }] },
    { ...rule, conditions: [{ field: 'cityTier', op: 'eq', value: '1' }] },
    { ...rule, effect: { kind: 'capFen', amountFen: 1.23 } },
  ]) assert.equal(PolicyRuleSchema.safeParse(invalid).success, false);
  assert.deepEqual(reimbursementStatuses, ['draft', 'submitted', 'in_review', 'returned', 'resubmitted', 'approved']);
});
