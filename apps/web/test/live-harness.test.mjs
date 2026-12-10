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

const terminalStatuses = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

test('live default rejects missing credentials before creating a Run and classifies 401, 429, and stream drops', async () => {
  const unconfiguredOrigin = 'http://127.0.0.1:4241';
  const unconfiguredDir = await mkdtemp(join(tmpdir(), 'travelflow-unconfigured-'));
  const unconfiguredDb = join(unconfiguredDir, 'demo.sqlite');
  let stopUnconfigured;
  try {
    // Launch without NUXT_TRIP_MODE or NUXT_TRIP_API_KEY to verify live default fails explicitly.
    stopUnconfigured = await launchBuiltServer(unconfiguredOrigin, {
      NUXT_DEMO_ENABLED: 'true',
      NUXT_DEMO_DATABASE: unconfiguredDb,
      NUXT_TRIP_API_KEY: '',
    });
    const login = await fetch(`${unconfiguredOrigin}/api/auth/demo`, {
      method: 'POST',
      headers: { origin: unconfiguredOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'chen-yu' }),
    });
    assert.equal(login.status, 204);
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];

    const sessionRes = await fetch(`${unconfiguredOrigin}/api/sessions`, {
      method: 'POST',
      headers: { origin: unconfiguredOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 's-unconf' },
      body: JSON.stringify({ kind: 'travel', tripId: 'TRIP-001' }),
    });
    assert.equal(sessionRes.status, 201);
    const session = await sessionRes.json();

    const runRes = await fetch(`${unconfiguredOrigin}/api/runs`, {
      method: 'POST',
      headers: { origin: unconfiguredOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'r-unconf' },
      body: JSON.stringify({ sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input: '会议延期两天' }),
    });
    assert.equal(runRes.status, 503);
    const errBody = await runRes.json();
    assert.equal(errBody.code, 'MODEL_UNCONFIGURED');

    const db = new DatabaseSync(unconfiguredDb, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demo_runs').get().n, 0);
    } finally {
      db.close();
    }
  } finally {
    await stopUnconfigured?.();
    await rm(unconfiguredDir, { recursive: true, force: true });
  }

  const secretKey = 'sk-live-test-secret-never-leak';
  const liveOrigin = 'http://127.0.0.1:4242';
  const liveDir = await mkdtemp(join(tmpdir(), 'travelflow-live-'));
  const liveDb = join(liveDir, 'demo.sqlite');
  const attemptCounts = new Map();

  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const lastUser = [...payload.messages].reverse().find((m) => m.role === 'user');
    const userText = typeof lastUser?.content === 'string' ? lastUser.content : (lastUser?.content?.[0]?.text ?? '');
    const lastRole = payload.messages.at(-1)?.role;
    const hasToolResult = lastRole === 'tool';
    const toolCount = payload.messages.filter((m) => m.role === 'tool').length;
    const key = userText.includes('401') ? '401'
      : userText.includes('429') ? '429'
      : userText.includes('断流') ? 'drop'
      : userText.includes('多工具') ? 'multitool'
      : 'ok';
    const count = (attemptCounts.get(key) ?? 0) + 1;
    attemptCounts.set(key, count);

    if (key === '401') {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid API key' } }));
      return;
    }
    if (key === '429') {
      res.writeHead(429, { 'content-type': 'application/json', 'retry-after-ms': '1' });
      res.end(JSON.stringify({ error: { message: '429 rate limit exceeded' } }));
      return;
    }
    if (key === 'drop') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ id: 'drop-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '正在' }, finish_reason: null }] })}\n\n`);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (key === 'multitool') {
      if (toolCount === 0) {
        res.write(`data: ${JSON.stringify({ id: 'mt-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_mt_read', type: 'function', function: { name: 'read_trip', arguments: '{}' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'mt-1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      if (toolCount === 1) {
        res.write(`data: ${JSON.stringify({ id: 'mt-2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_mt_policy', type: 'function', function: { name: 'search_policy', arguments: '{"query":"深圳 P5 住宿限额","cityTier":1}' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'mt-2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      if (toolCount === 2) {
        res.write(`data: ${JSON.stringify({ id: 'mt-3', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [
          { index: 0, id: 'tc_mt_prop_1', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } },
          { index: 1, id: 'tc_mt_prop_2', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } },
        ] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'mt-3', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.write(`data: ${JSON.stringify({ id: 'mt-4', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '多工具核对完成：方案 B 合计 ¥3,460。' }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'mt-4', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    if (!hasToolResult) {
      res.write(`data: ${JSON.stringify({ id: 'ok-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_live_1', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } }] }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'ok-1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    res.write(`data: ${JSON.stringify({ id: 'ok-2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '已通过真实模型完成延期两天试算，协议酒店方案 B 合计 ¥3,460。' }, finish_reason: null }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ id: 'ok-2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 } })}\n\n`);
    res.end('data: [DONE]\n\n');
  });

  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  let stopLive;
  try {
    stopLive = await launchBuiltServer(liveOrigin, {
      NUXT_DEMO_ENABLED: 'true',
      NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_DATABASE: liveDb,
      NUXT_TRIP_MODE: 'live',
      NUXT_TRIP_API_KEY: secretKey,
      NUXT_TRIP_MODEL: 'deepseek-flash',
      NUXT_TRIP_PROVIDER: 'deepseek',
      NUXT_TRIP_BASE_URL: `http://127.0.0.1:${provider.address().port}`,
    });

    const login = await fetch(`${liveOrigin}/api/auth/demo`, {
      method: 'POST',
      headers: { origin: liveOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'chen-yu' }),
    });
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    const traceLogin = await fetch(`${liveOrigin}/api/auth/demo`, {
      method: 'POST',
      headers: { origin: liveOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'test-ai-trace' }),
    });
    const traceCookie = traceLogin.headers.get('set-cookie').split(';', 1)[0];

    async function runPrompt(input, key, existingSession) {
      let target = existingSession;
      if (!target) {
        const sRes = await fetch(`${liveOrigin}/api/sessions`, {
          method: 'POST',
          headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': `sess-${key}` },
          body: JSON.stringify({ kind: 'travel', tripId: 'TRIP-001' }),
        });
        assert.equal(sRes.status, 201);
        target = await sRes.json();
      } else {
        const detail = await fetch(`${liveOrigin}/api/sessions/${target.id}`, { headers: { cookie } });
        target = await detail.json();
      }
      const rRes = await fetch(`${liveOrigin}/api/runs`, {
        method: 'POST',
        headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': `run-${key}` },
        body: JSON.stringify({ sessionId: target.id, branchId: target.branchId, expectedHeadId: target.headId, input }),
      });
      assert.equal(rRes.status, 201);
      const ref = await rRes.json();
      for (let i = 0; i < 60; i++) {
        const snapRes = await fetch(`${liveOrigin}${ref.snapshotUrl}`, { headers: { cookie } });
        const snap = await snapRes.json();
        if (terminalStatuses.has(snap.status)) return { session: target, snapshot: snap };
        await delay(100);
      }
      assert.fail(`Run ${ref.runId} did not terminate`);
    }

    const authFail = await runPrompt('测试 401 鉴权失败', '401');
    assert.equal(authFail.snapshot.status, 'failed');
    assert.equal(authFail.snapshot.errorCode, 'MODEL_AUTH_FAILED');
    assert.equal(attemptCounts.get('401'), 1);

    // Verify session is preserved and user can resend on the same session after failure
    const rateFail = await runPrompt('测试 429 限流', '429', authFail.session);
    assert.equal(rateFail.snapshot.status, 'failed');
    assert.equal(rateFail.snapshot.errorCode, 'MODEL_RATE_LIMIT');
    assert.equal(attemptCounts.get('429'), 2);

    const dropFail = await runPrompt('测试 断流 场景', 'drop', rateFail.session);
    assert.equal(dropFail.snapshot.status, 'failed');
    assert.equal(dropFail.snapshot.errorCode, 'MODEL_STREAM_ABORTED');

    const okRun = await runPrompt('会议延期两天，帮我试算', 'ok', dropFail.session);
    assert.equal(okRun.snapshot.status, 'succeeded');
    assert.equal(okRun.snapshot.mode, 'live');
    assert.ok(okRun.snapshot.blocks.some((b) => b.kind === 'scenario_compare'));

    const traceRes = await fetch(`${liveOrigin}/api/ai/trace/${okRun.snapshot.runId}`, { headers: { cookie: traceCookie } });
    assert.equal(traceRes.status, 200);
    const traceText = await traceRes.text();
    assert.doesNotMatch(traceText, /sk-live-test-secret-never-leak/);
    const traceJson = JSON.parse(traceText);
    assert.equal(traceJson.contexts[0]?.provider?.provider, 'deepseek');
    assert.equal(traceJson.contexts[0]?.provider?.totalTokens, 300);
    assert.equal(traceJson.contexts[0]?.provider?.measuredRequests, 2);

    // Multi-tool sequence + repeated identical tool call produces exactly 2 drafts and 0 formal writes
    const multiRun = await runPrompt('多工具 核对行程与政策并试算延期两天', 'multi');
    assert.equal(multiRun.snapshot.status, 'succeeded');
    assert.equal(multiRun.snapshot.toolCalls?.length, 4);
    assert.ok(multiRun.snapshot.toolCalls.every((t) => t.registryVersion === 'trip-tools-v1' && t.toolVersion === '1.0.0' && t.status === 'succeeded'));
    const db = new DatabaseSync(liveDb, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demo_trip_drafts WHERE run_id = ?').get(multiRun.snapshot.runId).n, 2);
      assert.equal(db.prepare('SELECT version FROM demo_trips WHERE id = ?').get('TRIP-001').version, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM demo_trip_change_requests').get().n, 0);
    } finally {
      db.close();
    }
  } finally {
    await stopLive?.();
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    await rm(liveDir, { recursive: true, force: true });
  }
});
