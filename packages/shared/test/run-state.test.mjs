import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reduceRun } from '../src/run-state.ts';

const state = {
  runId: 'run', sessionId: 'session', branchId: 'branch', revision: 1, lastSeq: 0,
  mode: 'mock', status: 'running', messages: [], blocks: [], approvals: [],
};
const delta = {
  runId: 'run', sessionId: 'session', branchId: 'branch', revision: 1, seq: 1,
  type: 'message.delta', payload: { messageId: 'assistant', delta: '第一段' },
};

test('duplicate or cross-session event cannot change the projected state', () => {
  const first = reduceRun(state, delta);
  assert.equal(reduceRun(first, delta), first);
  assert.equal(reduceRun(first, { ...delta, sessionId: 'another', seq: 2 }), first);
  assert.equal(first.messages[0].text, '第一段');
  assert.equal(reduceRun(first, { ...delta, seq: 3 }), null);
});

test('advancing a revision consumes stale events and final text replaces the incremental copy', () => {
  const rev2 = reduceRun(state, { ...delta, type: 'revision.changed', revision: 2, payload: { previousRevision: 1 } });
  const late = reduceRun(rev2, { ...delta, seq: 2 });
  assert.equal(late.lastSeq, 2);
  assert.deepEqual(late.messages, []);
  const partial = reduceRun(late, { ...delta, seq: 3, revision: 2 });
  const completed = reduceRun(partial, { ...delta, seq: 4, revision: 2,
    type: 'message.completed', payload: { messageId: 'assistant', text: '正式终稿' } });
  assert.deepEqual(completed.messages, [{ id: 'assistant', role: 'assistant', complete: true, text: '正式终稿' }]);
});
