import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AppEventSchema, RunSnapshotSchema, type SessionDisplaySchema, type AppEvent, type DemoTrip, type RunReference,
  type RunSnapshot, type SessionBranch, type SessionDetail, type SessionSummary, type TravelTurn } from '@travelflow/shared/protocol';
import { reduceRun } from '@travelflow/shared/run-state';
import type { Scope } from './demo-identity';
import { fail } from './demo-http';
import { transaction } from './sqlite';

const sessionColumns = `COALESCE(s.root_session_id, s.id) AS id, s.kind,
  COALESCE((SELECT custom_title FROM demo_session_display d WHERE d.session_id = COALESCE(s.root_session_id,s.id)),
    CASE s.kind WHEN 'travel' THEN CASE WHEN s.trip_id IS NULL THEN '差旅会话' ELSE '行程咨询' END ELSE '制度问答' END) title,
  s.branch_id AS branchId, s.trip_id AS tripId, s.head_id AS headId, s.latest_run_id AS latestRunId,
  COALESCE((SELECT version FROM demo_session_display d WHERE d.session_id = COALESCE(s.root_session_id,s.id)),0) AS displayVersion,
  EXISTS (SELECT 1 FROM demo_session_display d WHERE d.session_id = COALESCE(s.root_session_id,s.id) AND d.pinned_at IS NOT NULL) AS pinned`;
const tripColumns = `id, title, from_city AS fromCity, to_city AS toCity, start_date AS startDate, end_date AS endDate,
  estimated_fen AS estimatedFen, budget_fen AS budgetFen, 'in_progress' AS status`;
const now = () => new Date().toISOString();
const owner = (scope: Scope) => [scope.tenantId, scope.actorId] as const;
const historyDays = 7 * 24 * 60 * 60 * 1_000;

export function listTrips(db: DatabaseSync, scope: Scope) {
  return db.prepare(`SELECT ${tripColumns} FROM demo_trips WHERE tenant_id = ? AND actor_id = ? ORDER BY start_date DESC`)
    .all(...owner(scope)) as unknown as DemoTrip[];
}

export function listTripsSummary(db: DatabaseSync, scope: Scope): DemoTrip[] {
  return db.prepare(`SELECT t.id, t.title, t.from_city AS fromCity, t.to_city AS toCity, t.start_date AS startDate, t.end_date AS endDate,
    t.estimated_fen AS estimatedFen, t.budget_fen AS budgetFen, 'in_progress' AS status,
    (SELECT r.status FROM demo_reimbursements r WHERE r.tenant_id = t.tenant_id AND r.actor_id = t.actor_id AND r.trip_id = t.id
      ORDER BY (r.status <> 'approved') DESC, r.rowid DESC LIMIT 1) AS claimStatus,
    (SELECT c.status FROM demo_trip_change_requests c JOIN demo_trip_actions a ON a.id = c.submitted_action_id
      WHERE c.tenant_id = t.tenant_id AND c.trip_id = t.id AND a.actor_id = t.actor_id AND c.status = 'pending' LIMIT 1) AS pendingChangeStatus,
    (SELECT ref.project_id FROM demo_trip_budget_refs ref WHERE ref.tenant_id = t.tenant_id AND ref.trip_id = t.id LIMIT 1) AS projectId
    FROM demo_trips t WHERE t.tenant_id = ? AND t.actor_id = ? ORDER BY t.start_date DESC, t.id`)
    .all(...owner(scope)) as unknown as DemoTrip[];
}

export function tripDetail(db: DatabaseSync, scope: Scope, id: string) {
  const trip = db.prepare(`SELECT ${tripColumns} FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?`)
    .get(...owner(scope), id);
  if (!trip) fail(404, 'TRIP_NOT_FOUND', '未找到该行程');
  return trip as unknown as DemoTrip;
}

type SessionListOptions = {
  cursor?: string; limit?: number; search?: string; pinnedOnly?: boolean;
};
export function listSessions(db: DatabaseSync, scope: Scope, kind: SessionSummary['kind']): SessionSummary[];
export function listSessions(db: DatabaseSync, scope: Scope, kind: SessionSummary['kind'], options: SessionListOptions):
  { sessions: SessionSummary[]; nextCursor: string | null };
export function listSessions(db: DatabaseSync, scope: Scope, kind: SessionSummary['kind'], options?: SessionListOptions) {
  const rows = db.prepare(`SELECT ${sessionColumns}, r.status AS latestStatus,
      COALESCE((SELECT max(b.updated_at) FROM demo_sessions b WHERE b.root_session_id=s.id AND b.tenant_id=s.tenant_id AND b.actor_id=s.actor_id AND b.updated_at>s.updated_at),s.updated_at) AS updatedAt
    FROM demo_sessions s LEFT JOIN demo_runs r ON r.id = s.latest_run_id
    LEFT JOIN demo_session_display d ON d.session_id = s.id
    WHERE s.tenant_id = ? AND s.actor_id = ? AND s.kind = ? AND s.root_session_id IS NULL
      AND (? = 0 OR d.pinned_at IS NOT NULL)
      AND (? IS NULL OR instr(lower(COALESCE(d.custom_title,'')),lower(?)) > 0 OR EXISTS (
        SELECT 1 FROM demo_sessions b JOIN demo_runs hit ON hit.session_id=b.id AND hit.branch_id=b.branch_id,
          json_each(hit.snapshot_json,'$.messages') m
        WHERE b.tenant_id=s.tenant_id AND b.actor_id=s.actor_id AND b.kind=s.kind AND COALESCE(b.root_session_id,b.id)=s.id
          AND json_extract(m.value,'$.role')='user' AND instr(lower(json_extract(m.value,'$.text')),lower(?))>0))
    ORDER BY pinned DESC, updatedAt DESC, s.id DESC`)
    .all(...owner(scope), kind, options?.pinnedOnly ? 1 : 0, options?.search ?? null, options?.search ?? null, options?.search ?? null)
    .map((row) => ({ ...row, pinned: Boolean(row.pinned) })) as unknown as SessionSummary[];
  if (!options) return rows;
  const cursorOf = (row: SessionSummary) => JSON.stringify([row.pinned, row.updatedAt, row.id]);
  const offset = options.cursor ? rows.findIndex((row) => cursorOf(row) === options.cursor) + 1 : 0;
  if (options.cursor && !offset) fail(409, 'HISTORY_CHANGED', '会话列表已更新，请重新加载');
  const sessions = rows.slice(offset, offset + (options.limit ?? 24));
  return { sessions, nextCursor: offset + sessions.length < rows.length && sessions.length ? cursorOf(sessions.at(-1)!) : null };
}

export function updateSessionDisplay(db: DatabaseSync, scope: Scope, sessionId: string, body: typeof SessionDisplaySchema['_output']) {
  return transaction(db, () => {
    const root = readSessionBranch(db, scope, sessionId);
    const current = db.prepare('SELECT custom_title, pinned_at, version FROM demo_session_display WHERE session_id = ?').get(root.id);
    if (Number(current?.version ?? 0) !== body.expectedVersion) fail(409, 'HISTORY_CHANGED', '会话显示设置已更新');
    const title = body.title ?? current?.custom_title ?? null;
    const pinned = body.pinned === undefined ? current?.pinned_at ?? null : body.pinned ? now() : null;
    db.prepare(`INSERT INTO demo_session_display VALUES (?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET custom_title=excluded.custom_title,pinned_at=excluded.pinned_at,version=excluded.version`)
      .run(root.id, title, pinned, body.expectedVersion + 1);
    return { ...readSession(db, scope, root.id), pinned: Boolean(pinned) };
  });
}

export function listAllSessions(db: DatabaseSync, scope: Scope, limit = 6) {
  return db.prepare(`SELECT ${sessionColumns}, r.status AS latestStatus, s.updated_at AS updatedAt
    FROM demo_sessions s LEFT JOIN demo_runs r ON r.id = s.latest_run_id
    WHERE s.tenant_id = ? AND s.actor_id = ? AND s.root_session_id IS NULL ORDER BY s.updated_at DESC, s.id DESC LIMIT ?`)
    .all(...owner(scope), limit) as unknown as SessionSummary[];
}

export function readSessionBranch(db: DatabaseSync, scope: Scope, id: string, branchId?: string) {
  const row = db.prepare(`SELECT ${sessionColumns}, s.id AS rowId FROM demo_sessions s
    WHERE s.tenant_id = ? AND s.actor_id = ? AND COALESCE(s.root_session_id, s.id) = ?
      AND ((? IS NULL AND s.root_session_id IS NULL) OR s.branch_id = ?)`)
    .get(...owner(scope), id, branchId ?? null, branchId ?? null);
  if (!row) fail(404, 'SESSION_NOT_FOUND', '未找到该会话');
  return row as unknown as SessionSummary & { rowId: string };
}

export function readSession(db: DatabaseSync, scope: Scope, id: string, branchId?: string) {
  const { rowId: _rowId, ...session } = readSessionBranch(db, scope, id, branchId);
  return session;
}

const branchLineage = `WITH RECURSIVE lineage(row_id, before_rowid) AS (
    VALUES (?, NULL)
    UNION ALL
    SELECT parent.id, r.rowid FROM lineage l JOIN demo_sessions s ON s.id = l.row_id
    JOIN demo_sessions parent ON parent.branch_id = s.parent_branch_id
    JOIN demo_session_checkpoints cp ON cp.node_id = s.fork_node_id AND cp.session_row_id = parent.id
    JOIN demo_runs r ON r.id = cp.run_id AND r.session_id = parent.id
  )`;

export function branchHistory(db: DatabaseSync, scope: Scope, sessionRowId: string, limit: number, beforeRunId?: string) {
  return db.prepare(`${branchLineage} SELECT r.snapshot_json FROM lineage l JOIN demo_runs r ON r.session_id = l.row_id
  JOIN demo_sessions s ON s.id = l.row_id WHERE s.tenant_id = ? AND s.actor_id = ?
    AND (l.before_rowid IS NULL OR r.rowid < l.before_rowid) AND r.status <> 'running'
    AND (? IS NULL OR r.rowid < (SELECT rowid FROM demo_runs WHERE id = ?))
  ORDER BY r.rowid DESC LIMIT ?`).all(sessionRowId, ...owner(scope), beforeRunId ?? null, beforeRunId ?? null, limit)
    .map(({ snapshot_json }) => RunSnapshotSchema.parse(JSON.parse(String(snapshot_json))));
}

export function consultationSource(db: DatabaseSync, scope: Scope, session: SessionSummary) {
  const link = db.prepare(`SELECT l.source_branch_id, l.source_run_id, l.source_revision, cp.snapshot_json
    FROM demo_consultation_links l JOIN demo_sessions child ON child.branch_id = l.child_branch_id
    JOIN demo_session_checkpoints cp ON cp.node_id = child.fork_node_id
    WHERE l.child_branch_id = ? AND child.tenant_id = ? AND child.actor_id = ?`).get(session.branchId, ...owner(scope));
  if (!link) return;
  const source = readSessionBranch(db, scope, session.id, String(link.source_branch_id));
  const live = readRun(db, scope, String(link.source_run_id)).snapshot;
  const anchor = live.revision === link.source_revision ? live : RunSnapshotSchema.parse(JSON.parse(String(link.snapshot_json)));
  const pending = live.approvals.find(({ status }) => status === 'pending');
  const state = source.latestRunId !== live.runId || live.revision !== anchor.revision ? 'closed'
    : live.status === 'waiting_approval' && pending
      ? (db.prepare('SELECT stage FROM demo_trip_actions WHERE id = ? AND tenant_id = ? AND actor_id = ?')
        .get(pending.actionId, ...owner(scope))?.stage === 'finance' ? 'finance' : 'employee')
      : isProtectedSource(db, scope, source) ? 'trial' : 'closed';
  return { anchor, summary: { branchId: source.branchId, headId: source.headId, runId: anchor.runId, revision: anchor.revision, state } } as const;
}

export function isProtectedSource(db: DatabaseSync, scope: Scope, session: SessionSummary) {
  if (!session.latestRunId) return false;
  const { snapshot } = readRun(db, scope, session.latestRunId);
  if (snapshot.status === 'waiting_approval') return true;
  if (snapshot.status !== 'succeeded' || !snapshot.blocks.some(({ kind }) => kind === 'scenario_compare')) return false;
  return Boolean(db.prepare(`SELECT 1 FROM demo_trip_business_snapshots b
    JOIN demo_trips t ON t.id = b.trip_id AND t.tenant_id = b.tenant_id
    WHERE b.run_id = ? AND b.tenant_id = ? AND t.actor_id = ? AND t.version = b.base_trip_version
      AND NOT EXISTS (SELECT 1 FROM demo_trip_actions a WHERE a.run_id = b.run_id AND a.revision = ?)`)
    .get(snapshot.runId, ...owner(scope), snapshot.revision));
}

export function isConsultationBranch(db: DatabaseSync, branchId: string) {
  return Boolean(db.prepare('SELECT 1 FROM demo_consultation_links WHERE child_branch_id = ?').get(branchId));
}

export function branchConfirmations(db: DatabaseSync, scope: Scope, sessionRowId: string) {
  return db.prepare(`${branchLineage} SELECT a.id FROM lineage l JOIN demo_runs r ON r.session_id = l.row_id
    JOIN demo_sessions s ON s.id = l.row_id JOIN demo_trip_actions a ON a.run_id = r.id
    JOIN demo_trip_action_audit audit ON audit.action_id = a.id AND audit.status = 'applied'
    WHERE s.tenant_id = ? AND s.actor_id = ? AND a.tenant_id = s.tenant_id AND a.actor_id = s.actor_id
      AND (l.before_rowid IS NULL OR r.rowid < l.before_rowid)
    ORDER BY a.rowid DESC LIMIT 8`).all(sessionRowId, ...owner(scope)).map(({ id }) => String(id));
}

export function readSessionDetail(db: DatabaseSync, scope: Scope, id: string, branchId?: string, before?: string): SessionDetail {
  const { rowId, ...session } = readSessionBranch(db, scope, id, branchId);
  if (before && readRun(db, scope, before).snapshot.sessionId !== id) fail(404, 'RUN_NOT_FOUND', '未找到历史轮次');
  const window = branchHistory(db, scope, rowId, 13, before);
  const page = window.length > 12 ? { before: window[11]!.runId } : {};
  const recent = window.slice(0, 12).reverse();
  if (session.kind === 'policy') {
    const policyHistory = recent.map(({ runId, messages, blocks, parts, retrievalStages }) => ({
      runId, messages, blocks, parts, ...(retrievalStages?.length ? { retrievalStages } : {}),
    }));
    return { ...session, pinned: Boolean(session.pinned), policyHistory, ...page };
  }
  const protectedSource = consultationSource(db, scope, session);
  if (protectedSource && !before) {
    // Keep the frozen source in its original position across refreshes of the child.
    const index = recent.findIndex((run) => run.branchId === session.branchId);
    recent.splice(index === -1 ? recent.length : index, 0, protectedSource.anchor);
  }
  const child = !protectedSource && db.prepare(`SELECT s.branch_id, s.latest_run_id
    FROM demo_consultation_links l JOIN demo_sessions s ON s.branch_id = l.child_branch_id
    WHERE l.source_branch_id = ? AND s.tenant_id = ? AND s.actor_id = ? AND s.latest_run_id IS NOT NULL
    ORDER BY s.updated_at DESC, s.id DESC LIMIT 1`).get(session.branchId, ...owner(scope));
  const variantOf = db.prepare(`SELECT original_run_id AS runId, original_revision AS revision, intent AS mode
    FROM demo_conversation_variants WHERE run_id = ?`);
  const travelHistory = recent.map(({ runId, messages, blocks, parts, status, mode, revision, errorCode, toolCalls }): TravelTurn => {
    const variant = variantOf.get(runId) as TravelTurn['variant'];
    return { runId, messages, blocks, parts, status, mode, revision, ...(variant ? { variant } : {}),
      ...(errorCode ? { errorCode } : {}), ...(toolCalls?.length ? { toolCalls } : {}) };
  });
  const branches = db.prepare(`SELECT branch_id AS branchId, parent_branch_id AS parentBranchId, fork_node_id AS forkNodeId,
    head_id AS headId FROM demo_sessions WHERE tenant_id = ? AND actor_id = ?
    AND COALESCE(root_session_id, id) = ?
    AND NOT EXISTS (SELECT 1 FROM demo_consultation_links l WHERE l.child_branch_id = demo_sessions.branch_id)
    ORDER BY rowid`).all(...owner(scope), id) as unknown as SessionBranch[];
  const checkpoints = db.prepare(`SELECT node_id, run_id, revision, snapshot_json FROM demo_session_checkpoints
    WHERE session_row_id = ? ORDER BY rowid DESC LIMIT 24`).all(rowId).map((row) => {
    const saved = RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json)));
    return { nodeId: String(row.node_id), runId: String(row.run_id), revision: Number(row.revision),
      label: Array.from(saved.messages.findLast(({ role }) => role === 'user')?.text ?? '行程试算').slice(0, 48).join('') };
  });
  return { ...session, pinned: Boolean(session.pinned), travelHistory, branches, checkpoints, ...page,
    ...(protectedSource ? { protectedSource: protectedSource.summary } : {}),
    ...(child ? { followup: { branchId: String(child.branch_id), latestRunId: String(child.latest_run_id) } } : {}),
  };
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
export function appendRunEvents(db: DatabaseSync, state: RunSnapshot, bodies: EventBody[]) {
  let snapshot = state;
  let updatedAt = now();
  for (const body of bodies) {
    updatedAt = now();
    const { runId, sessionId, branchId, revision, lastSeq } = snapshot;
    const event = AppEventSchema.parse({
      ...body, schemaVersion: 1, runId, sessionId, branchId,
      revision: body.type === 'revision.changed' ? revision + 1 : revision, seq: lastSeq + 1, at: updatedAt,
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
  const session = readSessionBranch(db, scope, input.sessionId, input.branchId);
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
    .run(runId, session.rowId, session.branchId, state.status, state.revision, 0, JSON.stringify(state), at, at);
  db.prepare(`UPDATE demo_sessions SET head_id = ?, latest_run_id = ?, title = ?, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ?`).run(messageId, runId,
    session.title, at, session.rowId, ...owner(scope));
  appendRunEvents(db, state, [{ type: 'run.started', payload: { mode: state.mode } }]);
  return { runId, snapshotUrl: `/api/runs/${runId}/snapshot`, eventsUrl: `/api/runs/${runId}/events` };
}

export function advanceRun(db: DatabaseSync, scope: Scope, runId: string, bodies: EventBody[],
  options: { expectedRevision?: number; save?: () => void } = {}) {
  return transaction(db, () => {
    const { snapshot } = readRun(db, scope, runId);
    if (snapshot.status !== 'running' || (options.expectedRevision !== undefined && snapshot.revision !== options.expectedRevision)) return false;
    options.save?.();
    const next = appendRunEvents(db, snapshot, bodies);
    if (next.status === 'succeeded') completeCheckpoint(db, scope, next);
    return true;
  });
}

export function completeCheckpoint(db: DatabaseSync, scope: Scope, next: RunSnapshot) {
  const lastMessage = next.messages.at(-1);
  if (!lastMessage?.complete || lastMessage.role !== 'assistant') return;
  const session = readSessionBranch(db, scope, next.sessionId, next.branchId);
  db.prepare('UPDATE demo_sessions SET head_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND actor_id = ?')
    .run(lastMessage.id, now(), session.rowId, ...owner(scope));
  if (session.kind === 'travel') {
    db.prepare(`INSERT INTO demo_session_checkpoints VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (run_id, revision) DO NOTHING`).run(lastMessage.id, session.rowId, next.runId, next.revision, JSON.stringify(next));
  }
}

// Invariant: on process restart, in-flight Pi memory is gone; running Runs become interrupted
// so users explicitly decide whether to re-run against fresh DB facts, while waiting_approval keeps its action.
export function restoreRuns(db: DatabaseSync) {
  const interrupted = db.prepare("SELECT snapshot_json FROM demo_runs WHERE status = 'running'").all();
  for (const row of interrupted) transaction(db, () => appendRunEvents(db, RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json))),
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
