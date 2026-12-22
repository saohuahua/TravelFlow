import type { ApprovalStepCapability } from '@travelflow/shared/enterprise';

export interface ApprovalRoutingInput {
  scopeKind: 'trip_change' | 'reimbursement';
  amountFen: number;
  overBudget: boolean;
  forceMajeure?: boolean;
  requesterActorId: string;
  managerActorId?: string | null;
  directorActorId?: string | null;
  financeActorId: string;
  highAmountThresholdFen?: number;
}

export interface PlannedApprovalStep {
  stepOrder: number;
  requiredCapability: ApprovalStepCapability;
  assigneeActorId: string;
}

/**
 * Deterministic multi-level approval routing evaluator.
 * - Budget-within trip_change: manager (if assigned and != requester)
 * - Over-budget or forceMajeure trip_change: manager -> director -> finance
 * - Normal reimbursement: manager (if assigned) -> finance
 * - High-amount or over-budget reimbursement: manager -> director -> finance
 * Strictly prevents self-assignment (requester never assigned to approve own step).
 */
export function evaluateApprovalRoute(input: ApprovalRoutingInput): PlannedApprovalStep[] {
  const highThreshold = input.highAmountThresholdFen ?? 500_000;
  const candidates: { cap: ApprovalStepCapability; actorId: string | null | undefined }[] = [];

  const isEscalated = input.overBudget || Boolean(input.forceMajeure) || input.amountFen >= highThreshold;
  const manager = input.managerActorId && input.managerActorId !== input.requesterActorId ? input.managerActorId : null;
  const director = input.directorActorId && input.directorActorId !== input.requesterActorId ? input.directorActorId : null;
  const finance = input.financeActorId;

  if (input.scopeKind === 'trip_change') {
    if (isEscalated) {
      if (manager) candidates.push({ cap: 'manager.approve', actorId: manager });
      if (director && director !== manager) candidates.push({ cap: 'director.approve', actorId: director });
      if (finance !== input.requesterActorId) candidates.push({ cap: 'finance.approve', actorId: finance });
    } else if (manager) {
      candidates.push({ cap: 'manager.approve', actorId: manager });
    } else if (finance !== input.requesterActorId) {
      candidates.push({ cap: 'finance.approve', actorId: finance });
    }
  } else {
    if (manager) candidates.push({ cap: 'manager.approve', actorId: manager });
    if (isEscalated && director && director !== manager) {
      candidates.push({ cap: 'director.approve', actorId: director });
    }
    if (finance !== input.requesterActorId) candidates.push({ cap: 'finance.approve', actorId: finance });
  }

  if (!candidates.length) {
    throw new Error('NO_ELIGIBLE_APPROVER');
  }

  return candidates.map((item, index) => ({
    stepOrder: index + 1,
    requiredCapability: item.cap,
    assigneeActorId: item.actorId!,
  }));
}

export function canActorDecideStep(params: {
  actorId: string;
  requesterActorId: string;
  stepAssigneeActorId: string;
  stepStatus: string;
  currentStepOrder: number;
  stepOrder: number;
}): { ok: true } | { ok: false; status: 403 | 409; code: string; message: string } {
  if (params.actorId === params.requesterActorId) {
    return { ok: false, status: 403, code: 'SELF_APPROVAL_FORBIDDEN', message: '禁止审批本人发起的申请' };
  }
  if (params.stepOrder !== params.currentStepOrder || params.stepStatus !== 'pending') {
    if (params.stepStatus === 'waiting') {
      return { ok: false, status: 403, code: 'SKIP_STEP_FORBIDDEN', message: '前序审批节点尚未完成，禁止越级审批' };
    }
    return { ok: false, status: 409, code: 'STEP_ALREADY_DECIDED', message: '该审批节点已处理' };
  }
  if (params.actorId !== params.stepAssigneeActorId) {
    return { ok: false, status: 403, code: 'STEP_ASSIGNEE_MISMATCH', message: '当前账号不是该节点指定审批人（或已转交）' };
  }
  return { ok: true };
}
