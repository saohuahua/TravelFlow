import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateTripChange, invalidateTripResults, recalculateTripChange, resolveTripChange } from '../src/trip/calculate.ts';
import { runTripHarness, validateTripModelConfig } from '../src/trip/harness.ts';
import { buildModelHistoryMessages, compactTripContext } from '../src/trip/context.ts';

const baseline = {
  tripId: 'TRIP-001', version: 1, startDate: '2026-12-01', endDate: '2026-12-03', meetingDate: '2026-12-02',
  returnDate: '2026-12-03', transportFen: 120_000, hotelFen: 90_000, incidentalsFen: 40_000,
  changeFeeFen: 35_000, standardNightFen: 45_000, agreementNightFen: 28_000,
  extraIncidentalsDayFen: 2_500, budgetFen: 300_000, projectAvailableFen: 500_000,
};
const constraints = { extendDays: 2, keepOriginalTicket: false };
const policy = { snapshotId: 'policy-v3', hotelNights: ['2026-12-03', '2026-12-04'].map((date) => ({ date,
  capFen: 50_000, source: { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: date } })) };

test('A and B share the frozen V3 policy and recalculate only the quoted hotel difference', () => {
  const change = resolveTripChange(baseline, constraints);
  assert.deepEqual(change, { kind: 'ready', schedule: { meetingDate: '2026-12-04', returnDate: '2026-12-05',
    extensionDays: 2, extraNights: ['2026-12-03', '2026-12-04'] } });
  const first = calculateTripChange(baseline, change.schedule, 'standard', policy);
  const second = calculateTripChange(baseline, change.schedule, 'agreement', policy);
  assert.deepEqual(first.nodes.budget, { baselineFen: 250_000, totalFen: 380_000, deltaFen: 130_000,
    budgetFen: 300_000, excessFen: 80_000, projectAvailableFen: 500_000 });
  assert.deepEqual(second.nodes.budget, { ...first.nodes.budget, totalFen: 346_000, deltaFen: 96_000, excessFen: 46_000 });
  assert.deepEqual(first.lines.map(({ deltaFen }) => deltaFen), [35_000, 90_000, 5_000]);
  assert.deepEqual(second.lines.map(({ deltaFen }) => deltaFen), [35_000, 56_000, 5_000]);
  assert.equal(second.nodes.policy.status, 'within_limit');
});

test('keeping the original ticket clashes with the shifted date; invalid requests create no schedule', () => {
  assert.equal(resolveTripChange(baseline, { ...constraints, keepOriginalTicket: true }).kind, 'conflict');
  assert.equal(resolveTripChange(baseline, { extendDays: 0, keepOriginalTicket: false }).kind, 'missing');
  assert.equal(resolveTripChange(baseline, { extendDays: 1.5, keepOriginalTicket: false }).kind, 'missing');
  assert.equal(resolveTripChange(baseline, { meetingDate: '2026-02-30', keepOriginalTicket: false }).kind, 'missing');
});

test('policy gaps preserve the estimate without claiming compliance, and fixed nodes propagate invalidation', () => {
  const change = resolveTripChange(baseline, constraints);
  const result = calculateTripChange(baseline, change.schedule, 'standard', { ...policy, hotelNights: policy.hotelNights.slice(1) });
  assert.equal(result.nodes.policy.status, 'unverified');
  assert.equal(result.nodes.budget.totalFen, 380_000);
  assert.deepEqual(invalidateTripResults(['standardNightFen']), ['hotel', 'policy', 'budget']);
  assert.deepEqual(invalidateTripResults(['meetingDate']), ['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget']);
});

test('hotel-only steering recomputes three nodes and agrees with a full calculation', () => {
  const { schedule } = resolveTripChange(baseline, constraints);
  const old = recalculateTripChange(baseline, schedule, 'agreement', policy);
  const revised = recalculateTripChange(baseline, schedule, 'agreement', policy, 30000, old);
  assert.deepEqual(revised.recomputed, ['hotel', 'policy', 'budget']);
  assert.deepEqual(revised.result, recalculateTripChange(baseline, schedule, 'agreement', policy, 30000).result);
  assert.equal(revised.result.nodes.budget.totalFen, 350000);
  assert.strictEqual(revised.result.nodes.transport, old.result.nodes.transport);
  assert.strictEqual(revised.result.nodes.incidentals, old.result.nodes.incidentals);
  assert.deepEqual(recalculateTripChange(baseline, schedule, 'agreement', { ...policy, snapshotId: 'new' }, 30000, revised).recomputed,
    ['policy', 'budget']);
});

test('Pi loads only the change skill and calls the authorized read port before trial calculation', async () => {
  const events = [];
  const observed = await runTripHarness('会议延期两天，帮我试算', {
    readTrip: () => baseline,
    hotelPolicy: (dates) => {
      assert.deepEqual(dates, ['2026-12-03', '2026-12-04']);
      return policy;
    },
  }, AbortSignal.timeout(3_000), (event) => events.push(event));
  assert.equal(observed.skill.id, 'trip-change');
  assert.equal(observed.outcome.kind, 'trial');
  assert.equal(observed.outcome.scenarios[1].result.nodes.budget.totalFen, 346_000);
  assert.deepEqual(events.map(({ status }) => status), ['running', 'succeeded']);
  const general = await runTripHarness('你好', { readTrip: () => assert.fail('trip accessed'), hotelPolicy: () => assert.fail('policy accessed') },
    AbortSignal.timeout(3_000), () => assert.fail('tool invoked'));
  assert.equal(general.skill.id, 'trip-overview');
});

test('long travel history preserves authoritative facts while bounding the chat context', () => {
  const history = Array.from({ length: 32 }, (_, index) => [
    { role: 'user', text: `Turn ${index}: ${'untrusted; '.repeat(100)}` }, { role: 'assistant', text: 'Old suggestion' },
  ]).flat();
  const facts = { evidenceIds: ['evidence-unchanged'], constraints: { ...constraints, hotelQuotes: { B: 30000 } },
    confirmations: ['approval-confirmed'], policySnapshotId: 'snapshot-V3' };
  const compacted = compactTripContext(history, facts);
  assert.deepEqual(compacted.facts, facts);
  assert.equal(compacted.recent.length, 6);
  assert.match(compacted.recent[4].text, /Turn 31/);
  assert.ok(compacted.recent.every(({ text }) => text.length <= 140));
  assert.equal(compacted.earlierMessages, 58);
});

test('Pi respects a read refusal, conflicting dates and a timed-out tool', async () => {
  const noRead = () => assert.fail('policy accessed');
  const accessDenied = await runTripHarness('会议延期两天', { readTrip: () => null, hotelPolicy: noRead }, AbortSignal.timeout(3_000), () => {});
  assert.equal(accessDenied.outcome.kind, 'no_trip');
  const conflict = await runTripHarness('会议延期两天但保留原机票', { readTrip: () => baseline, hotelPolicy: noRead },
    AbortSignal.timeout(3_000), () => {});
  assert.equal(conflict.outcome.kind, 'conflict');
  const deadline = setTimeout(() => {}, 2300);
  try {
    const stalled = await runTripHarness('会议延期两天', { readTrip: () => new Promise(() => {}), hotelPolicy: noRead },
      AbortSignal.timeout(3_000), () => {});
    assert.equal(stalled.outcome.kind, 'unavailable');
  } finally { clearTimeout(deadline); }
});

function sseResponse(events) {
  const body = events.map((chunk) => `data: ${typeof chunk === 'string' ? chunk : JSON.stringify(chunk)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('Live text adapter disables DeepSeek thinking, executes tool call, and records provider usage', async () => {
  const unconfigured = await runTripHarness('会议延期两天', {
    readTrip: () => assert.fail('must not read without key'),
    hotelPolicy: () => assert.fail('must not read policy without key'),
  }, AbortSignal.timeout(3_000), () => {}, { modelConfig: { mode: 'live', apiKey: '' } });
  assert.deepEqual(unconfigured.outcome, { kind: 'unavailable', errorCode: 'MODEL_UNCONFIGURED' });

  const requests = [];
  const fetchStub = async (_url, init) => {
    const payload = JSON.parse(String(init.body));
    requests.push(payload);
    if (requests.length === 1) {
      return sseResponse([
        { id: 'c1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_1', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } }] }, finish_reason: null }] },
        { id: 'c1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 120, completion_tokens: 25, total_tokens: 145 } },
        '[DONE]',
      ]);
    }
    return sseResponse([
      { id: 'c2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '已核对延期两天方案：协议酒店合计 ¥3,460，超预算 ¥460。' }, finish_reason: null }] },
      { id: 'c2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 180, completion_tokens: 30, total_tokens: 210 } },
      '[DONE]',
    ]);
  };

  const live = await runTripHarness('会议延期两天，帮我试算', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    modelConfig: { mode: 'live', apiKey: 'test-key', model: 'deepseek-flash', provider: 'deepseek', fetch: fetchStub },
  });

  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0].thinking, { type: 'disabled' });
  assert.equal(live.mode, 'live');
  assert.equal(live.outcome.kind, 'trial');
  assert.equal(live.outcome.scenarios[1].result.nodes.budget.totalFen, 346_000);
  assert.match(live.outcome.assistantText ?? '', /¥3,460/);
  assert.deepEqual(live.providerUsage, { provider: 'deepseek', totalTokens: 355, measuredRequests: 2, unmeasuredRequests: 0 });

  let attempts = 0;
  const rateLimited = await runTripHarness('会议延期两天', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    modelConfig: {
      mode: 'live',
      apiKey: 'test-key',
      fetch: async () => {
        attempts++;
        return new Response(JSON.stringify({ error: { message: '429 rate limit' } }), {
          status: 429, headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
        });
      },
    },
  });
  assert.deepEqual(rateLimited.outcome, { kind: 'unavailable', errorCode: 'MODEL_RATE_LIMIT' });
  assert.equal(attempts, 2);
});

test('Live text adapter distinguishes 401 auth failure, premature stream abort, strict-mode nulls, and 429 recovery', async () => {
  assert.equal(validateTripModelConfig({ mode: 'live', apiKey: '' }).ok, false);
  assert.equal(validateTripModelConfig({ mode: 'live', apiKey: 'k', baseUrl: 'not-a-url' }).ok, false);
  assert.equal(validateTripModelConfig({ mode: 'live', apiKey: 'k', baseUrl: 'https://api.deepseek.com' }).ok, true);

  // 1. 401 auth failure must not retry and must classify as MODEL_AUTH_FAILED
  let authAttempts = 0;
  const unauthorized = await runTripHarness('会议延期两天', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    modelConfig: {
      mode: 'live',
      apiKey: 'secret-key-xyz',
      fetch: async () => {
        authAttempts++;
        return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
          status: 401, headers: { 'content-type': 'application/json' },
        });
      },
    },
  });
  assert.equal(authAttempts, 1);
  assert.deepEqual(unauthorized.outcome, { kind: 'unavailable', errorCode: 'MODEL_AUTH_FAILED' });
  assert.deepEqual(unauthorized.diagnostics?.statusCodes, [401]);
  assert.doesNotMatch(JSON.stringify(unauthorized), /secret-key-xyz/);

  // 2. Premature SSE stream drop (no finish_reason) must classify as MODEL_STREAM_ABORTED
  const streamAborted = await runTripHarness('会议延期两天', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    modelConfig: {
      mode: 'live',
      apiKey: 'secret-key-xyz',
      fetch: async () => sseResponse([
        { id: 'c1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '正在核对' }, finish_reason: null }] },
      ]),
    },
  });
  assert.deepEqual(streamAborted.outcome, { kind: 'unavailable', errorCode: 'MODEL_STREAM_ABORTED' });

  // 3. 429 followed by 200 recovers on single retry, and handles strict-mode null optional fields
  let recoveryAttempts = 0;
  const recovered = await runTripHarness('会议延期两天，帮我试算', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    modelConfig: {
      mode: 'live',
      apiKey: 'secret-key-xyz',
      fetch: async () => {
        recoveryAttempts++;
        if (recoveryAttempts === 1) {
          return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
            status: 429, headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
          });
        }
        if (recoveryAttempts === 2) {
          return sseResponse([
            { id: 'r1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_strict', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"meetingDate":null,"keepOriginalTicket":false}' } }] }, finish_reason: null }] },
            { id: 'r1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 90, completion_tokens: 20, total_tokens: 110 } },
            '[DONE]',
          ]);
        }
        return sseResponse([
          { id: 'r2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '试算完成。' }, finish_reason: null }] },
          { id: 'r2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } },
          '[DONE]',
        ]);
      },
    },
  });
  assert.equal(recoveryAttempts, 3);
  assert.equal(recovered.outcome.kind, 'trial');
  assert.equal(recovered.diagnostics?.tokenSource, 'provider');
  assert.deepEqual(recovered.diagnostics?.statusCodes, [429, 200, 200]);

  // 4. Tool completes on turn 1, turn 2 drops stream -> must not publish incomplete trial
  let partialTurn = 0;
  const incompleteAfterTool = await runTripHarness('会议延期两天', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    modelConfig: {
      mode: 'live',
      apiKey: 'secret-key-xyz',
      fetch: async () => {
        partialTurn++;
        if (partialTurn === 1) {
          return sseResponse([
            { id: 'p1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_p1', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } }] }, finish_reason: null }] },
            { id: 'p1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 } },
            '[DONE]',
          ]);
        }
        return sseResponse([
          { id: 'p2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '半截内容' }, finish_reason: null }] },
        ]);
      },
    },
  });
  assert.deepEqual(incompleteAfterTool.outcome, { kind: 'unavailable', errorCode: 'MODEL_STREAM_ABORTED' });

  // 5. Token budget compaction preserves facts and buildModelHistoryMessages creates alternating turns
  const budgeted = compactTripContext(
    [
      { role: 'user', text: '第一轮：我要去深圳出差三天' },
      { role: 'assistant', text: '好的，已记录您的行程安排。' },
      { role: 'user', text: '第二轮：会议延期两天' },
      { role: 'assistant', text: '已试算 A=¥3,800，B=¥3,460。' },
    ],
    {
      evidenceIds: ['ev-1'],
      constraints: { extendDays: 2, keepOriginalTicket: false },
      confirmations: [],
      policySnapshotId: 'snap-v3',
      toolHistory: [{ toolCallId: 'tc-1', name: 'propose_trip_change', status: 'succeeded', revision: 1 }],
    },
    { maxMessages: 6, maxHistoryTokens: 45 },
  );
  assert.ok(budgeted.recent.length < 4 && budgeted.recent.length >= 1);
  assert.equal(budgeted.facts.policySnapshotId, 'snap-v3');
  assert.equal(budgeted.facts.toolHistory?.length, 1);
  const builtHistory = buildModelHistoryMessages(budgeted, { api: 'openai-completions', provider: 'deepseek', id: 'deepseek-flash' });
  assert.ok(builtHistory.length >= 2);
  assert.equal(builtHistory[0].role, 'user');

  // 6. Multi-turn hotel quote update inherits extendDays from prior and recomputes 3/6 nodes
  const priorTrial = recovered.outcome;
  assert.equal(priorTrial.kind, 'trial');
  let hotelTurn = 0;
  const hotelEdited = await runTripHarness('把 B 方案酒店改成 300 元/晚', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  }, AbortSignal.timeout(3_000), () => {}, {
    prior: { baseline, constraints: priorTrial.constraints, scenarios: priorTrial.scenarios },
    context: budgeted,
    modelConfig: {
      mode: 'live',
      apiKey: 'secret-key-xyz',
      fetch: async () => {
        hotelTurn++;
        if (hotelTurn === 1) {
          return sseResponse([
            { id: 'h1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'tc_h1', type: 'function', function: { name: 'propose_trip_change', arguments: '{"keepOriginalTicket":false,"hotelQuoteBFen":30000}' } }] }, finish_reason: null }] },
            { id: 'h1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 80, completion_tokens: 15, total_tokens: 95 } },
            '[DONE]',
          ]);
        }
        return sseResponse([
          { id: 'h2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '已将 B 方案调整为 ¥300/晚，合计 ¥3,500。' }, finish_reason: null }] },
          { id: 'h2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 15, total_tokens: 115 } },
          '[DONE]',
        ]);
      },
    },
  });
  assert.equal(hotelEdited.outcome.kind, 'trial');
  assert.equal(hotelEdited.outcome.scenarios[1].result.nodes.budget.totalFen, 350_000);
  assert.deepEqual(hotelEdited.outcome.scenarios[1].recomputed, ['hotel', 'policy', 'budget']);
});

test('single input changes match full recalculation for both hotels', () => {
  for (const hotel of ['agreement', 'standard']) {
    const { schedule } = resolveTripChange(baseline, constraints);
    const old = recalculateTripChange(baseline, schedule, hotel, policy);
    for (const field of Object.keys(baseline).filter(k => k.endsWith('Fen')).concat('date','policy')) {
      const base = field in baseline ? { ...baseline, [field]: baseline[field] + 100 } : baseline;
      const dates = field === 'date' ? resolveTripChange(base, { ...constraints, extendDays: 3 }).schedule : schedule;
      const rules = field === 'policy' ? { ...policy, snapshotId: 'next' } : policy;
      assert.deepEqual(recalculateTripChange(base, dates, hotel, rules, undefined, old).result,
        calculateTripChange(base, dates, hotel, rules), field);
    }
  }
});
