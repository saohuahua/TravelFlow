import { z } from 'zod';
import type { PolicySection, PolicySource } from './policy.ts';
import { ReimbursementStatusSchema, type ApprovalProjection } from './protocol.ts';
import { TripActionCreateSchema } from './trip.ts';

export const receiptKinds = ['flight_order', 'flight_itinerary', 'flight_change', 'hotel_order', 'hotel_invoice',
  'payment', 'rail_ticket', 'taxi_receipt', 'meal_receipt', 'unknown'] as const;
export const receiptKindLabels = {
  flight_order: '机票订单', flight_itinerary: '机票行程单', flight_change: '改签回执', hotel_order: '酒店订单',
  hotel_invoice: '酒店发票', payment: '支付记录', rail_ticket: '火车票', taxi_receipt: '打车票据', meal_receipt: '餐饮凭证', unknown: '未识别',
} as const;
const reference = z.string().regex(/^[\p{L}\p{N} _./-]{1,80}$/u);
const position = z.number().min(0).max(1);
const receiptLocation = z.strictObject({ page: z.int().min(1).max(12), line: z.int().positive().optional(),
  region: z.tuple([position, position, position, position]).refine(([x, y, width, height]) =>
    width > 0 && height > 0 && x + width <= 1 && y + height <= 1).optional() });

export const ReceiptFieldsSchema = z.strictObject({
  kind: z.enum(receiptKinds),
  serviceDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  subcategory: z.enum(['economy', 'second', 'meal', 'entertainment']).optional(),
  amountFen: z.int().nonnegative().max(Math.floor(Number.MAX_SAFE_INTEGER / 64)).optional(),
  orderRef: reference.optional(),
  documentRef: reference.optional(),
  paymentRef: reference.optional(),
  route: reference.optional(),
  confidence: z.enum(['high', 'low']),
  locations: z.partialRecord(z.enum(['kind', 'serviceDate', 'endDate', 'subcategory', 'amountFen', 'orderRef', 'documentRef', 'paymentRef', 'route']), receiptLocation),
});
export type ReceiptFields = z.infer<typeof ReceiptFieldsSchema>;
export type ReceiptFact = ReceiptFields & { issues: string[] };
export type ReceiptMime = 'text/plain' | 'application/pdf' | 'image/png' | 'image/jpeg';
export type ReceiptSource = { mode: 'local' | 'mock' | 'live'; provider: string; model?: string; fallbackFrom?: string };
export type ReceiptExtraction = { status: 'ready' | 'needs_review' | 'failed'; source: ReceiptSource; fact?: ReceiptFact; errorCode?: string };
export interface ReceiptAttachment {
  id: string;
  name: string;
  mime: ReceiptMime;
  size: number;
  status: ReceiptExtraction['status'] | 'processing';
  attempt: number;
  source?: ReceiptSource;
  fact?: ReceiptFact;
  errorCode?: string;
}

export const ReceiptRetrySchema = z.strictObject({ expectedAttempt: z.int().positive() });
const evidenceId = z.string().uuid();
const evidenceVersion = z.string().regex(/^[a-f0-9]{64}$/);
const manualFields = ReceiptFieldsSchema.omit({ confidence: true, locations: true });
export const EvidenceChangeSchema = z.strictObject({
  expectedVersion: evidenceVersion,
  change: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('confirm'), eventId: evidenceId }),
    z.strictObject({ kind: z.literal('link'), attachmentId: evidenceId, eventId: evidenceId.nullable() }),
    z.strictObject({ kind: z.literal('fields'), attachmentId: evidenceId, fields: manualFields }),
  ]),
});
export type EvidenceChange = z.infer<typeof EvidenceChangeSchema>;
export interface ReceiptCorrection {
  attachmentId: string;
  eventId?: string | null;
  fields?: z.infer<typeof manualFields>;
  attempt?: number;
}
export interface ReceiptEvent {
  id: string;
  category: 'flight' | 'rail' | 'hotel' | 'taxi' | 'meal';
  date: string | null;
  endDate?: string;
  subcategory?: ReceiptFields['subcategory'];
  amountFen: number;
  eligibleFen: number;
  status: 'confirmed' | 'ready' | 'blocked';
  missing: string[];
  conflicts: string[];
  evidence: { attachmentId: string; kind: ReceiptFields['kind']; manual: boolean }[];
  fingerprint: string;
  claimKeys: string[];
}
export const receiptCategoryLabels = { flight: '机票', rail: '火车', hotel: '酒店', taxi: '打车', meal: '餐补与招待' } as const;
export const receiptEvidenceLabels: Record<string, string> = {
  flight_itinerary: '缺机票行程单', hotel_invoice: '缺酒店发票', service_date: '缺服务日期', amount: '缺有效金额', reference: '缺票据或订单号',
  amount_mismatch: '金额不一致', date_mismatch: '日期不一致', route_mismatch: '线路不一致', duplicate_document: '疑似重复凭证',
  needs_review: '字段待核对', type_mismatch: '凭证类型与事件不符', amount_out_of_range: '费用金额超出范围',
  trip_budget_exceeded: '超行程预算', project_budget_insufficient: '项目余额不足', change_approval_missing: '未找到已通过的事前变更审批',
  hotel_policy_incomplete: '住宿标准待核对', hotel_cap_exceeded: '超过住宿标准',
  historical_duplicate: '在本项目或本人历史中发现已报销凭证', shared_payment: '同一支付被关联到多个费用事件',
  category_policy_incomplete: '类别标准待核对', receipt_cap_exceeded: '超过制度限额', entertainment_approval_required: '招待费用需财务确认',
};
export interface ReceiptLedger {
  events: ReceiptEvent[];
  unlinked: { attachmentId: string; amountFen: number | null; reason: 'excluded' | 'unreadable' | 'ambiguous' | 'orphan' }[];
  totalFen: number;
}
export type CostSplit = { transportFen: number; hotelFen: number; incidentalsFen: number };
export type ApprovedCost = CostSplit & {
  tripVersion: number; baselineFen: number; totalFen: number; scenario: string;
  calculationId: string; runId: string; alternativeFen?: number;
};
export interface Reconciliation {
  baselineFen: number | null; approvedFen: number | null; actualFen: number | null;
  changeFen: number | null; deltaFen: number | null; partial: boolean;
  chain: ApprovedCost[]; ambiguous: boolean; pending: boolean;
  lines: { category: keyof CostSplit | 'unallocated'; baselineFen: number | null; approvedFen: number | null;
    actualFen: number | null; eligibleFen: number | null; deltaFen: number | null; eventIds: string[]; evidenceIds: string[];
    status: 'missing' | 'conflict' | 'ambiguous' | 'grouped' }[];
}
export interface SupplementCheck {
  kind: string; targetRef?: string; eventId?: string;
  state: 'missing' | 'processing' | 'ambiguous' | 'matched';
  evidenceIds: string[]; otherOrders: string[];
}
export interface ReceiptPrecheck extends ReceiptLedger {
  supplementChecks?: SupplementCheck[];
  reconciliation?: Reconciliation;
  version: string;
  attachments: ReceiptAttachment[];
  /** Active attempt only. Original fields and source locations remain on attachments. */
  corrections?: Record<string, NonNullable<ReceiptCorrection['fields']>>;
  tripVersion: number;
  policySnapshotId: string | null;
  budget: { tripBudgetFen: number; projectAvailableFen: number | null; additionalNeededFen: number };
  warnings: { code: string; eventId?: string; amountFen?: number }[];
  policy: { eventId: string; capFen: number | null; sources: PolicySource[] }[];
}

export const DraftReimbursementSchema = z.strictObject({
  expectedEvidenceVersion: evidenceVersion,
  expectedVersion: z.int().positive().optional(),
});
export const reimbursementCommands = ['reimbursement.submit', 'reimbursement.claim', 'reimbursement.return',
  'reimbursement.resubmit', 'reimbursement.approve'] as const;
export const ReimbursementActionSchema = z.strictObject({
  kind: z.enum(reimbursementCommands), caseId: evidenceId, expectedVersion: z.int().positive(),
  expectedEvidenceVersion: evidenceVersion.optional(), reason: z.string().trim().min(1).max(500).optional(),
  missingItems: z.array(z.enum([...receiptKinds, 'other'])).max(12).optional(),
});
export const UnifiedActionCreateSchema = z.union([TripActionCreateSchema, ReimbursementActionSchema]);
export const FinanceQueueFilter = z.strictObject({ status: ReimbursementStatusSchema.exclude(['draft']).optional() });
export const FinancePolicyAnchorSchema = z.strictObject({ version: z.string().min(1).max(160), anchor: z.string().min(1).max(160) });
export interface FinancePolicyAnchor { source: PolicySource; section: PolicySection }
export type ReimbursementStatus = z.infer<typeof ReimbursementStatusSchema>;
export const reimbursementStatusLabels = { draft: '草稿', submitted: '已提交', in_review: '审核中',
  approved: '已通过', returned: '待补件', resubmitted: '已补件' } as const;
export type ReimbursementAction = z.infer<typeof ReimbursementActionSchema>;
export type DraftReimbursement = z.infer<typeof DraftReimbursementSchema>;
export interface ReimbursementSummary {
  id: string;
  tripId: string;
  tripTitle: string;
  version: number;
  status: ReimbursementStatus;
  totalFen: number;
  updatedAt: string;
}
export interface ReimbursementSnapshot { number: number; precheck: ReceiptPrecheck; createdAt: string }
export interface ReimbursementDetail extends ReimbursementSummary {
  snapshot: ReimbursementSnapshot;
  previousSnapshot?: ReimbursementSnapshot;
  pendingAction?: ApprovalProjection;
  returnReason?: string;
  missingItems: string[];
  supplementChecks?: SupplementCheck[];
  canReview: boolean;
}
export interface ReimbursementReceipt {
  actionId: string;
  status: Exclude<ApprovalProjection['status'], 'pending'>;
  caseId: string;
  caseVersion?: number;
  caseStatus?: ReimbursementStatus;
}
