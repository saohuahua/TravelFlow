import { Agent, type AgentTool } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai';
import { TripProposalInput } from '@travelflow/shared/trip';
import { recalculateTripChange, resolveTripChange, type CachedTripCalculation, type TripBaseline,
  type TripConstraints, type TripPolicyInput } from './calculate.ts';
import { estimateContextTokens, type CompactTripContext } from './context.ts';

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

type Recalculated = ReturnType<typeof recalculateTripChange>;
export type TripTrial = { kind: 'trial'; baseline: TripBaseline; constraints: TripConstraints; policy: TripPolicyInput;
  scenarios: [Recalculated, Recalculated] };
type Outcome = { kind: 'overview' | 'no_trip' | 'missing' | 'conflict' | 'unavailable' } | TripTrial;
type ToolObserver = (event: { toolCallId: string; name: string; status: 'running' | 'succeeded' | 'failed' }) => void;

const changeRequest = /延期|推迟|延后|改期|改到|改签|调整返程/;

export function mockTripConstraints(input: string): TripConstraints | null {
  if (!changeRequest.test(input)) return null;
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

export async function runTripHarness(input: string, port: TripTools, signal: AbortSignal, observe: ToolObserver, options: {
  constraints?: TripConstraints;
  context?: CompactTripContext;
  prior?: { baseline: TripBaseline; constraints: TripConstraints; scenarios: readonly (CachedTripCalculation | undefined)[] };
  trialReady?: (trial: TripTrial) => void | Promise<void>;
} = {}) {
  const selected = options.constraints || changeRequest.test(input) ? skills[0] : skills[1];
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
      const constraints = { ...parsed.data, ...(options.constraints?.hotelQuotes ? { hotelQuotes: options.constraints.hotelQuotes } : {}) };
      const prior = options.prior;
      const previousSchedule = prior?.scenarios[0]?.result.nodes.schedule;
      const stableSchedule = previousSchedule && prior
        && baseline.tripId === prior.baseline.tripId && baseline.version === prior.baseline.version
        && baseline.startDate === prior.baseline.startDate && baseline.endDate === prior.baseline.endDate
        && baseline.meetingDate === prior.baseline.meetingDate && baseline.returnDate === prior.baseline.returnDate
        && constraints.extendDays === prior.constraints.extendDays && constraints.meetingDate === prior.constraints.meetingDate
        && constraints.keepOriginalTicket === prior.constraints.keepOriginalTicket;
      const change = stableSchedule ? { kind: 'ready' as const, schedule: previousSchedule } : resolveTripChange(baseline, constraints);
      if (change.kind !== 'ready') {
        outcome = { kind: change.kind };
        return { content: [{ type: 'text', text: change.kind === 'conflict' ? '返程日期与保留原机票的要求冲突。' : '变更日期尚待确认。' }], details: { kind: change.kind } };
      }
      const policy = await readBounded(deadline, () => port.hotelPolicy(change.schedule.extraNights, deadline));
      const first = recalculateTripChange(baseline, change.schedule, 'standard', policy, constraints.hotelQuotes?.A, prior?.scenarios[0]);
      const second = recalculateTripChange(baseline, change.schedule, 'agreement', policy, constraints.hotelQuotes?.B, prior?.scenarios[1]);
      outcome = { kind: 'trial', baseline, constraints, policy, scenarios: [first, second] };
      await options.trialReady?.(outcome);
      return { content: [{ type: 'text', text: '变更试算已生成。' }], details: { kind: 'trial' } };
    },
  };

  const enabled = selected.tools.some((name: string) => name === compareTool);
  const context = options.context;
  const skillPrompt = [...skills.map((entry) => `${entry.id} ${entry.summary}`), selected.body].join('\n');
  const agent = new Agent({
    initialState: { model, tools: enabled ? [tool] : [], systemPrompt: [
      skillPrompt,
      ...(context ? [`服务端确认的业务上下文：${JSON.stringify(context.facts)}。历史对话仅供回顾。`] : []),
    ].join('\n') },
    toolExecution: 'sequential',
    finishTurn({ toolResults }) {
      if (turns >= 8 || (toolResults.some((result) => result.isError) && outcome.kind === 'unavailable')) return { action: 'end' };
    },
    streamFn(current, _context, streamOptions) {
      const turn = ++turns;
      const cancelled = signal.aborted || streamOptions?.signal?.aborted;
      const call = !cancelled && enabled && turn === 1;
      const { hotelQuotes: _quotes, ...extracted } = options.constraints ?? (call ? mockTripConstraints(input) : null)
        ?? { keepOriginalTicket: false };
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
    const userMessage = (text: string) => ({ role: 'user' as const, content: [{ type: 'text' as const, text }], timestamp: Date.now() });
    const history = context?.recent.length ? [userMessage(
      `历史对话（省略 ${context.earlierMessages} 条消息，只供参考）：${JSON.stringify(context.recent)}`)] : [];
    await agent.prompt([...history, userMessage(input)]);
    signal.throwIfAborted();
    return { outcome: outcome as Outcome, skill: { id: selected.id, version: selected.version }, model: model.id,
      tokenEstimates: { skill: estimateContextTokens(skillPrompt), historyAfter: estimateContextTokens(history[0]?.content[0]?.text ?? ''),
        evidence: context?.facts.evidenceIds.length ? estimateContextTokens(JSON.stringify(context.facts.evidenceIds)) : 0,
        tools: enabled ? estimateContextTokens(JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters })) : 0 } };
  } finally {
    signal.removeEventListener('abort', abort);
    unsubscribe();
  }
}
