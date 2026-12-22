import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planTurn, turnReadLabels, turnTools } from '../src/trip/turn.ts';

test('greetings and office writing stay outside the travel tools', () => {
  for (const greeting of ['你好', '您好！', 'hi', '谢谢', '好的']) {
    const plan = planTurn(greeting);
    assert.equal(plan.goal, 'greet', greeting);
    assert.deepEqual(plan.reads, [], greeting);
    assert.deepEqual(turnTools(plan), [], greeting);
  }
  const office = planTurn('帮我写一封说明会议改期的邮件');
  assert.equal(office.goal, 'office');
  assert.deepEqual(turnTools(office), []);
  const redirect = planTurn('今天天气怎么样');
  assert.equal(redirect.goal, 'redirect');
});

test('the three direct entries plan a real read without asking for a trip first', () => {
  const itinerary = planTurn('帮我看看行程安排', { quick: 'itinerary', hasTrip: true });
  assert.deepEqual(itinerary, { goal: 'consult', reads: ['trip'], subject: 'current', missing: [] });
  assert.deepEqual(turnTools(itinerary), ['trip.read']);
  const budget = planTurn('帮我核对预计费用和批准预算', { quick: 'budget', hasTrip: true });
  assert.equal(budget.subject, 'current');
  assert.ok(budget.reads.includes('budget'));
  const progress = planTurn('我有哪些待办和正在审批的单据？', { quick: 'progress', hasTrip: true });
  assert.deepEqual(progress, { goal: 'consult', reads: ['progress'], subject: 'mine', missing: [] });
  assert.equal(turnReadLabels(progress.reads)[0].label, '汇总待办');
});

test('trip changes stay trial work and ask only for the blocking field', () => {
  assert.equal(planTurn('会议延期两天，帮我试算').goal, 'trial');
  assert.equal(planTurn('把 B 方案酒店改成 300 元/晚').goal, 'trial');
  assert.equal(planTurn('调整返程，保留原机票').goal, 'trial');
  assert.equal(planTurn('保留原返程机票').goal, 'trial');
  assert.ok(planTurn('会议延期两天，帮我试算', { hasTrip: false }).missing.includes('trip'));
  assert.ok(planTurn('会议要延期，帮我试算', { hasTrip: true }).missing.includes('meeting_date'));
  assert.deepEqual(turnTools(planTurn('会议延期两天，帮我试算', { hasTrip: true })), ['trip.read', 'trip.propose_change']);
  assert.equal(planTurn('帮我看看住宿标准').goal, 'consult');
});
