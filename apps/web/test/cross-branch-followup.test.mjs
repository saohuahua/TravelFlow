import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4255';
let directory;
let stop;

function request(path, { cookie, method, body, key, signal = AbortSignal.timeout(10_000), ...opts } = {}) {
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
  assert.equal(response.status, status, `Status for ${new URL(response.url).pathname}: ${await response.clone().text()}`);
  return response.json();
}

async function login(accountId) {
  const response = await request('/auth/demo', { method: 'POST', body: { accountId } });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

async function drain(cookie, run) {
  await (await request(run.eventsUrl.slice(4), { cookie, signal: AbortSignal.timeout(30_000) })).text();
  return json(await request(run.snapshotUrl.slice(4), { cookie }), 200);
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-followup-'));
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('a second follow-up continues the same protected branch without touching the source', async () => {
  const cookie = await login('chen-yu');
  const session = await json(await request('/sessions', {
    method: 'POST', cookie, key: 'follow-source', body: { kind: 'travel', tripId: 'TRIP-001' },
  }), 201);
  const trial = await json(await request('/runs', {
    method: 'POST', cookie, key: 'follow-trial',
    body: {
      sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId,
      input: '会议延期两天',
    },
  }), 201);
  const trialSnapshot = await drain(cookie, trial);
  assert.equal(trialSnapshot.status, 'succeeded');
  const source = await json(await request(`/sessions/${session.id}?branch=${session.branchId}`, { cookie }), 200);
  const sourceHead = source.headId;
  const sourceLatest = source.latestRunId;

  const first = await json(await request(`/sessions/${session.id}/consultations`, {
    method: 'POST', cookie, key: 'follow-first',
    body: {
      sourceBranchId: session.branchId, sourceRunId: trial.runId, expectedRevision: 1,
      expectedHeadId: sourceHead, expectedFollowupHeadId: null, input: '为什么 B 方案更便宜？',
    },
  }), 201);
  assert.equal(await drain(cookie, first).then((value) => value.status), 'succeeded');

  const child = await json(await request(`/sessions/${first.sessionId}?branch=${first.branchId}`, { cookie }), 200);
  assert.equal(child.id, session.id);
  assert.equal(child.tripId, 'TRIP-001');
  assert.ok(child.headId, 'child branch has its own head');

  const second = await json(await request(`/sessions/${session.id}/consultations`, {
    method: 'POST', cookie, key: 'follow-second',
    body: {
      sourceBranchId: session.branchId, sourceRunId: trial.runId, expectedRevision: 1,
      expectedHeadId: sourceHead, expectedFollowupHeadId: child.headId, input: '那 C 方案呢？',
    },
  }), 201);
  assert.equal(second.branchId, first.branchId, 'second follow-up continues the same protected branch');
  assert.equal(await drain(cookie, second).then((value) => value.status), 'succeeded');
  const childAfter = await json(await request(`/sessions/${first.sessionId}?branch=${first.branchId}`, { cookie }), 200);
  assert.notEqual(childAfter.headId, child.headId, 'second follow-up advanced the child branch only');

  const afterSource = await json(await request(`/sessions/${session.id}?branch=${session.branchId}`, { cookie }), 200);
  assert.equal(afterSource.headId, sourceHead);
  assert.equal(afterSource.latestRunId, sourceLatest);

  const detail = await json(await request(`/sessions/${session.id}`, { cookie }), 200);
  const visible = (detail.travelHistory ?? []).map(({ runId }) => runId);
  assert.ok(!visible.includes(first.runId), 'protected child branch stays out of the source history list');
  assert.ok(!visible.includes(second.runId), 'all child runs stay out of the source history list');
  assert.ok(detail.branches?.every(({ branchId }) => branchId !== first.branchId));
});
