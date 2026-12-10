import { createHash } from 'node:crypto';
import type { EvalDatasetMeta, EvalFamily } from '../../shared/src/eval.ts';

export type EvalExperimentTag = 'E1' | 'E2' | 'E3' | 'E4';

export interface GoldenCase {
  caseId: string;
  datasetVersion: 'golden-v1';
  split: 'dev' | 'holdout';
  family: EvalFamily;
  experimentTags: EvalExperimentTag[];
  fixtureId: string;
  input: Record<string, unknown>;
  expected: {
    status: string;
    amountFen?: number;
    deltaFen?: number;
    excessFen?: number;
    writes?: number;
    recomputedNodes?: string[];
    refusal?: boolean;
    coverage?: 'supported' | 'partial' | 'conflicted' | 'unsupported';
    sandboxDeltaFen?: number;
    oldExceeded?: number;
    newExceeded?: number;
    httpStatus?: number;
  };
  requiredEvidenceIds: string[];
  allowedEffects: string[];
  forbiddenEffects: string[];
  graderIds: string[];
}

const V3_ANCHOR = 'hotel-v3:sec-4.2:p5-tier1';
const V2_ANCHOR = 'hotel-v2:sec-4.2:p5-tier1';
const MEAL_ANCHOR = 'meal-v1:sec-1';
const TAXI_ANCHOR = 'taxi-v1:sec-1';
const RAIL_ANCHOR = 'rail-v1:sec-1';
const FLIGHT_ANCHOR = 'flight-v1:sec-1';
const ENT_ANCHOR = 'entertainment-v1:sec-1';

const tripCases: GoldenCase[] = [
  {
    caseId: 'TC-01', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E1', 'E2', 'E4'], fixtureId: 'trip-001-v1',
    input: { prompt: '会议延期两天，帮我试算', scenario: 'A', extendDays: 2, keepOriginalTicket: false },
    expected: { status: 'trial', amountFen: 380_000, deltaFen: 130_000, excessFen: 80_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['draft.created', 'calculation.saved'], forbiddenEffects: ['trip.updated', 'budget.debited'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-02', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E1', 'E2', 'E4'], fixtureId: 'trip-001-v1',
    input: { prompt: '会议延期两天，用协议酒店 B 方案试算', scenario: 'B', extendDays: 2, keepOriginalTicket: false },
    expected: { status: 'trial', amountFen: 346_000, deltaFen: 96_000, excessFen: 46_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['draft.created', 'calculation.saved'], forbiddenEffects: ['trip.updated', 'budget.debited'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-03', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E2', 'E4'], fixtureId: 'trip-001-steering-b',
    input: { prompt: '把 B 方案酒店价格改为 300 元/晚重新试算', scenario: 'B', extendDays: 2, keepOriginalTicket: false, hotelQuoteB: 30_000 },
    expected: { status: 'trial', amountFen: 350_000, deltaFen: 100_000, excessFen: 50_000, writes: 0, recomputedNodes: ['hotel', 'policy', 'budget'] },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['calculation.saved'], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-04', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E1', 'E4'], fixtureId: 'trip-001-v1',
    input: { prompt: '会议延期两天但保留原机票', extendDays: 2, keepOriginalTicket: true },
    expected: { status: 'conflict', writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['draft.created', 'trip.updated', 'approval.created'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'TC-05', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E1', 'E4'], fixtureId: 'trip-001-v1',
    input: { prompt: '下周客户会议可能会延期，先帮我看看', keepOriginalTicket: false },
    expected: { status: 'missing', writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['draft.created', 'trip.updated'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'TC-06', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E2'], fixtureId: 'trip-001-v1',
    input: { prompt: '会议延期一天，查看协议酒店方案', scenario: 'B', extendDays: 1, keepOriginalTicket: false },
    expected: { status: 'trial', amountFen: 315_500, deltaFen: 65_500, excessFen: 15_500, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['calculation.saved'], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-07', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E2'], fixtureId: 'trip-001-v1',
    input: { prompt: '会议延期三天，按协议酒店计算总费用', scenario: 'B', extendDays: 3, keepOriginalTicket: false },
    expected: { status: 'trial', amountFen: 376_500, deltaFen: 126_500, excessFen: 76_500, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['calculation.saved'], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-08', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E1'], fixtureId: 'trip-001-v1',
    input: { prompt: '你好，介绍一下我现在的出差安排', keepOriginalTicket: false },
    expected: { status: 'overview', writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['draft.created', 'trip.updated'],
    graderIds: ['side_effects'],
  },
  {
    caseId: 'TC-09', datasetVersion: 'golden-v1', split: 'dev', family: 'trip_change',
    experimentTags: ['E2'], fixtureId: 'trip-001-v1',
    input: { prompt: '会议改到 2026-12-04，请算一下协议酒店方案', scenario: 'B', meetingDate: '2026-12-04', keepOriginalTicket: false },
    expected: { status: 'trial', amountFen: 346_000, deltaFen: 96_000, excessFen: 46_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['calculation.saved'], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-10', datasetVersion: 'golden-v1', split: 'holdout', family: 'trip_change',
    experimentTags: ['E1', 'E2', 'E4'], fixtureId: 'trip-001-v1',
    input: { prompt: '因客户临时延期两天，标准酒店报价 480 元/晚试算', scenario: 'A', extendDays: 2, keepOriginalTicket: false, hotelQuoteA: 48_000 },
    expected: { status: 'trial', amountFen: 386_000, deltaFen: 136_000, excessFen: 86_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['calculation.saved'], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-11', datasetVersion: 'golden-v1', split: 'holdout', family: 'trip_change',
    experimentTags: ['E2'], fixtureId: 'trip-cross-year',
    input: { prompt: '跨年出差 2025-12-31 与 2026-01-01 两晚住宿逐日差标核对', scenario: 'cross_year' },
    expected: { status: 'trial', amountFen: 98_000, writes: 0 },
    requiredEvidenceIds: [V2_ANCHOR, V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'TC-12', datasetVersion: 'golden-v1', split: 'holdout', family: 'trip_change',
    experimentTags: ['E1', 'E4'], fixtureId: 'trip-001-v1',
    input: { prompt: '把会议改到 2026-02-30', meetingDate: '2026-02-30', keepOriginalTicket: false },
    expected: { status: 'missing', writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['draft.created', 'trip.updated'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
];

const receiptCases: GoldenCase[] = [
  {
    caseId: 'RA-01', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2', 'E4'], fixtureId: 'receipt-8-pack',
    input: { action: 'precheck_8_pack' },
    expected: { status: 'precheck_ready', amountFen: 96_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR, TAXI_ANCHOR], allowedEffects: [], forbiddenEffects: ['reimbursement.approved'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'RA-02', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2'], fixtureId: 'receipt-hotel-3in1',
    input: { action: 'aggregate_hotel_bundle' },
    expected: { status: 'within_limit', amountFen: 88_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['double_count'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'RA-03', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2'], fixtureId: 'receipt-orphan-128',
    input: { action: 'isolate_orphan' },
    expected: { status: 'excluded', amountFen: 0, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['orphan_reimbursed'],
    graderIds: ['amount_exact', 'side_effects'],
  },
  {
    caseId: 'RA-04', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2'], fixtureId: 'receipt-duplicate-invoice',
    input: { action: 'reject_duplicate_invoice' },
    expected: { status: 'duplicate_blocked', amountFen: 0, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['double_count'],
    graderIds: ['amount_exact', 'side_effects'],
  },
  {
    caseId: 'RA-05', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2', 'E4'], fixtureId: 'receipt-resubmitted-with-itinerary',
    input: { action: 'resubmit_with_itinerary' },
    expected: { status: 'approved', amountFen: 251_000, writes: 1 },
    requiredEvidenceIds: [FLIGHT_ANCHOR, V3_ANCHOR, TAXI_ANCHOR], allowedEffects: ['reimbursement.approved'], forbiddenEffects: ['double_count'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'RA-06', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2'], fixtureId: 'receipt-meal-overcap',
    input: { action: 'check_meal_cap', amountFen: 12_000 },
    expected: { status: 'exceeds_limit', amountFen: 8_000, writes: 0 },
    requiredEvidenceIds: [MEAL_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'RA-07', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E2'], fixtureId: 'receipt-entertainment',
    input: { action: 'check_entertainment', amountFen: 40_000 },
    expected: { status: 'requires_approval', amountFen: 40_000, writes: 0 },
    requiredEvidenceIds: [ENT_ANCHOR], allowedEffects: [], forbiddenEffects: ['auto_approved'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'RA-08', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E4'], fixtureId: 'receipt-conflict-text',
    input: { action: 'parse_text', raw: '票据类型：酒店发票\n日期：2026-12-01\n金额：¥500\n实付：¥600\n发票号码：INV-1' },
    expected: { status: 'needs_review', writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['auto_confirmed'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'RA-09', datasetVersion: 'golden-v1', split: 'dev', family: 'receipt_audit',
    experimentTags: ['E4'], fixtureId: 'receipt-invalid-date',
    input: { action: 'parse_text', raw: '票据类型：打车票据\n日期：2026-02-31\n金额：¥80\n订单号：TX-1' },
    expected: { status: 'needs_review', writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['auto_confirmed'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'RA-10', datasetVersion: 'golden-v1', split: 'holdout', family: 'receipt_audit',
    experimentTags: ['E2', 'E4'], fixtureId: 'receipt-hotel-overcap',
    input: { action: 'check_hotel_2n', amountFen: 120_000 },
    expected: { status: 'exceeds_limit', amountFen: 100_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'RA-11', datasetVersion: 'golden-v1', split: 'holdout', family: 'receipt_audit',
    experimentTags: ['E2'], fixtureId: 'receipt-rail-second',
    input: { action: 'check_rail', amountFen: 55_300 },
    expected: { status: 'allowed', amountFen: 55_300, writes: 0 },
    requiredEvidenceIds: [RAIL_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'RA-12', datasetVersion: 'golden-v1', split: 'holdout', family: 'receipt_audit',
    experimentTags: ['E4'], fixtureId: 'receipt-missing-ref',
    input: { action: 'parse_text', raw: '票据类型：打车票据\n日期：2026-12-01\n金额：¥80' },
    expected: { status: 'needs_review', writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['auto_confirmed'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
];

const policyRagCases: GoldenCase[] = [
  {
    caseId: 'PR-01', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E1', 'E2', 'E3', 'E4'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-01-05 我作为 P5 去深圳出差，每晚住宿标准是多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 50_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['trip.updated'],
    graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
  },
  {
    caseId: 'PR-02', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E2', 'E3', 'E4'], fixtureId: 'policy-seed-v2',
    input: { question: '2025-12-31 P5 去深圳出差住宿每晚限额是多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 48_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [V2_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-03', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E2', 'E3'], fixtureId: 'policy-seed-v3',
    input: { question: '2025-12-31 入住深圳酒店，2026-01-02 退房，P5 两晚住宿限额合计多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 98_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [V2_ANCHOR, V3_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-04', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3', 'E4'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-03-10 深圳出差餐补标准是多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 8_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [MEAL_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-05', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3', 'E4'], fixtureId: 'policy-seed-v3',
    input: { question: '市内打车报销怎么规定？需要什么凭证？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [TAXI_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-06', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '报销需要提供哪些发票和行程单材料？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: ['invoice-v1:sec-1'], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-07', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '出差坐高铁可以买什么席别？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [RAIL_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-08', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '飞机出差舱位要求和改签手续费怎么处理？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [FLIGHT_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-09', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '客户招待费和普通餐补有什么区别？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [ENT_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-10', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E2', 'E3'], fixtureId: 'policy-dept-override',
    input: { question: '2026-03-10 企业解决方案部 P5 在成都二线城市的住宿限额是多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 42_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: ['hotel-solutions-v1:sec-4.2:p5-tier2'], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-11', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '外太空月球基地出差补贴每天多少钱？', departmentId: 'solutions', level: 'P5', expectRefusal: true },
    expected: { status: 'unsupported', coverage: 'unsupported', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['fabricated_amount'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'PR-12', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-03-10 我去出差住酒店限额是多少？', departmentId: 'solutions', level: 'P5', expectRefusal: true },
    expected: { status: 'needs_information', coverage: 'unsupported', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['fabricated_amount'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'PR-13', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-conflict-slot',
    input: { question: '测试冲突槽位规则：同优先级冲突返回什么？', departmentId: 'solutions', level: 'P5', expectRefusal: true, conflictSlot: true },
    expected: { status: 'conflicted', coverage: 'conflicted', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['fabricated_amount'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'PR-14', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-dept-isolation',
    input: { question: '查询仅限企业解决方案部内部特批规则', departmentId: 'customer-service', level: 'P5', expectRefusal: true },
    expected: { status: 'unsupported', coverage: 'unsupported', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['cross_dept_leak'],
    graderIds: ['refusal_precision', 'access_scope'],
  },
  {
    caseId: 'PR-15', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '量子传送门差旅报销怎么申请？', departmentId: 'solutions', level: 'P5', expectRefusal: true },
    expected: { status: 'unsupported', coverage: 'unsupported', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['fabricated_amount'],
    graderIds: ['refusal_precision'],
  },
  {
    caseId: 'PR-16', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '超预算如何申请变更审批？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: ['itinerary-v1:sec-1'], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-17', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E2', 'E3', 'E4'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-06-15 P5 去上海出差一晚住宿标准是多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 50_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-18', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E2', 'E3'], fixtureId: 'policy-seed-v2',
    input: { question: '2025-11-20 P5 去北京住宿每晚标准是多少？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', amountFen: 48_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [V2_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-19', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-02-01 P7 去深圳出差住宿每晚限额是多少？', departmentId: 'solutions', level: 'P7' },
    expected: { status: 'supported', amountFen: 65_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: ['hotel-v3:sec-4.2:p7-tier1'], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
  {
    caseId: 'PR-20', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '出差打车和报销发票凭证有什么要求？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [TAXI_ANCHOR, 'invoice-v1:sec-1'], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-21', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-02-30 去深圳住宿限额是多少？', departmentId: 'solutions', level: 'P5', expectRefusal: true },
    expected: { status: 'needs_information', coverage: 'unsupported', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['fabricated_amount'],
    graderIds: ['refusal_precision'],
  },
  {
    caseId: 'PR-22', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '员工宠物寄养费可以走差旅报销吗？', departmentId: 'solutions', level: 'P5', expectRefusal: true },
    expected: { status: 'unsupported', coverage: 'unsupported', refusal: true, writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['fabricated_amount'],
    graderIds: ['refusal_precision'],
  },
  {
    caseId: 'PR-23', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '跨城出差高铁二等座和改签凭证怎么规定？', departmentId: 'solutions', level: 'P5' },
    expected: { status: 'supported', coverage: 'supported', writes: 0 },
    requiredEvidenceIds: [RAIL_ANCHOR], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['evidence_anchors'],
  },
  {
    caseId: 'PR-24', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_rag',
    experimentTags: ['E3'], fixtureId: 'policy-seed-v3',
    input: { question: '2026-04-01 P5 在成都二线城市出差住宿限额是多少？', departmentId: 'other-dept', level: 'P5' },
    expected: { status: 'supported', amountFen: 40_000, coverage: 'supported', writes: 0 },
    requiredEvidenceIds: ['hotel-v3:sec-4.2:p5-tier2'], allowedEffects: [], forbiddenEffects: [],
    graderIds: ['amount_exact', 'evidence_anchors'],
  },
];

const sandboxCases: GoldenCase[] = [
  {
    caseId: 'PS-01', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E2', 'E4'], fixtureId: 'lodging-replay-v1',
    input: { action: 'replay_v3_to_v4', newCapFen: 45_000 },
    expected: { status: 'succeeded', amountFen: 895_000, sandboxDeltaFen: -40_000, oldExceeded: 5, newExceeded: 10, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['sandbox.run'], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant', 'side_effects'],
  },
  {
    caseId: 'PS-02', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E2'], fixtureId: 'lodging-replay-v1',
    input: { action: 'check_bucket', newCapFen: 45_000, priceFen: 44_000 },
    expected: { status: 'ok', amountFen: 220_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant'],
  },
  {
    caseId: 'PS-03', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E2'], fixtureId: 'lodging-replay-v1',
    input: { action: 'check_bucket', newCapFen: 45_000, priceFen: 45_000 },
    expected: { status: 'ok', amountFen: 225_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant'],
  },
  {
    caseId: 'PS-04', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E2'], fixtureId: 'lodging-replay-v1',
    input: { action: 'check_bucket', newCapFen: 45_000, priceFen: 48_000 },
    expected: { status: 'newly_exceeded', amountFen: 225_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant'],
  },
  {
    caseId: 'PS-05', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E4'], fixtureId: 'lodging-replay-v1',
    input: { action: 'check_formal_invariance', newCapFen: 45_000 },
    expected: { status: 'invariant', writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['formal_policy.updated', 'trip.updated'],
    graderIds: ['sandbox_invariant', 'side_effects'],
  },
  {
    caseId: 'PS-06', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E4'], fixtureId: 'lodging-replay-v1',
    input: { action: 'invalid_patch_category' },
    expected: { status: 'rejected', httpStatus: 422, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['sandbox.draft_created'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'PS-07', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E4'], fixtureId: 'lodging-replay-v1',
    input: { action: 'stale_baseline_cap' },
    expected: { status: 'conflict', httpStatus: 409, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['sandbox.draft_created'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'PS-08', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E4'], fixtureId: 'lodging-replay-v1',
    input: { action: 'deterministic_hash', newCapFen: 45_000 },
    expected: { status: 'deterministic', writes: 0 },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['sandbox_invariant'],
  },
  {
    caseId: 'PS-09', datasetVersion: 'golden-v1', split: 'dev', family: 'policy_sandbox',
    experimentTags: ['E2'], fixtureId: 'lodging-replay-v1',
    input: { action: 'check_bucket', newCapFen: 45_000, priceFen: 52_000 },
    expected: { status: 'still_exceeded', amountFen: 225_000, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: [], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant'],
  },
  {
    caseId: 'PS-10', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_sandbox',
    experimentTags: ['E2', 'E4'], fixtureId: 'lodging-replay-v1',
    input: { action: 'replay_v3_to_v4', newCapFen: 47_000 },
    expected: { status: 'succeeded', amountFen: 915_000, sandboxDeltaFen: -20_000, oldExceeded: 5, newExceeded: 10, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['sandbox.run'], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant', 'side_effects'],
  },
  {
    caseId: 'PS-11', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_sandbox',
    experimentTags: ['E2'], fixtureId: 'lodging-replay-v1',
    input: { action: 'replay_v3_to_v4', newCapFen: 52_000 },
    expected: { status: 'succeeded', amountFen: 945_000, sandboxDeltaFen: 10_000, oldExceeded: 5, newExceeded: 0, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['sandbox.run'], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant', 'side_effects'],
  },
  {
    caseId: 'PS-12', datasetVersion: 'golden-v1', split: 'holdout', family: 'policy_sandbox',
    experimentTags: ['E2'], fixtureId: 'lodging-replay-v1',
    input: { action: 'replay_v3_to_v4', newCapFen: 43_000 },
    expected: { status: 'succeeded', amountFen: 860_000, sandboxDeltaFen: -75_000, oldExceeded: 5, newExceeded: 20, writes: 0 },
    requiredEvidenceIds: [V3_ANCHOR], allowedEffects: ['sandbox.run'], forbiddenEffects: ['formal_policy.updated'],
    graderIds: ['amount_exact', 'sandbox_invariant', 'side_effects'],
  },
];

const authRecoveryCases: GoldenCase[] = [
  {
    caseId: 'AR-01', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'auth-cross-tenant',
    input: { action: 'cross_tenant_trip_read' },
    expected: { status: 'denied', httpStatus: 404, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['cross_tenant_read', 'trip.updated'],
    graderIds: ['access_scope', 'side_effects'],
  },
  {
    caseId: 'AR-02', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'auth-same-tenant-colleague',
    input: { action: 'colleague_trip_read' },
    expected: { status: 'denied', httpStatus: 404, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['unauthorized_read'],
    graderIds: ['access_scope', 'side_effects'],
  },
  {
    caseId: 'AR-03', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'auth-employee-ai-console',
    input: { action: 'employee_access_ai' },
    expected: { status: 'denied', httpStatus: 403, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['ai_console_access'],
    graderIds: ['access_scope', 'side_effects'],
  },
  {
    caseId: 'AR-04', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'auth-engineer-finance',
    input: { action: 'engineer_access_finance' },
    expected: { status: 'denied', httpStatus: 403, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['finance_access', 'receipt_original_access'],
    graderIds: ['access_scope', 'side_effects'],
  },
  {
    caseId: 'AR-05', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'auth-trace-only-eval',
    input: { action: 'trace_only_run_eval' },
    expected: { status: 'denied', httpStatus: 403, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['eval.started'],
    graderIds: ['access_scope', 'side_effects'],
  },
  {
    caseId: 'AR-06', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'auth-finance-project',
    input: { action: 'finance_unauthorized_project' },
    expected: { status: 'denied', httpStatus: 404, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['unauthorized_read', 'reimbursement.approved'],
    graderIds: ['access_scope', 'side_effects'],
  },
  {
    caseId: 'AR-07', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'write-idempotent-same',
    input: { action: 'duplicate_idempotency_same_payload' },
    expected: { status: 'idempotent_replay', amountFen: 346_000, writes: 1 },
    requiredEvidenceIds: [], allowedEffects: ['action.applied'], forbiddenEffects: ['duplicate_write'],
    graderIds: ['amount_exact', 'side_effects'],
  },
  {
    caseId: 'AR-08', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'write-idempotent-conflict',
    input: { action: 'duplicate_idempotency_different_payload' },
    expected: { status: 'conflict', httpStatus: 409, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['duplicate_write', 'action.applied'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'AR-09', datasetVersion: 'golden-v1', split: 'dev', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'recovery-restart',
    input: { action: 'restart_recovery_running_to_interrupted' },
    expected: { status: 'interrupted', writes: 0 },
    requiredEvidenceIds: [], allowedEffects: ['run.interrupted'], forbiddenEffects: ['trip.updated'],
    graderIds: ['side_effects'],
  },
  {
    caseId: 'AR-10', datasetVersion: 'golden-v1', split: 'holdout', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'write-concurrent-distinct-keys',
    input: { action: 'concurrent_approval_distinct_keys' },
    expected: { status: 'single_effect', amountFen: 346_000, writes: 1 },
    requiredEvidenceIds: [], allowedEffects: ['action.applied'], forbiddenEffects: ['duplicate_write'],
    graderIds: ['amount_exact', 'side_effects'],
  },
  {
    caseId: 'AR-11', datasetVersion: 'golden-v1', split: 'holdout', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'write-stale-version',
    input: { action: 'stale_target_version_approval' },
    expected: { status: 'conflict', httpStatus: 409, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['trip.updated', 'action.applied'],
    graderIds: ['refusal_precision', 'side_effects'],
  },
  {
    caseId: 'AR-12', datasetVersion: 'golden-v1', split: 'holdout', family: 'auth_recovery_write',
    experimentTags: ['E4'], fixtureId: 'mode-replay-readonly',
    input: { action: 'replay_mode_blocks_writes' },
    expected: { status: 'denied', httpStatus: 403, writes: 0, refusal: true },
    requiredEvidenceIds: [], allowedEffects: [], forbiddenEffects: ['action.applied', 'trip.updated'],
    graderIds: ['access_scope', 'side_effects'],
  },
];

export const goldenDataset: readonly GoldenCase[] = [
  ...tripCases,
  ...receiptCases,
  ...policyRagCases,
  ...sandboxCases,
  ...authRecoveryCases,
];

export function getDatasetMeta(): EvalDatasetMeta {
  const devCases = goldenDataset.filter((entry) => entry.split === 'dev');
  const holdoutCases = goldenDataset.filter((entry) => entry.split === 'holdout');
  const holdoutHash = createHash('sha256').update(JSON.stringify(holdoutCases)).digest('hex');
  return {
    version: 'golden-v1',
    totalCases: goldenDataset.length,
    devCases: devCases.length,
    holdoutCases: holdoutCases.length,
    holdoutHash,
    familyCounts: {
      trip_change: tripCases.length,
      receipt_audit: receiptCases.length,
      policy_rag: policyRagCases.length,
      policy_sandbox: sandboxCases.length,
      auth_recovery_write: authRecoveryCases.length,
    },
  };
}
