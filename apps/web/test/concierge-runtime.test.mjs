import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createConciergeFixture, SH_TRIP_ID, TENANT, ACTOR, OTHER_ACTOR, OTHER_TENANT, shMs } from './concierge-fixture.mjs';

test('V3.2 isolated runtime: reschedule, crash/reclaim, supplement/revoke race, late commit, stop & timeline', async (t) => {
  const fx = createConciergeFixture('2026-12-18T10:00:00+08:00');
  t.after(() => fx.dispose());

  // 0. Active-task uniqueness + transactional rollback of dirty_seq.
  const firstEnable = fx.enableFollowUp();
  const secondEnable = fx.enableFollowUp();
  assert.equal(firstEnable.created, true);
  assert.equal(secondEnable.created, false);
  assert.equal(secondEnable.task.id, firstEnable.task.id);
  const taskId = firstEnable.task.id;

  // Verify rolled-back business transaction leaves dirty_seq unchanged.
  const seqBeforeRollback = fx.repo.getTask(taskId, TENANT, ACTOR).dirty_seq;
  fx.db.exec('BEGIN IMMEDIATE');
  fx.repo.markDirtyInTx({ tenantId: TENANT, actorId: ACTOR, tripId: SH_TRIP_ID, trigger: 'rolled_back', nowMs: fx.nowMs });
  fx.db.exec('ROLLBACK');
  assert.equal(fx.repo.getTask(taskId, TENANT, ACTOR).dirty_seq, seqBeforeRollback);

  // Verify cross-actor / cross-tenant isolation.
  assert.equal(fx.repo.getTask(taskId, TENANT, OTHER_ACTOR), null);
  assert.equal(fx.repo.getTask(taskId, OTHER_TENANT, ACTOR), null);

  // 1. Failing counterexample: trip rescheduled 12/20 -> 12/23; stale 12/21 09:00 wake must NOT emit a missing-receipt todo.
  fx.setTime('2026-12-20T08:00:00+08:00');
  fx.rescheduleTrip('2026-12-23', { bumpDirty: false }); // simulate stale task.next_at still pointing at 2026-12-21 09:00
  fx.setTime('2026-12-21T09:00:00+08:00');
  const staleWake = await fx.tick();
  assert.equal(staleWake.modelCalls, 0);
  assert.equal(staleWake.entries.length, 1);
  assert.equal(staleWake.entries[0].reason, 'before_due');
  assert.equal(staleWake.entries[0].state, 'scheduled');
  assert.equal(staleWake.entries[0].todoEmitted, false);
  assert.equal(staleWake.entries[0].nextAt, '2026-12-24T09:00:00+08:00');
  assert.equal(fx.repo.listTodos(TENANT, ACTOR, SH_TRIP_ID).length, 0);

  // 2. Claim succeeds at 12/24 09:00, then process dies (DB close + reopen). After lease expiry, reclaim marks old Attempt interrupted.
  fx.setTime('2026-12-24T09:00:00+08:00');
  const crashedClaim = fx.repo.claimDueTasks(fx.nowMs, 30_000, 10)[0];
  assert.ok(crashedClaim);
  fx.reopen();
  fx.advanceMs(31_000); // past 30s lease
  const recovered = await fx.tick();
  assert.equal(recovered.reclaimed.length, 1);
  assert.equal(recovered.reclaimed[0].attemptNo, crashedClaim.attemptNo);
  assert.equal(recovered.reclaimed[0].nextState, 'retry_scheduled');
  // Late commit from the crashed executor with old leaseEpoch must affect 0 rows.
  const lateAfterReclaim = fx.repo.commitAttempt({
    claimed: crashedClaim,
    nowMs: fx.nowMs,
    nextState: 'waiting_user',
    reason: 'resolve_evidence',
    factKey: 'stale-fact',
    dueAt: shMs('2026-12-24T09:00:00+08:00'),
    nextAt: shMs('2026-12-24T15:00:00+08:00'),
  });
  assert.equal(lateAfterReclaim.outcome, 'rejected');
  assert.equal(lateAfterReclaim.changes, 0);
  fx.recordTimelineEvent({
    task: taskId.slice(0, 8), attempt: crashedClaim.attemptNo, epoch: crashedClaim.leaseEpoch,
    trigger: 'late_commit', tripVer: '-', precheckVer: '-', outcome: 'rejected',
    state: 'unchanged', reason: 'stale_lease', nextAt: '-', todo: 'none',
  });

  // Advance past retry backoff (5s) -> fresh Attempt reads real taxi invoice E1 (8650 fen) missing itinerary_sheet.
  fx.advanceMs(6_000);
  const missingTick = await fx.tick();
  assert.equal(missingTick.entries.length, 1);
  assert.equal(missingTick.entries[0].state, 'waiting_user');
  assert.equal(missingTick.entries[0].reason, 'resolve_evidence');
  assert.equal(missingTick.entries[0].todoEmitted, true);
  assert.equal(fx.repo.listTodos(TENANT, ACTOR, SH_TRIP_ID).length, 1);

  // 4. Write succeeded + DB close/reopen (lost notification): result survives, re-check does NOT duplicate todo.
  fx.reopen();
  assert.equal(fx.repo.getTask(taskId, TENANT, ACTOR).state, 'waiting_user');
  assert.equal(fx.repo.listTodos(TENANT, ACTOR, SH_TRIP_ID).length, 1);
  fx.advanceMs(6 * 3_600_000 + 1_000); // fallback check fires with unchanged facts
  const repeatTick = await fx.tick();
  assert.equal(repeatTick.entries.length, 1);
  assert.equal(repeatTick.entries[0].todoEmitted, false);
  assert.equal(fx.repo.listTodos(TENANT, ACTOR, SH_TRIP_ID).length, 1);

  // 3a. Pause after read, upload itinerary_sheet before commit -> stale missing-sheet attempt is superseded.
  fx.repo.markDirty({ tenantId: TENANT, actorId: ACTOR, tripId: SH_TRIP_ID, trigger: 'manual_recheck', nowMs: fx.nowMs });
  const supersededTick = await fx.tick({
    beforeCommit: () => {
      // Simulate employee uploading the missing itinerary sheet while the old Attempt is in flight.
      fx.uploadItinerarySheet({ serviceDate: '2026-12-20', bumpDirty: true });
    },
  });
  assert.equal(supersededTick.entries[0].outcome, 'superseded');
  assert.equal(supersededTick.entries[0].todoEmitted, false);

  // Next tick reads the new evidence pair (invoice + itinerary_sheet) -> advances from resolve_evidence to confirm_expense!
  const pairedTick = await fx.tick();
  assert.equal(pairedTick.entries[0].outcome, 'committed');
  assert.equal(pairedTick.entries[0].reason, 'confirm_expense');
  assert.equal(pairedTick.entries[0].state, 'waiting_user');

  // Verify attempt history includes interrupted, superseded, and committed.
  const outcomes = fx.repo.listAttempts(taskId, TENANT, ACTOR).map((a) => a.outcome);
  assert.ok(outcomes.includes('interrupted'));
  assert.ok(outcomes.includes('superseded'));
  assert.ok(outcomes.includes('committed'));

  // Print concise synthetic timeline for verification evidence.
  console.log('\n--- V3.2 SYNTHETIC TIMELINE ---\n' + fx.formatTimeline() + '\n-------------------------------');
});

test('V3.2 isolated runtime: revoke after read leaks no details & user stop preserves pending approval', async (t) => {
  // 3b. Grant revoked between read and commit -> task cancelled/access_revoked, zero expense todos written.
  const fxRevoke = createConciergeFixture('2026-12-24T09:00:00+08:00');
  t.after(() => fxRevoke.dispose());
  const { grantRef, task } = fxRevoke.enableFollowUp();
  const revokedTick = await fxRevoke.tick({
    beforeCommit: () => {
      fxRevoke.repo.revokeGrant(grantRef, TENANT, ACTOR, fxRevoke.nowMs);
    },
  });
  assert.equal(revokedTick.entries[0].outcome, 'rejected');
  assert.equal(revokedTick.entries[0].todoEmitted, false);
  assert.equal(fxRevoke.repo.listTodos(TENANT, ACTOR, SH_TRIP_ID).length, 0);
  const cancelledTask = fxRevoke.repo.getTask(task.id, TENANT, ACTOR);
  assert.equal(cancelledTask.state, 'cancelled');
  assert.equal(cancelledTask.end_reason, 'access_revoked');

  // 5. User stops follow-up while an Attempt is in flight AND a trip approval is pending:
  // old Attempt commit affects 0 rows, task ends with end_reason='user_stopped', original approval stays 'pending'.
  const fxStop = createConciergeFixture('2026-12-24T09:00:00+08:00');
  t.after(() => fxStop.dispose());
  const { task: stopTaskRow } = fxStop.enableFollowUp();
  const approvalId = fxStop.createPendingTripApproval();
  const inFlight = fxStop.repo.claimDueTasks(fxStop.nowMs, 30_000, 10)[0];
  assert.ok(inFlight);
  const stopped = fxStop.repo.stopTask(stopTaskRow.id, TENANT, ACTOR, inFlight.task.version, fxStop.nowMs + 100);
  assert.equal(stopped.ok, true);
  const staleStopCommit = fxStop.repo.commitAttempt({
    claimed: inFlight,
    nowMs: fxStop.nowMs + 200,
    nextState: 'waiting_user',
    reason: 'resolve_evidence',
    factKey: 'after-stop',
    dueAt: shMs('2026-12-24T09:00:00+08:00'),
    nextAt: shMs('2026-12-24T15:00:00+08:00'),
  });
  assert.equal(staleStopCommit.outcome, 'rejected');
  assert.equal(staleStopCommit.changes, 0);
  assert.equal(fxStop.repo.getTask(stopTaskRow.id, TENANT, ACTOR).end_reason, 'user_stopped');
  const approvalRow = fxStop.db.prepare('SELECT status FROM demo_trip_actions WHERE id = ?').get(approvalId);
  assert.equal(approvalRow.status, 'pending');
});
