import { AgentUIBlockSchema, AppEventSchema, EventEnvelopeSchema, RunSnapshotSchema, type RunSnapshot } from '@travelflow/shared/protocol';
import { eventCursor, isRunActive, reduceRun, sameRun } from '@travelflow/shared/run-state';
import { errorStatus } from '~/lib/ui';

type RunIdentity = Pick<RunSnapshot, 'runId' | 'sessionId' | 'branchId'>;
export type StreamErrorKind = 'none' | 'network' | 'unauthorized' | 'forbidden' | 'not_found';

const MAX_RETRIES = 5;
const SNAPSHOT_TIMEOUT_MS = 10_000;
const STABLE_OPEN_MS = 3_000;
const RUNNING_PROBE_MS = 30_000;
const WAITING_PROBE_MS = 60_000;

function isAuthErrorKind(kind: StreamErrorKind): boolean {
  return kind === 'unauthorized' || kind === 'forbidden' || kind === 'not_found';
}

function backoffDelay(attempt: number): number {
  const base = Math.min(250 * 2 ** attempt, 4_000);
  const jitter = Math.floor(Math.random() * Math.min(200, Math.max(50, base * 0.2)));
  return base + jitter;
}

export function useRunStream() {
  const snapshot = shallowRef<RunSnapshot | null>(null);
  const connection = ref<'idle' | 'connecting' | 'live' | 'recovering' | 'error'>('idle');
  const errorKind = ref<StreamErrorKind>('none');
  const unsupported = ref(false);
  const snapshotEpoch = ref(0);
  const syncing = ref(false);

  let generation = 0;
  let source: EventSource | undefined;
  let lookup: AbortController | undefined;
  let inFlight: Promise<void> | undefined;
  let inFlightGen = -1;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let stableTimer: ReturnType<typeof setTimeout> | undefined;
  let probeTimer: ReturnType<typeof setTimeout> | undefined;
  let target: RunIdentity | undefined;
  let retries = 0;
  let lastProgressAt = 0;
  let listenersBound = false;

  function clearTimers() {
    clearTimeout(retryTimer);
    clearTimeout(stableTimer);
    clearTimeout(probeTimer);
    retryTimer = undefined;
    stableTimer = undefined;
    probeTimer = undefined;
  }

  function closeStream() {
    clearTimeout(stableTimer);
    stableTimer = undefined;
    source?.close();
    source = undefined;
  }

  function scheduleProbe(expected: RunIdentity, active: number) {
    clearTimeout(probeTimer);
    probeTimer = undefined;
    if (typeof document === 'undefined' || document.hidden) return;
    if (active !== generation || !target || !sameRun(target, expected)) return;
    if (isAuthErrorKind(errorKind.value)) return;
    const current = snapshot.value;
    if (!current || !isRunActive(current.status)) return;
    const delay = current.status === 'waiting_approval' ? WAITING_PROBE_MS : RUNNING_PROBE_MS;
    probeTimer = setTimeout(() => {
      if (active !== generation || !target || !sameRun(target, expected)) return;
      if (document.hidden || isAuthErrorKind(errorKind.value)) return;
      const state = snapshot.value;
      if (!state || !isRunActive(state.status)) return;
      // Silent SSE comment heartbeats are invisible to onmessage; probe snapshot at low frequency.
      if (Date.now() - lastProgressAt >= delay - 500 || !source || source.readyState !== EventSource.OPEN) {
        void requestSync(expected, active, { probe: true });
      } else {
        scheduleProbe(expected, active);
      }
    }, delay);
  }

  function markProgress(resetRetries = false) {
    lastProgressAt = Date.now();
    if (resetRetries) retries = 0;
  }

  function handleAuthFailure(kind: Exclude<StreamErrorKind, 'none' | 'network'>, active: number) {
    if (active !== generation) return;
    // Invariant: losing authorization must immediately stop retries and clear sensitive projections.
    clearTimers();
    closeStream();
    lookup?.abort();
    snapshot.value = null;
    unsupported.value = false;
    errorKind.value = kind;
    connection.value = 'error';
  }

  function stop() {
    generation++;
    target = undefined;
    lookup?.abort();
    lookup = undefined;
    inFlight = undefined;
    inFlightGen = -1;
    syncing.value = false;
    closeStream();
    clearTimers();
    snapshot.value = null;
    unsupported.value = false;
    errorKind.value = 'none';
    connection.value = 'idle';
  }

  function recover(expected: RunIdentity, active: number) {
    if (active !== generation || !target || !sameRun(target, expected)) return;
    if (isAuthErrorKind(errorKind.value)) return;
    closeStream();
    clearTimeout(retryTimer);
    clearTimeout(probeTimer);
    if (retries >= MAX_RETRIES) {
      errorKind.value = 'network';
      connection.value = 'error';
      return;
    }
    errorKind.value = 'none';
    connection.value = 'recovering';
    const delay = backoffDelay(retries++);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void requestSync(expected, active);
    }, delay);
  }

  function attachStream(expected: RunIdentity, active: number, lastSeq: number) {
    closeStream();
    const run = encodeURIComponent(expected.runId);
    const stream = new EventSource(`/api/runs/${run}/events?after=${lastSeq}`);
    source = stream;
    stream.onopen = () => {
      if (active !== generation || source !== stream) return;
      errorKind.value = 'none';
      connection.value = 'live';
      // Only reset failure counter once the connection stays open stably (prevents open/drop flap loops).
      clearTimeout(stableTimer);
      stableTimer = setTimeout(() => {
        if (active === generation && source === stream && stream.readyState === EventSource.OPEN) {
          retries = 0;
        }
      }, STABLE_OPEN_MS);
      scheduleProbe(expected, active);
    };
    const reconnect = () => {
      if (active === generation && source === stream) recover(expected, active);
    };
    stream.onerror = reconnect;
    stream.addEventListener('stream.reset', reconnect);
    stream.onmessage = (message) => {
      const current = snapshot.value;
      if (!current || active !== generation || source !== stream || stream.readyState === EventSource.CLOSED) return;
      let parsed: unknown;
      try { parsed = JSON.parse(message.data); } catch { reconnect(); return; }
      const envelope = EventEnvelopeSchema.safeParse(parsed);
      if (!envelope.success || String(envelope.data.seq) !== message.lastEventId) { reconnect(); return; }
      const cursor = eventCursor(current, envelope.data);
      if (cursor === 'ignore') return;
      if (cursor === 'gap') { reconnect(); return; }
      markProgress(true);
      if (envelope.data.revision < current.revision) {
        snapshot.value = { ...current, lastSeq: envelope.data.seq };
        scheduleProbe(expected, active);
        return;
      }
      const event = AppEventSchema.safeParse(parsed);
      if (!event.success) {
        if (envelope.data.type === 'ui.block.upsert' && envelope.data.revision === current.revision) {
          unsupported.value = true;
          snapshot.value = { ...current, lastSeq: envelope.data.seq };
          scheduleProbe(expected, active);
        } else {
          reconnect();
        }
        return;
      }
      const merged = reduceRun(current, event.data);
      if (!merged) { reconnect(); return; }
      snapshot.value = merged;
      if (!isRunActive(merged.status)) {
        clearTimers();
        closeStream();
        errorKind.value = 'none';
        connection.value = 'idle';
        return;
      }
      scheduleProbe(expected, active);
    };
  }

  // Invariant: single-flight read-only snapshot sync per (identity, generation).
  // Reconnecting NEVER triggers a POST or creates a second Run.
  function requestSync(expected: RunIdentity, active: number, options: { probe?: boolean; resetCycle?: boolean } = {}): Promise<void> {
    if (active !== generation || !target || !sameRun(target, expected)) return Promise.resolve();
    if (isAuthErrorKind(errorKind.value)) return Promise.resolve();
    if (inFlight && inFlightGen === active) return inFlight;

    if (options.resetCycle) {
      retries = 0;
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }

    const controller = new AbortController();
    lookup = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, SNAPSHOT_TIMEOUT_MS);
    syncing.value = true;

    const runPromise = (async () => {
      try {
        const run = encodeURIComponent(expected.runId);
        const raw = await $fetch<unknown>(`/api/runs/${run}/snapshot`, { signal: controller.signal, retry: 0 });
        if (active !== generation || !target || !sameRun(target, expected)) return;
        let unknownBlock = false;
        let projection = raw;
        if (raw && typeof raw === 'object' && 'blocks' in raw && Array.isArray(raw.blocks)) {
          const blocks = raw.blocks.filter((block) => AgentUIBlockSchema.safeParse(block).success);
          unknownBlock = blocks.length !== raw.blocks.length;
          projection = { ...raw, blocks };
        }
        const next = RunSnapshotSchema.parse(projection);
        if (active !== generation || !target || !sameRun(target, expected)) return;
        if (!sameRun(next, expected)) {
          errorKind.value = 'not_found';
          handleAuthFailure('not_found', active);
          return;
        }
        const prev = snapshot.value;
        const advanced = !prev || next.lastSeq > prev.lastSeq || next.revision !== prev.revision || next.status !== prev.status;
        snapshotEpoch.value++;
        snapshot.value = next;
        unsupported.value = unknownBlock;
        errorKind.value = 'none';
        markProgress(advanced);
        if (!isRunActive(next.status)) {
          clearTimers();
          closeStream();
          connection.value = 'idle';
          return;
        }
        // During a low-frequency watchdog probe, keep a healthy live stream intact if nothing changed.
        if (options.probe && !advanced && source && source.readyState === EventSource.OPEN) {
          connection.value = 'live';
          scheduleProbe(expected, active);
          return;
        }
        attachStream(expected, active, next.lastSeq);
      } catch (cause) {
        if (active !== generation || !target || !sameRun(target, expected)) return;
        if (controller.signal.aborted && !timedOut) return;
        const status = errorStatus(cause);
        if (status === 401) { handleAuthFailure('unauthorized', active); return; }
        if (status === 403) { handleAuthFailure('forbidden', active); return; }
        if (status === 404) { handleAuthFailure('not_found', active); return; }
        if (status && status < 500) {
          clearTimers();
          closeStream();
          errorKind.value = 'network';
          connection.value = 'error';
          return;
        }
        if (retries >= MAX_RETRIES) {
          clearTimers();
          closeStream();
          errorKind.value = 'network';
          connection.value = 'error';
        } else {
          recover(expected, active);
        }
      } finally {
        clearTimeout(timeoutId);
        if (lookup === controller) lookup = undefined;
        if (inFlightGen === active) {
          inFlight = undefined;
          inFlightGen = -1;
          syncing.value = false;
        }
      }
    })();

    inFlight = runPromise;
    inFlightGen = active;
    return runPromise;
  }

  function handleResumeSignal(fromVisibility = false) {
    if (typeof document !== 'undefined' && fromVisibility && document.hidden) {
      clearTimeout(probeTimer);
      probeTimer = undefined;
      return;
    }
    const expected = target;
    if (!expected || isAuthErrorKind(errorKind.value)) return;
    const current = snapshot.value;
    if (current && !isRunActive(current.status)) return;
    // Converge online, visibilitychange, and exhausted retry recovery onto one single-flight sync.
    if (inFlight && inFlightGen === generation) return;
    if (connection.value === 'error' || connection.value === 'recovering') {
      closeStream();
      connection.value = 'recovering';
      errorKind.value = 'none';
      void requestSync(expected, generation, { resetCycle: true });
      return;
    }
    if (fromVisibility && current && isRunActive(current.status)) {
      if (!source || source.readyState !== EventSource.OPEN || current.status === 'waiting_approval' || Date.now() - lastProgressAt >= 5_000) {
        void requestSync(expected, generation, { probe: true });
      } else {
        scheduleProbe(expected, generation);
      }
    }
  }

  function onOnline() { handleResumeSignal(false); }
  function onVisibilityChange() { handleResumeSignal(true); }

  function bindListeners() {
    if (listenersBound || typeof window === 'undefined') return;
    listenersBound = true;
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function unbindListeners() {
    if (!listenersBound || typeof window === 'undefined') return;
    listenersBound = false;
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  function start(expected: RunIdentity) {
    stop();
    bindListeners();
    target = expected;
    retries = 0;
    lastProgressAt = 0;
    errorKind.value = 'none';
    connection.value = 'connecting';
    void requestSync(expected, generation);
  }

  function retry() {
    const expected = target;
    if (!expected) return;
    // If auth was lost, require explicit re-auth rather than retrying automatically.
    if (isAuthErrorKind(errorKind.value)) return;
    if (inFlight && inFlightGen === generation) return;
    bindListeners();
    // Keep the current same-identity projection visible but read-only until the new waterline arrives.
    closeStream();
    clearTimers();
    retries = 0;
    errorKind.value = 'none';
    connection.value = 'recovering';
    void requestSync(expected, generation, { resetCycle: true });
  }

  onScopeDispose(() => {
    unbindListeners();
    stop();
  });

  return { snapshot, connection, errorKind, unsupported, snapshotEpoch, syncing, start, stop, retry };
}
