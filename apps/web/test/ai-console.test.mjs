import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4191';
let directory;
let database;
let stop;

function request(path, { cookie, method, body, key } = {}) {
  return fetch(origin + path, {
    method, headers: {
      ...(cookie ? { cookie } : {}),
      ...(method === 'POST' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(key ? { 'idempotency-key': key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
}

async function login(accountId) {
  const response = await request('/api/auth/demo', { method: 'POST', body: { accountId } });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-ai-test-'));
  database = join(directory, 'demo.sqlite');
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_DEMO_DATABASE: database,
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('Trace, Eval, and sandbox check separate read and run grants on direct requests', async () => {
  assert.equal((await request('/api/ai/access')).status, 401);
  const employee = await login('chen-yu');
  const finance = await login('test-finance');
  const trace = await login('test-ai-trace');
  const admin = await login('test-ai-admin');
  for (const cookie of [employee, finance]) {
    assert.equal((await request('/api/ai/access', { cookie })).status, 403);
    assert.equal((await request('/api/ai/trace', { cookie })).status, 403);
  }
  assert.deepEqual((await (await request('/api/ai/access', { cookie: trace })).json()).capabilities, ['trace.read']);
  for (const area of ['eval', 'sandbox']) {
    assert.equal((await request('/api/ai/' + area, { cookie: trace })).status, 403);
    assert.equal((await request('/api/ai/' + area + '/runs', { cookie: trace, method: 'POST' })).status, 403);
    assert.equal((await request('/api/ai/' + area, { cookie: admin })).status, 200);
  }
  assert.equal((await request('/api/ai/trace', { cookie: trace })).status, 200);
  assert.equal((await request('/api/me', { cookie: admin })).status, 403);
  assert.equal((await request('/api/finance/cases', { cookie: admin })).status, 403);
  assert.equal((await request('/api/finance/cases/any/attachments/any', { cookie: admin })).status, 403);
  assert.equal((await request('/api/actions', { cookie: admin, method: 'POST' })).status, 403);
  assert.equal((await request('/api/actions/any/resolve', { cookie: admin, method: 'POST' })).status, 403);

  const db = new DatabaseSync(database);
  try {
    db.prepare('DELETE FROM demo_ai_grants WHERE actor_id = ? AND capability = ?').run('ai-admin', 'eval.run');
    assert.equal((await request('/api/ai/eval', { cookie: admin })).status, 200);
    assert.equal((await request('/api/ai/eval/runs', { cookie: admin, method: 'POST' })).status, 403);
    db.prepare('DELETE FROM demo_ai_grants WHERE actor_id = ? AND capability = ?').run('ai-admin', 'eval.read');
    db.prepare('INSERT INTO demo_ai_grants VALUES (?, ?, ?)').run('lanxu', 'ai-admin', 'eval.run');
    assert.equal((await request('/api/ai/eval', { cookie: admin })).status, 403);
    assert.equal((await request('/api/ai/eval/runs', { cookie: admin, method: 'POST' })).status, 501);
  } finally {
    db.prepare('INSERT OR IGNORE INTO demo_ai_grants VALUES (?, ?, ?)').run('lanxu', 'ai-admin', 'eval.read');
    db.close();
  }
});
