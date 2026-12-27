import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createToolRegistry, ToolRegistryError } from '../src/tools/registry.ts';
import { createToolGateway } from '../src/tools/gateway.ts';
import { createTripToolRegistry } from '../src/tools/trip-tools.ts';
import { runTripHarness } from '../src/trip/harness.ts';

const baseSchema = { type: 'object', additionalProperties: false, properties: { q: { type: 'string' } } };
const inputSchema = {
  parse(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Expected object');
    for (const key of Object.keys(v)) if (key !== 'q') throw new Error('Unexpected key');
    if (v.q !== undefined && typeof v.q !== 'string') throw new Error('Expected string');
    return v;
  },
};
const outputSchema = {
  parse(v) {
    if (!v || typeof v !== 'object' || typeof v.ok !== 'boolean') throw new Error('Invalid output');
    return v;
  },
};
const validDef = {
  name: 'trip.read',
  modelName: 'read_trip',
  version: '1.0.0',
  label: '读取行程',
  description: 'Read trip',
  parameters: baseSchema,
  input: inputSchema,
  output: outputSchema,
  capability: 'trip.read',
  effect: 'read',
  timeoutMs: 1000,
  execute: async () => ({ ok: true }),
};

test('ToolRegistry rejects duplicate names, missing schemas, unknown capabilities, and undeclared effects', () => {
  assert.throws(
    () => createToolRegistry({ tools: [validDef, { ...validDef }] }),
    (err) => err instanceof ToolRegistryError && err.code === 'TOOL_DUPLICATE',
  );
  assert.throws(
    () => createToolRegistry({ tools: [{ ...validDef, input: undefined }] }),
    (err) => err instanceof ToolRegistryError && err.code === 'TOOL_SCHEMA_INVALID',
  );
  assert.throws(
    () => createToolRegistry({ tools: [{ ...validDef, output: undefined }] }),
    (err) => err instanceof ToolRegistryError && err.code === 'TOOL_SCHEMA_INVALID',
  );
  assert.throws(
    () => createToolRegistry({ tools: [{ ...validDef, capability: 'trip.admin.delete' }] }),
    (err) => err instanceof ToolRegistryError && err.code === 'TOOL_CAPABILITY_UNKNOWN',
  );
  assert.throws(
    () => createToolRegistry({ tools: [{ ...validDef, effect: 'write' }] }),
    (err) => err instanceof ToolRegistryError && err.code === 'TOOL_EFFECT_INVALID',
  );
  assert.throws(
    () => createToolRegistry({ tools: [{ ...validDef, timeoutMs: 0 }] }),
    (err) => err instanceof ToolRegistryError && err.code === 'TOOL_CONFIG_INVALID',
  );

  const registry = createToolRegistry({ version: 'reg-v2', tools: [validDef] });
  const whitelist = registry.resolveModelWhitelist(['trip.read']);
  assert.equal(whitelist.length, 1);
  assert.equal(whitelist[0].modelName, 'read_trip');
  assert.equal('tenantId' in whitelist[0], false);
  assert.deepEqual(registry.resolveModelWhitelist(['policy.search']), []);
});

test('ToolGateway enforces capability, input/output schemas, stale revision, timeout, and deduplication', async () => {
  let executedCount = 0;
  let returnInvalidOutput = false;
  let stallMs = 0;
  let currentRevision = 1;

  const registry = createToolRegistry({
    version: 'reg-test-v1',
    tools: [
      {
        ...validDef,
        timeoutMs: 60,
        execute: async () => {
          executedCount++;
          if (stallMs > 0) await new Promise((r) => setTimeout(r, stallMs));
          if (returnInvalidOutput) return { bad: 'shape' };
          return { ok: true };
        },
      },
      {
        ...validDef,
        name: 'trip.propose_change',
        modelName: 'propose_trip_change',
        capability: 'trip.propose_change',
        effect: 'draft',
        timeoutMs: 500,
        execute: async () => {
          executedCount++;
          return { ok: true };
        },
      },
    ],
  });

  const events = [];
  const gateway = createToolGateway(registry, {
    tenantId: 'tenant-a',
    actorId: 'actor-1',
    capabilities: ['trip.read'],
    runId: 'run-1',
    sessionId: 'sess-1',
    branchId: 'branch-1',
    revision: 1,
    signal: AbortSignal.timeout(5_000),
    getCurrentRevision: () => currentRevision,
  }, (event) => events.push(event));

  // Unknown tool
  const unknown = await gateway.execute('tc-unknown', 'delete_all', { secret: 'raw-arg' });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.errorCode, 'TOOL_UNKNOWN');
  assert.doesNotMatch(JSON.stringify(events), /raw-arg/);

  // Missing capability
  const forbidden = await gateway.execute('tc-forbid', 'propose_trip_change', { q: 'x' });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.errorCode, 'TOOL_FORBIDDEN');
  assert.equal(executedCount, 0);

  // Invalid input
  const invalidIn = await gateway.execute('tc-bad-in', 'read_trip', { unexpected: 'secret-val' });
  assert.equal(invalidIn.ok, false);
  assert.equal(invalidIn.errorCode, 'TOOL_VALIDATION_FAILED');
  assert.doesNotMatch(JSON.stringify(events), /secret-val/);
  assert.equal(executedCount, 0);

  // Valid execution + deduplication on identical args
  const ok1 = await gateway.execute('tc-ok-1', 'read_trip', { q: 'hello' });
  const ok2 = await gateway.execute('tc-ok-2', 'read_trip', { q: 'hello' });
  assert.equal(ok1.ok, true);
  assert.equal(ok2.ok, true);
  assert.equal(ok1.deduplicated, false);
  assert.equal(ok2.deduplicated, true);
  assert.equal(executedCount, 1);

  // Output schema validation failure
  returnInvalidOutput = true;
  const badOut = await gateway.execute('tc-bad-out', 'read_trip', { q: 'bad-out' });
  assert.equal(badOut.ok, false);
  assert.equal(badOut.errorCode, 'TOOL_OUTPUT_INVALID');
  returnInvalidOutput = false;

  // Tool timeout
  stallMs = 200;
  const timedOut = await gateway.execute('tc-timeout', 'read_trip', { q: 'slow' });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.errorCode, 'TOOL_TIMEOUT');
  assert.equal(timedOut.retryable, true);
  stallMs = 0;

  // Stale revision discards late result
  const staleGateway = createToolGateway(registry, {
    tenantId: 'tenant-a',
    actorId: 'actor-1',
    capabilities: ['trip.read'],
    runId: 'run-2',
    sessionId: 'sess-1',
    branchId: 'branch-1',
    revision: 1,
    signal: AbortSignal.timeout(5_000),
    getCurrentRevision: () => currentRevision,
  }, (event) => events.push(event));
  currentRevision = 2;
  const stale = await staleGateway.execute('tc-stale', 'read_trip', { q: 'stale' });
  assert.equal(stale.ok, false);
  assert.equal(stale.errorCode, 'TOOL_STALE_REVISION');
  assert.equal(stale.discarded, true);

  // Verify every call produced paired running + terminal events with versions
  for (const id of ['tc-unknown', 'tc-forbid', 'tc-bad-in', 'tc-ok-1', 'tc-ok-2', 'tc-bad-out', 'tc-timeout', 'tc-stale']) {
    const pair = events.filter((e) => e.toolCallId === id);
    assert.equal(pair.length, 2, `Expected 2 events for ${id}`);
    assert.equal(pair[0].status, 'running');
    assert.notEqual(pair[1].status, 'running');
    assert.equal(pair[1].registryVersion, 'reg-test-v1');
  }
});

test('TripToolRegistry rejects cross-trip read and harness traces read_trip, search_policy, and propose_trip_change', async () => {
  const baseline = {
    tripId: 'TRIP-001', version: 1, startDate: '2026-12-01', endDate: '2026-12-03', meetingDate: '2026-12-02',
    returnDate: '2026-12-03', transportFen: 120_000, hotelFen: 90_000, incidentalsFen: 40_000,
    changeFeeFen: 35_000, standardNightFen: 45_000, agreementNightFen: 28_000,
    extraIncidentalsDayFen: 2_500, budgetFen: 300_000, projectAvailableFen: 500_000, cityTier: 1,
  };
  const policy = {
    snapshotId: 'policy-v3',
    hotelNights: ['2026-12-03', '2026-12-04'].map((date) => ({
      date, capFen: 50_000, source: { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: date },
    })),
  };

  const registry = createTripToolRegistry({
    readTrip: () => baseline,
    hotelPolicy: () => policy,
  });
  const gateway = createToolGateway(registry, {
    tenantId: 'lanxu',
    actorId: 'employee-chen',
    capabilities: ['trip.read', 'policy.search', 'trip.propose_change'],
    runId: 'r1',
    sessionId: 's1',
    branchId: 'b1',
    revision: 1,
    tripId: 'TRIP-001',
    signal: AbortSignal.timeout(3_000),
  }, () => {});
  const crossTrip = await gateway.execute('tc-cross', 'read_trip', { tripId: 'TRIP-OTHER' });
  assert.equal(crossTrip.ok, false);
  assert.equal(crossTrip.errorCode, 'TOOL_FORBIDDEN');

  let step = 0;
  const observed = [];
  const sse = (events) => new Response(
    events.map((c) => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join(''),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
  const result = await runTripHarness('会议延期两天，查政策并试算方案', {
    readTrip: () => baseline,
    hotelPolicy: () => policy,
    searchPolicy: () => ({
      snapshotId: 'policy-v3',
      coverage: 'supported',
      summary: '一线城市 P5 住宿限额 ¥500/晚',
      refs: [{ versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-03' }],
    }),
  }, AbortSignal.timeout(5_000), (e) => observed.push(e), {
    toolContext: { tenantId: 'lanxu', actorId: 'employee-chen', tripId: 'TRIP-001' },
    modelConfig: {
      mode: 'live',
      apiKey: 'test-key',
      fetch: async () => {
        step++;
        if (step === 1) {
          return sse([
            { id: 's1', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'read_trip', arguments: '{}' } }] }, finish_reason: null }] },
            { id: 's1', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 } },
            '[DONE]',
          ]);
        }
        if (step === 2) {
          return sse([
            { id: 's2', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'c2', type: 'function', function: { name: 'search_policy', arguments: '{"query":"深圳住宿限额","cityTier":1}' } }] }, finish_reason: null }] },
            { id: 's2', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 } },
            '[DONE]',
          ]);
        }
        if (step === 3) {
          return sse([
            { id: 's3', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'c3', type: 'function', function: { name: 'propose_trip_change', arguments: '{"extendDays":2,"keepOriginalTicket":false}' } }] }, finish_reason: null }] },
            { id: 's3', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 70, completion_tokens: 10, total_tokens: 80 } },
            '[DONE]',
          ]);
        }
        return sse([
          { id: 's4', model: 'deepseek-flash', choices: [{ index: 0, delta: { role: 'assistant', content: '已完成核对：方案 B 合计 ¥3,460。' }, finish_reason: null }] },
          { id: 's4', model: 'deepseek-flash', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 90, completion_tokens: 15, total_tokens: 105 } },
          '[DONE]',
        ]);
      },
    },
  });

  assert.equal(result.registryVersion, 'trip-tools-v1');
  assert.equal(result.outcome.kind, 'trial');
  assert.deepEqual(observed.map((e) => `${e.name}:${e.status}`), [
    'read_trip:running', 'read_trip:succeeded',
    'search_policy:running', 'search_policy:succeeded',
    'propose_trip_change:running', 'propose_trip_change:succeeded',
  ]);
  assert.ok(observed.every((e) => e.registryVersion === 'trip-tools-v1'));
});

test('ToolGateway isolates dedup cache across factKey changes and tenant/actor scopes', async () => {
  let reads = 0;
  let currentFact = 'fact-v1';
  const registry = createToolRegistry({
    version: 'reg-cache-v1',
    allowedCapabilities: ['receipt.issue_detail'],
    tools: [{
      name: 'receipt.issue_detail',
      modelName: 'read_issue_detail',
      version: '1.0.0',
      label: '查看明细',
      description: 'Read detail',
      parameters: baseSchema,
      input: inputSchema,
      output: { parse: (v) => v },
      capability: 'receipt.issue_detail',
      effect: 'read',
      timeoutMs: 1000,
      execute: async () => {
        reads++;
        return { ok: true, fact: currentFact, callNo: reads };
      },
    }],
  });

  const gw = createToolGateway(registry, {
    tenantId: 'lanxu',
    actorId: 'employee-chen',
    capabilities: ['receipt.issue_detail'],
    runId: 'run-c1',
    sessionId: 'sess-c1',
    branchId: 'branch-c1',
    revision: 1,
    tripId: 'T1',
    factKey: 'fact-v1',
    getCurrentFactKey: () => currentFact,
    signal: AbortSignal.timeout(3_000),
  }, () => {});

  const first = await gw.execute('c1', 'read_issue_detail', { q: '2' });
  const second = await gw.execute('c2', 'read_issue_detail', { q: '2' });
  assert.equal(first.ok && second.ok, true);
  assert.equal(first.deduplicated, false);
  assert.equal(second.deduplicated, true);
  assert.equal(reads, 1);

  // When underlying factKey drifts within the same revision, cached entry MUST NOT be reused.
  currentFact = 'fact-v2';
  const afterDrift = await gw.execute('c3', 'read_issue_detail', { q: '2' });
  assert.equal(afterDrift.ok, true);
  assert.equal(afterDrift.deduplicated, false);
  assert.equal(afterDrift.data.fact, 'fact-v2');
  assert.equal(reads, 2);
});
