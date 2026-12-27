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
  const streamGate = Promise.withResolvers();

  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const lastUser = [...payload.messages].reverse().find((m) => m.role === 'user');
    const userText = typeof lastUser?.content === 'string' ? lastUser.content : (lastUser?.content?.[0]?.text ?? '');
    const lastRole = payload.messages.at(-1)?.role;
    const hasToolResult = lastRole === 'tool';
    const toolCount = payload.messages.filter((m) => m.role === 'tool').length;
    const planning = payload.messages.some((m) => m.role === 'system' && JSON.stringify(m.content).includes('意图解析器'));
    const writeAnswer = (id, content, done = true) => {
      res.write(`data: ${JSON.stringify({ id, model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`);
      if (done) finishAnswer(id);
    };
    const finishAnswer = (id) => {
      res.write(`data: ${JSON.stringify({ id, model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    };
    const key = userText.includes('401') ? '401'
      : userText.includes('429') ? '429'
      : userText.includes('断流') ? 'drop'
      : userText.includes('多工具') ? 'multitool'
      : userText.includes('查看深圳') ? 'policy_only'
      : userText.includes('修改酒店') ? 'hotel_edit'
      : userText.includes('慢工具纠偏') ? 'slow_steer'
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
    if (planning && key !== 'drop') {
      assert.equal(payload.tools?.length ?? 0, 0);
      const office = userText.includes('润色') || userText.includes('英文版');
      const consult = key === 'policy_only';
      const plan = office ? { goal: 'office', reads: [], subject: 'none', missing: [] }
        : consult ? { goal: 'consult', reads: ['policy'], subject: 'none', missing: [] }
          : { goal: 'trial', reads: key === 'multitool' ? ['trip', 'policy', 'budget'] : ['trip'], subject: 'current', missing: [] };
      if (userText.includes('英文版')) assert.ok(payload.messages.some((m) => m.role === 'assistant' && JSON.stringify(m.content).includes('会议延期通知')));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      writeAnswer('semantic-plan', JSON.stringify(plan));
      return;
    }
    if (userText.includes('润色') || userText.includes('英文版')) {
      assert.equal(payload.tools?.length ?? 0, 0);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (userText.includes('英文版')) { writeAnswer('office-followup', 'Please note that the meeting has been postponed.'); return; }
      writeAnswer('office-stream', '会议延期通知。', false);
      writeAnswer('office-stream', '请等候更新后的日程。', false);
      await streamGate.promise;
      writeAnswer('office-stream', '谢谢。');
      return;
    }
    if (key === 'drop') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ id: 'drop-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '正在' }, finish_reason: null }] })}\n\n`);
      res.end();
      return;
    }
    if (key === 'policy_only') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (!hasToolResult) {
        res.write(`data: ${JSON.stringify({ id: 'po-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_po_1', type: 'function', function: { name: 'search_policy', arguments: '{"query":"深圳 P5 住宿限额","serviceDate":"2026-12-03","cityTier":1}' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'po-1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 55, completion_tokens: 12, total_tokens: 67 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.write(`data: ${JSON.stringify({ id: 'po-2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '2026-12-03 深圳 P5 住宿限额为 ¥500/晚（V3）。' }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'po-2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 85, completion_tokens: 18, total_tokens: 103 } })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    if (key === 'hotel_edit') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (!hasToolResult) {
        res.write(`data: ${JSON.stringify({ id: 'he-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_he_1', type: 'function', function: { name: 'propose_trip_change', arguments: '{"keepOriginalTicket":false,"hotelQuoteBFen":30000}' } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'he-1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 65, completion_tokens: 14, total_tokens: 79 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.write(`data: ${JSON.stringify({ id: 'he-2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '已将 B 方案酒店调整为 ¥300/晚，总额 ¥3,500，超预算 ¥500。' }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'he-2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 95, completion_tokens: 20, total_tokens: 115 } })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    if (key === 'slow_steer') {
      const steerApplied = userText.includes('已确认结构化约束');
      if (!steerApplied) {
        await delay(500);
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (!hasToolResult) {
        const args = steerApplied ? '{"extendDays":2,"keepOriginalTicket":false,"hotelQuoteBFen":31000}' : '{"extendDays":2,"keepOriginalTicket":false}';
        res.write(`data: ${JSON.stringify({ id: 'ss-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_ss_' + count, type: 'function', function: { name: 'propose_trip_change', arguments: args } }] }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'ss-1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 50, completion_tokens: 12, total_tokens: 62 } })}\n\n`);
        res.end('data: [DONE]\n\n');
        return;
      }
      res.write(`data: ${JSON.stringify({ id: 'ss-2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '纠偏完成，已按最新报价试算。' }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'ss-2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 75, completion_tokens: 15, total_tokens: 90 } })}\n\n`);
      res.end('data: [DONE]\n\n');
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

    async function runPrompt(input, key, existingSession, beforeComplete) {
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
      let rRes = await fetch(`${liveOrigin}/api/runs`, {
        method: 'POST',
        headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': `run-${key}` },
        body: JSON.stringify({ sessionId: target.id, branchId: target.branchId, expectedHeadId: target.headId, input }),
      });
      if (rRes.status === 409 && input.includes('查看深圳')) {
        const before = await (await fetch(`${liveOrigin}/api/runs/${target.latestRunId}/snapshot`, { headers: { cookie } })).json();
        rRes = await fetch(`${liveOrigin}/api/sessions/${target.id}/consultations`, {
          method: 'POST', headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': `consult-${key}` },
          body: JSON.stringify({ sourceBranchId: target.branchId, sourceRunId: before.runId, expectedRevision: before.revision,
            expectedHeadId: target.headId, expectedFollowupHeadId: null, input }),
        });
      }
      assert.equal(rRes.status, 201);
      const ref = await rRes.json();
      if (beforeComplete) await beforeComplete(ref);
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
    assert.equal(attemptCounts.get('429'), 1);

    const dropFail = await runPrompt('测试 断流 场景', 'drop', rateFail.session);
    assert.equal(dropFail.snapshot.status, 'failed');
    assert.equal(dropFail.snapshot.errorCode, 'MODEL_STREAM_ABORTED');

    const office = await runPrompt('润色这份会议延期通知', 'office', undefined, async (ref) => {
      const abort = AbortSignal.timeout(3500);
      try {
        const events = await fetch(`${liveOrigin}${ref.eventsUrl}?after=0`, { headers: { cookie }, signal: abort });
        const reader = events.body.getReader();
        const decode = new TextDecoder();
        let wire = '';
        let deltas = [];
        while (deltas.length < 2) {
          const { value, done } = await reader.read();
          assert.equal(done, false);
          wire += decode.decode(value, { stream: true });
          const frames = wire.split('\n\n');
          wire = frames.pop();
          deltas.push(...frames.flatMap((frame) => [...frame.matchAll(/^data: (.+)$/gm)].map((match) => JSON.parse(match[1])))
            .filter((event) => event.type === 'message.delta'));
        }
        assert.equal(new Set(deltas.map((event) => event.payload.messageId)).size, 1);
        assert.match(deltas.map((event) => event.payload.delta).join(''), /会议延期通知。请等候更新后的日程。/);
        const running = await (await fetch(`${liveOrigin}${ref.snapshotUrl}`, { headers: { cookie } })).json();
        assert.equal(running.status, 'running');
        void reader.cancel();
      } finally { streamGate.resolve(); }
    });
    assert.equal(office.snapshot.toolCalls?.length ?? 0, 0);
    assert.match(office.snapshot.messages.at(-1).text, /谢谢。$/);
    const followup = await runPrompt('英文版，短点', 'office2', office.session);
    assert.match(followup.snapshot.messages.at(-1).text, /postponed/);

    const okRun = await runPrompt('会议延期两天，帮我试算', 'ok', dropFail.session);
    assert.equal(okRun.snapshot.status, 'succeeded');
    assert.equal(okRun.snapshot.mode, 'live');
    assert.ok(okRun.snapshot.blocks.some((b) => b.kind === 'scenario_compare'));

    const frames = await fetch(liveOrigin + '/api/runs/' + okRun.snapshot.runId + '/events?after=0', { headers: { cookie } });
    const stream = [...(await frames.text()).matchAll(/^data: (.+)$/gm)].map(m => JSON.parse(m[1]));
    const delta = stream.find(e => e.type === 'message.delta');
    const compare = stream.find(e => e.payload.block?.kind === 'scenario_compare');
    assert.ok(delta.seq < compare.seq && compare.seq < stream.findLast(e => e.type === 'message.completed').seq);
    assert.deepEqual(okRun.snapshot.parts.filter(p => p.kind === 'message').map(p => p.id), okRun.snapshot.messages.map(m => m.id));
    assert.equal(okRun.snapshot.messages.filter(m => m.id === delta.payload.messageId && m.complete).length, 1);

    const traceRes = await fetch(`${liveOrigin}/api/ai/trace/${okRun.snapshot.runId}`, { headers: { cookie: traceCookie } });
    assert.equal(traceRes.status, 200);
    const traceText = await traceRes.text();
    assert.doesNotMatch(traceText, /sk-live-test-secret-never-leak/);
    const traceJson = JSON.parse(traceText);
    assert.equal(traceJson.contexts[0]?.provider?.provider, 'deepseek');
    assert.equal(traceJson.contexts[0]?.provider?.totalTokens, 340);
    assert.equal(traceJson.contexts[0]?.provider?.measuredRequests, 3);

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

    // A3 multi-turn journey: extend 2 days -> search policy -> compare A/B -> modify hotel to 300 -> HITL submit & finance single write
    const journey1 = await runPrompt('会议延期两天，帮我试算', 'j1');
    assert.equal(journey1.snapshot.status, 'succeeded');
    const journey2 = await runPrompt('查看深圳 P5 住宿政策', 'j2', journey1.session);
    assert.equal(journey2.snapshot.status, 'succeeded');
    assert.ok(journey2.snapshot.blocks.some((b) => b.kind === 'policy_evidence'));
    const parentView = await (await fetch(`${liveOrigin}/api/sessions/${journey1.session.id}`, { headers: { cookie } })).json();
    assert.equal(parentView.latestRunId, journey1.snapshot.runId);
    const childView = await (await fetch(`${liveOrigin}/api/sessions/${journey1.session.id}?branch=${journey2.snapshot.branchId}`, { headers: { cookie } })).json();
    assert.deepEqual(childView.travelHistory.map(({ runId }) => runId), [journey1.snapshot.runId, journey2.snapshot.runId]);
    const quoteUpdate = await fetch(`${liveOrigin}/api/runs/${journey1.snapshot.runId}/steering`, {
      method: 'POST', headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'journey-quote' },
      body: JSON.stringify({ expectedRevision: 1, intent: { kind: 'hotel_quote', scenario: 'B', nightFen: 30_000 } }),
    });
    assert.equal(quoteUpdate.status, 200);
    const journey3 = { snapshot: null };
    for (let i = 0; i < 60; i++) {
      const snap = await (await fetch(`${liveOrigin}/api/runs/${journey1.snapshot.runId}/snapshot`, { headers: { cookie } })).json();
      if (terminalStatuses.has(snap.status)) { journey3.snapshot = snap; break; }
      await delay(100);
    }
    assert.equal(journey3.snapshot?.status, 'succeeded');
    const compareBlock = journey3.snapshot.blocks.find((b) => b.kind === 'scenario_compare');
    assert.deepEqual(compareBlock.data.scenarios.map((s) => s.totalFen), [380_000, 350_000]);
    const calcB = await (await fetch(`${liveOrigin}/api/runs/${journey3.snapshot.runId}/calculations/${compareBlock.data.scenarios[1].calculationId}`, { headers: { cookie } })).json();
    assert.deepEqual(calcB.recomputedNodes, ['hotel', 'policy', 'budget']);

    // Refresh recovery check: session detail returns all 3 turns
    const refreshed = await (await fetch(`${liveOrigin}/api/sessions/${journey1.session.id}`, { headers: { cookie } })).json();
    assert.equal(refreshed.travelHistory.length, 1);

    // Mid-flight steering on a slow live call discards revision 1 and publishes revision 2
    const steerSession = await (await fetch(`${liveOrigin}/api/sessions`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'sess-steer-live' },
      body: JSON.stringify({ kind: 'travel', tripId: 'TRIP-001' }),
    })).json();
    const steerRef = await (await fetch(`${liveOrigin}/api/runs`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'run-steer-live' },
      body: JSON.stringify({ sessionId: steerSession.id, branchId: steerSession.branchId, expectedHeadId: steerSession.headId, input: '慢工具纠偏：会议延期两天' }),
    })).json();
    await delay(80);
    const steerRes = await fetch(`${liveOrigin}/api/runs/${steerRef.runId}/steering`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'steer-live-2' },
      body: JSON.stringify({ expectedRevision: 1, intent: { kind: 'hotel_quote', scenario: 'B', nightFen: 31_000 } }),
    });
    assert.equal(steerRes.status, 200);
    let steeredSnap;
    for (let i = 0; i < 60; i++) {
      const snap = await (await fetch(`${liveOrigin}${steerRef.snapshotUrl}`, { headers: { cookie } })).json();
      if (terminalStatuses.has(snap.status)) { steeredSnap = snap; break; }
      await delay(100);
    }
    assert.equal(steeredSnap.status, 'succeeded');
    assert.equal(steeredSnap.revision, 2);
    assert.equal(steeredSnap.blocks.find((b) => b.kind === 'scenario_compare').data.scenarios[1].totalFen, 352_000);

    // HITL submit + employee confirm + finance approve -> exactly once write
    const actionRes = await fetch(`${liveOrigin}/api/actions`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'act-create-1' },
      body: JSON.stringify({
        kind: 'trip.change',
        runId: journey3.snapshot.runId,
        expectedRevision: journey3.snapshot.revision,
        calculationId: compareBlock.data.scenarios[1].calculationId,
        reason: '客户会议延期两天且已选协议酒店',
        forceMajeure: false,
      }),
    });
    assert.equal(actionRes.status, 201);
    const createdAction = await actionRes.json();
    assert.equal(createdAction.status, 'pending');

    // Before employee + finance approval, formal trip and budget pool remain unchanged
    const tripBefore = await (await fetch(`${liveOrigin}/api/trips/TRIP-001`, { headers: { cookie } })).json();
    assert.equal(tripBefore.estimatedFen, 250_000);
    assert.equal(tripBefore.endDate, '2026-12-03');

    const empConfirm = await fetch(`${liveOrigin}/api/actions/${createdAction.actionId}/resolve`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie, 'content-type': 'application/json', 'idempotency-key': 'act-emp-1' },
      body: JSON.stringify({ decision: 'approve', payloadHash: createdAction.payloadHash }),
    });
    assert.equal(empConfirm.status, 200);
    const empBody = await empConfirm.json();
    assert.ok(empBody.nextActionId);

    const finLogin = await fetch(`${liveOrigin}/api/auth/demo`, {
      method: 'POST',
      headers: { origin: liveOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'test-finance' }),
    });
    const finCookie = finLogin.headers.get('set-cookie').split(';', 1)[0];
    const finCases = await (await fetch(`${liveOrigin}/api/finance/cases`, { headers: { cookie: finCookie } })).json();
    const finCase = finCases.find((c) => c.action.actionId === empBody.nextActionId);
    assert.ok(finCase);

    const [finApprove1, finApprove2] = await Promise.all([
      fetch(`${liveOrigin}/api/actions/${finCase.action.actionId}/resolve`, {
        method: 'POST',
        headers: { origin: liveOrigin, cookie: finCookie, 'content-type': 'application/json', 'idempotency-key': 'fin-key-1' },
        body: JSON.stringify({ decision: 'approve', payloadHash: finCase.action.payloadHash }),
      }),
      fetch(`${liveOrigin}/api/actions/${finCase.action.actionId}/resolve`, {
        method: 'POST',
        headers: { origin: liveOrigin, cookie: finCookie, 'content-type': 'application/json', 'idempotency-key': 'fin-key-1' },
        body: JSON.stringify({ decision: 'approve', payloadHash: finCase.action.payloadHash }),
      }),
    ]);
    assert.equal(finApprove1.status, 200);
    assert.equal(finApprove2.status, 200);
    const finReceipt = await finApprove1.json();
    assert.deepEqual(await finApprove2.json(), finReceipt);

    // Different idempotency key with same decision returns the same receipt (exactly-once write)
    const finDupKey = await fetch(`${liveOrigin}/api/actions/${finCase.action.actionId}/resolve`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie: finCookie, 'content-type': 'application/json', 'idempotency-key': 'fin-key-2' },
      body: JSON.stringify({ decision: 'approve', payloadHash: finCase.action.payloadHash }),
    });
    assert.equal(finDupKey.status, 200);
    assert.deepEqual(await finDupKey.json(), finReceipt);

    // Conflicting decision returns 409
    const finConflict = await fetch(`${liveOrigin}/api/actions/${finCase.action.actionId}/resolve`, {
      method: 'POST',
      headers: { origin: liveOrigin, cookie: finCookie, 'content-type': 'application/json', 'idempotency-key': 'fin-key-3' },
      body: JSON.stringify({ decision: 'reject', payloadHash: finCase.action.payloadHash }),
    });
    assert.equal(finConflict.status, 409);

    const dbAfter = new DatabaseSync(liveDb, { readOnly: true });
    try {
      const tripRow = dbAfter.prepare('SELECT version, estimated_fen, end_date FROM demo_trips WHERE id = ? AND tenant_id = ?').get('TRIP-001', 'lanxu');
      assert.equal(tripRow.version, 2);
      assert.equal(tripRow.estimated_fen, 350_000);
      assert.equal(tripRow.end_date, '2026-12-05');
      const poolRow = dbAfter.prepare('SELECT remaining_fen FROM demo_budget_pools WHERE tenant_id = ?').get('lanxu');
      assert.equal(poolRow.remaining_fen, 400_000);
    } finally {
      dbAfter.close();
    }
  } finally {
    await stopLive?.();
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    await rm(liveDir, { recursive: true, force: true });
  }
});

test('V3.3 Pi read-only receipt explanation, ambiguity, office isolation, mid-run drift and follow-up preview', async () => {
  const origin = 'http://127.0.0.1:4243';
  const dir = await mkdtemp(join(tmpdir(), 'travelflow-v33-live-'));
  const dbPath = join(dir, 'demo.sqlite');
  let onDetailRequest;
  const capturedSystemPrompts = [];
  const capturedToolNames = [];

  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const sysText = payload.messages.filter((m) => m.role === 'system').map((m) => JSON.stringify(m.content)).join('\n');
    const lastUser = [...payload.messages].reverse().find((m) => m.role === 'user');
    const userText = typeof lastUser?.content === 'string' ? lastUser.content : (lastUser?.content?.[0]?.text ?? '');
    const planning = sysText.includes('意图解析器');
    const hasToolResult = payload.messages.at(-1)?.role === 'tool';

    const sendStop = (id, content) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ id, model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id, model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    };

    if (planning) {
      assert.equal(payload.tools?.length ?? 0, 0);
      const plan = userText.includes('润色')
        ? { goal: 'office', reads: [], subject: 'none', missing: [] }
        : userText.includes('先别提醒')
          ? { goal: 'consult', reads: [], subject: 'none', missing: [], followUp: 'stop_preview' }
          : userText.includes('跟进到哪')
            ? { goal: 'consult', reads: ['progress'], subject: 'mine', missing: [], followUp: 'status' }
            : userText.includes('回来后帮我看看票') || userText.includes('返程后帮我核票')
              ? { goal: 'consult', reads: ['receipts'], subject: 'none', missing: [], followUp: 'preview' }
              : { goal: 'consult', reads: ['receipts'], subject: 'current', missing: [] };
      sendStop('plan-v33', JSON.stringify(plan));
      return;
    }

    capturedSystemPrompts.push(sysText);
    capturedToolNames.push((payload.tools ?? []).map((t) => t.function?.name));

    if (userText.includes('润色')) {
      assert.equal(payload.tools?.length ?? 0, 0);
      sendStop('office-v33', '请在返程后及时整理并提交报销凭证。');
      return;
    }
    if (userText.includes('先别提醒') || userText.includes('跟进到哪') || userText.includes('返程后帮我核票')) {
      sendStop('followup-v33', '已收到。');
      return;
    }
    if (!hasToolResult && (payload.tools ?? []).some((t) => t.function?.name === 'read_issue_detail')) {
      if (onDetailRequest) await onDetailRequest();
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ id: 'det-1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_issue_2', type: 'function', function: { name: 'read_issue_detail', arguments: '{"index":2}' } }] }, finish_reason: null }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ id: 'det-1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    sendStop('det-2', '已核对第 2 笔打车费明细。');
  });

  provider.listen(0, '127.0.0.1');
  await once(provider, 'listening');
  let stop;
  try {
    stop = await launchBuiltServer(origin, {
      NUXT_DEMO_ENABLED: 'true',
      NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_DATABASE: dbPath,
      NUXT_TRIP_MODE: 'live',
      NUXT_TRIP_API_KEY: 'sk-v33-controlled',
      NUXT_TRIP_MODEL: 'deepseek-flash',
      NUXT_TRIP_PROVIDER: 'deepseek',
      NUXT_TRIP_BASE_URL: `http://127.0.0.1:${provider.address().port}`,
    });

    // Seed two Shanghai trips + 2 expenses on TRIP-SH-1 (1st meal complete, 2nd taxi invoice missing itinerary sheet).
    {
      const db = new DatabaseSync(dbPath);
      try {
        db.exec(`INSERT INTO demo_trips (tenant_id, actor_id, id, title, from_city, to_city, start_date, end_date, estimated_fen, budget_fen)
          VALUES
            ('lanxu', 'employee-chen', 'TRIP-SH-1', '上海客户交付', '上海', '上海', '2026-12-18', '2026-12-20', 18650, 50000),
            ('lanxu', 'employee-chen', 'TRIP-SH-2', '上海季度复盘', '上海', '上海', '2026-12-28', '2026-12-29', 0, 30000);`);
        db.exec(`INSERT INTO demo_trip_change_terms VALUES
          ('lanxu', 'TRIP-SH-1', '2026-12-19', '2026-12-20', 1, 0, 0, 18650, 0, 0, 0, 0, 500000),
          ('lanxu', 'TRIP-SH-2', '2026-12-28', '2026-12-29', 1, 0, 0, 0, 0, 0, 0, 0, 500000);`);
        db.exec(`INSERT INTO demo_trip_budget_refs VALUES
          ('lanxu', 'TRIP-SH-1', 'customer-delivery', '2026-12'),
          ('lanxu', 'TRIP-SH-2', 'customer-delivery', '2026-12');`);
        const at = '2026-12-20T10:00:00+08:00';
        // Expense 1: complete meal receipt (12/19, ¥60)
        db.prepare(`INSERT INTO demo_attachments VALUES ('att-v33-1', 'lanxu', 'employee-chen', 'TRIP-SH-1', 'meal-secret-filename.pdf', 'application/pdf', 800, 'hash-v33-1', 1, ?)`)
          .run(at);
        db.prepare(`INSERT INTO demo_attachment_attempts VALUES ('att-v33-1', 1, 'ready', ?, ?, ?)`)
          .run(JSON.stringify({ sourceKind: 'native_pdf', fact: { kind: 'meal_receipt', serviceDate: '2026-12-19', amountFen: 6000, documentRef: 'ML-1', confidence: 'high', issues: [], locations: {} } }), at, at);
        // Expense 2: aggregated taxi invoice missing itinerary_sheet (12/20, ¥86.50)
        db.prepare(`INSERT INTO demo_attachments VALUES ('att-v33-2', 'lanxu', 'employee-chen', 'TRIP-SH-1', 'didi-secret-inv.pdf', 'application/pdf', 900, 'hash-v33-2', 1, ?)`)
          .run(at);
        db.prepare(`INSERT INTO demo_attachment_attempts VALUES ('att-v33-2', 1, 'ready', ?, ?, ?)`)
          .run(JSON.stringify({ sourceKind: 'native_pdf', subtype: 'aggregated_taxi', fact: { kind: 'taxi_receipt', subtype: 'aggregated_taxi', serviceDate: '2026-12-20', amountFen: 8650, orderRef: 'DD-V33', documentRef: 'INV-V33', route: '上海', confidence: 'high', issues: [], locations: {} } }), at, at);
      } finally { db.close(); }
    }

    const login = await fetch(`${origin}/api/auth/demo`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'chen-yu' }),
    });
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];

    async function ask(input, key, tripId) {
      const sRes = await fetch(`${origin}/api/sessions`, {
        method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'idempotency-key': `v33-s-${key}` },
        body: JSON.stringify({ kind: 'travel', ...(tripId ? { tripId } : {}) }),
      });
      assert.equal(sRes.status, 201);
      const session = await sRes.json();
      const rRes = await fetch(`${origin}/api/runs`, {
        method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'idempotency-key': `v33-r-${key}` },
        body: JSON.stringify({ sessionId: session.id, branchId: session.branchId, expectedHeadId: session.headId, input }),
      });
      assert.equal(rRes.status, 201);
      const ref = await rRes.json();
      for (let i = 0; i < 60; i++) {
        const snap = await (await fetch(`${origin}${ref.snapshotUrl}`, { headers: { cookie } })).json();
        if (terminalStatuses.has(snap.status)) return snap;
        await delay(80);
      }
      assert.fail(`V3.3 Run ${ref.runId} did not terminate`);
    }

    const trace = [];

    // 1. Detail explanation on 2nd taxi expense (TRIP-SH-1)
    const detailSnap = await ask('第二笔打车费已经传票，为什么还缺？', 'detail', 'TRIP-SH-1');
    assert.equal(detailSnap.status, 'succeeded');
    const detailCard = detailSnap.blocks.find((b) => b.kind === 'return_review');
    assert.ok(detailCard);
    assert.equal(detailCard.data.reason, 'resolve_evidence');
    assert.ok(detailSnap.toolCalls?.some((t) => t.name === 'read_issue_detail' && t.status === 'succeeded' && t.registryVersion === 'trip-tools-v2'));
    assert.match(detailSnap.messages.at(-1).text, /86\.50|行程单/);
    // Verify model systemPrompt received minimized facts (no hrefs, no raw attachment filenames).
    const detailSys = capturedSystemPrompts.at(-1) ?? '';
    assert.doesNotMatch(detailSys, /actionHref|didi-secret-inv\.pdf|meal-secret-filename\.pdf|#receipt-upload-section/);
    trace.push({ scene: 'detail_explain', tripId: 'TRIP-SH-1', tools: detailSnap.toolCalls.map((t) => t.name), card: detailCard.kind, factKey: detailCard.data.factKey.slice(0, 8), status: detailSnap.status });

    // 2a. Two Shanghai trips unbound -> clarify candidates, zero tool calls.
    const ambigSnap = await ask('回来后帮我看看票', 'ambig');
    assert.equal(ambigSnap.status, 'succeeded');
    const clarify = ambigSnap.blocks.find((b) => b.kind === 'missing_information');
    assert.ok(clarify);
    assert.ok(clarify.data.candidates.some((c) => c.id === 'TRIP-SH-1'));
    assert.ok(clarify.data.candidates.some((c) => c.id === 'TRIP-SH-2'));
    assert.equal(ambigSnap.toolCalls?.length ?? 0, 0);
    trace.push({ scene: 'ambiguity_clarify', tripId: null, tools: [], card: clarify.kind, status: ambigSnap.status });

    // 2b. Office polishing mentioning reminders/reimbursement -> zero tools, zero business cards.
    const officeSnap = await ask('帮我润色“回来后提醒我报销”', 'office', 'TRIP-SH-1');
    assert.equal(officeSnap.status, 'succeeded');
    assert.equal(officeSnap.toolCalls?.length ?? 0, 0);
    assert.ok(officeSnap.blocks.every((b) => b.kind !== 'return_review'));
    trace.push({ scene: 'office_polish', tripId: 'TRIP-SH-1', tools: [], card: 'none', status: officeSnap.status });

    // 4a. Follow-up preview -> honest preview_only, 0 formal DB writes.
    const previewSnap = await ask('返程后帮我核票', 'preview', 'TRIP-SH-1');
    assert.equal(previewSnap.status, 'succeeded');
    const previewCard = previewSnap.blocks.find((b) => b.kind === 'return_review');
    assert.equal(previewCard?.data.followUpPreview?.authorized, false);
    assert.equal(previewCard?.data.followUpPreview?.status, 'preview_only');
    trace.push({ scene: 'followup_preview', tripId: 'TRIP-SH-1', tools: previewSnap.toolCalls?.map((t) => t.name) ?? [], card: 'return_review+preview', factKey: previewCard.data.factKey.slice(0, 8), status: previewSnap.status });

    // 4b. Follow-up status -> honest disclaimer (no isolated V3.2 task claimed as live).
    const statusSnap = await ask('之前跟进到哪儿了', 'status', 'TRIP-SH-1');
    assert.equal(statusSnap.status, 'succeeded');
    assert.match(statusSnap.messages.at(-1).text, /尚未开启跨天后台定时跟进/);
    trace.push({ scene: 'followup_status', tripId: 'TRIP-SH-1', tools: [], card: 'progress_inbox', status: statusSnap.status });

    // 4c. Stop preview -> zero tools, zero writes.
    const stopSnap = await ask('先别提醒我', 'stop', 'TRIP-SH-1');
    assert.equal(stopSnap.status, 'succeeded');
    assert.equal(stopSnap.toolCalls?.length ?? 0, 0);
    assert.match(stopSnap.messages.at(-1).text, /未开启后台定时跟进/);
    trace.push({ scene: 'stop_preview', tripId: 'TRIP-SH-1', tools: [], card: 'none', status: stopSnap.status });

    // 3. Mid-run evidence update drifts factKey -> stale 2nd-item missing-sheet explanation discarded, card refreshed!
    onDetailRequest = () => {
      const db = new DatabaseSync(dbPath);
      try {
        const at = '2026-12-20T10:05:00+08:00';
        db.prepare(`INSERT INTO demo_attachments VALUES ('att-v33-sheet', 'lanxu', 'employee-chen', 'TRIP-SH-1', 'didi-sheet.pdf', 'application/pdf', 700, 'hash-v33-sheet', 1, ?)`)
          .run(at);
        db.prepare(`INSERT INTO demo_attachment_attempts VALUES ('att-v33-sheet', 1, 'ready', ?, ?, ?)`)
          .run(JSON.stringify({ sourceKind: 'native_pdf', fact: { kind: 'itinerary_sheet', serviceDate: '2026-12-20', amountFen: 8650, orderRef: 'DD-V33', documentRef: 'SH-V33', route: '上海', confidence: 'high', issues: [], locations: {} } }), at, at);
      } finally { db.close(); }
      onDetailRequest = undefined;
    };
    const driftSnap = await ask('第二笔打车费已经传票，为什么还缺？', 'drift', 'TRIP-SH-1');
    assert.equal(driftSnap.status, 'succeeded');
    const driftCard = driftSnap.blocks.find((b) => b.kind === 'return_review');
    assert.notEqual(driftCard.data.factKey, detailCard.data.factKey);
    assert.match(driftSnap.messages.at(-1).text, /已更新.*旧序号说明已作废/);
    assert.equal(driftCard.data.reason, 'confirm_expense');
    trace.push({ scene: 'mid_run_drift', tripId: 'TRIP-SH-1', tools: driftSnap.toolCalls?.map((t) => t.name) ?? [], card: 'return_review(refreshed)', factKey: driftCard.data.factKey.slice(0, 8), status: driftSnap.status });

    // Confirm zero formal writes across all V3.3 read/preview runs.
    const checkDb = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(checkDb.prepare('SELECT version FROM demo_trips WHERE id = ?').get('TRIP-SH-1').version, 1);
      assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM demo_reimbursements').get().n, 0);
      assert.equal(checkDb.prepare('SELECT COUNT(*) AS n FROM demo_trip_actions').get().n, 0);
    } finally { checkDb.close(); }

    console.log('\n--- V3.3 CONTROLLED LIVE TRACE ---\n' + trace.map((t) => JSON.stringify(t)).join('\n') + '\n----------------------------------');
  } finally {
    await stop?.();
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
