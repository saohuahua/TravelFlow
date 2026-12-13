import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { RunSnapshotSchema, type BranchCreate, type Identity, type RunSnapshot } from '@travelflow/shared/protocol';
import { ensureParts } from '@travelflow/shared/run-state';
import { fail } from './demo-http';
import { appendRunEvents, completeCheckpoint, readSessionBranch } from './demo-repository';
import { copyTripDrafts } from './trip-store';

export function forkSession(db: DatabaseSync, identity: Identity, sessionId: string, input: BranchCreate) {
  const source = readSessionBranch(db, identity, sessionId, input.sourceBranchId);
  if (source.kind !== 'travel') fail(404, 'BRANCH_NOT_FOUND', '该会话不支持分支');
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
