import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [phase, address, stateFile] = process.argv.slice(2);
if (!['production', 'capture', 'restore'].includes(phase) || !address || (phase !== 'production' && !stateFile)) {
  throw new Error('Usage: node apps/web/test/deployment-smoke.mjs production|capture|restore https://host [state.json]');
}
const endpoint = new URL(address);
assert.ok(endpoint.href === endpoint.origin + '/', 'Use the HTTPS origin without an app path or credentials');
assert.equal(endpoint.protocol, 'https:');
const origin = endpoint.origin;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
let cookie;

function request(path, options = {}) {
  const { method = 'GET', body, key, headers, anonymous = false, signal = AbortSignal.timeout(7000) } = options;
  const payload = body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body);
  return fetch(origin + path, {
    method, body: payload, signal, redirect: 'error', headers: {
      ...(method === 'POST' ? { origin } : {}),
      ...(cookie && !anonymous ? { cookie } : {}),
      ...(payload && typeof payload === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
      ...headers,
    },
  });
}

async function json(path, status, options) {
  const response = await request(path, options);
  assert.equal(response.status, status, path);
  return response.json();
}

async function login() {
  const body = { accountId: 'chen-yu' };
  const invalid = await json('/api/auth/demo', 403, { method: 'POST', body, headers: { origin: 'https://different-origin.invalid' } });
  assert.equal(invalid.code, 'ORIGIN_REQUIRED');
  const response = await request('/api/auth/demo', { method: 'POST', body });
  assert.equal(response.status, 204);
  const header = response.headers.getSetCookie().find((value) => value.startsWith('travelflow_session='));
  assert.ok(header, 'Expected demo session cookie');
  for (const attribute of [/;\s*Secure\b/i, /;\s*HttpOnly\b/i, /;\s*SameSite=Lax\b/i]) assert.ok(attribute.test(header), 'Missing session cookie security attribute ' + attribute);
  cookie = header.split(';', 1)[0];
  const me = await request('/api/me');
  assert.equal(me.status, 200);
  assert.match(me.headers.get('cache-control') ?? '', /\bno-store\b/);
  assert.equal((await me.json()).dataSource, 'demo');
}

async function verifyStream(runId, cursor, heartbeat) {
  const path = '/api/runs/' + runId + '/events';
  const watchdog = AbortSignal.timeout(25_000);
  const openedAt = performance.now();
  const response = await request(path, { headers: { 'Last-Event-ID': String(cursor) }, signal: watchdog });
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/);
  assert.match(response.headers.get('cache-control') ?? '', /\bno-transform\b/);
  assert.match(response.headers.get('content-encoding') ?? 'identity', /^identity$/i);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  async function frame(signal) {
    while (!buffer.includes('\n\n')) {
      const ended = Promise.withResolvers();
      const abort = () => ended.reject(signal.reason);
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      try {
        const chunk = await Promise.race([reader.read(), ended.promise]);
        assert.equal(chunk.done, false, 'SSE closed before the expected frame');
        buffer += decoder.decode(chunk.value, { stream: true });
      } finally { signal.removeEventListener('abort', abort); }
    }
    const separator = buffer.indexOf('\n\n');
    const result = buffer.slice(0, separator);
    buffer = buffer.slice(separator + 2);
    return result;
  }
  try {
    assert.equal(await frame(AbortSignal.timeout(5000)), ': connected');
    const handshakeMs = Math.round(performance.now() - openedAt);
    assert.ok(handshakeMs < 5000, 'Proxy delayed the SSE handshake');
    const next = await frame(watchdog);
    const elapsedMs = Math.round(performance.now() - openedAt);
    if (!heartbeat) {
      assert.equal(Number(/^id: (\d+)$/m.exec(next)?.[1]), cursor + 1, 'Proxy dropped the requested cursor');
      const body = JSON.parse(/^data: (.*)$/m.exec(next)?.[1] ?? 'null');
      assert.equal(body?.seq, cursor + 1);
      assert.equal(body?.runId, runId);
      return { handshakeMs, replayedSeq: body.seq };
    }
    assert.equal(next, ': heartbeat');
    assert.ok(elapsedMs >= 12_000 && elapsedMs < 23_000, 'Expected an unnumbered heartbeat near 15 s');
    return { handshakeMs, heartbeatMs: elapsedMs };
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function capture() {
  const key = randomUUID();
  const session = await json('/api/sessions', 201, { method: 'POST', key: key + '-session', body: { kind: 'travel', tripId: 'TRIP-001' } });
  const run = await json('/api/runs', 201, { method: 'POST', key: key + '-run', body: {
    sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input: '会议延期两天，帮我比较行程方案',
  } });
  const deadline = performance.now() + 15_000;
  const runPath = '/api/runs/' + run.runId;
  let initial;
  do {
    initial = await json(runPath + '/snapshot', 200);
    if (initial.status === 'running') await delay(180);
  } while (initial.status === 'running' && performance.now() < deadline);
  assert.equal(initial.mode, 'mock', 'Use a staging instance in Mock mode');
  assert.equal(initial.status, 'succeeded');
  const selected = initial.blocks.find(({ kind }) => kind === 'scenario_compare')?.data.scenarios[0];
  assert.ok(selected?.calculationId);
  await json('/api/actions', 201, { method: 'POST', key: key + '-approval', body: {
    kind: 'trip.change', runId: run.runId, expectedRevision: initial.revision, calculationId: selected.calculationId,
    reason: '部署验收合成数据', forceMajeure: false,
  } });
  const waiting = await json(runPath + '/snapshot', 200);
  assert.equal(waiting.status, 'waiting_approval');
  assert.ok(waiting.lastSeq > 0);
  assert.equal((await request(runPath + '/events', { anonymous: true })).status, 401);
  const heartbeat = await verifyStream(run.runId, waiting.lastSeq, true);
  const resume = await verifyStream(run.runId, waiting.lastSeq - 1, false);

  const sample = '合成部署验收凭证 ' + key;
  const form = new FormData();
  form.append('files', new Blob([sample], { type: 'text/plain' }), 'staging-receipt.txt');
  const uploaded = await json('/api/trips/TRIP-001/attachments', 201, { method: 'POST', body: form, key: key + '-attachment' });
  assert.equal(uploaded.items.length, 1);
  const record = {
    origin, runId: run.runId, lastSeq: waiting.lastSeq, snapshotHash: hash(JSON.stringify(waiting)),
    attachmentId: uploaded.items[0].id, attachmentHash: hash(sample),
  };
  await verifyPersisted(record);
  await writeFile(stateFile, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  return { heartbeat, resume, stateFile };
}

async function verifyPersisted(record) {
  assert.equal(record.origin, origin);
  for (const id of [record.runId, record.attachmentId]) assert.match(id, /^[\w-]+$/);
  const runPath = '/api/runs/' + record.runId;
  const snapshot = await json(runPath + '/snapshot', 200);
  assert.equal(snapshot.status, 'waiting_approval');
  assert.equal(snapshot.lastSeq, record.lastSeq);
  assert.equal(hash(JSON.stringify(snapshot)), record.snapshotHash);
  const url = '/api/trips/TRIP-001/attachments/' + record.attachmentId;
  assert.equal((await request(url, { anonymous: true })).status, 401);
  const attachment = await request(url);
  assert.equal(attachment.status, 200);
  assert.equal(hash(Buffer.from(await attachment.arrayBuffer())), record.attachmentHash);
}

assert.equal((await json('/api/health', 200)).status, 'ok');
assert.equal((await request('/api/_probe/pi')).status, 404, 'Probe routes must be closed on the HTTPS ingress');
assert.equal((await request('/api/me', { anonymous: true })).status, 401);
if (phase === 'production') {
  assert.deepEqual((await json('/api/auth/demo', 200)).accounts, []);
  console.log(JSON.stringify({ phase, origin, health: 'ok', probes: 'closed', demoLogin: 'disabled' }));
} else {
  if (phase === 'capture') {
    const probe = await access(stateFile).then(() => true, (error) => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    });
    assert.equal(probe, false, 'Use a fresh state file');
  }
  await login();
  const evidence = phase === 'capture'
    ? await capture()
    : await verifyPersisted(JSON.parse(await readFile(stateFile, 'utf8'))).then(() => ({ sqliteAndAttachment: 'verified' }));
  console.log(JSON.stringify({ phase, origin, ...evidence }));
}
