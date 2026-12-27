import { z } from 'zod';

export const reviewReasons = [
  'access_revoked',
  'approved',
  'returned',
  'awaiting_review',
  'confirm_existing',
  'before_due',
  'processing',
  'unavailable',
  'no_evidence',
  'resolve_evidence',
  'confirm_expense',
  'review_draft',
  'review_required',
  'preview',
] as const;
export const ReviewReasonSchema = z.enum(reviewReasons);
export type ReviewReason = z.infer<typeof ReviewReasonSchema>;

export const reviewActionKinds = [
  'open_supplements',
  'open_upload',
  'open_expense',
  'open_precheck',
  'open_reimbursement',
  'open_preview',
  'open_approval',
  'none',
] as const;
export const ReviewActionKindSchema = z.enum(reviewActionKinds);
export type ReviewActionKind = z.infer<typeof ReviewActionKindSchema>;

export const IssueRefSchema = z.strictObject({
  index: z.int().min(1).max(100),
  code: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  category: z.string().min(1).max(40).optional(),
  eventId: z.string().min(1).max(160).optional(),
  attachmentId: z.string().min(1).max(160).optional(),
  caseId: z.string().min(1).max(160).optional(),
  date: z.string().max(32).optional(),
  amountFen: z.int().nonnegative().optional(),
  detail: z.string().max(240).optional(),
  actionKind: ReviewActionKindSchema,
  actionHref: z.string().max(320).optional(),
});
export type IssueRef = z.infer<typeof IssueRefSchema>;

export const TaskSummarySchema = z.strictObject({
  id: z.string().min(1).max(160),
  tripId: z.string().min(1).max(160),
  kind: z.literal('return_review'),
  state: z.enum(['scheduled', 'running', 'waiting_user', 'waiting_event', 'retry_scheduled', 'blocked', 'completed', 'cancelled']),
  version: z.int().positive(),
  lastCheckedAt: z.string().nullable(),
  nextAt: z.string().nullable(),
  reason: ReviewReasonSchema,
  canStop: z.boolean(),
});
export type TaskSummary = z.infer<typeof TaskSummarySchema>;

export const FollowUpPreviewSchema = z.strictObject({
  tripId: z.string().min(1).max(160),
  tripTitle: z.string().min(1).max(160),
  endDate: z.iso.date(),
  plannedCheckAt: z.string().min(1).max(64),
  strategyVersion: z.string().min(1).max(40),
  authorized: z.literal(false),
  status: z.literal('preview_only'),
  scopeSummary: z.string().min(1).max(200),
  stopHint: z.string().min(1).max(160),
  reason: ReviewReasonSchema,
});
export type FollowUpPreview = z.infer<typeof FollowUpPreviewSchema>;

export const ReviewCardSchema = z.strictObject({
  schemaVersion: z.literal(1),
  tripId: z.string().min(1).max(160),
  tripTitle: z.string().min(1).max(160),
  checkedAt: z.string().min(1).max(64),
  factKey: z.string().regex(/^[0-9a-f]{64}$/),
  reason: ReviewReasonSchema,
  headline: z.string().min(1).max(120),
  summary: z.string().min(1).max(280),
  primaryAction: z.strictObject({
    kind: ReviewActionKindSchema,
    label: z.string().min(1).max(40),
    href: z.string().max(320),
  }),
  issueCount: z.int().nonnegative(),
  issues: z.array(IssueRefSchema).max(3),
  previewReady: z.boolean(),
  claimStatus: z.string().max(40).optional(),
  claimId: z.string().max(160).optional(),
  caseVersion: z.int().positive().optional(),
  returnReason: z.string().max(500).optional(),
  annotationsCount: z.int().nonnegative().optional(),
  processingCount: z.int().nonnegative().optional(),
  unconfirmedCount: z.int().nonnegative().optional(),
  confirmedTotalFen: z.int().nonnegative().optional(),
  draftChangedSinceSave: z.boolean().optional(),
  dueAt: z.string().max(64).optional(),
  conciergeEnabled: z.boolean().optional(),
  task: TaskSummarySchema.optional(),
  followUpPreview: FollowUpPreviewSchema.optional(),
});
export type ReviewCard = z.infer<typeof ReviewCardSchema>;

export const FollowUpEnableSchema = z.strictObject({
  kind: z.literal('return_review'),
  expectedTripVersion: z.int().positive(),
  strategyVersion: z.string().min(1).max(40).default('return-review-v1'),
});
export type FollowUpEnableInput = z.infer<typeof FollowUpEnableSchema>;

export const FollowUpVersionActionSchema = z.strictObject({
  expectedVersion: z.int().positive(),
});
export type FollowUpVersionActionInput = z.infer<typeof FollowUpVersionActionSchema>;

export const FollowUpAttemptSchema = z.strictObject({
  attemptNo: z.int().positive(),
  leaseEpoch: z.int().positive(),
  trigger: z.string().min(1).max(64),
  outcome: z.enum(['started', 'committed', 'superseded', 'interrupted', 'failed', 'cancelled', 'revoked']),
  reason: z.string().max(64).nullable(),
  factKey: z.string().max(64).nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  runId: z.string().max(160).nullable(),
  revision: z.int().positive().nullable(),
  nextOwnerLabel: z.string().max(40),
  summary: z.string().max(200),
});
export type FollowUpAttempt = z.infer<typeof FollowUpAttemptSchema>;

export const FollowUpDetailSchema = z.strictObject({
  task: TaskSummarySchema,
  tripTitle: z.string().max(160),
  scopeSummary: z.string().max(240),
  strategyVersion: z.string().max(40),
  grantExpiresAt: z.string(),
  dirtySeq: z.int().nonnegative(),
  handledSeq: z.int().nonnegative(),
  lastTrigger: z.string().max(64),
  attempts: z.array(FollowUpAttemptSchema),
  review: ReviewCardSchema.optional(),
});
export type FollowUpDetail = z.infer<typeof FollowUpDetailSchema>;

export const IssueDetailInputSchema = z.strictObject({
  index: z.int().min(1).max(100),
});
export type IssueDetailInput = z.infer<typeof IssueDetailInputSchema>;

export const IssueDetailResultSchema = z.strictObject({
  found: z.boolean(),
  factKey: z.string().regex(/^[0-9a-f]{64}$/),
  index: z.int().min(1).max(100).optional(),
  code: z.string().max(64).optional(),
  label: z.string().max(120).optional(),
  category: z.string().max(40).optional(),
  date: z.string().max(32).optional(),
  amountFen: z.int().nonnegative().optional(),
  status: z.string().max(40).optional(),
  missingCodes: z.array(z.string().max(64)).max(12).optional(),
  conflictCodes: z.array(z.string().max(64)).max(12).optional(),
  pairStatus: z.enum(['not_required', 'complete', 'incomplete_pair']).optional(),
  hasInvoice: z.boolean().optional(),
  hasItinerarySheet: z.boolean().optional(),
  nextStep: z.string().max(240).optional(),
});
export type IssueDetailResult = z.infer<typeof IssueDetailResultSchema>;
