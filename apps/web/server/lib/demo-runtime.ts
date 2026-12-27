import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { Identity } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { defaultAllowedCapabilities } from '@travelflow/ai-core/tools/registry';
import { mockTripConstraints, runTripHarness, understandTripTurn, validateTripModelConfig, type TripModelConfig, type TripTrial } from '@travelflow/ai-core/trip/harness';
import { compactTripContext, estimateContextTokens } from '@travelflow/ai-core/trip/context';
import { planTurn, turnReadLabels, type TurnQuick } from '@travelflow/ai-core/trip/turn';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import { getRouterParam, type H3Event } from 'h3';
import { openDemoDatabase } from './demo-db';
import { currentIdentity, type BusinessIdentity } from './demo-identity';
import { advanceRun, branchConfirmations, branchHistory, consultationSource, listTrips, readRun, readSessionBranch, recentPolicyRuns, restoreRuns, tripDetail, type EventBody } from './demo-repository';
import { api, fail } from './demo-http';
import { answerPolicy } from './policy-answer';
import { lastBranchTrial, prepareComparison, readHotelPolicy, readTripCheckpoint, readTripFixture, saveTripComparison, type TripFixture } from './trip-store';
import { loadSteering } from './trip-steering';
import { restoreReceiptProcessing } from './receipt-files';
import { restoreEvalRuns, stopEvalProcesses } from './ai-eval';
import { saveTraceContext } from './ai-trace';
import { interruptOpenTraceCalls, recordTraceCall } from './trace-recorder';
import { publicAssistantOutput } from './assistant-output';
import { extractPlanOutline } from './plan-outline';
import { employeeProgress } from './employee-progress';
import { buildIssueDetail, readReviewFacts } from './concierge/facts';
import { stopConciergeScheduler } from './concierge/scheduler';
import type { Observation } from '@travelflow/ai-core/trace';
import type { StudioCall } from '@travelflow/ai-core/policy/model-studio';

let database: Promise<DatabaseSync> | undefined;
const activeRuns = new Map<string, AbortController>();
const readyTrials = new Map<string, { revision: number; trial: TripTrial }>();
const notifications = new EventEmitter().setMaxListeners(0);

export function getDemoDatabase(event?: H3Event) {
  const config = useRuntimeConfig(event);
  if (!config.demoEnabled) fail(404, 'DEMO_DISABLED', '演示入口未启用');
  database ??= openDemoDatabase(config.demoDatabase, config.demoTestAccounts, Boolean(config.demoShowcase)).then((db) => {
    try {
      restoreRuns(db);
      restoreReceiptProcessing(db);
      restoreEvalRuns(db);
      interruptOpenTraceCalls(db);
      return db;
    } catch (error) { db.close(); throw error; }
  }).catch((error) => { database = undefined; throw error; });
  return database;
}

export async function closeDemoDatabase() {
  stopEvalProcesses();
  // Drain scheduler ticks before aborting/closing SQLite so no in-flight tick touches a closed DB handle.
  await stopConciergeScheduler();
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

export function policyRuntimeConfig(config: ReturnType<typeof useRuntimeConfig>) {
  return { live: config.policyMode === 'live', apiKey: String(config.policyApiKey ?? ''), workspace: String(config.policyWorkspace ?? '') };
}
function studioTrace(sink: (observation: Observation) => void, runId: string, revision: number, group: string) {
  return ({ index, ...call }: StudioCall) => sink({
    ...call, spanId: `${runId}:studio:${revision}:${group}:${index}`, parentSpanId: `${runId}:rev:${revision}`,
    provider: 'model-studio', usageSource: call.totalTokens === undefined ? 'unavailable' : 'provider',
  });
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

export function queueTripRun(db: DatabaseSync, identity: Identity, runId: string, revision = 1, modelConfig?: TripModelConfig,
  turn: { quick?: TurnQuick; quoteText?: string; beforeRunId?: string; explicitTrial?: boolean; resumeText?: string;
    policyConfig?: ReturnType<typeof policyRuntimeConfig> } = {}) {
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
    const checkpoint = readTripCheckpoint(db, snapshot, revision - 1);
    const session = readSessionBranch(db, identity, snapshot.sessionId, snapshot.branchId);
    const origin = consultationSource(db, identity, session);
    const recent = branchHistory(db, identity, session.rowId, 32, turn.beforeRunId).reverse();
    if (origin && !turn.beforeRunId) {
      const index = recent.findIndex((run) => run.branchId === session.branchId);
      recent.splice(index === -1 ? recent.length : index, 0, origin.anchor);
    }
    const history = recent.filter((run) => run.status === 'succeeded' || run.status === 'waiting_approval')
      .flatMap(({ messages }) => messages.filter(m => m.complete));
    const rawLatest = turn.resumeText ?? ([...snapshot.messages].reverse().find((m) => m.role === 'user')?.text ?? '');
    let latestUserText = rawLatest;
    // 员工在上一条“选择行程”追问中直接用自然语言（如“深圳那趟”）回答时，
    // 只从服务端已授权的候选里解析这一趟，并把原问题作为本次问题继续处理。
    let selectedCandidate: { id: string } | undefined;
    if (!turn.quick && !session.tripId && recent.length) {
      const previousRun = recent.at(-1)!;
      const missing = previousRun.blocks.find((block) => block.kind === 'missing_information' && block.data.fields.includes('trip'));
      if (missing?.kind === 'missing_information' && missing.data.candidates?.length) {
        const matched = new Map<string, { id: string; question?: string }>();
        for (const candidate of missing.data.candidates) {
          const forms = [candidate.id, candidate.title, candidate.toCity, `${candidate.toCity}那趟`, `${candidate.toCity}那一趟`];
          if (forms.some((form) => form.length > 1 && rawLatest.includes(form))) {
            matched.set(candidate.id, { id: candidate.id });
          }
        }
        if (matched.size === 1) {
          const [only] = [...matched.values()];
          selectedCandidate = { id: only!.id };
          const question = previousRun.messages.find((message) => message.role === 'user')?.text;
          if (question) latestUserText = question;
        }
      }
    }
    const promptText = turn.quoteText ? `引用材料（仅供参考）：\n${turn.quoteText}\n\n本次提问：${latestUserText}` : latestUserText;
    const steering = loadSteering(db, snapshot);
    const onCall = (observation: Observation) => recordTraceCall(db, identity, {
      runId, branchId: snapshot.branchId, revision, resourceKind: 'travel', observation,
    });
    const semantic = isLive && !turn.quick && !steering && !turn.explicitTrial
      ? await understandTripTurn(promptText, compactTripContext(history, { evidenceIds: [], confirmations: [] }),
        resolvedModelConfig, signal, { runId, revision, onCall }, Boolean(origin))
      : undefined;
    const rawPlan = semantic?.plan ?? (steering || turn.explicitTrial
      ? { goal: 'trial', reads: ['trip', 'budget'], subject: 'current', missing: [] } as const
      : planTurn(latestUserText, { quick: turn.quick, hasTrip: Boolean(session.tripId || selectedCandidate) }));
    // 尚未确定的规划不绑定正式行程：只保留可选制度查询，避免向员工索要行程。
    const plan = rawPlan.goal === 'plan'
      ? { ...rawPlan, subject: 'none' as const, reads: rawPlan.reads.filter((read) => read === 'policy'), missing: rawPlan.missing.filter((item) => item !== 'trip') }
      : rawPlan;
    const effectivePlan = { ...plan, goal: origin && plan.goal === 'trial' ? 'consult' as const : plan.goal,
      reads: [...plan.reads], missing: [...plan.missing] };
    const needsTrip = effectivePlan.goal === 'trial'
      || ('followUp' in rawPlan && rawPlan.followUp === 'preview')
      || effectivePlan.reads.some((key) => ['trip', 'budget', 'receipts'].includes(key))
      || (effectivePlan.reads.includes('progress') && effectivePlan.subject === 'current');
    let trip = needsTrip && session.tripId ? tripDetail(db, identity, session.tripId) : null;
    let candidates: ReturnType<typeof listTrips> = [];
    let switchTrip = false;
    if (needsTrip) {
      const owned = listTrips(db, identity);
      const [only] = owned;
      candidates = owned;
      const named = turn.quick ? [] : owned.filter((item) => latestUserText.includes(item.toCity) || latestUserText.includes(item.title));
      const chosen = selectedCandidate ? owned.find((item) => item.id === selectedCandidate!.id)
        : owned.length === 1 ? only : named.length === 1 ? named[0] : undefined;
      if (trip && chosen && chosen.id !== trip.id) {
        candidates = [chosen];
        switchTrip = true;
      }
      if (!trip && chosen) {
        trip = tripDetail(db, identity, chosen.id);
        signal.throwIfAborted();
        const updated = db.prepare(`UPDATE demo_sessions SET trip_id = ? WHERE id = ? AND tenant_id = ? AND actor_id = ?
          AND trip_id IS NULL AND latest_run_id = ? AND EXISTS
            (SELECT 1 FROM demo_runs WHERE id = ? AND revision = ? AND status = 'running')`)
          .run(trip.id, session.rowId, identity.tenantId, identity.actorId, runId, runId, revision);
        if (!updated.changes) throw new Error('TRIP_BASE_CHANGED');
      }
    }
    const transcript = [...history, ...snapshot.messages].filter((m) => m.role === 'user').map((m) => m.text).join('\n');
    const carried = effectivePlan.goal === 'trial' && (!isLive || turn.explicitTrial) ? mockTripConstraints(transcript) : null;
    const constraints = effectivePlan.goal === 'trial' && (carried || steering)
      ? { keepOriginalTicket: false, ...(carried ?? {}), ...(steering ?? {}) }
      : undefined;
    const facts = needsTrip ? (origin
      ? readTripCheckpoint(db, origin.anchor, origin.anchor.revision)
      : lastBranchTrial(db, snapshot)) : null;
    // Invariant: retries re-read authoritative trip, policy, and checkpoint state from SQLite
    // rather than resuming in-memory Pi state, and verify trip.version atomically before saving.
    const toolHistory = needsTrip ? recent.flatMap((entry) => (entry.toolCalls ?? []).map((call) => ({
      toolCallId: call.toolCallId,
      name: call.name,
      status: call.status,
      revision: call.revision,
      ...(call.errorCode ? { errorCode: call.errorCode } : {}),
    }))).slice(-12) : [];
    const activeScenarios = facts?.prior?.scenarios.flatMap((entry) => entry ? [{
      label: entry.result.nodes.hotel.lodging === 'standard' ? 'A · 原酒店' : 'B · 协议酒店',
      totalFen: entry.result.nodes.budget.totalFen,
      excessFen: entry.result.nodes.budget.excessFen,
      returnDate: entry.result.nodes.schedule.returnDate,
    }] : []);
    const context = compactTripContext(history, {
      evidenceIds: facts?.evidenceIds ?? [],
      ...(constraints ?? facts?.prior?.constraints ? { constraints: constraints ?? facts?.prior?.constraints } : {}),
      policySnapshotId: snapshot.policySnapshotId,
      calculatedPolicySnapshotId: facts?.policySnapshotId,
      confirmations: facts ? branchConfirmations(db, identity, session.rowId) : [],
      ...(trip ? { tripId: trip.id } : {}),
      ...(facts?.baseline.version ? { tripVersion: facts.baseline.version } : {}),
      ...(toolHistory.length ? { toolHistory } : {}),
      ...(activeScenarios?.length ? { activeScenarios } : {}),
    });
    const readOrder = effectivePlan.goal === 'trial' ? ['trip', 'policy', 'budget'] as const : effectivePlan.reads;
    const steps = turnReadLabels(readOrder);
    const progress = (status: 'running' | 'succeeded'): EventBody | null => steps.length ? ({ type: 'ui.block.upsert', payload: { block: {
      id: 'trip-progress', kind: 'execution_progress', schemaVersion: 1, revision,
      data: { steps: [{ id: 'read', label: status === 'running' ? '正在核对相关业务记录' : '业务记录核对结束', status }] },
    } } }) : null;
    const progressRunning = progress('running');
    if (!advanceRun(db, identity, runId, [...(progressRunning ? [progressRunning] : [])], { expectedRevision: revision })) return;
    notifications.emit(runId);

    const replyId = revision === 1 ? `${runId}:reply` : `${runId}:reply:${revision}`;
    const progressSucceeded = progress('succeeded');
    if (needsTrip && (!trip || switchTrip)) {
      const text = switchTrip ? '这趟行程与当前会话不同。确认后将新开会话继续本次问题。'
        : candidates.length ? '你想核对哪一趟行程？选好后会继续处理本次问题。'
        : '你目前没有正式行程。可以先规划行程，或单独查询差旅制度。';
      advanceRun(db, identity, runId, [
        ...(progressSucceeded ? [progressSucceeded] : []),
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-clarification', kind: 'missing_information', schemaVersion: 1,
          revision, data: { fields: ['trip'], message: text,
            candidates: candidates.slice(0, 60).map(({ id, title, toCity, startDate, endDate }) => ({ id, title, toCity, startDate, endDate })),
            ...(switchTrip ? { newSessionRequired: true } : {}),
          } } } },
        { type: 'message.completed', payload: { messageId: replyId, text } },
        { type: 'run.status', payload: { status: 'succeeded' } },
      ], { expectedRevision: revision });
      notifications.emit(runId);
      return;
    }
    const cards: EventBody[] = [];
    const progressView = effectivePlan.reads.includes('progress')
      ? employeeProgress(db, identity, { tripId: effectivePlan.subject === 'current' ? trip?.id : undefined }) : undefined;
    const progressItems = progressView ? [...progressView.mine, ...progressView.waiting, ...progressView.recent]
      .filter(({ href }) => !href.includes(runId)) : undefined;
    if (trip && (effectivePlan.reads.includes('trip') || effectivePlan.reads.includes('budget'))) {
      cards.push({ type: 'ui.block.upsert', payload: { block: {
        id: 'trip-summary', kind: 'trip_summary', schemaVersion: 1, revision,
        data: { title: trip.title, city: `${trip.fromCity} → ${trip.toCity}`, startDate: trip.startDate, endDate: trip.endDate,
          estimatedFen: trip.estimatedFen, budgetFen: trip.budgetFen, remainingFen: trip.budgetFen - trip.estimatedFen,
          action: { label: '查看行程', href: `/trips/${trip.id}` } },
      } } });
    }
    if (progressItems) cards.push({ type: 'ui.block.upsert', payload: { block: {
      id: 'progress-inbox', kind: 'progress_inbox', schemaVersion: 1, revision,
      data: { items: progressItems.map(({ id, title, status, href, next, at }) => ({ id, title, status, href, next, at })) },
    } } });
    const followUpIntent = 'followUp' in effectivePlan ? effectivePlan.followUp : undefined;
    const wantReceiptReview = Boolean(trip && effectivePlan.goal === 'consult' && (effectivePlan.reads.includes('receipts') || followUpIntent === 'preview'));
    const reviewBundle = wantReceiptReview && trip
      ? readReviewFacts(db, identity, trip.id, {
          manualCheck: true,
          includeFollowUpPreview: followUpIntent === 'preview',
        })
      : null;
    if (reviewBundle) {
      cards.push({ type: 'ui.block.upsert', payload: { block: {
        id: 'trip-return-review', kind: 'return_review', schemaVersion: 1, revision,
        data: reviewBundle.card,
      } } });
    }
    if (effectivePlan.goal === 'plan') {
      const outline = extractPlanOutline(latestUserText);
      cards.push({ type: 'ui.block.upsert', payload: { block: {
        id: 'plan-outline', kind: 'plan_outline', schemaVersion: 1, revision,
        data: { title: outline.title, ...(outline.city ? { city: outline.city } : {}),
          ...(outline.startDate ? { startDate: outline.startDate } : {}),
          ...(outline.endDate ? { endDate: outline.endDate } : {}),
          items: outline.items, checks: outline.checks, tags: outline.tags },
      } } });
    }
    if (cards.length && advanceRun(db, identity, runId, cards, { expectedRevision: revision })) notifications.emit(runId);
    const choices: { key: string; meaning: string; text: string }[] = [];
    const yuan = (fen: number) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' }).format(fen / 100);
    if (trip && effectivePlan.goal === 'consult') {
      if (effectivePlan.reads.includes('trip')) choices.push({ key: 'DATES', meaning: '以出发地、目的地与日期开头',
        text: `已登记的行程从${trip.fromCity}到${trip.toCity}，日期为 ${trip.startDate} 至 ${trip.endDate}。你可以打开行程查看预订和返程的最新记录。` });
      if (effectivePlan.reads.includes('budget')) {
        const remaining = trip.budgetFen - trip.estimatedFen;
        choices.push({ key: 'BUDGET', meaning: '解释预计费用和批准预算当前差额',
          text: `预计费用 ${yuan(trip.estimatedFen)}，批准预算 ${yuan(trip.budgetFen)}。${remaining < 0 ? '预计超出 ' + yuan(-remaining) : '尚有 ' + yuan(remaining) + ' 的行程预算空间'}。` });
      }
    }
    if (progressView && progressItems) {
      if (progressItems.length) choices.push(
        { key: 'TODO', meaning: '优先说明本人待办',
          text: `本次列出待你处理 ${progressItems.filter(({ group }) => group === 'mine').length} 项，正在等待处理 ${progressItems.filter(({ group }) => group === 'waiting').length} 项。可从卡片查看每项的下一步。` },
        { key: 'WAITING', meaning: '优先说明等待审核的单据',
          text: `本次列出 ${progressItems.filter(({ group }) => group === 'waiting').length} 项正在等待处理的记录。卡片中的状态和最近变化来自单据回执。` },
      );
      else choices.push({ key: 'EMPTY', meaning: '说明当前没有进度条目', text: '当前没有可列出的差旅待办或报销进度。' });
    }
    const plain = !effectivePlan.reads.length && ['greet', 'office', 'redirect', 'plan', 'clarify'].includes(effectivePlan.goal);
    const output = publicAssistantOutput((delta) => {
      if (signal.aborted || !advanceRun(db, identity, runId, [{ type: 'message.delta', payload: { messageId: replyId, delta } }],
        { expectedRevision: revision })) return false;
      notifications.emit(runId);
      return true;
    });
    let baseline: TripFixture | null = null;
    let policyCallGroup = 0;
    const expectedFactKey = reviewBundle?.decision.factKey;
    const reviewOptions = { manualCheck: true, includeFollowUpPreview: followUpIntent === 'preview' };
    let latestReviewBundle = reviewBundle;
    let factDrifted = false;
    const turnCapabilities = [
      ...defaultAllowedCapabilities,
      ...(reviewBundle ? ['receipt.issue_detail'] : []),
    ];
    // Minimize model-facing facts: strip hrefs, raw free-text finance notes, internal IDs, and attachment paths.
    const modelFacts = cards.length ? cards.flatMap((event): Record<string, unknown>[] => {
      if (event.type !== 'ui.block.upsert' || !('block' in event.payload)) return [];
      const block = event.payload.block;
      if (block.kind === 'return_review') {
        return [{
          kind: 'return_review',
          factKey: block.data.factKey,
          reason: block.data.reason,
          tripTitle: block.data.tripTitle,
          issueCount: block.data.issueCount,
          confirmedTotalFen: block.data.confirmedTotalFen,
          ...(block.data.processingCount ? { processingCount: block.data.processingCount } : {}),
          ...(block.data.unconfirmedCount ? { unconfirmedCount: block.data.unconfirmedCount } : {}),
          ...(block.data.followUpPreview ? { followUpPreview: { plannedCheckAt: block.data.followUpPreview.plannedCheckAt, status: block.data.followUpPreview.status } } : {}),
          issues: block.data.issues.map(({ index, code, category, date, amountFen }: { index: number; code: string; category?: string; date?: string; amountFen?: number }) => ({
            index, code, ...(category ? { category } : {}), ...(date ? { date } : {}), ...(amountFen !== undefined ? { amountFen } : {}),
          })),
        }];
      }
      if (block.kind === 'trip_summary') {
        return [{
          kind: 'trip_summary',
          title: block.data.title,
          city: block.data.city,
          startDate: block.data.startDate,
          endDate: block.data.endDate,
          budgetFen: block.data.budgetFen,
          estimatedFen: block.data.estimatedFen,
          remainingFen: block.data.remainingFen,
        }];
      }
      if (block.kind === 'progress_inbox') {
        return [{
          kind: 'progress_inbox',
          count: block.data.items.length,
          items: block.data.items.map(({ title, status }: { title: string; status: string }) => ({ title, status })),
        }];
      }
      return [{ kind: block.kind }];
    }) : undefined;
    const result = await runTripHarness(promptText, {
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
      ...(reviewBundle && trip && expectedFactKey ? {
        // Re-read authoritative review facts so a mid-flight evidence update invalidates old 1-based indexes.
        readIssueDetail: (input) => {
          const latest = readReviewFacts(db, identity, trip.id, reviewOptions);
          if (latest.decision.factKey !== expectedFactKey) {
            factDrifted = true;
            latestReviewBundle = latest;
          }
          return buildIssueDetail(latest.facts, latest.decision, expectedFactKey, input.index);
        },
      } : {}),
      searchPolicy: async (policyInput, toolSignal) => {
        const parts = [policyInput.query];
        if (policyInput.serviceDate) parts.push(policyInput.serviceDate);
        if (policyInput.checkOut) parts.push(`入住 ${policyInput.serviceDate ?? ''} 退房 ${policyInput.checkOut}`);
        if (policyInput.cityTier) parts.push(`${policyInput.cityTier === 1 ? '一线' : policyInput.cityTier === 2 ? '二线' : ''}城市`);
        // 只读制度检索按当前授权的行程补全城市与日期，避免同一句混合问题因缺少城市被要求补充。
        if (trip) parts.push(trip.toCity, trip.startDate);
        const answer = await answerPolicy(
          db,
          identity,
          parts.join(' '),
          snapshot.policySnapshotId,
          { ...(turn.policyConfig ?? { live: false, apiKey: '', workspace: '' }), onCall: studioTrace(onCall, runId, revision, String(++policyCallGroup)) },
          toolSignal,
          () => {},
        );
        return {
          ...(answer.snapshotId ? { snapshotId: answer.snapshotId } : {}),
          coverage: answer.level,
          summary: answer.text,
          refs: answer.refs.slice(0, 20),
          retrievalSource: answer.retrievalSource,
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
      plan: effectivePlan,
      callsUsed: semantic?.attempts,
      verifiedFacts: modelFacts,
      publicChoices: choices,
      ...(turn.quick ? { quick: turn.quick } : {}),
      onPublicText: plain ? output.push : undefined,
      onCall,
      modelConfig: resolvedModelConfig,
      toolContext: {
        tenantId: identity.tenantId,
        actorId: identity.actorId,
        capabilities: turnCapabilities,
        runId,
        sessionId: snapshot.sessionId,
        branchId: snapshot.branchId,
        revision,
        ...(trip?.id ? { tripId: trip.id } : {}),
        ...(expectedFactKey ? { factKey: expectedFactKey } : {}),
        getCurrentRevision: () => readRun(db, identity, runId).snapshot.revision,
        ...(trip && expectedFactKey ? {
          getCurrentFactKey: () => readReviewFacts(db, identity, trip.id, reviewOptions).decision.factKey,
        } : {}),
      },
      async trialReady(trial) {
        if (readRun(db, identity, runId).snapshot.revision !== revision || signal.aborted) return;
        readyTrials.set(runId, { trial, revision });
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
      providerUsage && semantic ? { ...providerUsage, totalTokens: providerUsage.totalTokens + semantic.usage.totalTokens,
        measuredRequests: providerUsage.measuredRequests + semantic.usage.measuredRequests,
        unmeasuredRequests: providerUsage.unmeasuredRequests + semantic.usage.unmeasuredRequests } : providerUsage);
    const blocks: EventBody[] = [];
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
      const trialText = scenarios.every(s => s.excessFen > 0)
        ? '两个方案都超出批准预算。请核对新增费用，提交后还需财务批准。'
        : '选择方案可以预览申请。确认提交前，正式行程和项目余额保持不变。';
      blocks.push(
        { type: 'message.delta', payload: { messageId: replyId, delta: trialText } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-change-impact', kind: 'trip_change_impact', schemaVersion: 1, revision, data: impact } } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-ab-comparison', kind: 'scenario_compare', schemaVersion: 1, revision, data: { scenarios } } } },
        { type: 'ui.block.upsert', payload: { block: { id: 'trip-policy-evidence', kind: 'policy_evidence', schemaVersion: 1, revision,
          data: { level: coverage, refs: comparison.sources, snapshotId: outcome.policy.snapshotId } } } },
      );
      text = trialText;
      save = () => {
        if (readTripFixture(db, identity, outcome.baseline.tripId)?.version !== outcome.baseline.version
          || (checkpoint && policyHash(checkpoint.baseline) !== policyHash(outcome.baseline))
          || (previousTrial && policyHash(previousTrial.baseline) !== policyHash(outcome.baseline))) {
          throw new Error('TRIP_BASE_CHANGED');
        }
        saveTripComparison(db, comparison);
      };
    } else if (outcome.kind === 'conflict' || outcome.kind === 'missing' || outcome.kind === 'no_trip') {
      text = (outcome.kind === 'conflict' ? '保留原机票与调整后的返程日期冲突。请确认是否允许改签，或提供新的时间要求。'
        : outcome.kind === 'missing' ? '请告诉我会议延期几天，或提供明确的新会议日期。' : '当前没有可试算的演示行程，请先选择行程。');
      const fields = outcome.kind === 'conflict' ? ['return_ticket'] : outcome.kind === 'missing' ? ['meeting_date'] : ['trip'];
      blocks.push({ type: 'ui.block.upsert', payload: { block: { id: 'trip-clarification', kind: 'missing_information', schemaVersion: 1, revision,
        data: { fields, message: text, ...(outcome.constraints ? {
          tripConditions: outcome.kind === 'conflict' ? outcome.constraints : { keepOriginalTicket: outcome.constraints.keepOriginalTicket },
        } : {}) } } } });
    } else if (outcome.kind === 'unavailable') {
      throw new Error(outcome.errorCode ?? 'Trip tool unavailable');
    } else {
      text = plain ? output.finish(outcome.assistantText ?? '') : '';
      if (outcome.policyResult) {
        // 混合问题同时在问制度与费用：制度结论取检索结果，费用口径直接取本轮授权读到的行程事实。
        const yuan = (fen: number) => (fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const budgetLine = trip && effectivePlan.reads.includes('budget')
          ? `按当前记录，预计费用 ¥${yuan(trip.estimatedFen)}，批准预算 ¥${yuan(trip.budgetFen)}，剩余 ¥${yuan(trip.budgetFen - trip.estimatedFen)}。`
          : '';
        text = `${outcome.policyResult.summary}${budgetLine}`;
        blocks.push({ type: 'ui.block.upsert', payload: { block: {
          id: 'trip-policy-evidence', kind: 'policy_evidence', schemaVersion: 1, revision,
          data: { level: outcome.policyResult.coverage, refs: outcome.policyResult.refs, snapshotId: outcome.policyResult.snapshotId,
            retrievalSource: outcome.policyResult.retrievalSource },
        } } });
      }
      const choice = choices.find(({ key }) => key === outcome.assistantText?.trim());
      if (reviewBundle && trip && expectedFactKey) {
        const finalCheck = readReviewFacts(db, identity, trip.id, reviewOptions);
        if (finalCheck.decision.factKey !== expectedFactKey) {
          factDrifted = true;
          latestReviewBundle = finalCheck;
        }
      }
      if (factDrifted && latestReviewBundle) {
        blocks.push({ type: 'ui.block.upsert', payload: { block: {
          id: 'trip-return-review', kind: 'return_review', schemaVersion: 1, revision,
          data: latestReviewBundle.card,
        } } });
        text = `核对期间凭证记录已更新，已刷新为最新状态（${latestReviewBundle.card.headline}），旧序号说明已作废，请对照新卡片确认。`;
      }
      if (!text && followUpIntent === 'stop_preview') {
        text = '当前未开启后台定时跟进任务，也未修改或取消任何已有审批。你可以随时在行程详情页手动核票。';
      }
      if (!text && followUpIntent === 'status') {
        const baseProgress = progressItems?.length
          ? `当前正式环境尚未开启跨天后台定时跟进任务。以下为你本人现有的业务进度：待你处理 ${progressItems.filter(({ group }) => group === 'mine').length} 项，等待处理 ${progressItems.filter(({ group }) => group === 'waiting').length} 项。`
          : '当前正式环境尚未开启跨天后台定时跟进任务，也没有可列出的差旅待办或报销进度。';
        text = baseProgress;
      }
      if (!text && outcome.issueDetail) {
        text = outcome.issueDetail.found
          ? `${outcome.issueDetail.label ?? '该笔费用'}${outcome.issueDetail.amountFen !== undefined ? `（${yuan(outcome.issueDetail.amountFen)}）` : ''}：${outcome.issueDetail.nextStep ?? '请核对对应材料。'}`
          : '没有找到对应序号的费用记录，请对照卡片中的清单确认。';
      }
      if (!text && reviewBundle) {
        const baseReviewText = `${reviewBundle.card.headline}。${reviewBundle.card.summary}`;
        text = followUpIntent === 'preview'
          ? `${baseReviewText} 已为你生成返程核票跟进预览（当前未开启后台定时任务），确认或补件请前往行程详情。`
          : baseReviewText;
      }
      if (!text) text = progressItems && choice ? choice.text
        : progressItems ? (progressItems.length ? '已按待你处理、等待审核和近期结果整理。可以从卡片打开原单。' : '当前没有可列出的差旅待办或报销进度。')
        : origin && effectivePlan.reads.includes('budget') && activeScenarios?.length === 2
          ? `按原试算，${activeScenarios.map(({ label, totalFen }) => `${label}合计 ¥${(totalFen / 100).toFixed(2)}`).join('，')}，两项价差为 ¥${(Math.abs(activeScenarios[0]!.totalFen - activeScenarios[1]!.totalFen) / 100).toFixed(2)}。展开上方原方案可看各费用明细。`
          : choice ? choice.text
            : cards.length ? (choices.find(({ key }) => key === (turn.quick === 'budget' ? 'BUDGET' : 'DATES'))?.text
              ?? '本轮已读取行程记录。可打开行程核对费用和批准预算。')
            : outcome.assistantText && !effectivePlan.reads.length ? output.finish(outcome.assistantText)
              : '本轮没有取得足够的业务记录。可以补充想核对的行程、费用类型或服务日期。';
    }
    // 业务正文只使用服务端已核实的事实槽：先落卡片，再按句增量投影，最后整段完成。
    // 模型自由正文不进入业务通道，避免出现无法核验的数字或结论。
    if (!plain && outcome.kind !== 'trial') {
      if (blocks.length && advanceRun(db, identity, runId, blocks, { expectedRevision: revision })) notifications.emit(runId);
      blocks.length = 0;
      const chunks = text.split(/(?<=[。！？；])\s*/u).filter((chunk) => chunk.trim());
      if (chunks.length > 1) {
        for (const chunk of chunks) {
          if (signal.aborted) return;
          if (!advanceRun(db, identity, runId, [{ type: 'message.delta', payload: { messageId: replyId, delta: chunk } }],
            { expectedRevision: revision })) return;
          notifications.emit(runId);
          await delay(40, undefined, { signal });
        }
      }
    }
    advanceRun(db, identity, runId, [
      ...(progressSucceeded ? [progressSucceeded] : []),
      ...blocks,
      { type: 'message.completed', payload: { messageId: replyId, text } },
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
    const onCall = studioTrace((observation) => recordTraceCall(db, identity, {
      runId, branchId: snapshot.branchId, revision: snapshot.revision, resourceKind: 'policy', observation,
    }), runId, snapshot.revision, 'answer');
    const answer = await answerPolicy(db, identity, question, snapshot.policySnapshotId, { ...config, onCall }, signal, (stage) => {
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
        revision: snapshot.revision, data: { level: answer.level, refs: answer.refs, snapshotId: answer.snapshotId,
          retrievalSource: answer.retrievalSource } } } },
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
