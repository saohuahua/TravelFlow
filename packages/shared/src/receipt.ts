import { z } from 'zod';
import type { PolicySection, PolicySource } from './policy.ts';
import { ReimbursementStatusSchema, type ApprovalProjection } from './protocol.ts';
import { TripActionCreateSchema } from './trip.ts';

export const receiptKinds = ['flight_order', 'flight_itinerary', 'flight_change', 'hotel_order', 'hotel_invoice',
  'payment', 'rail_ticket', 'taxi_receipt', 'itinerary_sheet', 'meal_receipt', 'unknown'] as const;
export const receiptKindLabels = {
  flight_order: '机票订单', flight_itinerary: '机票行程单', flight_change: '改签回执', hotel_order: '酒店订单',
  hotel_invoice: '酒店发票', payment: '支付记录', rail_ticket: '火车票', taxi_receipt: '打车票据',
  itinerary_sheet: '行程单', meal_receipt: '餐饮凭证', unknown: '未识别',
} as const;
export const invoiceSourceKinds = ['native_xml', 'native_ofd', 'native_pdf', 'vlm', 'text', 'pdf'] as const;
export type InvoiceSourceKind = (typeof invoiceSourceKinds)[number];
export const invoiceSourceKindLabels: Record<InvoiceSourceKind, string> = {
  native_xml: '数电XML直解', native_ofd: 'OFD原生直解', native_pdf: 'PDF直解', vlm: '视觉识图', text: '文本直解', pdf: 'PDF文本',
};
export const receiptSubtypes = ['standard', 'refund_fee', 'itinerary_sheet', 'aggregated_taxi'] as const;
export type ReceiptSubtype = (typeof receiptSubtypes)[number];
export const receiptSubtypeLabels: Record<ReceiptSubtype, string> = {
  standard: '常规票据', refund_fee: '退改签手续费', itinerary_sheet: '行程单', aggregated_taxi: '聚合打车电子发票',
};
export const paymentMethods = ['personal_advance', 'corporate_card', 'company_direct'] as const;
export type PaymentMethod = (typeof paymentMethods)[number];
export const paymentMethodLabels: Record<PaymentMethod, string> = {
  personal_advance: '个人垫付', corporate_card: '公司信用卡/月结', company_direct: '公司对公直付',
};
export const returnReasonCodes = [
  'MISSING_ITINERARY', 'TAX_ID_ERROR', 'OVER_CAP_NEED_APPROVAL',
  'BLURRY_IMAGE', 'DATE_MISMATCH', 'DUPLICATE_SUSPECT',
] as const;
export type ReturnReasonCode = (typeof returnReasonCodes)[number];
export const returnReasonLabels: Record<ReturnReasonCode, string> = {
  MISSING_ITINERARY: '缺少行程单/成对水单',
  TAX_ID_ERROR: '抬头/税号有误',
  OVER_CAP_NEED_APPROVAL: '超标需补充特批',
  BLURRY_IMAGE: '票面模糊无法核验',
  DATE_MISMATCH: '日期与行程不符',
  DUPLICATE_SUSPECT: '疑似重复报销',
};
export const auditRiskSignalCodes = [
  'OFF_ROUTE_CITY', 'ODD_HOUR_LOCAL_TAXI', 'ROUND_AMOUNT_CLUSTER',
  'SERIAL_INVOICE_NUMBER', 'PRE_TRIP_INVOICE',
] as const;
export type AuditRiskSignalCode = (typeof auditRiskSignalCodes)[number];
export const auditRiskSignalLabels: Record<AuditRiskSignalCode, string> = {
  OFF_ROUTE_CITY: '非出差城市消费',
  ODD_HOUR_LOCAL_TAXI: '异常时段本地打车',
  ROUND_AMOUNT_CLUSTER: '整额集中开票',
  SERIAL_INVOICE_NUMBER: '连号发票预警',
  PRE_TRIP_INVOICE: '出差前开票',
};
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
  taxFen: z.int().nonnegative().max(Math.floor(Number.MAX_SAFE_INTEGER / 64)).optional(),
  buyerTaxId: z.string().regex(/^[A-Z0-9]{10,25}$/i).optional(),
  sellerTaxId: z.string().regex(/^[A-Z0-9]{10,25}$/i).optional(),
  isRedOffset: z.boolean().optional(),
  isVoided: z.boolean().optional(),
  replacedByDocRef: reference.optional(),
  subtype: z.enum(receiptSubtypes).optional(),
  paymentMethod: z.enum(paymentMethods).optional(),
  occurredAt: z.string().max(40).optional(),
  confidence: z.enum(['high', 'low']),
  fieldConfidence: z.partialRecord(z.enum(['kind', 'serviceDate', 'endDate', 'subcategory', 'amountFen', 'orderRef', 'documentRef', 'paymentRef', 'route']), z.enum(['high', 'medium', 'low'])).optional(),
  locations: z.partialRecord(z.enum(['kind', 'serviceDate', 'endDate', 'subcategory', 'amountFen', 'orderRef', 'documentRef', 'paymentRef', 'route']), receiptLocation),
});
export type ReceiptFields = z.infer<typeof ReceiptFieldsSchema>;
export type ReceiptFact = ReceiptFields & { issues: string[] };
export type ReceiptMime = 'text/plain' | 'application/pdf' | 'image/png' | 'image/jpeg' | 'application/xml' | 'text/xml' | 'application/ofd';
export type ReceiptSource = { mode: 'local' | 'mock' | 'live'; provider: string; sourceKind?: InvoiceSourceKind; model?: string; fallbackFrom?: string };
export type ReceiptExtraction = { status: 'ready' | 'needs_review' | 'failed'; source: ReceiptSource; fact?: ReceiptFact; errorCode?: string };
export interface ReceiptAttachment {
  id: string;
  name: string;
  mime: ReceiptMime;
  size: number;
  status: ReceiptExtraction['status'] | 'processing';
  attempt: number;
  source?: ReceiptSource;
  sourceKind?: InvoiceSourceKind;
  fact?: ReceiptFact;
  errorCode?: string;
  isRedOffset?: boolean;
  isVoided?: boolean;
  replacedByDocRef?: string;
  replacedByAttachmentId?: string;
  subtype?: ReceiptSubtype;
  paymentMethod?: PaymentMethod;
  pairStatus?: 'not_required' | 'complete' | 'incomplete_pair';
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
  paymentMethod?: PaymentMethod;
  pairStatus?: 'not_required' | 'complete' | 'incomplete_pair';
  subtype?: ReceiptSubtype;
  replacedByDocRef?: string;
}
export const receiptCategoryLabels = { flight: '机票', rail: '火车', hotel: '酒店', taxi: '打车', meal: '餐补与招待' } as const;
export const receiptEvidenceLabels: Record<string, string> = {
  flight_itinerary: '缺机票行程单', hotel_invoice: '缺酒店发票', service_date: '缺服务日期', amount: '缺有效金额', reference: '缺票据或订单号',
  INCOMPLETE_PAIR: '打车电子发票缺少匹配行程单', itinerary_sheet: '缺打车行程单',
  refund_fee: '退改签手续费', red_offset_replaced: '旧票已红冲/作废并关联新票',
  amount_mismatch: '金额不一致', date_mismatch: '日期不一致', route_mismatch: '线路不一致', duplicate_document: '疑似重复凭证',
  needs_review: '字段待核对', type_mismatch: '凭证类型与事件不符', amount_out_of_range: '费用金额超出范围',
  trip_budget_exceeded: '超行程预算', project_budget_insufficient: '项目余额不足', change_approval_missing: '未找到已通过的事前变更审批',
  hotel_policy_incomplete: '住宿标准待核对', hotel_cap_exceeded: '超过住宿标准',
  historical_duplicate: '在本项目或本人历史中发现已报销凭证', shared_payment: '同一支付被关联到多个费用事件',
  category_policy_incomplete: '类别标准待核对', receipt_cap_exceeded: '超过制度限额', entertainment_approval_required: '招待费用需财务确认',
  RANDOM_AUDIT_HOLD: '随机抽检锁定',
  ...auditRiskSignalLabels,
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
export interface SettlementSplit {
  totalCompanyCostFen: number;
  employeeReimburseFen: number;
  corporateCardFen: number;
  companyDirectFen: number;
}
export interface AllowanceDayDetail {
  date: string;
  dayType: 'single' | 'departure' | 'middle' | 'return';
  coefficient: number;
  baseFen: number;
  hostedMeals: ('breakfast' | 'lunch' | 'dinner')[];
  deductionFen: number;
  finalFen: number;
}
export interface AllowanceBreakdown {
  startAt: string;
  endAt: string;
  dailyRateFen: number;
  totalFen: number;
  days: AllowanceDayDetail[];
  formulaVersion: 'allowance-v1';
}
export const AllowanceInputSchema = z.strictObject({
  startAt: z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/),
  endAt: z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/),
  dailyRateFen: z.int().nonnegative().max(1_000_000).default(10_000),
  hostedMeals: z.array(z.strictObject({
    date: z.iso.date(),
    meal: z.enum(['breakfast', 'lunch', 'dinner']),
  })).max(90).default([]),
});
export type AllowanceInput = z.infer<typeof AllowanceInputSchema>;
export const PaymentOverrideSchema = z.strictObject({
  eventId: z.string().min(1).max(160),
  paymentMethod: z.enum(paymentMethods),
});
export interface BillRecord {
  id: string;
  channel: 'wechat' | 'alipay' | 'bank' | 'other';
  txDate: string;
  amountFen: number;
  merchant: string;
  paymentRef?: string;
  matchedAttachmentId?: string | null;
  matchScore?: number | null;
  rawSummary?: string;
}
export interface BillMatchSuggestion {
  billId: string;
  attachmentId: string;
  attachmentName: string;
  deltaDays: number;
  amountFen: number;
  score: number;
  reason: string;
}
export const BillImportSchema = z.strictObject({
  rawText: z.string().trim().min(1).max(20_000),
  channel: z.enum(['wechat', 'alipay', 'bank', 'other']).optional(),
});
export const RedOffsetLinkSchema = z.strictObject({
  oldAttachmentId: z.string().uuid(),
  newAttachmentId: z.string().uuid().optional(),
  replacedByDocRef: reference.optional(),
  markType: z.enum(['red_offset', 'voided']).default('red_offset'),
});
export interface AuditRiskSignal {
  code: AuditRiskSignalCode;
  severity: 'warn' | 'high';
  message: string;
  targetIds: string[];
}
export const ItemAnnotationSchema = z.strictObject({
  targetType: z.enum(['event', 'attachment']),
  targetId: z.string().trim().min(1).max(160),
  reasonCode: z.enum(returnReasonCodes),
  note: z.string().trim().max(240).optional(),
});
export type ItemAnnotation = z.infer<typeof ItemAnnotationSchema>;
export interface AiAuditBriefPoint {
  text: string;
  anchorType: 'event' | 'attachment' | 'policy' | 'risk';
  anchorId: string;
  anchorLabel: string;
}
export interface AiAuditBrief {
  headline: string;
  points: AiAuditBriefPoint[];
  mode: 'deterministic' | 'live' | 'mock';
  generatedAt: string;
}
export interface SmartWalletItem {
  id: string;
  itemKind: 'receipt_file' | 'bill_text' | 'plan_text' | 'xml' | 'ofd' | 'pdf' | 'image';
  name: string;
  mime: string;
  sizeBytes: number;
  sourceKind: InvoiceSourceKind;
  status: 'unassigned' | 'assigned' | 'dismissed' | 'failed';
  detected: Record<string, unknown>;
  warnings: string[];
  recommendedTripId?: string | null;
  recommendedConfidence?: number | null;
  assignedTripId?: string | null;
  assignedAttachmentId?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export const SmartWalletAssignSchema = z.strictObject({
  itemIds: z.array(z.string().uuid()).min(1).max(20),
  tripId: z.string().trim().min(1).max(160),
});
export const SmartWalletTextSchema = z.strictObject({
  text: z.string().trim().min(1).max(20_000),
  name: z.string().trim().max(120).optional(),
});
export const BatchPreReviewSchema = z.strictObject({
  cases: z.array(z.strictObject({
    caseId: z.string().uuid(),
    expectedVersion: z.int().positive(),
    snapshotNo: z.int().positive(),
    payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  })).min(1).max(50),
  samplingRateBps: z.int().min(0).max(10_000).optional(),
  samplingSeed: z.string().trim().min(1).max(80).optional(),
});
export interface BatchPreReviewResult {
  batchId: string;
  samplingSeed: string;
  samplingRateBps: number;
  approvedCaseIds: string[];
  heldCaseIds: string[];
  kickedCases: { caseId: string; reasons: string[] }[];
  createdAt: string;
}
export interface DuplicateComparePair {
  key: string;
  reason: string;
  left: { caseId: string; tripId: string; tripTitle: string; attachmentId: string; name: string; serviceDate?: string; amountFen?: number; documentRef?: string; paymentRef?: string };
  right: { caseId: string; tripId: string; tripTitle: string; attachmentId: string; name: string; serviceDate?: string; amountFen?: number; documentRef?: string; paymentRef?: string };
}
export interface ReceiptPrecheck extends ReceiptLedger {
  supplementChecks?: SupplementCheck[];
  reconciliation?: Reconciliation;
  settlement?: SettlementSplit;
  allowance?: AllowanceBreakdown | null;
  billSuggestions?: BillMatchSuggestion[];
  riskSignals?: AuditRiskSignal[];
  incompletePairCount?: number;
  defaultDailyAllowanceFen?: number;
  requirePairedTaxiSheet?: boolean;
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
  itemAnnotations: z.array(ItemAnnotationSchema).max(24).optional(),
});
export const UnifiedActionCreateSchema = z.union([TripActionCreateSchema, ReimbursementActionSchema]);
export const FinanceQueueFilter = z.strictObject({
  status: ReimbursementStatusSchema.exclude(['draft']).optional(),
  pool: z.enum(['all', 'green', 'risk', 'held']).optional(),
});
export const FinancePolicyAnchorSchema = z.strictObject({ version: z.string().min(1).max(160), anchor: z.string().min(1).max(160) });
export interface FinancePolicyAnchor { source: PolicySource; section: PolicySection }
export type ReimbursementStatus = z.infer<typeof ReimbursementStatusSchema>;
export const reimbursementStatusLabels = { draft: '草稿', submitted: '已提交', in_review: '财务审核中',
  approved: '审批通过', returned: '待补件', resubmitted: '补件已提交' } as const;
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
  snapshotNo?: number;
  payloadHash?: string;
  settlement?: SettlementSplit;
  riskSignals?: AuditRiskSignal[];
  greenPoolEligible?: boolean;
  randomAuditHold?: boolean;
  samplingSeed?: string | null;
}
export interface ReimbursementSnapshot { number: number; precheck: ReceiptPrecheck; createdAt: string }
export interface ReimbursementDetail extends ReimbursementSummary {
  snapshot: ReimbursementSnapshot;
  previousSnapshot?: ReimbursementSnapshot;
  pendingAction?: ApprovalProjection;
  returnReason?: string;
  missingItems: string[];
  itemAnnotations?: ItemAnnotation[];
  riskSignals?: AuditRiskSignal[];
  greenPoolEligible?: boolean;
  randomAuditHold?: boolean;
  samplingSeed?: string | null;
  aiBrief?: AiAuditBrief | null;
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
