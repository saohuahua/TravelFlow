import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeInput, stayLabel } from '../src/assistant.ts';

test('queries and negations cannot replace pending changes', () => {
  assert.equal(routeInput('我的预算还剩多少？'), 'budget');
  assert.equal(routeInput('深圳酒店两晚1200元，能不能报，超标怎么办？'), 'stay');
  assert.equal(routeInput('会议延期三天'), 'change');
  for (const text of ['查询延期申请', '我的预算还剩多少，会议延期两天', '不要延期三天', '延期两天能报吗？'])
    assert.notEqual(routeInput(text), 'change');
  assert.equal(stayLabel('missing_rule'), '暂无法判断');
});
