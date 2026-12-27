import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ReviewReason } from '@travelflow/shared/concierge';

/**
 * Schema aligned 1:1 with `demo-migrations/030-concierge-follow-ups.sql`.
 * Exported for isolated SQLite test fixtures so tests never drift from production DDL.
 */
export const ISOLATED_CONCIERGE_DDL = `
CREATE TABLE IF NOT EXISTS concierge_grants (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'return_review'),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS concierge_tasks (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'return_review'),
  state TEXT NOT NULL CHECK (state IN (
    'scheduled', 'running', 'waiting_user', 'waiting_event',
    'retry_scheduled', 'blocked', 'completed', 'cancelled'
  )),
  version INTEGER NOT NULL DEFAULT 1,
  grant_ref TEXT NOT NULL,
  grant_expires_at INTEGER NOT NULL,
  strategy_version TEXT NOT NULL,
  bound_case_id TEXT,
  due_at INTEGER,
  next_at INTEGER,
  dirty_seq INTEGER NOT NULL DEFAULT 0,
  handled_seq INTEGER NOT NULL DEFAULT 0,
  last_trigger TEXT NOT NULL DEFAULT 'created',
  lease_epoch INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER,
  attempt_no INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_fact_key TEXT,
  last_reason TEXT,
  end_reason TEXT CHECK (end_reason IN ('user_stopped', 'access_revoked', 'grant_expired', 'completed')),
  checked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_concierge_tasks_active_unique
  ON concierge_tasks (tenant_id, actor_id, trip_id, kind)
  WHERE state NOT IN ('completed', 'cancelled');

CREATE INDEX IF NOT EXISTS idx_concierge_tasks_due
  ON concierge_tasks (state, next_at, id);

CREATE INDEX IF NOT EXISTS idx_concierge_tasks_lease
  ON concierge_tasks (state, lease_until);

CREATE TABLE IF NOT EXISTS concierge_attempts (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  attempt_no INTEGER NOT NULL,
  lease_epoch INTEGER NOT NULL,
  captured_seq INTEGER NOT NULL,
  trigger TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  outcome TEXT NOT NULL CHECK (outcome IN (
    'started', 'committed', 'superseded', 'interrupted', 'failed', 'cancelled', 'revoked'
  )),
  reason TEXT,
  fact_key TEXT,
  run_id TEXT,
  revision INTEGER,
  UNIQUE (task_id, attempt_no)
) STRICT;

CREATE TABLE IF NOT EXISTS concierge_todos (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  fact_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  headline TEXT NOT NULL,
  summary TEXT NOT NULL,
  trip_version INTEGER,
  precheck_version TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (task_id, fact_key)
) STRICT;
`;

export type TaskState =
  | 'scheduled'
  | 'running'
  | 'waiting_user'
  | 'waiting_event'
  | 'retry_scheduled'
  | 'blocked'
  | 'completed'
  | 'cancelled';

export type TaskEndReason = 'user_stopped' | 'access_revoked' | 'grant_expired' | 'completed';

export interface ConciergeTaskRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  trip_id: string;
  kind: 'return_review';
  state: TaskState;
  version: number;
  grant_ref: string;
  grant_expires_at: number;
  strategy_version: string;
  bound_case_id: string | null;
  due_at: number | null;
  next_at: number | null;
  dirty_seq: number;
  handled_seq: number;
  last_trigger: string;
  lease_epoch: number;
  lease_until: number | null;
  attempt_no: number;
  consecutive_failures: number;
  last_fact_key: string | null;
  last_reason: ReviewReason | null;
  end_reason: TaskEndReason | null;
  checked_at: number | null;
  created_at: number;
  updated_at: number;
  ended_at: number | null;
}

export interface ConciergeAttemptRow {
  attempt_no: number;
  lease_epoch: number;
  captured_seq: number;
  trigger: string;
  started_at: number;
  finished_at: number | null;
  outcome: 'started' | 'committed' | 'superseded' | 'interrupted' | 'failed' | 'cancelled' | 'revoked';
  reason: string | null;
  fact_key: string | null;
  run_id: string | null;
  revision: number | null;
}

export interface ClaimedAttempt {
  attemptId: string;
  task: ConciergeTaskRow;
  leaseEpoch: number;
  attemptNo: number;
  capturedSeq: number;
  trigger: string;
}

function runTx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function createConciergeRepository(db: DatabaseSync) {
  function createGrantInTx(input: { tenantId: string; actorId: string; tripId: string; expiresAt: number; nowMs: number }): string {
    const id = randomUUID();
    db.prepare(`INSERT INTO concierge_grants (id, tenant_id, actor_id, trip_id, kind, expires_at, revoked_at, created_at)
      VALUES (?, ?, ?, ?, 'return_review', ?, NULL, ?)`).run(
      id, input.tenantId, input.actorId, input.tripId, input.expiresAt, input.nowMs,
    );
    return id;
  }

  function createOrGetTaskInTx(input: {
    tenantId: string;
    actorId: string;
    tripId: string;
    grantRef: string;
    grantExpiresAt: number;
    strategyVersion: string;
    dueAt: number;
    nowMs: number;
  }): { created: boolean; task: ConciergeTaskRow } {
    const existing = db.prepare(`SELECT * FROM concierge_tasks
      WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND kind = 'return_review'
        AND state NOT IN ('completed', 'cancelled')`).get(input.tenantId, input.actorId, input.tripId) as unknown as ConciergeTaskRow | undefined;
    if (existing) return { created: false, task: existing };
    const id = randomUUID();
    db.prepare(`INSERT INTO concierge_tasks (
      id, tenant_id, actor_id, trip_id, kind, state, version,
      grant_ref, grant_expires_at, strategy_version, due_at, next_at,
      dirty_seq, handled_seq, last_trigger, lease_epoch, attempt_no,
      consecutive_failures, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'return_review', 'scheduled', 1, ?, ?, ?, ?, ?, 0, 0, 'created', 0, 0, 0, ?, ?)`).run(
      id, input.tenantId, input.actorId, input.tripId,
      input.grantRef, input.grantExpiresAt, input.strategyVersion, input.dueAt, input.dueAt,
      input.nowMs, input.nowMs,
    );
    const created = db.prepare('SELECT * FROM concierge_tasks WHERE id = ?').get(id) as unknown as ConciergeTaskRow;
    return { created: true, task: created };
  }

  function markDirtyInTx(input: {
    tenantId: string;
    actorId: string;
    tripId: string;
    trigger: string;
    nowMs: number;
    newDueAt?: number | null;
  }): number {
    const res = db.prepare(`UPDATE concierge_tasks SET
      dirty_seq = dirty_seq + 1,
      last_trigger = ?,
      due_at = COALESCE(?, due_at),
      state = CASE WHEN state = 'running' THEN 'running' ELSE 'scheduled' END,
      next_at = CASE WHEN state = 'running' THEN next_at ELSE ? END,
      updated_at = ?
      WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND kind = 'return_review'
        AND state NOT IN ('completed', 'cancelled')`).run(
      input.trigger, input.newDueAt ?? null, input.nowMs, input.nowMs,
      input.tenantId, input.actorId, input.tripId,
    );
    return Number(res.changes);
  }

  function stopTaskInTx(
    taskId: string,
    tenantId: string,
    actorId: string,
    expectedVersion: number,
    nowMs: number,
  ): { ok: boolean; reason?: 'not_found' | 'version_conflict' | 'already_ended' } {
    const row = db.prepare('SELECT state, version, grant_ref FROM concierge_tasks WHERE id = ? AND tenant_id = ? AND actor_id = ?')
      .get(taskId, tenantId, actorId) as { state: TaskState; version: number; grant_ref: string } | undefined;
    if (!row) return { ok: false, reason: 'not_found' };
    if (row.state === 'completed' || row.state === 'cancelled') return { ok: false, reason: 'already_ended' };
    if (row.version !== expectedVersion) return { ok: false, reason: 'version_conflict' };
    db.prepare(`UPDATE concierge_attempts SET outcome = 'cancelled', finished_at = ?, reason = 'access_revoked'
      WHERE task_id = ? AND outcome = 'started'`).run(nowMs, taskId);
    db.prepare(`UPDATE concierge_grants SET revoked_at = ? WHERE id = ? AND tenant_id = ? AND actor_id = ? AND revoked_at IS NULL`)
      .run(nowMs, row.grant_ref, tenantId, actorId);
    db.prepare(`UPDATE concierge_tasks SET
      state = 'cancelled', version = version + 1,
      lease_epoch = lease_epoch + 1, lease_until = NULL, next_at = NULL,
      last_reason = 'access_revoked', end_reason = 'user_stopped',
      ended_at = ?, updated_at = ?
      WHERE id = ? AND version = ?`).run(nowMs, nowMs, taskId, expectedVersion);
    return { ok: true };
  }

  return {
    createGrantInTx,
    createOrGetTaskInTx,
    markDirtyInTx,
    stopTaskInTx,

    createGrant(input: { tenantId: string; actorId: string; tripId: string; expiresAt: number; nowMs: number }): string {
      return createGrantInTx(input);
    },

    checkGrant(grantRef: string, tenantId: string, actorId: string, tripId: string, nowMs: number): 'valid' | 'expired' | 'revoked' {
      const row = db.prepare(`SELECT expires_at, revoked_at FROM concierge_grants
        WHERE id = ? AND tenant_id = ? AND actor_id = ? AND trip_id = ?`).get(grantRef, tenantId, actorId, tripId) as
        { expires_at: number; revoked_at: number | null } | undefined;
      if (!row || row.revoked_at !== null) return 'revoked';
      if (row.expires_at <= nowMs) return 'expired';
      return 'valid';
    },

    isGrantValid(grantRef: string, tenantId: string, actorId: string, tripId: string, nowMs: number): boolean {
      const row = db.prepare(`SELECT expires_at, revoked_at FROM concierge_grants
        WHERE id = ? AND tenant_id = ? AND actor_id = ? AND trip_id = ?`).get(grantRef, tenantId, actorId, tripId) as
        { expires_at: number; revoked_at: number | null } | undefined;
      if (!row) return false;
      return row.revoked_at === null && row.expires_at > nowMs;
    },

    revokeGrant(grantRef: string, tenantId: string, actorId: string, nowMs: number): number {
      return runTx(db, () => {
        const res = db.prepare(`UPDATE concierge_grants SET revoked_at = ?
          WHERE id = ? AND tenant_id = ? AND actor_id = ? AND revoked_at IS NULL`).run(nowMs, grantRef, tenantId, actorId);
        const active = db.prepare(`SELECT id FROM concierge_tasks
          WHERE grant_ref = ? AND tenant_id = ? AND actor_id = ? AND state NOT IN ('completed', 'cancelled')`).all(
          grantRef, tenantId, actorId,
        ) as { id: string }[];
        for (const task of active) {
          db.prepare(`UPDATE concierge_attempts SET outcome = 'revoked', finished_at = ?, reason = 'access_revoked'
            WHERE task_id = ? AND outcome = 'started'`).run(nowMs, task.id);
          db.prepare(`UPDATE concierge_tasks SET state = 'cancelled', version = version + 1,
            lease_epoch = lease_epoch + 1, lease_until = NULL, next_at = NULL,
            last_reason = 'access_revoked', end_reason = 'access_revoked', ended_at = ?, updated_at = ?
            WHERE id = ?`).run(nowMs, nowMs, task.id);
        }
        return Number(res.changes);
      });
    },

    createOrGetTask(input: {
      tenantId: string;
      actorId: string;
      tripId: string;
      grantRef: string;
      grantExpiresAt: number;
      strategyVersion: string;
      dueAt: number;
      nowMs: number;
    }): { created: boolean; task: ConciergeTaskRow } {
      return runTx(db, () => createOrGetTaskInTx(input));
    },

    getTask(taskId: string, tenantId: string, actorId: string): ConciergeTaskRow | null {
      const row = db.prepare('SELECT * FROM concierge_tasks WHERE id = ? AND tenant_id = ? AND actor_id = ?')
        .get(taskId, tenantId, actorId) as unknown as ConciergeTaskRow | undefined;
      return row ?? null;
    },

    findActiveTaskForTrip(tenantId: string, actorId: string, tripId: string): ConciergeTaskRow | null {
      const row = db.prepare(`SELECT * FROM concierge_tasks
        WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND kind = 'return_review'
          AND state NOT IN ('completed', 'cancelled') LIMIT 1`)
        .get(tenantId, actorId, tripId) as unknown as ConciergeTaskRow | undefined;
      return row ?? null;
    },

    findLatestTaskForTrip(tenantId: string, actorId: string, tripId: string): ConciergeTaskRow | null {
      const row = db.prepare(`SELECT * FROM concierge_tasks
        WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND kind = 'return_review'
        ORDER BY (state NOT IN ('completed', 'cancelled')) DESC, updated_at DESC, rowid DESC LIMIT 1`)
        .get(tenantId, actorId, tripId) as unknown as ConciergeTaskRow | undefined;
      return row ?? null;
    },

    listActiveTasksForActor(tenantId: string, actorId: string): ConciergeTaskRow[] {
      return db.prepare(`SELECT * FROM concierge_tasks
        WHERE tenant_id = ? AND actor_id = ? AND state NOT IN ('completed', 'cancelled')
        ORDER BY updated_at DESC`).all(tenantId, actorId) as unknown as ConciergeTaskRow[];
    },

    listAttempts(taskId: string, tenantId: string, actorId: string): ConciergeAttemptRow[] {
      return db.prepare(`SELECT attempt_no, lease_epoch, captured_seq, trigger, started_at, finished_at, outcome, reason, fact_key, run_id, revision
        FROM concierge_attempts WHERE task_id = ? AND tenant_id = ? AND actor_id = ? ORDER BY attempt_no ASC`)
        .all(taskId, tenantId, actorId) as unknown as ConciergeAttemptRow[];
    },

    listTodos(tenantId: string, actorId: string, tripId: string) {
      return db.prepare(`SELECT id, task_id, fact_key, reason, headline, summary, trip_version, precheck_version, created_at
        FROM concierge_todos WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? ORDER BY created_at ASC`)
        .all(tenantId, actorId, tripId) as {
        id: string;
        task_id: string;
        fact_key: string;
        reason: string;
        headline: string;
        summary: string;
        trip_version: number | null;
        precheck_version: string | null;
        created_at: number;
      }[];
    },

    markDirty(input: {
      tenantId: string;
      actorId: string;
      tripId: string;
      trigger: string;
      nowMs: number;
      newDueAt?: number | null;
    }): number {
      return runTx(db, () => markDirtyInTx(input));
    },

    reclaimExpiredLeases(nowMs: number, maxFailures = 3): { taskId: string; attemptNo: number; nextState: TaskState }[] {
      return runTx(db, () => {
        const stale = db.prepare(`SELECT * FROM concierge_tasks
          WHERE state = 'running' AND lease_until IS NOT NULL AND lease_until <= ?`).all(nowMs) as unknown as ConciergeTaskRow[];
        const reclaimed: { taskId: string; attemptNo: number; nextState: TaskState }[] = [];
        for (const task of stale) {
          const failures = task.consecutive_failures + 1;
          const nextState: TaskState = failures >= maxFailures ? 'blocked' : 'retry_scheduled';
          const nextAt = nextState === 'blocked' ? null : nowMs + (failures === 1 ? 5_000 : failures === 2 ? 30_000 : 120_000);
          db.prepare(`UPDATE concierge_attempts SET outcome = 'interrupted', finished_at = ?, reason = 'unavailable'
            WHERE task_id = ? AND lease_epoch = ? AND outcome = 'started'`).run(nowMs, task.id, task.lease_epoch);
          const updated = db.prepare(`UPDATE concierge_tasks SET
            state = ?, lease_epoch = lease_epoch + 1, lease_until = NULL,
            consecutive_failures = ?, next_at = ?, last_trigger = 'lease_reclaimed',
            updated_at = ?, version = version + 1
            WHERE id = ? AND state = 'running' AND lease_epoch = ?`).run(
            nextState, failures, nextAt, nowMs, task.id, task.lease_epoch,
          );
          if (updated.changes) reclaimed.push({ taskId: task.id, attemptNo: task.attempt_no, nextState });
        }
        return reclaimed;
      });
    },

    claimDueTasks(nowMs: number, leaseMs = 30_000, limit = 10, onlyTaskId?: string): ClaimedAttempt[] {
      return runTx(db, () => {
        const candidates = onlyTaskId
          ? (db.prepare(`SELECT * FROM concierge_tasks
              WHERE id = ? AND state IN ('scheduled', 'waiting_user', 'waiting_event', 'retry_scheduled')`).all(onlyTaskId) as unknown as ConciergeTaskRow[])
          : (db.prepare(`SELECT * FROM concierge_tasks
              WHERE state IN ('scheduled', 'waiting_user', 'waiting_event', 'retry_scheduled')
                AND next_at IS NOT NULL AND next_at <= ?
              ORDER BY next_at ASC, id ASC LIMIT ?`).all(nowMs, limit) as unknown as ConciergeTaskRow[]);
        const claimed: ClaimedAttempt[] = [];
        for (const row of candidates) {
          const nextEpoch = row.lease_epoch + 1;
          const nextAttempt = row.attempt_no + 1;
          const trigger = row.dirty_seq > row.handled_seq ? row.last_trigger : 'due';
          const res = db.prepare(`UPDATE concierge_tasks SET
            state = 'running', lease_epoch = ?, lease_until = ?, attempt_no = ?, updated_at = ?
            WHERE id = ? AND state = ? AND lease_epoch = ?`).run(
            nextEpoch, nowMs + leaseMs, nextAttempt, nowMs,
            row.id, row.state, row.lease_epoch,
          );
          if (!res.changes) continue;
          const attemptId = randomUUID();
          db.prepare(`INSERT INTO concierge_attempts (
            id, task_id, tenant_id, actor_id, attempt_no, lease_epoch, captured_seq, trigger, started_at, outcome
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'started')`).run(
            attemptId, row.id, row.tenant_id, row.actor_id, nextAttempt, nextEpoch, row.dirty_seq, trigger, nowMs,
          );
          const task = db.prepare('SELECT * FROM concierge_tasks WHERE id = ?').get(row.id) as unknown as ConciergeTaskRow;
          claimed.push({ attemptId, task, leaseEpoch: nextEpoch, attemptNo: nextAttempt, capturedSeq: row.dirty_seq, trigger });
        }
        return claimed;
      });
    },

    commitAttempt(input: {
      claimed: ClaimedAttempt;
      nowMs: number;
      nextState: TaskState;
      reason: ReviewReason;
      endReason?: TaskEndReason | null;
      factKey: string;
      dueAt: number | null;
      nextAt: number | null;
      boundCaseId?: string | null;
      resetFailures?: boolean;
      versionChanged?: boolean;
      runId?: string | null;
      revision?: number | null;
      todo?: {
        reason: string;
        factKey: string;
        headline: string;
        summary: string;
        tripVersion: number;
        precheckVersion: string | null;
      } | null;
    }): { outcome: 'committed' | 'superseded' | 'rejected'; changes: number; todoInserted: boolean } {
      return runTx(db, () => {
        const current = db.prepare('SELECT state, lease_epoch, lease_until, dirty_seq FROM concierge_tasks WHERE id = ?')
          .get(input.claimed.task.id) as { state: TaskState; lease_epoch: number; lease_until: number | null; dirty_seq: number } | undefined;

        if (!current || current.state !== 'running' || current.lease_epoch !== input.claimed.leaseEpoch
          || current.lease_until === null || current.lease_until <= input.nowMs) {
          return { outcome: 'rejected', changes: 0, todoInserted: false };
        }

        if (current.dirty_seq !== input.claimed.capturedSeq || input.versionChanged) {
          db.prepare(`UPDATE concierge_attempts SET outcome = 'superseded', finished_at = ?, reason = ?, fact_key = ?, run_id = ?, revision = ?
            WHERE id = ? AND outcome = 'started'`).run(
            input.nowMs, input.reason, input.factKey, input.runId ?? null, input.revision ?? null, input.claimed.attemptId,
          );
          const res = db.prepare(`UPDATE concierge_tasks SET
            state = 'scheduled', lease_until = NULL, next_at = ?, updated_at = ?
            WHERE id = ? AND state = 'running' AND lease_epoch = ?`).run(
            input.nowMs, input.nowMs, input.claimed.task.id, input.claimed.leaseEpoch,
          );
          return { outcome: 'superseded', changes: Number(res.changes), todoInserted: false };
        }

        db.prepare(`UPDATE concierge_attempts SET outcome = 'committed', finished_at = ?, reason = ?, fact_key = ?, run_id = ?, revision = ?
          WHERE id = ? AND outcome = 'started'`).run(
          input.nowMs, input.reason, input.factKey, input.runId ?? null, input.revision ?? null, input.claimed.attemptId,
        );

        const terminal = input.nextState === 'completed' || input.nextState === 'cancelled';
        const resolvedEndReason = terminal ? (input.endReason ?? (input.nextState === 'completed' ? 'completed' : 'access_revoked')) : null;
        const res = db.prepare(`UPDATE concierge_tasks SET
          state = ?, version = version + 1, lease_until = NULL,
          handled_seq = ?, due_at = ?, next_at = ?,
          bound_case_id = COALESCE(?, bound_case_id),
          consecutive_failures = CASE WHEN ? THEN 0 ELSE consecutive_failures END,
          last_fact_key = ?, last_reason = ?, end_reason = ?, checked_at = ?,
          ended_at = ?, updated_at = ?
          WHERE id = ? AND state = 'running' AND lease_epoch = ?`).run(
          input.nextState, input.claimed.capturedSeq, input.dueAt, terminal ? null : input.nextAt,
          input.boundCaseId ?? null, input.resetFailures === false ? 0 : 1,
          input.factKey, input.reason, resolvedEndReason, input.nowMs,
          terminal ? input.nowMs : null, input.nowMs,
          input.claimed.task.id, input.claimed.leaseEpoch,
        );
        let todoInserted = false;
        if (res.changes && input.todo) {
          const todoRes = db.prepare(`INSERT OR IGNORE INTO concierge_todos (
            id, task_id, tenant_id, actor_id, trip_id, fact_key, reason, headline, summary, trip_version, precheck_version, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            randomUUID(), input.claimed.task.id, input.claimed.task.tenant_id, input.claimed.task.actor_id,
            input.claimed.task.trip_id, input.todo.factKey, input.todo.reason, input.todo.headline,
            input.todo.summary, input.todo.tripVersion, input.todo.precheckVersion, input.nowMs,
          );
          todoInserted = Number(todoRes.changes) > 0;
        }
        return { outcome: 'committed', changes: Number(res.changes), todoInserted };
      });
    },

    stopTask(taskId: string, tenantId: string, actorId: string, expectedVersion: number, nowMs: number) {
      return runTx(db, () => stopTaskInTx(taskId, tenantId, actorId, expectedVersion, nowMs));
    },
  };
}
export type ConciergeRepository = ReturnType<typeof createConciergeRepository>;
