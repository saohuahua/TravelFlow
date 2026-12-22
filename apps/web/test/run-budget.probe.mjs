import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { launchBuiltServer } from './built-server.mjs';

const origin = 'http://127.0.0.1:4237';
const terminalStatuses = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

test('built Nitro enforces model rounds, request and run deadlines, and preserves snapshots after SSE expiry',
  { timeout: 85_000 }, async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'travelflow-budget-'));
    const path = join(directory, 'demo.sqlite');
    const counters = new Map();
    const provider = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks));
      if (!payload.tools?.length) {
        const planJson = '{"goal":"trial","reads":["trip"],"subject":"current","missing":[]}';
        const parts = [
          { choices: [{ index: 0, delta: { role: 'assistant', content: planJson }, finish_reason: null }] },
          { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 8, completion_tokens: 6, total_tokens: 14 } },
        ];
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const part of parts) res.write('data: ' + JSON.stringify({ id: 'plan-1', model: 'deepseek-flash', ...part }) + '\n\n');
        res.end('data: [DONE]\n\n');
        return;
      }
      const prompt = payload.messages.find(({ role }) => role === 'user').content;
      const name = typeof prompt === 'string' ? prompt : prompt[0].text;
      const call = (counters.get(name) ?? 0) + 1;
      counters.set(name, call);
      if (name.includes('独立超时') && call > 1) return;
      const send = () => {
        const tool = { index: 0, id: 'call_' + call, type: 'function',
          function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } };
        const parts = [
          { choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [tool] }, finish_reason: null }] },
          { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
            usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 } },
        ];
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        for (const part of parts) res.write('data: ' + JSON.stringify({ id: 'fixture-' + call, model: 'deepseek-flash', ...part }) + '\n\n');
        res.end('data: [DONE]\n\n');
      };
      if (!name.includes('总预算')) { send(); return; }
      const timer = setTimeout(send, 11_000);
      res.once('close', () => clearTimeout(timer));
    });
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const start = () => launchBuiltServer(origin, {
      NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_DATABASE: path, NUXT_TRIP_MODE: 'live',
      NUXT_TRIP_API_KEY: 'local-budget-fixture-key', NUXT_TRIP_MODEL: 'deepseek-flash',
      NUXT_TRIP_PROVIDER: 'deepseek', NUXT_TRIP_BASE_URL: 'http://127.0.0.1:' + provider.address().port,
    });
    let stop;
    let cookie;
    const post = (path, body, key) => fetch(origin + path, { method: 'POST', signal: AbortSignal.timeout(5000), headers: {
      origin, 'content-type': 'application/json', cookie: cookie ?? '', 'idempotency-key': key,
    }, body: JSON.stringify(body) });
    const read = (path, headers = {}) => fetch(origin + path, { headers: { cookie, ...headers }, signal: AbortSignal.timeout(5000) });
    async function launch(name, key) {
      const sessionResponse = await post('/api/sessions', { kind: 'travel', tripId: 'TRIP-001' }, 'session-' + key);
      assert.equal(sessionResponse.status, 201);
      const { id, branchId, headId } = await sessionResponse.json();
      const since = performance.now();
      const started = await post('/api/runs', { sessionId: id, branchId, expectedHeadId: headId, input: name }, 'run-' + key);
      assert.equal(started.status, 201);
      return { ...await started.json(), since };
    }
    async function finish(run, max) {
      while (performance.now() - run.since < max) {
        const response = await read(run.snapshotUrl);
        assert.equal(response.status, 200);
        const snapshot = await response.json();
        if (terminalStatuses.has(snapshot.status)) return { snapshot, elapsed: Math.round(performance.now() - run.since) };
        await delay(250);
      }
      assert.fail('Run did not finish: ' + run.runId);
    }

    try {
      stop = await start();
      const login = await post('/api/auth/demo', { accountId: 'chen-yu' }, 'login');
      assert.equal(login.status, 204);
      cookie = login.headers.get('set-cookie').split(';', 1)[0];

      const roundName = '会议延期两天，模型轮次验收';
      const callName = '会议延期两天，独立超时验收';
      const budgetName = '会议延期两天，总预算验收';
      const roundRun = await launch(roundName, 'rounds');
      const callRun = await launch(callName, 'call');
      const budgetRun = await launch(budgetName, 'budget');
      const [round, call, budget] = await Promise.all([finish(roundRun, 10_000), finish(callRun, 22_000), finish(budgetRun, 70_000)]);
      assert.equal(round.snapshot.status, 'succeeded');
      assert.equal(counters.get(roundName), 7);
      assert.equal(call.snapshot.status, 'failed');
      assert.equal(call.snapshot.errorCode, 'MODEL_TIMEOUT');
      assert.equal(counters.get(callName), 2);
      assert.equal(call.snapshot.blocks.some(({ kind }) => kind === 'scenario_compare'), false);
      assert.ok(call.elapsed >= 14_500 && call.elapsed < 21_000, String(call.elapsed));
      assert.equal(budget.snapshot.status, 'failed');
      assert.ok(budget.elapsed >= 59_500 && budget.elapsed < 69_000, String(budget.elapsed));
      assert.equal(budget.snapshot.errorCode, 'RUN_DEADLINE_EXCEEDED');
      assert.equal(counters.get(budgetName), 6);
      assert.equal(budget.snapshot.blocks.some(({ kind }) => kind === 'scenario_compare'), false);
      t.diagnostic(`模型 ${counters.get(roundName)} 轮，独立请求 ${call.elapsed} ms，Run 总预算 ${budget.elapsed} ms`);

      const replay = await read(roundRun.eventsUrl);
      assert.match(await replay.text(), /id: 1\ndata:/);
      const db = new DatabaseSync(path);
      try {
        db.prepare('UPDATE demo_runs SET updated_at = ? WHERE id = ?')
          .run(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000 - 2000).toISOString(), roundRun.runId);
        const storedEvents = db.prepare('SELECT count(*) AS count FROM demo_run_events WHERE run_id = ?');
        assert.ok(Number(storedEvents.get(roundRun.runId).count) > 0);
        const expired = await read(roundRun.eventsUrl, { 'Last-Event-ID': '1' });
        assert.match(await expired.text(), /event: stream.reset\ndata: {"reason":"cursor"}/);
        const atHead = await read(roundRun.eventsUrl, { 'Last-Event-ID': String(round.snapshot.lastSeq) });
        assert.equal(await atHead.text(), ': connected\n\n');
        await stop();
        stop = await start();
        // The first business request after startup opens the demo DB and runs cleanup.
        const recovered = await read(roundRun.snapshotUrl);
        assert.equal(recovered.status, 200);
        assert.deepEqual(await recovered.json(), round.snapshot);
        assert.equal(storedEvents.get(roundRun.runId).count, 0);
        assert.ok(Number(db.prepare('SELECT count(*) AS count FROM demo_trace_events WHERE run_id = ?').get(roundRun.runId).count) > 0);
      } finally { db.close(); }
    } finally {
      await stop?.();
      provider.closeAllConnections();
      await new Promise((resolve) => provider.close(resolve));
      await rm(directory, { recursive: true, force: true });
    }
  });
