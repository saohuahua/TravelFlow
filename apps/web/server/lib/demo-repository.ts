import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppEventSchema, RunSnapshotSchema, type AppEvent, type DemoTrip, type RunReference,
  type RunSnapshot, type SessionDetail, type SessionSummary } from '@travelflow/shared/protocol';
import { reduceRun } from '@travelflow/shared/run-state';
import type { Scope } from './demo-identity';
import { fail } from './demo-http';
import { transaction } from './sqlite';

const sessionColumns = `s.id, s.kind, s.title, s.branch_id AS branchId, s.trip_id AS tripId, s.head_id AS headId, s.latest_run_id AS latestRunId`;
const tripColumns = `id, title, from_city AS fromCity, to_city AS toCity, start_date AS startDate, end_date AS endDate,
  estimated_fen AS estimatedFen, budget_fen AS budgetFen, 'in_progress' AS status`;
const now = () => new Date().toISOString();
const owner = (scope: Scope) => [scope.tenantId, scope.actorId] as const;
const historyDays = 7 * 24 * 60 * 60 * 1_000;

export function listTrips(db: DatabaseSync, scope: Scope) {
  return db.prepare(`SELECT ${tripColumns} FROM demo_trips WHERE tenant_id = ? AND actor_id = ? ORDER BY start_date DESC`)
    .all(...owner(scope)) as unknown as DemoTrip[];
}

export function tripDetail(db: DatabaseSync, scope: Scope, id: string) {
  const trip = db.prepare(`SELECT ${tripColumns} FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?`)
    .get(...owner(scope), id);
  if (!trip) fail(404, 'TRIP_NOT_FOUND', '未找到该行程');
  return trip as unknown as DemoTrip;
}

export function listSessions(db: DatabaseSync, scope: Scope, kind: SessionSummary['kind']) {
  return db.prepare(`SELECT ${sessionColumns}, r.status AS latestStatus, s.updated_at AS updatedAt
    FROM demo_sessions s LEFT JOIN demo_runs r ON r.id = s.latest_run_id
    WHERE s.tenant_id = ? AND s.actor_id = ? AND s.kind = ? ORDER BY s.updated_at DESC, s.id DESC`)
    .all(...owner(scope), kind) as unknown as SessionSummary[];
}

export function listAllSessions(db: DatabaseSync, scope: Scope, limit = 6) {
  return db.prepare(`SELECT ${sessionColumns}, r.status AS latestStatus, s.updated_at AS updatedAt
    FROM demo_sessions s LEFT JOIN demo_runs r ON r.id = s.latest_run_id
    WHERE s.tenant_id = ? AND s.actor_id = ? ORDER BY s.updated_at DESC, s.id DESC LIMIT ?`)
    .all(...owner(scope), limit) as unknown as SessionSummary[];
}

export function readSession(db: DatabaseSync, scope: Scope, id: string) {
  const row = db.prepare(`SELECT ${sessionColumns} FROM demo_sessions s WHERE s.tenant_id = ? AND s.actor_id = ? AND s.id = ?`)
    .get(...owner(scope), id);
  if (!row) fail(404, 'SESSION_NOT_FOUND', '未找到该会话');
  return row as unknown as SessionSummary;
}

export function readSessionDetail(db: DatabaseSync, scope: Scope, id: string): SessionDetail {
  const session = readSession(db, scope, id);
  const recent = db.prepare(`SELECT r.snapshot_json FROM demo_runs r JOIN demo_sessions s ON s.id = r.session_id
    AND s.branch_id = r.branch_id WHERE s.tenant_id = ? AND s.actor_id = ? AND s.kind = ? AND s.id = ?
    AND r.status <> 'running' ORDER BY r.rowid DESC LIMIT 12`).all(...owner(scope), session.kind, id);
  if (session.kind === 'policy') {
    const policyHistory = recent.toReversed().map((row) => {
      const { runId, messages, blocks } = RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json)));
      return { runId, messages, blocks };
    });
    return { ...session, policyHistory };
  }
  const travelHistory = recent.toReversed().map((row) => {
    const { runId, messages, blocks, status, mode, revision, errorCode } = RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json)));
    return { runId, messages, blocks, status, mode, revision, ...(errorCode ? { errorCode } : {}) };
  });
  return { ...session, travelHistory };
}

export function writeOnce<T>(db: DatabaseSync, scope: Scope, command: string, key: string, body: unknown, run: () => T) {
  const fingerprint = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return transaction(db, () => {
    const binding = [...owner(scope), command, key] as const;
    const found = db.prepare(`SELECT request_hash, response_json FROM demo_receipts
      WHERE tenant_id = ? AND actor_id = ? AND command = ? AND request_key = ?`).get(...binding);
    if (found) {
      if (found.request_hash !== fingerprint) fail(409, 'REQUEST_KEY_CONFLICT', '提交标识已绑定另一项操作');
      return { value: JSON.parse(String(found.response_json)) as T, created: false };
    }
    const value = run();
    db.prepare('INSERT INTO demo_receipts VALUES (?, ?, ?, ?, ?, ?)').run(...binding, fingerprint, JSON.stringify(value));
    return { value, created: true };
  });
}

export function insertSession(db: DatabaseSync, scope: Scope, kind: SessionSummary['kind'], tripId?: string): SessionSummary {
  if (kind === 'policy' && tripId) fail(422, 'INVALID_INPUT', '制度会话无需关联行程');
  if (tripId) tripDetail(db, scope, tripId);
  const session = { id: randomUUID(), kind, title: kind === 'travel' ? '新差旅会话' : '新制度会话',
    branchId: randomUUID(), tripId: tripId ?? null, headId: null, latestRunId: null };
  db.prepare(`INSERT INTO demo_sessions (id, tenant_id, actor_id, kind, title, branch_id, trip_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(session.id, ...owner(scope), kind, session.title, session.branchId, session.tripId, now());
  return session;
}

export function readRun(db: DatabaseSync, scope: Scope, runId: string) {
  const row = db.prepare(`SELECT r.snapshot_json, r.updated_at FROM demo_runs r JOIN demo_sessions s
    ON s.id = r.session_id AND s.branch_id = r.branch_id WHERE s.tenant_id = ? AND s.actor_id = ? AND r.id = ?`)
    .get(...owner(scope), runId);
  if (!row) fail(404, 'RUN_NOT_FOUND', '未找到该运行');
  return { snapshot: RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json))), updatedAt: String(row.updated_at) };
}

export function recentPolicyRuns(db: DatabaseSync, scope: Scope, sessionId: string, currentRunId: string) {
  return db.prepare(`SELECT r.snapshot_json FROM demo_runs r JOIN demo_sessions s
    ON s.id = r.session_id AND s.branch_id = r.branch_id WHERE s.tenant_id = ? AND s.actor_id = ?
    AND s.kind = 'policy' AND s.id = ? AND r.id <> ? ORDER BY r.rowid DESC LIMIT 2`)
    .all(...owner(scope), sessionId, currentRunId).map((row) => RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json))));
}

export type EventBody<T extends AppEvent = AppEvent> = T extends AppEvent ? Pick<T, 'type' | 'payload'> : never;

// Called inside a short transaction. The snapshot and the event row advance together.
function append(db: DatabaseSync, state: RunSnapshot, bodies: EventBody[]) {
  let snapshot = state;
  let updatedAt = now();
  for (const body of bodies) {
    updatedAt = now();
    const { runId, sessionId, branchId, revision, lastSeq } = snapshot;
    const event = AppEventSchema.parse({
      ...body, schemaVersion: 1, runId, sessionId, branchId, revision, seq: lastSeq + 1, at: updatedAt,
    });
    const updated = reduceRun(snapshot, event);
    if (!updated) throw new Error('Invalid stored Run transition');
    db.prepare('INSERT INTO demo_run_events VALUES (?, ?, ?)').run(runId, event.seq, JSON.stringify(event));
    snapshot = updated;
  }
  const update = db.prepare(`UPDATE demo_runs SET status = ?, revision = ?, last_seq = ?, snapshot_json = ?, updated_at = ?
    WHERE id = ? AND last_seq = ?`).run(snapshot.status, snapshot.revision, snapshot.lastSeq, JSON.stringify(snapshot), updatedAt,
    state.runId, state.lastSeq);
  if (update.changes !== 1) throw new Error('Concurrent Run event update');
  return snapshot;
}

export function insertRun(db: DatabaseSync, scope: Scope, input: {
  sessionId: string; branchId: string; expectedHeadId: string | null; input: string; kind?: SessionSummary['kind'];
}, options: { mode?: RunSnapshot['mode']; policySnapshotId?: string } = {}): RunReference {
  const session = readSession(db, scope, input.sessionId);
  if (session.branchId !== input.branchId || session.kind !== (input.kind ?? 'travel')) fail(404, 'BRANCH_NOT_FOUND', '未找到该会话分支');
  if (session.headId !== input.expectedHeadId) fail(409, 'HEAD_CHANGED', '会话已经更新，请刷新后重试');
  const active = db.prepare(`SELECT 1 FROM demo_runs WHERE branch_id = ? AND status IN ('running', 'waiting_approval')`)
    .get(input.branchId);
  if (active) fail(409, 'RUN_ACTIVE', '该会话已有任务在运行');
  const runId = randomUUID();
  const messageId = randomUUID();
  const state: RunSnapshot = {
    runId, sessionId: session.id, branchId: session.branchId, revision: 1, mode: options.mode ?? 'mock', status: 'running', lastSeq: 0,
    ...(options.policySnapshotId ? { policySnapshotId: options.policySnapshotId } : {}),
    messages: [{ id: messageId, role: 'user', text: input.input, complete: true }], blocks: [], approvals: [],
  };
  const at = now();
  db.prepare('INSERT INTO demo_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(runId, session.id, session.branchId, state.status, state.revision, 0, JSON.stringify(state), at, at);
  db.prepare(`UPDATE demo_sessions SET head_id = ?, latest_run_id = ?, title = ?, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ?`).run(messageId, runId,
    session.headId ? session.title : Array.from(input.input).slice(0, 28).join(''), at, session.id, ...owner(scope));
  append(db, state, [{ type: 'run.started', payload: { mode: state.mode } }]);
  return { runId, snapshotUrl: `/api/runs/${runId}/snapshot`, eventsUrl: `/api/runs/${runId}/events` };
}

export function advanceRun(db: DatabaseSync, scope: Scope, runId: string, bodies: EventBody[],
  options: { expectedRevision?: number; save?: () => void } = {}) {
  return transaction(db, () => {
    const { snapshot } = readRun(db, scope, runId);
    if (snapshot.status !== 'running' || (options.expectedRevision !== undefined && snapshot.revision !== options.expectedRevision)) return false;
    options.save?.();
    const next = append(db, snapshot, bodies);
    const lastMessage = next.messages.at(-1);
    if (next.status === 'succeeded' && lastMessage?.complete && lastMessage.role === 'assistant') {
      db.prepare('UPDATE demo_sessions SET head_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND actor_id = ?')
        .run(lastMessage.id, now(), next.sessionId, ...owner(scope));
    }
    return true;
  });
}

export function restoreRuns(db: DatabaseSync) {
  const interrupted = db.prepare("SELECT snapshot_json FROM demo_runs WHERE status = 'running'").all();
  for (const row of interrupted) transaction(db, () => append(db, RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json))),
    [{ type: 'run.status', payload: { status: 'interrupted', errorCode: 'SERVER_RESTART' } }]));
  db.prepare(`DELETE FROM demo_run_events WHERE run_id IN (SELECT id FROM demo_runs
    WHERE status NOT IN ('running', 'waiting_approval') AND updated_at <= ?)`).run(new Date(Date.now() - historyDays).toISOString());
}

export function readRunEvents(db: DatabaseSync, scope: Scope, runId: string, after: number) {
  const { snapshot, updatedAt } = readRun(db, scope, runId);
  const terminal = snapshot.status !== 'running' && snapshot.status !== 'waiting_approval';
  if (after > snapshot.lastSeq || (after < snapshot.lastSeq && terminal && Date.now() - Date.parse(updatedAt) >= historyDays)) return null;
  const rows = db.prepare('SELECT seq, event_json FROM demo_run_events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT 64')
    .all(runId, after);
  if ((after < snapshot.lastSeq && !rows.length) || rows.some((row, index) => row.seq !== after + index + 1)) return null;
  return { rows, terminal, lastSeq: snapshot.lastSeq };
}
