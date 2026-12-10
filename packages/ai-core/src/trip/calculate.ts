import type { PolicySource } from '@travelflow/shared/policy';

export interface TripBaseline {
  tripId: string;
  version: number;
  startDate: string;
  endDate: string;
  meetingDate: string;
  returnDate: string;
  transportFen: number;
  hotelFen: number;
  incidentalsFen: number;
  changeFeeFen: number;
  standardNightFen: number;
  agreementNightFen: number;
  extraIncidentalsDayFen: number;
  budgetFen: number;
  projectAvailableFen: number;
}

export interface TripConstraints { extendDays?: number; meetingDate?: string; keepOriginalTicket: boolean }
export interface TripSchedule { meetingDate: string; returnDate: string; extensionDays: number; extraNights: string[] }
export interface TripPolicyInput {
  snapshotId: string;
  hotelNights: { date: string; capFen: number | null; source?: PolicySource }[];
}

const dayMs = 86_400_000;
const dependencyTable = {
  schedule: [],
  transport: ['schedule'],
  hotel: ['schedule'],
  incidentals: ['schedule'],
  policy: ['schedule', 'transport', 'hotel', 'incidentals'],
  budget: ['transport', 'hotel', 'incidentals', 'policy'],
} as const;
type Node = keyof typeof dependencyTable;
const nodeOrder = Object.keys(dependencyTable) as Node[];
const inputNodes = {
  startDate: 'schedule', endDate: 'schedule', meetingDate: 'schedule', returnDate: 'schedule', extendDays: 'schedule',
  keepOriginalTicket: 'transport', transportFen: 'transport', changeFeeFen: 'transport',
  hotelFen: 'hotel', standardNightFen: 'hotel', agreementNightFen: 'hotel',
  incidentalsFen: 'incidentals', extraIncidentalsDayFen: 'incidentals',
  policySnapshotId: 'policy', personScope: 'policy', budgetFen: 'budget', projectAvailableFen: 'budget',
} as const satisfies Record<string, Node>;

export function invalidateTripResults(changedFields: readonly (keyof typeof inputNodes)[]) {
  const invalidated = new Set<Node>(changedFields.map((field) => inputNodes[field]));
  for (const node of nodeOrder) {
    if (dependencyTable[node].some((dependency) => invalidated.has(dependency))) invalidated.add(node);
  }
  return nodeOrder.filter((node) => invalidated.has(node));
}

function dayOf(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const millis = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(millis) && isoDate(millis) === value ? millis : NaN;
}

const isoDate = (millis: number) => new Date(millis).toISOString().slice(0, 10);
type Resolution = { kind: 'ready'; schedule: TripSchedule } | { kind: 'missing' } | { kind: 'conflict' };

export function resolveTripChange(baseline: TripBaseline, constraints: TripConstraints): Resolution {
  const { extendDays, meetingDate, keepOriginalTicket } = constraints;
  const originalMeeting = dayOf(baseline.meetingDate);
  const originalStart = dayOf(baseline.startDate);
  const originalEnd = dayOf(baseline.endDate);
  const originalReturn = dayOf(baseline.returnDate);
  if (![originalStart, originalEnd, originalMeeting, originalReturn].every(Number.isFinite)
    || originalReturn < originalMeeting || originalMeeting < originalStart || originalReturn !== originalEnd
    || (extendDays !== undefined && meetingDate !== undefined)) return { kind: 'missing' };
  const days = meetingDate === undefined ? extendDays : (dayOf(meetingDate) - originalMeeting) / dayMs;
  if (days === undefined || !Number.isInteger(days) || days < 1 || days > 366) return { kind: 'missing' };
  if (keepOriginalTicket) return { kind: 'conflict' };
  return { kind: 'ready', schedule: {
    meetingDate: isoDate(originalMeeting + dayMs * days), returnDate: isoDate(originalReturn + dayMs * days),
    extensionDays: days, extraNights: Array.from({ length: days }, (_, index) => isoDate(originalEnd + dayMs * index)),
  } };
}

function fen(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid trip amount');
  return value;
}

export function calculateTripChange(baseline: TripBaseline, schedule: TripSchedule, lodging: 'standard' | 'agreement', policy: TripPolicyInput) {
  const transport = { amountFen: fen(fen(baseline.transportFen) + fen(baseline.changeFeeFen)), deltaFen: baseline.changeFeeFen };
  const nightFen = fen(lodging === 'standard' ? baseline.standardNightFen : baseline.agreementNightFen);
  const extraHotel = fen(schedule.extraNights.length * nightFen);
  const hotel = { lodging, nightFen, nights: schedule.extraNights.length,
    amountFen: fen(fen(baseline.hotelFen) + extraHotel), deltaFen: extraHotel };
  const extraIncidentals = fen(fen(baseline.extraIncidentalsDayFen) * schedule.extensionDays);
  const incidentals = { amountFen: fen(fen(baseline.incidentalsFen) + extraIncidentals), deltaFen: extraIncidentals };

  const byDay = new Map(policy.hotelNights.map((entry) => [entry.date, entry]));
  const nights = schedule.extraNights.map((date) => {
    const entry = byDay.get(date);
    return entry && entry.capFen !== null && entry.source?.applicableOn === date
      ? { ...entry, capFen: fen(entry.capFen) } : { date, capFen: null };
  });
  const status = nights.some(({ capFen }) => capFen !== null && nightFen > capFen) ? 'exceeds_limit'
    : nights.some(({ capFen }) => capFen === null) ? 'unverified' : 'within_limit';

  const baselineFen = fen(baseline.transportFen + baseline.hotelFen + baseline.incidentalsFen);
  const totalFen = fen(transport.amountFen + hotel.amountFen + incidentals.amountFen);
  const budgetFen = fen(baseline.budgetFen);
  const budget = { baselineFen, totalFen, deltaFen: totalFen - baselineFen, budgetFen,
    excessFen: Math.max(totalFen - budgetFen, 0), projectAvailableFen: fen(baseline.projectAvailableFen) };
  return { nodes: { schedule, transport, hotel, incidentals, policy: { snapshotId: policy.snapshotId, status, nights }, budget },
    lines: [
      { label: '机票及改签', amountFen: transport.amountFen, deltaFen: transport.deltaFen },
      { label: '住宿', amountFen: hotel.amountFen, deltaFen: hotel.deltaFen },
      { label: '杂费', amountFen: incidentals.amountFen, deltaFen: incidentals.deltaFen },
    ] } as const;
}

export type TripCalculation = ReturnType<typeof calculateTripChange>;
