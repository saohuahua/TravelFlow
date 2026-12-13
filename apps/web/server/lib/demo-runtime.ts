import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { Identity } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { defaultAllowedCapabilities } from '@travelflow/ai-core/tools/registry';
import { runTripHarness, validateTripModelConfig, type TripModelConfig, type TripTrial } from '@travelflow/ai-core/trip/harness';
import { compactTripContext, estimateContextTokens } from '@travelflow/ai-core/trip/context';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import { getRouterParam, type H3Event } from 'h3';
import { openDemoDatabase } from './demo-db';
import { currentIdentity, type BusinessIdentity } from './demo-identity';
import { advanceRun, branchConfirmations, branchHistory, listTrips, readRun, readSessionBranch, recentPolicyRuns, restoreRuns, tripDetail, type EventBody } from './demo-repository';
import { api, fail } from './demo-http';
import { answerPolicy } from './policy-answer';
import { lastBranchTrial, prepareComparison, readHotelPolicy, readTripCheckpoint, readTripFixture, saveTripComparison, type TripFixture } from './trip-store';
import { loadSteering } from './trip-steering';
import { restoreReceiptProcessing } from './receipt-files';
import { restoreEvalRuns, stopEvalProcesses } from './ai-eval';
import { saveTraceContext } from './ai-trace';

let database: Promise<DatabaseSync> | undefined;
const activeRuns = new Map<string, AbortController>();
const readyTrials = new Map<string, { revision: number; trial: TripTrial }>();
const notifications = new EventEmitter().setMaxListeners(0);

export function getDemoDatabase(event?: H3Event) {
  const config = useRuntimeConfig(event);
  if (!config.demoEnabled) fail(404, 'DEMO_DISABLED', '演示入口未启用');
  database ??= openDemoDatabase(config.demoDatabase, config.demoTestAccounts, Boolean(config.demoShowcase)).then((db) => {
    try { restoreRuns(db); restoreReceiptProcessing(db); restoreEvalRuns(db); return db; } catch (error) { db.close(); throw error; }
  }).catch((error) => { database = undefined; throw error; });
  return database;
}

export async function closeDemoDatabase() {
  stopEvalProcesses();
  for (const run of activeRuns.values()) run.abort();
  activeRuns.clear();
  readyTrials.clear();
  const instance = database;
  database = undefined;
  await instance?.then((db) => db.close(), () => {});
}

export function signedInApi<T>(handler: (event: H3Event, db: DatabaseSync, scope: ReturnType<typeof currentIdentity>) => T) {
  return api(async (event) => {
    if (!useRuntimeConfig(event).demoEnabled) fail(401, 'SIGN_IN_REQUIRED', '请先登录');
    const db = await getDemoDatabase(event);
    return handler(event, db, currentIdentity(event, db));
  });
}

export function businessApi<T>(handler: (event: H3Event, db: DatabaseSync, scope: BusinessIdentity) => T) {
  return signedInApi((event, db, identity) => {
    if (identity.role === 'engineer') fail(403, 'BUSINESS_ROLE_REQUIRED', '当前身份无法操作业务单据');
    return handler(event, db, identity);
  });
}

export function employeeApi<T>(handler: (event: H3Event, db: DatabaseSync, scope: Identity) => T) {
  return signedInApi((event, db, identity) => {
    if (identity.role !== 'employee') fail(403, 'EMPLOYEE_REQUIRED', '当前身份无法访问员工工作台');
    return handler(event, db, identity);
  });
}

export function publishRunChange(runId: string) {
  notifications.emit(runId);
}

export function stopRunWork(runId: string, revision: number) {
  activeRuns.get(`${runId}:${revision}`)?.abort();
  publishRunChange(runId);
}

export function resourceId(event: H3Event) {
  const id = getRouterParam(event, 'id');
  if (!id || id.length > 160) fail(404, 'RESOURCE_NOT_FOUND', '未找到该资源');
  return id;
}

export function tripRuntimeConfig(config: ReturnType<typeof useRuntimeConfig>): TripModelConfig {
  return {
    mode: config.tripMode === 'mock' ? 'mock' : 'live',
    apiKey: String(config.tripApiKey ?? ''),
    model: String(config.tripModel ?? 'deepseek-flash'),
    baseUrl: String(config.tripBaseUrl ?? ''),
    provider: String(config.tripProvider ?? 'deepseek'),
  };
}

export function assertTripRuntimeReady(config: TripModelConfig) {
  const validation = validateTripModelConfig(config);
  if (!validation.ok) fail(503, validation.errorCode, validation.message, false);
}

function scheduleRun(db: DatabaseSync, identity: Identity, runId: string, failureCode: string,
  work: (signal: AbortSignal, shutdown: AbortSignal) => Promise<void>, expectedRevision?: number) {
  const controller = new AbortController();
  const taskId = `${runId}:${expectedRevision ?? 1}`;
  activeRuns.set(taskId, controller);
  const deadline = AbortSignal.timeout(60_000);
  const signal = AbortSignal.any([controller.signal, deadline]);
  const mappedErrors = new Set([
    'TRIP_BASE_CHANGED',
    'MODEL_UNCONFIGURED',
    'MODEL_AUTH_FAILED',
    'MODEL_TIMEOUT',
    'MODEL_RATE_LIMIT',
    'MODEL_STREAM_ABORTED',
    'MODEL_UNAVAILABLE',
    'MODEL_OUTPUT_INVALID',
    'TOOL_UNKNOWN',
    'TOOL_FORBIDDEN',
    'TOOL_VALIDATION_FAILED',
    'TOOL_TIMEOUT',
    'TOOL_OUTPUT_INVALID',
    'TOOL_STALE_REVISION',
    'TOOL_EXECUTION_FAILED',
  ]);
  setImmediate(() => void work(signal, controller.signal).catch((cause) => {
    if (controller.signal.aborted) return;
    try {
      const reason = cause instanceof Error && mappedErrors.has(cause.message) ? cause.message : failureCode;
      const errorCode = deadline.aborted ? 'RUN_DEADLINE_EXCEEDED' : reason;
      advanceRun(db, identity, runId, [{ type: 'run.status', payload: { status: 'failed', errorCode } }], { expectedRevision });
      notifications.emit(runId);
    } catch { console.error('TravelFlow could not persist Run failure'); }
  }).finally(() => {
    activeRuns.delete(taskId);
    if (expectedRevision === readyTrials.get(runId)?.revision) readyTrials.delete(runId);
  }));
}

export function queueTripRun(db: DatabaseSync, identity: Identity, runId: string, revision = 1, modelConfig?: TripModelConfig) {
  const previousReady = readyTrials.get(runId);
  const previousTrial = previousReady?.revision === revision - 1 ? previousReady.trial : undefined;
  if (revision > 1) {
    activeRuns.get(`${runId}:${revision - 1}`)?.abort();
    notifications.emit(runId);
  }
  const resolvedModelConfig: TripModelConfig = modelConfig ?? { mode: 'live' };
  const isLive = resolvedModelConfig.mode === 'live';
  scheduleRun(db, identity, runId, 'TRIP_RUN_FAILED', async (signal) => {
    signal.throwIfAborted();
    if (isLive) {
      const validation = validateTripModelConfig(resolvedModelConfig);
      if (!validation.ok) throw new Error(validation.errorCode);
    }
    const { snapshot } = readRun(db, identity, runId);
    if (snapshot.revision !== revision || snapshot.status !== 'running') return;
    const constraints = loadSteering(db, snapshot);
    const checkpoint = readTripCheckpoint(db, snapshot, revision - 1);
    const session = readSessionBranch(db, identity, snapshot.sessionId, snapshot.branchId);
    const recent = branchHistory(db, identity, session.rowId, 32).reverse();
    const facts = lastBranchTrial(db, snapshot);
    const history = recent.flatMap(({ messages }) => messages.filter(m => m.complete));
    const toolHistory = recent.flatMap((entry) => (entry.toolCalls ?? []).map((call) => ({
      toolCallId: call.toolCallId,
      name: call.name,
      status: call.status,
      revision: call.revision,
      ...(call.errorCode ? { errorCode: call.errorCode } : {}),
    }))).slice(-12);
    const trip = session.tripId ? tripDetail(db, identity, session.tripId) : listTrips(db, identity)[0];
    const activeScenarios = facts?.prior?.scenarios.flatMap((entry) => entry ? [{
      label: entry.result.nodes.hotel.lodging === 'standard' ? 'A · 原酒店' : 'B · 协议酒店',
      totalFen: entry.result.nodes.budget.totalFen,
      excessFen: entry.result.nodes.budget.excessFen,
      returnDate: entry.result.nodes.schedule.returnDate,
    }] : []);
    const context = compactTripContext(history, {
      evidenceIds: facts?.evidenceIds ?? [],
      constraints: constraints ?? facts?.prior?.constraints,
      policySnapshotId: snapshot.policySnapshotId,
      calculatedPolicySnapshotId: facts?.policySnapshotId,
      confirmations: branchConfirmations(db, identity, session.rowId),
      ...(trip ? { tripId: trip.id } : {}),
      ...(facts?.baseline.version ? { tripVersion: facts.baseline.version } : {}),
      ...(toolHistory.length ? { toolHistory } : {}),
      ...(activeScenarios?.length ? { activeScenarios } : {}),
    }, { maxMessages: 6, maxHistoryTokens: 900 });
    const latestUserText = [...snapshot.messages].reverse().find((m) => m.role === 'user')?.text ?? snapshot.messages[0]?.text ?? '';
    const progress = (status: 'running' | 'succeeded'): EventBody => ({ type: 'ui.block.upsert', payload: { block: {
      id: 'trip-progress', kind: 'execution_progress', schemaVersion: 1, revision,
      data: { steps: [{ id: 'read-trip', label: '核对差旅信息', status }] },
    } } });
    if (!advanceRun(db, identity, runId, [progress('running')], { expectedRevision: revision })) return;
    notifications.emit(runId);

    const introId = runId + ':intro:' + revision;
    const intro = revision === 1 ? '会议延期后，需要重新核对返程交通、住宿日期和预算。' : '已按新条件重新核对行程。';
    let announced = false;
    let baseline: TripFixture | null = null;
    const result = await runTripHarness(latestUserText, {
      readTrip: (_toolSignal, requestedTripId) => {
        const active = readRun(db, identity, runId).snapshot;
        if (!trip || active.revision !== revision || active.status !== 'running') return null;
        if (requestedTripId && requestedTripId !== trip.id) return null;
        baseline = readTripFixture(db, identity, trip.id);
        return baseline;
      },
      hotelPolicy: (dates) => {
        if (!baseline || !snapshot.policySnapshotId) throw new Error('Missing scoped policy snapshot');
        return readHotelPolicy(db, identity, snapshot.policySnapshotId, baseline.cityTier, dates);
      },
      searchPolicy: async (policyInput, toolSignal) => {
        const parts = [policyInput.query];
        if (policyInput.serviceDate) parts.push(policyInput.serviceDate);
        if (policyInput.checkOut) parts.push(`入住 ${policyInput.serviceDate ?? ''} 退房 ${policyInput.checkOut}`);
        if (policyInput.cityTier) parts.push(`${policyInput.cityTier === 1 ? '一线' : policyInput.cityTier === 2 ? '二线' : ''}城市`);
        const answer = await answerPolicy(
          db,
          identity,
          parts.join(' '),
          snapshot.policySnapshotId,
          { live: false, apiKey: '', workspace: '' },
          toolSignal,
          () => {},
        );
        return {
          ...(answer.snapshotId ? { snapshotId: answer.snapshotId } : {}),
          coverage: answer.level,
          summary: answer.text,
          refs: answer.refs.slice(0, 20),
        };
      },
    }, signal, (event) => {
      const payload = {
        toolCallId: event.toolCallId,
        name: event.name,
        status: event.status,
        ...(event.errorCode ? { errorCode: event.errorCode } : {}),
        ...(event.toolVersion ? { toolVersion: event.toolVersion } : {}),
        ...(event.registryVersion ? { registryVersion: event.registryVersion } : {}),
        ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      };
      if (!signal.aborted && advanceRun(db, identity, runId, [{ type: 'tool.status', payload }], { expectedRevision: revision })) {
        notifications.emit(runId);
      }
    }, {
      constraints,
      prior: previousTrial ?? checkpoint?.prior ?? facts?.prior,
      context,
      modelConfig: resolvedModelConfig,
      toolContext: {
        tenantId: identity.tenantId,
        actorId: identity.actorId,
        capabilities: [...defaultAllowedCapabilities],
        runId,
        sessionId: snapshot.sessionId,
        branchId: snapshot.branchId,
        revision,
        ...(trip?.id ? { tripId: trip.id } : {}),
        getCurrentRevision: () => readRun(db, identity, runId).snapshot.revision,
      },
      async trialReady(trial) {
        if (readRun(db, identity, runId).snapshot.revision !== revision || signal.aborted) return;
        readyTrials.set(runId, { trial, revision });
        // Only a deterministic tool milestone can publish before the final transaction.
        if (!announced) {
          announced = advanceRun(db, identity, runId, [
            { type: 'message.delta', payload: { messageId: introId, delta: intro } },
          ], { expectedRevision: revision });
          if (announced) notifications.emit(runId);
        }
        // The Mock tool keeps its result in flight to exercise a revision arriving during a read.
        if (!isLive && revision === 1) await delay(300, undefined, { signal });
      },
    });

    // Keep the Mock progress visible long enough to exercise the same SSE path as a delayed provider.
    if (!isLive && revision === 1) await delay(500, undefined, { signal });
    signal.throwIfAborted();
    const { outcome, skill, model, tokenEstimates, providerUsage } = result;
    saveTraceContext(db, identity, runId, revision, { ...tokenEstimates,
      historyBefore: history.length ? estimateContextTokens(JSON.stringify(history.map(({ role, text }) => ({ role, text })))) : 0 },
      providerUsage);
    const blocks: EventBody[] = [progress('succeeded')];
    let text: string;
    let save: (() => void) | undefined;
    if (outcome.kind === 'trial') {
      const comparison = prepareComparison(identity, snapshot, outcome, { ...skill, model }, checkpoint);
      const scenarios = comparison.scenarios.map(({ draft, calculation }) => ({
        scenario: calculation.result.nodes.hotel.lodging === 'standard' ? 'A' as const : 'B' as const,
        nightFen: calculation.result.nodes.hotel.nightFen,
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
      const coverage = outcome.scenarios.some(({ result }) => result.nodes.policy.status === 'unverified')
        ? (comparison.sources.length ? 'partial' : 'unsupported') : 'supported';
      blocks.push(
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-change-impact', kind: 'trip_change_impact', schemaVersion: 1, revision, data: impact } } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-ab-comparison', kind: 'scenario_compare', schemaVersion: 1, revision, data: { scenarios } } } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-policy-evidence', kind: 'policy_evidence', schemaVersion: 1, revision,
          data: { level: coverage, refs: comparison.sources, snapshotId: outcome.policy.snapshotId } } } },
      );
      text = scenarios.every(s => s.excessFen > 0)
        ? '两个方案都超出批准预算。请核对新增费用，提交后还需财务批准。'
        : '选择方案可以预览申请。确认提交前，正式行程和项目余额保持不变。';
      save = () => {
        if (readTripFixture(db, identity, outcome.baseline.tripId)?.version !== outcome.baseline.version
          || (checkpoint && policyHash(checkpoint.baseline) !== policyHash(outcome.baseline))
          || (previousTrial && policyHash(previousTrial.baseline) !== policyHash(outcome.baseline))) {
          throw new Error('TRIP_BASE_CHANGED');
        }
        saveTripComparison(db, comparison);
      };
    } else if (outcome.kind === 'conflict' || outcome.kind === 'missing' || outcome.kind === 'no_trip') {
      text = outcome.assistantText?.trim() || (outcome.kind === 'conflict' ? '保留原机票与调整后的返程日期冲突。请确认是否允许改签，或提供新的时间要求。'
        : outcome.kind === 'missing' ? '请告诉我会议延期几天，或提供明确的新会议日期。' : '当前没有可试算的演示行程，请先选择行程。');
      const fields = outcome.kind === 'conflict' ? ['return_ticket'] : outcome.kind === 'missing' ? ['meeting_date'] : ['trip'];
      blocks.push({ type: 'ui.block.upsert', payload: { block: { id: 'trip-clarification', kind: 'missing_information', schemaVersion: 1, revision,
        data: { fields, message: text, ...(outcome.constraints ? {
          tripConditions: outcome.kind === 'conflict' ? outcome.constraints : { keepOriginalTicket: outcome.constraints.keepOriginalTicket },
        } : {}) } } } });
    } else if (outcome.kind === 'unavailable') {
      throw new Error(outcome.errorCode ?? 'Trip tool unavailable');
    } else {
      const first = trip ? `已核对当前演示行程「${trip.title}」。` : '当前没有可核对的演示行程。';
      text = outcome.assistantText?.trim() || `${first}请告诉我差旅地点、日期或具体变更，我可以帮你梳理要核对的信息。`;
      if (outcome.policyRefs?.length) {
        blocks.push({ type: 'ui.block.upsert', payload: { block: {
          id: 'trip-policy-evidence', kind: 'policy_evidence', schemaVersion: 1, revision,
          data: { level: 'supported', refs: outcome.policyRefs, snapshotId: snapshot.policySnapshotId },
        } } });
      }
    }
    advanceRun(db, identity, runId, [
      ...(announced ? [{ type: 'message.completed' as const, payload: { messageId: introId, text: intro } }] : []),
      ...(outcome.kind === 'trial' ? blocks : []),
      { type: 'message.completed', payload: { messageId: revision === 1 ? `${runId}:reply` : `${runId}:reply:${revision}`, text } },
      ...(outcome.kind === 'trial' ? [] : blocks),
      { type: 'run.status', payload: { status: 'succeeded' } },
    ], { expectedRevision: revision, save });
    notifications.emit(runId);
  }, revision);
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
    const introId = runId + ':policy-intro';
    const intro = '正在核对适用条款和版本。';
    let announced = false;
    const answer = await answerPolicy(db, identity, question, snapshot.policySnapshotId, config, signal, (stage) => {
      if (signal.aborted) return;
      advanceRun(db, identity, runId, [
        { type: 'retrieval.stage', payload: stage },
        ...(!announced ? [{ type: 'message.delta' as const, payload: { messageId: introId, delta: intro } }] : []),
      ], { expectedRevision: snapshot.revision });
      announced = true;
      notifications.emit(runId);
    });
    if (shutdown.aborted) return;
    signal.throwIfAborted();
    advanceRun(db, identity, runId, [
      ...(announced ? [{ type: 'message.completed' as const, payload: { messageId: introId, text: intro } }] : []),
      { type: 'ui.block.upsert', payload: { block: { id: 'policy-evidence', kind: 'policy_evidence', schemaVersion: 1,
        revision: snapshot.revision, data: { level: answer.level, refs: answer.refs, snapshotId: answer.snapshotId } } } },
      ...(answer.missing.length ? [{ type: 'ui.block.upsert' as const, payload: { block: {
        id: 'policy-missing', kind: 'missing_information' as const, schemaVersion: 1 as const, revision: snapshot.revision,
        data: { fields: answer.missing, message: '请在同一会话补充问题条件。' },
      } } }] : []),
      { type: 'message.completed', payload: { messageId, text: answer.text } },
      { type: 'run.status', payload: { status: 'succeeded' } },
    ], { expectedRevision: snapshot.revision });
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
