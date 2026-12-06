import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4183';
let directory;
let database;
let stop;

async function call(path, { cookie, body, method, status = 200, base = origin } = {}) {
  const response = await fetch(`${base}${path}`, {
    method, signal: AbortSignal.timeout(8_000),
    headers: { ...(cookie ? { cookie } : {}), ...(method ? { origin: base, 'idempotency-key': crypto.randomUUID() } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(response.status, status, `${path}: ${await response.clone().text()}`);
  return response;
}

async function login(accountId, base = origin) {
  const response = await call('/api/auth/demo', { base, body: { accountId }, method: 'POST', status: 204 });
  return response.headers.get('set-cookie').split(';')[0];
}

async function policySession(cookie, base = origin) {
  return (await call('/api/sessions', { base, cookie, body: { kind: 'policy' }, method: 'POST', status: 201 })).json();
}

async function ask(cookie, session, input, base = origin) {
  const reference = await (await call('/api/runs', { base, cookie, method: 'POST', status: 201,
    body: { kind: 'policy', input, sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId } })).json();
  const frames = await (await call(reference.eventsUrl, { base, cookie })).text();
  const events = [...frames.matchAll(/^data: (\{.+\})$/gm)].map((match) => JSON.parse(match[1]));
  const snapshot = await (await call(reference.snapshotUrl, { base, cookie })).json();
  assert.equal(snapshot.status, 'succeeded');
  assert.equal(snapshot.lastSeq, events.length);
  const block = snapshot.blocks.find(({ kind }) => kind === 'policy_evidence');
  return { snapshot, events, evidence: block.data, text: snapshot.messages.at(-1).text };
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-policy-test-'));
  database = join(directory, 'policy.sqlite');
  stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_DEMO_DATABASE: database });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('policy versions and anchor data enforce tenant and department scope', async () => {
  const chen = await login('chen-yu');
  const colleague = await login('test-policy-other-dept');
  const foreign = await login('test-other-tenant');
  assert.equal((await (await call('/api/policies', { cookie: chen })).json()).length, 18);
  assert.equal((await (await call('/api/policies', { cookie: colleague })).json()).length, 17);
  assert.deepEqual(await (await call('/api/policies', { cookie: foreign })).json(), []);
  await call('/api/policies/hotel-solutions-v1', { cookie: colleague, status: 404 });
  await call('/api/policies/hotel-v3', { cookie: foreign, status: 404 });
  const document = await (await call('/api/policies/hotel-v3', { cookie: chen })).json();
  assert.match(document.markdown, /\| P5–P6 \| 一线城市 \| ¥500 \|/);
  assert.equal(document.sections.find(({ anchorId }) => anchorId === 'hotel-v3:sec-4.2:p5-tier1').cell.amountFen, 50_000);
});

test('policy Run pins the snapshot, cites V2/V3 and isolates travel history and write commands', async () => {
  const cookie = await login('chen-yu');
  let session = await policySession(cookie);
  const historical = await ask(cookie, session, '2025-12-31 P5 深圳住宿限额是多少？');
  assert.match(historical.text, /¥480\/晚/);
  assert.equal(historical.evidence.refs[0].versionId, 'hotel-v2');
  session = await (await call(`/api/sessions/${session.id}`, { cookie })).json();
  const current = await ask(cookie, session, '2026-01-01 P5 深圳住宿限额是多少？');
  assert.match(current.text, /¥500\/晚/);
  assert.equal(current.evidence.refs[0].anchorId, 'hotel-v3:sec-4.2:p5-tier1');
  assert.equal(current.snapshot.policySnapshotId, current.evidence.snapshotId);
  assert.equal(current.snapshot.policySnapshotId, historical.snapshot.policySnapshotId);
  const updated = await (await call(`/api/sessions/${session.id}`, { cookie })).json();
  assert.deepEqual(updated.policyHistory.map(({ runId }) => runId), [historical.snapshot.runId, current.snapshot.runId]);
  assert.deepEqual(current.snapshot.approvals, []);
  assert.ok(current.events.every(({ type }) => !type.startsWith('approval.')));
  assert.ok(!(await (await call('/api/sessions?kind=travel', { cookie })).json()).some(({ id }) => id === session.id));
  await call('/api/runs', { cookie, method: 'POST', status: 404,
    body: { sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input: '续聊差旅' } });
  const stay = await ask(cookie, await policySession(cookie), 'P5 深圳酒店 2025-12-31 入住，2026-01-02 退房，每晚住宿限额多少？');
  assert.match(stay.text, /2025-12-31[^\n]+¥480\/晚/);
  assert.match(stay.text, /2026-01-01[^\n]+¥500\/晚/);
  assert.deepEqual(stay.evidence.refs.map(({ versionId }) => versionId), ['hotel-v2', 'hotel-v3']);
});

test('retrieval emits filtered stage evidence, while missing conditions and unsupported questions remain explicit', async () => {
  const cookie = await login('chen-yu');
  const retrieved = await ask(cookie, await policySession(cookie), '打车和餐补报销需要保留什么凭证？');
  const stages = retrieved.events.filter(({ type }) => type === 'retrieval.stage').map(({ payload }) => payload);
  for (const stage of ['filter', 'lexical', 'vector', 'fusion', 'rerank', 'coverage']) assert.ok(stages.some((item) => item.stage === stage));
  assert.ok(retrieved.evidence.refs.some((source) => source.versionId === 'taxi-v1'));
  assert.ok(retrieved.evidence.refs.some((source) => source.versionId === 'meal-v1'));
  assert.ok(retrieved.evidence.refs.every(({ versionId }) => versionId !== 'hotel-v2'));

  let clarifying = await policySession(cookie);
  const missing = await ask(cookie, clarifying, 'P5 住宿限额是多少？');
  assert.match(missing.text, /补充出差城市/);
  assert.deepEqual(missing.evidence.refs, []);
  clarifying = await (await call(`/api/sessions/${clarifying.id}`, { cookie })).json();
  assert.match((await ask(cookie, clarifying, '深圳')).text, /¥500\/晚/);
  const refused = await ask(cookie, await policySession(cookie), '国际宠物托运标准是什么？');
  assert.equal(refused.evidence.level, 'unsupported');
  assert.match(refused.text, /暂时无法给出结论/);
  assert.deepEqual(refused.evidence.refs, []);

  using db = new DatabaseSync(database, { readOnly: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM policy_versions').get().count, 18);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM policy_snapshots').get().count, 1);
});

test('unconfigured Live retrieval preserves verified sources and labels the fallback', async () => {
  const base = 'http://127.0.0.1:4184';
  const stopLive = await launchBuiltServer(base, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_DATABASE: join(directory, 'degraded.sqlite'),
    NUXT_POLICY_MODE: 'live', NUXT_POLICY_WORKSPACE: '', NUXT_POLICY_API_KEY: '' });
  try {
    const cookie = await login('chen-yu', base);
    const answer = await ask(cookie, await policySession(cookie, base), '发票凭证怎么准备？', base);
    assert.match(answer.text, /实时检索降级/);
    assert.equal(answer.snapshot.mode, 'mock');
    assert.equal(answer.evidence.refs[0].versionId, 'invoice-v1');
    assert.equal(answer.events.find(({ payload }) => payload.stage === 'vector').payload.errorCode, 'MODEL_UNCONFIGURED');
  } finally { await stopLive(); }
});
