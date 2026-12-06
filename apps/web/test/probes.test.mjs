import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request as proxyRequest } from 'node:http';
import { after, before, test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4180';
const evalToken = randomBytes(32).toString('hex');
let stop;
let cookie;

before(async () => {
  stop = await launchBuiltServer(origin, { NUXT_PROBE_ENABLED: 'true', NUXT_PROBE_EVAL_TOKEN: evalToken });
  const response = await fetch(`${origin}/api/_probe/session`, { method: 'POST', headers: { origin } });
  assert.equal(response.status, 204);
  cookie = response.headers.get('set-cookie').split(';', 1)[0];
});

after(() => stop?.());

async function probe(name, options) {
  const response = await fetch(`${origin}/api/_probe/${name}`, {
    ...options,
    headers: { cookie, ...options?.headers },
  });
  assert.equal(response.status, 200, `Probe ${name} returned ${response.status}`);
  return response.json();
}

test('the health API works with probe routes disabled', async () => {
  const disabledOrigin = 'http://127.0.0.1:4181';
  const stopDisabled = await launchBuiltServer(disabledOrigin, { NUXT_PROBE_ENABLED: 'false' });
  try {
    const response = await fetch(`${disabledOrigin}/api/_probe/session`, {
      method: 'POST', headers: { origin: disabledOrigin },
    });
    assert.equal(response.status, 404);
  } finally {
    await stopDisabled();
  }
});

test('Pi runs in built Nitro with a deterministic provider', async () => {
  const report = await probe('pi');
  assert.deepEqual(report, {
    mode: 'mock', toolResults: [false, true, true], steerAfterTools: true,
    finishTurnStops: true, aborted: true, temperature: 0.2, mockTokens: 7,
    contextHooks: ['transform', 'convert', 'transform', 'convert'],
  });
});

test('file-backed SQLite runs migrations, rolls back and deduplicates under contention', async () => {
  assert.deepEqual(await probe('sqlite'), {
    mode: 'mock', sqlite: process.versions.sqlite, wal: 'wal', foreignKeys: true,
    migrations: 2, uncommittedVisible: 0, writerBusy: true, rolledBack: true,
    writes: 1, amountFen: 380000, fts: ['hotel-v3'], vectorTop: 'hotel-v3',
  });
});

test('only the fixed eval script runs, with six uncached isolated attempts', async () => {
  const url = `${origin}/api/_probe/eval`;
  const headers = { 'x-travelflow-probe-token': evalToken };
  assert.equal((await fetch(url, { method: 'POST' })).status, 403);
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{"script":"other.mjs"}' })).status, 400);
  const report = await probe('eval', { method: 'POST', headers });
  assert.equal(report.tool, 'promptfoo');
  assert.equal(report.version, '0.127.0');
  assert.equal(report.mode, 'mock');
  assert.equal(report.expectedAttempts, 6);
  assert.equal(report.providerCalls, 6);
  assert.equal(report.resultRows, 6);
  assert.equal(report.attempts.length, 6);
  assert.equal(new Set(report.attempts.map(({ attemptId }) => attemptId)).size, 6);
  for (const caseId of ['duplicate-confirmation', 'preview-only']) {
    const attempts = report.attempts.filter((attempt) => attempt.caseId === caseId);
    assert.equal(attempts.length, 3);
    assert.deepEqual(attempts.map((attempt) => attempt.trial), [1, 2, 3]);
    for (const attempt of attempts) {
      assert.equal(attempt.mode, 'mock');
      assert.equal(attempt.pass, true, JSON.stringify(attempt));
      assert.equal(attempt.failureCategory, null);
    }
  }
});

test('SSE proxy forwards uncached heartbeat before data and reopens with cursor', async () => {
  const proxy = createServer((req, res) => {
    const upstream = proxyRequest(new URL(req.url, origin), { headers: req.headers }, (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    res.on('close', () => upstream.destroy());
    upstream.on('error', () => res.destroy());
    upstream.end();
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  try {
    const url = `http://127.0.0.1:${proxy.address().port}/api/_probe/events`;
    const response = await fetch(url, { headers: { cookie }, signal: AbortSignal.timeout(5000) });
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.match(response.headers.get('cache-control'), /\bno-store\b/);
    assert.match(response.headers.get('cache-control'), /\bno-transform\b/);
    assert.equal(response.headers.get('x-accel-buffering'), 'no');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let first = '';
    while (!first.includes('\n\n')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      first += decoder.decode(chunk.value, { stream: true });
    }
    assert.match(first, /: ?heartbeat/);
    assert.doesNotMatch(first, /id: 1/);
    let remaining = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      remaining += decoder.decode(chunk.value, { stream: true });
    }
    assert.match(remaining, /id: 1/);
    const resumed = await fetch(url, { headers: { cookie, 'Last-Event-ID': '1' }, signal: AbortSignal.timeout(5000) });
    assert.match(await resumed.text(), /id: 2[\s\S]*"resumedAfter":1/);
  } finally {
    const closed = once(proxy, 'close');
    proxy.close();
    proxy.closeAllConnections();
    await closed;
  }
});
