import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReceiptPool } from '../src/receipt/batch.ts';

test('slots are shared across uploads and retries; a slow or rejected job cannot stall other entries', async () => {
  const run = createReceiptPool(2);
  const started = [];
  const gate = Promise.withResolvers();
  const slow = run(async () => { started.push(1); await gate.promise; });
  const bad = run(async () => { started.push(2); throw Error('failed'); });
  const retry = run(async () => { started.push(3); return 42; });
  assert.deepEqual(started,[1,2]);
  await assert.rejects(bad);
  assert.equal(await retry,42);
  gate.resolve();
  await slow;
});