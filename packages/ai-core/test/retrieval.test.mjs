import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planQuestion, indexTokens, retrievePolicy } from '../src/policy/retrieval.ts';
import { createModelStudio, modelStudioIndex } from '../src/policy/model-studio.ts';

test('planner keeps bounded subquestions and recognizes two-character terms and service dates', () => {
  const plan = planQuestion('2025年12月31日 P5 深圳住宿、打车和餐补标准', '2026-12-06');
  assert.equal(plan.date, '2025-12-31');
  assert.equal(plan.cityTier, 1);
  assert.deepEqual(plan.categories.map(({ category }) => category), ['hotel', 'taxi', 'meal']);
  assert.equal(planQuestion('2026-02-30 深圳酒店多少钱').invalidDate, true);
  assert.equal(planQuestion('2025-12-31 和 2026-01-01').invalidDate, true);
  assert.equal(planQuestion('湖南住宿限额').cityTier, undefined);
  const terms = indexTokens('当天餐补和打车');
  assert.ok(terms.includes('餐补') && terms.includes('打车'));
});

test('retrieval drops out-of-scope candidates and returns partial evidence on degraded search', async () => {
  const chunk = (topic, keywords) => ({ source: { versionId: topic, anchorId: `${topic}:1`, applicableOn: '2026-12-06' },
    title: topic, text: topic, topics: [topic], keywords });
  const authorized = chunk('invoice', ['发票']);
  const restricted = chunk('budget', ['超预算']);
  const result = await retrievePolicy('发票和超预算', ['invoice', 'budget'], [authorized], {
    lexical: () => [restricted], vectors: async () => { throw new Error('MODEL_RATE_LIMIT'); }, rerank: async () => [],
  });
  assert.equal(result.degraded, true);
  assert.deepEqual(result.supported, [authorized]);
  assert.deepEqual(result.missing, ['budget']);
  assert.equal(result.stages.find(({ stage }) => stage === 'vector').errorCode, 'MODEL_RATE_LIMIT');
  assert.ok(result.stages.every(({ candidates }) => !(candidates ?? []).some((source) => source.anchorId === 'budget:1')));
});

test('Model Studio checks returned index order and retries a transient 429 at most once', async () => {
  const vector = (amount) => Array(modelStudioIndex.dimension).fill(amount);
  const usages = [];
  const config = { apiKey: 'fake-key', workspace: 'llm-test', onUsage: (usage) => usages.push(usage) };
  let calls = 0;
  const studio = createModelStudio(config, AbortSignal.timeout(5_000), async (url, init) => {
    calls++;
    assert.match(url, /^https:\/\/llm-test\.cn-beijing\.maas\.aliyuncs\.com\//);
    assert.equal(init.redirect, 'error');
    if (calls === 1) return new Response(null, { status: 429 });
    return Response.json({ output: { embeddings: [{ text_index: 1, embedding: vector(2) }, { text_index: 0, embedding: vector(1) }] }, usage: { total_tokens: 19 } });
  });
  assert.deepEqual((await studio.embed(['第一段', '第二段'])).map((item) => item[0]), [1, 2]);
  assert.equal(calls, 2);
  assert.deepEqual(usages, [{ stage: 'vector', totalTokens: 19 }]);
  const rejected = createModelStudio({ ...config, workspace: 'bad/site' }, AbortSignal.timeout(1_000), () => assert.fail('Unexpected provider call'));
  await assert.rejects(rejected.embed(['样例']), /MODEL_UNCONFIGURED/);
});
