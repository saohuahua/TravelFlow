import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { checkSupplements } from '@travelflow/ai-core/receipt/supplements';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type { ApprovalProjection, Identity } from '@travelflow/shared/protocol';
import type { DraftReimbursement, FinancePolicyAnchor, ReceiptPrecheck, ReimbursementAction, ReimbursementDetail, ReimbursementReceipt,
  ReimbursementSnapshot, ReimbursementStatus, ReimbursementSummary } from '@travelflow/shared/receipt';
import type { TripActionResolve } from '@travelflow/shared/trip';
import { ApiFailure, fail } from './demo-http';
import type { FinanceIdentity, Scope, BusinessIdentity } from './demo-identity';
import { tripDetail } from './demo-repository';
import { readReceiptPrecheck } from './receipt-ledger';
import { findPriorClaims, reimbursementProject } from './reimbursement-scope';
import { policyScope, readPolicyDocument } from './policy-store';

type Case = {
  id: string; tenant_id: string; actor_id: string; trip_id: string; project_id: string; snapshot_no: number;
  version: number; status: ReimbursementStatus; reviewer_id: string | null; updated_at: string;
  return_reason: string | null; missing_json: string; trip_title: string;
};
type Payload = ReimbursementAction & { snapshotNo: number; amountFen: number; evidenceVersion?: string };
type Action = {
  id: string; case_id: string; tenant_id: string; actor_id: string; case_version: number; payload_json: string;
  payload_hash: string; status: ApprovalProjection['status']; expires_at: string; decision: TripActionResolve['decision'] | null;
  result_json: string | null;
};

const transitions = {
  'reimbursement.submit': { role: 'employee', from: ['draft'], to: 'submitted', label: '提交报销' },
  'reimbursement.claim': { role: 'finance', from: ['submitted', 'resubmitted'], to: 'in_review', label: '开始审核' },
  'reimbursement.return': { role: 'finance', from: ['in_review'], to: 'returned', label: '退回补件' },
  'reimbursement.resubmit': { role: 'employee', from: ['returned'], to: 'resubmitted', label: '提交补件' },
  'reimbursement.approve': { role: 'finance', from: ['in_review'], to: 'approved', label: '批准报销' },
} as const satisfies Record<ReimbursementAction['kind'], { role: 'employee' | 'finance'; from: readonly ReimbursementStatus[]; to: ReimbursementStatus; label: string }>;
const now = () => new Date().toISOString();
const caseSelect = `SELECT c.*, t.title AS trip_title FROM demo_reimbursements c
  JOIN demo_trips t ON t.tenant_id = c.tenant_id AND t.actor_id = c.actor_id AND t.id = c.trip_id`;

function ownerOf(record: Case): Scope {
  return { tenantId: record.tenant_id, actorId: record.actor_id };
}

function visibleCase(db: DatabaseSync, actor: BusinessIdentity, caseId: string) {
  const row = actor.role === 'employee'
    ? db.prepare(`${caseSelect} WHERE c.id = ? AND c.tenant_id = ? AND c.actor_id = ?`).get(caseId, actor.tenantId, actor.actorId)
    : db.prepare(`${caseSelect} JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
      WHERE c.id = ? AND c.tenant_id = ? AND f.actor_id = ? AND c.status <> 'draft'`).get(caseId, actor.tenantId, actor.actorId);
  if (!row) fail(404, 'CLAIM_NOT_FOUND', '未找到该报销单');
  return row as Case;
}

function byTrip(db: DatabaseSync, owner: Identity, tripId: string) {
  tripDetail(db, owner, tripId);
  return db.prepare(`${caseSelect} WHERE c.tenant_id = ? AND c.actor_id = ? AND c.trip_id = ?
    ORDER BY (c.status <> 'approved') DESC, c.rowid DESC LIMIT 1`).get(owner.tenantId, owner.actorId, tripId) as Case | undefined;
}

function snapshot(db: DatabaseSync, record: Case, number = record.snapshot_no): ReimbursementSnapshot {
  const row = db.prepare('SELECT precheck_json, created_at FROM demo_reimbursement_snapshots WHERE case_id = ? AND number = ?')
    .get(record.id, number);
  if (!row) throw new Error('Missing reimbursement snapshot');
  return { number, precheck: JSON.parse(String(row.precheck_json)) as ReceiptPrecheck, createdAt: String(row.created_at) };
}

function saveSnapshot(db: DatabaseSync, id: string, number: number, precheck: ReceiptPrecheck, at: string, submitted = false) {
  db.prepare('INSERT INTO demo_reimbursement_snapshots VALUES (?, ?, ?, ?, ?)').run(id, number, JSON.stringify(precheck), at, submitted ? at : null);
}

function summary(row: Case, totalFen: number): ReimbursementSummary {
  return { id: row.id, tripId: row.trip_id, tripTitle: row.trip_title, version: row.version,
    status: row.status, totalFen, updatedAt: row.updated_at };
}

function pendingFor(db: DatabaseSync, caseId: string) {
  return db.prepare(`SELECT * FROM demo_reimbursement_actions WHERE case_id = ? AND status = 'pending'`).get(caseId) as Action | undefined;
}

function projection(action: Action, payload: Payload): ApprovalProjection {
  const label = transitions[payload.kind].label;
  return { actionId: action.id, payloadHash: action.payload_hash, expiresAt: action.expires_at, status: action.status,
    requiredCapability: payload.kind, summary: `${label} · ${new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(payload.amountFen / 100)}` };
}

function detail(db: DatabaseSync, actor: BusinessIdentity, record: Case): ReimbursementDetail {
  const current = snapshot(db, record);
  const pending = pendingFor(db, record.id);
  const older = db.prepare(`SELECT MAX(number) AS number FROM demo_reimbursement_snapshots
    WHERE case_id = ? AND number < ? AND (? = 'employee' OR submitted_at IS NOT NULL)`).get(record.id, record.snapshot_no, actor.role);
  const previousSnapshot = older?.number ? snapshot(db, record, Number(older.number)) : undefined;
  const missingItems = JSON.parse(record.missing_json) as string[];
  const reference = record.status === 'returned' ? current : previousSnapshot;
  return { ...summary(record, current.precheck.totalFen), snapshot: current,
    previousSnapshot,
    ...(reference && missingItems.length ? { supplementChecks: checkSupplements(missingItems,reference.precheck,current.precheck) } : {}),
    ...(pending?.actor_id === actor.actorId ? { pendingAction: projection(pending, JSON.parse(pending.payload_json) as Payload) } : {}),
    ...(record.return_reason ? { returnReason: record.return_reason } : {}),
    missingItems,
    canReview: actor.role === 'finance' && (record.status === 'submitted' || record.status === 'resubmitted'
      || (record.status === 'in_review' && record.reviewer_id === actor.actorId)),
  };
}

export function readOwnReimbursement(db: DatabaseSync, owner: Identity, tripId: string) {
  const record = byTrip(db, owner, tripId);
  return record ? detail(db, owner, record) : null;
}

export function readFinanceReimbursement(db: DatabaseSync, actor: FinanceIdentity, caseId: string) {
  return detail(db, actor, visibleCase(db, actor, caseId));
}

export function financeReceiptOwner(db: DatabaseSync, actor: FinanceIdentity, caseId: string, attachmentId: string) {
  const record = visibleCase(db, actor, caseId);
  const found = db.prepare(`SELECT 1 FROM demo_reimbursement_snapshots s, json_each(s.precheck_json, '$.attachments') a
    WHERE s.case_id = ? AND s.submitted_at IS NOT NULL AND json_extract(a.value, '$.id') = ? LIMIT 1`).get(record.id, attachmentId);
  if (!found) fail(404, 'ATTACHMENT_NOT_FOUND', '未找到该报销快照中的凭证');
  return { owner: ownerOf(record), tripId: record.trip_id };
}

export function financePolicyAnchor(db: DatabaseSync, actor: FinanceIdentity, caseId: string, version: string, anchor: string): FinancePolicyAnchor {
  const record = visibleCase(db, actor, caseId);
  const sourceRow = db.prepare(`SELECT source.value FROM demo_reimbursement_snapshots s,
    json_each(s.precheck_json, '$.policy') p, json_each(p.value, '$.sources') source
    WHERE s.case_id = ? AND s.submitted_at IS NOT NULL
      AND json_extract(source.value, '$.versionId') = ? AND json_extract(source.value, '$.anchorId') = ?
    ORDER BY s.number DESC LIMIT 1`).get(caseId, version, anchor);
  const owner = db.prepare('SELECT department FROM demo_people WHERE tenant_id = ? AND actor_id = ?').get(record.tenant_id, record.actor_id);
  if (!sourceRow || typeof owner?.department !== 'string') fail(404, 'POLICY_ANCHOR_NOT_FOUND', '该报销单未引用此条款');
  const document = readPolicyDocument(db, policyScope({ tenantId: record.tenant_id, department: owner.department }), version);
  const section = document.sections.find(({ anchorId }) => anchorId === anchor);
  if (!section) fail(404, 'POLICY_ANCHOR_NOT_FOUND', '该制度条款暂不可用');
  return { source: JSON.parse(String(sourceRow.value)) as FinancePolicyAnchor['source'], section };
}

export function financeReimbursementQueue(db: DatabaseSync, actor: FinanceIdentity, status?: ReimbursementStatus) {
  const rows = db.prepare(`${caseSelect}
    JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
    JOIN demo_reimbursement_snapshots s ON s.case_id = c.id AND s.number = c.snapshot_no
    WHERE c.tenant_id = ? AND f.actor_id = ? AND c.status <> 'draft' AND (? IS NULL OR c.status = ?)
    ORDER BY CASE WHEN c.reviewer_id = f.actor_id AND c.status IN ('resubmitted','in_review') THEN 0
      WHEN c.status IN ('resubmitted','submitted') THEN 1 WHEN c.status='in_review' THEN 2 ELSE 3 END,
      c.updated_at DESC, c.id LIMIT 50`).all(actor.tenantId, actor.actorId, status ?? null, status ?? null) as Case[];
  return rows.map((row) => summary(row, snapshot(db, row).precheck.totalFen));
}

function freshEvidence(db: DatabaseSync, owner: Identity, tripId: string, expected: string) {
  const precheck = readReceiptPrecheck(db, owner, tripId);
  if (precheck.version !== expected) fail(409, 'EVIDENCE_CHANGED', '凭证已更新，请重新核对并生成快照');
  if (precheck.attachments.some(({ status }) => status === 'processing')) fail(409, 'ATTACHMENT_PROCESSING', '请等待凭证识别结束');
  if (precheck.totalFen <= 0) fail(422, 'NO_CONFIRMED_EXPENSES', '请先确认至少一项可报费用');
  return precheck;
}

export function createReimbursementDraft(db: DatabaseSync, owner: Identity, tripId: string, input: DraftReimbursement) {
  const existing = byTrip(db, owner, tripId);
  if (existing && existing.status !== 'approved' && (existing.status !== 'draft' || existing.version !== input.expectedVersion || pendingFor(db, existing.id))) {
    fail(409, 'CLAIM_STATE_CHANGED', '当前报销单状态已更新，无法覆盖快照');
  }
  const precheck = freshEvidence(db, owner, tripId, input.expectedEvidenceVersion);
  const project = reimbursementProject(db, owner, tripId);
  if (!project) fail(422, 'PROJECT_REQUIRED', '行程尚未关联可报销项目');
  const at = now();
  if (existing?.status === 'draft') {
    saveSnapshot(db, existing.id, existing.snapshot_no + 1, precheck, at);
    db.prepare('UPDATE demo_reimbursements SET snapshot_no = snapshot_no + 1, version = version + 1, updated_at = ? WHERE id = ?')
      .run(at, existing.id);
    return detail(db, owner, visibleCase(db, owner, existing.id));
  }
  if (input.expectedVersion !== undefined) fail(409, 'CLAIM_STATE_CHANGED', '原报销单已经结束');
  const id = randomUUID();
  db.prepare(`INSERT INTO demo_reimbursements (id, tenant_id, actor_id, trip_id, project_id, status, version, snapshot_no, updated_at)
    VALUES (?, ?, ?, ?, ?, 'draft', 1, 1, ?)`).run(id, owner.tenantId, owner.actorId, tripId, project, at);
  saveSnapshot(db, id, 1, precheck, at);
  return detail(db, owner, visibleCase(db, owner, id));
}

function checkTransition(row: Case, actor: BusinessIdentity, kind: ReimbursementAction['kind']) {
  const rule = transitions[kind];
  if (actor.role !== rule.role) fail(403, 'CLAIM_CAPABILITY', '当前账号没有该操作权限');
  if (!(rule.from as readonly ReimbursementStatus[]).includes(row.status)) fail(409, 'CLAIM_STATE_CHANGED', '该报销单当前不支持此操作');
  if (row.status === 'in_review' && row.reviewer_id !== actor.actorId) fail(403, 'REVIEWER_REQUIRED', '该报销单已由其他财务领取');
  return rule;
}

function approveCandidates(db: DatabaseSync, row: Case, current: ReceiptPrecheck, reason?: string) {
  if (current.events.some(({ status }) => status === 'blocked') || current.events.some(({ status }) => status !== 'confirmed')) {
    fail(422, 'EVIDENCE_INCOMPLETE', '还有费用或关键凭证待确认，请退回补件');
  }
  const owner = ownerOf(row);
  const trip = db.prepare('SELECT version, estimated_fen FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
    .get(owner.tenantId, owner.actorId, row.trip_id);
  if (current.tripVersion !== trip?.version) fail(409, 'TRIP_BASE_CHANGED', '行程已更新，请退回重新核对');
  const pool = db.prepare(`SELECT p.remaining_fen FROM demo_trip_budget_refs r JOIN demo_budget_pools p USING (tenant_id, project_id, budget_month)
    WHERE r.tenant_id = ? AND r.trip_id = ? AND r.project_id = ?`).get(owner.tenantId, row.trip_id, row.project_id);
  if (!pool || Math.max(0, current.totalFen - Number(trip.estimated_fen)) > Number(pool.remaining_fen)) {
    fail(409, 'PROJECT_BUDGET_TOO_LOW', '项目可用预算不足');
  }
  const lines = current.events.filter(({ eligibleFen }) => eligibleFen > 0);
  const keys = lines.flatMap(({ claimKeys }) => claimKeys);
  if (new Set(keys).size !== keys.length || findPriorClaims(db, owner, row.project_id, keys, row.id).length) {
    fail(422, 'DUPLICATE_CLAIM', '发现已报销的支付或票据，请退回核对');
  }
  if (current.warnings.length && !reason) fail(422, 'REVIEW_NOTE_REQUIRED', '请记录对预检风险的审核结论');
  return { lines, keys };
}

function actionHash(row: Pick<Action, 'tenant_id' | 'actor_id' | 'case_id' | 'case_version'>, payload: Payload) {
  return policyHash({ tenantId: row.tenant_id, actorId: row.actor_id, caseId: row.case_id, version: row.case_version, payload });
}

function closeAction(db: DatabaseSync, row: Action, result: ReimbursementReceipt, decision: Action['decision']) {
  const updated = db.prepare(`UPDATE demo_reimbursement_actions SET status = ?, decision = ?, result_json = ? WHERE id = ? AND status = 'pending'`)
    .run(result.status, decision, JSON.stringify(result), row.id);
  if (updated.changes !== 1) throw new Error('Concurrent reimbursement action');
  db.prepare('INSERT INTO demo_reimbursement_audit VALUES (?, ?, ?, ?, ?, ?)').run(row.id, row.case_id, row.tenant_id, row.actor_id, result.status, now());
}

export function proposeReimbursementAction(db: DatabaseSync, actor: BusinessIdentity, input: ReimbursementAction) {
  const row = visibleCase(db, actor, input.caseId);
  checkTransition(row, actor, input.kind);
  if (row.version !== input.expectedVersion) fail(409, 'CLAIM_STATE_CHANGED', '报销单版本已更新');
  const previous = pendingFor(db, row.id);
  if (previous) {
    if (Date.parse(previous.expires_at) > Date.now()) fail(409, 'CLAIM_ACTION_PENDING', '该报销单已有待确认操作');
    closeAction(db, previous, { actionId: previous.id, caseId: row.id, status: 'expired' }, null);
  }
  const current = snapshot(db, row).precheck;
  let evidenceVersion: string | undefined;
  let amountFen = current.totalFen;
  if (input.kind === 'reimbursement.submit' && actor.role === 'employee') {
    evidenceVersion = freshEvidence(db, actor, row.trip_id, current.version).version;
  } else if (input.kind === 'reimbursement.resubmit' && actor.role === 'employee') {
    if (!input.expectedEvidenceVersion) fail(422, 'EVIDENCE_VERSION_REQUIRED', '请核对最新的补件快照');
    const fresh = freshEvidence(db, actor, row.trip_id, input.expectedEvidenceVersion);
    if (fresh.version === current.version) fail(422, 'NO_SUPPLEMENT', '请先补充或订正凭证');
    evidenceVersion = fresh.version;
    amountFen = fresh.totalFen;
  } else if (input.kind === 'reimbursement.return' && (!input.reason || !input.missingItems?.length)) {
    fail(422, 'RETURN_REASON_REQUIRED', '请填写退回理由和待补件项');
  } else if (input.kind === 'reimbursement.approve') approveCandidates(db, row, current, input.reason);

  const payload: Payload = { ...input, snapshotNo: row.snapshot_no, amountFen, evidenceVersion };
  const action = { id: randomUUID(), case_id: row.id, tenant_id: actor.tenantId, actor_id: actor.actorId, case_version: row.version,
    payload_json: JSON.stringify(payload), expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
    status: 'pending' as const, decision: null, result_json: null };
  // Hash the exact stored representation, including its omission of absent fields.
  const parsed = JSON.parse(action.payload_json) as Payload;
  const payloadHash = actionHash(action, parsed);
  db.prepare(`INSERT INTO demo_reimbursement_actions (id, case_id, tenant_id, actor_id, case_version, payload_json, payload_hash, status, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(action.id, row.id, actor.tenantId, actor.actorId, row.version, action.payload_json, payloadHash, action.expires_at);
  return projection({ ...action, payload_hash: payloadHash }, parsed);
}

export function resolveReimbursementAction(db: DatabaseSync, actor: BusinessIdentity, id: string, input: TripActionResolve) {
  const action = db.prepare('SELECT * FROM demo_reimbursement_actions WHERE id = ? AND tenant_id = ?').get(id, actor.tenantId) as Action | undefined;
  if (!action) return undefined;
  const row = visibleCase(db, actor, action.case_id);
  if (action.actor_id !== actor.actorId) fail(404, 'ACTION_NOT_FOUND', '未找到该待确认动作');
  const payload = JSON.parse(action.payload_json) as Payload;
  if (input.payloadHash !== action.payload_hash || actionHash(action, payload) !== action.payload_hash) {
    fail(409, 'PAYLOAD_CHANGED', '待确认内容已更新，请刷新后重试');
  }
  if (action.status !== 'pending') {
    if (action.status !== 'expired' && action.status !== 'stale' && action.decision !== input.decision) fail(409, 'ACTION_RESOLVED', '操作已处理');
    if (!action.result_json) throw new Error('Missing reimbursement receipt');
    return { receipt: JSON.parse(action.result_json) as ReimbursementReceipt };
  }
  const result: ReimbursementReceipt = { actionId: id, caseId: row.id, status: 'applied' };
  if (Date.parse(action.expires_at) <= Date.now()) result.status = 'expired';
  else if (row.version !== action.case_version || row.snapshot_no !== payload.snapshotNo) result.status = 'stale';
  else if (input.decision === 'reject') result.status = 'rejected';
  if (result.status !== 'applied') {
    closeAction(db, action, result, input.decision);
    return { receipt: result };
  }
  const transition = checkTransition(row, actor, payload.kind);
  const current = snapshot(db, row).precheck;
  let nextSnapshot = row.snapshot_no;
  const at = now();
  if (payload.evidenceVersion && actor.role === 'employee') {
    let evidence: ReceiptPrecheck;
    try { evidence = freshEvidence(db, actor, row.trip_id, payload.evidenceVersion); }
    catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      result.status = 'stale';
      closeAction(db, action, result, input.decision);
      return { receipt: result };
    }
    if (payload.kind === 'reimbursement.resubmit') saveSnapshot(db, row.id, ++nextSnapshot, evidence, at, true);
    if (payload.kind === 'reimbursement.submit') db.prepare(`UPDATE demo_reimbursement_snapshots SET submitted_at = ?
      WHERE case_id = ? AND number = ? AND submitted_at IS NULL`).run(at, row.id, row.snapshot_no);
  }
  if (payload.kind === 'reimbursement.approve') {
    let candidates: ReturnType<typeof approveCandidates>;
    try { candidates = approveCandidates(db, row, current, payload.reason); }
    catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      result.status = 'stale';
      closeAction(db, action, result, input.decision);
      return { receipt: result };
    }
    const { lines, keys } = candidates;
    for (const event of lines) db.prepare('INSERT INTO demo_reimbursement_expenses VALUES (?, ?, ?)').run(row.id, event.id, event.eligibleFen);
    for (const key of keys) db.prepare('INSERT INTO demo_reimbursement_keys VALUES (?, ?, ?, ?, ?)').run(row.tenant_id, row.project_id, key, row.actor_id, row.id);
  }
  const update = db.prepare(`UPDATE demo_reimbursements SET status = ?, version = version + 1, snapshot_no = ?,
    reviewer_id = ?, return_reason = ?, missing_json = ?, updated_at = ? WHERE id = ? AND version = ?`).run(
    transition.to, nextSnapshot, payload.kind === 'reimbursement.claim' ? actor.actorId : row.reviewer_id,
    payload.kind === 'reimbursement.return' ? payload.reason! : row.return_reason,
    payload.kind === 'reimbursement.return' ? JSON.stringify(payload.missingItems) : row.missing_json, at, row.id, row.version);
  if (update.changes !== 1) throw new Error('Concurrent reimbursement update');
  result.caseVersion = row.version + 1;
  result.caseStatus = transition.to;
  closeAction(db, action, result, input.decision);
  return { receipt: result };
}
