import { computeReturnReviewDueAt, decideReturnReview, type ReviewDecision, type ReviewFacts } from '@travelflow/ai-core/concierge/decide';
import type { ConciergeRepository, ClaimedAttempt, TaskEndReason, TaskState } from './repository.ts';

export interface TickTraceEntry {
  taskId: string;
  attemptNo: number;
  leaseEpoch: number;
  capturedSeq: number;
  trigger: string;
  tripVersion: number | null;
  precheckVersion: string | null;
  outcome: 'committed' | 'superseded' | 'rejected' | 'revoked' | 'aborted';
  state: TaskState | null;
  reason: string;
  endReason: TaskEndReason | null;
  factKey: string | null;
  nextAt: string | null;
  todoEmitted: boolean;
}

export interface ConciergeTickResult {
  reclaimed: { taskId: string; attemptNo: number; nextState: TaskState }[];
  claimedCount: number;
  entries: TickTraceEntry[];
  modelCalls: 0;
}

function mapDecisionToTaskState(decision: ReviewDecision): TaskState {
  switch (decision.reason) {
    case 'approved':
      return 'completed';
    case 'access_revoked':
      return 'cancelled';
    case 'before_due':
      return 'scheduled';
    case 'processing':
    case 'awaiting_review':
      return 'waiting_event';
    case 'unavailable':
      return 'retry_scheduled';
    default:
      return 'waiting_user';
  }
}

/**
 * Bounded single-step driver for isolated multi-day return-review tasks.
 * Zero timers, zero sleep, zero LLM calls.
 * Splits work into: Transaction A (claim) -> outside-tx authorized read & decide -> Transaction B (commit).
 */
export async function runConciergeTick(input: {
  repo: ConciergeRepository;
  nowMs: number;
  clock?: () => number;
  leaseMs?: number;
  executionBudgetMs?: number;
  batchSize?: number;
  onlyTaskId?: string;
  readFacts: (claimed: ClaimedAttempt, checkedAtIso: string, signal: AbortSignal) => ReviewFacts | Promise<ReviewFacts>;
  readVersionStamp?: (claimed: ClaimedAttempt) => string | Promise<string>;
  beforeCommit?: (claimed: ClaimedAttempt, decision: ReviewDecision, controller: AbortController) => void | Promise<void>;
}): Promise<ConciergeTickResult> {
  const now = () => input.clock?.() ?? input.nowMs;
  const reclaimed = input.repo.reclaimExpiredLeases(input.nowMs);
  const claimed = input.repo.claimDueTasks(input.nowMs, input.leaseMs ?? 30_000, input.batchSize ?? 10, input.onlyTaskId);
  const entries: TickTraceEntry[] = [];
  const budgetMs = input.executionBudgetMs ?? 10_000;

  for (const item of claimed) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), budgetMs);
    const checkedAtIso = new Date(input.nowMs).toISOString();

    try {
      const preGrant = input.repo.checkGrant(
        item.task.grant_ref, item.task.tenant_id, item.task.actor_id, item.task.trip_id, input.nowMs,
      );
      if (preGrant !== 'valid') {
        const endReason: TaskEndReason = preGrant === 'expired' ? 'grant_expired' : 'access_revoked';
        const revokedRes = input.repo.commitAttempt({
          claimed: item,
          nowMs: now(),
          nextState: 'cancelled',
          reason: 'access_revoked',
          endReason,
          factKey: endReason,
          dueAt: null,
          nextAt: null,
        });
        entries.push({
          taskId: item.task.id,
          attemptNo: item.attemptNo,
          leaseEpoch: item.leaseEpoch,
          capturedSeq: item.capturedSeq,
          trigger: item.trigger,
          tripVersion: null,
          precheckVersion: null,
          outcome: revokedRes.outcome === 'committed' ? 'revoked' : revokedRes.outcome,
          state: revokedRes.outcome === 'committed' ? 'cancelled' : null,
          reason: 'access_revoked',
          endReason: revokedRes.outcome === 'committed' ? endReason : null,
          factKey: null,
          nextAt: null,
          todoEmitted: false,
        });
        continue;
      }

      const rawFacts = await input.readFacts(item, checkedAtIso, controller.signal);
      // Invariant: always recompute dueAt from the authoritative persisted endDate so a stale
      // pre-reschedule wake can never trigger a missing-receipt todo after a trip extension.
      const effectiveDueAt = computeReturnReviewDueAt(rawFacts.endDate);
      const facts: ReviewFacts = { ...rawFacts, dueAt: effectiveDueAt };
      const decision = decideReturnReview(facts);
      const stampBeforeCommit = input.readVersionStamp ? await input.readVersionStamp(item) : undefined;

      await input.beforeCommit?.(item, decision, controller);

      // AbortSignal releases in-flight work quickly; leaseEpoch inside commitAttempt guarantees
      // any late completion cannot overwrite a newer epoch or cancelled task.
      if (controller.signal.aborted) {
        entries.push({
          taskId: item.task.id,
          attemptNo: item.attemptNo,
          leaseEpoch: item.leaseEpoch,
          capturedSeq: item.capturedSeq,
          trigger: item.trigger,
          tripVersion: facts.tripVersion,
          precheckVersion: facts.precheckVersion,
          outcome: 'aborted',
          state: null,
          reason: decision.reason,
          endReason: null,
          factKey: decision.factKey,
          nextAt: null,
          todoEmitted: false,
        });
        continue;
      }

      const commitNowMs = now();
      // Re-verify grant immediately before Transaction B to catch expirations/revocations during read.
      const postGrant = input.repo.checkGrant(
        item.task.grant_ref, item.task.tenant_id, item.task.actor_id, item.task.trip_id, commitNowMs,
      );
      if (postGrant !== 'valid') {
        const endReason: TaskEndReason = postGrant === 'expired' ? 'grant_expired' : 'access_revoked';
        const revokedRes = input.repo.commitAttempt({
          claimed: item,
          nowMs: commitNowMs,
          nextState: 'cancelled',
          reason: 'access_revoked',
          endReason,
          factKey: endReason,
          dueAt: null,
          nextAt: null,
        });
        entries.push({
          taskId: item.task.id,
          attemptNo: item.attemptNo,
          leaseEpoch: item.leaseEpoch,
          capturedSeq: item.capturedSeq,
          trigger: item.trigger,
          tripVersion: null,
          precheckVersion: null,
          outcome: revokedRes.outcome === 'committed' ? 'revoked' : revokedRes.outcome,
          state: revokedRes.outcome === 'committed' ? 'cancelled' : null,
          reason: 'access_revoked',
          endReason: revokedRes.outcome === 'committed' ? endReason : null,
          factKey: null,
          nextAt: null,
          todoEmitted: false,
        });
        continue;
      }

      const currentStamp = input.readVersionStamp ? await input.readVersionStamp(item) : undefined;
      const versionChanged = stampBeforeCommit !== undefined && currentStamp !== stampBeforeCommit;

      const nextState = mapDecisionToTaskState(decision);
      const dueAtMs = facts.dueAt ? Date.parse(facts.dueAt) : null;
      const nextAtMs = decision.nextAt ? Date.parse(decision.nextAt) : null;

      const committed = input.repo.commitAttempt({
        claimed: item,
        nowMs: commitNowMs,
        nextState,
        reason: decision.reason,
        endReason: nextState === 'completed' ? 'completed' : nextState === 'cancelled' ? 'access_revoked' : null,
        factKey: decision.factKey,
        dueAt: dueAtMs !== null && Number.isFinite(dueAtMs) ? dueAtMs : null,
        nextAt: nextAtMs !== null && Number.isFinite(nextAtMs) ? nextAtMs : null,
        boundCaseId: facts.claim?.id ?? null,
        versionChanged,
        todo: nextState === 'waiting_user' ? {
          reason: decision.reason,
          factKey: decision.factKey,
          headline: decision.headline,
          summary: decision.summary,
          tripVersion: facts.tripVersion,
          precheckVersion: facts.precheckVersion,
        } : null,
      });

      entries.push({
        taskId: item.task.id,
        attemptNo: item.attemptNo,
        leaseEpoch: item.leaseEpoch,
        capturedSeq: item.capturedSeq,
        trigger: item.trigger,
        tripVersion: facts.tripVersion,
        precheckVersion: facts.precheckVersion,
        outcome: committed.outcome,
        state: committed.outcome === 'committed' ? nextState : committed.outcome === 'superseded' ? 'scheduled' : null,
        reason: decision.reason,
        endReason: committed.outcome === 'committed' && nextState === 'completed' ? 'completed' : null,
        factKey: decision.factKey,
        nextAt: committed.outcome === 'superseded' ? new Date(commitNowMs).toISOString() : decision.nextAt,
        todoEmitted: committed.todoInserted,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return { reclaimed, claimedCount: claimed.length, entries, modelCalls: 0 };
}
