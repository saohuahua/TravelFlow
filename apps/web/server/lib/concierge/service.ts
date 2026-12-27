import type { DatabaseSync } from 'node:sqlite';
import { computeReturnReviewDueAt } from '@travelflow/ai-core/concierge/decide';
import type { FollowUpAttempt, FollowUpDetail, ReviewReason, TaskSummary } from '@travelflow/shared/concierge';
import type { Identity } from '@travelflow/shared/protocol';
import { fail } from '../demo-http';
import type { Scope } from '../demo-identity';
import { tripDetail, writeOnce } from '../demo-repository';
import { runConciergeTick } from './driver';
import { readReviewFacts } from './facts';
import { createConciergeRepository, type ConciergeAttemptRow, type ConciergeTaskRow } from './repository';

const GRANT_TTL_MS = 30 * 86_400_000;

export function isConciergeEnabled(): boolean {
  try {
    return Boolean(useRuntimeConfig().conciergeEnabled);
  } catch {
    return false;
  }
}

export function isConciergeSchedulerEnabled(): boolean {
  try {
    const cfg = useRuntimeConfig();
    return Boolean(cfg.conciergeEnabled && cfg.conciergeSchedulerEnabled);
  } catch {
    return false;
  }
}

const triggerLabels: Record<string, string> = {
  created: '员工开启跟进',
  due: '到达计划检查时间',
  manual: '员工手动核对',
  plan_effective: '行程变更已生效',
  evidence_changed: '凭证或费用已更新',
  claim_changed: '报销单状态变化',
  lease_reclaimed: '重启后回收重试',
};

const reasonSummaries: Record<string, { text: string; owner: string }> = {
  before_due: { text: '尚未到检查时间，继续等待', owner: '系统定时检查' },
  resolve_evidence: { text: '发现缺件或异常材料', owner: '员工本人' },
  confirm_expense: { text: '材料齐全，等待确认费用', owner: '员工本人' },
  review_draft: { text: '已有报销草稿待核对提交', owner: '员工本人' },
  preview: { text: '费用已核对，可预览报销', owner: '员工本人' },
  returned: { text: '财务退回，等待按批注补件', owner: '员工本人' },
  awaiting_review: { text: '报销已送审，等待财务结果', owner: '财务稽核' },
  confirm_existing: { text: '存在待确认操作', owner: '员工本人' },
  processing: { text: '凭证识别中，稍后复查', owner: '系统识别' },
  no_evidence: { text: '尚未上传凭证', owner: '员工本人' },
  approved: { text: '报销审批通过，跟进结束', owner: '已完结' },
  access_revoked: { text: '跟进已停止或授权已撤销', owner: '已结束' },
  unavailable: { text: '执行中断，等待回收重试', owner: '系统重试' },
  review_required: { text: '需人工核对项目预算', owner: '员工本人' },
};

export function toTaskSummary(row: ConciergeTaskRow): TaskSummary {
  const canStop = row.state !== 'completed' && row.state !== 'cancelled';
  return {
    id: row.id,
    tripId: row.trip_id,
    kind: 'return_review',
    state: row.state,
    version: row.version,
    lastCheckedAt: row.checked_at ? new Date(row.checked_at).toISOString() : null,
    nextAt: row.next_at ? new Date(row.next_at).toISOString() : null,
    reason: (row.last_reason ?? 'before_due') as ReviewReason,
    canStop,
  };
}

function toAttemptView(row: ConciergeAttemptRow): FollowUpAttempt {
  const meta = reasonSummaries[row.reason ?? ''] ?? { text: row.outcome, owner: '系统' };
  const triggerText = triggerLabels[row.trigger] ?? row.trigger;
  const suffix = row.outcome === 'superseded'
    ? '（执行期间有新变化，旧结果已丢弃）'
    : row.outcome === 'interrupted'
      ? '（服务中断，已安排重新检查）'
      : row.outcome === 'cancelled'
        ? '（已停止跟进）'
        : '';
  return {
    attemptNo: row.attempt_no,
    leaseEpoch: row.lease_epoch,
    trigger: triggerText,
    outcome: row.outcome,
    reason: row.reason,
    factKey: row.fact_key,
    startedAt: new Date(row.started_at).toISOString(),
    finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
    runId: row.run_id,
    revision: row.revision,
    nextOwnerLabel: meta.owner,
    summary: `${meta.text}${suffix}`,
  };
}

/**
 * Silent, zero-cost indexed hook called inside real business write transactions.
 * Only marks an active follow-up task dirty; no-ops if no active task exists.
 */
export function notifyTripFollowUpChanged(
  db: DatabaseSync,
  scope: Scope,
  tripId: string,
  trigger: 'plan_effective' | 'evidence_changed' | 'claim_changed',
  options: { newEndDate?: string; nowMs?: number } = {},
): number {
  try {
    const repo = createConciergeRepository(db);
    const newDueAt = options.newEndDate ? Date.parse(computeReturnReviewDueAt(options.newEndDate)) : undefined;
    return repo.markDirtyInTx({
      tenantId: scope.tenantId,
      actorId: scope.actorId,
      tripId,
      trigger,
      nowMs: options.nowMs ?? Date.now(),
      newDueAt: newDueAt !== undefined && Number.isFinite(newDueAt) ? newDueAt : undefined,
    });
  } catch {
    // Never fail core V2 business writes if the optional concierge tables are absent.
    return 0;
  }
}

function buildIdentityForTask(db: DatabaseSync, tenantId: string, actorId: string): Identity | null {
  const row = db.prepare(`SELECT tenant_id, actor_id, organization, name, department, level, role, compact
    FROM demo_people WHERE tenant_id = ? AND actor_id = ?`).get(tenantId, actorId) as Record<string, unknown> | undefined;
  if (!row || row.role !== 'employee') return null;
  return {
    tenantId: String(row.tenant_id),
    actorId: String(row.actor_id),
    organization: String(row.organization),
    name: String(row.name),
    department: String(row.department),
    level: String(row.level),
    role: 'employee',
    compact: Boolean(row.compact),
    dataSource: 'demo',
  };
}

export async function runConciergeBatch(db: DatabaseSync, options: { nowMs?: number; onlyTaskId?: string; manualCheck?: boolean } = {}) {
  const repo = createConciergeRepository(db);
  const nowMs = options.nowMs ?? Date.now();
  return runConciergeTick({
    repo,
    nowMs,
    batchSize: 10,
    onlyTaskId: options.onlyTaskId,
    readFacts: (claimed, checkedAtIso) => {
      const owner = buildIdentityForTask(db, claimed.task.tenant_id, claimed.task.actor_id);
      if (!owner) {
        return {
          accessRevoked: true,
          tripId: claimed.task.trip_id,
          tripTitle: '',
          tripVersion: 1,
          endDate: '2026-12-01',
          dueAt: null,
          checkedAt: checkedAtIso,
          strategyVersion: claimed.task.strategy_version,
          requirePairedTaxiSheet: true,
          policySnapshotId: null,
          projectAvailableFen: null,
          precheckVersion: null,
          processingCount: 0,
          confirmedTotalFen: 0,
          events: [],
          unlinked: [],
          warnings: [],
          claim: null,
        };
      }
      const dueAt = claimed.task.due_at ? new Date(claimed.task.due_at).toISOString() : undefined;
      try {
        const bundle = readReviewFacts(db, owner, claimed.task.trip_id, {
          checkedAt: checkedAtIso,
          dueAt,
          manualCheck: options.manualCheck ?? (claimed.trigger === 'manual'),
          strategyVersion: claimed.task.strategy_version,
        });
        return bundle.facts;
      } catch {
        return {
          readError: true,
          tripId: claimed.task.trip_id,
          tripTitle: '',
          tripVersion: 1,
          endDate: '2026-12-01',
          dueAt: dueAt ?? null,
          checkedAt: checkedAtIso,
          strategyVersion: claimed.task.strategy_version,
          requirePairedTaxiSheet: true,
          policySnapshotId: null,
          projectAvailableFen: null,
          precheckVersion: null,
          processingCount: 0,
          confirmedTotalFen: 0,
          events: [],
          unlinked: [],
          warnings: [],
          claim: null,
        };
      }
    },
  });
}

export async function enableReturnReviewTask(
  db: DatabaseSync,
  identity: Identity,
  tripId: string,
  input: { expectedTripVersion: number; strategyVersion: string },
  idempotencyKey: string,
  nowMs = Date.now(),
): Promise<{ created: boolean; detail: FollowUpDetail }> {
  const result = writeOnce(
    db,
    identity,
    'concierge.enable',
    idempotencyKey,
    { tripId, expectedTripVersion: input.expectedTripVersion, strategyVersion: input.strategyVersion },
    () => {
      const trip = tripDetail(db, identity, tripId);
      const versionRow = db.prepare('SELECT version FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
        .get(identity.tenantId, identity.actorId, trip.id) as { version: number } | undefined;
      const currentVersion = Number(versionRow?.version ?? 1);
      if (currentVersion !== input.expectedTripVersion) {
        fail(409, 'TRIP_VERSION_CHANGED', '行程已更新，请刷新后再开启核票跟进');
      }
      const repo = createConciergeRepository(db);
      // Three distinct concurrency guards:
      // 1) writeOnce (Idempotency-Key + body hash): same-key retries return original receipt, mismatched body -> 409.
      // 2) idx_concierge_tasks_active_unique: concurrent different-key enables keep only one active task per trip.
      // 3) lease_epoch: prevents stale in-flight attempts from writing after stop/revoke/reclaim.
      const existing = repo.findActiveTaskForTrip(identity.tenantId, identity.actorId, trip.id);
      if (existing) return { taskId: existing.id, created: false };

      const dueAt = Date.parse(computeReturnReviewDueAt(trip.endDate));
      const expiresAt = nowMs + GRANT_TTL_MS;
      const grantRef = repo.createGrantInTx({
        tenantId: identity.tenantId,
        actorId: identity.actorId,
        tripId: trip.id,
        expiresAt,
        nowMs,
      });
      const created = repo.createOrGetTaskInTx({
        tenantId: identity.tenantId,
        actorId: identity.actorId,
        tripId: trip.id,
        grantRef,
        grantExpiresAt: expiresAt,
        strategyVersion: input.strategyVersion,
        dueAt,
        nowMs,
      });
      return { taskId: created.task.id, created: created.created };
    },
  );

  // Immediately evaluate initial status outside transaction if newly created
  if (result.created && result.value.created) {
    await runConciergeBatch(db, { nowMs, onlyTaskId: result.value.taskId, manualCheck: false });
  }
  // Re-authorize before returning the receipt/detail so revoked actors never read cached responses.
  const detail = readFollowUpDetail(db, identity, result.value.taskId);
  return { created: result.value.created, detail };
}

export function stopFollowUpTask(
  db: DatabaseSync,
  identity: Identity,
  taskId: string,
  expectedVersion: number,
  idempotencyKey: string,
  nowMs = Date.now(),
): FollowUpDetail {
  writeOnce(
    db,
    identity,
    'concierge.stop',
    idempotencyKey,
    { taskId, expectedVersion },
    () => {
      const repo = createConciergeRepository(db);
      const stopped = repo.stopTaskInTx(taskId, identity.tenantId, identity.actorId, expectedVersion, nowMs);
      if (!stopped.ok) {
        if (stopped.reason === 'not_found') fail(404, 'TASK_NOT_FOUND', '未找到该跟进任务');
        if (stopped.reason === 'version_conflict') fail(409, 'TASK_VERSION_CHANGED', '任务状态已更新，请刷新后重试');
        fail(409, 'TASK_ALREADY_ENDED', '该跟进任务已经结束');
      }
      return { ok: true };
    },
  );
  return readFollowUpDetail(db, identity, taskId);
}

export async function recheckFollowUpTask(
  db: DatabaseSync,
  identity: Identity,
  taskId: string,
  expectedVersion: number,
  idempotencyKey: string,
  nowMs = Date.now(),
): Promise<FollowUpDetail> {
  const prep = writeOnce(
    db,
    identity,
    'concierge.recheck',
    idempotencyKey,
    { taskId, expectedVersion },
    () => {
      const repo = createConciergeRepository(db);
      const row = repo.getTask(taskId, identity.tenantId, identity.actorId);
      if (!row) fail(404, 'TASK_NOT_FOUND', '未找到该跟进任务');
      if (row.state === 'completed' || row.state === 'cancelled') fail(409, 'TASK_ALREADY_ENDED', '该跟进任务已经结束，无法重新检查');
      if (row.version !== expectedVersion) fail(409, 'TASK_VERSION_CHANGED', '任务状态已更新，请刷新后重试');
      repo.markDirtyInTx({
        tenantId: identity.tenantId,
        actorId: identity.actorId,
        tripId: row.trip_id,
        trigger: 'manual',
        nowMs,
      });
      return { taskId: row.id };
    },
  );
  if (prep.created) {
    await runConciergeBatch(db, { nowMs, onlyTaskId: prep.value.taskId, manualCheck: true });
  }
  return readFollowUpDetail(db, identity, taskId);
}

export function readFollowUpDetail(db: DatabaseSync, identity: Identity, taskId: string): FollowUpDetail {
  const repo = createConciergeRepository(db);
  const row = repo.getTask(taskId, identity.tenantId, identity.actorId);
  if (!row) fail(404, 'TASK_NOT_FOUND', '未找到该跟进任务');
  const trip = tripDetail(db, identity, row.trip_id);
  const attempts = repo.listAttempts(row.id, identity.tenantId, identity.actorId).map(toAttemptView);
  const review = readReviewFacts(db, identity, row.trip_id, {
    dueAt: row.due_at ? new Date(row.due_at).toISOString() : undefined,
    manualCheck: true,
  }).card;
  return {
    task: toTaskSummary(row),
    tripTitle: trip.title,
    scopeSummary: `仅核对「${trip.title}」的凭证缺项、待确认费用与报销状态；不会自动保存草稿、送审或付款。`,
    strategyVersion: row.strategy_version,
    grantExpiresAt: new Date(row.grant_expires_at).toISOString(),
    dirtySeq: row.dirty_seq,
    handledSeq: row.handled_seq,
    lastTrigger: triggerLabels[row.last_trigger] ?? row.last_trigger,
    attempts,
    review,
  };
}
