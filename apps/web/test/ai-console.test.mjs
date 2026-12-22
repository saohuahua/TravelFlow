import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { demoTraceRuns } from './ai-trace-fixtures.mjs';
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
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: database,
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
    assert.equal((await request('/api/ai/eval/runs', {
      cookie: admin, method: 'POST', key: 'grant-check-1', body: { experiment: 'E1', split: 'holdout', mode: 'mock' },
    })).status, 201);
  } finally {
    db.prepare('INSERT OR IGNORE INTO demo_ai_grants VALUES (?, ?, ?)').run('lanxu', 'ai-admin', 'eval.read');
    db.close();
  }
});

test('Eval runs 72 golden cases via controlled subprocess and recovers interrupted runs on restart', async () => {
  const admin = await login('test-ai-admin');
  // Wait for any run started in grant test to finish cleanly before launching full suite.
  for (let i = 0; i < 120; i++) {
    const list = await (await request('/api/ai/eval', { cookie: admin })).json();
    if (!list.activeRunId) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  assert.equal((await request('/api/ai/eval/runs', {
    cookie: admin, method: 'POST', key: 'bad-script', body: { script: 'evil.mjs' },
  })).status, 422);

  const started = await request('/api/ai/eval/runs', {
    cookie: admin, method: 'POST', key: 'full-run-1', body: { experiment: 'all', split: 'all', mode: 'mock' },
  });
  assert.equal(started.status, 201);
  const { run } = await started.json();
  assert.equal(run.experiment, 'all');

  const replayed = await request('/api/ai/eval/runs', {
    cookie: admin, method: 'POST', key: 'full-run-1', body: { experiment: 'all', split: 'all', mode: 'mock' },
  });
  assert.equal(replayed.status, 200);
  assert.equal((await replayed.json()).run.id, run.id);

  assert.equal((await request('/api/ai/eval/runs', {
    cookie: admin, method: 'POST', key: 'full-run-1', body: { experiment: 'E1', split: 'dev', mode: 'mock' },
  })).status, 409);

  let detail;
  for (let i = 0; i < 160; i++) {
    const res = await request('/api/ai/eval/runs/' + run.id, { cookie: admin });
    assert.equal(res.status, 200);
    detail = await res.json();
    if (detail.status === 'succeeded' || detail.status === 'failed') break;
    await new Promise((r) => setTimeout(r, 250));
  }
  assert.equal(detail.status, 'succeeded');
  assert.equal(detail.totalCases, 72);
  assert.equal(detail.passedCases, 72);
  assert.equal(detail.exitCode, 0);
  assert.equal(detail.e4Attempts.length, detail.e4.fixed.rawDenominator);
  assert.equal(detail.coverage.missingAssertions, 0);
  assert.equal(detail.failedCases, 0);
  assert.ok(detail.e1 && detail.e2 && detail.e3 && detail.e4);
  assert.equal(detail.e4.passPower3, 1);

  const db = new DatabaseSync(database);
  try {
    db.prepare(`INSERT INTO demo_eval_runs VALUES ('lanxu', 'interrupted-test', 'ai-admin', 'E1', 'dev', 'mock', 'running', 'golden-v1', ?, '2026-12-10T00:00:00Z', '2026-12-10T00:00:00Z', NULL, NULL, NULL)`)
      .run(detail.holdoutHash);
  } finally { db.close(); }

  await stop();
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: database,
  });
  const restartedAdmin = await login('test-ai-admin');
  const interrupted = await (await request('/api/ai/eval/runs/interrupted-test', { cookie: restartedAdmin })).json();
  assert.equal(interrupted.status, 'interrupted');
  assert.equal(interrupted.errorCode, 'SERVER_RESTART');
});

test('Trace shows scoped timeline, ranked anchors and estimates without private contents', async () => {
  const employee = await login('chen-yu');
  const trace = await login('test-ai-trace');
  const { trip, policy } = await demoTraceRuns(origin, employee);
  const listPath = '/api/ai/trace';
  const get = async (path) => {
    const response = await request(path, { cookie: trace });
    assert.equal(response.status, 200, path);
    const data = await response.text();
    assert.doesNotMatch(data, /XC-1792|内部原件|snapshot_json|original_name|messages/);
    return JSON.parse(data);
  };
  const { runs } = await get(listPath);
  const receipt = runs.find(({ kind }) => kind === 'receipt');
  assert.ok(receipt);
  assert.equal((await get(listPath + '?mode=local')).runs.every(({ kind }) => kind === 'receipt'), true);
  const travel = await get(listPath + '/' + trip);
  assert.ok(travel.spans.some(({ kind, startAt, endAt }) => kind === 'trip_calculation' && endAt >= startAt));
  assert.ok(travel.contexts[0].estimates.skill > 0);
  assert.ok(travel.spans.some(({ kind, revision }) => kind === 'steering' && revision === 2));
  assert.equal(travel.contexts.at(-1).revision, 2);
  assert.equal(travel.contexts[0].provider, null);
  assert.match(travel.workbenchSignInUrl, /^\/auth\?next=/);
  const workbench = new URL(new URL(travel.workbenchSignInUrl, origin).searchParams.get('next'), origin);
  const branch = '/api/sessions/' + workbench.searchParams.get('session') + '?branch=' + workbench.searchParams.get('branch');
  assert.equal((await request(branch, { cookie: trace })).status, 403);
  assert.equal((await request(branch, { cookie: employee })).status, 200);
  assert.equal((await request('/api/runs/' + trip + '/snapshot', { cookie: trace })).status, 403);
  const rag = await get(listPath + '/' + policy);
  assert.ok(rag.spans.some(({ kind, candidates }) => kind === 'rerank' && candidates[0]?.rank === 1));
  assert.ok(rag.spans.some(({ kind, coverage }) => kind === 'coverage' && coverage));
  const extraction = await get(listPath + '/' + receipt.runId);
  assert.equal(extraction.spans.length, 2);
  assert.ok(extraction.spans.every(({ kind, provider }) => kind === 'receipt_extraction' && provider === 'text'));

  const db = new DatabaseSync(database);
  try {
    const observed = db.prepare('SELECT event_json FROM demo_trace_events WHERE run_id = ? ORDER BY seq').all(policy).map((row) => row.event_json);
    assert.ok(observed.length > 4);
    assert.doesNotMatch(observed.join('\n'), /XC-1792|message\.completed|ui\.block\.upsert|差旅凭证要求/);
    db.prepare('DELETE FROM demo_run_events WHERE run_id = ?').run(policy);
    assert.deepEqual((await get(listPath + '/' + policy)).spans, rag.spans);
    db.prepare('INSERT INTO demo_ai_engineers VALUES (?, ?)').run('other-tenant', 'employee-chen');
    db.prepare('INSERT INTO demo_ai_grants VALUES (?, ?, ?)').run('other-tenant', 'employee-chen', 'trace.read');
  } finally { db.close(); }
  const foreign = await login('test-other-tenant');
  assert.equal((await request(listPath + '/' + trip, { cookie: foreign })).status, 404);
  assert.equal((await request(listPath + '/' + receipt.runId, { cookie: foreign })).status, 404);
  assert.deepEqual(await (await request(listPath, { cookie: foreign })).json(), { runs: [] });
});

test('Model readiness probe, structured Trace summary and enterprise-mix sandbox honor security and read-only guarantees', async () => {
  const employee = await login('chen-yu');
  const finance = await login('test-finance');
  const admin = await login('test-ai-admin');

  assert.equal((await request('/api/ai/models/probe', { cookie: employee, method: 'POST' })).status, 403);
  assert.equal((await request('/api/ai/models/probe', { cookie: finance, method: 'POST' })).status, 403);
  const probeRes = await request('/api/ai/models/probe', { cookie: admin, method: 'POST' });
  assert.equal(probeRes.status, 200);
  const probeBody = await probeRes.text();
  assert.doesNotMatch(probeBody, /DEEPSEEK_API_KEY|DASHSCOPE_API_KEY|NUXT_POLICY_API_KEY/);
  const probeJson = JSON.parse(probeBody);
  assert.equal(probeJson.channels.length, 3);
  assert.ok(probeJson.checkedAt);

  const trace = await login('test-ai-trace');
  const { trip } = await demoTraceRuns(origin, employee);
  const travelDetail = await (await request('/api/ai/trace/' + trip, { cookie: trace })).json();
  const calcSpan = travelDetail.spans.find((s) => s.kind === 'trip_calculation');
  assert.ok(calcSpan?.summary?.actionLabel);
  assert.ok((calcSpan?.summary?.inputs?.length ?? 0) > 0);
  assert.ok((calcSpan?.summary?.outputs?.length ?? 0) > 0);
  assert.deepEqual(calcSpan.summary.outputs.filter(o => o.label.endsWith('总费用')).map(o => o.label), ['方案 A 总费用','方案 B 总费用']);

  // Sandbox structured patch + enterprise-mix-v1 database-linked dataset
  const listing = await (await request('/api/ai/sandbox', { cookie: admin })).json();
  assert.ok(listing.datasets.some((d) => d.version === 'enterprise-mix-v1'));
  const propRes = await request('/api/ai/sandbox/proposals', {
    cookie: admin,
    method: 'POST',
    body: {
      datasetId: 'enterprise-mix-v1',
      structuredPatch: { cityTier: 2, levels: ['P5', 'P6'], newCapFen: 43_000 },
    },
  });
  assert.equal(propRes.status, 200);
  const proposal = await propRes.json();
  assert.equal(proposal.dataset.version, 'enterprise-mix-v1');
  assert.equal(proposal.newCapFen, 43_000);

  const draftRes = await request('/api/ai/sandbox/drafts', {
    cookie: admin,
    method: 'POST',
    key: 'mix-draft-1',
    body: {
      proposalHash: proposal.proposalHash,
      baselineHash: proposal.baselineHash,
      patch: proposal.patch,
      datasetId: 'enterprise-mix-v1',
    },
  });
  assert.equal(draftRes.status, 201);
  const draft = await draftRes.json();

  const runRes = await request('/api/ai/sandbox/runs', {
    cookie: admin,
    method: 'POST',
    key: 'mix-run-1',
    body: { draftId: draft.id, expectedDraftHash: draft.draftHash },
  });
  assert.equal(runRes.status, 201);
  const runBody = await runRes.json();
  assert.equal(runBody.dataset.version, 'enterprise-mix-v1');
  const mixed = await request('/api/ai/sandbox/runs/' + runBody.id, {cookie:admin});
  assert.equal(mixed.status,200);
  assert.equal((await mixed.json()).resultHash,runBody.resultHash);
  assert.ok(runBody.result.rows.some((r) => r.sampleId.startsWith('DB-TRIP-')));
  assert.equal(runBody.result.metrics.modelCalls, 0);
});
