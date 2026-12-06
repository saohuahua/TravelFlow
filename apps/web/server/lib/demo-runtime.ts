import { EventEmitter } from 'node:events';
import type { DatabaseSync } from 'node:sqlite';
import type { Identity } from '@travelflow/shared/protocol';
import { planQuestion } from '@travelflow/ai-core/policy/retrieval';
import { getRouterParam, type H3Event } from 'h3';
import { openDemoDatabase } from './demo-db';
import { currentEmployee, type Scope } from './demo-identity';
import { advanceRun, listTrips, readRun, readSession, recentPolicyRuns, restoreRuns, tripDetail } from './demo-repository';
import { api, fail } from './demo-http';
import { answerPolicy } from './policy-answer';

let database: Promise<DatabaseSync> | undefined;
const timers = new Set<ReturnType<typeof setTimeout>>();
const policyRuns = new Set<AbortController>();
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
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  for (const run of policyRuns) run.abort();
  policyRuns.clear();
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

export function queueMockRun(db: DatabaseSync, scope: Scope, runId: string) {
  const messageId = `${runId}:reply`;
  const { snapshot } = readRun(db, scope, runId);
  const session = readSession(db, scope, snapshot.sessionId);
  const trip = session.tripId ? tripDetail(db, scope, session.tripId) : listTrips(db, scope)[0];
  const first = trip ? `已核对当前演示行程「${trip.title}」。` : '当前没有可核对的演示行程。';
  const second = trip && /延期|推迟|延后/.test(snapshot.messages[0]?.text ?? '')
    ? '会议延期后，需要重新核对返程交通、住宿日期和预算。'
    : '请告诉我差旅地点、日期或具体变更，我可以帮你梳理要核对的信息。';
  const schedule = (work: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      try { work(); } catch {
        try {
          advanceRun(db, scope, runId, [{ type: 'run.status', payload: { status: 'failed', errorCode: 'MOCK_RUN_FAILED' } }]);
        } catch { console.error('TravelFlow could not persist Mock Run failure'); }
        notifications.emit(runId);
      }
    }, ms);
    timers.add(timer);
    timer.unref();
  };

  schedule(() => {
    if (!advanceRun(db, scope, runId, [{ type: 'ui.block.upsert', payload: { block: {
      id: 'trip-progress', kind: 'execution_progress', schemaVersion: 1, revision: 1,
      data: { steps: [{ id: 'read-trip', label: '核对差旅信息', status: 'running' }] },
    } } }])) return;
    notifications.emit(runId);
    schedule(() => {
      if (!advanceRun(db, scope, runId, [{ type: 'message.delta', payload: { messageId, delta: first } }])) return;
      notifications.emit(runId);
      schedule(() => {
        advanceRun(db, scope, runId, [
          { type: 'message.delta', payload: { messageId, delta: second } },
          { type: 'message.completed', payload: { messageId, text: first + second } },
          { type: 'ui.block.upsert', payload: { block: { id: 'trip-progress', kind: 'execution_progress',
            schemaVersion: 1, revision: 1, data: { steps: [{ id: 'read-trip', label: '核对差旅信息', status: 'succeeded' }] } } } },
          { type: 'run.status', payload: { status: 'succeeded' } },
        ]);
        notifications.emit(runId);
      }, 220);
    }, 230);
  }, 100);
}

export function queuePolicyRun(db: DatabaseSync, identity: Identity, runId: string, config: Parameters<typeof answerPolicy>[4]) {
  const controller = new AbortController();
  policyRuns.add(controller);
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
  const work = async () => {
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
      if (controller.signal.aborted) return;
      advanceRun(db, identity, runId, [{ type: 'retrieval.stage', payload: stage }]);
      notifications.emit(runId);
    });
    if (controller.signal.aborted) return;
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
  };
  // Defer to the next turn so no retrieval work delays the Run reference response.
  setImmediate(() => void work().catch(() => {
    if (controller.signal.aborted) return;
    try {
      advanceRun(db, identity, runId, [{ type: 'run.status', payload: { status: 'failed', errorCode: 'POLICY_RUN_FAILED' } }]);
      notifications.emit(runId);
    } catch { console.error('TravelFlow could not persist policy Run failure'); }
  }).finally(() => policyRuns.delete(controller)));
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
