import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTurnPlan, planTurn, turnTools } from '../src/trip/turn.ts';

test('turn scoping isolates office polishing from receipt tools and exposes read_issue_detail only on receipt consults', () => {
  const polish = planTurn('帮我润色“回来后提醒我报销”', { hasTrip: true });
  assert.equal(polish.goal, 'office');
  assert.deepEqual(turnTools(polish), []);

  const detail = planTurn('第二笔打车费为什么缺票？', { hasTrip: true });
  assert.equal(detail.goal, 'consult');
  assert.ok(detail.reads.includes('receipts'));
  assert.ok(turnTools(detail).includes('receipt.issue_detail'));
  assert.ok(!turnTools(detail).includes('trip.propose_change'));

  const preview = planTurn('回来后帮我盯一下这趟的票', { hasTrip: true });
  assert.equal(preview.goal, 'consult');
  assert.equal(preview.followUp, 'preview');
  assert.ok(preview.reads.includes('receipts'));

  const negated = planTurn('别开启跟进，我只想看看这趟缺什么票', { hasTrip: true });
  assert.equal(negated.goal, 'consult');
  assert.equal(negated.followUp, undefined);

  const stop = planTurn('先别提醒了', { hasTrip: true });
  assert.equal(stop.goal, 'consult');
  assert.equal(stop.followUp, 'stop_preview');
  assert.deepEqual(turnTools(stop), []);

  const status = planTurn('之前跟进到哪儿了', { hasTrip: true });
  assert.equal(status.goal, 'consult');
  assert.equal(status.followUp, 'status');
  assert.ok(status.reads.includes('progress'));
  assert.ok(!turnTools(status).includes('receipt.issue_detail'));

  const multiTripPreview = planTurn('回来后帮我看看票', { hasTrip: false });
  assert.equal(multiTripPreview.goal, 'consult');
  assert.equal(multiTripPreview.followUp, 'preview');
  assert.ok(multiTripPreview.reads.includes('receipts'));

  const paidButMissing = planTurn('第二笔打车费已经传票，为什么还缺？', { hasTrip: true });
  assert.equal(paidButMissing.goal, 'consult');
  assert.ok(paidButMissing.reads.includes('receipts'));
  assert.ok(turnTools(paidButMissing).includes('receipt.issue_detail'));

  // Backward-compatible 4-field TurnPlan JSON still parses
  const legacy = parseTurnPlan('{"goal":"consult","reads":["trip"],"subject":"current","missing":[]}');
  assert.ok(legacy);
  assert.equal(legacy.followUp, undefined);
});
