import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4223';
const cookieHeader = 'cookie';
let directory;
let database;
let stop;

function request(path, { cookie, method, body, key, headers, signal = AbortSignal.timeout(8_000), ...opts } = {}) {
  return fetch(`${origin}/api${path}`, {
    method, ...opts, headers: {
      ...(method && method !== 'GET' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { [cookieHeader]: cookie } : {}), ...(key ? { 'idempotency-key': key } : {}), ...headers,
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
  directory = await mkdtemp(join(tmpdir(), 'travelflow-candidate-'));
  database = join(directory, 'demo.sqlite');
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: database,
  });
  using db = new DatabaseSync(database);
  db.prepare(`INSERT INTO demo_trips (tenant_id, actor_id, id, title, from_city, to_city, start_date, end_date, estimated_fen, budget_fen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, id) DO NOTHING`).run('lanxu', 'employee-chen', 'TRIP-002', '杭州方案评审',
    '上海', '杭州', '2026-12-08', '2026-12-10', 180000, 240000);
  db.prepare(`INSERT INTO demo_trip_change_terms VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, trip_id) DO NOTHING`).run('lanxu', 'TRIP-002', '2026-12-09', '2026-12-10', 1,
    100000, 80000, 30000, 25000, 40000, 22000, 2500, 400000);
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('a named trip candidate resumes the original question and binds the trip', async () => {
  const cookie = await login('chen-yu');
  const created = await json(await request('/sessions', {
    method: 'POST', cookie, key: 'candidate-session', body: { kind: 'travel' },
  }), 201);

  const first = await json(await request('/runs', {
    method: 'POST', cookie, key: 'candidate-first',
    body: { sessionId: created.id, branchId: created.branchId, expectedHeadId: created.headId, input: '会议延期两天' },
  }), 201);
  await (await request(first.eventsUrl.slice(4), { cookie })).text();
  const asked = await json(await request(first.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(asked.status, 'succeeded');
  const clarification = asked.blocks.find(({ kind }) => kind === 'missing_information');
  assert.ok(clarification, 'multiple trips must ask which one to use');
  assert.deepEqual(clarification.data.fields, ['trip']);
  const candidates = clarification.data.candidates;
  assert.equal(candidates.length, 2);
  assert.ok(candidates.some(({ id }) => id === 'TRIP-001') && candidates.some(({ id }) => id === 'TRIP-002'));

  const detail = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  assert.equal(detail.tripId, null);
  const resumed = await json(await request('/runs', {
    method: 'POST', cookie, key: 'candidate-resume',
    body: { sessionId: created.id, branchId: created.branchId, expectedHeadId: detail.headId, input: '深圳那趟' },
  }), 201);
  await (await request(resumed.eventsUrl.slice(4), { cookie })).text();
  const settled = await json(await request(resumed.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(settled.status, 'succeeded');
  assert.equal(settled.messages[0].text, '深圳那趟');
  assert.ok(settled.blocks.some(({ kind }) => kind === 'scenario_compare'), 'the original trial question is resumed');
  assert.ok(settled.blocks.every(({ kind }) => kind !== 'missing_information'));

  using db = new DatabaseSync(database, { readOnly: true });
  assert.equal(db.prepare('SELECT trip_id FROM demo_sessions WHERE branch_id = ?').get(created.branchId).trip_id, 'TRIP-001');
  const bound = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  assert.equal(bound.tripId, 'TRIP-001');
});
