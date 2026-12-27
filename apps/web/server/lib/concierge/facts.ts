import type { DatabaseSync } from 'node:sqlite';
import {
  computeReturnReviewDueAt,
  decideReturnReview,
  type ReviewDecision,
  type ReviewFacts,
} from '@travelflow/ai-core/concierge/decide';
import type { FollowUpPreview, IssueDetailResult, ReviewCard } from '@travelflow/shared/concierge';
import type { Identity } from '@travelflow/shared/protocol';
import { receiptCategoryLabels, receiptEvidenceLabels, type ReceiptPrecheck, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { tripDetail } from '../demo-repository';
import { previewSupplements, readReceiptPrecheck } from '../receipt-ledger';
import { readOwnReimbursement } from '../reimbursements';
import { readTenantConfig } from '../tenant-config';

export interface ReadReviewBundle {
  facts: ReviewFacts;
  decision: ReviewDecision;
  card: ReviewCard;
  precheck: ReceiptPrecheck | null;
  claim: ReimbursementDetail | null;
}

export function buildFollowUpPreview(facts: ReviewFacts, decision: ReviewDecision): FollowUpPreview {
  const plannedCheckAt = facts.dueAt ?? computeReturnReviewDueAt(facts.endDate);
  return {
    tripId: facts.tripId,
    tripTitle: facts.tripTitle,
    endDate: facts.endDate,
    plannedCheckAt,
    strategyVersion: facts.strategyVersion,
    authorized: false,
    status: 'preview_only',
    scopeSummary: `仅核对「${facts.tripTitle}」的凭证缺项、待确认费用与报销状态；不会自动保存草稿、送审或付款。`,
    stopHint: '当前为只读预览（后台定时跟进尚未启用），你可随时前往行程详情手动核票。',
    reason: decision.reason,
  };
}

export function projectReviewCard(
  facts: ReviewFacts,
  decision: ReviewDecision,
  options: { includeFollowUpPreview?: boolean } = {},
): ReviewCard {
  return {
    schemaVersion: 1,
    tripId: facts.tripId,
    tripTitle: facts.tripTitle,
    checkedAt: facts.checkedAt,
    factKey: decision.factKey,
    reason: decision.reason,
    headline: decision.headline,
    summary: decision.summary,
    primaryAction: {
      kind: decision.nextKind,
      label: decision.primaryLabel,
      href: decision.primaryHref,
    },
    issueCount: decision.issueCount,
    issues: decision.issues.slice(0, 3),
    previewReady: decision.previewReady,
    ...(facts.claim ? {
      claimStatus: facts.claim.status,
      claimId: facts.claim.id,
      caseVersion: facts.claim.version,
      ...(facts.claim.returnReason ? { returnReason: facts.claim.returnReason } : {}),
      annotationsCount: facts.claim.annotations.length,
    } : {}),
    ...(facts.processingCount ? { processingCount: facts.processingCount } : {}),
    ...(decision.unconfirmedCount ? { unconfirmedCount: decision.unconfirmedCount } : {}),
    confirmedTotalFen: facts.confirmedTotalFen,
    ...(decision.draftChangedSinceSave ? { draftChangedSinceSave: true } : {}),
    ...(facts.dueAt ? { dueAt: facts.dueAt } : {}),
    ...(options.includeFollowUpPreview ? { followUpPreview: buildFollowUpPreview(facts, decision) } : {}),
  };
}

export function readReviewFacts(
  db: DatabaseSync,
  identity: Identity,
  tripId: string,
  options: {
    checkedAt?: string;
    dueAt?: string | null;
    manualCheck?: boolean;
    strategyVersion?: string;
    includeFollowUpPreview?: boolean;
  } = {},
): ReadReviewBundle {
  // Always authorize trip ownership first (throws 404 for cross-tenant or other-employee trips).
  const trip = tripDetail(db, identity, tripId);
  const checkedAt = options.checkedAt ?? new Date().toISOString();
  const strategyVersion = options.strategyVersion ?? 'return-review-v1';
  const tenantCfg = readTenantConfig(db, identity.tenantId);

  let precheck: ReceiptPrecheck | null = null;
  let claim: ReimbursementDetail | null = null;
  let readError = false;

  try {
    claim = readOwnReimbursement(db, identity, trip.id);
    precheck = readReceiptPrecheck(db, identity, trip.id);
    if (claim?.status === 'returned' && precheck) {
      previewSupplements(db, identity, trip.id, precheck);
    }
  } catch {
    readError = true;
  }

  const pendingTripActionRow = db.prepare(`SELECT 1 FROM demo_trip_actions a
    JOIN demo_runs r ON r.id = a.run_id
    JOIN demo_sessions s ON s.id = r.session_id
    WHERE a.tenant_id = ? AND a.actor_id = ? AND s.trip_id = ? AND a.status = 'pending' LIMIT 1`)
    .get(identity.tenantId, identity.actorId, trip.id);

  const attachmentNameById = new Map((precheck?.attachments ?? []).map((a) => [a.id, a.name]));
  const attachmentKindById = new Map((precheck?.attachments ?? []).map((a) => [a.id, a.fact?.kind ?? 'unknown']));
  const processingCount = (precheck?.attachments ?? []).filter((a) => a.status === 'processing').length;

  const dueAt = options.dueAt === undefined ? computeReturnReviewDueAt(trip.endDate) : options.dueAt;

  const tripVersionRow = db.prepare('SELECT version FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
    .get(identity.tenantId, identity.actorId, trip.id) as { version: number } | undefined;
  const facts: ReviewFacts = {
    readError,
    tripId: trip.id,
    tripTitle: trip.title,
    tripVersion: Number(tripVersionRow?.version ?? precheck?.tripVersion ?? 1),
    endDate: trip.endDate,
    dueAt,
    checkedAt,
    manualCheck: options.manualCheck ?? true,
    strategyVersion,
    requirePairedTaxiSheet: tenantCfg.policyConfig.requirePairedTaxiSheet,
    policySnapshotId: precheck?.policySnapshotId ?? null,
    projectAvailableFen: precheck?.budget.projectAvailableFen ?? null,
    precheckVersion: precheck?.version ?? null,
    processingCount,
    confirmedTotalFen: precheck?.totalFen ?? 0,
    events: (precheck?.events ?? []).map((event) => ({
      id: event.id,
      category: event.category,
      date: event.date,
      amountFen: event.amountFen,
      eligibleFen: event.eligibleFen,
      status: event.status,
      missing: [...event.missing],
      conflicts: [...event.conflicts],
      pairStatus: event.pairStatus,
      evidenceKinds: event.evidence.map((e) => attachmentKindById.get(e.attachmentId) ?? e.kind),
    })),
    unlinked: (precheck?.unlinked ?? []).map((item) => ({
      attachmentId: item.attachmentId,
      name: attachmentNameById.get(item.attachmentId),
      amountFen: item.amountFen,
      reason: item.reason,
    })),
    warnings: (precheck?.warnings ?? []).map((w) => ({
      code: w.code,
      ...(w.eventId ? { eventId: w.eventId } : {}),
      ...(w.amountFen !== undefined ? { amountFen: w.amountFen } : {}),
    })),
    claim: claim ? {
      id: claim.id,
      version: claim.version,
      status: claim.status,
      precheckVersion: claim.snapshot.precheck.version,
      ...(claim.returnReason ? { returnReason: claim.returnReason } : {}),
      missingItems: [...claim.missingItems],
      annotations: (claim.itemAnnotations ?? []).map((ann) => ({
        targetType: ann.targetType,
        targetId: ann.targetId,
        reasonCode: ann.reasonCode,
        ...(ann.note ? { note: ann.note } : {}),
      })),
      hasPendingAction: Boolean(claim.pendingAction),
    } : null,
    pendingTripAction: Boolean(pendingTripActionRow),
  };

  const decision = decideReturnReview(facts);
  const card = projectReviewCard(facts, decision, { includeFollowUpPreview: options.includeFollowUpPreview });
  return { facts, decision, card, precheck, claim };
}

/**
 * Read-only single-item explanation bound strictly to the turn's factKey and 1-based index.
 * Returns { found: false } if index is out of bounds or factKey no longer matches.
 */
export function buildIssueDetail(
  facts: ReviewFacts,
  decision: ReviewDecision,
  expectedFactKey: string,
  index: number,
): IssueDetailResult {
  if (decision.factKey !== expectedFactKey) {
    return { found: false, factKey: decision.factKey };
  }
  const sortedEvents = [...facts.events].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id.localeCompare(b.id));
  const event = sortedEvents[index - 1];
  if (!event) {
    const issue = decision.issues.find((item) => item.index === index);
    if (!issue) return { found: false, factKey: decision.factKey };
    return {
      found: true,
      factKey: decision.factKey,
      index,
      code: issue.code,
      label: issue.label,
      ...(issue.category ? { category: issue.category } : {}),
      ...(issue.date ? { date: issue.date } : {}),
      ...(issue.amountFen !== undefined ? { amountFen: issue.amountFen } : {}),
      nextStep: issue.detail ?? '请打开对应凭证核对',
    };
  }
  const cat = receiptCategoryLabels[event.category] ?? event.category;
  const hasInvoice = event.evidenceKinds.some((k) => ['taxi_receipt', 'hotel_invoice', 'flight_itinerary', 'rail_ticket', 'meal_receipt'].includes(k));
  const hasItinerarySheet = event.evidenceKinds.includes('itinerary_sheet');
  const pairIncomplete = event.pairStatus === 'incomplete_pair' || event.missing.includes('INCOMPLETE_PAIR') || (event.category === 'taxi' && event.missing.includes('itinerary_sheet'));
  const missingTexts = event.missing.map((m) => receiptEvidenceLabels[m] ?? m);
  const nextStep = pairIncomplete
    ? '已收到发票，但还缺对应的行程单，补传后即可继续核对。'
    : event.missing.length
      ? `请补充：${missingTexts.join('、')}。`
      : event.conflicts.length
        ? `请核对异常：${event.conflicts.map((c) => receiptEvidenceLabels[c] ?? c).join('、')}。`
        : event.status === 'ready'
          ? '材料已齐全，确认这笔费用后即可计入可报金额。'
          : '这笔费用已核对确认。';
  return {
    found: true,
    factKey: decision.factKey,
    index,
    code: pairIncomplete ? 'missing_itinerary_sheet' : event.missing[0] ?? event.conflicts[0] ?? event.status,
    label: `${cat}${event.date ? `（${event.date}）` : ''}`,
    category: cat,
    ...(event.date ? { date: event.date } : {}),
    amountFen: event.amountFen,
    status: event.status,
    missingCodes: [...event.missing],
    conflictCodes: [...event.conflicts],
    ...(event.pairStatus ? { pairStatus: event.pairStatus } : {}),
    hasInvoice,
    hasItinerarySheet,
    nextStep,
  };
}
