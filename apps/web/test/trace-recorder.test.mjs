import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

import { interruptOpenTraceCalls, readTraceCalls, recordTraceCall } from '../server/lib/trace-recorder.ts';

const schema = readFileSync(new URL('../server/demo-migrations/020-trace-calls.sql', import.meta.url), 'utf8');
const scope = { tenantId: 'tenant-a', actorId: 'employee-1' };

function open() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  return db;
}

test('trace calls persist whitelisted timing and token fields only', () => {
  const db = open();
  recordTraceCall(db, scope, {
    runId: 'run-1', branchId: 'branch-1', revision: 2, resourceKind: 'travel',
    observation: {
      spanId: 'run-1:call:2:1', parentSpanId: 'run-1:rev:2', attempt: 1,
      startAt: '2026-12-14T04:00:00.000Z', endAt: '2026-12-14T04:00:01.500Z',
      firstPublicAt: '2026-12-14T04:00:00.900Z', totalTokens: 120, inputTokens: 100, outputTokens: 20,
      usageSource: 'provider', prompt: 'secret prompt' ,
    },
  });
  const [span] = readTraceCalls(db, scope, 'run-1');
  assert.equal(span.kind, 'llm');
  assert.equal(span.status, 'succeeded');
  assert.equal(span.revision, 2);
  assert.equal(span.totalTokens, 120);
  assert.deepEqual(Object.keys(span).filter((key) => key === 'prompt'), []);
  assert.equal(JSON.stringify(span).includes('secret prompt'), false);
  assert.equal(span.firstPublicAt, '2026-12-14T04:00:00.900Z');
  db.close();
});

test('late running updates cannot reopen a terminal call and restart marks it interrupted', () => {
  const db = open();
  recordTraceCall(db, scope, {
    runId: 'run-2', branchId: 'b', revision: 1, resourceKind: 'travel',
    observation: { spanId: 'run-2:call:1:1', attempt: 1, startAt: new Date().toISOString(), endAt: new Date().toISOString(), usageSource: 'unavailable' },
  });
  recordTraceCall(db, scope, {
    runId: 'run-2', branchId: 'b', revision: 1, resourceKind: 'travel',
    observation: { spanId: 'run-2:call:1:1', attempt: 1, startAt: new Date().toISOString(), usageSource: 'unavailable' },
  });
  assert.equal(readTraceCalls(db, scope, 'run-2')[0].status, 'succeeded');

  recordTraceCall(db, scope, {
    runId: 'run-2', branchId: 'b', revision: 1, resourceKind: 'travel',
    observation: { spanId: 'run-2:call:1:2', attempt: 2, startAt: new Date().toISOString(), usageSource: 'unavailable' },
  });
  interruptOpenTraceCalls(db);
  const unclosed = readTraceCalls(db, scope, 'run-2').find((span) => span.spanId === 'run-2:call:1:2');
  assert.equal(unclosed.status, 'interrupted');

  recordTraceCall(db, scope, {
    runId: 'other-tenant', branchId: 'b', revision: 1, resourceKind: 'travel',
    observation: { spanId: 'run-2:call:1:1', attempt: 1, startAt: new Date().toISOString(), endAt: new Date().toISOString(), usageSource: 'provider' },
  });
  assert.equal(readTraceCalls(db, scope, 'run-2').length, 2);
  db.close();
});
