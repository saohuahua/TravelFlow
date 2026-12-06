import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { Agent, type AgentTool } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, type AssistantMessage, type Model, type ToolCall } from '@earendil-works/pi-ai';

const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const model: Model<'mock'> = {
  id: 'travelflow-probe', name: 'TravelFlow Mock', api: 'mock', provider: 'fixture', baseUrl: '',
  reasoning: false, input: ['text'], cost, contextWindow: 1024, maxTokens: 64,
  samplingParams: { temperature: 0.2 },
};

function toolCall(id: string, code: string | Record<string, never>): ToolCall {
  return { type: 'toolCall', id, name: 'read_policy_fixture', arguments: { code } };
}

async function exercise(scenario: 'steer' | 'finish' | 'abort') {
  const toolResults: boolean[] = [];
  const contextHooks: string[] = [];
  const toolStarted = Promise.withResolvers<void>();
  const calls = scenario === 'steer'
    ? [toolCall('valid', 'hotel'), toolCall('invalid', {}), toolCall('failed', 'unavailable')]
    : [toolCall('valid', 'hotel')];
  let executions = 0;
  let requests = 0;
  let steerAfterTools = false;
  let temperature: number | undefined;
  let mockTokens = 0;
  let aborted = false;
  let toolInterrupted = false;
  const parameters = {
    type: 'object', required: ['code'], additionalProperties: false,
    properties: { code: { type: 'string' } },
  } as const;
  const tool: AgentTool<typeof parameters> = {
    name: 'read_policy_fixture', label: '读取制度样例', description: 'Read a fixed local fixture',
    parameters,
    async execute(_id, params, signal) {
      assert.ok(params && typeof params === 'object' && 'code' in params && typeof params.code === 'string');
      executions++;
      if (params.code === 'unavailable') throw new Error('Fixture unavailable');
      toolStarted.resolve();
      if (scenario === 'steer') {
        agent.steer({ role: 'user', content: 'Use corrected travel dates.', timestamp: Date.now() });
      }
      try {
        await delay(scenario === 'abort' ? 200 : 20, undefined, { signal });
      } catch (error) {
        toolInterrupted = signal?.aborted === true;
        throw error;
      }
      return { content: [{ type: 'text', text: 'Fixture cap: 50000 fen' }], details: { capFen: 50000 } };
    },
  };
  const agent = new Agent({
    initialState: { model, tools: [tool], systemPrompt: 'Use only the fixed read-only fixture.' },
    toolExecution: 'sequential',
    async transformContext(messages) { contextHooks.push('transform'); return messages; },
    convertToLlm(messages) {
      contextHooks.push('convert');
      return messages.filter((message) => ['system', 'user', 'assistant', 'toolResult'].includes(message.role));
    },
    finishTurn({ toolResults }) {
      if (scenario === 'finish') {
        assert.equal(toolResults.length, 1);
        return { action: 'end' };
      }
    },
    streamFn(selected, context, options) {
      const cancelled = options?.signal?.aborted === true;
      if (!cancelled) requests++;
      const samplingTemperature = (options?.samplingParams ?? selected.samplingParams)?.temperature;
      assert.ok(typeof samplingTemperature === 'number');
      temperature = samplingTemperature;
      if (requests === 2 && scenario === 'steer') {
        const roles = context.messages.map(({ role }) => role);
        steerAfterTools = roles.slice(-4).join(',') === 'toolResult,toolResult,toolResult,user';
      }
      assert.ok(requests <= 2);
      const stream = createAssistantMessageEventStream();
      const reason = cancelled ? 'aborted' : requests === 1 ? 'toolUse' : 'stop';
      const message: AssistantMessage = {
        role: 'assistant', api: selected.api, provider: selected.provider, model: selected.id,
        content: cancelled ? [] : requests === 1 ? calls : [{ type: 'text', text: 'Fixture complete' }],
        stopReason: reason, timestamp: Date.now(),
        usage: { input: 5, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 7, cost: { ...cost, total: 0 } },
      };
      if (reason === 'aborted') stream.push({ type: 'error', reason, error: message });
      else stream.push({ type: 'done', reason, message });
      return stream;
    },
  });
  const events: string[] = [];
  const unsubscribe = agent.subscribe((event) => {
    events.push(event.type);
    if (event.type === 'tool_execution_end') toolResults.push(event.isError);
    if (event.type === 'message_end' && event.message.role === 'assistant') mockTokens = event.message.usage.totalTokens;
  });
  try {
    const run = agent.prompt('Check the mock hotel policy.');
    if (scenario === 'abort') {
      await Promise.race([toolStarted.promise, run]);
      const signal = agent.signal;
      agent.abort();
      aborted = signal?.aborted === true;
    }
    await run;
    assert.equal(events[0], 'agent_start');
    assert.equal(events.at(-1), 'agent_end');
    assert.equal(executions, scenario === 'steer' ? 2 : 1);
    return { toolResults, steerAfterTools, requests, aborted, toolInterrupted, temperature, mockTokens, contextHooks };
  } finally {
    unsubscribe();
  }
}

export async function probePi() {
  const { toolResults, steerAfterTools, requests, temperature, mockTokens, contextHooks } = await exercise('steer');
  const finish = await exercise('finish');
  const abort = await exercise('abort');
  assert.equal(requests, 2);
  return {
    mode: 'mock', toolResults, steerAfterTools, finishTurnStops: finish.requests === 1,
    aborted: abort.aborted && abort.toolInterrupted && abort.requests === 1 && abort.toolResults[0] === true,
    temperature, mockTokens, contextHooks,
  };
}
