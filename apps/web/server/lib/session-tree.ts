import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { RunSnapshotSchema, type BranchCreate, type Identity, type RunSnapshot } from '@travelflow/shared/protocol';
import { ensureParts } from '@travelflow/shared/run-state';
import { fail } from './demo-http';
import { appendRunEvents, completeCheckpoint, isConsultationBranch, isProtectedSource, readRun, readSessionBranch } from './demo-repository';
import { transaction } from './sqlite';
import { copyTripDrafts } from './trip-store';

export type ConsultationInput = {
  sessionId: string;
  sourceBranchId: string;
  sourceRunId: string;
  expectedRevision: number;
  expectedHeadId: string | null;
  expectedFollowupHeadId: string | null;
};

/**
 * 在来源分支下挂一个受保护的追问分支。追问分支只承载对话，不复制试算、审批或检查点；
 * 业务状态仍以来源分支为准。
 */
/** 必须在调用方的事务内执行；本函数只做校验与单次插入。 */
export function ensureConsultation(db: DatabaseSync, identity: Identity, input: ConsultationInput) {
  const source = readSessionBranch(db, identity, input.sessionId, input.sourceBranchId);
  if (source.kind !== 'travel' || isConsultationBranch(db, source.branchId)) fail(404, 'BRANCH_NOT_FOUND', '该会话不支持追问');
  if (source.headId !== input.expectedHeadId) fail(409, 'HEAD_CHANGED', '来源会话已经更新，请刷新后重试');
  const { snapshot } = readRun(db, identity, input.sourceRunId);
  if (snapshot.sessionId !== input.sessionId || snapshot.branchId !== source.branchId) {
    fail(404, 'RUN_NOT_FOUND', '未找到来源任务');
  }
  if (snapshot.revision !== input.expectedRevision) fail(409, 'REVISION_CHANGED', '来源任务版本已更新');
  const existing = db.prepare(`SELECT child_branch_id FROM demo_consultation_links
    WHERE source_branch_id = ? AND source_run_id = ? AND source_revision = ?`)
    .get(source.branchId, snapshot.runId, snapshot.revision);
  if (existing) {
    const branchId = String(existing.child_branch_id);
    const child = readSessionBranch(db, identity, input.sessionId, branchId);
    if (child.headId !== input.expectedFollowupHeadId) {
      fail(409, 'HEAD_CHANGED', '追问会话已更新，请刷新后重试');
    }
    return { sessionId: input.sessionId, branchId, expectedHeadId: child.headId };
  }
  if (source.latestRunId !== snapshot.runId || !isProtectedSource(db, identity, source)) {
    fail(409, 'RUN_NOT_SETTLED', '来源申请或试算已更新，请重新核对');
  }
  if (input.expectedFollowupHeadId !== null) fail(409, 'HEAD_CHANGED', '追问会话已更新，请刷新后重试');
  const checkpoint = db.prepare(`SELECT node_id FROM demo_session_checkpoints WHERE run_id = ? AND revision = ?`)
    .get(snapshot.runId, snapshot.revision);
  const checkpointNodeId = checkpoint ? String(checkpoint.node_id) : randomUUID();
  if (!checkpoint) {
    db.prepare('INSERT INTO demo_session_checkpoints VALUES (?, ?, ?, ?, ?)')
      .run(checkpointNodeId, source.rowId, snapshot.runId, snapshot.revision, JSON.stringify(snapshot));
  }
  const branchId = randomUUID();
  const rowId = randomUUID();
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO demo_sessions
    (id, tenant_id, actor_id, kind, title, branch_id, trip_id, head_id, latest_run_id, updated_at,
      root_session_id, parent_branch_id, fork_node_id)
    VALUES (?, ?, ?, 'travel', ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`).run(
    rowId, identity.tenantId, identity.actorId, source.title, branchId, source.tripId, at,
    input.sessionId, source.branchId, checkpointNodeId);
  db.prepare('INSERT INTO demo_consultation_links (child_branch_id, source_branch_id, source_run_id, source_revision, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(branchId, source.branchId, snapshot.runId, snapshot.revision, at);
  return { sessionId: input.sessionId, branchId, expectedHeadId: null };
}

export function forkSession(db: DatabaseSync, identity: Identity, sessionId: string, input: BranchCreate) {
  const source = readSessionBranch(db, identity, sessionId, input.sourceBranchId);
  if (source.kind !== 'travel' || isConsultationBranch(db, source.branchId)) fail(404, 'BRANCH_NOT_FOUND', '该会话不支持分支');
  if (source.headId !== input.expectedHeadId) fail(409, 'HEAD_CHANGED', '分支已更新，请刷新后选择检查点');
  const checkpoint = db.prepare(`SELECT snapshot_json FROM demo_session_checkpoints WHERE node_id = ? AND session_row_id = ?`)
    .get(input.forkNodeId, source.rowId);
  if (!checkpoint) fail(404, 'CHECKPOINT_NOT_FOUND', '未找到该检查点');
  const count = db.prepare('SELECT COUNT(*) AS total FROM demo_sessions WHERE root_session_id = ?').get(sessionId);
  if (Number(count?.total) >= 24) fail(409, 'BRANCH_LIMIT', '该会话的分支已达到上限');
  const origin = RunSnapshotSchema.parse(JSON.parse(String(checkpoint.snapshot_json)));
  const branchId = randomUUID();
  const runId = randomUUID();
  const rowId = randomUUID();
  const at = new Date().toISOString();
  const headId = `${runId}:reply`;
  db.prepare(`INSERT INTO demo_sessions
    (id, tenant_id, actor_id, kind, title, branch_id, trip_id, head_id, latest_run_id, updated_at,
      root_session_id, parent_branch_id, fork_node_id)
    VALUES (?, ?, ?, 'travel', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    rowId, identity.tenantId, identity.actorId, source.title, branchId, source.tripId, headId, runId, at,
    source.id, source.branchId, input.forkNodeId);
  const state: RunSnapshot = {
    runId, sessionId: source.id, branchId, revision: 1, mode: origin.mode, status: 'succeeded', lastSeq: 0,
    messages: origin.messages.map((message, index) => index === origin.messages.length - 1 ? { ...message, id: headId } : message),
    ...(origin.policySnapshotId ? { policySnapshotId: origin.policySnapshotId } : {}),
    ...(origin.toolCalls?.length ? { toolCalls: origin.toolCalls } : {}),
    blocks: [], approvals: [],
  };
  db.prepare('INSERT INTO demo_runs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(runId, rowId, branchId, state.status, state.revision, state.lastSeq, JSON.stringify(state), at, at);
  const blocks = copyTripDrafts(db, identity, origin, state);
  state.parts = ensureParts(origin)
    .filter(p => p.kind === 'message' || blocks.some(b => b.id === p.id))
    .map(p => ({ ...p, revision: 1, id: p.kind === 'message' && p.id === origin.messages.at(-1)?.id ? headId : p.id }));
  const next = appendRunEvents(db, state, blocks.map((block) => ({ type: 'ui.block.upsert', payload: { block } })));
  completeCheckpoint(db, identity, next);
  return { sessionId: source.id, branchId, headId, latestRunId: runId };
}
