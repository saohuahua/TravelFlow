import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { checkSupplements } from '@travelflow/ai-core/receipt/supplements';
import { reconcileTrip } from './receipt-reconcile';
import { buildReceiptLedger, computeSettlementSplit } from '@travelflow/ai-core/receipt/ledger';
import { computeTravelAllowance } from '@travelflow/ai-core/receipt/allowance';
import { fieldConfidenceBand, parsePaymentBillText, redactForEval, suggestBillMatches } from '@travelflow/ai-core/receipt/native-invoice';
import { computeAuditRiskSignals } from '@travelflow/ai-core/receipt/risk';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type { Identity } from '@travelflow/shared/protocol';
import type { AllowanceBreakdown, AllowanceInput, BillRecord, EvidenceChange, PaymentMethod, ReceiptCorrection, ReceiptFields, ReceiptPrecheck } from '@travelflow/shared/receipt';
import { fail } from './demo-http';
import { notifyTripFollowUpChanged } from './concierge/service';
import type { Scope } from './demo-identity';
import { tripDetail } from './demo-repository';
import { createPolicyResolver, policyScope, policySnapshot } from './policy-store';
import { listReceiptAttachments } from './receipt-files';
import { readHotelPolicy, readTripFixture } from './trip-store';
import { readTenantConfig } from './tenant-config';
import { assertEvidenceEditable, findPriorClaims, reimbursementProject } from './reimbursement-scope';

type Decision = ReceiptCorrection | { eventId: string; fingerprint: string };
const dayMs = 86_400_000;

function readDecisions(db: DatabaseSync, identity: Identity, tripId: string) {
  const corrections = new Map<string, ReceiptCorrection>();
  const confirmations: Record<string, string> = Object.create(null);
  for (const row of db.prepare(`SELECT change_json FROM demo_receipt_decisions
    WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? ORDER BY rowid`).all(identity.tenantId, identity.actorId, tripId)) {
    const decision = JSON.parse(String(row.change_json)) as Decision;
    if ('attachmentId' in decision) corrections.set(decision.attachmentId, { ...corrections.get(decision.attachmentId), ...decision });
    else confirmations[decision.eventId] = decision.fingerprint;
  }
  return { corrections, confirmations };
}

function serviceNights(start: string | null, end: string | undefined) {
  if (!start || !end) return [];
  const first = Date.parse(`${start}T00:00:00Z`);
  const count = (Date.parse(`${end}T00:00:00Z`) - first) / dayMs;
  if (!Number.isInteger(count) || count < 1 || count > 366) return [];
  return Array.from({ length: count }, (_, index) => new Date(first + index * dayMs).toISOString().slice(0, 10));
}

function readPaymentOverrides(db: DatabaseSync, identity: Identity, tripId: string): Record<string, PaymentMethod> {
  const map: Record<string, PaymentMethod> = Object.create(null);
  const rows = db.prepare(`SELECT event_id, payment_method FROM demo_trip_payment_overrides
    WHERE tenant_id = ? AND actor_id = ? AND trip_id = ?`).all(identity.tenantId, identity.actorId, tripId);
  for (const row of rows) map[String(row.event_id)] = String(row.payment_method) as PaymentMethod;
  return map;
}

export function listPaymentBills(db: DatabaseSync, identity: Identity, tripId?: string): BillRecord[] {
  const rows = tripId
    ? db.prepare(`SELECT * FROM demo_payment_bills WHERE tenant_id = ? AND actor_id = ? AND (trip_id = ? OR trip_id IS NULL) ORDER BY tx_date DESC, rowid DESC`)
      .all(identity.tenantId, identity.actorId, tripId)
    : db.prepare(`SELECT * FROM demo_payment_bills WHERE tenant_id = ? AND actor_id = ? ORDER BY tx_date DESC, rowid DESC`)
      .all(identity.tenantId, identity.actorId);
  return rows.map((row) => ({
    id: String(row.id),
    channel: String(row.channel) as BillRecord['channel'],
    txDate: String(row.tx_date),
    amountFen: Number(row.amount_fen),
    merchant: String(row.merchant),
    ...(row.payment_ref ? { paymentRef: String(row.payment_ref) } : {}),
    matchedAttachmentId: row.matched_attachment_id ? String(row.matched_attachment_id) : null,
    matchScore: row.match_score !== null ? Number(row.match_score) : null,
    rawSummary: String(row.raw_summary ?? ''),
  }));
}

export function importPaymentBills(db: DatabaseSync, identity: Scope, tripId: string | null, rawText: string, channel?: BillRecord['channel']) {
  const parsed = parsePaymentBillText(rawText, channel);
  const at = new Date().toISOString();
  const insert = db.prepare(`INSERT INTO demo_payment_bills (id, tenant_id, actor_id, trip_id, channel, tx_date, amount_fen, merchant, payment_ref, raw_summary, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const created: BillRecord[] = [];
  for (const item of parsed) {
    const id = randomUUID();
    insert.run(id, identity.tenantId, identity.actorId, tripId, item.channel, item.txDate, item.amountFen, item.merchant, item.paymentRef ?? null, item.rawSummary ?? '', at);
    created.push({ id, ...item });
  }
  return created;
}

export function readAllowanceClaim(db: DatabaseSync, identity: Identity, tripId: string): AllowanceBreakdown | null {
  const row = db.prepare(`SELECT breakdown_json FROM demo_trip_allowance_claims WHERE tenant_id = ? AND actor_id = ? AND trip_id = ?`)
    .get(identity.tenantId, identity.actorId, tripId);
  if (!row?.breakdown_json) return null;
  try { return JSON.parse(String(row.breakdown_json)) as AllowanceBreakdown; } catch { return null; }
}

export function saveAllowanceClaim(db: DatabaseSync, identity: Identity, tripId: string, input: AllowanceInput): AllowanceBreakdown {
  tripDetail(db, identity, tripId);
  assertEvidenceEditable(db, identity, tripId);
  const breakdown = computeTravelAllowance(input);
  db.prepare(`INSERT INTO demo_trip_allowance_claims (
      tenant_id, actor_id, trip_id, version, start_at, end_at, daily_rate_fen, client_hosted_meals_json, total_fen, breakdown_json, updated_at
    ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, actor_id, trip_id) DO UPDATE SET
      version = demo_trip_allowance_claims.version + 1,
      start_at = excluded.start_at,
      end_at = excluded.end_at,
      daily_rate_fen = excluded.daily_rate_fen,
      client_hosted_meals_json = excluded.client_hosted_meals_json,
      total_fen = excluded.total_fen,
      breakdown_json = excluded.breakdown_json,
      updated_at = excluded.updated_at`)
    .run(identity.tenantId, identity.actorId, tripId, input.startAt, input.endAt, input.dailyRateFen,
      JSON.stringify(input.hostedMeals ?? []), breakdown.totalFen, JSON.stringify(breakdown), new Date().toISOString());
  notifyTripFollowUpChanged(db, identity, tripId, 'evidence_changed');
  return breakdown;
}

export function savePaymentOverride(db: DatabaseSync, identity: Identity, tripId: string, eventId: string, paymentMethod: PaymentMethod) {
  tripDetail(db, identity, tripId);
  assertEvidenceEditable(db, identity, tripId);
  db.prepare(`INSERT INTO demo_trip_payment_overrides (tenant_id, actor_id, trip_id, event_id, payment_method, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (tenant_id, actor_id, trip_id, event_id) DO UPDATE SET
      payment_method = excluded.payment_method, updated_at = excluded.updated_at`)
    .run(identity.tenantId, identity.actorId, tripId, eventId, paymentMethod, new Date().toISOString());
  notifyTripFollowUpChanged(db, identity, tripId, 'evidence_changed');
  return readReceiptPrecheck(db, identity, tripId);
}

function computePrecheck(db: DatabaseSync, identity: Identity, tripId: string) {
  const trip = tripDetail(db, identity, tripId);
  const tripVersion = Number(db.prepare('SELECT version FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
    .get(identity.tenantId, identity.actorId, tripId)?.version);
  const terms = readTripFixture(db, identity, tripId);
  const snapshotId = policySnapshot(db, policyScope(identity))?.id ?? null;
  const attachments = listReceiptAttachments(db, identity, tripId);
  const { corrections, confirmations } = readDecisions(db, identity, tripId);
  const paymentOverrides = readPaymentOverrides(db, identity, tripId);
  const tenantPolicy = readTenantConfig(db, identity.tenantId).policyConfig;
  const ledger = buildReceiptLedger(attachments, [...corrections.values()], confirmations, paymentOverrides, {
    requirePairedTaxiSheet: tenantPolicy.requirePairedTaxiSheet,
  });
  const warnings: ReceiptPrecheck['warnings'] = [];
  const policy: ReceiptPrecheck['policy'] = [];
  const projectId = reimbursementProject(db, identity, tripId);
  const counts = new Map<string, number>();
  for (const event of ledger.events) for (const key of event.claimKeys) counts.set(key, (counts.get(key) ?? 0) + 1);
  let incompletePairCount = 0;
  for (const event of ledger.events) {
    if (event.pairStatus === 'incomplete_pair') {
      incompletePairCount++;
      warnings.push({ code: 'INCOMPLETE_PAIR', eventId: event.id });
    }
    if (projectId && findPriorClaims(db, identity, projectId, event.claimKeys).length) {
      warnings.push({ code: 'historical_duplicate', eventId: event.id });
      event.status = 'blocked';
      event.eligibleFen = 0;
    }
    if (event.claimKeys.some((key) => (counts.get(key) ?? 0) > 1)) {
      event.conflicts.push('shared_payment');
      event.status = 'blocked';
      event.eligibleFen = 0;
    }
  }
  ledger.totalFen = ledger.events.reduce((sum, event) => sum + event.eligibleFen, 0);
  const settlement = computeSettlementSplit(ledger.events);
  const allowance = readAllowanceClaim(db, identity, tripId);
  const bills = listPaymentBills(db, identity, tripId);
  const billSuggestions = suggestBillMatches(bills, attachments);
  const riskSignals = computeAuditRiskSignals({
    trip: { fromCity: trip.fromCity, toCity: trip.toCity, startDate: trip.startDate, endDate: trip.endDate },
    attachments,
  });
  const additionalNeededFen = Math.max(0, ledger.totalFen - trip.estimatedFen);
  const budget = { tripBudgetFen: trip.budgetFen, projectAvailableFen: terms?.projectAvailableFen ?? null, additionalNeededFen };
  if (ledger.totalFen > trip.budgetFen) warnings.push({ code: 'trip_budget_exceeded', amountFen: ledger.totalFen - trip.budgetFen });
  if (budget.projectAvailableFen !== null && additionalNeededFen > budget.projectAvailableFen) {
    warnings.push({ code: 'project_budget_insufficient', amountFen: additionalNeededFen - budget.projectAvailableFen });
  }
  const hasApprovedChange = db.prepare(`SELECT 1 FROM demo_trip_change_requests c JOIN demo_trip_actions a ON a.id = c.submitted_action_id
    WHERE c.tenant_id = ? AND c.trip_id = ? AND a.actor_id = ? AND c.status = 'approved'`).get(identity.tenantId, tripId, identity.actorId);
  const scope = policyScope(identity);
  const resolver = snapshotId ? createPolicyResolver(db, scope, snapshotId) : undefined;
  const mealDays = new Set<string>();
  for (const event of ledger.events) {
    if (!hasApprovedChange && event.evidence.some(({ kind }) => kind === 'flight_change')) {
      warnings.push({ code: 'change_approval_missing', eventId: event.id });
    }
    if (event.category !== 'hotel') {
      const decision = resolver && event.date ? resolver.decide({ category: event.category, subcategory: event.subcategory,
        level: identity.level, departmentId: scope.departmentId, serviceDate: event.date }) : undefined;
      if (decision?.kind !== 'matched') {
        warnings.push({ code: 'category_policy_incomplete', eventId: event.id });
        continue;
      }
      const sources = decision.rules.flatMap(({ versionId, anchorId }) => {
        const version = resolver?.versions.find((entry) => entry.versionId === versionId);
        return event.date && version ? [{ versionId, anchorId, applicableOn: event.date, title: version.title, versionLabel: version.versionLabel }] : [];
      });
      const cap = decision.rules.find(({ effect }) => effect.kind === 'capFen');
      const capFen = cap?.effect.kind === 'capFen' ? cap.effect.amountFen : null;
      policy.push({ eventId: event.id, capFen, sources });
      if (decision.rules.some(({ effect }) => effect.kind === 'requiresApproval')) warnings.push({ code: 'entertainment_approval_required', eventId: event.id });
      if (capFen === null) continue;
      let total = event.amountFen;
      if (cap?.unit === 'day' && event.date) {
        if (mealDays.has(event.date)) continue;
        mealDays.add(event.date);
        total = ledger.events.filter((item) => item.date === event.date && item.category === event.category
          && item.subcategory === event.subcategory).reduce((sum, item) => sum + item.amountFen, 0);
      }
      if (total > capFen) warnings.push({ code: 'receipt_cap_exceeded', eventId: event.id, amountFen: total - capFen });
      continue;
    }
    const dates = serviceNights(event.date, event.endDate);
    const nights = dates.length && snapshotId && terms ? readHotelPolicy(db, identity, snapshotId, terms.cityTier, dates).hotelNights : [];
    const covered = nights.length && nights.every(({ capFen }) => capFen !== null);
    const capFen = covered ? nights.reduce((total, { capFen }) => total + (capFen ?? 0), 0) : null;
    const sources = new Map(nights.flatMap(({ source }) => source ? [[source.anchorId, source]] : []));
    policy.push({ eventId: event.id, capFen, sources: [...sources.values()] });
    if (capFen === null) warnings.push({ code: 'hotel_policy_incomplete', eventId: event.id });
    else if (event.amountFen > capFen) warnings.push({ code: 'hotel_cap_exceeded', eventId: event.id, amountFen: event.amountFen - capFen });
  }
  const version = policyHash({ tripVersion, snapshotId, budget, attachments, corrections: [...corrections.values()], confirmations, warnings, paymentOverrides, allowanceTotal: allowance?.totalFen ?? 0 });
  const precheck: ReceiptPrecheck = {
    ...ledger, attachments, version, tripVersion, policySnapshotId: snapshotId, budget, warnings, policy,
    settlement, allowance, billSuggestions, riskSignals, incompletePairCount,
    defaultDailyAllowanceFen: tenantPolicy.dailyAllowanceFen,
    requirePairedTaxiSheet: tenantPolicy.requirePairedTaxiSheet,
  };
  const active = attachments.flatMap(item => {
    const change = corrections.get(item.id);
    return change?.fields && change.attempt === item.attempt ? [[item.id, change.fields] as const] : [];
  });
  if (active.length) precheck.corrections = Object.fromEntries(active);
  if (attachments.length || tripVersion > 1 || terms) precheck.reconciliation = reconcileTrip(db, identity, tripId, precheck);
  return { precheck, corrections, confirmations };
}

export function readReceiptPrecheck(db: DatabaseSync, identity: Identity, tripId: string) {
  return computePrecheck(db, identity, tripId).precheck;
}

export function previewSupplements(db: DatabaseSync, identity: Identity, tripId: string, precheck: ReceiptPrecheck) {
  const row = db.prepare(`SELECT c.missing_json,s.precheck_json FROM demo_reimbursements c
    JOIN demo_reimbursement_snapshots s ON s.case_id=c.id AND s.number=c.snapshot_no
    WHERE c.tenant_id=? AND c.actor_id=? AND c.trip_id=? AND c.status='returned'`).get(identity.tenantId,identity.actorId,tripId);
  if (!row) return precheck;
  return { ...precheck, supplementChecks: checkSupplements(JSON.parse(String(row.missing_json)),
    JSON.parse(String(row.precheck_json)),precheck) };
}

export function changeReceiptEvidence(db: DatabaseSync, identity: Identity, tripId: string, input: EvidenceChange) {
  const { precheck, corrections, confirmations } = computePrecheck(db, identity, tripId);
  assertEvidenceEditable(db, identity, tripId);
  if (precheck.version !== input.expectedVersion) fail(409, 'EVIDENCE_CHANGED', '凭证或预检已更新，请刷新后重试');
  const { change } = input;
  let next: Decision;
  let previous: unknown;
  if (change.kind === 'confirm') {
    const event = precheck.events.find(({ id }) => id === change.eventId);
    if (!event) fail(404, 'EVENT_NOT_FOUND', '未找到该费用事件');
    if (event.status === 'blocked') fail(422, 'EVIDENCE_INCOMPLETE', '请先补全该费用的关键凭证');
    previous = confirmations[event.id] ? { eventId: event.id, fingerprint: confirmations[event.id] } : null;
    next = { eventId: event.id, fingerprint: event.fingerprint };
  } else {
    const attachment = precheck.attachments.find(({ id }) => id === change.attachmentId);
    if (!attachment) fail(404, 'ATTACHMENT_NOT_FOUND', '未找到这份凭证');
    if (attachment.status === 'processing') fail(409, 'ATTACHMENT_PROCESSING', '凭证正在识别，请稍后重试');
    previous = corrections.get(attachment.id) ?? null;
    if (change.kind === 'fields') {
      next = { attachmentId: attachment.id, fields: change.fields, attempt: attachment.attempt };
      // Capture redacted VLM human-correction diffs for Phase 3 Eval dev candidates.
      if (attachment.sourceKind === 'vlm' && attachment.fact) {
        const diffKeys = ['kind', 'serviceDate', 'endDate', 'subcategory', 'amountFen', 'orderRef', 'documentRef', 'paymentRef', 'route'] as (keyof ReceiptFields['locations'])[];
        const insertDiff = db.prepare(`INSERT INTO demo_eval_correction_inbox (
            id, tenant_id, source_kind, field_name, confidence_band, had_bbox, original_redacted, corrected_redacted, created_at
          ) VALUES (?, ?, 'vlm_correction', ?, ?, ?, ?, ?, ?)`);
        for (const key of diffKeys) {
          const before = attachment.fact[key];
          const after = change.fields[key];
          if (before !== after) {
            insertDiff.run(
              randomUUID(), identity.tenantId, key,
              fieldConfidenceBand(key, attachment.fact, attachment.fact.issues),
              attachment.fact.locations[key]?.region ? 1 : 0,
              redactForEval(before), redactForEval(after), new Date().toISOString(),
            );
          }
        }
      }
    }
    else {
      const event = precheck.events.find(({ id }) => id === change.eventId);
      if (change.eventId && !event) fail(404, 'EVENT_NOT_FOUND', '未找到关联的费用事件');
      if (event && precheck.events.some(({ id }) => id === attachment.id && id !== event.id)) {
        fail(422, 'EVIDENCE_EVENT_ANCHOR', '请先订正凭证类型，再将原费用关联到其他事件');
      }
      next = { attachmentId: attachment.id, eventId: change.eventId };
    }
  }
  db.prepare('INSERT INTO demo_receipt_decisions VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), identity.tenantId, identity.actorId, tripId, JSON.stringify(next), JSON.stringify(previous), new Date().toISOString());
  notifyTripFollowUpChanged(db, identity, tripId, 'evidence_changed');
  return readReceiptPrecheck(db, identity, tripId);
}
