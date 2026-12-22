import { AgentUIBlockSchema, AppEventSchema, EventEnvelopeSchema, RunSnapshotSchema, type RunSnapshot } from '@travelflow/shared/protocol';
import { eventCursor, isRunActive, reduceRun, sameRun } from '@travelflow/shared/run-state';
import { errorStatus } from '~/lib/ui';

type RunIdentity = Pick<RunSnapshot, 'runId' | 'sessionId' | 'branchId'>;

export function useRunStream() {
  const snapshot = shallowRef<RunSnapshot | null>(null);
  const connection = ref<'idle' | 'connecting' | 'live' | 'recovering' | 'error'>('idle');
  const unsupported = ref(false);
  const snapshotEpoch = ref(0);
  let generation = 0;
  let source: EventSource | undefined;
  let lookup: AbortController | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let target: RunIdentity | undefined;
  let retries = 0;

  function stop() {
    generation++;
    target = undefined;
    lookup?.abort();
    source?.close();
    clearTimeout(timeout);
    snapshot.value = null;
    unsupported.value = false;
    connection.value = 'idle';
  }

  function recover(expected: RunIdentity, active: number) {
    if (active !== generation) return;
    source?.close();
    clearTimeout(timeout);
    connection.value = 'recovering';
    timeout = setTimeout(() => void sync(expected, active), Math.min(250 * 2 ** retries++, 4_000));
  }

  async function sync(expected: RunIdentity, active: number) {
    lookup?.abort();
    const controller = new AbortController();
    lookup = controller;
    try {
      const run = encodeURIComponent(expected.runId);
      const raw = await $fetch<unknown>(`/api/runs/${run}/snapshot`, { signal: controller.signal, retry: 0 });
      let unknownBlock = false;
      let projection = raw;
      if (raw && typeof raw === 'object' && 'blocks' in raw && Array.isArray(raw.blocks)) {
        const blocks = raw.blocks.filter((block) => AgentUIBlockSchema.safeParse(block).success);
        unknownBlock = blocks.length !== raw.blocks.length;
        projection = { ...raw, blocks };
      }
      const next = RunSnapshotSchema.parse(projection);
      if (active !== generation) return;
      if (!sameRun(next, expected)) { connection.value = 'error'; return; }
      snapshotEpoch.value++;
      snapshot.value = next;
      unsupported.value = unknownBlock;
      if (!isRunActive(next.status)) { connection.value = 'idle'; return; }

      const stream = new EventSource(`/api/runs/${run}/events?after=${next.lastSeq}`);
      source = stream;
      stream.onopen = () => {
        if (active === generation && source === stream) { retries = 0; connection.value = 'live'; }
      };
      const reconnect = () => { if (active === generation && source === stream) recover(expected, active); };
      stream.onerror = reconnect;
      stream.addEventListener('stream.reset', reconnect);
      stream.onmessage = (message) => {
        const current = snapshot.value;
        if (!current || active !== generation || source !== stream || stream.readyState === EventSource.CLOSED) return;
        let raw: unknown;
        try { raw = JSON.parse(message.data); } catch { reconnect(); return; }
        const envelope = EventEnvelopeSchema.safeParse(raw);
        if (!envelope.success || String(envelope.data.seq) !== message.lastEventId) { reconnect(); return; }
        const cursor = eventCursor(current, envelope.data);
        if (cursor === 'ignore') return;
        if (cursor === 'gap') { reconnect(); return; }
        if (envelope.data.revision < current.revision) {
          snapshot.value = { ...current, lastSeq: envelope.data.seq };
          return;
        }
        const event = AppEventSchema.safeParse(raw);
        if (!event.success) {
          if (envelope.data.type === 'ui.block.upsert' && envelope.data.revision === current.revision) {
            unsupported.value = true;
            snapshot.value = { ...current, lastSeq: envelope.data.seq };
          } else { reconnect(); }
          return;
        }
        const merged = reduceRun(current, event.data);
        if (!merged) { reconnect(); return; }
        snapshot.value = merged;
        if (!isRunActive(merged.status)) { stream.close(); connection.value = 'idle'; }
      };
    } catch (cause) {
      if (controller.signal.aborted || active !== generation) return;
      const status = errorStatus(cause);
      if ((status && status < 500) || retries >= 5) connection.value = 'error';
      else recover(expected, active);
    }
  }

  function start(expected: RunIdentity) {
    stop();
    target = expected;
    retries = 0;
    connection.value = 'connecting';
    void sync(expected, generation);
  }

  function retry() {
    if (!target) return;
    // Keep the current projection visible but read-only until the new waterline arrives.
    source?.close();
    clearTimeout(timeout);
    retries = 0;
    connection.value = 'connecting';
    void sync(target, ++generation);
  }
  onScopeDispose(stop);
  return { snapshot, connection, unsupported, snapshotEpoch, start, stop, retry };
}
