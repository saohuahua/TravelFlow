import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type { ApprovalProjection, Identity, RunSnapshot } from '@travelflow/shared/protocol';
import type { FinanceTripCase, TripActionCreate, TripActionReceipt, TripActionResolve, TripCalculationView } from '@travelflow/shared/trip';
import { fail } from './demo-http';
import { notifyTripFollowUpChanged } from './concierge/service';
import type { FinanceIdentity, Scope, BusinessIdentity } from './demo-identity';
import { appendRunEvents, readRun, readSession, type EventBody } from './demo-repository';
import { currentTripCalculation, readTripCalculation } from './trip-store';

type Stage = 'employee' | 'finance';
type Payload = {
  tripId: string;
  tripVersion: number;
  projectId: string;
  budgetMonth: string;
  budgetVersion: number;
  branchId: string;
  draftId: string;
  calculationId: string;
  calculationHash: string;
  policySnapshotId: string;
  scenario: string;
  reason: string;
  forceMajeure: boolean;
  needsFinance: boolean;
  evidenceIds: string[];
  sources: TripCalculationView['policy']['sources'];
  meetingDate: string;
  returnDate: string;
  totalFen: number;
  baselineFen: number;
  deltaFen: number;
  excessFen: number;
  transportFen: number;
  hotelFen: number;
  incidentalsFen: number;
};
type Action = {
  id: string; tenant_id: string; actor_id: string; run_id: string; revision: number;
  stage: Stage; change_id: string | null; payload_json: string; payload_hash: string;
  expires_at: string; status: ApprovalProjection['status']; decision: TripActionResolve['decision'] | null; result_json: string | null;
};
const minutesToLive = 30;

function actionHash(action: Pick<Action, 'tenant_id' | 'actor_id' | 'run_id' | 'revision' | 'stage' | 'change_id'>, payload: Payload) {
  return policyHash({ tenantId: action.tenant_id, actorId: action.actor_id, runId: action.run_id,
    revision: action.revision, stage: action.stage, changeId: action.change_id, payload });
}

function budgetPool(db: DatabaseSync, tenantId: string, tripId: string) {
  return db.prepare(`SELECT p.project_id, p.budget_month, p.version, p.remaining_fen FROM demo_trip_budget_refs r
    JOIN demo_budget_pools p USING (tenant_id, project_id, budget_month)
    WHERE r.tenant_id = ? AND r.trip_id = ?`).get(tenantId, tripId) as
    { project_id: string; budget_month: string; version: number; remaining_fen: number } | undefined;
}

function actionProjection(action: Action, payload: Payload): ApprovalProjection {
  const requiredCapability = action.stage === 'employee' ? 'trip.change.submit' : 'trip.change.approve';
  const amount = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(payload.totalFen / 100);
  const summary = `${payload.scenario} · ${amount} · 返程 ${payload.returnDate}${payload.needsFinance ? ' · 需财务审批' : ''}`;
  return { actionId: action.id, payloadHash: action.payload_hash, expiresAt: action.expires_at, requiredCapability, status: action.status, summary };
}

function approvalEvents(action: Action, payload: Payload): EventBody[] {
  const projection = actionProjection(action, payload);
  return [{ type: 'approval.requested', payload: projection },
    { type: 'ui.block.upsert', payload: { block: { id: `approval:${action.id}`, kind: 'approval_action',
      schemaVersion: 1, revision: action.revision, data: projection } } }];
}

function addAction(db: DatabaseSync, owner: Scope, snapshot: RunSnapshot, stage: Stage, payload: Payload, changeId?: string, id: string = randomUUID()) {
  const action: Action = {
    id, tenant_id: owner.tenantId, actor_id: owner.actorId, run_id: snapshot.runId, revision: snapshot.revision,
    stage, change_id: changeId ?? null, payload_json: JSON.stringify(payload), payload_hash: '',
    expires_at: new Date(Date.now() + minutesToLive * 60_000).toISOString(), status: 'pending', decision: null, result_json: null,
  };
  action.payload_hash = actionHash(action, payload);
  db.prepare(`INSERT INTO demo_trip_actions
    (id, tenant_id, actor_id, run_id, revision, stage, change_id, payload_json, payload_hash, expires_at, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(action.id, action.tenant_id, action.actor_id, action.run_id, action.revision,
    stage, action.change_id, action.payload_json, action.payload_hash, action.expires_at, action.status);
  return action;
}

export function proposeTripChange(db: DatabaseSync, owner: Identity, input: TripActionCreate) {
  const { snapshot } = readRun(db, owner, input.runId);
  if (snapshot.mode === 'replay') fail(409, 'REPLAY_READ_ONLY', '回放仅供查看');
  const branch = readSession(db, owner, snapshot.sessionId, snapshot.branchId);
  if (branch.kind !== 'travel') fail(404, 'TRIP_RUN_NOT_FOUND', '未找到该差旅运行');
  if (branch.latestRunId !== input.runId || snapshot.revision !== input.expectedRevision || snapshot.status !== 'succeeded') {
    fail(409, 'TRIAL_CHANGED', '请从当前分支的最新试算提交');
  }
  const { baseline, draft, calculation } = currentTripCalculation(db, owner, snapshot, input.calculationId);
  const trip = db.prepare('SELECT version FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
    .get(owner.tenantId, owner.actorId, baseline.tripId);
  const pool = budgetPool(db, owner.tenantId, baseline.tripId);
  if (trip?.version !== baseline.version || !pool || pool.remaining_fen !== baseline.projectAvailableFen) {
    fail(409, 'TRIP_BASE_CHANGED', '行程或项目预算已更新，请重新试算');
  }
  const view = readTripCalculation(db, owner, snapshot.runId, calculation.id);
  if (view.evidence.length !== calculation.evidenceIds.length || view.policy.status === 'unverified' || !view.policy.sources.length) {
    fail(422, 'EVIDENCE_REQUIRED', '请先补全试算的制度证据');
  }
  const { transport, hotel, incidentals, budget, schedule } = calculation.result.nodes;
  if (budget.deltaFen > pool.remaining_fen) fail(409, 'PROJECT_BUDGET_TOO_LOW', '项目余额不足，请调整试算');
  const payload: Payload = {
    tripId: baseline.tripId, tripVersion: baseline.version, projectId: pool.project_id, budgetMonth: pool.budget_month, budgetVersion: pool.version,
    branchId: snapshot.branchId, draftId: draft.id, calculationId: calculation.id,
    calculationHash: calculation.inputHash, policySnapshotId: view.policy.snapshotId, scenario: calculation.title,
    reason: input.reason, forceMajeure: input.forceMajeure, needsFinance: budget.excessFen > 0
      || view.policy.status === 'exceeds_limit' || input.forceMajeure,
    evidenceIds: calculation.evidenceIds, sources: view.policy.sources, totalFen: budget.totalFen, baselineFen: budget.baselineFen,
    deltaFen: budget.deltaFen, excessFen: budget.excessFen, meetingDate: schedule.meetingDate, returnDate: schedule.returnDate,
    transportFen: transport.amountFen, hotelFen: hotel.amountFen, incidentalsFen: incidentals.amountFen,
  };
  const action = addAction(db, owner, snapshot, 'employee', payload);
  appendRunEvents(db, snapshot, [...approvalEvents(action, payload), { type: 'run.status', payload: { status: 'waiting_approval' } }]);
  return actionProjection(action, payload);
}

function canApprove(db: DatabaseSync, identity: FinanceIdentity, projectId: string) {
  return Boolean(db.prepare('SELECT 1 FROM demo_finance_project_access WHERE tenant_id = ? AND actor_id = ? AND project_id = ?')
    .get(identity.tenantId, identity.actorId, projectId));
}

function closeAction(db: DatabaseSync, action: Action, actor: Scope, receipt: TripActionReceipt, decision: Action['decision']) {
  if (db.prepare(`UPDATE demo_trip_actions SET status = ?, decision = ?, result_json = ? WHERE id = ? AND status = 'pending'`)
    .run(receipt.status, decision, JSON.stringify(receipt), action.id).changes !== 1) throw new Error('Concurrent approval update');
  db.prepare('INSERT INTO demo_trip_action_audit VALUES (?, ?, ?, ?, ?)').run(action.id, actor.tenantId, actor.actorId, receipt.status, new Date().toISOString());
}

function completionEvents(action: Action, payload: Payload, status: TripActionReceipt['status']): EventBody[] {
  const projection = actionProjection({ ...action, status }, payload);
  return [{ type: 'approval.resolved', payload: { actionId: action.id, status } },
    { type: 'ui.block.upsert', payload: { block: { id: `approval:${action.id}`, kind: 'approval_action',
      schemaVersion: 1, revision: action.revision, data: projection } } }];
}

function applyTripChange(db: DatabaseSync, owner: Scope, payload: Payload) {
  const pool = db.prepare(`UPDATE demo_budget_pools SET remaining_fen = remaining_fen - ?, version = version + 1
    WHERE tenant_id = ? AND project_id = ? AND budget_month = ? AND version = ? AND remaining_fen >= ?`)
    .run(payload.deltaFen, owner.tenantId, payload.projectId, payload.budgetMonth, payload.budgetVersion, payload.deltaFen);
  const trip = db.prepare(`UPDATE demo_trips SET end_date = ?, estimated_fen = ?, version = version + 1
    WHERE tenant_id = ? AND actor_id = ? AND id = ? AND version = ?`)
    .run(payload.returnDate, payload.totalFen, owner.tenantId, owner.actorId, payload.tripId, payload.tripVersion);
  const terms = db.prepare(`UPDATE demo_trip_change_terms SET meeting_date = ?, return_date = ?, transport_fen = ?, hotel_fen = ?, incidentals_fen = ?
    WHERE tenant_id = ? AND trip_id = ?`).run(payload.meetingDate, payload.returnDate, payload.transportFen, payload.hotelFen,
    payload.incidentalsFen, owner.tenantId, payload.tripId);
  if (pool.changes !== 1 || trip.changes !== 1 || terms.changes !== 1) throw new Error('Trip change did not apply atomically');
  notifyTripFollowUpChanged(db, owner, payload.tripId, 'plan_effective', { newEndDate: payload.returnDate });
  return payload.tripVersion + 1;
}

function updateRequest(db: DatabaseSync, owner: Scope, id: string, status: 'approved' | 'rejected' | 'stale' | 'expired') {
  const result = db.prepare(`UPDATE demo_trip_change_requests SET status = ? WHERE id = ? AND tenant_id = ? AND status = 'pending'`)
    .run(status, id, owner.tenantId);
  if (result.changes !== 1) throw new Error('Concurrent trip change request update');
}

export function resolveTripAction(db: DatabaseSync, actor: BusinessIdentity, id: string, input: TripActionResolve) {
  const action = db.prepare('SELECT * FROM demo_trip_actions WHERE id = ? AND tenant_id = ?').get(id, actor.tenantId) as Action | undefined;
  if (!action) fail(404, 'ACTION_NOT_FOUND', '未找到该待审动作');
  const payload = JSON.parse(action.payload_json) as Payload;
  if (actor.role === 'employee') {
    if (actor.actorId !== action.actor_id) fail(404, 'ACTION_NOT_FOUND', '未找到该待审动作');
    if (action.stage !== 'employee') fail(403, 'FINANCE_REQUIRED', '该动作需要项目财务批准');
  } else if (action.stage !== 'finance' || !canApprove(db, actor, payload.projectId)) {
    fail(404, 'ACTION_NOT_FOUND', '未找到该待审动作');
  }
  if (input.payloadHash !== action.payload_hash || actionHash(action, payload) !== action.payload_hash) {
    fail(409, 'PAYLOAD_CHANGED', '待确认内容已更新，请刷新后重试');
  }
  if (action.status !== 'pending') {
    if (action.status !== 'expired' && action.status !== 'stale' && action.decision !== input.decision) {
      fail(409, 'ACTION_RESOLVED', '操作已经处理');
    }
    if (!action.result_json) throw new Error('Missing resolved action receipt');
    return { runId: action.run_id, receipt: JSON.parse(action.result_json) as TripActionReceipt };
  }

  const owner = { tenantId: action.tenant_id, actorId: action.actor_id };
  const { snapshot } = readRun(db, owner, action.run_id);
  if (snapshot.mode === 'replay') fail(409, 'REPLAY_READ_ONLY', '回放仅供查看');
  const branch = readSession(db, owner, snapshot.sessionId, snapshot.branchId);
  const trip = db.prepare('SELECT version FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
    .get(owner.tenantId, owner.actorId, payload.tripId);
  const pool = budgetPool(db, owner.tenantId, payload.tripId);
  const expired = Date.parse(action.expires_at) <= Date.now();
  const changed = trip?.version !== payload.tripVersion || !pool || pool.version !== payload.budgetVersion
    || pool.project_id !== payload.projectId || pool.budget_month !== payload.budgetMonth || payload.deltaFen > pool.remaining_fen
    || snapshot.branchId !== payload.branchId || snapshot.revision !== action.revision
    || branch.latestRunId !== action.run_id || snapshot.status !== 'waiting_approval';
  const calculation = db.prepare(`SELECT d.id, json_extract(c.calculation_json, '$.inputHash') AS input_hash FROM demo_trip_calculations c
    JOIN demo_trip_drafts d ON d.id = c.draft_id AND d.run_id = c.run_id
    WHERE c.run_id = ? AND c.id = ? AND d.branch_id = ? AND d.revision = ?`)
    .get(action.run_id, payload.calculationId, payload.branchId, action.revision);
  const status = expired ? 'expired' : changed || calculation?.id !== payload.draftId || calculation?.input_hash !== payload.calculationHash
    ? 'stale' : input.decision === 'reject' ? 'rejected' : 'applied';
  const receipt: TripActionReceipt = { actionId: action.id, status, ...(action.change_id ? { changeId: action.change_id } : {}) };
  if (status === 'applied' && action.stage === 'employee') {
    receipt.changeId = randomUUID();
    db.prepare('INSERT INTO demo_trip_change_requests VALUES (?, ?, ?, ?, ?, ?)')
      .run(receipt.changeId, owner.tenantId, payload.tripId, action.id, payload.needsFinance ? 'pending' : 'approved', new Date().toISOString());
    if (!payload.needsFinance) receipt.tripVersion = applyTripChange(db, owner, payload);
  } else if (status === 'applied' && action.stage === 'finance') {
    receipt.tripVersion = applyTripChange(db, owner, payload);
    updateRequest(db, owner, action.change_id!, 'approved');
  } else if (action.change_id && status !== 'applied') updateRequest(db, owner, action.change_id, status);
  // Release the partial unique index before creating the finance successor in the same transaction.
  if (receipt.changeId && status === 'applied' && action.stage === 'employee' && payload.needsFinance) receipt.nextActionId = randomUUID();
  closeAction(db, action, actor, receipt, input.decision);
  const events = completionEvents(action, payload, status);
  if (receipt.nextActionId && receipt.changeId) {
    const finance = addAction(db, owner, snapshot, 'finance', payload, receipt.changeId, receipt.nextActionId);
    events.push(...approvalEvents(finance, payload));
  } else if (snapshot.status === 'waiting_approval' && snapshot.revision === action.revision) {
    events.push({ type: 'run.status', payload: { status: 'succeeded' } });
  }
  if (snapshot.revision === action.revision) appendRunEvents(db, snapshot, events);
  return { runId: action.run_id, receipt };
}

export function listTripFinanceCases(db: DatabaseSync, actor: FinanceIdentity): FinanceTripCase[] {
  const rows = db.prepare(`SELECT a.*, t.title AS trip_title FROM demo_trip_actions a
    JOIN demo_trip_change_requests c ON c.id = a.change_id AND c.tenant_id = a.tenant_id
    JOIN demo_trips t ON t.tenant_id = c.tenant_id AND t.id = c.trip_id AND t.actor_id = a.actor_id
    JOIN demo_finance_project_access f ON f.tenant_id = a.tenant_id AND f.project_id = json_extract(a.payload_json, '$.projectId')
    WHERE a.tenant_id = ? AND f.actor_id = ? AND a.stage = 'finance' AND a.status = 'pending'
    ORDER BY json_extract(a.payload_json, '$.excessFen') DESC, a.rowid LIMIT 50`).all(actor.tenantId, actor.actorId) as (Action & { trip_title: string })[];
  return rows.map((action) => {
    const payload = JSON.parse(action.payload_json) as Payload;
    return { action: actionProjection(action, payload), changeId: action.change_id!, tripTitle: action.trip_title,
      tripId: payload.tripId, scenario: payload.scenario, reason: payload.reason, forceMajeure: payload.forceMajeure, returnDate: payload.returnDate,
      totalFen: payload.totalFen, excessFen: payload.excessFen, baselineFen: payload.baselineFen, deltaFen: payload.deltaFen,
      evidenceIds: payload.evidenceIds, sources: payload.sources };
  });
}

export function replaceWaitingTripAction(db: DatabaseSync, owner: Identity, sessionId: string, branchId: string, headId: string | null, expectedActionId: string) {
  const branch = readSession(db, owner, sessionId, branchId);
  if (branch.kind !== 'travel' || branch.headId !== headId || !branch.latestRunId) return undefined;
  const { snapshot } = readRun(db, owner, branch.latestRunId);
  if (snapshot.status !== 'waiting_approval') return undefined;
  const action = db.prepare(`SELECT * FROM demo_trip_actions WHERE tenant_id = ? AND actor_id = ? AND run_id = ? AND status = 'pending'`)
    .get(owner.tenantId, owner.actorId, snapshot.runId) as Action | undefined;
  if (!action || action.id !== expectedActionId || action.revision !== snapshot.revision
    || snapshot.mode === 'replay' || Date.parse(action.expires_at) <= Date.now()) return undefined;
  closeAction(db, action, owner, { actionId: action.id, status: 'stale', ...(action.change_id ? { changeId: action.change_id } : {}) }, null);
  if (action.change_id) updateRequest(db, owner, action.change_id, 'stale');
  appendRunEvents(db, snapshot, [...completionEvents(action, JSON.parse(action.payload_json) as Payload, 'stale'),
    { type: 'run.status', payload: { status: 'succeeded' } }]);
  return snapshot.runId;
}
