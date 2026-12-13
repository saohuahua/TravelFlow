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

test('tool.status and retrieval.stage events project into snapshot trajectory without breaking older revision isolation', () => {
  const startedTool = reduceRun(state, {
    ...delta, seq: 1, type: 'tool.status',
    payload: { toolCallId: 'call-1', name: 'propose_trip_change', status: 'running' },
  });
  assert.equal(startedTool.toolCalls.length, 1);
  assert.equal(startedTool.toolCalls[0].status, 'running');
  const finishedTool = reduceRun(startedTool, {
    ...delta, seq: 2, type: 'tool.status',
    payload: { toolCallId: 'call-1', name: 'propose_trip_change', status: 'succeeded' },
  });
  assert.equal(finishedTool.toolCalls.length, 1);
  assert.equal(finishedTool.toolCalls[0].status, 'succeeded');
  const withStage = reduceRun(finishedTool, {
    ...delta, seq: 3, type: 'retrieval.stage',
    payload: { stage: 'filter', count: 18 },
  });
  assert.equal(withStage.retrievalStages.length, 1);
  assert.equal(withStage.retrievalStages[0].count, 18);
});

test('legacy turns keep first insertion order across completion, block replacement and revision', () => {
  let current = { ...state, messages: [{ id: 'question', role: 'user', text: '?', complete: true }] };
  const send = (type, payload, revision = 1) => current = reduceRun(current, { ...delta, seq: current.lastSeq + 1, revision, type, payload });
  send(delta.type, delta.payload);
  for (const id of ['a','b','a']) send('ui.block.upsert', { block: { id, revision: 1 } });
  send('message.completed', { messageId: 'tail', text: '说明' });
  send('message.completed', { messageId: 'assistant', text: '完成' });
  assert.deepEqual(current.blocks.map(b => b.id), ['a','b']);
  assert.deepEqual(current.parts.map(p => p.id), ['question','assistant','a','b','tail']);
  send('revision.changed', { previousRevision: 1 }, 2);
  assert.deepEqual(current.parts.map(p => p.id), ['question','assistant','tail']);
});
