import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type { TripBaseline, TripCalculation, TripConstraints, TripPolicyInput } from '@travelflow/ai-core/trip/calculate';
import type { Identity, RunSnapshot } from '@travelflow/shared/protocol';
import type { PolicySource } from '@travelflow/shared/policy';
import type { TripCalculationView, TripOverview, TripSavedCalculation } from '@travelflow/shared/trip';
import { listSessions, readRun, tripDetail } from './demo-repository';
import { fail } from './demo-http';
import { createPolicyResolver, policyScope, resolveEmployeeAllowances } from './policy-store';

export type TripFixture = TripBaseline & { cityTier: number };
const ruleEngineVersion = 'trip-change-v1';

export function readTripFixture(db: DatabaseSync, identity: Identity, tripId?: string | null) {
  const row = db.prepare(`SELECT t.id AS tripId, t.version, t.start_date AS startDate, t.end_date AS endDate,
    t.estimated_fen AS estimatedFen, t.budget_fen AS budgetFen, c.meeting_date AS meetingDate, c.return_date AS returnDate, c.city_tier AS cityTier,
    c.transport_fen AS transportFen, c.hotel_fen AS hotelFen, c.incidentals_fen AS incidentalsFen,
    c.change_fee_fen AS changeFeeFen, c.standard_night_fen AS standardNightFen, c.agreement_night_fen AS agreementNightFen,
    c.extra_incidentals_day_fen AS extraIncidentalsDayFen, c.project_available_fen AS projectAvailableFen
    FROM demo_trips t JOIN demo_trip_change_terms c ON c.tenant_id = t.tenant_id AND c.trip_id = t.id
    WHERE t.tenant_id = ? AND t.actor_id = ? AND (? IS NULL OR t.id = ?) ORDER BY t.start_date DESC, t.id LIMIT 1`)
    .get(identity.tenantId, identity.actorId, tripId ?? null, tripId ?? null);
  if (!row) return null;
  const { estimatedFen, ...fixture } = row as unknown as TripFixture & { estimatedFen: number };
  if (estimatedFen !== fixture.transportFen + fixture.hotelFen + fixture.incidentalsFen) return null;
  return fixture;
}

export function readHotelPolicy(db: DatabaseSync, identity: Identity, snapshotId: string, cityTier: number,
  dates: readonly string[]): TripPolicyInput {
  const scope = policyScope(identity);
  const resolver = createPolicyResolver(db, scope, snapshotId);
  return { snapshotId, hotelNights: dates.map((date) => {
    const evaluated = resolver.decide({ category: 'hotel', serviceDate: date, departmentId: scope.departmentId, level: identity.level, cityTier });
    const rule = evaluated.kind === 'matched' ? evaluated.rules.find((item) => item.slot === 'hotel.cap' && item.unit === 'night') : undefined;
    const document = resolver.versions.find(({ versionId }) => versionId === rule?.versionId);
    if (rule?.effect.kind !== 'capFen' || !document) return { date, capFen: null };
    return { date, capFen: rule.effect.amountFen, source: { versionId: rule.versionId, anchorId: rule.anchorId,
      applicableOn: date, title: document.title, versionLabel: document.versionLabel } };
  }) };
}

type Evidence = { id: string; kind: 'trip' | 'policy' | 'tool'; sourceId: string; sourceVersion: string; anchorOrField: string;
  label: string; contentHash: string; accessScope: { tenantId: string; actorId: string; tripId: string } };
type Draft = { id: string; branchId: string; baseTripVersion: number; revision: number; policySnapshotId: string;
  businessSnapshotId: string; constraints: TripConstraints; scenario: 'A' | 'B' };
type Calculation = { id: string; draftId: string; revision: number; ruleEngineVersion: string; inputHash: string;
  title: string; result: TripCalculation; evidenceIds: string[] };

export function prepareComparison(identity: Identity, run: RunSnapshot, trial: { baseline: TripBaseline; constraints: TripConstraints;
  policy: TripPolicyInput; scenarios: [TripCalculation, TripCalculation] }, selected: { id: string; version: string; model: string }) {
  const { baseline, policy, constraints } = trial;
  const { runId, branchId, revision } = run;
  const businessSnapshot = { id: randomUUID(), runId, baseline };
  const accessScope = { tenantId: identity.tenantId, actorId: identity.actorId, tripId: baseline.tripId };
  const sourceRefs = new Map<string, PolicySource>();
  const evidence: Evidence[] = [
    { id: randomUUID(), kind: 'trip', sourceId: baseline.tripId, sourceVersion: String(baseline.version),
      anchorOrField: 'estimated_cost_and_budget', label: '原行程、费用及批准预算', contentHash: policyHash(baseline), accessScope },
    { id: randomUUID(), kind: 'tool', sourceId: 'propose_trip_change', sourceVersion: selected.version, anchorOrField: selected.id,
      label: '差旅变更试算工具', contentHash: policyHash({ selected, constraints, totals: trial.scenarios.map(({ nodes }) => nodes.budget) }), accessScope },
  ];
  for (const night of policy.hotelNights) {
    if (!night.source) continue;
    const { anchorId, versionId, versionLabel } = night.source;
    if (sourceRefs.has(anchorId)) continue;
    sourceRefs.set(anchorId, night.source);
    evidence.push({ id: randomUUID(), kind: 'policy', sourceId: versionId, sourceVersion: versionLabel ?? versionId, anchorOrField: anchorId,
      label: night.source.title ?? '住宿差旅标准', contentHash: policyHash({ versionId, anchorId, capFen: night.capFen, snapshotId: policy.snapshotId }), accessScope });
  }
  const scenarios = trial.scenarios.map((result, index): { draft: Draft; calculation: Calculation } => {
    const scenario = index === 0 ? 'A' : 'B';
    const draft: Draft = { id: randomUUID(), branchId, baseTripVersion: baseline.version, revision, policySnapshotId: policy.snapshotId,
      businessSnapshotId: businessSnapshot.id, constraints, scenario };
    return { draft, calculation: {
      id: randomUUID(), draftId: draft.id, revision, ruleEngineVersion,
      inputHash: policyHash({ baseline, constraints, policy, scenario, ruleEngineVersion }), title: scenario === 'A' ? 'A · 原酒店' : 'B · 协议酒店',
      result, evidenceIds: evidence.map(({ id }) => id),
    } };
  });
  return { tenantId: identity.tenantId, businessSnapshot, scenarios, evidence, sources: [...sourceRefs.values()] };
}

export function saveTripComparison(db: DatabaseSync, comparison: ReturnType<typeof prepareComparison>) {
  const { businessSnapshot, scenarios, evidence } = comparison;
  const { id, runId, baseline } = businessSnapshot;
  db.prepare('INSERT INTO demo_trip_business_snapshots VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, runId, comparison.tenantId, baseline.tripId, baseline.version, JSON.stringify(baseline));
  const insertDraft = db.prepare('INSERT INTO demo_trip_drafts VALUES (?, ?, ?, ?, ?, ?, ?)');
  const insertCalculation = db.prepare('INSERT INTO demo_trip_calculations VALUES (?, ?, ?, ?)');
  const insertEvidence = db.prepare('INSERT INTO demo_trip_evidence VALUES (?, ?, ?)');
  const linkEvidence = db.prepare('INSERT INTO demo_trip_calculation_evidence VALUES (?, ?)');
  for (const item of evidence) insertEvidence.run(item.id, runId, JSON.stringify(item));
  for (const { draft, calculation } of scenarios) {
    insertDraft.run(draft.id, runId, id, draft.branchId, draft.revision, draft.scenario, JSON.stringify(draft));
    insertCalculation.run(calculation.id, draft.id, runId, JSON.stringify(calculation));
    for (const evidenceId of calculation.evidenceIds) linkEvidence.run(calculation.id, evidenceId);
  }
}

export function readTripCalculation(db: DatabaseSync, identity: Identity, runId: string, calculationId: string): TripCalculationView {
  readRun(db, identity, runId);
  const stored = db.prepare(`SELECT c.calculation_json, s.snapshot_json FROM demo_trip_calculations c
    JOIN demo_trip_drafts d ON d.id = c.draft_id AND d.run_id = c.run_id
    JOIN demo_trip_business_snapshots s ON s.id = d.business_snapshot_id AND s.run_id = c.run_id
    WHERE c.id = ? AND c.run_id = ? AND s.tenant_id = ?`).get(calculationId, runId, identity.tenantId);
  if (!stored) fail(404, 'CALCULATION_NOT_FOUND', '未找到试算结果');
  const baseline = JSON.parse(String(stored.snapshot_json)) as TripBaseline;
  const calculation = JSON.parse(String(stored.calculation_json)) as Calculation;
  const entries = db.prepare(`SELECT e.evidence_json FROM demo_trip_calculation_evidence l JOIN demo_trip_evidence e ON e.id = l.evidence_id
    WHERE l.calculation_id = ? AND e.run_id = ? ORDER BY e.rowid`).all(calculationId, runId).map((row) => {
    const item = JSON.parse(String(row.evidence_json)) as Evidence;
    return { kind: item.kind, label: item.label, version: item.sourceVersion };
  });
  const { nodes, lines } = calculation.result;
  const sources = new Map<string, PolicySource>();
  for (const night of nodes.policy.nights) {
    if ('source' in night && night.source && !sources.has(night.source.anchorId)) sources.set(night.source.anchorId, night.source);
  }
  return { calculationId, title: calculation.title, tripId: baseline.tripId, baseTripVersion: baseline.version,
    schedule: { oldReturnDate: baseline.returnDate, returnDate: nodes.schedule.returnDate, meetingDate: nodes.schedule.meetingDate,
      extraNights: nodes.schedule.extraNights.length }, lines: [...lines], totals: nodes.budget,
    policy: { snapshotId: nodes.policy.snapshotId, status: nodes.policy.status, sources: [...sources.values()] }, evidence: entries };
}

export function listTripCalculations(db: DatabaseSync, identity: Identity, tripId: string): TripSavedCalculation[] {
  const rows = db.prepare(`SELECT r.id AS runId, r.session_id AS sessionId, r.branch_id AS branchId,
    c.id AS calculationId, d.scenario, c.calculation_json AS calculationJson, r.created_at AS createdAt
    FROM demo_trip_calculations c
    JOIN demo_trip_drafts d ON d.id = c.draft_id AND d.run_id = c.run_id
    JOIN demo_trip_business_snapshots s ON s.id = d.business_snapshot_id AND s.run_id = c.run_id
    JOIN demo_runs r ON r.id = c.run_id
    JOIN demo_sessions sess ON sess.id = r.session_id AND sess.branch_id = r.branch_id
    WHERE s.tenant_id = ? AND s.trip_id = ? AND sess.actor_id = ?
    ORDER BY r.rowid DESC, d.scenario ASC LIMIT 12`).all(identity.tenantId, tripId, identity.actorId);
  return rows.map((row) => {
    const parsed = JSON.parse(String(row.calculationJson)) as Calculation;
    const { nodes } = parsed.result;
    return {
      runId: String(row.runId),
      sessionId: String(row.sessionId),
      branchId: String(row.branchId),
      calculationId: String(row.calculationId),
      scenario: String(row.scenario) as 'A' | 'B',
      title: parsed.title,
      totalFen: nodes.budget.totalFen,
      deltaFen: nodes.budget.deltaFen,
      excessFen: nodes.budget.excessFen,
      returnDate: nodes.schedule.returnDate,
      policyStatus: nodes.policy.status,
      createdAt: String(row.createdAt),
    };
  });
}

export function readTripOverview(db: DatabaseSync, identity: Identity, tripId: string): TripOverview {
  const trip = tripDetail(db, identity, tripId);
  const fixture = readTripFixture(db, identity, tripId);
  const allowances = resolveEmployeeAllowances(db, identity, trip.startDate).items;
  const calculations = listTripCalculations(db, identity, tripId);
  const sessions = listSessions(db, identity, 'travel').filter((session) => !session.tripId || session.tripId === tripId);
  const terms = fixture ? {
    meetingDate: fixture.meetingDate,
    returnDate: fixture.returnDate,
    cityTier: fixture.cityTier,
    transportFen: fixture.transportFen,
    hotelFen: fixture.hotelFen,
    incidentalsFen: fixture.incidentalsFen,
    changeFeeFen: fixture.changeFeeFen,
    standardNightFen: fixture.standardNightFen,
    agreementNightFen: fixture.agreementNightFen,
    extraIncidentalsDayFen: fixture.extraIncidentalsDayFen,
    projectAvailableFen: fixture.projectAvailableFen,
  } : null;
  return {
    trip: { ...trip, version: fixture?.version ?? 1 },
    terms,
    allowances,
    calculations,
    sessions,
  };
}
