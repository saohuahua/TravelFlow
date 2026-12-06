import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4182';
let directory;
let database;
let stop;

function request(path, { cookie, method, body, key, headers, signal = AbortSignal.timeout(8_000), ...opts } = {}) {
  return fetch(`${origin}/api${path}`, {
    method, ...opts, headers: {
      ...(method && method !== 'GET' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}), ...(key ? { 'idempotency-key': key } : {}), ...headers,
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
  const header = response.headers.get('set-cookie');
  assert.match(header, /HttpOnly/i);
  return header.split(';', 1)[0];
}

async function session(cookie, key) {
  return json(await request('/sessions', { method: 'POST', cookie, key, body: { kind: 'travel' } }), 201);
}

function run(cookie, { id, branchId, headId }, key, input = '会议延期两天') {
  return request('/runs', { method: 'POST', cookie, key,
    body: { sessionId: id, branchId, expectedHeadId: headId, input } });
}

const start = () => launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_DEMO_DATABASE: database });

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-demo-test-'));
  database = join(directory, 'demo.sqlite');
  stop = await start();
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('demo identity and trips come from the server and writes check their origin', async () => {
  assert.equal((await request('/me')).status, 401);
  assert.equal((await request('/auth/demo', {
    method: 'POST', body: { accountId: 'chen-yu' }, headers: { origin: 'https://other.invalid' },
  })).status, 403);
  const cookie = await login('chen-yu');
  const user = await json(await request('/me', { cookie }), 200);
  assert.equal(user.name, '陈宇');
  assert.equal(user.organization, '澜序科技');
  assert.equal(user.dataSource, 'demo');
  const trips = await json(await request('/trips', { cookie }), 200);
  assert.equal(trips[0].id, 'TRIP-001');
  assert.equal(trips[0].budgetFen, 300000);
  const finance = await login('test-finance');
  const rejected = await json(await request('/trips', { cookie: finance }), 403);
  assert.equal(rejected.code, 'EMPLOYEE_REQUIRED');
  assert.equal('requestId' in rejected, true);
});

test('stream replay and snapshots agree, duplicate writes are idempotent and other users are denied', async () => {
  const cookie = await login('chen-yu');
  const otherTenant = await login('test-other-tenant');
  const colleague = await login('test-colleague');
  assert.equal((await request('/sessions', { method: 'POST', cookie: colleague, key: 'unauthorized-trip',
    body: { kind: 'travel', tripId: 'TRIP-001' } })).status, 404);
  const first = await session(cookie, 'unique-session');
  assert.deepEqual(await session(cookie, 'unique-session'), first);
  const [left, right] = await Promise.all([run(cookie, first, 'same-run'), run(cookie, first, 'same-run')]);
  const ref = await json(left, 201);
  assert.deepEqual(await json(right, 201), ref);
  assert.equal((await run(cookie, first, 'same-run', '改成周五')).status, 409);

  for (const stranger of [otherTenant, colleague]) {
    assert.equal((await request(`/sessions/${first.id}`, { cookie: stranger })).status, 404);
    assert.equal((await request(ref.snapshotUrl.slice(4), { cookie: stranger })).status, 404);
    assert.equal((await request(ref.eventsUrl.slice(4), { cookie: stranger })).status, 404);
    assert.equal((await request('/trips/TRIP-001', { cookie: stranger })).status, 404);
  }

  const endpoint = ref.eventsUrl.slice(4);
  const stream = await request(endpoint, { cookie });
  assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
  const frames = await stream.text();
  const events = [...frames.matchAll(/^data: (\{.+\})$/gm)].map((match) => JSON.parse(match[1]));
  const snapshot = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(snapshot.status, 'succeeded');
  assert.equal(snapshot.lastSeq, events.length);
  assert.deepEqual(events.map((event) => event.seq), Array.from({ length: events.length }, (_, index) => index + 1));
  assert.equal(snapshot.messages.at(-1).text, events.find((event) => event.type === 'message.completed').payload.text);
  const replay = await request(`${endpoint}?after=0`, { cookie, headers: { 'last-event-id': '1' } });
  assert.match(await replay.text(), /^id: 2\n/m);
  assert.equal((await run(cookie, first, 'stale-head')).status, 409);

  const db = new DatabaseSync(database);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_runs WHERE id = ?').get(ref.runId).count, 1);
    db.prepare('DELETE FROM demo_run_events WHERE run_id = ?').run(ref.runId);
  } finally { db.close(); }
  const expired = await request(`${endpoint}?after=1`, { cookie });
  assert.match(await expired.text(), /^event: stream.reset\n/m);
  assert.deepEqual(await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200), snapshot);
});

test('restarting preserves identity and marks an unfinished Run interrupted', async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'restart-session');
  const ref = await json(await run(cookie, created, 'restart-run'), 201);
  await stop();
  stop = await start();
  assert.equal((await request('/me', { cookie })).status, 200);
  const snapshot = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(snapshot.status, 'interrupted');
  assert.equal(snapshot.errorCode, 'SERVER_RESTART');
});

test('an idle active stream sends an unnumbered heartbeat at the configured 15 seconds', { timeout: 24_000 }, async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'idle-stream-session');
  const ref = await json(await run(cookie, created, 'idle-stream-run'), 201);
  // Finish the normal fixture, then place its persisted projection in the idle waiting state.
  await (await request(ref.eventsUrl.slice(4), { cookie })).text();
  const saved = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  const db = new DatabaseSync(database);
  try {
    db.prepare("UPDATE demo_runs SET status = 'waiting_approval', snapshot_json = ? WHERE id = ?")
      .run(JSON.stringify({ ...saved, status: 'waiting_approval' }), saved.runId);
  } finally { db.close(); }

  const controller = new AbortController();
  try {
    const openedAt = Date.now();
    const response = await request(`${ref.eventsUrl.slice(4)}?after=${saved.lastSeq}`, {
      cookie, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let frames = '';
    while (!frames.includes(': heartbeat\n\n')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      frames += decoder.decode(chunk.value, { stream: true });
    }
    assert.ok(Date.now() - openedAt >= 14_500);
    assert.doesNotMatch(frames, /^id:/m);
  } finally { controller.abort(); }
});
