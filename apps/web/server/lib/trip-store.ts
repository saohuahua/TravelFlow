import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import { tripRuleEngineVersion, type CachedTripCalculation, type TripBaseline, type TripCalculation,
  type TripConstraints, type TripNode, type TripPolicyInput } from '@travelflow/ai-core/trip/calculate';
import type { TripTrial } from '@travelflow/ai-core/trip/harness';
import { AppEventSchema, RunSnapshotSchema, type AgentUIBlock, type Identity, type RunSnapshot, type RunTrajectoryView,
  type TrajectoryStep } from '@travelflow/shared/protocol';
import type { PolicySource } from '@travelflow/shared/policy';
import type { TripCalculationView, TripOverview, TripSavedCalculation } from '@travelflow/shared/trip';
import { listSessions, readRun, tripDetail } from './demo-repository';
import { fail } from './demo-http';
import { createPolicyResolver, policyScope, resolveEmployeeAllowances } from './policy-store';

export type TripFixture = TripBaseline & { cityTier: number };

export function readTripFixture(db: DatabaseSync, identity: Identity, tripId?: string | null) {
  const row = db.prepare(`SELECT t.id AS tripId, t.version, t.start_date AS startDate, t.end_date AS endDate,
    t.estimated_fen AS estimatedFen, t.budget_fen AS budgetFen, c.meeting_date AS meetingDate, c.return_date AS returnDate, c.city_tier AS cityTier,
    c.transport_fen AS transportFen, c.hotel_fen AS hotelFen, c.incidentals_fen AS incidentalsFen,
    c.change_fee_fen AS changeFeeFen, c.standard_night_fen AS standardNightFen, c.agreement_night_fen AS agreementNightFen,
    c.extra_incidentals_day_fen AS extraIncidentalsDayFen, COALESCE(p.remaining_fen, c.project_available_fen) AS projectAvailableFen
    FROM demo_trips t JOIN demo_trip_change_terms c ON c.tenant_id = t.tenant_id AND c.trip_id = t.id
    LEFT JOIN demo_trip_budget_refs ref ON ref.tenant_id = t.tenant_id AND ref.trip_id = t.id
    LEFT JOIN demo_budget_pools p ON p.tenant_id = ref.tenant_id AND p.project_id = ref.project_id AND p.budget_month = ref.budget_month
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
  businessSnapshotId: string; constraints: TripConstraints; scenario: 'A' | 'B'; parentDraftId?: string };
type Calculation = { id: string; draftId: string; revision: number; ruleEngineVersion: string; inputHash: string;
  title: string; result: TripCalculation; evidenceIds: string[]; keys?: CachedTripCalculation['keys']; recomputedNodes?: TripNode[] };

export function readTripCheckpoint(db: DatabaseSync, run: RunSnapshot, revision = run.revision) {
  const row = db.prepare(`SELECT id, snapshot_json FROM demo_trip_business_snapshots WHERE run_id = ?`).get(run.runId);
  if (!row) return undefined;
  const rows = db.prepare(`SELECT d.draft_json, c.calculation_json FROM demo_trip_drafts d
    JOIN demo_trip_calculations c ON c.draft_id = d.id AND c.run_id = d.run_id
    WHERE d.run_id = ? AND d.branch_id = ? AND d.revision = ? ORDER BY d.scenario`).all(run.runId, run.branchId, revision);
  const [draft] = rows.map(({ draft_json }) => JSON.parse(String(draft_json)) as Draft);
  const calculations = rows.map(({ calculation_json }) => JSON.parse(String(calculation_json)) as Calculation);
  const baseline = JSON.parse(String(row.snapshot_json)) as TripBaseline;
  return { businessSnapshotId: String(row.id), baseline,
    draftIds: calculations.map(({ draftId }) => draftId),
    evidenceIds: [...new Set(calculations.flatMap(({ evidenceIds }) => evidenceIds))],
    policySnapshotId: draft?.policySnapshotId,
    ...(draft ? { prior: { baseline, constraints: draft.constraints,
      scenarios: calculations.map(({ keys, ruleEngineVersion, result }): CachedTripCalculation | undefined =>
        keys && ruleEngineVersion === tripRuleEngineVersion ? { keys, engineVersion: ruleEngineVersion, result } : undefined) } } : {}) };
}

export function lastBranchTrial(db: DatabaseSync, run: RunSnapshot) {
  const row = db.prepare(`SELECT d.revision, r.snapshot_json FROM demo_trip_drafts d
    JOIN demo_runs r ON r.id = d.run_id AND r.branch_id = d.branch_id
    WHERE d.branch_id = ? ORDER BY r.rowid DESC, d.revision DESC LIMIT 1`).get(run.branchId);
  return row ? readTripCheckpoint(db, RunSnapshotSchema.parse(JSON.parse(String(row.snapshot_json))), Number(row.revision)) : undefined;
}

export function currentTripCalculation(db: DatabaseSync, identity: Identity, run: RunSnapshot, calculationId: string) {
  const row = db.prepare(`SELECT d.draft_json, c.calculation_json, b.snapshot_json FROM demo_trip_drafts d
    JOIN demo_trip_calculations c ON c.draft_id = d.id AND c.run_id = d.run_id
    JOIN demo_trip_business_snapshots b ON b.id = d.business_snapshot_id AND b.run_id = d.run_id
    JOIN demo_trips t ON t.tenant_id = b.tenant_id AND t.id = b.trip_id
    WHERE d.run_id = ? AND d.branch_id = ? AND d.revision = ? AND c.id = ?
      AND t.tenant_id = ? AND t.actor_id = ?`).get(run.runId, run.branchId, run.revision, calculationId, identity.tenantId, identity.actorId);
  if (!row) fail(404, 'CALCULATION_NOT_FOUND', '在当前试算中找不到该方案');
  return { draft: JSON.parse(String(row.draft_json)) as Draft, calculation: JSON.parse(String(row.calculation_json)) as Calculation,
    baseline: JSON.parse(String(row.snapshot_json)) as TripBaseline };
}

export function prepareComparison(identity: Identity, run: RunSnapshot, trial: TripTrial,
  selected: { id: string; version: string; model: string }, previous?: ReturnType<typeof readTripCheckpoint>) {
  const { baseline, policy, constraints } = trial;
  const { runId, branchId, revision } = run;
  const businessSnapshot = { id: previous?.businessSnapshotId ?? randomUUID(), runId, baseline };
  const accessScope = { tenantId: identity.tenantId, actorId: identity.actorId, tripId: baseline.tripId };
  const sourceRefs = new Map<string, PolicySource>();
  const evidence: Evidence[] = [
    { id: randomUUID(), kind: 'trip', sourceId: baseline.tripId, sourceVersion: String(baseline.version),
      anchorOrField: 'estimated_cost_and_budget', label: '原行程、费用及批准预算', contentHash: policyHash(baseline), accessScope },
    { id: randomUUID(), kind: 'tool', sourceId: 'propose_trip_change', sourceVersion: selected.version, anchorOrField: selected.id,
      label: '差旅变更试算工具', contentHash: policyHash({ selected, constraints, totals: trial.scenarios.map(({ result }) => result.nodes.budget) }), accessScope },
  ];
  for (const night of policy.hotelNights) {
    if (!night.source) continue;
    const { anchorId, versionId, versionLabel } = night.source;
    if (sourceRefs.has(anchorId)) continue;
    sourceRefs.set(anchorId, night.source);
    evidence.push({ id: randomUUID(), kind: 'policy', sourceId: versionId, sourceVersion: versionLabel ?? versionId, anchorOrField: anchorId,
      label: night.source.title ?? '住宿差旅标准', contentHash: policyHash({ versionId, anchorId, capFen: night.capFen, snapshotId: policy.snapshotId }), accessScope });
  }
  const scenarios = trial.scenarios.map(({ result, keys, recomputed }, index): { draft: Draft; calculation: Calculation } => {
    const scenario = index === 0 ? 'A' : 'B';
    const draft: Draft = { id: randomUUID(), branchId, baseTripVersion: baseline.version, revision, policySnapshotId: policy.snapshotId,
      businessSnapshotId: businessSnapshot.id, constraints, scenario,
      ...(previous?.draftIds[index] ? { parentDraftId: previous.draftIds[index] } : {}) };
    return { draft, calculation: {
      id: randomUUID(), draftId: draft.id, revision, ruleEngineVersion: tripRuleEngineVersion,
      inputHash: policyHash({ baseline, constraints, policy, scenario, ruleEngineVersion: tripRuleEngineVersion }),
      title: scenario === 'A' ? 'A · 原酒店' : 'B · 协议酒店',
      result, keys, recomputedNodes: recomputed, evidenceIds: evidence.map(({ id }) => id),
    } };
  });
  return { tenantId: identity.tenantId, businessSnapshot, scenarios, evidence, sources: [...sourceRefs.values()] };
}

export function saveTripComparison(db: DatabaseSync, comparison: ReturnType<typeof prepareComparison>) {
  const { businessSnapshot, scenarios, evidence } = comparison;
  const { id, runId, baseline } = businessSnapshot;
  db.prepare('INSERT INTO demo_trip_business_snapshots VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO NOTHING')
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

export function copyTripDrafts(db: DatabaseSync, identity: Identity, source: RunSnapshot, target: RunSnapshot): AgentUIBlock[] {
  const saved = db.prepare(`SELECT id, trip_id, base_trip_version, snapshot_json FROM demo_trip_business_snapshots
    WHERE tenant_id = ? AND run_id = ?`).get(identity.tenantId, source.runId);
  const copies = new Map<string, { draftId: string; calculationId: string }>();
  if (saved) {
    const businessId = randomUUID();
    const records = db.prepare(`SELECT d.draft_json, c.calculation_json FROM demo_trip_drafts d
      JOIN demo_trip_calculations c ON c.draft_id = d.id AND c.run_id = d.run_id
      WHERE d.business_snapshot_id = ? AND d.run_id = ? AND d.branch_id = ? AND d.revision = ?`)
      .all(saved.id!, source.runId, source.branchId, source.revision);
    if (records.length) db.prepare('INSERT INTO demo_trip_business_snapshots VALUES (?, ?, ?, ?, ?, ?)')
      .run(businessId, target.runId, identity.tenantId, saved.trip_id!, saved.base_trip_version!, saved.snapshot_json!);
    for (const record of records) {
      const draft = JSON.parse(String(record.draft_json)) as Draft;
      const calculation = JSON.parse(String(record.calculation_json)) as Calculation;
      const copy = { ...draft, id: randomUUID(), branchId: target.branchId, revision: target.revision,
        businessSnapshotId: businessId, parentDraftId: draft.id };
      db.prepare('INSERT INTO demo_trip_drafts VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(copy.id, target.runId, businessId, copy.branchId, copy.revision, copy.scenario, JSON.stringify(copy));
      const calculated = { ...calculation, id: randomUUID(), draftId: copy.id, revision: target.revision, recomputedNodes: [] };
      db.prepare('INSERT INTO demo_trip_calculations VALUES (?, ?, ?, ?)')
        .run(calculated.id, copy.id, target.runId, JSON.stringify(calculated));
      db.prepare(`INSERT INTO demo_trip_calculation_evidence SELECT ?, evidence_id FROM demo_trip_calculation_evidence
        WHERE calculation_id = ?`).run(calculated.id, calculation.id);
      copies.set(calculation.id, { draftId: copy.id, calculationId: calculated.id });
    }
  }
  return source.blocks.flatMap((block): AgentUIBlock[] => {
    if (block.kind === 'approval_action' || block.kind === 'execution_progress') return [];
    if (block.kind === 'scenario_compare') return [{ ...block, revision: target.revision, data: { ...block.data,
      scenarios: block.data.scenarios.map((item) => {
        const copied = copies.get(item.calculationId);
        if (!copied) throw new Error('Missing scenario in branch checkpoint');
        return { ...item, ...copied, branchId: target.branchId };
      }),
    } }];
    if (block.kind === 'trip_change_impact') {
      const copied = copies.get(block.data.calculationId);
      if (!copied) throw new Error('Missing impact in branch checkpoint');
      return [{ ...block, revision: target.revision, data: { ...block.data, calculationId: copied.calculationId } }];
    }
    return [{ ...block, revision: target.revision }];
  });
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
    WHERE l.calculation_id = ? AND json_extract(e.evidence_json, '$.accessScope.tenantId') = ?
      AND json_extract(e.evidence_json, '$.accessScope.actorId') = ?
      AND json_extract(e.evidence_json, '$.accessScope.tripId') = ?
    ORDER BY e.rowid`).all(calculationId, identity.tenantId, identity.actorId, baseline.tripId).map((row) => {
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
    policy: { snapshotId: nodes.policy.snapshotId, status: nodes.policy.status, sources: [...sources.values()] }, evidence: entries,
    ...(calculation.recomputedNodes ? { recomputedNodes: calculation.recomputedNodes } : {}) };
}

export function listTripCalculations(db: DatabaseSync, identity: Identity, tripId: string): TripSavedCalculation[] {
  const rows = db.prepare(`SELECT r.id AS runId, COALESCE(sess.root_session_id, sess.id) AS sessionId, r.branch_id AS branchId,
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
  const changeRequests = db.prepare(`SELECT c.id, c.submitted_action_id AS submittedActionId, c.status, c.created_at AS createdAt, json_extract(a.payload_json, '$.scenario') AS title,
    json_extract(a.payload_json, '$.returnDate') AS returnDate, json_extract(a.payload_json, '$.totalFen') AS totalFen
    FROM demo_trip_change_requests c JOIN demo_trip_actions a ON a.id = c.submitted_action_id AND a.tenant_id = c.tenant_id
    WHERE c.tenant_id = ? AND c.trip_id = ? AND a.actor_id = ? ORDER BY c.rowid DESC LIMIT 12`)
    .all(identity.tenantId, tripId, identity.actorId) as unknown as TripOverview['changeRequests'];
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
    changeRequests,
  };
}

const stageTitles: Record<string, string> = {
  filter: '适用范围过滤', lexical: '词法检索', vector: '向量检索',
  fusion: '候选融合', rerank: '精排重排序', retry: '缺口补检', coverage: '证据覆盖判定',
};
const toolTitles: Record<string, string> = {
  propose_trip_change: '差旅变更试算工具',
  read_trip: '读取差旅行程',
  search_policy: '查询差旅制度',
};

export function readRunTrajectory(db: DatabaseSync, identity: Identity, runId: string): RunTrajectoryView {
  const { snapshot } = readRun(db, identity, runId);
  const meta = db.prepare(`SELECT s.kind FROM demo_runs r JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id
    WHERE r.id = ? AND s.tenant_id = ? AND s.actor_id = ?`).get(runId, identity.tenantId, identity.actorId) as
    { kind: 'travel' | 'policy' } | undefined;
  const kind = meta?.kind ?? 'travel';

  const eventRows = db.prepare(`SELECT e.event_json FROM demo_trace_events e JOIN demo_runs r ON r.id = e.run_id
    JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id
    WHERE s.tenant_id = ? AND s.actor_id = ? AND e.run_id = ? ORDER BY e.seq`).all(identity.tenantId, identity.actorId, runId);
  const steps: TrajectoryStep[] = [];
  const toolIdx = new Map<string, number>();
  const retrievalFunnel: RunTrajectoryView['retrievalFunnel'] = [];

  for (const row of eventRows) {
    const parsed = AppEventSchema.safeParse(JSON.parse(String(row.event_json)));
    if (!parsed.success) continue;
    const event = parsed.data;
    if (event.type === 'run.started' || event.type === 'revision.changed') {
      if (event.type === 'revision.changed') {
        for (const step of steps) if (step.revision < event.revision && step.status === 'running') step.status = 'superseded';
      }
      steps.push({
        id: `${event.runId}:rev:${event.revision}`,
        revision: event.revision,
        kind: event.revision > 1 ? 'steering' : 'run',
        label: event.revision > 1 ? `第 ${event.revision} 次修订试算（Steering）` : (kind === 'policy' ? '制度检索启动' : '差旅助手启动'),
        status: 'running',
        startAt: event.at,
        durationMs: null,
      });
    } else if (event.type === 'run.status') {
      const root = steps.findLast((item) => (item.kind === 'run' || item.kind === 'steering') && item.revision === event.revision);
      if (root) {
        root.status = event.payload.status === 'waiting_approval' ? 'succeeded' : event.payload.status;
        root.endAt = event.payload.status === 'running' ? undefined : event.at;
        root.durationMs = root.endAt ? Math.max(0, Date.parse(root.endAt) - Date.parse(root.startAt)) : null;
        if (event.payload.errorCode) root.errorCode = event.payload.errorCode;
      }
    } else if (event.type === 'tool.status') {
      const key = `${event.revision}:${event.payload.toolCallId}`;
      const existingIndex = toolIdx.get(key);
      const label = toolTitles[event.payload.name] ?? event.payload.name;
      if (existingIndex !== undefined) {
        const current = steps[existingIndex]!;
        current.status = event.payload.status;
        current.endAt = event.payload.status === 'running' ? undefined : event.at;
        current.durationMs = current.endAt ? Math.max(0, Date.parse(current.endAt) - Date.parse(current.startAt)) : null;
        if (event.payload.errorCode) current.errorCode = event.payload.errorCode;
      } else {
        toolIdx.set(key, steps.length);
        steps.push({
          id: `${event.runId}:tool:${key}`,
          revision: event.revision,
          kind: 'tool',
          label,
          status: event.payload.status,
          startAt: event.at,
          ...(event.payload.status !== 'running' ? { endAt: event.at, durationMs: 0 } : { durationMs: null }),
          detail: event.payload.name,
          ...(event.payload.errorCode ? { errorCode: event.payload.errorCode } : {}),
        });
      }
    } else if (event.type === 'retrieval.stage') {
      const stage = event.payload.stage;
      const startAt = event.payload.startedAt ?? event.at;
      const durationMs = Math.max(0, Date.parse(event.at) - Date.parse(startAt));
      const label = stageTitles[stage] ?? stage;
      steps.push({
        id: `${event.runId}:rag:${event.seq}`,
        revision: event.revision,
        kind: 'retrieval',
        label,
        status: event.payload.errorCode ? 'failed' : 'succeeded',
        startAt,
        endAt: event.at,
        durationMs,
        count: event.payload.count,
        ...(event.payload.errorCode ? { errorCode: event.payload.errorCode } : {}),
      });
      retrievalFunnel.push({
        stage,
        label,
        count: event.payload.count,
        ...(event.payload.errorCode ? { errorCode: event.payload.errorCode } : {}),
        sources: event.payload.candidates ?? [],
      });
    }
  }

  let recomputedNodes: TripNode[] = [];
  let evidenceCount = 0;
  if (kind === 'travel') {
    const calcRows = db.prepare(`SELECT c.id, c.calculation_json FROM demo_trip_calculations c
      JOIN demo_trip_drafts d ON d.id = c.draft_id AND d.run_id = c.run_id
      WHERE c.run_id = ? AND d.revision = ? ORDER BY d.scenario DESC LIMIT 2`).all(runId, snapshot.revision);
    const nodeSet = new Set<TripNode>();
    for (const calcRow of calcRows) {
      const parsed = JSON.parse(String(calcRow.calculation_json)) as Calculation;
      for (const node of parsed.recomputedNodes ?? []) nodeSet.add(node);
      evidenceCount = Math.max(evidenceCount, parsed.evidenceIds.length);
    }
    if (!nodeSet.size && calcRows.length) {
      for (const n of ['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget'] as const) nodeSet.add(n);
    }
    recomputedNodes = [...nodeSet];
  }

  const ctx = db.prepare(`SELECT history_before, history_after FROM demo_trace_context WHERE run_id = ? AND revision = ?`)
    .get(runId, snapshot.revision) as { history_before: number; history_after: number } | undefined;
  const contextCompressed = Boolean(ctx && ctx.history_before > ctx.history_after);

  return {
    runId,
    kind,
    revision: snapshot.revision,
    mode: snapshot.mode,
    status: snapshot.status,
    steps,
    recomputedNodes,
    evidenceCount,
    contextCompressed,
    retrievalFunnel,
  };
}
