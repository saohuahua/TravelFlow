import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { checkSupplements } from '@travelflow/ai-core/receipt/supplements';
import { computeSettlementSplit } from '@travelflow/ai-core/receipt/ledger';
import { computeAuditRiskSignals, isGreenPoolEligible, shouldHoldForRandomAudit } from '@travelflow/ai-core/receipt/risk';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type { ApprovalProjection, Identity } from '@travelflow/shared/protocol';
import type {
  AiAuditBrief,
  AuditRiskSignal,
  BatchPreReviewResult,
  DraftReimbursement,
  DuplicateComparePair,
  FinancePolicyAnchor,
  ItemAnnotation,
  ReceiptPrecheck,
  ReimbursementAction,
  ReimbursementDetail,
  ReimbursementReceipt,
  ReimbursementSnapshot,
  ReimbursementStatus,
  ReimbursementSummary,
} from '@travelflow/shared/receipt';
import { auditRiskSignalLabels, receiptEvidenceLabels } from '@travelflow/shared/receipt';
import type { TripActionResolve } from '@travelflow/shared/trip';
import { ApiFailure, fail } from './demo-http';
import { notifyTripFollowUpChanged } from './concierge/service';
import type { FinanceIdentity, Scope, BusinessIdentity } from './demo-identity';
import { tripDetail } from './demo-repository';
import { readReceiptPrecheck } from './receipt-ledger';
import { findPriorClaims, reimbursementProject } from './reimbursement-scope';
import { policyScope, readPolicyDocument } from './policy-store';
import { readTenantConfig } from './tenant-config';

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

function readCaseAnnotations(db: DatabaseSync, tenantId: string, caseId: string): ItemAnnotation[] {
  const rows = db.prepare(`SELECT target_type, target_id, reason_code, note FROM demo_reimbursement_annotations
    WHERE tenant_id = ? AND case_id = ? ORDER BY rowid DESC`).all(tenantId, caseId);
  return rows.map((row) => ({
    targetType: String(row.target_type) as ItemAnnotation['targetType'],
    targetId: String(row.target_id),
    reasonCode: String(row.reason_code) as ItemAnnotation['reasonCode'],
    ...(row.note ? { note: String(row.note) } : {}),
  }));
}

function evaluateAndStoreRisk(db: DatabaseSync, record: Case, current: ReimbursementSnapshot) {
  const tripRow = db.prepare('SELECT from_city, to_city, start_date, end_date FROM demo_trips WHERE tenant_id = ? AND id = ?')
    .get(record.tenant_id, record.trip_id);
  const existing = db.prepare(`SELECT signals_json, green_pool_eligible, random_audit_hold, sampling_seed
    FROM demo_audit_risk_snapshots WHERE case_id = ? AND snapshot_no = ?`).get(record.id, current.number);
  const signals: AuditRiskSignal[] = existing?.signals_json
    ? JSON.parse(String(existing.signals_json)) as AuditRiskSignal[]
    : tripRow
      ? computeAuditRiskSignals({
        trip: {
          fromCity: String(tripRow.from_city), toCity: String(tripRow.to_city),
          startDate: String(tripRow.start_date), endDate: String(tripRow.end_date),
        },
        attachments: current.precheck.attachments,
      })
      : (current.precheck.riskSignals ?? []);
  const greenEligible = isGreenPoolEligible(current.precheck, signals);
  const randomAuditHold = existing ? Boolean(existing.random_audit_hold) : false;
  const samplingSeed = existing?.sampling_seed ? String(existing.sampling_seed) : null;
  if (!existing) {
    db.prepare(`INSERT INTO demo_audit_risk_snapshots (case_id, snapshot_no, tenant_id, signals_json, green_pool_eligible, random_audit_hold, sampling_seed, evaluated_at)
      VALUES (?, ?, ?, ?, ?, 0, NULL, ?) ON CONFLICT DO NOTHING`)
      .run(record.id, current.number, record.tenant_id, JSON.stringify(signals), greenEligible ? 1 : 0, now());
  }
  return { signals, greenPoolEligible: greenEligible, randomAuditHold, samplingSeed };
}

function buildCasePayloadHash(record: Case, current: ReimbursementSnapshot) {
  return policyHash({
    caseId: record.id,
    version: record.version,
    snapshotNo: current.number,
    evidenceVersion: current.precheck.version,
    totalFen: current.precheck.totalFen,
  });
}

function buildDeterministicAiBrief(
  record: Case,
  current: ReimbursementSnapshot,
  riskSignals: AuditRiskSignal[],
  previousSnapshot?: ReimbursementSnapshot,
): AiAuditBrief {
  const pre = current.precheck;
  const settlement = pre.settlement ?? computeSettlementSplit(pre.events);
  const fmt = (fen: number) => `¥${(fen / 100).toFixed(2)}`;
  const points: AiAuditBrief['points'] = [];

  if (riskSignals.length) {
    const first = riskSignals[0]!;
    points.push({
      text: `检测到 ${riskSignals.length} 项风控信号，首项为「${auditRiskSignalLabels[first.code]}」`,
      anchorType: 'risk',
      anchorId: first.targetIds[0] ?? pre.events[0]?.id ?? record.id,
      anchorLabel: '查看风控项',
    });
  } else if (pre.warnings.length) {
    const w = pre.warnings[0]!;
    points.push({
      text: `预检存在 ${pre.warnings.length} 项提示，含「${receiptEvidenceLabels[w.code] ?? w.code}」`,
      anchorType: w.eventId ? 'event' : 'risk',
      anchorId: w.eventId ?? record.id,
      anchorLabel: '定位提示项',
    });
  } else {
    points.push({
      text: `全部 ${pre.events.length} 笔费用已通过确定性规则核验，无缺件或异常信号`,
      anchorType: 'event',
      anchorId: pre.events[0]?.id ?? record.id,
      anchorLabel: '定位费用明细',
    });
  }

  if (previousSnapshot) {
    const delta = pre.totalFen - previousSnapshot.precheck.totalFen;
    points.push({
      text: `补件版本 ${previousSnapshot.number}→${current.number}，金额变化 ${delta >= 0 ? '+' : '-'}${fmt(Math.abs(delta))}`,
      anchorType: 'attachment',
      anchorId: pre.attachments.at(-1)?.id ?? record.id,
      anchorLabel: '查看补件材料',
    });
  } else {
    const firstPolicy = pre.policy.find((p) => p.sources.length > 0)?.sources[0];
    points.push({
      text: firstPolicy
        ? `已匹配制度「${firstPolicy.title ?? firstPolicy.versionId} ${firstPolicy.versionLabel ?? ''}」，限额依据可追溯`
        : '当前快照待核对制度依据锚点',
      anchorType: 'policy',
      anchorId: firstPolicy?.anchorId ?? record.id,
      anchorLabel: '查看制度条款',
    });
  }

  points.push({
    text: `公司总成本 ${fmt(settlement.totalCompanyCostFen)}，其中实际应打给员工 ${fmt(settlement.employeeReimburseFen)}`,
    anchorType: 'event',
    anchorId: pre.events[0]?.id ?? record.id,
    anchorLabel: '核对拆账明细',
  });

  const headline = riskSignals.length
    ? `AI 稽核摘要 · 发现 ${riskSignals.length} 项风险需重点复核`
    : pre.warnings.length
      ? `AI 稽核摘要 · 存在 ${pre.warnings.length} 项预检提示`
      : `AI 稽核摘要 · 合规绿灯单（应打员工 ${fmt(settlement.employeeReimburseFen)}）`;

  return { headline, points: points.slice(0, 3), mode: 'deterministic', generatedAt: now() };
}

function detail(db: DatabaseSync, actor: BusinessIdentity, record: Case): ReimbursementDetail {
  const current = snapshot(db, record);
  const pending = pendingFor(db, record.id);
  const older = db.prepare(`SELECT MAX(number) AS number FROM demo_reimbursement_snapshots
    WHERE case_id = ? AND number < ? AND (? = 'employee' OR submitted_at IS NOT NULL)`).get(record.id, record.snapshot_no, actor.role);
  const previousSnapshot = older?.number ? snapshot(db, record, Number(older.number)) : undefined;
  const missingItems = JSON.parse(record.missing_json) as string[];
  const reference = record.status === 'returned' ? current : previousSnapshot;
  const risk = evaluateAndStoreRisk(db, record, current);
  const settlement = current.precheck.settlement ?? computeSettlementSplit(current.precheck.events);
  const itemAnnotations = readCaseAnnotations(db, record.tenant_id, record.id);
  const aiBrief = buildDeterministicAiBrief(record, current, risk.signals, previousSnapshot);
  return { ...summary(record, current.precheck.totalFen),
    snapshotNo: current.number,
    payloadHash: buildCasePayloadHash(record, current),
    settlement,
    riskSignals: risk.signals,
    greenPoolEligible: risk.greenPoolEligible,
    randomAuditHold: risk.randomAuditHold,
    samplingSeed: risk.samplingSeed,
    itemAnnotations,
    aiBrief,
    snapshot: current,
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

export function financeReimbursementQueue(db: DatabaseSync, actor: FinanceIdentity, status?: ReimbursementStatus, pool?: 'all' | 'green' | 'risk' | 'held') {
  const rows = db.prepare(`${caseSelect}
    JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
    JOIN demo_reimbursement_snapshots s ON s.case_id = c.id AND s.number = c.snapshot_no
    WHERE c.tenant_id = ? AND f.actor_id = ? AND c.status <> 'draft' AND (? IS NULL OR c.status = ?)
    ORDER BY CASE WHEN c.reviewer_id = f.actor_id AND c.status IN ('resubmitted','in_review') THEN 0
      WHEN c.status IN ('resubmitted','submitted') THEN 1 WHEN c.status='in_review' THEN 2 ELSE 3 END,
      c.updated_at DESC, c.id LIMIT 50`).all(actor.tenantId, actor.actorId, status ?? null, status ?? null) as Case[];
  const items: ReimbursementSummary[] = rows.map((row) => {
    const current = snapshot(db, row);
    const risk = evaluateAndStoreRisk(db, row, current);
    const settlement = current.precheck.settlement ?? computeSettlementSplit(current.precheck.events);
    return {
      ...summary(row, current.precheck.totalFen),
      snapshotNo: current.number,
      payloadHash: buildCasePayloadHash(row, current),
      settlement,
      riskSignals: risk.signals,
      greenPoolEligible: risk.greenPoolEligible,
      randomAuditHold: risk.randomAuditHold,
      samplingSeed: risk.samplingSeed,
    };
  });
  if (pool === 'green') return items.filter((item) => item.greenPoolEligible && !item.randomAuditHold);
  if (pool === 'risk') return items.filter((item) => !item.greenPoolEligible);
  if (pool === 'held') return items.filter((item) => item.randomAuditHold);
  return items;
}

export function batchPreReviewCases(
  db: DatabaseSync,
  actor: FinanceIdentity,
  idempotencyKey: string,
  input: {
    cases: { caseId: string; expectedVersion: number; snapshotNo: number; payloadHash: string }[];
    samplingRateBps?: number;
    samplingSeed?: string;
  },
): BatchPreReviewResult {
  const effectiveSamplingRateBps = input.samplingRateBps ?? readTenantConfig(db, actor.tenantId).policyConfig.greenPoolSamplingRateBps;
  const existing = db.prepare(`SELECT * FROM demo_finance_batch_receipts WHERE tenant_id = ? AND actor_id = ? AND idempotency_key = ?`)
    .get(actor.tenantId, actor.actorId, idempotencyKey) as Record<string, unknown> | undefined;
  const requestHash = policyHash(input);
  if (existing) {
    if (String(existing.request_hash) !== requestHash) fail(409, 'IDEMPOTENCY_CONFLICT', '批量初审请求参数已变化');
    return {
      batchId: String(existing.batch_id),
      samplingSeed: String(existing.sampling_seed),
      samplingRateBps: Number(existing.sampling_rate_bps),
      approvedCaseIds: JSON.parse(String(existing.approved_case_ids_json)) as string[],
      heldCaseIds: JSON.parse(String(existing.held_case_ids_json)) as string[],
      kickedCases: JSON.parse(String(existing.kicked_case_ids_json)) as { caseId: string; reasons: string[] }[],
      createdAt: String(existing.created_at),
    };
  }
  const samplingSeed = input.samplingSeed?.trim() || `seed-${randomUUID().slice(0, 12)}`;
  const approvedCaseIds: string[] = [];
  const heldCaseIds: string[] = [];
  const kickedCases: { caseId: string; reasons: string[] }[] = [];
  const at = now();

  for (const item of input.cases) {
    let record: Case;
    try { record = visibleCase(db, actor, item.caseId); }
    catch {
      kickedCases.push({ caseId: item.caseId, reasons: ['无访问权限或单据不存在'] });
      continue;
    }
    if (record.version !== item.expectedVersion || record.snapshot_no !== item.snapshotNo) {
      kickedCases.push({ caseId: item.caseId, reasons: ['VERSION_CHANGED'] });
      continue;
    }
    const current = snapshot(db, record);
    if (buildCasePayloadHash(record, current) !== item.payloadHash) {
      kickedCases.push({ caseId: item.caseId, reasons: ['PAYLOAD_HASH_MISMATCH'] });
      continue;
    }
    if (!['submitted', 'resubmitted', 'in_review'].includes(record.status)) {
      kickedCases.push({ caseId: item.caseId, reasons: [`INVALID_STATUS:${record.status}`] });
      continue;
    }
    const risk = evaluateAndStoreRisk(db, record, current);
    if (!risk.greenPoolEligible) {
      const reasons = [
        ...risk.signals.map((s) => s.code),
        ...current.precheck.warnings.map((w) => w.code),
      ];
      kickedCases.push({ caseId: item.caseId, reasons: [...new Set(reasons.length ? reasons : ['NOT_GREEN_ELIGIBLE'])] });
      continue;
    }
    if (shouldHoldForRandomAudit(samplingSeed, item.caseId, effectiveSamplingRateBps)) {
      db.prepare(`UPDATE demo_audit_risk_snapshots SET random_audit_hold = 1, sampling_seed = ?, evaluated_at = ?
        WHERE case_id = ? AND snapshot_no = ?`).run(samplingSeed, at, record.id, current.number);
      db.prepare(`UPDATE demo_reimbursements SET status = 'in_review', reviewer_id = COALESCE(reviewer_id, ?), version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`).run(actor.actorId, at, record.id, record.version);
      const holdActionId = `batch-hold-${randomUUID()}`;
      db.prepare(`INSERT INTO demo_reimbursement_actions (id, case_id, tenant_id, actor_id, case_version, payload_json, payload_hash, status, expires_at, decision, result_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'applied', ?, 'approve', ?)`).run(
        holdActionId, record.id, actor.tenantId, actor.actorId, record.version,
        JSON.stringify({ kind: 'batch.random_audit_hold', samplingSeed, samplingRateBps: effectiveSamplingRateBps }),
        buildCasePayloadHash(record, current), at, JSON.stringify({ status: 'held', samplingSeed }),
      );
      db.prepare('INSERT INTO demo_reimbursement_audit VALUES (?, ?, ?, ?, ?, ?)').run(
        holdActionId, record.id, actor.tenantId, actor.actorId, `RANDOM_AUDIT_HOLD:${samplingSeed}`, at,
      );
      heldCaseIds.push(record.id);
      continue;
    }
    // Approve clean green-pool case directly inside transaction.
    const lines = current.precheck.events.filter(({ eligibleFen }) => eligibleFen > 0);
    const keys = lines.flatMap(({ claimKeys }) => claimKeys);
    if (new Set(keys).size !== keys.length || findPriorClaims(db, ownerOf(record), record.project_id, keys, record.id).length) {
      kickedCases.push({ caseId: item.caseId, reasons: ['DUPLICATE_CLAIM'] });
      continue;
    }
    for (const event of lines) db.prepare('INSERT INTO demo_reimbursement_expenses VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(record.id, event.id, event.eligibleFen);
    for (const key of keys) db.prepare('INSERT INTO demo_reimbursement_keys VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').run(record.tenant_id, record.project_id, key, record.actor_id, record.id);
    db.prepare(`UPDATE demo_reimbursements SET status = 'approved', reviewer_id = COALESCE(reviewer_id, ?), version = version + 1, updated_at = ?
      WHERE id = ? AND version = ?`).run(actor.actorId, at, record.id, record.version);
    const approveActionId = `batch-ok-${randomUUID()}`;
    db.prepare(`INSERT INTO demo_reimbursement_actions (id, case_id, tenant_id, actor_id, case_version, payload_json, payload_hash, status, expires_at, decision, result_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'applied', ?, 'approve', ?)`).run(
      approveActionId, record.id, actor.tenantId, actor.actorId, record.version,
      JSON.stringify({ kind: 'batch.approve', samplingSeed, samplingRateBps: effectiveSamplingRateBps }),
      buildCasePayloadHash(record, current), at, JSON.stringify({ status: 'approved', samplingSeed }),
    );
    db.prepare('INSERT INTO demo_reimbursement_audit VALUES (?, ?, ?, ?, ?, ?)').run(
      approveActionId, record.id, actor.tenantId, actor.actorId, `BATCH_APPROVED:${samplingSeed}`, at,
    );
    notifyTripFollowUpChanged(db, ownerOf(record), record.trip_id, 'claim_changed');
    approvedCaseIds.push(record.id);
  }

  const batchId = randomUUID();
  db.prepare(`INSERT INTO demo_finance_batch_receipts (
      batch_id, tenant_id, actor_id, idempotency_key, request_hash, sampling_rate_bps, sampling_seed,
      approved_case_ids_json, held_case_ids_json, kicked_case_ids_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(batchId, actor.tenantId, actor.actorId, idempotencyKey, requestHash, effectiveSamplingRateBps, samplingSeed,
      JSON.stringify(approvedCaseIds), JSON.stringify(heldCaseIds), JSON.stringify(kickedCases), at);
  return { batchId, samplingSeed, samplingRateBps: effectiveSamplingRateBps, approvedCaseIds, heldCaseIds, kickedCases, createdAt: at };
}

export function findDuplicateComparePairs(db: DatabaseSync, actor: FinanceIdentity): DuplicateComparePair[] {
  const rows = db.prepare(`${caseSelect}
    JOIN demo_finance_project_access f ON f.tenant_id = c.tenant_id AND f.project_id = c.project_id
    WHERE c.tenant_id = ? AND f.actor_id = ? AND c.status <> 'draft'
    ORDER BY c.updated_at DESC LIMIT 60`).all(actor.tenantId, actor.actorId) as Case[];
  const byDoc = new Map<string, DuplicateComparePair['left'][]>();
  for (const row of rows) {
    const snap = snapshot(db, row);
    for (const att of snap.precheck.attachments) {
      if (att.isVoided || att.isRedOffset) continue;
      const docRef = att.fact?.documentRef?.trim().toUpperCase();
      const payRef = att.fact?.paymentRef?.trim().toUpperCase();
      const key = docRef ? `doc:${docRef}` : payRef ? `pay:${payRef}`
        : (att.fact?.serviceDate && att.fact.amountFen !== undefined && att.fact.amountFen > 0)
          ? `amt:${att.fact.serviceDate}:${att.fact.amountFen}:${att.fact.kind}` : '';
      if (!key) continue;
      const entry: DuplicateComparePair['left'] = {
        caseId: row.id, tripId: row.trip_id, tripTitle: row.trip_title, attachmentId: att.id,
        name: att.name, serviceDate: att.fact?.serviceDate, amountFen: att.fact?.amountFen,
        documentRef: att.fact?.documentRef, paymentRef: att.fact?.paymentRef,
      };
      const list = byDoc.get(key) ?? [];
      list.push(entry);
      byDoc.set(key, list);
    }
  }
  const pairs: DuplicateComparePair[] = [];
  for (const [key, list] of byDoc.entries()) {
    if (list.length < 2) continue;
    const reason = key.startsWith('doc:') ? '发票/票据号码完全一致' : key.startsWith('pay:') ? '支付流水号重复' : '同日同类型金额完全一致';
    pairs.push({ key, reason, left: list[0]!, right: list[1]! });
  }
  return pairs;
}

function freshEvidence(db: DatabaseSync, owner: Identity, tripId: string, expected: string) {
  const precheck = readReceiptPrecheck(db, owner, tripId);
  if (precheck.version !== expected) fail(409, 'EVIDENCE_CHANGED', '凭证已更新，请重新核对并生成快照');
  if (precheck.attachments.some(({ status }) => status === 'processing')) fail(409, 'ATTACHMENT_PROCESSING', '请等待凭证识别结束');
  if ((precheck.incompletePairCount ?? 0) > 0 || precheck.events.some(({ pairStatus }) => pairStatus === 'incomplete_pair')) {
    fail(422, 'INCOMPLETE_PAIR', '聚合打车电子发票缺少匹配行程单，请先补充行程单后再提交');
  }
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
    notifyTripFollowUpChanged(db, owner, tripId, 'claim_changed');
    return detail(db, owner, visibleCase(db, owner, existing.id));
  }
  if (input.expectedVersion !== undefined) fail(409, 'CLAIM_STATE_CHANGED', '原报销单已经结束');
  const id = randomUUID();
  db.prepare(`INSERT INTO demo_reimbursements (id, tenant_id, actor_id, trip_id, project_id, status, version, snapshot_no, updated_at)
    VALUES (?, ?, ?, ?, ?, 'draft', 1, 1, ?)`).run(id, owner.tenantId, owner.actorId, tripId, project, at);
  saveSnapshot(db, id, 1, precheck, at);
  notifyTripFollowUpChanged(db, owner, tripId, 'claim_changed');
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
  if ((current.incompletePairCount ?? 0) > 0 || current.events.some(({ pairStatus }) => pairStatus === 'incomplete_pair')) {
    fail(422, 'INCOMPLETE_PAIR', '聚合打车电子发票缺少匹配行程单，请退回补件');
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
  } else if (input.kind === 'reimbursement.return' && (!input.reason || (!input.missingItems?.length && !input.itemAnnotations?.length))) {
    fail(422, 'RETURN_REASON_REQUIRED', '请填写退回理由和待补件项或问题批注');
  } else if (input.kind === 'reimbursement.approve') approveCandidates(db, row, current, input.reason);
  if (input.kind === 'reimbursement.return' && input.itemAnnotations?.length) {
    const validEvents = new Set(current.events.map((e) => e.id));
    const validAtts = new Set(current.attachments.map((a) => a.id));
    for (const ann of input.itemAnnotations) {
      if (ann.targetType === 'event' && !validEvents.has(ann.targetId)) fail(422, 'ANNOTATION_TARGET_INVALID', '批注关联的费用事件不存在');
      if (ann.targetType === 'attachment' && !validAtts.has(ann.targetId)) fail(422, 'ANNOTATION_TARGET_INVALID', '批注关联的凭证不存在');
    }
  }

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
    payload.kind === 'reimbursement.return' ? JSON.stringify(payload.missingItems ?? []) : row.missing_json, at, row.id, row.version);
  if (update.changes !== 1) throw new Error('Concurrent reimbursement update');
  if (payload.kind === 'reimbursement.return' && payload.itemAnnotations?.length) {
    const insertAnn = db.prepare(`INSERT INTO demo_reimbursement_annotations (id, tenant_id, case_id, action_id, target_type, target_id, reason_code, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const ann of payload.itemAnnotations) {
      insertAnn.run(randomUUID(), row.tenant_id, row.id, action.id, ann.targetType, ann.targetId, ann.reasonCode, ann.note ?? null, at);
    }
  }
  result.caseVersion = row.version + 1;
  result.caseStatus = transition.to;
  closeAction(db, action, result, input.decision);
  notifyTripFollowUpChanged(db, ownerOf(row), row.trip_id, 'claim_changed');
  return { receipt: result };
}
