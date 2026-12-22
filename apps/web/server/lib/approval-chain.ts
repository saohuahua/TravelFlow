import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import { canActorDecideStep, evaluateApprovalRoute } from '@travelflow/ai-core/trip/approval-routing';
import type {
  ApprovalInstanceView,
  ApprovalStepCapability,
  ApprovalStepDecisionInput,
  ApprovalStepDelegateInput,
  ApprovalStepView,
} from '@travelflow/shared/enterprise';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';

const now = () => new Date().toISOString();

function findFallbackFinanceActor(db: DatabaseSync, tenantId: string): string {
  const row = db.prepare(`SELECT actor_id FROM demo_people WHERE tenant_id = ? AND role = 'finance' ORDER BY rowid LIMIT 1`).get(tenantId);
  return row?.actor_id ? String(row.actor_id) : 'finance-test';
}

function peopleNameMap(db: DatabaseSync, tenantId: string): Map<string, string> {
  const rows = db.prepare('SELECT actor_id, name FROM demo_people WHERE tenant_id = ?').all(tenantId);
  return new Map(rows.map((r) => [String(r.actor_id), String(r.name)]));
}

function loadSteps(db: DatabaseSync, actionId: string, names: Map<string, string>): ApprovalStepView[] {
  const rows = db.prepare(`SELECT * FROM demo_approval_steps WHERE action_id = ? ORDER BY step_order`).all(actionId) as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    actionId: String(r.action_id),
    stepOrder: Number(r.step_order),
    requiredCapability: String(r.required_capability) as ApprovalStepCapability,
    assigneeActorId: String(r.assignee_actor_id),
    assigneeName: names.get(String(r.assignee_actor_id)) ?? String(r.assignee_actor_id),
    status: String(r.status) as ApprovalStepView['status'],
    decisionNote: r.decision_note ? String(r.decision_note) : null,
    delegatedFrom: r.delegated_from ? String(r.delegated_from) : null,
    decidedBy: r.decided_by ? String(r.decided_by) : null,
    decidedAt: r.decided_at ? String(r.decided_at) : null,
  }));
}

function projectInstance(db: DatabaseSync, row: Record<string, unknown>, names: Map<string, string>): ApprovalInstanceView {
  const actionId = String(row.action_id);
  return {
    actionId,
    targetKind: String(row.target_kind) as ApprovalInstanceView['targetKind'],
    targetId: String(row.target_id),
    requesterActorId: String(row.requester_actor_id),
    requesterName: names.get(String(row.requester_actor_id)) ?? String(row.requester_actor_id),
    title: String(row.title),
    amountFen: Number(row.amount_fen),
    overBudget: Boolean(row.over_budget),
    forceMajeure: Boolean(row.force_majeure),
    status: String(row.status) as ApprovalInstanceView['status'],
    currentStepOrder: Number(row.current_step_order),
    version: Number(row.version),
    payloadHash: String(row.payload_hash),
    steps: loadSteps(db, actionId, names),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function createApprovalChainInstance(db: DatabaseSync, params: {
  actionId: string;
  tenantId: string;
  targetKind: 'trip_change' | 'reimbursement';
  targetId: string;
  requesterActorId: string;
  title: string;
  amountFen: number;
  overBudget: boolean;
  forceMajeure?: boolean;
}): ApprovalInstanceView {
  const reporting = db.prepare(`SELECT manager_actor_id, director_actor_id FROM demo_org_reporting WHERE tenant_id = ? AND actor_id = ?`)
    .get(params.tenantId, params.requesterActorId);
  const financeActorId = findFallbackFinanceActor(db, params.tenantId);
  const steps = evaluateApprovalRoute({
    scopeKind: params.targetKind,
    amountFen: params.amountFen,
    overBudget: params.overBudget,
    forceMajeure: params.forceMajeure,
    requesterActorId: params.requesterActorId,
    managerActorId: reporting?.manager_actor_id ? String(reporting.manager_actor_id) : null,
    directorActorId: reporting?.director_actor_id ? String(reporting.director_actor_id) : null,
    financeActorId,
  });
  const payloadHash = policyHash({
    actionId: params.actionId,
    tenantId: params.tenantId,
    targetKind: params.targetKind,
    targetId: params.targetId,
    amountFen: params.amountFen,
    overBudget: params.overBudget,
    steps,
  });
  const at = now();
  db.prepare(`INSERT INTO demo_approval_instances (
      action_id, tenant_id, target_kind, target_id, requester_actor_id, title,
      amount_fen, over_budget, force_majeure, status, current_step_order, version, payload_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, 1, ?, ?, ?)`).run(
    params.actionId, params.tenantId, params.targetKind, params.targetId, params.requesterActorId, params.title,
    params.amountFen, params.overBudget ? 1 : 0, params.forceMajeure ? 1 : 0, payloadHash, at, at,
  );
  const insertStep = db.prepare(`INSERT INTO demo_approval_steps (
      id, tenant_id, action_id, step_order, required_capability, assignee_actor_id, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  for (const step of steps) {
    insertStep.run(randomUUID(), params.tenantId, params.actionId, step.stepOrder, step.requiredCapability, step.assigneeActorId, step.stepOrder === 1 ? 'pending' : 'waiting');
  }
  db.prepare(`INSERT INTO demo_approval_audit (id, tenant_id, action_id, actor_id, event_type, note, metadata_json, created_at)
    VALUES (?, ?, ?, ?, 'created', ?, ?, ?)`).run(
    randomUUID(), params.tenantId, params.actionId, params.requesterActorId, `发起 ${steps.length} 级审批链`,
    JSON.stringify({ steps: steps.length, overBudget: params.overBudget }), at,
  );
  const names = peopleNameMap(db, params.tenantId);
  const row = db.prepare('SELECT * FROM demo_approval_instances WHERE action_id = ?').get(params.actionId) as Record<string, unknown>;
  return projectInstance(db, row, names);
}

export function listApprovalInbox(db: DatabaseSync, scope: Scope) {
  const names = peopleNameMap(db, scope.tenantId);
  const allRows = db.prepare(`SELECT * FROM demo_approval_instances WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 80`).all(scope.tenantId) as Record<string, unknown>[];
  const all = allRows.map((row) => projectInstance(db, row, names));
  const pendingMine = all.filter((inst) => inst.status === 'pending' && inst.steps.some((s) => s.stepOrder === inst.currentStepOrder && s.status === 'pending' && s.assigneeActorId === scope.actorId));
  const requestedByMe = all.filter((inst) => inst.requesterActorId === scope.actorId);
  const completedByMe = all.filter((inst) => inst.steps.some((s) => s.decidedBy === scope.actorId || s.delegatedFrom === scope.actorId));
  const candidates = [...names.entries()].filter(([id]) => id !== scope.actorId).map(([actorId, name]) => ({ actorId, name }));
  return { pendingMine, requestedByMe, completedByMe, delegates: candidates };
}

export function decideApprovalStep(
  db: DatabaseSync,
  scope: Scope,
  actionId: string,
  stepId: string,
  input: ApprovalStepDecisionInput,
): ApprovalInstanceView {
  const inst = db.prepare('SELECT * FROM demo_approval_instances WHERE action_id = ? AND tenant_id = ?')
    .get(actionId, scope.tenantId) as Record<string, unknown> | undefined;
  if (!inst) fail(404, 'APPROVAL_NOT_FOUND', '未找到该审批单');
  if (Number(inst.version) !== input.expectedVersion) fail(409, 'VERSION_CHANGED', '审批单版本已更新，请刷新后重试');
  if (String(inst.payload_hash) !== input.payloadHash) fail(409, 'PAYLOAD_CHANGED', '审批内容哈希不匹配，请重新加载');
  if (String(inst.status) !== 'pending') fail(409, 'APPROVAL_CLOSED', '该审批流程已结束');

  const step = db.prepare('SELECT * FROM demo_approval_steps WHERE id = ? AND action_id = ? AND tenant_id = ?')
    .get(stepId, actionId, scope.tenantId) as Record<string, unknown> | undefined;
  if (!step) fail(404, 'STEP_NOT_FOUND', '未找到该审批节点');

  const check = canActorDecideStep({
    actorId: scope.actorId,
    requesterActorId: String(inst.requester_actor_id),
    stepAssigneeActorId: String(step.assignee_actor_id),
    stepStatus: String(step.status),
    currentStepOrder: Number(inst.current_step_order),
    stepOrder: Number(step.step_order),
  });
  if (!check.ok) fail(check.status, check.code, check.message);

  const at = now();
  const nextStepOrder = Number(step.step_order) + 1;
  const nextStep = db.prepare('SELECT id FROM demo_approval_steps WHERE action_id = ? AND step_order = ?').get(actionId, nextStepOrder);
  const stepStatus = input.decision === 'approve' ? 'approved' : input.decision === 'reject' ? 'rejected' : 'returned';

  const stepUpdate = db.prepare(`UPDATE demo_approval_steps SET status = ?, decision_note = ?, decided_by = ?, decided_at = ?
    WHERE id = ? AND status = 'pending'`).run(stepStatus, input.note ?? null, scope.actorId, at, stepId);
  if (stepUpdate.changes !== 1) fail(409, 'STEP_ALREADY_DECIDED', '审批节点已被并发处理');

  let instStatus: ApprovalInstanceView['status'] = 'pending';
  let newCurrentOrder = Number(inst.current_step_order);
  if (input.decision === 'approve' && nextStep?.id) {
    db.prepare(`UPDATE demo_approval_steps SET status = 'pending' WHERE id = ? AND status = 'waiting'`).run(String(nextStep.id));
    newCurrentOrder = nextStepOrder;
  } else if (input.decision === 'approve') {
    instStatus = 'approved';
  } else if (input.decision === 'reject') {
    instStatus = 'rejected';
  } else {
    instStatus = 'returned';
  }

  const instUpdate = db.prepare(`UPDATE demo_approval_instances SET status = ?, current_step_order = ?, version = version + 1, updated_at = ?
    WHERE action_id = ? AND version = ?`).run(instStatus, newCurrentOrder, at, actionId, input.expectedVersion);
  if (instUpdate.changes !== 1) fail(409, 'VERSION_CHANGED', '审批单并发更新冲突');

  db.prepare(`INSERT INTO demo_approval_audit (id, tenant_id, action_id, step_id, actor_id, event_type, note, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    randomUUID(), scope.tenantId, actionId, stepId, scope.actorId, stepStatus, input.note ?? null,
    JSON.stringify({ nextStatus: instStatus, stepOrder: Number(step.step_order) }), at,
  );
  const names = peopleNameMap(db, scope.tenantId);
  const updated = db.prepare('SELECT * FROM demo_approval_instances WHERE action_id = ?').get(actionId) as Record<string, unknown>;
  return projectInstance(db, updated, names);
}

export function delegateApprovalStep(
  db: DatabaseSync,
  scope: Scope,
  actionId: string,
  stepId: string,
  input: ApprovalStepDelegateInput,
): ApprovalInstanceView {
  const inst = db.prepare('SELECT * FROM demo_approval_instances WHERE action_id = ? AND tenant_id = ?')
    .get(actionId, scope.tenantId) as Record<string, unknown> | undefined;
  if (!inst) fail(404, 'APPROVAL_NOT_FOUND', '未找到该审批单');
  if (Number(inst.version) !== input.expectedVersion) fail(409, 'VERSION_CHANGED', '审批单版本已更新，请刷新后重试');
  if (input.toActorId === String(inst.requester_actor_id)) fail(403, 'SELF_APPROVAL_FORBIDDEN', '禁止将审批节点转交给申请人本人');
  if (input.toActorId === scope.actorId) fail(422, 'INVALID_DELEGATE', '不能转交给当前审批人自己');

  const targetPerson = db.prepare('SELECT actor_id FROM demo_people WHERE tenant_id = ? AND actor_id = ?').get(scope.tenantId, input.toActorId);
  if (!targetPerson) fail(404, 'DELEGATE_NOT_FOUND', '同租户下未找到目标代理审批人');

  const step = db.prepare('SELECT * FROM demo_approval_steps WHERE id = ? AND action_id = ? AND tenant_id = ?')
    .get(stepId, actionId, scope.tenantId) as Record<string, unknown> | undefined;
  if (!step) fail(404, 'STEP_NOT_FOUND', '未找到该审批节点');

  const check = canActorDecideStep({
    actorId: scope.actorId,
    requesterActorId: String(inst.requester_actor_id),
    stepAssigneeActorId: String(step.assignee_actor_id),
    stepStatus: String(step.status),
    currentStepOrder: Number(inst.current_step_order),
    stepOrder: Number(step.step_order),
  });
  if (!check.ok) fail(check.status, check.code, check.message);

  const at = now();
  const upd = db.prepare(`UPDATE demo_approval_steps SET assignee_actor_id = ?, delegated_from = ? WHERE id = ? AND status = 'pending'`)
    .run(input.toActorId, scope.actorId, stepId);
  if (upd.changes !== 1) fail(409, 'STEP_ALREADY_DECIDED', '该审批节点已处理');
  db.prepare(`UPDATE demo_approval_instances SET version = version + 1, updated_at = ? WHERE action_id = ? AND version = ?`)
    .run(at, actionId, input.expectedVersion);
  db.prepare(`INSERT INTO demo_approval_audit (id, tenant_id, action_id, step_id, actor_id, event_type, note, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, 'delegated', ?, ?, ?)`).run(
    randomUUID(), scope.tenantId, actionId, stepId, scope.actorId, input.note ?? '代理转交审批',
    JSON.stringify({ from: scope.actorId, to: input.toActorId }), at,
  );
  const names = peopleNameMap(db, scope.tenantId);
  const updated = db.prepare('SELECT * FROM demo_approval_instances WHERE action_id = ?').get(actionId) as Record<string, unknown>;
  return projectInstance(db, updated, names);
}
