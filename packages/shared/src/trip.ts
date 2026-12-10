import { z } from 'zod';
import type { EmployeeAllowanceItem, PolicySource } from './policy.ts';
import type { DemoTrip, SessionSummary } from './protocol.ts';

export const TripProposalInput = z.strictObject({
  extendDays: z.int().min(1).max(366).optional(), meetingDate: z.iso.date().optional(), keepOriginalTicket: z.boolean(),
}).refine(({ extendDays, meetingDate }) => extendDays === undefined || meetingDate === undefined,
  { message: 'Specify a new date or number of days' });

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
}
