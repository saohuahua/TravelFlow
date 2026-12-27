import { z } from 'zod';
import { planItemSchema } from './plan.ts';
import type { EmployeeAllowanceItem } from './policy.ts';
import type { ColdStartChecklist, InvoiceTitleConfig, MonthCloseBannerInfo } from './enterprise.ts';
import { ReviewCardSchema } from './concierge.ts';

const id = z.string().min(1).max(160);
const version = z.int().positive();
const timestamp = z.iso.datetime();
const text = z.string().min(1).max(16_000);
const currency = z.int().nonnegative();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const capability = z.string().regex(/^[a-z]+(?:\.[a-z]+)+$/);
const runStatus = z.enum(['running', 'waiting_approval', 'succeeded', 'failed', 'cancelled', 'interrupted']);
const actionStatus = z.enum(['pending', 'applied', 'rejected', 'stale', 'expired']);
const executionStatus = z.enum(['pending', 'running', 'succeeded', 'failed', 'skipped']);
const mode = z.enum(['mock', 'replay', 'live']);

export const reimbursementStatuses = ['draft', 'submitted', 'in_review', 'returned', 'resubmitted', 'approved'] as const;
export const ReimbursementStatusSchema = z.enum(reimbursementStatuses);

const ApprovalProjectionSchema = z.strictObject({
  actionId: id, payloadHash: hash, expiresAt: timestamp, requiredCapability: capability,
  summary: text, status: actionStatus,
});
export const PendingActionSchema = z.strictObject({
  id, tenantId: id, kind: z.enum(['trip.change', 'reimbursement.submit', 'reimbursement.claim',
    'reimbursement.return', 'reimbursement.resubmit', 'reimbursement.approve']),
  targetId: id, targetVersion: version, runId: id.optional(), branchId: id.optional(),
  revision: version.optional(), draftId: id.optional(), calculationId: id.optional(),
  payloadHash: hash, requiredCapability: capability, expiresAt: timestamp, status: actionStatus,
  payload: z.record(z.string(), z.json()),
}).refine(({ runId, branchId, revision, draftId, calculationId }) =>
  runId ? Boolean(branchId && revision) : !branchId && !revision && !draftId && !calculationId,
  { message: '运行上下文必须包含 Run、分支和版本' });

const categories = ['flight', 'rail', 'hotel', 'taxi', 'meal'] as const;
const category = z.enum(categories);
const date = z.iso.date();
const stringField = z.enum(['subcategory', 'level', 'departmentId', 'exceptionCode']);
const RuleCondition = z.union([
  z.strictObject({ field: stringField, op: z.literal('eq'), value: id }),
  z.strictObject({ field: stringField, op: z.literal('in'), values: z.array(id).nonempty() }),
  z.strictObject({ field: z.literal('category'), op: z.literal('eq'), value: category }),
  z.strictObject({ field: z.literal('category'), op: z.literal('in'), values: z.array(category).nonempty() }),
  z.strictObject({ field: z.literal('cityTier'), op: z.literal('eq'), value: version }),
  z.strictObject({ field: z.literal('cityTier'), op: z.literal('in'), values: z.array(version).nonempty() }),
  z.strictObject({ field: z.literal('serviceDate'), op: z.literal('eq'), value: date }),
  z.strictObject({ field: z.literal('serviceDate'), op: z.literal('in'), values: z.array(date).nonempty() }),
  z.strictObject({ field: z.literal('serviceDate'), op: z.literal('dateRange'), from: date, to: date.optional() })
    .refine(({ from, to }) => !to || from < to, { message: '日期区间须为非空左闭右开区间' }),
]);
export const PolicyRuleSchema = z.strictObject({
  id, versionId: id, anchorId: id, slot: id, priority: z.int(), category,
  unit: z.enum(['night', 'day', 'trip', 'segment', 'item']), conditions: z.array(RuleCondition),
  effect: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('capFen'), amountFen: currency }),
    z.strictObject({ kind: z.literal('allow') }), z.strictObject({ kind: z.literal('deny') }),
    z.strictObject({ kind: z.literal('requiresApproval'), capability }),
  ]),
});

const blockHeader = { id, schemaVersion: z.literal(1), revision: version };
const expenseLine = z.strictObject({ label: text, amountFen: currency, deltaFen: z.int() });
const policyRef = z.strictObject({ versionId: id, anchorId: id, applicableOn: date, title: text.optional(), versionLabel: id.optional() });

export const AgentUIBlockSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...blockHeader, kind: z.literal('execution_progress'), data: z.strictObject({
    steps: z.array(z.strictObject({ id, label: text, status: executionStatus,
      elapsedMs: z.int().nonnegative().optional(), retryHint: text.optional() })).nonempty(),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('trip_change_impact'), data: z.strictObject({
    calculationId: id, lines: z.array(expenseLine), evidenceIds: z.array(id), budgetFen: currency,
    totalFen: currency, excessFen: currency, schedule: z.strictObject({
      oldReturnDate: date, returnDate: date, meetingDate: date, extraNights: z.int().nonnegative(),
    }).optional(),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('scenario_compare'), data: z.strictObject({
    scenarios: z.array(z.strictObject({ draftId: id, calculationId: id, branchId: id, label: text,
      scenario: z.enum(['A', 'B']).optional(), nightFen: currency.optional(),
      totalFen: currency, lines: z.array(expenseLine), conflicts: z.array(text), deltaFen: z.int().optional(),
      excessFen: currency.optional() })).min(2),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('trip_summary'), data: z.strictObject({
    title: text, city: text.optional(), startDate: date.optional(), endDate: date.optional(),
    estimatedFen: currency.optional(), budgetFen: currency.optional(), remainingFen: z.int().optional(),
    action: z.strictObject({ label: text, href: text }).optional(),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('progress_inbox'), data: z.strictObject({
    items: z.array(z.strictObject({ id, title: text, status: text, href: text.optional(), next: text.optional(), at: timestamp.optional() })),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('plan_outline'), data: z.strictObject({
    title: text, city: text.optional(), startDate: date.optional(), endDate: date.optional(),
    items: z.array(planItemSchema).max(200),
    checks: z.array(z.strictObject({ id, label: text, done: z.boolean() })).max(80),
    tags: z.array(text).max(12),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('receipt_timeline'), data: z.strictObject({
    events: z.array(z.strictObject({ id, at: date, label: text, evidenceIds: z.array(id),
      conflicts: z.array(text), missing: z.array(text) })),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('receipt_review'), data: z.strictObject({
    tripId: id, attachmentIds: z.array(id).min(1).max(8), evidenceVersion: id, caseId: id.optional(),
    countReady: z.int().min(0).max(8), countNeedsReview: z.int().min(0).max(8),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('return_review'), data: ReviewCardSchema }),
  z.strictObject({ ...blockHeader, kind: z.literal('policy_evidence'), data: z.strictObject({
    level: z.enum(['supported', 'partial', 'conflicted', 'unsupported']), refs: z.array(policyRef), snapshotId: id.optional(),
    retrievalSource: z.enum(['rule', 'live', 'mock', 'local']).optional(),
  }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('approval_action'), data: ApprovalProjectionSchema }),
  z.strictObject({ ...blockHeader, kind: z.literal('missing_information'), data: z.strictObject({ fields: z.array(id).nonempty(), message: text,
    candidates: z.array(z.strictObject({ id, title: text, toCity: text, startDate: date, endDate: date })).max(60).optional(),
    newSessionRequired: z.boolean().optional(),
    tripConditions: z.strictObject({ keepOriginalTicket: z.boolean(), extendDays: z.int().min(1).max(366).optional(),
      meetingDate: date.optional(), hotelQuotes: z.strictObject({ A: currency.optional(), B: currency.optional() }).optional() }).optional() }) }),
  z.strictObject({ ...blockHeader, kind: z.literal('error_recovery'), data: z.strictObject({
    code: id, message: text, retainedIds: z.array(id), actions: z.array(z.enum(['retry', 'refresh', 'clarify'])),
  }) }),
]);

export const RetrievalUsageSchema = z.strictObject({
  provider: z.literal('model-studio'), totalTokens: z.int().nonnegative(), measuredRequests: z.int().positive(),
  unmeasuredRequests: z.int().nonnegative(),
});
export type RetrievalUsage = z.infer<typeof RetrievalUsageSchema>;

const envelope = { schemaVersion: z.literal(1), runId: id, sessionId: id, branchId: id, revision: version, seq: version, at: timestamp };
export const EventEnvelopeSchema = z.strictObject({ ...envelope, type: id, payload: z.unknown() });

export const AppEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...envelope, type: z.literal('run.started'), payload: z.strictObject({ mode }) }),
  z.strictObject({ ...envelope, type: z.literal('run.status'), payload: z.strictObject({ status: runStatus, errorCode: id.optional() }) }),
  z.strictObject({ ...envelope, type: z.literal('message.delta'), payload: z.strictObject({ messageId: id, delta: text }) }),
  z.strictObject({ ...envelope, type: z.literal('message.completed'), payload: z.strictObject({ messageId: id, text }) }),
  z.strictObject({ ...envelope, type: z.literal('tool.status'), payload: z.strictObject({
    toolCallId: id, name: id, status: executionStatus, errorCode: id.optional(),
    toolVersion: id.optional(), registryVersion: id.optional(), durationMs: z.int().nonnegative().optional(),
  }) }),
  z.strictObject({ ...envelope, type: z.literal('retrieval.stage'), payload: z.strictObject({
    stage: z.enum(['filter', 'lexical', 'vector', 'fusion', 'rerank', 'coverage', 'retry']),
    count: z.int().nonnegative(), candidates: z.array(policyRef).max(20).optional(), errorCode: id.optional(), startedAt: timestamp.optional(), usage: RetrievalUsageSchema.optional(),
  }) }),
  z.strictObject({ ...envelope, type: z.literal('ui.block.upsert'), payload: z.strictObject({ block: AgentUIBlockSchema }) }),
  z.strictObject({ ...envelope, type: z.literal('approval.requested'), payload: ApprovalProjectionSchema }),
  z.strictObject({ ...envelope, type: z.literal('approval.resolved'), payload: z.strictObject({
    actionId: id, status: actionStatus.exclude(['pending']),
  }) }),
  z.strictObject({ ...envelope, type: z.literal('steering.accepted'), payload: z.strictObject({ steeringId: id, summary: text.optional() }) }),
  z.strictObject({ ...envelope, type: z.literal('revision.changed'), payload: z.strictObject({ previousRevision: version }) }),
]).refine((event) => event.type !== 'ui.block.upsert' || event.payload.block.revision === event.revision,
  { message: '卡片版本须与事件版本相同' });

const message = z.strictObject({ id, role: z.enum(['user', 'assistant']), text, complete: z.boolean() });
const toolCallRecord = z.strictObject({
  toolCallId: id, name: id, status: executionStatus, revision: version,
  startedAt: timestamp.optional(), endedAt: timestamp.optional(), errorCode: id.optional(),
  toolVersion: id.optional(), registryVersion: id.optional(), durationMs: z.int().nonnegative().optional(),
});
const retrievalStageRecord = z.strictObject({
  stage: z.enum(['filter', 'lexical', 'vector', 'fusion', 'rerank', 'coverage', 'retry']),
  count: z.int().nonnegative(), revision: version, errorCode: id.optional(),
  candidates: z.array(policyRef).max(20).optional(), startedAt: timestamp.optional(),
});
export const RunSnapshotSchema = z.strictObject({
  runId: id, sessionId: id, branchId: id, revision: version, mode, status: runStatus,
  parts: z.array(z.strictObject({ kind: z.enum(['message', 'block']), id, revision: version })).optional(),
  lastSeq: z.int().nonnegative(), messages: z.array(message), blocks: z.array(AgentUIBlockSchema),
  approvals: z.array(ApprovalProjectionSchema), errorCode: id.optional(), policySnapshotId: id.optional(),
  toolCalls: z.array(toolCallRecord).optional(),
  retrievalStages: z.array(retrievalStageRecord).optional(),
});

export const LoginSchema = z.strictObject({ accountId: id });
export const PreferenceSchema = z.strictObject({ compact: z.boolean() });
export const ShowcaseActionSchema = z.strictObject({ action: z.enum(['load', 'reset']) });
export const SessionCreateSchema = z.strictObject({ kind: z.enum(['travel', 'policy']), tripId: id.optional() });
export const SessionDisplaySchema = z.strictObject({ expectedVersion: z.int().nonnegative(), title: z.string().trim().min(1).max(60).optional(),
  pinned: z.boolean().optional() }).refine((data) => data.title !== undefined || data.pinned !== undefined);
export const SessionSearchSchema = z.strictObject({ kind: z.enum(['travel', 'policy']), q: z.string().trim().min(1).max(160),
  cursor: z.string().max(320).optional(), limit: z.int().min(1).max(60).optional() });
export const ReceiptConversationSchema = z.strictObject({
  tripId: id, attachmentIds: z.array(id).min(1).max(8),
  source: z.strictObject({ sessionId: id, branchId: id, expectedHeadId: id.nullable(), expectedFollowupHeadId: id.nullable().optional() }).optional(),
});
export const BranchCreateSchema = z.strictObject({ sourceBranchId: id, forkNodeId: id, expectedHeadId: id.nullable() });
export type BranchCreate = z.infer<typeof BranchCreateSchema>;
export const TurnQuickSchema = z.enum(['itinerary', 'budget', 'progress']);
export type TurnQuick = z.infer<typeof TurnQuickSchema>;
export const RunStartSchema = z.strictObject({ sessionId: id, branchId: id, expectedHeadId: id.nullable(), input: z.string().trim().min(1).max(2000),
  kind: z.enum(['travel', 'policy']).optional(), retryOfRunId: id.optional(), replaceActionId: id.optional(),
  quick: TurnQuickSchema.optional(),
  quote: z.strictObject({ runId: id, messageId: id }).optional(),
  continueFrom: z.strictObject({ runId: id, revision: version, tripId: id }).optional(),
  variantOf: z.strictObject({ runId: id, mode: z.enum(['edit', 'regenerate']) }).optional() });
export const ConsultationStartSchema = z.strictObject({
  sourceBranchId: id, sourceRunId: id, expectedRevision: version, expectedHeadId: id.nullable(),
  input: z.string().trim().min(1).max(2000), expectedFollowupHeadId: id.nullable(),
  quick: TurnQuickSchema.optional(),
  quote: RunStartSchema.shape.quote,
  variantOf: RunStartSchema.shape.variantOf,
});

export interface Identity {
  tenantId: string;
  actorId: string;
  organization: string;
  name: string;
  department: string;
  level: string;
  role: 'employee';
  compact: boolean;
  dataSource: 'demo';
}

export interface DemoTrip {
  id: string;
  title: string;
  fromCity: string;
  toCity: string;
  startDate: string;
  endDate: string;
  status: 'in_progress';
  estimatedFen: number;
  budgetFen: number;
  claimStatus?: string | null;
  pendingChangeStatus?: string | null;
  projectId?: string | null;
}

export interface SessionSummary {
  displayVersion?: number;
  pinned?: boolean;
  id: string;
  kind: 'travel' | 'policy';
  title: string;
  branchId: string;
  tripId: string | null;
  headId: string | null;
  latestRunId: string | null;
  latestStatus?: RunSnapshot['status'] | null;
  updatedAt?: string;
}

export interface HomeTodoItem {
  audience?: 'mine' | 'waiting';
  sourceVersion?: number;
  id: string;
  kind: 'trip_comparison' | 'interrupted_run' | 'active_run' | 'returned_claim' | 'pending_change' | 'return_conflict' | 'expired_confirmation';
  label: string;
  meta: string;
  to: string;
}

export interface HomeMetrics {
  budgetUsedFen: number;
  budgetTotalFen: number;
  projectAvailableFen: number | null;
  firstTierHotelCapFen: number | null;
  pendingCount: number;
}

export interface HomeBudgetPool {
  projectId: string;
  label: string;
  budgetMonth: string;
  remainingFen: number;
  allocatedFen: number;
}

// Synthetic calendar changes only, no external provider payloads.
export const CalendarPreviewSchema = z.strictObject({
  tenant: z.string().min(1), eventId: z.string().min(1), version: z.int().positive(),
  end: z.iso.datetime({offset:true}).optional(), cancelled: z.boolean().optional(),
});

export interface HomeNotice {
  id: string;
  kind: 'claim_approved' | 'change_approved' | 'change_rejected';
  title: string;
  at: string;
  to: string;
}

export interface HomeOverview {
  notices: HomeNotice[];
  trip: DemoTrip | null;
  trips?: DemoTrip[];
  todos: HomeTodoItem[];
  metrics: HomeMetrics;
  recentSessions: SessionSummary[];
  allowances: EmployeeAllowanceItem[];
  budgetPools?: HomeBudgetPool[];
  showcaseActive?: boolean;
  demoEnabled?: boolean;
  invoiceTitle?: InvoiceTitleConfig;
  monthCloseBanner?: MonthCloseBannerInfo;
  coldStart?: ColdStartChecklist;
}

export interface RunReference { runId: string; snapshotUrl: string; eventsUrl: string }

export type AppEvent = z.infer<typeof AppEventSchema>;
export type AgentUIBlock = z.infer<typeof AgentUIBlockSchema>;
export type PendingAction = z.infer<typeof PendingActionSchema>;
export type ApprovalProjection = z.infer<typeof ApprovalProjectionSchema>;
export type PolicyRule = z.infer<typeof PolicyRuleSchema>;
export type RunSnapshot = z.infer<typeof RunSnapshotSchema>;
export type PolicyTurn = Pick<RunSnapshot, 'runId' | 'messages' | 'blocks' | 'parts' | 'retrievalStages'>;
export type TravelTurn = Pick<RunSnapshot, 'runId' | 'messages' | 'blocks' | 'parts' | 'status' | 'mode' | 'revision' | 'errorCode' | 'toolCalls'> & {
  variant?: { runId: string; revision: number; mode: 'edit' | 'regenerate' | 'retry' };
};

export interface TrajectoryStep {
  id: string;
  revision: number;
  kind: 'run' | 'steering' | 'tool' | 'retrieval';
  label: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'superseded' | 'interrupted' | 'cancelled';
  startAt: string;
  endAt?: string;
  durationMs: number | null;
  detail?: string;
  count?: number;
  errorCode?: string;
}

export interface RunTrajectoryView {
  runId: string;
  kind: 'travel' | 'policy';
  revision: number;
  mode: RunSnapshot['mode'];
  status: RunSnapshot['status'];
  steps: TrajectoryStep[];
  recomputedNodes: ('schedule' | 'transport' | 'hotel' | 'incidentals' | 'policy' | 'budget')[];
  evidenceCount: number;
  contextCompressed: boolean;
  retrievalFunnel: {
    stage: 'filter' | 'lexical' | 'vector' | 'fusion' | 'rerank' | 'retry' | 'coverage';
    label: string;
    count: number;
    errorCode?: string;
    sources: { versionId: string; anchorId: string; applicableOn: string; title?: string; versionLabel?: string }[];
  }[];
}
export interface SessionBranch {
  branchId: string;
  parentBranchId: string | null;
  forkNodeId: string | null;
  headId: string | null;
}
export interface SessionCheckpoint { nodeId: string; runId: string; revision: number; label: string }
export interface SessionDetail extends SessionSummary {
  before?: string;
  policyHistory?: PolicyTurn[];
  travelHistory?: TravelTurn[];
  branches?: SessionBranch[];
  checkpoints?: SessionCheckpoint[];
  protectedSource?: {
    branchId: string; headId: string | null; runId: string; revision: number;
    state: 'trial' | 'employee' | 'finance' | 'closed';
  };
  followup?: { branchId: string; latestRunId: string };
}
