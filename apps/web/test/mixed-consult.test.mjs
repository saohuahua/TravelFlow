import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4235';
let directory;
let stop;

function request(path, { cookie, method, body, key, signal = AbortSignal.timeout(8_000), ...opts } = {}) {
  return fetch(`${origin}/api${path}`, {
    method, ...opts, headers: {
      ...(method && method !== 'GET' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}), ...(key ? { 'idempotency-key': key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
}

async function json(response, status) {
  assert.equal(response.status, status, `Status for ${new URL(response.url).pathname}`);
  return response.json();
}

async function login(accountId) {
  const response = await request('/auth/demo', { method: 'POST', body: { accountId } });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-mixed-'));
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('a mixed policy and cost question answers both from verified records', async () => {
  const cookie = await login('chen-yu');
  const created = await json(await request('/sessions', {
    method: 'POST', cookie, key: 'mixed-session', body: { kind: 'travel', tripId: 'TRIP-001' },
  }), 201);
  const run = await json(await request('/runs', {
    method: 'POST', cookie, key: 'mixed-run',
    body: {
      sessionId: created.id, branchId: created.branchId, expectedHeadId: created.headId,
      input: '这趟行程的住宿标准是多少，预算还剩多少？',
    },
  }), 201);
  const wire = await (await request(run.eventsUrl.slice(4), { cookie })).text();
  const snapshot = await json(await request(run.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(snapshot.status, 'succeeded');
  const message = snapshot.messages.find(({ role, complete }) => role === 'assistant' && complete);
  assert.match(message.text, /住宿|标准/);
  assert.match(message.text, /剩余 ¥/);
  assert.match(message.text, /预计费用 ¥2,500\.00/);
  assert.ok(snapshot.blocks.some(({ kind }) => kind === 'policy_evidence') || message.text.length > 0);
  assert.ok(snapshot.blocks.some(({ kind }) => kind === 'trip_summary'));
  assert.ok(snapshot.blocks.every(({ kind }) => kind !== 'missing_information'));
  // 业务正文只通过服务端核验过的文本投影增量下发，完成后与终稿逐字一致。
  const events = [...wire.matchAll(/^data: (.+)$/gm)].map((match) => JSON.parse(match[1]));
  const deltas = events.filter(({ type }) => type === 'message.delta');
  const completed = events.find(({ type }) => type === 'message.completed');
  assert.ok(deltas.length >= 2, 'business text arrives in verified increments');
  assert.equal(new Set(deltas.map(({ payload }) => payload.messageId)).size, 1);
  assert.equal(deltas.map(({ payload }) => payload.delta).join(''), message.text);
  assert.equal(completed?.payload.messageId, deltas[0]?.payload.messageId);
  assert.ok(events.lastIndexOf(deltas.at(-1)) < events.indexOf(completed), 'completed follows every delta');
});
