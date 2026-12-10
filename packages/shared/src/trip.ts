import { z } from 'zod';
import type { EmployeeAllowanceItem, PolicySource } from './policy.ts';
import type { ApprovalProjection, DemoTrip, SessionSummary } from './protocol.ts';

export const TripProposalInput = z.strictObject({
  extendDays: z.int().min(1).max(366).optional(), meetingDate: z.iso.date().optional(), keepOriginalTicket: z.boolean(),
}).refine(({ extendDays, meetingDate }) => extendDays === undefined || meetingDate === undefined,
  { message: 'Specify a new date or number of days' });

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
  changeRequests: { id: string; status: 'pending' | 'approved' | 'rejected' | 'stale' | 'expired';
    title: string; returnDate: string; totalFen: number; createdAt: string }[];
}
