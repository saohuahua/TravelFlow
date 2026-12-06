import { Readable } from 'node:stream';
import { fail } from '../../../lib/demo-http';
import { currentEmployee } from '../../../lib/demo-identity';
import { readRun, readRunEvents } from '../../../lib/demo-repository';
import { employeeApi, resourceId, waitForRun } from '../../../lib/demo-runtime';

export default employeeApi((event, db, scope) => {
  const runId = resourceId(event);
  readRun(db, scope, runId);
  const raw = getRequestHeader(event, 'last-event-id') || getQuery(event).after || '0';
  if (typeof raw !== 'string' || !/^\d{1,16}$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    fail(422, 'INVALID_CURSOR', '流游标无效');
  }
  let cursor = Number(raw);
  setResponseHeaders(event, {
    'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no',
  });
  const controller = new AbortController();
  event.node.res.once('close', () => controller.abort());

  async function* frames() {
    yield ': connected\n\n';
    while (!controller.signal.aborted) {
      let batch;
      try {
        const employee = currentEmployee(event, db);
        batch = readRunEvents(db, employee, runId, cursor);
      } catch {
        yield 'event: stream.reset\ndata: {"reason":"unavailable"}\n\n';
        return;
      }
      if (!batch) {
        yield 'event: stream.reset\ndata: {"reason":"cursor"}\n\n';
        return;
      }
      for (const { seq, event_json } of batch.rows) {
        cursor = Number(seq);
        yield `id: ${cursor}\ndata: ${event_json}\n\n`;
      }
      if (batch.lastSeq > cursor) continue;
      if (batch.terminal) return;
      const changed = await waitForRun(runId, controller.signal);
      if (!changed) yield ': heartbeat\n\n';
    }
  }
  return sendStream(event, Readable.from(frames()));
});
