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

export interface TripConstraints {
  extendDays?: number;
  meetingDate?: string;
  keepOriginalTicket: boolean;
  hotelQuotes?: { A?: number; B?: number };
}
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
export type TripNode = keyof typeof dependencyTable;
type Node = TripNode;
const nodeOrder = Object.keys(dependencyTable) as Node[];
const inputNodes = {
  startDate: 'schedule', endDate: 'schedule', meetingDate: 'schedule', returnDate: 'schedule', extendDays: 'schedule',
  keepOriginalTicket: 'transport', transportFen: 'transport', changeFeeFen: 'transport',
  hotelFen: 'hotel', standardNightFen: 'hotel', agreementNightFen: 'hotel',
  incidentalsFen: 'incidentals', extraIncidentalsDayFen: 'incidentals',
  policySnapshotId: 'policy', personScope: 'policy', budgetFen: 'budget', projectAvailableFen: 'budget',
} as const satisfies Record<string, Node>;

function propagateInvalidation(changedNodes: readonly Node[]) {
  const invalidated = new Set(changedNodes);
  for (const node of nodeOrder) {
    if (dependencyTable[node].some((dependency) => invalidated.has(dependency))) invalidated.add(node);
  }
  return nodeOrder.filter((node) => invalidated.has(node));
}

export function invalidateTripResults(changedFields: readonly (keyof typeof inputNodes)[]) {
  return propagateInvalidation(changedFields.map((field) => inputNodes[field]));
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

function calculatePolicy(schedule: TripSchedule, policy: TripPolicyInput, nightFen: number) {
  const byDay = new Map(policy.hotelNights.map((entry) => [entry.date, entry]));
  const nights = schedule.extraNights.map((date) => {
    const entry = byDay.get(date);
    return entry && entry.capFen !== null && entry.source?.applicableOn === date
      ? { ...entry, capFen: fen(entry.capFen) } : { date, capFen: null };
  });
  const status: 'exceeds_limit' | 'unverified' | 'within_limit' =
    nights.some(({ capFen }) => capFen !== null && nightFen > capFen) ? 'exceeds_limit'
    : nights.some(({ capFen }) => capFen === null) ? 'unverified' : 'within_limit';
  return { snapshotId: policy.snapshotId, status, nights };
}

function calculateBudget(baseline: TripBaseline, lineAmounts: readonly number[]) {
  const baselineFen = fen(baseline.transportFen + baseline.hotelFen + baseline.incidentalsFen);
  const totalFen = fen(lineAmounts.reduce((sum, amount) => sum + amount, 0));
  const budgetFen = fen(baseline.budgetFen);
  return { baselineFen, totalFen, deltaFen: totalFen - baselineFen, budgetFen,
    excessFen: Math.max(totalFen - budgetFen, 0), projectAvailableFen: fen(baseline.projectAvailableFen) };
}

type Expense = { amountFen: number; deltaFen: number };
interface TripNodes {
  schedule: TripSchedule;
  transport: Expense;
  hotel: Expense & { lodging: 'standard' | 'agreement'; nightFen: number; nights: number };
  incidentals: Expense;
  policy: ReturnType<typeof calculatePolicy>;
  budget: ReturnType<typeof calculateBudget>;
}
export interface TripCalculation { nodes: TripNodes; lines: readonly (Expense & { label: string })[] }
export interface CachedTripCalculation {
  keys: Record<Node, string>;
  result: TripCalculation;
  engineVersion: typeof tripRuleEngineVersion;
}
export const tripRuleEngineVersion = 'trip-change-v2';

export function recalculateTripChange(baseline: TripBaseline, schedule: TripSchedule, lodging: 'standard' | 'agreement',
  policy: TripPolicyInput, quoteFen?: number, prior?: CachedTripCalculation) {
  const nightFen = fen(quoteFen ?? (lodging === 'standard' ? baseline.standardNightFen : baseline.agreementNightFen));
  const keys = {
    schedule: JSON.stringify([baseline.tripId, baseline.version, schedule]),
    transport: JSON.stringify([baseline.transportFen, baseline.changeFeeFen]),
    hotel: JSON.stringify([baseline.hotelFen, lodging, nightFen]),
    incidentals: JSON.stringify([baseline.incidentalsFen, baseline.extraIncidentalsDayFen]),
    policy: JSON.stringify(policy),
    budget: JSON.stringify([baseline.budgetFen, baseline.projectAvailableFen]),
  };
  const previous = prior?.engineVersion === tripRuleEngineVersion ? prior : undefined;
  const recomputed = propagateInvalidation(nodeOrder.filter((name) => previous?.keys[name] !== keys[name]));
  function node<K extends Node>(name: K, compute: () => TripNodes[K]): TripNodes[K] {
    return previous && !recomputed.includes(name) ? previous.result.nodes[name] : compute();
  }
  const expense = (base: number, delta: number): Expense => ({ amountFen: fen(fen(base) + fen(delta)), deltaFen: delta });
  const transport = node('transport', () => expense(baseline.transportFen, baseline.changeFeeFen));
  const hotel = node('hotel', () => ({ lodging, nightFen, nights: schedule.extraNights.length,
    ...expense(baseline.hotelFen, schedule.extraNights.length * nightFen) }));
  const incidentals = node('incidentals', () => expense(baseline.incidentalsFen, fen(baseline.extraIncidentalsDayFen) * schedule.extensionDays));
  const result: TripCalculation = { nodes: { schedule: node('schedule', () => schedule), transport, hotel, incidentals,
    policy: node('policy', () => calculatePolicy(schedule, policy, nightFen)),
    budget: node('budget', () => calculateBudget(baseline, [transport.amountFen, hotel.amountFen, incidentals.amountFen])),
  }, lines: [
    { label: '机票及改签', ...transport },
    { label: '住宿', amountFen: hotel.amountFen, deltaFen: hotel.deltaFen },
    { label: '杂费', ...incidentals },
  ] };
  return { keys, result, engineVersion: tripRuleEngineVersion, recomputed } as const;
}

export function calculateTripChange(baseline: TripBaseline, schedule: TripSchedule, lodging: 'standard' | 'agreement', policy: TripPolicyInput) {
  return recalculateTripChange(baseline, schedule, lodging, policy).result;
}
