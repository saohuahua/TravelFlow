import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4189';
let directory;
let database;
let stop;

async function call(path, { cookie, method, body, key, status = 200 } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(method && method !== 'GET' ? { origin } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8_000),
  });
  assert.equal(response.status, status, `${path}: ${await response.clone().text()}`);
  return response;
}

async function login(accountId) {
  const res = await call('/api/auth/demo', { method: 'POST', body: { accountId }, status: 204 });
  return res.headers.get('set-cookie').split(';', 1)[0];
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-showcase-test-'));
  database = join(directory, 'showcase.sqlite');
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true',
    NUXT_DEMO_TEST_ACCOUNTS: 'true',
    NUXT_DEMO_DATABASE: database,
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('policy matrix and deterministic cross-year rule simulator enforce role scope and exact arithmetic', async () => {
  const chen = await login('chen-yu');
  const finance = await login('test-finance');
  const admin = await login('test-ai-admin');

  await call('/api/policies/matrix', { status: 401 });
  await call('/api/policies/matrix', { cookie: finance, status: 403 });
  await call('/api/policies/matrix', { cookie: admin, status: 403 });

  const matrix = await (await call('/api/policies/matrix', { cookie: chen })).json();
  const tier1Row = matrix.rows.find((r) => r.id === 'hotel-tier1');
  const tier2Row = matrix.rows.find((r) => r.id === 'hotel-tier2');
  assert.ok(tier1Row && tier2Row);
  const p5Tier1 = tier1Row.cells.find((c) => c.levelGroup === 'P5–P6');
  const p5Tier2 = tier2Row.cells.find((c) => c.levelGroup === 'P5–P6');
  assert.equal(p5Tier1.v3Fen, 50_000);
  assert.equal(p5Tier1.v2Fen, 48_000);
  assert.equal(p5Tier1.diffFen, 2_000);
  assert.equal(p5Tier2.v3Fen, 42_000);
  assert.equal(p5Tier2.departmentScoped, true);

  // Cross-year stay: 2025-12-31 (V2 ¥480) + 2026-01-01 (V3 ¥500) = ¥980 total cap
  const exactStay = await (await call('/api/policies/simulate', {
    cookie: chen,
    method: 'POST',
    body: {
      category: 'hotel',
      cityTier: 1,
      level: 'P5',
      serviceDate: '2025-12-31',
      checkOut: '2026-01-02',
      amountFen: 98_000,
    },
  })).json();
  assert.equal(exactStay.status, 'within_limit');
  assert.equal(exactStay.totalCapFen, 98_000);
  assert.equal(exactStay.nightsCount, 2);
  assert.equal(exactStay.excessFen, 0);
  assert.deepEqual(exactStay.nights.map((n) => n.capFen), [48_000, 50_000]);

  const overStay = await (await call('/api/policies/simulate', {
    cookie: chen,
    method: 'POST',
    body: {
      category: 'hotel',
      cityTier: 1,
      level: 'P5',
      serviceDate: '2025-12-31',
      checkOut: '2026-01-02',
      amountFen: 100_000,
    },
  })).json();
  assert.equal(overStay.status, 'exceeds_limit');
  assert.equal(overStay.excessFen, 2_000);

  await call('/api/policies/simulate', {
    cookie: chen,
    method: 'POST',
    status: 422,
    body: { category: 'hotel', cityTier: 1, level: 'P5', serviceDate: '2026-12-03', checkOut: '2026-12-01', amountFen: 50_000 },
  });
});

test('AI model readiness API exposes safe channel status without credentials and enforces engineer access', async () => {
  const chen = await login('chen-yu');
  const finance = await login('test-finance');
  const trace = await login('test-ai-trace');

  await call('/api/ai/models', { cookie: chen, status: 403 });
  await call('/api/ai/models', { cookie: finance, status: 403 });
  const readiness = await (await call('/api/ai/models', { cookie: trace })).json();
  assert.equal(readiness.totalChannels, 3);
  assert.equal(readiness.channels.length, 3);
  assert.deepEqual(readiness.channels.map((c) => c.id), ['trip_agent', 'policy_rag', 'receipt_vision']);
  for (const ch of readiness.channels) {
    assert.equal(ch.mode, ch.id === 'trip_agent' ? 'live' : 'mock');
    assert.equal(ch.configured, false);
    assert.ok(Array.isArray(ch.missingEnvVars) && ch.missingEnvVars.length >= 1);
  }
});

test('showcase pack loads full multi-trip, pool, finance, trace, eval runs and resets cleanly', async () => {
  const chen = await login('chen-yu');
  const finance = await login('test-finance');
  const admin = await login('test-ai-admin');

  const initialHome = await (await call('/api/home', { cookie: chen })).json();
  assert.equal(initialHome.showcaseActive, false);
  assert.equal(initialHome.trips.length, 1);
  assert.equal(initialHome.todos.length, 0);

  const loaded = await (await call('/api/demo/showcase', {
    cookie: chen, method: 'POST', key: 'showcase-load-1', body: { action: 'load' },
  })).json();
  assert.equal(loaded.active, true);

  const richHome = await (await call('/api/home', { cookie: chen })).json();
  assert.equal(richHome.showcaseActive, true);
  assert.equal(richHome.trips.length, 4);
  assert.equal(richHome.trip.id, 'TRIP-001');
  assert.equal(richHome.budgetPools.length, 3);
  assert.ok(richHome.todos.some((t) => t.kind === 'returned_claim'));
  assert.ok(richHome.todos.some((t) => t.kind === 'pending_change'));

  const finOverview = await (await call('/api/finance/overview', { cookie: finance })).json();
  assert.equal(finOverview.pools.length, 3);
  const finCases = await (await call('/api/finance/cases', { cookie: finance })).json();
  assert.ok(finCases.some((c) => c.tripId === 'TRIP-004'));
  const finClaims = await (await call('/api/finance/reimbursements', { cookie: finance })).json();
  assert.ok(finClaims.some((r) => r.tripId === 'TRIP-002' && r.status === 'returned'));
  assert.ok(finClaims.some((r) => r.tripId === 'TRIP-003' && r.status === 'approved'));

  // Verify Showcase pending finance change action has a cryptographically valid payloadHash and resolves cleanly
  const chg4 = finCases.find((c) => c.tripId === 'TRIP-004');
  const resolved = await (await call(`/api/actions/${encodeURIComponent(chg4.action.actionId)}/resolve`, {
    cookie: finance, method: 'POST', key: 'showcase-approve-4',
    body: { decision: 'approve', payloadHash: chg4.action.payloadHash },
  })).json();
  assert.equal(resolved.status, 'applied');

  const evalListing = await (await call('/api/ai/eval', { cookie: admin })).json();
  assert.equal(evalListing.runs.length, 2);
  assert.equal(evalListing.runs[0].passedCases, 72);
  assert.equal(evalListing.runs[1].passedCases, 70);

  const reset = await (await call('/api/demo/showcase', {
    cookie: chen, method: 'POST', key: 'showcase-reset-1', body: { action: 'reset' },
  })).json();
  assert.equal(reset.active, false);

  const cleanHome = await (await call('/api/home', { cookie: chen })).json();
  assert.equal(cleanHome.trips.length, 1);
  assert.equal(cleanHome.trip.id, 'TRIP-001');
  assert.equal(cleanHome.todos.length, 0);
});
