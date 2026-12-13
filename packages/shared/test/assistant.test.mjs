import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePreferences, routeInput, stayLabel } from '../src/assistant.ts';

test('queries and negations cannot replace pending changes', () => {
  assert.equal(routeInput('我的预算还剩多少？'), 'budget');
  assert.equal(routeInput('深圳酒店两晚1200元，能不能报，超标怎么办？'), 'stay');
  assert.equal(routeInput('会议延期三天'), 'change');
  for (const text of ['查询延期申请', '我的预算还剩多少，会议延期两天', '不要延期三天', '延期两天能报吗？'])
    assert.notEqual(routeInput(text), 'change');
  assert.equal(stayLabel('missing_rule'), '暂无法判断');
});

test('turn overrides, expiry, deletion and ownership are independent per preference', () => {
  const scope={tenant:'a',actor:'employee',trip:'1',now:50};
  const personal={tenant:'a',actor:'employee',latestArrivalMinute:1320,preferSameHotel:true};
  const trip={...personal,trip:'1',latestArrivalMinute:1420,expiresAt:60};
  assert.deepEqual(resolvePreferences(scope,{preferSameHotel:false,latestArrivalMinute:0},trip,personal),
    {preferSameHotel:{value:false,source:'turn'},latestArrivalMinute:{value:0,source:'turn'}});
  assert.equal(resolvePreferences(scope,{},trip,personal).latestArrivalMinute.value,1420);
  assert.equal(resolvePreferences({...scope,trip:'2'}, {},trip,personal).latestArrivalMinute.value,1320);
  assert.equal(resolvePreferences({...scope,now:60}, {},trip,personal).latestArrivalMinute.source,'personal');
  for(const key of ['actor','tenant']) assert.deepEqual(resolvePreferences({...scope,[key]:'b'}, {},trip,personal),{});
  assert.deepEqual(resolvePreferences(scope,{},undefined,undefined),{});
});
