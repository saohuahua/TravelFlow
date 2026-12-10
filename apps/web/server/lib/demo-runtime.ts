import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { Identity } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { runTripHarness } from '@travelflow/ai-core/trip/harness';
import { getRouterParam, type H3Event } from 'h3';
import { openDemoDatabase } from './demo-db';
import { currentEmployee } from './demo-identity';
import { advanceRun, listTrips, readRun, readSession, recentPolicyRuns, restoreRuns, tripDetail, type EventBody } from './demo-repository';
import { api, fail } from './demo-http';
import { answerPolicy } from './policy-answer';
import { prepareComparison, readHotelPolicy, readTripFixture, saveTripComparison, type TripFixture } from './trip-store';

let database: Promise<DatabaseSync> | undefined;
const activeRuns = new Set<AbortController>();
const notifications = new EventEmitter().setMaxListeners(0);

export function getDemoDatabase(event?: H3Event) {
  const config = useRuntimeConfig(event);
  if (!config.demoEnabled) fail(404, 'DEMO_DISABLED', '演示入口未启用');
  database ??= openDemoDatabase(config.demoDatabase, config.demoTestAccounts).then((db) => {
    try { restoreRuns(db); return db; } catch (error) { db.close(); throw error; }
  }).catch((error) => { database = undefined; throw error; });
  return database;
}

export async function closeDemoDatabase() {
  for (const run of activeRuns) run.abort();
  activeRuns.clear();
  const instance = database;
  database = undefined;
  await instance?.then((db) => db.close(), () => {});
}

export function employeeApi<T>(handler: (event: H3Event, db: DatabaseSync, scope: ReturnType<typeof currentEmployee>) => T) {
  return api(async (event) => {
    if (!useRuntimeConfig(event).demoEnabled) fail(401, 'SIGN_IN_REQUIRED', '请先登录');
    const db = await getDemoDatabase(event);
    return handler(event, db, currentEmployee(event, db));
  });
}

export function resourceId(event: H3Event) {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'RESOURCE_NOT_FOUND', '未找到该资源');
  return id;
}

function scheduleRun(db: DatabaseSync, identity: Identity, runId: string, failureCode: string,
  work: (signal: AbortSignal, shutdown: AbortSignal) => Promise<void>) {
  const controller = new AbortController();
  activeRuns.add(controller);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
  setImmediate(() => void work(signal, controller.signal).catch((cause) => {
    if (controller.signal.aborted) return;
    try {
      const errorCode = cause instanceof Error && cause.message === 'TRIP_BASE_CHANGED' ? 'TRIP_BASE_CHANGED' : failureCode;
      advanceRun(db, identity, runId, [{ type: 'run.status', payload: { status: 'failed', errorCode } }]);
      notifications.emit(runId);
    } catch { console.error('TravelFlow could not persist Run failure'); }
  }).finally(() => activeRuns.delete(controller)));
}

export function queueTripRun(db: DatabaseSync, identity: Identity, runId: string) {
  scheduleRun(db, identity, runId, 'TRIP_RUN_FAILED', async (signal) => {
    signal.throwIfAborted();
    const { snapshot } = readRun(db, identity, runId);
    const revision = snapshot.revision;
    const session = readSession(db, identity, snapshot.sessionId);
    const trip = session.tripId ? tripDetail(db, identity, session.tripId) : listTrips(db, identity)[0];
    const progress = (status: 'running' | 'succeeded'): EventBody => ({ type: 'ui.block.upsert', payload: { block: {
      id: 'trip-progress', kind: 'execution_progress', schemaVersion: 1, revision,
      data: { steps: [{ id: 'read-trip', label: '核对差旅信息', status }] },
    } } });
    if (!advanceRun(db, identity, runId, [progress('running')], { expectedRevision: revision })) return;
    notifications.emit(runId);

    let baseline: TripFixture | null = null;
    const result = await runTripHarness(snapshot.messages[0]?.text ?? '', {
      readTrip: () => {
        const active = readRun(db, identity, runId).snapshot;
        if (!trip || active.revision !== revision || active.status !== 'running') return null;
        baseline = readTripFixture(db, identity, trip.id);
        return baseline;
      },
      hotelPolicy: (dates) => {
        if (!baseline || !snapshot.policySnapshotId) throw new Error('Missing scoped policy snapshot');
        return readHotelPolicy(db, identity, snapshot.policySnapshotId, baseline.cityTier, dates);
      },
    }, signal, (event) => {
      if (!signal.aborted && advanceRun(db, identity, runId, [{ type: 'tool.status', payload: event }], { expectedRevision: revision })) {
        notifications.emit(runId);
      }
    });

    // Keep the Mock progress visible long enough to exercise the same SSE path as a delayed provider.
    await delay(500, undefined, { signal });
    const { outcome, skill, model } = result;
    const blocks: EventBody[] = [progress('succeeded')];
    let text: string;
    let save: (() => void) | undefined;
    if (outcome.kind === 'trial') {
      const comparison = prepareComparison(identity, snapshot, outcome, { ...skill, model });
      const scenarios = comparison.scenarios.map(({ draft, calculation }) => ({
        draftId: draft.id, calculationId: calculation.id, branchId: draft.branchId, label: calculation.title,
        totalFen: calculation.result.nodes.budget.totalFen, deltaFen: calculation.result.nodes.budget.deltaFen,
        excessFen: calculation.result.nodes.budget.excessFen, lines: [...calculation.result.lines], conflicts: [],
      }));
      const first = comparison.scenarios[0]!.calculation;
      const schedule = first.result.nodes.schedule;
      const impact = { calculationId: first.id, lines: [...first.result.lines], evidenceIds: first.evidenceIds,
        budgetFen: first.result.nodes.budget.budgetFen, totalFen: first.result.nodes.budget.totalFen,
        excessFen: first.result.nodes.budget.excessFen, schedule: { oldReturnDate: outcome.baseline.returnDate,
          returnDate: schedule.returnDate, meetingDate: schedule.meetingDate, extraNights: schedule.extraNights.length } };
      const coverage = outcome.scenarios.some(({ nodes }) => nodes.policy.status === 'unverified')
        ? (comparison.sources.length ? 'partial' : 'unsupported') : 'supported';
      blocks.push(
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-change-impact', kind: 'trip_change_impact', schemaVersion: 1, revision, data: impact } } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-ab-comparison', kind: 'scenario_compare', schemaVersion: 1, revision, data: { scenarios } } } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-policy-evidence', kind: 'policy_evidence', schemaVersion: 1, revision,
          data: { level: coverage, refs: comparison.sources, snapshotId: outcome.policy.snapshotId } } } },
      );
      text = `会议延期后，需要重新核对返程交通、住宿日期和预算。已试算两个方案，返程调整至 ${schedule.returnDate}。`;
      save = () => {
        if (readTripFixture(db, identity, outcome.baseline.tripId)?.version !== outcome.baseline.version) {
          throw new Error('TRIP_BASE_CHANGED');
        }
        saveTripComparison(db, comparison);
      };
    } else if (outcome.kind === 'conflict' || outcome.kind === 'missing' || outcome.kind === 'no_trip') {
      text = outcome.kind === 'conflict' ? '保留原机票与调整后的返程日期冲突。请确认是否允许改签，或提供新的时间要求。'
        : outcome.kind === 'missing' ? '请告诉我会议延期几天，或提供明确的新会议日期。' : '当前没有可试算的演示行程，请先选择行程。';
      const fields = outcome.kind === 'conflict' ? ['return_ticket'] : outcome.kind === 'missing' ? ['meeting_date'] : ['trip'];
      blocks.push({ type: 'ui.block.upsert', payload: { block: { id: 'trip-clarification', kind: 'missing_information', schemaVersion: 1, revision,
        data: { fields, message: text } } } });
    } else if (outcome.kind === 'unavailable') {
      throw new Error('Trip tool unavailable');
    } else {
      const first = trip ? `已核对当前演示行程「${trip.title}」。` : '当前没有可核对的演示行程。';
      text = `${first}请告诉我差旅地点、日期或具体变更，我可以帮你梳理要核对的信息。`;
    }
    advanceRun(db, identity, runId, [
      { type: 'message.completed', payload: { messageId: `${runId}:reply`, text } },
      ...blocks, { type: 'run.status', payload: { status: 'succeeded' } },
    ], { expectedRevision: revision, save });
    notifications.emit(runId);
  });
}

export function queuePolicyRun(db: DatabaseSync, identity: Identity, runId: string, config: Parameters<typeof answerPolicy>[4]) {
  scheduleRun(db, identity, runId, 'POLICY_RUN_FAILED', async (signal, shutdown) => {
    if (shutdown.aborted) return;
    const { snapshot } = readRun(db, identity, runId);
    const messageId = `${runId}:reply`;
    const input = snapshot.messages[0]?.text ?? '';
    const plan = planQuestion(input);
    let question = input;
    if (input.length <= 80 && !plan.categories.length && !plan.topics.length) {
      const earlier = recentPolicyRuns(db, identity, snapshot.sessionId, runId);
      for (const previous of earlier) {
        if (!previous.blocks.some(({ kind }) => kind === 'missing_information')) break;
        const prior = previous.messages[0]?.text;
        if (!prior || planQuestion(prior).invalidDate) break;
        question = `${prior}，${question}`;
      }
    }
    const answer = await answerPolicy(db, identity, question, snapshot.policySnapshotId, config, signal, (stage) => {
      if (shutdown.aborted) return;
      advanceRun(db, identity, runId, [{ type: 'retrieval.stage', payload: stage }]);
      notifications.emit(runId);
    });
    if (shutdown.aborted) return;
    advanceRun(db, identity, runId, [
      { type: 'message.completed', payload: { messageId, text: answer.text } },
      { type: 'ui.block.upsert', payload: { block: { id: 'policy-evidence', kind: 'policy_evidence', schemaVersion: 1,
        revision: snapshot.revision, data: { level: answer.level, refs: answer.refs, snapshotId: answer.snapshotId } } } },
      ...(answer.missing.length ? [{ type: 'ui.block.upsert' as const, payload: { block: {
        id: 'policy-missing', kind: 'missing_information' as const, schemaVersion: 1 as const, revision: snapshot.revision,
        data: { fields: answer.missing, message: '请在同一会话补充问题条件。' },
      } } }] : []),
      { type: 'run.status', payload: { status: 'succeeded' } },
    ]);
    notifications.emit(runId);
  });
}

export function waitForRun(runId: string, signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    const done = (changed: boolean) => {
      clearTimeout(timer);
      notifications.off(runId, wake);
      signal.removeEventListener('abort', wake);
      resolve(changed);
    };
    const wake = () => done(true);
    const timer = setTimeout(() => done(false), 15_000);
    notifications.once(runId, wake);
    signal.addEventListener('abort', wake, { once: true });
  });
}
