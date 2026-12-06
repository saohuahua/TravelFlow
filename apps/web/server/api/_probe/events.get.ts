import { probeEvents, type ProbeEvent } from '@travelflow/shared/probe';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

export default defineEventHandler((event) => {
  requireProbeSession(event);
  const cursor = getRequestHeader(event, 'last-event-id') ?? '0';
  if (!/^[0-2]$/.test(cursor)) throw createError({ statusCode: 400 });

  const resumedAfter = Number(cursor);
  const next = probeEvents.find((seq) => seq > resumedAfter);
  if (next === undefined) return sendNoContent(event);

  setResponseHeader(event, 'Content-Type', 'text/event-stream; charset=utf-8');
  setResponseHeader(event, 'Cache-Control', 'no-store, no-transform');
  setResponseHeader(event, 'X-Accel-Buffering', 'no');
  async function* frames() {
    // Short heartbeat for the fixture; the application's 15 s default belongs to the run stream.
    yield ': heartbeat\nretry: 100\n\n';
    await delay(200);
    const payload: ProbeEvent = { mode: 'mock', resumedAfter };
    yield `id: ${next}\nevent: probe\ndata: ${JSON.stringify(payload)}\n\n`;
  }
  return sendStream(event, Readable.from(frames()));
});
