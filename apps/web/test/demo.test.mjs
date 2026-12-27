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

const start = () => launchBuiltServer(origin, {
  NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: database,
});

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
  const initialHome = await json(await request('/home', { cookie }), 200);
  assert.deepEqual(initialHome.todos, []);
  assert.equal(initialHome.metrics.projectAvailableFen, 500000);
  assert.equal(initialHome.metrics.firstTierHotelCapFen, 50000);
  const allowances = await json(await request('/me/allowances', { cookie }), 200);
  assert.equal(allowances.items.find(({ id }) => id === 'hotel-tier2').limitText, '¥420/晚');
  assert.equal(allowances.items.find(({ id }) => id === 'hotel-tier2').departmentSpecific, true);
  const otherDept = await login('test-policy-other-dept');
  const otherAllowances = await json(await request('/me/allowances', { cookie: otherDept }), 200);
  assert.equal(otherAllowances.items.find(({ id }) => id === 'hotel-tier2').limitText, '¥400/晚');
  assert.equal(otherAllowances.items.find(({ id }) => id === 'hotel-tier2').departmentSpecific, false);
  const otherTenant = await login('test-other-tenant');
  assert.equal((await request('/trips/TRIP-001/overview', { cookie: otherTenant })).status, 404);
  assert.deepEqual((await json(await request('/me/allowances', { cookie: otherTenant }), 200)).items, []);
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
  assert.equal(snapshot.messages.at(-1).text, events.findLast((event) => event.type === 'message.completed').payload.text);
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

test('restarting preserves identity, marks unfinished Run interrupted and gates retryOfRunId safely', async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'restart-session');
  const ref = await json(await run(cookie, created, 'restart-run'), 201);
  // Seed an incomplete assistant fragment on the running Run before restart.
  {
    const preDb = new DatabaseSync(database);
    try {
      const runningRow = preDb.prepare('SELECT snapshot_json FROM demo_runs WHERE id = ?').get(ref.runId);
      const runningSnap = JSON.parse(String(runningRow.snapshot_json));
      runningSnap.messages.push({ id: `${ref.runId}:partial`, role: 'assistant', text: '正在试算返程', complete: false });
      preDb.prepare('UPDATE demo_runs SET snapshot_json = ? WHERE id = ?').run(JSON.stringify(runningSnap), ref.runId);
    } finally { preDb.close(); }
  }
  await stop();
  stop = await start();
  assert.equal((await request('/me', { cookie })).status, 200);
  const snapshot = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(snapshot.status, 'interrupted');
  assert.equal(snapshot.errorCode, 'SERVER_RESTART');
  assert.equal(snapshot.messages.at(-1).complete, false);

  // Explicit retry creates a linked Run and re-reads current facts.
  const latestBranch = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  const retryRef = await json(await request('/runs', {
    method: 'POST', cookie, key: 'restart-retry-run',
    body: {
      sessionId: created.id, branchId: latestBranch.branchId, expectedHeadId: latestBranch.headId,
      input: '会议延期两天', retryOfRunId: ref.runId,
    },
  }), 201);
  assert.notEqual(retryRef.runId, ref.runId);
  await (await request(retryRef.eventsUrl.slice(4), { cookie })).text();
  const retried = await json(await request(retryRef.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(retried.status, 'succeeded');
  {
    const postDb = new DatabaseSync(database, { readOnly: true });
    try {
      const link = postDb.prepare('SELECT original_run_id, intent FROM demo_conversation_variants WHERE run_id = ?').get(retryRef.runId);
      assert.equal(link?.original_run_id, ref.runId);
      assert.equal(link?.intent, 'retry');
    } finally { postDb.close(); }
  }

  // Retrying an already succeeded Run (non-protected plain turn) must be rejected with RETRY_NOT_ALLOWED.
  const plainSession = await session(cookie, 'retry-plain-session');
  const plainRef = await json(await run(cookie, plainSession, 'retry-plain-run', '你好'), 201);
  await (await request(plainRef.eventsUrl.slice(4), { cookie })).text();
  const plainBranch = await json(await request(`/sessions/${plainSession.id}`, { cookie }), 200);
  const rejectedSucceeded = await request('/runs', {
    method: 'POST', cookie, key: 'retry-succeeded-denied',
    body: {
      sessionId: plainSession.id, branchId: plainBranch.branchId, expectedHeadId: plainBranch.headId,
      input: '你好', retryOfRunId: plainRef.runId,
    },
  });
  const rejectedSucceededBody = await json(rejectedSucceeded, 409);
  assert.equal(rejectedSucceededBody.code, 'RETRY_NOT_ALLOWED');

  // Restarting after a Run already succeeded keeps the committed result readable.
  await stop();
  stop = await start();
  const settledAfterRestart = await json(await request(retryRef.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(settledAfterRestart.status, 'succeeded');

  // Restarting while waiting_approval keeps the original action and rejects retryOfRunId.
  const chosen = settledAfterRestart.blocks.find(({ kind }) => kind === 'scenario_compare').data.scenarios[1];
  const waitingAction = await json(await request('/actions', {
    method: 'POST', cookie, key: 'restart-waiting-action',
    body: { kind: 'trip.change', runId: retryRef.runId, expectedRevision: settledAfterRestart.revision,
      calculationId: chosen.calculationId, reason: '延期变更', forceMajeure: false },
  }), 201);
  await stop();
  stop = await start();
  const waitingAfterRestart = await json(await request(retryRef.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(waitingAfterRestart.status, 'waiting_approval');
  assert.equal(waitingAfterRestart.approvals[0].actionId, waitingAction.actionId);
  const waitingBranch = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  const rejectedWaiting = await request('/runs', {
    method: 'POST', cookie, key: 'retry-waiting-denied',
    body: {
      sessionId: created.id, branchId: waitingBranch.branchId, expectedHeadId: waitingBranch.headId,
      input: '会议延期两天', retryOfRunId: retryRef.runId,
    },
  });
  assert.equal(rejectedWaiting.status, 409);
});

test('trip comparison persists two calculations with one frozen policy and leaves the trip unchanged', async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'comparison-session');
  const before = await json(await request('/trips/TRIP-001', { cookie }), 200);
  const ref = await json(await run(cookie, created, 'comparison-run'), 201);
  const events = await (await request(ref.eventsUrl.slice(4), { cookie })).text();
  assert.match(events, /"type":"tool.status"/);
  const snapshot = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(snapshot.status, 'succeeded');
  assert.deepEqual(snapshot.approvals, []);
  const options = snapshot.blocks.find(({ kind }) => kind === 'scenario_compare').data.scenarios;
  assert.deepEqual(options.map(({ totalFen, deltaFen, excessFen }) => [totalFen, deltaFen, excessFen]),
    [[380000, 130000, 80000], [346000, 96000, 46000]]);
  const read = (option) => `/runs/${ref.runId}/calculations/${option.calculationId}`;
  const result = await json(await request(read(options[1]), { cookie }), 200);
  assert.equal(result.policy.snapshotId, snapshot.policySnapshotId);
  assert.equal(result.policy.sources[0].anchorId, 'hotel-v3:sec-4.2:p5-tier1');
  assert.equal(result.policy.status, 'within_limit');
  assert.deepEqual(result.evidence.map(({ kind }) => kind), ['trip', 'tool', 'policy']);
  assert.equal(result.schedule.returnDate, '2026-12-05');

  const other = await login('test-colleague');
  assert.equal((await request(read(options[1]), { cookie: other })).status, 404);
  assert.equal((await request('/trips/TRIP-001/overview', { cookie: other })).status, 404);
  assert.deepEqual(await json(await request('/trips/TRIP-001', { cookie }), 200), before);
  const overview = await json(await request('/trips/TRIP-001/overview', { cookie }), 200);
  assert.equal(overview.terms.transportFen, 120000);
  assert.equal(overview.calculations.length >= 2, true);
  const populatedHome = await json(await request('/home', { cookie }), 200);
  assert.ok(populatedHome.todos.some(({ kind }) => kind === 'trip_comparison'));
  const sessionDetail = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  assert.equal(sessionDetail.travelHistory.length, 1);
  const trajectory = await json(await request(`/runs/${ref.runId}/trajectory`, { cookie }), 200);
  assert.equal(trajectory.recomputedNodes.length, 6);
  assert.ok(trajectory.steps.some(({ kind, detail }) => kind === 'tool' && detail === 'propose_trip_change'));
  assert.equal((await request(`/runs/${ref.runId}/trajectory`, { cookie: other })).status, 404);
  assert.deepEqual(await json(await run(cookie, created, 'comparison-run'), 201), ref);
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demo_trip_calculations WHERE run_id = ?').get(ref.runId).n, 2);
    const rows = db.prepare('SELECT draft_json FROM demo_trip_drafts WHERE run_id = ?').all(ref.runId);
    for (const row of rows) assert.equal(JSON.parse(row.draft_json).policySnapshotId, snapshot.policySnapshotId);
    assert.equal(db.prepare('SELECT version FROM demo_trips WHERE id = ? AND tenant_id = ?').get('TRIP-001', 'lanxu').version, result.baseTripVersion);
  } finally { db.close(); }
});

test('follow-up questions after a settled trial open a protected consultation branch', async () => {
  const cookie = await login('chen-yu');
  const other = await login('test-colleague');
  const created = await session(cookie, 'consultation-session');
  const ref = await json(await run(cookie, created, 'consultation-run'), 201);
  await (await request(ref.eventsUrl.slice(4), { cookie })).text();
  const settled = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(settled.status, 'succeeded');
  const detail = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  const body = {
    sourceBranchId: settled.branchId, sourceRunId: settled.runId, expectedRevision: settled.revision,
    expectedHeadId: detail.headId, expectedFollowupHeadId: null, input: '谢谢，B 为啥便宜',
  };
  const followUp = (key = 'consult-follow', actor = cookie, payload = body) =>
    request(`/sessions/${created.id}/consultations`, { method: 'POST', cookie: actor, key, body: payload });
  const follow = await json(await followUp(), 201);
  assert.equal(follow.sessionId, created.id);
  assert.notEqual(follow.branchId, settled.branchId);
  await (await request(follow.eventsUrl.slice(4), { cookie })).text();
  const child = await json(await request(follow.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(child.branchId, follow.branchId);
  assert.equal(child.status, 'succeeded');
  assert.ok(child.blocks.every(({ kind }) => kind !== 'scenario_compare'));

  const sourceAfter = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.deepEqual(sourceAfter, settled);
  const detailAfter = await json(await request(`/sessions/${created.id}`, { cookie }), 200);
  assert.equal(detailAfter.headId, detail.headId);
  assert.equal(detailAfter.latestRunId, detail.latestRunId);
  assert.ok(detailAfter.branches.every(({ branchId }) => branchId !== follow.branchId));
  assert.ok(detailAfter.travelHistory.every(({ runId }) => runId !== follow.runId));

  assert.deepEqual(await json(await followUp(), 201), follow);
  assert.equal((await followUp('consult-other', other)).status, 404);
  assert.equal((await followUp('consult-stale', cookie, { ...body, expectedHeadId: 'stale-head' })).status, 409);
});

test('steering while a Mock tool is in flight writes only the latest calculation and reuses three unchanged nodes', async () => {
  const cookie = await login('chen-yu');
  const other = await login('test-colleague');
  const created = await session(cookie, 'steering-session');
  const ref = await json(await run(cookie, created, 'steering-run'), 201);
  const reader = (await request(ref.eventsUrl.slice(4), { cookie })).body.getReader();
  const decoder = new TextDecoder();
  let frames = '';
  while (!/"type":"tool.status"[^\n]+"status":"running"/.test(frames)) {
    const chunk = await reader.read();
    assert.equal(chunk.done, false);
    frames += decoder.decode(chunk.value, { stream: true });
  }
  assert.doesNotMatch(frames, /"type":"tool.status"[^\n]+"status":"succeeded"/);
  const body = { expectedRevision: 1, intent: { kind: 'hotel_quote', scenario: 'B', nightFen: 30000 } };
  const steer = (key, actor = cookie, input = body) => request(`/runs/${ref.runId}/steering`, { method: 'POST', cookie: actor, key, body: input });
  const update = await json(await steer('steer-2'), 200);
  assert.deepEqual(update, { runId: ref.runId, revision: 2, status: 'running' });
  assert.deepEqual(await json(await steer('steer-2'), 200), update);
  assert.equal((await steer('steer-3')).status, 409);
  assert.equal((await steer('steer-other', other)).status, 404);
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) frames += decoder.decode(chunk.value, { stream: true });
  await new Promise((resolve) => setTimeout(resolve, 850));
  const state = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(state.revision, 2);
  assert.equal(state.status, 'succeeded');
  const scenarios = state.blocks.find(({ kind }) => kind === 'scenario_compare').data.scenarios;
  assert.deepEqual(scenarios.map(({ totalFen }) => totalFen), [380000, 350000]);
  assert.deepEqual(state.approvals, []);
  const detail = async (scenario) => json(await request(`/runs/${ref.runId}/calculations/${scenario.calculationId}`, { cookie }), 200);
  assert.deepEqual((await detail(scenarios[0])).recomputedNodes, []);
  assert.deepEqual((await detail(scenarios[1])).recomputedNodes, ['hotel', 'policy', 'budget']);
  assert.match(frames, /"type":"revision.changed"/);
  using db = new DatabaseSync(database, { readOnly: true });
  assert.deepEqual(db.prepare('SELECT revision FROM demo_trip_drafts WHERE run_id = ? ORDER BY scenario').all(ref.runId)
    .map(({ revision }) => revision), [2, 2]);
  const events = db.prepare('SELECT event_json FROM demo_run_events WHERE run_id = ? ORDER BY seq').all(ref.runId)
    .map(({ event_json }) => JSON.parse(event_json));
  assert.equal(events.filter((event) => event.revision === 1 && (event.payload.block?.kind === 'scenario_compare'
    || event.type === 'approval.requested' || (event.type === 'tool.status' && event.payload.status === 'succeeded'))).length, 0);
  assert.equal(state.lastSeq, events.at(-1).seq);
  await json(await steer('steer-after', cookie, { expectedRevision: 2, intent: { kind: 'return_ticket', keepOriginalTicket: true } }), 200);
  await (await request(ref.eventsUrl.slice(4), { cookie })).text();
  const revised = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(revised.revision, 3);
  assert.ok(revised.blocks.some(({ kind }) => kind === 'missing_information'));
  assert.ok(revised.blocks.every(({ kind }) => kind !== 'scenario_compare'));
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_trip_drafts WHERE run_id = ?').get(ref.runId).count, 2);
});

test('forking an owned checkpoint copies drafts, keeps earlier history and isolates later revisions', async () => {
  const cookie = await login('chen-yu');
  const other = await login('test-colleague');
  const created = await session(cookie, 'fork-session');
  const detail = (branch = '') => request(`/sessions/${created.id}${branch}`, { cookie });
  const launch = async (target, key, input) => {
    const ref = await json(await run(cookie, target, key, input), 201);
    await (await request(ref.eventsUrl.slice(4), { cookie })).text();
    return json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  };
  await launch(created, 'fork-intro', '看看差旅');
  const original = await launch(await json(await detail(), 200), 'fork-run', '会议延期两天');
  const main = await json(await detail(), 200);
  const proposed = { sourceBranchId: main.branchId, forkNodeId: main.headId, expectedHeadId: main.headId };
  const fork = (key, actor = cookie, body = proposed) => request(`/sessions/${created.id}/branches`, { method: 'POST', cookie: actor, key, body });
  assert.equal((await fork('other-fork', other)).status, 404);
  assert.equal((await fork('stale-fork', cookie, { ...proposed, expectedHeadId: null })).status, 409);
  const branch = await json(await fork('same-fork'), 201);
  assert.deepEqual(await json(await fork('same-fork'), 201), branch);
  assert.notEqual(branch.branchId, main.branchId);
  const child = await json(await detail(`?branch=${branch.branchId}`), 200);
  assert.equal(child.branches.length, 2);
  assert.equal(child.branches[1].forkNodeId, main.headId);
  assert.deepEqual(child.travelHistory.map(({ messages }) => messages[0].text), ['看看差旅', '会议延期两天']);
  const copied = child.travelHistory.at(-1);
  const comparison = (snapshot) => snapshot.blocks.find(({ kind }) => kind === 'scenario_compare').data.scenarios;
  assert.notEqual(copied.runId, original.runId);
  assert.deepEqual(comparison(copied).map(({ totalFen }) => totalFen), [380000, 346000]);
  assert.ok(comparison(copied).every(({ branchId, calculationId, draftId }, index) =>
    branchId === branch.branchId && calculationId !== comparison(original)[index].calculationId && draftId !== comparison(original)[index].draftId));
  using db = new DatabaseSync(database, { readOnly: true });
  const links = (id) => db.prepare('SELECT evidence_id FROM demo_trip_calculation_evidence WHERE calculation_id = ? ORDER BY evidence_id').all(id);
  assert.deepEqual(links(comparison(copied)[1].calculationId), links(comparison(original)[1].calculationId));
  assert.ok(links(comparison(copied)[1].calculationId).length >= 3);
  const active = `/runs/${copied.runId}`;
  const update = { expectedRevision: 1, intent: { kind: 'hotel_quote', scenario: 'B', nightFen: 30000 } };
  await json(await request(`${active}/steering`, { method: 'POST', cookie, key: 'fork-steer', body: update }), 200);
  await (await request(`${active}/events`, { cookie })).text();
  assert.equal(comparison(await json(await request(`${active}/snapshot`, { cookie }), 200))[1].totalFen, 350000);
  assert.equal(comparison(await json(await request(`/runs/${original.runId}/snapshot`, { cookie }), 200))[1].totalFen, 346000);
  const after = await json(await detail(), 200);
  assert.equal(after.headId, main.headId);
  assert.equal(after.travelHistory.length, 2);
});

test('a conflict between extension and keeping the ticket creates no calculation or approval', async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'conflicting-ticket-session');
  const ref = await json(await run(cookie, created, 'conflicting-ticket', '会议延期两天，但保留原机票'), 201);
  await (await request(ref.eventsUrl.slice(4), { cookie })).text();
  const data = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.match(data.messages.at(-1).text, /返程日期冲突/);
  const home = await json(await request('/home', { cookie }), 200);
  assert.equal(home.todos.filter(t => t.kind === 'return_conflict' && t.to.includes(ref.runId)).length,1);
  assert.deepEqual(data.approvals, []);
  assert.ok(data.blocks.some(({ kind }) => kind === 'missing_information'));
  const db = new DatabaseSync(database, { readOnly: true });
  try { assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demo_trip_calculations WHERE run_id = ?').get(ref.runId).n, 0); }
  finally { db.close(); }
});

test('a trial finished against a superseded trip version cannot publish its drafts', async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'stale-comparison-session');
  const ref = await json(await run(cookie, created, 'stale-comparison'), 201);
  const stream = await request(ref.eventsUrl.slice(4), { cookie });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let frames = '';
  while (!/"type":"tool.status"[^\n]+"status":"succeeded"/.test(frames)) {
    const chunk = await reader.read();
    assert.equal(chunk.done, false);
    frames += decoder.decode(chunk.value, { stream: true });
  }
  using db = new DatabaseSync(database);
  db.prepare('UPDATE demo_trips SET version = version + 1 WHERE tenant_id = ? AND id = ?').run('lanxu', 'TRIP-001');
  while (!(await reader.read()).done) { /* Wait for the failed run to close its stream. */ }
  const snapshot = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(snapshot.status, 'failed');
  assert.equal(snapshot.errorCode, 'TRIP_BASE_CHANGED');
  assert.ok(snapshot.blocks.every(({ kind }) => kind !== 'scenario_compare'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demo_trip_drafts WHERE run_id = ?').get(ref.runId).n, 0);
});

test('cancelling an in-flight trip Run keeps its business results empty', async () => {
  const cookie = await login('chen-yu');
  const created = await session(cookie, 'cancel-session');
  const ref = await json(await run(cookie, created, 'cancel-trial'), 201);
  const cancel = (key, expectedRevision = 1) => request(`/runs/${ref.runId}/cancel`, {
    method: 'POST', cookie, key, body: { expectedRevision },
  });
  assert.equal((await cancel('cancel-wrong-version', 2)).status, 409);
  const receipt = await json(await cancel('cancel-current'), 200);
  assert.equal(receipt.status, 'cancelled');
  assert.deepEqual(await json(await cancel('cancel-current'), 200), receipt);
  const state = await json(await request(ref.snapshotUrl.slice(4), { cookie }), 200);
  assert.equal(state.status, 'cancelled');
  assert.ok(state.blocks.every(({ kind }) => kind !== 'scenario_compare'));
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

test('employee confirmation and finance approval survive restart, deduplicate and roll back together', async () => {
  const employee = await login('chen-yu');
  const finance = await login('test-finance');
  const colleague = await login('test-colleague');
  const otherTenant = await login('test-other-tenant');
  const before = await json(await request('/trips/TRIP-001', { cookie: employee }), 200);
  const originalVersion = (await json(await request('/trips/TRIP-001/overview', { cookie: employee }), 200)).trip.version;
  const trial = async (name) => {
    const created = await session(employee, `${name}-session`);
    const ref = await json(await run(employee, created, `${name}-trial`), 201);
    await (await request(ref.eventsUrl.slice(4), { cookie: employee })).text();
    const snapshot = await json(await request(ref.snapshotUrl.slice(4), { cookie: employee }), 200);
    const chosen = snapshot.blocks.find(({ kind }) => kind === 'scenario_compare').data.scenarios[1];
    return { ref, body: { kind: 'trip.change', runId: ref.runId, expectedRevision: snapshot.revision,
      calculationId: chosen.calculationId, reason: '客户会议延期，返程和住宿需调整', forceMajeure: true } };
  };
  const post = (path, cookie, key, body) => request(path, { method: 'POST', cookie, key, body });
  const resolve = (proposal, cookie, key, decision = 'approve') =>
    post(`/actions/${proposal.actionId}/resolve`, cookie, key, { decision, payloadHash: proposal.payloadHash });

  const timed = await trial('expiring-action');
  const expiring = await json(await post('/actions', employee, 'expiring-create', timed.body), 201);
  using db = new DatabaseSync(database);
  db.prepare('UPDATE demo_trip_actions SET expires_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', expiring.actionId);
  const expiredReminder = async () => (await json(await request('/home', { cookie: employee }),200))
    .todos.filter(t => t.kind === 'expired_confirmation' && t.to.includes(timed.ref.runId));
  assert.equal((await expiredReminder()).length,1);
  assert.equal((await resolve(expiring, employee, 'expiring-resolve')).status, 410);
  assert.equal((await expiredReminder()).length,1);
  assert.equal(db.prepare('SELECT status FROM demo_trip_actions WHERE id = ?').get(expiring.actionId).status, 'expired');

  const obsolete = await trial('replaced-action');
  const ready = await json(await post('/actions', employee, 'replace-create', obsolete.body), 201);
  const requested = await json(await resolve(ready, employee, 'replace-confirm'), 200);
  const oldQueue = await json(await request('/finance/cases', { cookie: finance }), 200);
  const obsoleteFinance = oldQueue.find(({ changeId }) => changeId === requested.changeId).action;
  const oldSnapshot = await json(await request(obsolete.ref.snapshotUrl.slice(4), { cookie: employee }), 200);
  const branch = await json(await request(`/sessions/${oldSnapshot.sessionId}`, { cookie: employee }), 200);
  for (const input of ['我的预算还剩多少', '会议延期三天']) {
    assert.equal((await run(employee, branch, 'read-' + crypto.randomUUID(), input)).status, 409);
  }
  assert.equal(db.prepare('SELECT status FROM demo_trip_actions WHERE id=?').get(obsoleteFinance.actionId).status, 'pending');
  assert.equal((await post('/runs', employee, 'read-with-action', {
    sessionId: branch.id, branchId: branch.branchId, expectedHeadId: branch.headId, input: '我的预算还剩多少',
    replaceActionId: obsoleteFinance.actionId,
  })).status, 409);
  const newRef = await json(await post('/runs', employee, 'replacement-run', {
    sessionId: branch.id, branchId: branch.branchId, expectedHeadId: branch.headId, input: '会议延期三天',
    replaceActionId: obsoleteFinance.actionId,
  }), 201);
  await (await request(newRef.eventsUrl.slice(4), { cookie: employee })).text();
  assert.equal((await resolve(obsoleteFinance, finance, 'replaced-finance')).status, 409);
  assert.equal(db.prepare('SELECT status FROM demo_trip_change_requests WHERE id = ?').get(requested.changeId).status, 'stale');
  assert.equal((await json(await request(obsolete.ref.snapshotUrl.slice(4), { cookie: employee }), 200)).status, 'succeeded');

  const current = await trial('approval');
  assert.equal((await post('/actions', colleague, 'colleague-action', current.body)).status, 404);
  const proposed = await json(await post('/actions', employee, 'create-approval', current.body), 201);
  assert.equal((await resolve(proposed, finance, 'finance-employee-step')).status, 404);
  assert.deepEqual(await json(await request('/trips/TRIP-001', { cookie: employee }), 200), before);
  await stop();
  stop = await start();
  const pending = await json(await request(current.ref.snapshotUrl.slice(4), { cookie: employee }), 200);
  assert.equal(pending.status, 'waiting_approval');
  assert.equal(pending.approvals[0].actionId, proposed.actionId);

  const [sent, repeat] = await Promise.all([
    resolve(proposed, employee, 'employee-confirm'), resolve(proposed, employee, 'employee-confirm-again'),
  ]);
  const submitted = await json(sent, 200);
  assert.deepEqual(await json(repeat, 200), submitted);
  assert.equal(submitted.status, 'applied');
  assert.deepEqual(await json(await request('/trips/TRIP-001', { cookie: employee }), 200), before);
  assert.equal((await request('/finance/cases', { cookie: otherTenant })).status, 403);
  await stop();
  stop = await start();
  const queue = await json(await request('/finance/cases', { cookie: finance }), 200);
  const entry = queue.find(({ changeId }) => changeId === submitted.changeId);
  assert.equal(entry.action.actionId, submitted.nextActionId);
  assert.equal(entry.excessFen, 46000);
  assert.equal(entry.forceMajeure, true);
  assert.ok(entry.evidenceIds.length >= 3);
  db.prepare(`INSERT INTO demo_people (tenant_id, actor_id, account_id, organization, name, department, level, role)
    VALUES ('lanxu', 'finance-unassigned', 'test-finance-unassigned', '澜序科技', '未授权财务', '财务部', 'P5', 'finance')`).run();
  const unassigned = await login('test-finance-unassigned');
  assert.deepEqual(await json(await request('/finance/cases', { cookie: unassigned }), 200), []);
  assert.equal((await resolve(entry.action, unassigned, 'project-denied')).status, 404);
  assert.equal((await resolve(entry.action, employee, 'employee-denied')).status, 403);
  assert.equal((await resolve(entry.action, otherTenant, 'tenant-denied')).status, 404);
  db.exec(`CREATE TRIGGER trip_action_test_rollback BEFORE INSERT ON demo_trip_action_audit
    BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;`);
  assert.equal((await resolve(entry.action, finance, 'finance-confirm')).status, 500);
  assert.equal(db.prepare('SELECT status FROM demo_trip_actions WHERE id = ?').get(entry.action.actionId).status, 'pending');
  assert.deepEqual(await json(await request('/trips/TRIP-001', { cookie: employee }), 200), before);
  db.exec('DROP TRIGGER trip_action_test_rollback');
  const [first, second] = await Promise.all([
    resolve(entry.action, finance, 'finance-confirm'), resolve(entry.action, finance, 'finance-confirm-again'),
  ]);
  const receipt = await json(first, 200);
  assert.deepEqual(await json(second, 200), receipt);
  assert.equal(receipt.tripVersion, originalVersion + 1);
  assert.deepEqual(await json(await resolve(entry.action, finance, 'finance-confirm'), 200), receipt);
  assert.equal((await resolve(entry.action, finance, 'finance-confirm', 'reject')).status, 409);
  const after = await json(await request('/trips/TRIP-001', { cookie: employee }), 200);
  assert.equal(after.estimatedFen, 346000);
  assert.equal(after.endDate, '2026-12-05');
  const summary = await json(await request('/trips/TRIP-001/overview', { cookie: employee }), 200);
  assert.equal(summary.terms.projectAvailableFen, 404000);
  assert.equal(summary.changeRequests.find(({ id }) => id === receipt.changeId).status, 'approved');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_trip_action_audit WHERE action_id = ?').get(entry.action.actionId).count, 1);
  const completed = await json(await request(current.ref.snapshotUrl.slice(4), { cookie: employee }), 200);
  assert.equal(completed.status, 'succeeded');
  assert.ok(completed.approvals.every(({ status }) => status === 'applied'));
});
