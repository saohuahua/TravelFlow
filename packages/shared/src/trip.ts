import { z } from 'zod';
import type { EmployeeAllowanceItem, PolicySource } from './policy.ts';
import type { ApprovalProjection, DemoTrip, SessionSummary } from './protocol.ts';

export const TripProposalInput = z.strictObject({
  extendDays: z.int().min(1).max(366).optional(),
  meetingDate: z.iso.date().optional(),
  keepOriginalTicket: z.boolean(),
  hotelQuoteAFen: z.int().min(1).max(1_000_000).optional(),
  hotelQuoteBFen: z.int().min(1).max(1_000_000).optional(),
  hotelQuotes: z.strictObject({
    A: z.int().min(1).max(1_000_000).optional(),
    B: z.int().min(1).max(1_000_000).optional(),
  }).optional(),
}).refine(({ extendDays, meetingDate }) => extendDays === undefined || meetingDate === undefined,
  { message: 'Specify a new date or number of days' });

export const TripReadInputSchema = z.strictObject({
  tripId: z.string().min(1).max(160).optional(),
});

export const TripReadOutputSchema = z.strictObject({
  found: z.boolean(),
  tripId: z.string().optional(),
  version: z.int().positive().optional(),
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  meetingDate: z.iso.date().optional(),
  returnDate: z.iso.date().optional(),
  cityTier: z.int().min(1).max(4).optional(),
  budgetFen: z.int().nonnegative().optional(),
  projectAvailableFen: z.int().nonnegative().optional(),
});

export const PolicySearchInputSchema = z.strictObject({
  query: z.string().trim().min(1).max(300),
  serviceDate: z.iso.date().optional(),
  checkOut: z.iso.date().optional(),
  cityTier: z.int().min(1).max(4).optional(),
});

const policyToolRefSchema = z.strictObject({
  versionId: z.string().min(1).max(160),
  anchorId: z.string().min(1).max(160),
  applicableOn: z.iso.date(),
  title: z.string().optional(),
  versionLabel: z.string().optional(),
});

export const PolicySearchOutputSchema = z.strictObject({
  retrievalSource: z.enum(['rule', 'live', 'mock', 'local']).optional(),
  snapshotId: z.string().optional(),
  indexRevision: z.string().optional(),
  coverage: z.enum(['supported', 'partial', 'conflicted', 'unsupported']),
  summary: z.string(),
  refs: z.array(policyToolRefSchema).max(20),
});

export const TripProposeOutputSchema = z.strictObject({
  status: z.enum(['trial', 'missing', 'conflict', 'no_trip']),
  returnDate: z.iso.date().optional(),
  meetingDate: z.iso.date().optional(),
  extraNights: z.int().nonnegative().optional(),
  policySnapshotId: z.string().optional(),
  scenarios: z.array(z.strictObject({
    label: z.string(),
    totalFen: z.int().nonnegative(),
    excessFen: z.int().nonnegative(),
  })).optional(),
  evidenceRefs: z.array(policyToolRefSchema).max(20).optional(),
  message: z.string().optional(),
});

export type TripProposal = z.infer<typeof TripProposalInput>;
export type TripReadInput = z.infer<typeof TripReadInputSchema>;
export type TripReadOutput = z.infer<typeof TripReadOutputSchema>;
export type PolicySearchToolInput = z.infer<typeof PolicySearchInputSchema>;
export type PolicySearchToolOutput = z.infer<typeof PolicySearchOutputSchema>;
export type TripProposeOutput = z.infer<typeof TripProposeOutputSchema>;

export const TripNodeSchema = z.enum(['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget']);
export const TripSteeringSchema = z.strictObject({
  expectedRevision: z.int().positive(),
  intent: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('hotel_quote'), scenario: z.enum(['A', 'B']), nightFen: z.int().min(1).max(1_000_000) }),
    z.strictObject({ kind: z.literal('meeting_date'), date: z.iso.date() }),
    z.strictObject({ kind: z.literal('return_ticket'), keepOriginalTicket: z.boolean() }),
  ]),
});
export type TripSteering = z.infer<typeof TripSteeringSchema>;
export const RunCancelSchema = z.strictObject({ expectedRevision: z.int().positive() });

const actionId = z.string().min(1).max(160);
export const TripActionCreateSchema = z.strictObject({
  kind: z.literal('trip.change'), runId: actionId, expectedRevision: z.int().positive(), calculationId: actionId,
  reason: z.string().trim().min(1).max(500), forceMajeure: z.boolean().default(false),
});
export const TripActionResolveSchema = z.strictObject({
  decision: z.enum(['approve', 'reject']), payloadHash: z.string().regex(/^[0-9a-f]{64}$/),
});
export type TripActionCreate = z.infer<typeof TripActionCreateSchema>;
export type TripActionResolve = z.infer<typeof TripActionResolveSchema>;
export interface TripActionReceipt {
  actionId: string;
  status: Exclude<ApprovalProjection['status'], 'pending'>;
  changeId?: string;
  nextActionId?: string;
  tripVersion?: number;
}
export interface FinanceTripCase {
  changeId: string;
  action: ApprovalProjection;
  tripTitle: string;
  tripId: string;
  scenario: string;
  reason: string;
  forceMajeure: boolean;
  returnDate: string;
  totalFen: number;
  excessFen: number;
  baselineFen: number;
  deltaFen: number;
  evidenceIds: string[];
  sources: PolicySource[];
}

export interface TripCalculationView {
  calculationId: string;
  title: string;
  tripId: string;
  baseTripVersion: number;
  schedule: { oldReturnDate: string; returnDate: string; meetingDate: string; extraNights: number };
  lines: { label: string; amountFen: number; deltaFen: number }[];
  totals: { baselineFen: number; totalFen: number; deltaFen: number; budgetFen: number; excessFen: number; projectAvailableFen: number };
  policy: { snapshotId: string; status: 'exceeds_limit' | 'within_limit' | 'unverified'; sources: PolicySource[] };
  evidence: { kind: 'trip' | 'policy' | 'tool'; label: string; version: string }[];
  recomputedNodes?: z.infer<typeof TripNodeSchema>[];
}

export interface TripBaselineTerms {
  meetingDate: string;
  returnDate: string;
  cityTier: number;
  transportFen: number;
  hotelFen: number;
  incidentalsFen: number;
  changeFeeFen: number;
  standardNightFen: number;
  agreementNightFen: number;
  extraIncidentalsDayFen: number;
  projectAvailableFen: number;
}

export interface TripSavedCalculation {
  runId: string;
  sessionId: string;
  branchId: string;
  calculationId: string;
  scenario: 'A' | 'B';
  title: string;
  totalFen: number;
  deltaFen: number;
  excessFen: number;
  returnDate: string;
  policyStatus: 'exceeds_limit' | 'within_limit' | 'unverified';
  createdAt: string;
}

export interface TripOverview {
  trip: DemoTrip & { version: number };
  terms: TripBaselineTerms | null;
  allowances: EmployeeAllowanceItem[];
  calculations: TripSavedCalculation[];
  sessions: SessionSummary[];
  changeRequests: { id: string; submittedActionId?: string; status: 'pending' | 'approved' | 'rejected' | 'stale' | 'expired';
    title: string; returnDate: string; totalFen: number; createdAt: string }[];
}

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const DecisionSchema = z.strictObject({
  budgetFen: z.int().nonnegative().max(100_000_000).optional(),
  sameHotel: z.boolean(), allowChange: z.boolean(), acceptLate: z.boolean(),
  latest: clock.optional(), meetingEnd: clock.optional(), buffer: z.int().min(0).max(720).optional(),
  priority: z.enum(['cost','changes','arrival','balanced']),
  meetingDate: z.iso.date().optional(),
  extendDays: z.int().positive().max(366).optional(),
  context: z.strictObject({ runId: z.string().min(1).max(160), revision: z.int().positive() }).optional(),
  quotes: z.strictObject({ A: z.int().positive().max(1000000).optional(), B: z.int().positive().max(1000000).optional() }).optional(),
});
export type DecisionInput = z.infer<typeof DecisionSchema>;
export interface DecisionRow {
  id: string;
  hotel: 'same' | 'alt';
  totalFen: number;
  gapFen: number;
  changes: number;
  arrivalText?: string;
  nightFen: number;
  nights: number;
  feeFen: number;
  extrasFen: number;
  reasons: string[];
  relax: string[];
  risks: string[];
  status: 'eligible' | 'needs_approval' | 'unknown' | 'blocked';
}
export interface TripDecision {
  basis: 'fixture' | 'snapshot' | 'trial';
  baseFen: number;
  budgetFen: number;
  approvedFen: number;
  meetingDate?: string;
  returnDate?: string;
  maxNightFen: number | null;
  rows: DecisionRow[];
  frontier: string[];
  alternatives: { condition: string; gapFen: number; savingFen: number; id: string }[];
  minimumDeltaFen: number | null;
}
