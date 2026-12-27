import { createHash } from 'node:crypto';
import type { IssueRef, ReviewActionKind, ReviewReason } from '@travelflow/shared/concierge';
import { receiptCategoryLabels, receiptEvidenceLabels, receiptKindLabels, returnReasonLabels, type ReturnReasonCode } from '@travelflow/shared/receipt';

export interface ReviewFactEvent {
  id: string;
  category: keyof typeof receiptCategoryLabels;
  date: string | null;
  amountFen: number;
  eligibleFen: number;
  status: 'confirmed' | 'ready' | 'blocked';
  missing: string[];
  conflicts: string[];
  pairStatus?: 'not_required' | 'complete' | 'incomplete_pair';
  evidenceKinds: string[];
}

export interface ReviewFactUnlinked {
  attachmentId: string;
  name?: string;
  amountFen: number | null;
  reason: 'excluded' | 'unreadable' | 'ambiguous' | 'orphan';
}

export interface ReviewFactAnnotation {
  targetType: 'event' | 'attachment';
  targetId: string;
  reasonCode: ReturnReasonCode;
  note?: string;
}

export interface ReviewFacts {
  accessRevoked?: boolean;
  readError?: boolean;
  tripId: string;
  tripTitle: string;
  tripVersion: number;
  endDate: string;
  dueAt: string | null;
  checkedAt: string;
  manualCheck?: boolean;
  strategyVersion: string;
  requirePairedTaxiSheet: boolean;
  policySnapshotId: string | null;
  projectAvailableFen: number | null;
  precheckVersion: string | null;
  processingCount: number;
  confirmedTotalFen: number;
  events: ReviewFactEvent[];
  unlinked: ReviewFactUnlinked[];
  warnings: { code: string; eventId?: string; amountFen?: number }[];
  claim: {
    id: string;
    version: number;
    status: 'draft' | 'submitted' | 'in_review' | 'returned' | 'resubmitted' | 'approved';
    precheckVersion: string;
    returnReason?: string;
    missingItems: string[];
    annotations: ReviewFactAnnotation[];
    hasPendingAction: boolean;
  } | null;
  pendingTripAction?: boolean;
}

export interface ReviewDecision {
  reason: ReviewReason;
  nextKind: ReviewActionKind;
  headline: string;
  summary: string;
  primaryLabel: string;
  primaryHref: string;
  issues: IssueRef[];
  issueCount: number;
  previewReady: boolean;
  draftChangedSinceSave: boolean;
  unconfirmedCount: number;
  wakeOn: 'none' | 'time' | 'event' | 'user';
  nextAt: string | null;
  factKey: string;
}

function moneyYuan(fen: number) {
  const value = fen / 100;
  return `¥${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(2)}`;
}

/**
 * Computes the next scheduled return-review check instant: next calendar day 09:00 Asia/Shanghai.
 */
export function computeReturnReviewDueAt(endDate: string): string {
  const ms = Date.parse(`${endDate}T00:00:00+08:00`);
  if (!Number.isFinite(ms)) return `${endDate}T09:00:00+08:00`;
  const next = new Date(ms + 86_400_000);
  const ymd = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(next);
  return `${ymd}T09:00:00+08:00`;
}

/**
 * Deterministic SHA-256 fingerprint over sorted decision-relevant business facts.
 * Excludes current wall-clock ms / random IDs so repeated checks on unchanged facts stay stable.
 */
export function computeFactKey(facts: ReviewFacts): string {
  const duePassed = facts.dueAt ? Date.parse(facts.checkedAt) >= Date.parse(facts.dueAt) : true;
  const canonical = {
    accessRevoked: Boolean(facts.accessRevoked),
    readError: Boolean(facts.readError),
    tripId: facts.tripId,
    tripVersion: facts.tripVersion,
    endDate: facts.endDate,
    dueAt: facts.dueAt,
    duePassed,
    strategyVersion: facts.strategyVersion,
    requirePairedTaxiSheet: facts.requirePairedTaxiSheet,
    policySnapshotId: facts.policySnapshotId,
    projectAvailableFen: facts.projectAvailableFen,
    precheckVersion: facts.precheckVersion,
    processingCount: facts.processingCount,
    confirmedTotalFen: facts.confirmedTotalFen,
    pendingTripAction: Boolean(facts.pendingTripAction),
    claim: facts.claim
      ? {
          id: facts.claim.id,
          version: facts.claim.version,
          status: facts.claim.status,
          precheckVersion: facts.claim.precheckVersion,
          missingItems: [...facts.claim.missingItems].sort(),
          annotations: [...facts.claim.annotations]
            .map((a) => `${a.targetType}:${a.targetId}:${a.reasonCode}:${a.note ?? ''}`)
            .sort(),
          hasPendingAction: facts.claim.hasPendingAction,
        }
      : null,
    events: [...facts.events]
      .map((e) => ({
        id: e.id,
        category: e.category,
        date: e.date,
        amountFen: e.amountFen,
        eligibleFen: e.eligibleFen,
        status: e.status,
        missing: [...e.missing].sort(),
        conflicts: [...e.conflicts].sort(),
        pairStatus: e.pairStatus ?? 'not_required',
        evidenceKinds: [...e.evidenceKinds].sort(),
      }))
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id.localeCompare(b.id)),
    unlinked: [...facts.unlinked]
      .filter((u) => u.reason !== 'excluded')
      .map((u) => ({ attachmentId: u.attachmentId, amountFen: u.amountFen, reason: u.reason }))
      .sort((a, b) => a.attachmentId.localeCompare(b.attachmentId)),
    warnings: [...facts.warnings]
      .map((w) => `${w.code}:${w.eventId ?? ''}:${w.amountFen ?? ''}`)
      .sort(),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function buildEventIssues(tripId: string, events: ReviewFactEvent[], unlinked: ReviewFactUnlinked[]): IssueRef[] {
  const base = `/trips/${encodeURIComponent(tripId)}`;
  const issues: IssueRef[] = [];
  const sortedEvents = [...events].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id.localeCompare(b.id));

  for (const event of sortedEvents) {
    const cat = receiptCategoryLabels[event.category] ?? event.category;
    const isIncompletePair = event.pairStatus === 'incomplete_pair'
      || event.missing.includes('INCOMPLETE_PAIR')
      || (event.category === 'taxi' && event.missing.includes('itinerary_sheet'));

    // Deduplication invariant: for the same event, pairStatus=incomplete_pair,
    // INCOMPLETE_PAIR, and itinerary_sheet collapse into ONE single actionable issue.
    if (isIncompletePair) {
      issues.push({
        index: issues.length + 1,
        code: 'missing_itinerary_sheet',
        label: `${cat}缺行程单`,
        category: cat,
        eventId: event.id,
        ...(event.date ? { date: event.date } : {}),
        amountFen: event.amountFen,
        detail: `${event.date ? `${event.date} ` : ''}${cat} ${moneyYuan(event.amountFen)}，已有发票但缺少对应行程单`,
        actionKind: 'open_upload',
        actionHref: `${base}#receipt-upload-section`,
      });
    }

    const otherMissing = event.missing.filter((code) => {
      if (isIncompletePair && (code === 'INCOMPLETE_PAIR' || code === 'itinerary_sheet')) return false;
      return true;
    });

    if (otherMissing.length) {
      const code = otherMissing[0]!;
      const text = otherMissing.map((m) => receiptEvidenceLabels[m] ?? m).join('、');
      issues.push({
        index: issues.length + 1,
        code,
        label: `${cat}${text}`,
        category: cat,
        eventId: event.id,
        ...(event.date ? { date: event.date } : {}),
        amountFen: event.amountFen,
        detail: `${event.date ? `${event.date} ` : ''}${cat} ${moneyYuan(event.amountFen)}：${text}`,
        actionKind: 'open_upload',
        actionHref: `${base}#receipt-upload-section`,
      });
    }

    if (event.conflicts.length) {
      const code = event.conflicts[0]!;
      const text = event.conflicts.map((c) => receiptEvidenceLabels[c] ?? c).join('、');
      issues.push({
        index: issues.length + 1,
        code,
        label: `${cat}${text}`,
        category: cat,
        eventId: event.id,
        ...(event.date ? { date: event.date } : {}),
        amountFen: event.amountFen,
        detail: `${event.date ? `${event.date} ` : ''}${cat} ${moneyYuan(event.amountFen)}：${text}`,
        actionKind: 'open_precheck',
        actionHref: `${base}#receipt-precheck`,
      });
    }
  }

  for (const item of unlinked) {
    // excluded attachments are intentionally dismissed by user and never create pending issues.
    if (item.reason === 'excluded') continue;
    const reasonText = { orphan: '未关联到消费', ambiguous: '有多个可能匹配', unreadable: '暂无法识别' }[item.reason];
    issues.push({
      index: issues.length + 1,
      code: `unlinked_${item.reason}`,
      label: item.name ? `${item.name}（${reasonText}）` : `未关联凭证（${reasonText}）`,
      attachmentId: item.attachmentId,
      ...(item.amountFen !== null ? { amountFen: item.amountFen } : {}),
      detail: item.amountFen !== null ? `${reasonText} · ${moneyYuan(item.amountFen)}，未计入可报金额` : `${reasonText}，未计入可报金额`,
      actionKind: 'open_precheck',
      actionHref: `${base}?attachment=${encodeURIComponent(item.attachmentId)}#receipt-precheck`,
    });
  }

  return issues;
}

function buildReadyExpenseIssues(tripId: string, events: ReviewFactEvent[]): IssueRef[] {
  const base = `/trips/${encodeURIComponent(tripId)}`;
  return [...events]
    .filter((e) => e.status === 'ready')
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.id.localeCompare(b.id))
    .map((e, idx) => {
      const cat = receiptCategoryLabels[e.category] ?? e.category;
      return {
        index: idx + 1,
        code: 'unconfirmed_expense',
        label: `待确认${cat}费用`,
        category: cat,
        eventId: e.id,
        ...(e.date ? { date: e.date } : {}),
        amountFen: e.amountFen,
        detail: `${e.date ? `${e.date} ` : ''}${cat} ${moneyYuan(e.amountFen)}，材料齐全，等待你确认`,
        actionKind: 'open_expense',
        actionHref: `${base}#expense-${encodeURIComponent(e.id)}`,
      };
    });
}

function addMs(iso: string, ms: number): string {
  const base = Date.parse(iso);
  return new Date((Number.isFinite(base) ? base : Date.now()) + ms).toISOString();
}

export function decideReturnReview(facts: ReviewFacts): ReviewDecision {
  const base = `/trips/${encodeURIComponent(facts.tripId)}`;
  const factKey = computeFactKey(facts);
  const unconfirmedCount = facts.events.filter((e) => e.status === 'ready').length;
  const evidenceIssues = buildEventIssues(facts.tripId, facts.events, facts.unlinked);
  const draftChangedSinceSave = Boolean(
    facts.claim && facts.claim.status === 'draft'
      && facts.precheckVersion && facts.claim.precheckVersion !== facts.precheckVersion,
  );

  // 1. Access revoked
  if (facts.accessRevoked) {
    return {
      reason: 'access_revoked', nextKind: 'none', headline: '暂无权限查看', summary: '当前账号无权查看这趟行程的核票状态。',
      primaryLabel: '返回首页', primaryHref: '/home', issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount: 0, wakeOn: 'none', nextAt: null, factKey,
    };
  }

  // 2. Approved
  if (facts.claim?.status === 'approved') {
    return {
      reason: 'approved', nextKind: 'open_reimbursement', headline: '审批通过',
      summary: '报销单已审批通过，本次核票跟进已完成。',
      primaryLabel: '查看审批单', primaryHref: `${base}#reimbursement`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount: 0, wakeOn: 'none', nextAt: null, factKey,
    };
  }

  // 3. Returned (takes priority over raw evidence gaps — including annotation-only returns!)
  if (facts.claim?.status === 'returned') {
    const missingNames = facts.claim.missingItems
      .map((kind) => receiptKindLabels[kind as keyof typeof receiptKindLabels] ?? '其他材料');
    const annotationSummary = facts.claim.annotations
      .map((a) => returnReasonLabels[a.reasonCode] + (a.note ? `：${a.note}` : ''));
    const detail = [...missingNames, ...annotationSummary].filter(Boolean).join('；')
      || facts.claim.returnReason
      || '请按财务退回要求补充材料';
    const returnedIssues: IssueRef[] = [];
    if (missingNames.length) {
      returnedIssues.push({
        index: 1, code: 'returned_missing', label: `退回必补：${missingNames.join('、')}`,
        caseId: facts.claim.id, detail: facts.claim.returnReason ?? detail,
        actionKind: 'open_supplements', actionHref: `${base}#supplements`,
      });
    }
    for (const ann of facts.claim.annotations) {
      returnedIssues.push({
        index: returnedIssues.length + 1,
        code: ann.reasonCode,
        label: returnReasonLabels[ann.reasonCode],
        caseId: facts.claim.id,
        ...(ann.targetType === 'event' ? { eventId: ann.targetId } : { attachmentId: ann.targetId }),
        detail: ann.note || returnReasonLabels[ann.reasonCode],
        actionKind: 'open_supplements',
        actionHref: `${base}#supplements`,
      });
    }
    if (!returnedIssues.length) {
      returnedIssues.push({
        index: 1, code: 'returned_review', label: '按退回说明补件',
        caseId: facts.claim.id, detail,
        actionKind: 'open_supplements', actionHref: `${base}#supplements`,
      });
    }
    return {
      reason: 'returned', nextKind: 'open_supplements', headline: '财务退回，请按批注补件',
      summary: detail, primaryLabel: '去补件', primaryHref: `${base}#supplements`,
      issues: returnedIssues, issueCount: returnedIssues.length,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount, wakeOn: 'user',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 4. Waiting on finance review
  if (facts.claim && ['submitted', 'resubmitted', 'in_review'].includes(facts.claim.status)) {
    const labelMap = { submitted: '已提交，等待财务审核', resubmitted: '补件已提交，等待复核', in_review: '财务审核中' } as const;
    return {
      reason: 'awaiting_review', nextKind: 'open_reimbursement', headline: labelMap[facts.claim.status as 'submitted' | 'resubmitted' | 'in_review'],
      summary: '材料审核期间暂不能更改，有新结果会更新状态。',
      primaryLabel: '查看进度', primaryHref: `${base}#reimbursement`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount: 0, wakeOn: 'event',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 5. Existing pending confirmation action
  if (facts.claim?.hasPendingAction || facts.pendingTripAction) {
    return {
      reason: 'confirm_existing', nextKind: 'open_approval', headline: '有待确认的操作',
      summary: facts.claim?.hasPendingAction ? '报销提交确认单已生成，请核对后确认。' : '有一项变更申请正在等待处理。',
      primaryLabel: '去确认', primaryHref: facts.claim?.hasPendingAction ? `${base}#reimbursement` : base,
      issues: [], issueCount: 0, previewReady: false, draftChangedSinceSave: false, unconfirmedCount,
      wakeOn: 'user', nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 6. Before due date (automatic ticks wait; manual checks still inspect)
  if (facts.dueAt && !facts.manualCheck && Date.parse(facts.checkedAt) < Date.parse(facts.dueAt)) {
    return {
      reason: 'before_due', nextKind: 'open_precheck', headline: '尚未到核票时间',
      summary: `计划结束次日（${facts.dueAt.slice(0, 10)} 09:00）后提醒核票，也可随时手动核对。`,
      primaryLabel: '查看凭证', primaryHref: `${base}#receipt-precheck`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave, unconfirmedCount, wakeOn: 'time', nextAt: facts.dueAt, factKey,
    };
  }

  // 7. Processing or read error
  if (facts.processingCount > 0) {
    return {
      reason: 'processing', nextKind: 'open_precheck', headline: '正在识别凭证',
      summary: `有 ${facts.processingCount} 份材料正在识别，完成后请重新核对。`,
      primaryLabel: '查看进度', primaryHref: `${base}#receipt-upload-section`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave, unconfirmedCount, wakeOn: 'event',
      nextAt: addMs(facts.checkedAt, 30_000), factKey,
    };
  }
  if (facts.readError) {
    return {
      reason: 'unavailable', nextKind: 'open_precheck', headline: '暂时无法读取材料',
      summary: '核票数据读取失败，请稍后重试（未判断为无缺项）。',
      primaryLabel: '重新查看', primaryHref: `${base}#receipt-precheck`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount: 0, wakeOn: 'event',
      nextAt: addMs(facts.checkedAt, 30_000), factKey,
    };
  }

  // 8. No evidence yet
  const activeUnlinked = facts.unlinked.filter((u) => u.reason !== 'excluded');
  if (!facts.events.length && !activeUnlinked.length) {
    return {
      reason: 'no_evidence', nextKind: 'open_upload', headline: '还没有上传凭证',
      summary: '上传发票、行程单或账单后，这里会帮你核对缺项与可报金额。',
      primaryLabel: '上传凭证', primaryHref: `${base}#receipt-upload-section`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount: 0, wakeOn: 'user',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 9. Evidence gaps / conflicts / unlinked items
  if (evidenceIssues.length) {
    const first = evidenceIssues[0]!;
    return {
      reason: 'resolve_evidence', nextKind: first.actionKind,
      headline: evidenceIssues.length === 1 ? first.label : `有 ${evidenceIssues.length} 项材料待处理`,
      summary: first.detail ?? '请先补齐或核对缺失与冲突材料。',
      primaryLabel: first.actionKind === 'open_upload' ? '去补充材料' : '去核对材料',
      primaryHref: first.actionHref ?? `${base}#receipt-precheck`,
      issues: evidenceIssues, issueCount: evidenceIssues.length,
      previewReady: false, draftChangedSinceSave, unconfirmedCount, wakeOn: 'user',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 10. Ready expenses waiting for employee confirmation
  if (unconfirmedCount > 0) {
    const readyIssues = buildReadyExpenseIssues(facts.tripId, facts.events);
    const first = readyIssues[0]!;
    return {
      reason: 'confirm_expense', nextKind: 'open_expense',
      headline: `有 ${unconfirmedCount} 笔费用待确认`,
      summary: first.detail ?? '材料已齐，请确认费用后保存草稿。',
      primaryLabel: '去确认费用', primaryHref: first.actionHref ?? `${base}#receipt-precheck`,
      issues: readyIssues, issueCount: readyIssues.length,
      previewReady: false, draftChangedSinceSave, unconfirmedCount, wakeOn: 'user',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 11. Existing draft claim
  if (facts.claim?.status === 'draft') {
    return {
      reason: 'review_draft', nextKind: 'open_reimbursement',
      headline: draftChangedSinceSave ? '凭证已更新，请核对报销草稿' : '报销草稿待提交',
      summary: draftChangedSinceSave
        ? `当前已确认可报 ${moneyYuan(facts.confirmedTotalFen)}，与草稿版本不同，请更新草稿后核对。`
        : `当前草稿可报 ${moneyYuan(facts.confirmedTotalFen)}，核对后可提交财务审核。`,
      primaryLabel: draftChangedSinceSave ? '更新并核对草稿' : '查看报销草稿',
      primaryHref: `${base}#reimbursement`, issues: [], issueCount: 0,
      previewReady: true, draftChangedSinceSave, unconfirmedCount: 0, wakeOn: 'user',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 12. Missing project or blocking warning
  if (facts.projectAvailableFen === null) {
    return {
      reason: 'review_required', nextKind: 'open_reimbursement',
      headline: '暂无法确认项目预算余额',
      summary: '请前往行程详情核对费用与预算说明。',
      primaryLabel: '查看行程核对', primaryHref: `${base}#reimbursement`, issues: [], issueCount: 0,
      previewReady: false, draftChangedSinceSave: false, unconfirmedCount: 0, wakeOn: 'user',
      nextAt: addMs(facts.checkedAt, 6 * 3600_000), factKey,
    };
  }

  // 13. All confirmed and ready for preview
  return {
    reason: 'preview', nextKind: 'open_preview',
    headline: `可预览报销 · ${moneyYuan(facts.confirmedTotalFen)}`,
    summary: facts.warnings.length
      ? `已核对费用合计 ${moneyYuan(facts.confirmedTotalFen)}，另有 ${facts.warnings.length} 项提醒，请在报销区核对后保存草稿。`
      : `已核对费用合计 ${moneyYuan(facts.confirmedTotalFen)}，可前往报销区保存草稿并确认送审。`,
    primaryLabel: '查看报销预览', primaryHref: `${base}#reimbursement`,
    issues: [], issueCount: 0, previewReady: true, draftChangedSinceSave: false, unconfirmedCount: 0,
    wakeOn: 'user', nextAt: null, factKey,
  };
}
