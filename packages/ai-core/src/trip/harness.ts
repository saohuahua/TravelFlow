import { Agent, type AgentTool, type StreamFn } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, type AssistantMessage, type Model } from '@earendil-works/pi-ai';
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import type { TraceContextUsage } from '@travelflow/shared/ai';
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
const mockModel: Model<'mock'> = { id: 'travelflow-trip-mock', name: 'TravelFlow Trip Mock', api: 'mock', provider: 'fixture',
  baseUrl: '', reasoning: false, input: ['text'], cost, contextWindow: 1024, maxTokens: 64 };

export type TripModelConfig = {
  mode: 'mock' | 'live';
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  provider?: string;
  fetch?: typeof globalThis.fetch;
  streamFn?: StreamFn;
};

export type TripErrorCode =
  | 'MODEL_UNCONFIGURED'
  | 'MODEL_AUTH_FAILED'
  | 'MODEL_TIMEOUT'
  | 'MODEL_RATE_LIMIT'
  | 'MODEL_STREAM_ABORTED'
  | 'MODEL_UNAVAILABLE'
  | 'MODEL_OUTPUT_INVALID';

export type TripModelDiagnostics = {
  modelId: string;
  provider: string;
  requestCount: number;
  retryCount: number;
  statusCodes: number[];
  durationsMs: number[];
  tokenSource: 'provider' | 'unmeasured' | 'none';
  errorCode?: TripErrorCode;
};

export type TripConfigValidation =
  | { ok: true; modelId: string; provider: string; baseUrl: string }
  | { ok: false; errorCode: 'MODEL_UNCONFIGURED'; message: string };

export function validateTripModelConfig(config: TripModelConfig): TripConfigValidation {
  const provider = config.provider?.trim() || 'deepseek';
  const modelId = config.model?.trim() || '';
  const rawBaseUrl = config.baseUrl?.trim() || 'https://api.deepseek.com';
  if (config.mode === 'mock') {
    return { ok: true, modelId: modelId || mockModel.id, provider: 'fixture', baseUrl: '' };
  }
  if (!config.apiKey?.trim() && !config.streamFn) {
    return { ok: false, errorCode: 'MODEL_UNCONFIGURED', message: '未配置真实行程模型密钥（NUXT_TRIP_API_KEY）' };
  }
  if (config.model !== undefined && !modelId) {
    return { ok: false, errorCode: 'MODEL_UNCONFIGURED', message: '未配置行程模型标识（NUXT_TRIP_MODEL）' };
  }
  try {
    const parsed = new URL(rawBaseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, errorCode: 'MODEL_UNCONFIGURED', message: '行程模型服务地址（NUXT_TRIP_BASE_URL）协议无效' };
    }
  } catch {
    return { ok: false, errorCode: 'MODEL_UNCONFIGURED', message: '行程模型服务地址（NUXT_TRIP_BASE_URL）格式无效' };
  }
  return { ok: true, modelId: modelId || 'deepseek-flash', provider, baseUrl: rawBaseUrl.replace(/\/+$/, '') };
}

export interface TripTools {
  readTrip(signal: AbortSignal): TripBaseline | null | Promise<TripBaseline | null>;
  hotelPolicy(dates: readonly string[], signal: AbortSignal): TripPolicyInput | Promise<TripPolicyInput>;
}

type Recalculated = ReturnType<typeof recalculateTripChange>;
export type TripTrial = { kind: 'trial'; baseline: TripBaseline; constraints: TripConstraints; policy: TripPolicyInput;
  scenarios: [Recalculated, Recalculated]; assistantText?: string };
type Outcome = ({ kind: 'overview' | 'no_trip' | 'missing' | 'conflict'; assistantText?: string }
  | { kind: 'unavailable'; errorCode?: TripErrorCode; assistantText?: string } | TripTrial);
type ToolObserver = (event: { toolCallId: string; name: string; status: 'running' | 'succeeded' | 'failed' }) => void;

const changeRequest = /延期|推迟|延后|改期|改到|改签|调整返程/;

function resolveLiveModel(config: TripModelConfig): Model<'openai-completions'> {
  const provider = config.provider?.trim() || 'deepseek';
  const id = config.model?.trim() || 'deepseek-flash';
  const baseUrl = config.baseUrl?.trim();
  const deepseekTemplate = provider === 'deepseek'
    ? deepseekProvider().getModels().find((entry) => entry.id === 'deepseek-flash')
    : undefined;
  if (deepseekTemplate && id === 'deepseek-flash') {
    return { ...deepseekTemplate, ...(baseUrl ? { baseUrl } : {}) };
  }
  return {
    id,
    name: id,
    api: 'openai-completions',
    provider,
    baseUrl: baseUrl || 'https://api.deepseek.com',
    reasoning: false,
    input: ['text'],
    cost,
    contextWindow: 128_000,
    maxTokens: 4096,
    ...(provider === 'deepseek' ? {
      compat: {
        supportsStore: false,
        maxTokensField: 'max_tokens' as const,
        thinkingFormat: 'deepseek' as const,
        supportsStrictMode: true,
        supportsMidConvoSystemMessages: true,
      },
    } : {}),
  };
}

function classifyModelError(message?: string, statusCode?: number, timedOut = false): TripErrorCode {
  if (timedOut) return 'MODEL_TIMEOUT';
  if (statusCode === 401 || statusCode === 403 || /\b(?:401|403)\b|unauthorized|forbidden|invalid.?api.?key|authentication/i.test(message ?? '')) {
    return 'MODEL_AUTH_FAILED';
  }
  if (statusCode === 429 || /\b429\b|rate.?limit|too many requests/i.test(message ?? '')) {
    return 'MODEL_RATE_LIMIT';
  }
  if (/timeout|timed out|etimedout/i.test(message ?? '')) {
    return 'MODEL_TIMEOUT';
  }
  if (/stream ended without finish_reason|premature|econnreset|socket hang up|terminated|unexpected end|broken pipe|stream.*abort/i.test(message ?? '')) {
    return 'MODEL_STREAM_ABORTED';
  }
  if (/json|schema|output/i.test(message ?? '')) {
    return 'MODEL_OUTPUT_INVALID';
  }
  return 'MODEL_UNAVAILABLE';
}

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
  modelConfig?: TripModelConfig;
} = {}) {
  const selected = options.constraints || changeRequest.test(input) ? skills[0] : skills[1];
  const parameters = { type: 'object', required: ['keepOriginalTicket'], additionalProperties: false, properties: {
    extendDays: { type: 'integer', minimum: 1, maximum: 366 }, meetingDate: { type: 'string' }, keepOriginalTicket: { type: 'boolean' },
  } } as const;
  let outcome: Outcome = { kind: selected.id === 'trip-change' ? 'unavailable' : 'overview' };
  let turns = 0;
  const tool: AgentTool<typeof parameters> = {
    name: compareTool, label: '试算行程变更', description: 'Read the authorized trip and prepare projections without changing it.', parameters,
    prepareArguments(raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw as { extendDays?: number; meetingDate?: string; keepOriginalTicket: boolean };
      const cleaned = { ...(raw as Record<string, unknown>) };
      if (cleaned.extendDays === null) delete cleaned.extendDays;
      if (cleaned.meetingDate === null) delete cleaned.meetingDate;
      return cleaned as { extendDays?: number; meetingDate?: string; keepOriginalTicket: boolean };
    },
    async execute(_toolCallId, raw, toolSignal) {
      const parsed = TripProposalInput.safeParse(raw);
      if (!parsed.success && !options.constraints) {
        outcome = { kind: 'missing' };
        return { content: [{ type: 'text', text: '请确认延期天数或会议的新日期。' }], details: { kind: 'missing' } };
      }
      const deadline = AbortSignal.any([signal, ...(toolSignal ? [toolSignal] : []), AbortSignal.timeout(2_000)]);
      const baseline = await readBounded(deadline, () => port.readTrip(deadline));
      if (!baseline) { outcome = { kind: 'no_trip' }; return { content: [{ type: 'text', text: '无可试算行程。' }], details: { kind: 'no_trip' } }; }
      const baseParsed = parsed.success ? parsed.data : { keepOriginalTicket: false };
      const constraints: TripConstraints = {
        ...baseParsed,
        ...(options.constraints?.extendDays !== undefined ? { extendDays: options.constraints.extendDays, meetingDate: undefined } : {}),
        ...(options.constraints?.meetingDate !== undefined ? { meetingDate: options.constraints.meetingDate, extendDays: undefined } : {}),
        ...(options.constraints?.keepOriginalTicket !== undefined ? { keepOriginalTicket: options.constraints.keepOriginalTicket } : {}),
        ...(options.constraints?.hotelQuotes ? { hotelQuotes: options.constraints.hotelQuotes } : {}),
      };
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
      return {
        content: [{ type: 'text', text: JSON.stringify({
          status: 'trial',
          returnDate: change.schedule.returnDate,
          meetingDate: change.schedule.meetingDate,
          extraNights: change.schedule.extraNights.length,
          scenarios: [
            { label: '方案 A（标准酒店）', totalFen: first.result.nodes.budget.totalFen, excessFen: first.result.nodes.budget.excessFen },
            { label: '方案 B（协议酒店）', totalFen: second.result.nodes.budget.totalFen, excessFen: second.result.nodes.budget.excessFen },
          ],
        }) }],
        details: { kind: 'trial' },
      };
    },
  };

  const enabled = selected.tools.some((name: string) => name === compareTool);
  const context = options.context;
  const liveConfig = options.modelConfig?.mode === 'live' ? options.modelConfig : undefined;
  const activeModel: Model<any> = liveConfig ? resolveLiveModel(liveConfig) : mockModel;
  const skillPrompt = [
    ...skills.map((entry) => `${entry.id} ${entry.summary}`),
    selected.body,
    ...(liveConfig ? ['金额、日期与制度合规均以工具返回为准，禁止自行估算金额；输出简明中文结论，不要捏造未返回的数值。'] : []),
  ].join('\n');
  const userMessage = (text: string) => ({ role: 'user' as const, content: [{ type: 'text' as const, text }], timestamp: Date.now() });
  const history = context?.recent.length ? [userMessage(
    `历史对话（省略 ${context.earlierMessages} 条消息，只供参考）：${JSON.stringify(context.recent)}`)] : [];
  const tokenEstimates = {
    skill: estimateContextTokens(skillPrompt),
    historyAfter: estimateContextTokens(history[0]?.content[0]?.text ?? ''),
    evidence: context?.facts.evidenceIds.length ? estimateContextTokens(JSON.stringify(context.facts.evidenceIds)) : 0,
    tools: enabled ? estimateContextTokens(JSON.stringify({ name: tool.name, description: tool.description, parameters: tool.parameters })) : 0,
  };
  const providerUsage: TraceContextUsage = { provider: activeModel.provider, totalTokens: 0, measuredRequests: 0, unmeasuredRequests: 0 };
  const statusCodes: number[] = [];
  const durationsMs: number[] = [];
  let requestStartedAt = 0;

  if (liveConfig) {
    const validation = validateTripModelConfig(liveConfig);
    if (!validation.ok) {
      return {
        outcome: { kind: 'unavailable', errorCode: validation.errorCode } as Outcome,
        skill: { id: selected.id, version: selected.version },
        model: activeModel.id,
        mode: 'live' as const,
        providerUsage: { ...providerUsage, unmeasuredRequests: 1 },
        tokenEstimates,
        diagnostics: {
          modelId: activeModel.id,
          provider: activeModel.provider,
          requestCount: 0,
          retryCount: 0,
          statusCodes: [],
          durationsMs: [],
          tokenSource: 'none' as const,
          errorCode: validation.errorCode,
        } satisfies TripModelDiagnostics,
      };
    }
  }

  let modelDeadline: AbortSignal | undefined;
  const liveStreamFn: StreamFn | undefined = liveConfig
    ? (current, transcriptContext, streamOptions) => {
        const turn = ++turns;
        requestStartedAt = Date.now();
        const cancelled = signal.aborted || streamOptions?.signal?.aborted;
        if (cancelled || turn > 8) {
          const stream = createAssistantMessageEventStream();
          const reason = cancelled ? 'aborted' : 'error';
          const message: AssistantMessage = {
            role: 'assistant', api: current.api, provider: current.provider, model: current.id, timestamp: Date.now(),
            content: [], stopReason: reason, ...(reason === 'error' ? { errorMessage: 'Max model turns exceeded' } : {}),
            usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { ...cost, total: 0 } },
          };
          stream.push({ type: 'error', reason, error: message });
          return stream;
        }
        if (liveConfig.streamFn) return liveConfig.streamFn(current, transcriptContext, streamOptions);
        modelDeadline = AbortSignal.timeout(15_000);
        const callSignal = AbortSignal.any([signal, ...(streamOptions?.signal ? [streamOptions.signal] : []), modelDeadline]);
        return streamSimple(current as Model<'openai-completions'>, transcriptContext, {
          ...streamOptions,
          apiKey: liveConfig.apiKey,
          fetch: liveConfig.fetch,
          temperature: 0.2,
          maxTokens: 1024,
          maxRetries: 1,
          timeoutMs: 15_000,
          signal: callSignal,
          onResponse: ({ status }) => {
            statusCodes.push(status);
          },
        });
      }
    : undefined;

  const mockStreamFn: StreamFn = (current, _context, streamOptions) => {
    const turn = ++turns;
    const cancelled = signal.aborted || streamOptions?.signal?.aborted;
    const call = !cancelled && enabled && turn === 1;
    const { hotelQuotes: _quotes, ...extracted } = options.constraints ?? (call ? mockTripConstraints(input) : null)
      ?? { keepOriginalTicket: false };
    const parsedParams = TripProposalInput.safeParse(extracted);
    const args = parsedParams.success ? parsedParams.data : { keepOriginalTicket: extracted.keepOriginalTicket };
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
  };

  const agent = new Agent({
    initialState: {
      model: activeModel,
      thinkingLevel: 'off',
      tools: enabled ? [tool] : [],
      systemPrompt: [
        skillPrompt,
        ...(context ? [`服务端确认的业务上下文：${JSON.stringify(context.facts)}。历史对话仅供回顾。`] : []),
      ].join('\n'),
    },
    toolExecution: 'sequential',
    finishTurn({ toolResults }) {
      if (turns >= 8 || (toolResults.some((result) => result.isError) && outcome.kind === 'unavailable')) return { action: 'end' };
    },
    streamFn: liveStreamFn ?? mockStreamFn,
  });

  let lastAssistant: AssistantMessage | undefined;
  let assistantText = '';
  const unsubscribe = agent.subscribe((event) => {
    if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') {
      observe({ toolCallId: event.toolCallId, name: event.toolName,
        status: event.type === 'tool_execution_start' ? 'running' : event.isError ? 'failed' : 'succeeded' });
    } else if (event.type === 'message_end' && event.message.role === 'assistant') {
      lastAssistant = event.message;
      if (liveConfig && requestStartedAt > 0) {
        durationsMs.push(Math.max(0, Date.now() - requestStartedAt));
        requestStartedAt = 0;
      }
      const total = event.message.usage?.totalTokens;
      if (liveConfig) {
        if (typeof total === 'number' && Number.isSafeInteger(total) && total > 0) {
          providerUsage.totalTokens += total;
          providerUsage.measuredRequests++;
        } else {
          providerUsage.unmeasuredRequests++;
        }
      }
      const text = event.message.content.filter((block) => block.type === 'text').map((block) => block.text).join('').trim();
      if (text) assistantText = text;
    }
  });
  const abort = () => agent.abort();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const promptInput = options.constraints && liveConfig
      ? `${input}\n[已确认结构化约束：${JSON.stringify(options.constraints)}]`
      : input;
    await agent.prompt([...history, userMessage(promptInput)]);
    signal.throwIfAborted();
    if (liveConfig) {
      const lastStatus = statusCodes.at(-1);
      if (modelDeadline?.aborted || lastAssistant?.stopReason === 'aborted') {
        outcome = { kind: 'unavailable', errorCode: 'MODEL_TIMEOUT' };
      } else if (lastAssistant?.stopReason === 'error') {
        outcome = { kind: 'unavailable', errorCode: classifyModelError(lastAssistant.errorMessage, lastStatus, false) };
      } else if (lastAssistant?.stopReason === 'stop' && outcome.kind === 'unavailable' && assistantText) {
        outcome = { kind: 'missing', assistantText };
      } else if (assistantText && outcome.kind !== 'unavailable') {
        outcome = { ...outcome, assistantText };
      }
    }
    const retryCount = Math.max(0, statusCodes.length - durationsMs.length);
    const tokenSource: TripModelDiagnostics['tokenSource'] = !liveConfig
      ? 'none'
      : providerUsage.measuredRequests > 0
        ? 'provider'
        : 'unmeasured';
    const diagnostics: TripModelDiagnostics | undefined = liveConfig
      ? {
          modelId: activeModel.id,
          provider: activeModel.provider,
          requestCount: Math.max(turns, statusCodes.length),
          retryCount,
          statusCodes,
          durationsMs,
          tokenSource,
          ...(outcome.kind === 'unavailable' && outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
        }
      : undefined;
    return {
      outcome: outcome as Outcome,
      skill: { id: selected.id, version: selected.version },
      model: activeModel.id,
      mode: liveConfig ? ('live' as const) : ('mock' as const),
      providerUsage: liveConfig ? providerUsage : undefined,
      tokenEstimates,
      diagnostics,
    };
  } finally {
    signal.removeEventListener('abort', abort);
    unsubscribe();
  }
}
