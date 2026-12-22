import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4217';
let directory;
let stop;

function request(path, { cookie, method, body, key, headers, ...opts } = {}) {
  return fetch(`${origin}/api${path}`, {
    method, ...opts, headers: {
      ...(method && method !== 'GET' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}), ...(key ? { 'idempotency-key': key } : {}), ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
}

async function json(response, status) {
  assert.equal(response.status, status, `Status for ${new URL(response.url).pathname}: ${await response.clone().text()}`);
  return response.json();
}

async function jsonCreated(response) {
  assert.ok([200, 201].includes(response.status), `Status for ${new URL(response.url).pathname}: ${await response.clone().text()}`);
  return response.json();
}

async function login(accountId) {
  const response = await request('/auth/demo', { method: 'POST', body: { accountId } });
  assert.equal(response.status, 204);
  return response.headers.get('set-cookie').split(';', 1)[0];
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'travelflow-tools-test-'));
  stop = await launchBuiltServer(origin, {
    NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
  });
});

after(async () => {
  await stop?.();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('personal items, shortcuts and search stay scoped to the owner and trip', async () => {
  const cookie = await login('chen-yu');
  const other = await login('test-other-tenant');
  const colleague = await login('test-colleague');

  const expense = await jsonCreated(await request('/me/trip-items', {
    method: 'POST', cookie, key: 'expense-1',
    body: { kind: 'expense', tripId: 'TRIP-001', title: '午餐', amountFen: 4500, businessDate: '2026-12-14' },
  }));
  assert.equal(expense.version, 1);
  const replay = await jsonCreated(await request('/me/trip-items', {
    method: 'POST', cookie, key: 'expense-1',
    body: { kind: 'expense', tripId: 'TRIP-001', title: '午餐', amountFen: 4500, businessDate: '2026-12-14' },
  }));
  assert.equal(replay.id, expense.id);

  const check = await jsonCreated(await request('/me/trip-items', {
    method: 'POST', cookie, key: 'check-1',
    body: { kind: 'check', tripId: 'TRIP-001', itemKey: 'trip-arrangement', sourceVersion: 1, title: '我已核对当前行程安排' },
  }));
  const duplicateCheck = await json(await request('/me/trip-items', {
    method: 'POST', cookie, key: 'check-2',
    body: { kind: 'check', tripId: 'TRIP-001', itemKey: 'trip-arrangement', sourceVersion: 1, title: '我已核对当前行程安排' },
  }), 200);
  assert.equal(duplicateCheck.id, check.id);

  const listed = await json(await request('/me/trip-items?tripId=TRIP-001&kind=expense', { cookie }), 200);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].id, expense.id);
  assert.equal(listed.items[0].amountFen, 4500);
  const allListed = await json(await request('/me/trip-items?tripId=TRIP-001', { cookie }), 200);
  assert.equal(allListed.items.length, 2);

  const toggled = await json(await request(`/me/trip-items/${check.id}`, {
    method: 'PATCH', cookie, key: 'check-toggle-1', body: { expectedVersion: 1, action: 'check', done: true },
  }), 200);
  assert.equal(toggled.item.done, true);
  assert.equal(toggled.item.version, 2);
  const stale = await request(`/me/trip-items/${check.id}`, {
    method: 'PATCH', cookie, key: 'check-toggle-2', body: { expectedVersion: 1, action: 'check', done: false },
  });
  assert.equal(stale.status, 409);

  const corrected = await json(await request(`/me/trip-items/${expense.id}`, {
    method: 'PATCH', cookie, key: 'expense-correct-1', body: { expectedVersion: 1, action: 'correct', amountFen: 5200, note: '加饮料' },
  }), 200);
  assert.equal(corrected.item.amountFen, 5200);
  assert.equal(corrected.item.note, '加饮料');

  const otherTenant = await request('/me/trip-items?tripId=TRIP-001', { cookie: other });
  assert.equal(otherTenant.status, 404);
  const colleagueTrip = await request('/me/trip-items?tripId=TRIP-001', { cookie: colleague });
  assert.equal(colleagueTrip.status, 404);
  const otherItem = await request(`/me/trip-items/${expense.id}`, {
    method: 'PATCH', cookie: other, key: 'other-1', body: { expectedVersion: 2, action: 'withdraw' },
  });
  assert.equal(otherItem.status, 404);

  const withdrawn = await json(await request(`/me/trip-items/${expense.id}`, {
    method: 'PATCH', cookie, key: 'expense-withdraw-1', body: { expectedVersion: 2, action: 'withdraw' },
  }), 200);
  assert.equal(withdrawn.item, null);
  assert.equal(withdrawn.withdrawn, true);
  const remaining = await json(await request('/me/trip-items?tripId=TRIP-001', { cookie }), 200);
  assert.equal(remaining.items.length, 1);

  const pinned = await json(await request('/me/shortcuts', {
    method: 'PATCH', cookie, key: 'shortcut-1', body: { resourceType: 'tool', resourceId: 'next-stop', action: 'pin' },
  }), 200);
  assert.equal(pinned.items.length, 1);
  assert.equal(pinned.items[0].resourceId, 'next-stop');
  await json(await request('/me/shortcuts', {
    method: 'PATCH', cookie, key: 'shortcut-trip-1', body: { resourceType: 'trip', resourceId: 'TRIP-001', action: 'open' },
  }), 200);
  const otherShortcuts = await json(await request('/me/shortcuts', { cookie: other }), 200);
  assert.equal(otherShortcuts.items.length, 0);
  const invalidTarget = await request('/me/shortcuts', {
    method: 'PATCH', cookie, key: 'shortcut-bad-1', body: { resourceType: 'trip', resourceId: 'TRIP-NOT-OWNED', action: 'pin' },
  });
  assert.equal(invalidTarget.status, 404);
  const unpinned = await json(await request('/me/shortcuts', {
    method: 'PATCH', cookie, key: 'shortcut-2', body: { resourceType: 'tool', resourceId: 'next-stop', action: 'unpin' },
  }), 200);
  const trips = unpinned.items.filter((item) => item.resourceType === 'trip');
  assert.equal(trips.length, 1);
  assert.equal(trips[0].resourceId, 'TRIP-001');

  const search = await json(await request('/me/search', {
    method: 'POST', cookie, body: { query: '上海', kinds: ['trip', 'tool', 'policy', 'plan', 'session'], limit: 10 },
  }), 200);
  assert.ok(search.results.some((item) => item.kind === 'trip'), 'search returns own trip');
  const otherSearch = await json(await request('/me/search', {
    method: 'POST', cookie: other, body: { query: '上海', kinds: ['trip'], limit: 10 },
  }), 200);
  assert.equal(otherSearch.results.filter((item) => item.kind === 'trip').length, 0);
  const toolSearch = await json(await request('/me/search', {
    method: 'POST', cookie, body: { query: '下一站', kinds: ['tool'], limit: 10 },
  }), 200);
  assert.ok(toolSearch.results.some((item) => item.kind === 'tool' && item.to.startsWith('/tools')));
});
