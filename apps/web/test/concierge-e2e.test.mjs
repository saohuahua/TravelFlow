import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';
import { createConciergeRepository } from '../server/lib/concierge/repository.ts';

const originOff = 'http://127.0.0.1:4295';
const originOn = 'http://127.0.0.1:4296';

async function apiFetch(origin, path, { cookie, method = 'GET', body, key } = {}) {
  return fetch(`${origin}/api${path}`, {
    method,
    headers: {
      ...(method !== 'GET' ? { origin } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

async function login(origin, accountId) {
  const res = await apiFetch(origin, '/auth/demo', { method: 'POST', body: { accountId } });
  assert.equal(res.status, 204);
  return res.headers.get('set-cookie').split(';', 1)[0];
}

test('V3.4 default-OFF switch blocks follow-up creation with 403 while keeping instant review available', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'travelflow-concierge-off-'));
  const dbPath = join(dir, 'demo.sqlite');
  const stop = await launchBuiltServer(originOff, {
    NUXT_DEMO_ENABLED: 'true',
    NUXT_DEMO_TEST_ACCOUNTS: 'true',
    NUXT_DEMO_SHOWCASE: 'true',
    NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: dbPath,
    NUXT_CONCIERGE_ENABLED: 'false',
    NUXT_CONCIERGE_SCHEDULER_ENABLED: 'false',
  });
  t.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });

  const chenCookie = await login(originOff, 'chen-yu');
  const reviewRes = await apiFetch(originOff, '/trips/TRIP-002/return-review', { cookie: chenCookie });
  assert.equal(reviewRes.status, 200);
  const review = await reviewRes.json();
  assert.equal(review.conciergeEnabled, false);
  assert.equal(review.task, undefined);

  const enableRes = await apiFetch(originOff, '/trips/TRIP-002/follow-ups', {
    cookie: chenCookie,
    method: 'POST',
    key: 'enable-off-1',
    body: { kind: 'return_review', expectedTripVersion: 1, strategyVersion: 'return-review-v1' },
  });
  assert.equal(enableRes.status, 403);
  const err = await enableRes.json();
  assert.equal(err.code, 'CONCIERGE_DISABLED');
});

test('V3.4–V3.5 full HTTP + SQLite drill: enable, idempotency, reschedule, supplement, restart, stale commit, isolation, stop', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'travelflow-concierge-on-'));
  const dbPath = join(dir, 'demo.sqlite');
  const env = {
    NUXT_DEMO_ENABLED: 'true',
    NUXT_DEMO_TEST_ACCOUNTS: 'true',
    NUXT_DEMO_SHOWCASE: 'true',
    NUXT_TRIP_MODE: 'mock',
    NUXT_DEMO_DATABASE: dbPath,
    NUXT_CONCIERGE_ENABLED: 'true',
    NUXT_CONCIERGE_SCHEDULER_ENABLED: 'true',
  };
  let stop = await launchBuiltServer(originOn, env);
  t.after(async () => {
    await stop?.();
    await rm(dir, { recursive: true, force: true });
  });

  const chenCookie = await login(originOn, 'chen-yu');
  const colleagueCookie = await login(originOn, 'test-colleague');
  const otherTenantCookie = await login(originOn, 'test-other-tenant');

  // 1. Read authoritative trip version & initial review
  const overviewRes = await apiFetch(originOn, '/trips/TRIP-002/overview', { cookie: chenCookie });
  assert.equal(overviewRes.status, 200);
  const overview = await overviewRes.json();
  const initialVersion = overview.trip.version;
  assert.ok(Number.isInteger(initialVersion) && initialVersion >= 1);

  // 2. Concurrent two-device enable (different Idempotency-Keys) -> strictly 1 active task
  const [devARes, devBRes] = await Promise.all([
    apiFetch(originOn, '/trips/TRIP-002/follow-ups', {
      cookie: chenCookie,
      method: 'POST',
      key: 'enable-key-001',
      body: { kind: 'return_review', expectedTripVersion: initialVersion, strategyVersion: 'return-review-v1' },
    }),
    apiFetch(originOn, '/trips/TRIP-002/follow-ups', {
      cookie: chenCookie,
      method: 'POST',
      key: 'enable-key-device-b',
      body: { kind: 'return_review', expectedTripVersion: initialVersion, strategyVersion: 'return-review-v1' },
    }),
  ]);
  assert.equal(devARes.status, 200);
  assert.equal(devBRes.status, 200);
  const devA = await devARes.json();
  const devB = await devBRes.json();
  assert.equal(devA.detail.task.id, devB.detail.task.id);
  assert.equal([devA.created, devB.created].filter(Boolean).length, 1);
  const taskId = devA.detail.task.id;
  assert.ok(devA.detail.attempts.length >= 1);

  // Lost-response retry (same Idempotency-Key + same body) -> returns original receipt
  const retrySameKeyRes = await apiFetch(originOn, '/trips/TRIP-002/follow-ups', {
    cookie: chenCookie,
    method: 'POST',
    key: 'enable-key-001',
    body: { kind: 'return_review', expectedTripVersion: initialVersion, strategyVersion: 'return-review-v1' },
  });
  assert.equal(retrySameKeyRes.status, 200);
  const retrySameKey = await retrySameKeyRes.json();
  assert.equal(retrySameKey.detail.task.id, taskId);

  // Same Idempotency-Key + DIFFERENT body -> 409 REQUEST_KEY_CONFLICT
  const conflictKeyRes = await apiFetch(originOn, '/trips/TRIP-002/follow-ups', {
    cookie: chenCookie,
    method: 'POST',
    key: 'enable-key-001',
    body: { kind: 'return_review', expectedTripVersion: initialVersion + 99, strategyVersion: 'return-review-v1' },
  });
  assert.equal(conflictKeyRes.status, 409);
  assert.equal((await conflictKeyRes.json()).code, 'REQUEST_KEY_CONFLICT');

  const dupNewKeyRes = await apiFetch(originOn, '/trips/TRIP-002/follow-ups', {
    cookie: chenCookie,
    method: 'POST',
    key: 'enable-key-002',
    body: { kind: 'return_review', expectedTripVersion: initialVersion, strategyVersion: 'return-review-v1' },
  });
  assert.equal(dupNewKeyRes.status, 200);
  const dupNewKey = await dupNewKeyRes.json();
  assert.equal(dupNewKey.created, false);
  assert.equal(dupNewKey.detail.task.id, taskId);

  // 3. Cross-actor and cross-tenant isolation
  assert.equal((await apiFetch(originOn, `/follow-ups/${taskId}`, { cookie: colleagueCookie })).status, 404);
  assert.equal((await apiFetch(originOn, `/follow-ups/${taskId}`, { cookie: otherTenantCookie })).status, 404);

  // Confirm home todos include active task or deduplicated claim (never both for same trip)
  const homeRes = await apiFetch(originOn, '/home', { cookie: chenCookie });
  assert.equal(homeRes.status, 200);
  const home = await homeRes.json();
  const trip2Todos = (home.todos ?? []).filter((item) => item.to.includes('TRIP-002'));
  assert.ok(trip2Todos.length >= 1, 'Expected TRIP-002 actionable todo on home');

  // 4. Simulate effective reschedule (plan_effective) + scheduler tick + evidence update (evidence_changed) + stale in-flight lease
  let db = new DatabaseSync(dbPath);
  const repo = createConciergeRepository(db);
  const originalEndRow = db.prepare(`SELECT end_date FROM demo_trips WHERE tenant_id = 'lanxu' AND actor_id = 'employee-chen' AND id = 'TRIP-002'`).get();
  const futureEnd = '2026-12-29';
  const staleDue = Date.parse('2026-12-30T09:00:00+08:00');
  db.prepare(`UPDATE demo_trips SET end_date = ?, version = version + 1 WHERE tenant_id = 'lanxu' AND actor_id = 'employee-chen' AND id = 'TRIP-002'`).run(futureEnd);
  repo.markDirty({
    tenantId: 'lanxu',
    actorId: 'employee-chen',
    tripId: 'TRIP-002',
    trigger: 'plan_effective',
    nowMs: Date.now(),
    newDueAt: staleDue,
  });
  // Simulate scheduler claiming the plan_effective wake right after reschedule -> yields before_due
  const rescheduleClaim = repo.claimDueTasks(Date.now(), 30_000, 10, taskId)[0];
  assert.ok(rescheduleClaim);
  assert.equal(rescheduleClaim.trigger, 'plan_effective');
  const rescheduleCommit = repo.commitAttempt({
    claimed: rescheduleClaim,
    nowMs: Date.now(),
    nextState: 'scheduled',
    reason: 'before_due',
    factKey: 'rescheduled-before-due',
    dueAt: staleDue,
    nextAt: staleDue,
  });
  assert.equal(rescheduleCommit.outcome, 'committed');
  const afterReschedule = await (await apiFetch(originOn, `/follow-ups/${taskId}`, { cookie: chenCookie })).json();
  assert.ok(afterReschedule.attempts.some((a) => a.trigger === '行程变更已生效'), `Triggers: ${afterReschedule.attempts.map((a) => a.trigger).join(', ')}`);

  // Restore original past endDate so missing receipt check executes next, then upload real supplement
  db.prepare(`UPDATE demo_trips SET end_date = ?, version = version + 1 WHERE tenant_id = 'lanxu' AND actor_id = 'employee-chen' AND id = 'TRIP-002'`).run(String(originalEndRow.end_date));
  const recheck1 = await (await apiFetch(originOn, `/follow-ups/${taskId}/recheck`, {
    cookie: chenCookie,
    method: 'POST',
    key: 'recheck-after-reschedule',
    body: { expectedVersion: afterReschedule.task.version },
  })).json();
  assert.ok(recheck1.attempts.some((a) => a.reason === 'resolve_evidence' || a.reason === 'confirm_expense' || a.reason === 'preview' || a.reason === 'returned'));

  // Simulate upload / evidence_changed hook via real receipt upload endpoint (text supplement)
  const form = new FormData();
  form.append('files', new File(
    ['滴滴出行电子行程单\n行程日期: 2026-11-25\n金额: 140.00元\n行程: 机场-酒店'],
    'didi-itinerary-supplement.txt',
    { type: 'text/plain' },
  ));
  const uploadRes = await fetch(`${originOn}/api/trips/TRIP-002/attachments`, {
    method: 'POST',
    headers: { origin: originOn, cookie: chenCookie, 'idempotency-key': 'upload-supplement-001' },
    body: form,
    signal: AbortSignal.timeout(10_000),
  });
  assert.ok([200, 201].includes(uploadRes.status), `Upload status ${uploadRes.status}: ${await uploadRes.clone().text()}`);

  // Simulate a stale executor holding an old lease before server restart
  const staleClaim = repo.claimDueTasks(Date.now(), 1_000, 10, taskId)[0];
  assert.ok(staleClaim, 'Expected task claimable after evidence_changed');
  db.close();

  // 5. Real server restart on the SAME SQLite file
  await stop();
  stop = null;
  stop = await launchBuiltServer(originOn, env);

  // Re-login after restart (login tokens live in SQLite so cookie also remains valid, verify directly!)
  const afterRestartRes = await apiFetch(originOn, `/follow-ups/${taskId}`, { cookie: chenCookie });
  assert.equal(afterRestartRes.status, 200);
  const afterRestart = await afterRestartRes.json();
  assert.equal(afterRestart.task.id, taskId);

  // Wait briefly past the 1s lease and run manual recheck so stale lease is reclaimed
  await new Promise((r) => setTimeout(r, 1_200));
  const recheck2Res = await apiFetch(originOn, `/follow-ups/${taskId}/recheck`, {
    cookie: chenCookie,
    method: 'POST',
    key: 'recheck-after-restart',
    body: { expectedVersion: afterRestart.task.version },
  });
  assert.equal(recheck2Res.status, 200);
  const recheck2 = await recheck2Res.json();
  assert.ok(recheck2.attempts.some((a) => a.outcome === 'interrupted'), `Expected interrupted attempt after reclaim: ${recheck2.attempts.map((a) => a.outcome).join(', ')}`);

  // Stale old executor attempts to write back after restart -> MUST be rejected (0 rows changed)
  db = new DatabaseSync(dbPath);
  const repo2 = createConciergeRepository(db);
  const staleWrite = repo2.commitAttempt({
    claimed: staleClaim,
    nowMs: Date.now(),
    nextState: 'waiting_user',
    reason: 'resolve_evidence',
    factKey: 'stale-late-write',
    dueAt: staleDue,
    nextAt: Date.now() + 3_600_000,
  });
  assert.equal(staleWrite.outcome, 'rejected');
  assert.equal(staleWrite.changes, 0);

  // 6. Confirm only 1 active task row exists for TRIP-002
  const taskCount = db.prepare(`SELECT COUNT(*) AS cnt FROM concierge_tasks WHERE tenant_id = 'lanxu' AND actor_id = 'employee-chen' AND trip_id = 'TRIP-002'`).get();
  assert.equal(Number(taskCount.cnt), 1);

  // 7. Claim in-flight attempt, stop task while running -> revokes grant, rejects late write, preserves existing claim
  const claimBeforeStopRow = db.prepare(`SELECT id, status, version FROM demo_reimbursements
    WHERE tenant_id = 'lanxu' AND actor_id = 'employee-chen' AND trip_id = 'TRIP-002' LIMIT 1`).get();
  const inFlightBeforeStop = repo2.claimDueTasks(Date.now(), 30_000, 10, taskId)[0];
  assert.ok(inFlightBeforeStop, 'Expected active task claimable before stop');

  const stopRes = await apiFetch(originOn, `/follow-ups/${taskId}/stop`, {
    cookie: chenCookie,
    method: 'POST',
    key: 'stop-key-001',
    body: { expectedVersion: recheck2.task.version },
  });
  assert.equal(stopRes.status, 200);
  const stopped = await stopRes.json();
  assert.equal(stopped.task.state, 'cancelled');
  assert.equal(stopped.task.canStop, false);
  assert.equal(stopped.task.nextAt, null);
  assert.ok(stopped.attempts.every((a) => a.runId === null), 'Deterministic concierge attempts must invoke 0 Pi runs');

  // Late write from the executor that was running before stop MUST be rejected (0 rows changed)
  const lateAfterStop = repo2.commitAttempt({
    claimed: inFlightBeforeStop,
    nowMs: Date.now(),
    nextState: 'waiting_user',
    reason: 'resolve_evidence',
    factKey: 'late-after-stop',
    dueAt: staleDue,
    nextAt: Date.now() + 3_600_000,
  });
  assert.equal(lateAfterStop.outcome, 'rejected');
  assert.equal(lateAfterStop.changes, 0);

  // Stopped task must NOT be claimable again by scheduler
  assert.equal(repo2.claimDueTasks(Date.now() + 86_400_000, 30_000, 10, taskId).length, 0);

  const taskDbRow = db.prepare('SELECT end_reason, grant_ref FROM concierge_tasks WHERE id = ?').get(taskId);
  assert.equal(taskDbRow.end_reason, 'user_stopped');
  const grantDbRow = db.prepare('SELECT revoked_at FROM concierge_grants WHERE id = ?').get(taskDbRow.grant_ref);
  assert.ok(grantDbRow.revoked_at !== null);

  if (claimBeforeStopRow) {
    const claimAfterStopRow = db.prepare('SELECT status, version FROM demo_reimbursements WHERE id = ?').get(claimBeforeStopRow.id);
    assert.equal(claimAfterStopRow.status, claimBeforeStopRow.status);
    assert.equal(claimAfterStopRow.version, claimBeforeStopRow.version);
  }
  db.close();

  // Print readable Task -> Attempt -> Run trace
  console.log('\n=== V3.4–V3.5 E2E TASK → ATTEMPT → RUN TRACE ===');
  console.log(`Task: ${taskId} (trip=TRIP-002, finalState=${stopped.task.state}, endReason=${taskDbRow.end_reason})`);
  for (const a of stopped.attempts) {
    console.log(`  Attempt #${a.attemptNo} [epoch=${a.leaseEpoch}] trigger="${a.trigger}" outcome=${a.outcome} reason=${a.reason ?? '-'} owner="${a.nextOwnerLabel}" runId=${a.runId ?? 'none'} | ${a.summary}`);
  }
  console.log('=================================================\n');
});
