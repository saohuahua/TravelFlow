import { Agent, type AgentTool } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai';
import { TripProposalInput } from '@travelflow/shared/trip';
import { calculateTripChange, resolveTripChange, type TripBaseline, type TripCalculation,
  type TripConstraints, type TripPolicyInput } from './calculate.ts';

const compareTool = 'propose_trip_change';
const skills = [
  { id: 'trip-change', version: '1', summary: '梳理延期、返程限制与方案差额', tools: [compareTool],
    body: '提取会议新日期或延期天数及保留机票要求。用只读工具试算。工具负责日期、费用和制度判断。条件不足时请澄清。' },
  { id: 'trip-overview', version: '1', summary: '引导员工说明希望核对的行程事项', tools: [],
    body: '请用户说明时间、地点或具体变更。' },
] as const;
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const model: Model<'mock'> = { id: 'travelflow-trip-mock', name: 'TravelFlow Trip Mock', api: 'mock', provider: 'fixture',
  baseUrl: '', reasoning: false, input: ['text'], cost, contextWindow: 1024, maxTokens: 64 };

export interface TripTools {
  readTrip(signal: AbortSignal): TripBaseline | null | Promise<TripBaseline | null>;
  hotelPolicy(dates: readonly string[], signal: AbortSignal): TripPolicyInput | Promise<TripPolicyInput>;
}

type Outcome = { kind: 'overview' | 'no_trip' | 'missing' | 'conflict' | 'unavailable' }
  | { kind: 'trial'; baseline: TripBaseline; constraints: TripConstraints; policy: TripPolicyInput; scenarios: [TripCalculation, TripCalculation] };
type ToolObserver = (event: { toolCallId: string; name: string; status: 'running' | 'succeeded' | 'failed' }) => void;

function mockArguments(input: string) {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  const count = input.match(/(?:延期|延后|推迟)\s*(\d{1,3}|[一二两三四五六七八九十])\s*[天日]/)?.[1];
  const date = input.match(/(20\d{2})[-年](\d{1,2})[-月](\d{1,2})/);
  const keepOriginalTicket = /保留.{0,6}(?:机票|返程票)|(?:机票|航班|返程票).{0,4}不动/.test(input)
    && !/(?:不用|无需|不要|不必)保留/.test(input);
  if (/(?:不要|不用|无需|不再|未)延期/.test(input)) return { keepOriginalTicket };
  if (date && !count) return { keepOriginalTicket, meetingDate: `${date[1]}-${date[2]!.padStart(2, '0')}-${date[3]!.padStart(2, '0')}` };
  if (!count || date) return { keepOriginalTicket };
  const extendDays = /^\d+$/.test(count) ? Number(count) : count === '两' ? 2 : digits.indexOf(count);
  return { keepOriginalTicket, extendDays };
}

async function readBounded<T>(signal: AbortSignal, operation: () => Promise<T> | T) {
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const cancel = () => aborted.reject(signal.reason);
  signal.addEventListener('abort', cancel, { once: true });
  try { return await Promise.race([Promise.resolve().then(operation), aborted.promise]); }
  finally { signal.removeEventListener('abort', cancel); }
}

export async function runTripHarness(input: string, port: TripTools, signal: AbortSignal, observe: ToolObserver) {
  const selected = /延期|推迟|延后|改期|改到|改签|调整返程/.test(input) ? skills[0] : skills[1];
  const parameters = { type: 'object', required: ['keepOriginalTicket'], additionalProperties: false, properties: {
    extendDays: { type: 'integer', minimum: 1, maximum: 366 }, meetingDate: { type: 'string' }, keepOriginalTicket: { type: 'boolean' },
  } } as const;
  let outcome: Outcome = { kind: selected.id === 'trip-change' ? 'unavailable' : 'overview' };
  let turns = 0;
  const tool: AgentTool<typeof parameters> = {
    name: compareTool, label: '试算行程变更', description: 'Read the authorized trip and prepare projections without changing it.', parameters,
    async execute(_toolCallId, raw, toolSignal) {
      const parsed = TripProposalInput.safeParse(raw);
      if (!parsed.success) {
        outcome = { kind: 'missing' };
        return { content: [{ type: 'text', text: '请确认延期天数或会议的新日期。' }], details: { kind: 'missing' } };
      }
      const deadline = AbortSignal.any([signal, ...(toolSignal ? [toolSignal] : []), AbortSignal.timeout(2_000)]);
      const baseline = await readBounded(deadline, () => port.readTrip(deadline));
      if (!baseline) { outcome = { kind: 'no_trip' }; return { content: [{ type: 'text', text: '无可试算行程。' }], details: { kind: 'no_trip' } }; }
      const change = resolveTripChange(baseline, parsed.data);
      if (change.kind !== 'ready') {
        outcome = { kind: change.kind };
        return { content: [{ type: 'text', text: change.kind === 'conflict' ? '返程日期与保留原机票的要求冲突。' : '变更日期尚待确认。' }], details: { kind: change.kind } };
      }
      const policy = await readBounded(deadline, () => port.hotelPolicy(change.schedule.extraNights, deadline));
      const first = calculateTripChange(baseline, change.schedule, 'standard', policy);
      const second = calculateTripChange(baseline, change.schedule, 'agreement', policy);
      outcome = { kind: 'trial', baseline, constraints: parsed.data, policy, scenarios: [first, second] };
      return { content: [{ type: 'text', text: '变更试算已生成。' }], details: { kind: 'trial' } };
    },
  };

  const enabled = selected.tools.some((name: string) => name === compareTool);
  const agent = new Agent({
    initialState: { model, tools: enabled ? [tool] : [], systemPrompt: `${skills.map((entry) => `${entry.id} ${entry.summary}`).join('\n')}\n${selected.body}` },
    toolExecution: 'sequential',
    finishTurn({ toolResults }) {
      if (turns >= 8 || (toolResults.some((result) => result.isError) && outcome.kind === 'unavailable')) return { action: 'end' };
    },
    streamFn(current, _context, options) {
      const turn = ++turns;
      const cancelled = signal.aborted || options?.signal?.aborted;
      const call = !cancelled && enabled && turn === 1;
      const extracted = call ? mockArguments(input) : { keepOriginalTicket: false };
      const parameters = TripProposalInput.safeParse(extracted);
      const args = parameters.success ? parameters.data : { keepOriginalTicket: extracted.keepOriginalTicket };
      const reason = cancelled ? 'aborted' : call ? 'toolUse' : 'stop';
      const message: AssistantMessage = {
        role: 'assistant', api: current.api, provider: current.provider, model: current.id, timestamp: Date.now(),
        content: cancelled ? [] : call ? [{ type: 'toolCall', id: 'trip-change', name: compareTool, arguments: args }]
          : [{ type: 'text', text: '行程核对结束。' }],
        stopReason: reason, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...cost, total: 0 } },
      };
      const stream = createAssistantMessageEventStream();
      if (reason === 'aborted') stream.push({ type: 'error', reason, error: message });
      else stream.push({ type: 'done', reason, message });
      return stream;
    },
  });
  const unsubscribe = agent.subscribe((event) => {
    if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
      observe({ toolCallId: event.toolCallId, name: event.toolName,
        status: event.type === 'tool_execution_start' ? 'running' : event.isError ? 'failed' : 'succeeded' });
    }
  });
  const abort = () => agent.abort();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    await agent.prompt(input);
    signal.throwIfAborted();
    return { outcome: outcome as Outcome, skill: { id: selected.id, version: selected.version }, model: model.id };
  } finally {
    signal.removeEventListener('abort', abort);
    unsubscribe();
  }
}
