import { Agent, type StreamFn } from '@earendil-works/pi-agent-core';
import { createAssistantMessageEventStream, normalizeContext, type AssistantMessage, type Model } from '@earendil-works/pi-ai';
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import type { TraceContextUsage } from '@travelflow/shared/ai';
import type { PolicySource } from '@travelflow/shared/policy';
import { TripProposalInput } from '@travelflow/shared/trip';
import { createToolGateway, type ToolAuditEvent, type ToolErrorCode } from '../tools/gateway.ts';
import { defaultAllowedCapabilities, type ToolContext } from '../tools/registry.ts';
import { createTripToolRegistry, type PolicySearchToolOutput, type TripProposeOutcome, type TripToolPort } from '../tools/trip-tools.ts';
import type { IssueDetailResult } from '@travelflow/shared/concierge';
import { recalculateTripChange, resolveTripChange, type CachedTripCalculation, type TripBaseline,
  type TripConstraints, type TripPolicyInput } from './calculate.ts';
import { buildModelHistoryMessages, estimateContextTokens, type CompactTripContext } from './context.ts';
import { observationSpanId, type Observation } from '../trace.ts';
import { parseTurnPlan, planTurn, turnTools, turnUnderstandingPrompt, type TurnPlan, type TurnQuick } from './turn.ts';

const compareTool = 'propose_trip_change';
function traceFields(value: unknown) {
  const fields: Record<string, string | number | boolean> = {};
  if (!value || typeof value !== 'object') return fields;
  for (const [key, item] of Object.entries(value)) {
    if (['cityTier','version','extendDays','budgetFen','hotelQuoteAFen','hotelQuoteBFen'].includes(key) && Number.isSafeInteger(item)) fields[key] = item as number;
    if (['serviceDate','checkOut','startDate','endDate','meetingDate','returnDate'].includes(key) && typeof item === 'string' && /^\d{4}-\d\d-\d\d$/.test(item)) fields[key] = item;
    if (['keepOriginalTicket','found'].includes(key) && typeof item === 'boolean') fields[key] = item;
    if (key === 'coverage' && ['supported','partial','conflicted','unsupported'].includes(item)) fields[key] = item;
    if (key === 'refs' && Array.isArray(item)) fields.candidateCount = item.length;
    if (key === 'scenarios' && Array.isArray(item)) {
      for (const [index, scenario] of item.slice(0, 2).entries()) {
        if (Number.isSafeInteger(scenario?.totalFen)) fields[index ? 'scenarioBFen' : 'scenarioAFen'] = scenario.totalFen;
      }
    }
  }
  return fields;
}
const skills = {
  change: { id: 'trip-change', version: '1', summary: '梳理延期、返程限制与方案差额',
    body: '涉及行程延期、改期或修改酒店报价试算时，只要用户已给出延期天数、新会议日期或新酒店报价（或上下文已有延期约束），请立即调用 propose_trip_change 生成方案 A/B 试算结果（未说明保留原机票时 keepOriginalTicket 传 false）；需要查询差标限额或规则依据时调用 search_policy；仅需要查看行程基线时调用 read_trip。禁止跳过工具直接口算或仅复述行程。' },
  consult: { id: 'trip-consult', version: '2', summary: '只读核对行程、费用、缺票、待办与制度依据',
    body: '用只读工具核对员工实际问到的业务事实：行程与预订用 read_trip，差标、制度与限额用 search_policy，核对具体第几笔费用为什么缺票时用 read_issue_detail。只回答能核实的内容；没有核实的金额、审批状态和条款不要编造。持续跟进请求只展示预览，不声称已开启后台任务。' },
  plain: { id: 'trip-plain', version: '1', summary: '直接回应问候、办公写作与范围外话题', tools: [],
    body: '当前没有业务查询任务。按员工正在做的事直接回应：问候就简短问候，办公写作就继续完成写作。不要索取行程信息，不要声称查过数据，也不要把对话拉回差旅模板。' },
} as const;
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
  | 'MODEL_OUTPUT_INVALID'
  | ToolErrorCode;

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

export type TripTools = TripToolPort;

type Recalculated = ReturnType<typeof recalculateTripChange>;
export type TripTrial = { kind: 'trial'; baseline: TripBaseline; constraints: TripConstraints; policy: TripPolicyInput;
  scenarios: [Recalculated, Recalculated]; assistantText?: string };
type Outcome = ({ kind: 'overview' | 'no_trip' | 'missing' | 'conflict'; constraints?: TripConstraints; assistantText?: string; policyResult?: PolicySearchToolOutput; policyRefs?: PolicySource[]; issueDetail?: IssueDetailResult }
  | { kind: 'unavailable'; errorCode?: TripErrorCode; assistantText?: string } | TripTrial);
type ToolObserver = (event: {
  toolCallId: string;
  name: string;
  status: 'running' | 'succeeded' | 'failed';
  errorCode?: ToolErrorCode;
  toolName?: string;
  toolVersion?: string;
  registryVersion?: string;
  durationMs?: number;
  resultSummary?: string;
}) => void;

const changeRequest = /延期|推迟|延后|改期|改到|改签|调整返程/;

const goalPrompt: Record<TurnPlan['goal'], string> = {
  greet: '员工在打招呼或寒暄，用一两句话直接回应，不要索取行程信息，也不要假装查过数据。',
  office: '员工在写办公材料，直接完成或继续这段写作，不要索取行程信息。',
  redirect: '这超出了差旅与办公助手的范围，简短说明你能协助什么，不要编造答案。',
  plan: '员工在规划行程，先确认目的地与日期等必要条件，再给出可执行的安排建议；不选未确认的行程，也不发起修改。',
  consult: '员工在询问已确认的业务事实，先回答能核实的内容，只追问阻塞下一步的条件。',
  trial: '员工要求试算或调整行程，先确认变更条件，再调用修改类工具给出方案预览。',
  clarify: '只针对当前缺口问一个最关键的问题，不要重复已经确认的信息。',
};

const fallbackReply: Record<TurnPlan['goal'], string> = {
  greet: '你好，我是差旅助手。可以帮你查行程、预算、审批进度，或核对差旅制度。',
  office: '已按你的要求起草，可以继续补充细节或调整措辞。',
  redirect: '我只能协助差旅与办公相关的事项，比如行程核对、费用预算、审批进度和制度查询。',
  plan: '可以帮你规划，先告诉我目的地和大概日期。',
  consult: '已按当前记录核对相关信息。',
  trial: '请先选择要调整的行程。',
  clarify: '请补充一下具体要核对的条件。',
};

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

export async function understandTripTurn(input: string, context: CompactTripContext, config: TripModelConfig,
  signal: AbortSignal, observation: { runId: string; revision: number; onCall: (call: Observation) => void },
  readOnly = false) {
  const validation = validateTripModelConfig(config);
  if (!validation.ok) throw new Error(validation.errorCode);
  const model = resolveLiveModel(config);
  const messages = buildModelHistoryMessages(context, model);
  let totalTokens = 0;
  let measuredRequests = 0;
  for (let attempt = 1; attempt <= 2; attempt++) {
    signal.throwIfAborted();
    const deadline = AbortSignal.timeout(15_000);
    const callSignal = AbortSignal.any([signal, deadline]);
    const call: Observation = {
      spanId: observationSpanId(observation.runId, observation.revision, attempt),
      parentSpanId: `${observation.runId}:rev:${observation.revision}`,
      attempt, stage: 'understanding', startAt: new Date().toISOString(),
      provider: model.provider, modelId: model.id, usageSource: 'unavailable',
    };
    observation.onCall(call);
    let statusCode: number | undefined;
    let assistant: AssistantMessage | undefined;
    let failure: TripErrorCode | undefined;
    try {
      const modelContext = normalizeContext({
        systemPrompt: turnUnderstandingPrompt + (attempt > 1 ? '\n上次格式错误。这次仅用指定字段（goal, reads, subject, missing 及可选 followUp）返回合法 JSON。' : ''),
        messages: [...messages, { role: 'user' as const, content: input, timestamp: Date.now() }],
        tools: [],
      });
      const stream = config.streamFn ? config.streamFn(model, modelContext, { signal: callSignal }) : streamSimple(model, modelContext, {
        apiKey: config.apiKey, fetch: config.fetch, temperature: 0, maxTokens: 512, maxRetries: 0,
        signal: callSignal, timeoutMs: 15_000,
        onResponse: ({ status }) => { statusCode = status; call.firstResponseAt ??= new Date().toISOString(); },
        ...(model.provider === 'deepseek' || model.provider === 'openai' ? {
          onPayload: (payload: unknown) => ({ ...(payload as object), response_format: { type: 'json_object' } }),
        } : {}),
      });
      for await (const event of await stream) {
        if (event.type === 'done') assistant = event.message;
        else if (event.type === 'error') assistant = event.error;
      }
      signal.throwIfAborted();
      if (deadline.aborted || assistant?.stopReason === 'aborted') failure = 'MODEL_TIMEOUT';
      else if (assistant?.stopReason === 'error') failure = classifyModelError(assistant.errorMessage, statusCode);
      else if (!assistant) failure = 'MODEL_STREAM_ABORTED';
    } catch (cause) {
      failure = classifyModelError(cause instanceof Error ? cause.message : undefined, statusCode, deadline.aborted);
    }
    const usage = assistant?.usage;
    const measured = Boolean(usage && usage.totalTokens > 0);
    if (usage && measured) { totalTokens += usage.totalTokens; measuredRequests++; }
    const plan = !failure && assistant?.stopReason === 'stop' && assistant.content.every((part) => part.type !== 'toolCall')
      ? parseTurnPlan(assistant.content.flatMap((part) => part.type === 'text' ? [part.text] : []).join(''), readOnly)
      : undefined;
    observation.onCall({
      ...call, endAt: new Date().toISOString(), status: signal.aborted ? 'interrupted' : plan ? 'succeeded' : 'failed',
      stopReason: assistant?.stopReason === 'pending' ? undefined : assistant?.stopReason,
      ...(plan ? { fields: { input: { historyMessages: context.recent.length }, output: { goal: plan.goal, subject: plan.subject } } } : {}),
      ...(failure ? { errorCode: failure } : !plan ? { errorCode: 'MODEL_OUTPUT_INVALID' } : {}),
      ...(usage && measured ? {
        usageSource: 'provider', inputTokens: usage.input, outputTokens: usage.output,
        totalTokens: usage.totalTokens, cacheReadTokens: usage.cacheRead, cacheWriteTokens: usage.cacheWrite,
      } : {}),
    });
    signal.throwIfAborted();
    if (failure) throw new Error(failure);
    if (plan) return { plan, attempts: attempt, usage: { totalTokens, measuredRequests, unmeasuredRequests: attempt - measuredRequests } };
  }
  throw new Error('MODEL_OUTPUT_INVALID');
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
  toolContext?: Partial<Omit<ToolContext, 'signal'>>;
  plan?: TurnPlan;
  quick?: TurnQuick;
  callsUsed?: number;
  verifiedFacts?: unknown;
  publicChoices?: readonly { key: string; meaning: string }[];
  /** 仅在不允许工具和业务事实的公开回复阶段触发。 */
  onPublicText?: (chunk: string) => boolean | void;
  /** 每次真实模型调用的开始、首个公开片段、结束与用量；Mock 模式不产生。 */
  onCall?: (observation: Observation) => void;
} = {}) {
  const liveConfig = options.modelConfig?.mode === 'live' ? options.modelConfig : undefined;
  const plan = options.plan ?? planTurn(input, { quick: options.quick });
  const plannedTools = turnTools(plan);
  const selected = plan.goal === 'trial' ? skills.change : plannedTools.length ? skills.consult : skills.plain;
  let outcome: Outcome = { kind: plan.goal === 'trial' ? 'unavailable' : 'overview' };
  let policyResult: PolicySearchToolOutput | undefined;
  let issueDetailResult: IssueDetailResult | undefined;
  const collectedPolicyRefs = new Map<string, PolicySource>();
  let turns = options.callsUsed ?? 0;

  const registry = createTripToolRegistry(port, {
    constraints: options.constraints,
    prior: options.prior,
    async onOutcome(nextOutcome: TripProposeOutcome) {
      if (nextOutcome.kind === 'trial') {
        outcome = nextOutcome;
        await options.trialReady?.(nextOutcome);
      } else {
        outcome = nextOutcome;
      }
    },
  });

  const auditedToolCalls = new Set<string>();
  const toolSpans = new Map<string, Observation>();
  const callRevision = options.toolContext?.revision ?? 1;
  const callRunId = options.toolContext?.runId ?? 'standalone-run';
  let toolSequence = 0;
  let callingSpan: string | undefined;
  const toolContext: ToolContext = {
    tenantId: options.toolContext?.tenantId ?? 'standalone',
    actorId: options.toolContext?.actorId ?? 'standalone',
    capabilities: options.toolContext?.capabilities ?? [...defaultAllowedCapabilities],
    runId: options.toolContext?.runId ?? 'standalone-run',
    sessionId: options.toolContext?.sessionId ?? 'standalone-session',
    branchId: options.toolContext?.branchId ?? 'standalone-branch',
    revision: options.toolContext?.revision ?? 1,
    ...(options.toolContext?.tripId ? { tripId: options.toolContext.tripId } : {}),
    ...(options.toolContext?.factKey ? { factKey: options.toolContext.factKey } : {}),
    ...(options.toolContext?.getCurrentRevision ? { getCurrentRevision: options.toolContext.getCurrentRevision } : {}),
    ...(options.toolContext?.getCurrentFactKey ? { getCurrentFactKey: options.toolContext.getCurrentFactKey } : {}),
    signal,
  };

  let consecutiveDedup = 0;
  const gateway = createToolGateway(registry, toolContext, (audit: ToolAuditEvent) => {
    auditedToolCalls.add(audit.toolCallId);
    if (audit.status === 'succeeded' && audit.toolName === 'receipt.issue_detail') {
      consecutiveDedup = audit.deduplicated ? consecutiveDedup + 1 : 0;
    }
    observe({
      toolCallId: audit.toolCallId,
      name: audit.modelToolName,
      status: audit.status,
      ...(audit.errorCode ? { errorCode: audit.errorCode } : {}),
      toolName: audit.toolName,
      toolVersion: audit.toolVersion,
      registryVersion: audit.registryVersion,
      ...(audit.durationMs !== undefined ? { durationMs: audit.durationMs } : {}),
      ...(audit.resultSummary ? { resultSummary: audit.resultSummary } : {}),
    });
    if (liveConfig && ['trip.read', 'policy.search', 'trip.propose_change', 'receipt.issue_detail'].includes(audit.toolName)) {
      if (audit.status === 'running') {
        const span: Observation = {
          spanId: `${callRunId}:tool:${callRevision}:${++toolSequence}`,
          parentSpanId: callingSpan ?? `${callRunId}:rev:${callRevision}`, attempt: 1,
          kind: audit.toolName === 'trip.propose_change' ? 'trip_calculation' : 'tool',
          toolCallId: audit.toolCallId, toolName: audit.toolName, toolVersion: audit.toolVersion, registryVersion: audit.registryVersion,
          startAt: new Date().toISOString(), usageSource: 'unavailable',
        };
        toolSpans.set(audit.toolCallId, span);
        options.onCall?.(span);
      } else {
        const span = toolSpans.get(audit.toolCallId);
        if (span) options.onCall?.({ ...span, endAt: new Date().toISOString(), status: audit.status, errorCode: audit.errorCode,
          deduplicated: audit.deduplicated, fields: { input: traceFields(audit.validatedInput), output: traceFields(audit.validatedOutput) } });
      }
    }
  });

  const skillTools = plannedTools.filter((name) => (
    name !== 'policy.search' || Boolean(port.searchPolicy)
  ) && (
    name !== 'receipt.issue_detail' || Boolean(port.readIssueDetail)
  ) && (plan.goal === 'trial' || name !== 'trip.propose_change'));
  const agentTools = skillTools.length
    ? gateway.toAgentTools(skillTools, (def, result) => {
      if (!result.ok) {
        if (def.name === 'trip.propose_change' || result.errorCode === 'TOOL_TIMEOUT' || result.errorCode === 'TOOL_FORBIDDEN'
          || result.errorCode === 'TOOL_STALE_REVISION' || result.errorCode === 'TOOL_CANCELLED' || result.errorCode === 'TOOL_OUTPUT_INVALID') {
          outcome = { kind: 'unavailable', errorCode: result.errorCode };
        }
        return { text: result.message, details: { errorCode: result.errorCode, retryable: result.retryable }, isError: true };
      }
      if (def.name === 'policy.search') {
        policyResult = result.data as PolicySearchToolOutput;
        for (const ref of policyResult.refs) {
          if (!collectedPolicyRefs.has(ref.anchorId)) collectedPolicyRefs.set(ref.anchorId, ref);
        }
      }
      if (def.name === 'receipt.issue_detail') {
        issueDetailResult = result.data as IssueDetailResult;
      }
      return {
        text: JSON.stringify(result.data),
        details: { tool: def.name, toolVersion: def.version, registryVersion: registry.version, deduplicated: result.deduplicated },
      };
    })
    : [];

  const context = options.context;
  const activeModel: Model<any> = liveConfig ? resolveLiveModel(liveConfig) : mockModel;
  const skillPrompt = [
    `${selected.id} ${selected.summary}`,
    selected.body,
    goalPrompt[plan.goal],
    ...(liveConfig ? ['金额、日期与制度合规均以工具返回为准，禁止自行估算金额；输出简明中文结论，不要捏造未返回的数值。'] : []),
  ].join('\n');
  const userMessage = (text: string) => ({ role: 'user' as const, content: [{ type: 'text' as const, text }], timestamp: Date.now() });
  const history = buildModelHistoryMessages(context, activeModel);
  const publicReply = Boolean(liveConfig && !agentTools.length && !plan.reads.length
    && ['greet', 'office', 'redirect', 'plan', 'clarify'].includes(plan.goal) && !options.verifiedFacts);
  const tokenEstimates = {
    skill: estimateContextTokens(skillPrompt),
    historyAfter: context?.recent.length ? estimateContextTokens(JSON.stringify(context.recent)) : 0,
    evidence: context?.facts.evidenceIds.length ? estimateContextTokens(JSON.stringify(context.facts.evidenceIds)) : 0,
    tools: agentTools.length
      ? estimateContextTokens(JSON.stringify(agentTools.map(({ name, description, parameters }) => ({ name, description, parameters }))))
      : 0,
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
  let pendingCall: Observation | undefined;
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
        pendingCall = {
          spanId: observationSpanId(callRunId, callRevision, turn),
          parentSpanId: `${callRunId}:rev:${callRevision}`,
          attempt: turn,
          startAt: new Date(requestStartedAt).toISOString(),
          stage: agentTools.length ? 'tools' : 'reply',
          provider: current.provider, modelId: current.id,
          usageSource: 'unavailable',
        };
        callingSpan = pendingCall.spanId;
        options.onCall?.(pendingCall);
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
            if (pendingCall) pendingCall.firstResponseAt ??= new Date().toISOString();
          },
        });
      }
    : undefined;

  const mockStreamFn: StreamFn = (current, _context, streamOptions) => {
    const turn = ++turns;
    const cancelled = signal.aborted || streamOptions?.signal?.aborted;
    const call = !cancelled && agentTools.some((item) => item.name === compareTool) && turn === 1;
    // 混合问题（费用 + 制度）在 Mock 下也走一次只读制度检索，保证与 Live 相同的工具路径。
    const policyCall = !cancelled && turn === 1 && !call && plan.reads.includes('policy')
      && agentTools.some((item) => item.name === 'search_policy');
    const issueIndexMatch = input.match(/第\s*([一二三四五六七八九十\d]+)\s*笔/);
    const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
    const issueIndexRaw = issueIndexMatch?.[1];
    const issueIndex = issueIndexRaw
      ? (/^\d+$/.test(issueIndexRaw) ? Number(issueIndexRaw) : Math.max(1, digits.indexOf(issueIndexRaw)))
      : 0;
    const issueCall = !cancelled && turn === 1 && !call && !policyCall && issueIndex > 0
      && agentTools.some((item) => item.name === 'read_issue_detail');
    const { hotelQuotes: _quotes, ...extracted } = options.constraints ?? (call ? mockTripConstraints(input) : null)
      ?? { keepOriginalTicket: false };
    const parsedParams = TripProposalInput.safeParse(extracted);
    const args = parsedParams.success ? parsedParams.data : { keepOriginalTicket: extracted.keepOriginalTicket };
    const reason = cancelled ? 'aborted' : (call || policyCall || issueCall) ? 'toolUse' : 'stop';
    const message: AssistantMessage = {
      role: 'assistant', api: current.api, provider: current.provider, model: current.id, timestamp: Date.now(),
      content: cancelled ? [] : call ? [{ type: 'toolCall', id: 'trip-change', name: compareTool, arguments: args }]
        : policyCall ? [{ type: 'toolCall', id: 'trip-policy', name: 'search_policy', arguments: { query: input.slice(0, 200) } }]
          : issueCall ? [{ type: 'toolCall', id: 'receipt-issue-detail', name: 'read_issue_detail', arguments: { index: Math.min(100, issueIndex) } }]
            : [{ type: 'text', text: fallbackReply[plan.goal] }],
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
      tools: agentTools,
      systemPrompt: [
        skillPrompt,
        ...(context && (plan.goal === 'trial' || plannedTools.length)
          ? [`服务端确认的业务上下文：${JSON.stringify(context.facts)}。历史对话仅供回顾。`]
          : []),
        ...(options.verifiedFacts ? [`本轮已核实的业务数据：${JSON.stringify(options.verifiedFacts)}。按员工问题解释这些记录。`] : []),
        ...(options.publicChoices?.length ? [
          `准备最终回答时，按用户关心的内容选择一个讲解重点，只返回对应代码。${options.publicChoices.map(({ key, meaning }) => key + ' 表示 ' + meaning).join('；')}。金额、状态及日期由服务端填入。必要时可先调用真实工具。`,
        ] : []),
      ].join('\n'),
    },
    toolExecution: 'sequential',
    finishTurn({ toolResults }) {
      if (turns >= 8 || consecutiveDedup >= 2 || (toolResults.some((result) => result.isError) && outcome.kind === 'unavailable')) {
        return { action: 'end' };
      }
    },
    streamFn: liveStreamFn ?? mockStreamFn,
  });

  let lastAssistant: AssistantMessage | undefined;
  let assistantText = '';
  const unsubscribe = agent.subscribe((event) => {
    if (event.type === 'tool_execution_start') {
      if (!agentTools.some((item) => item.name === event.toolName)) {
        observe({
          toolCallId: event.toolCallId,
          name: event.toolName,
          status: 'running',
          registryVersion: registry.version,
        });
      }
    } else if (event.type === 'tool_execution_end') {
      if (!auditedToolCalls.has(event.toolCallId)) {
        const known = agentTools.some((item) => item.name === event.toolName);
        observe({
          toolCallId: event.toolCallId,
          name: event.toolName,
          status: event.isError ? 'failed' : 'succeeded',
          ...(event.isError ? { errorCode: known ? 'TOOL_VALIDATION_FAILED' : 'TOOL_UNKNOWN' } : {}),
          registryVersion: registry.version,
        });
      }
    } else if (event.type === 'message_update') {
      const publicEvent = event.assistantMessageEvent;
      if (publicReply && publicEvent?.type === 'text_delta') {
        if (options.onPublicText?.(publicEvent.delta) && pendingCall && !pendingCall.firstPublicAt) {
          pendingCall.firstPublicAt = new Date().toISOString();
          options.onCall?.(pendingCall);
        }
      }
    } else if (event.type === 'message_end' && event.message.role === 'assistant') {
      lastAssistant = event.message;
      if (liveConfig && requestStartedAt > 0) {
        durationsMs.push(Math.max(0, Date.now() - requestStartedAt));
        requestStartedAt = 0;
      }
      const total = event.message.usage?.totalTokens;
      if (liveConfig && pendingCall) {
        const measured = typeof total === 'number' && Number.isSafeInteger(total) && total > 0;
        options.onCall?.({
          ...pendingCall,
          endAt: new Date().toISOString(),
          status: event.message.stopReason === 'error' ? 'failed' : event.message.stopReason === 'aborted' ? 'interrupted' : 'succeeded',
          ...(event.message.stopReason === 'error' ? { errorCode: classifyModelError(event.message.errorMessage, statusCodes.at(-1), Boolean(modelDeadline?.aborted)) } : {}),
          stopReason: event.message.stopReason === 'pending' ? undefined : event.message.stopReason,
          ...(measured ? {
            inputTokens: event.message.usage.input,
            outputTokens: event.message.usage.output,
            totalTokens: total,
            cacheReadTokens: event.message.usage.cacheRead,
            cacheWriteTokens: event.message.usage.cacheWrite,
          } : {}),
          usageSource: measured ? 'provider' : 'unavailable',
        });
        pendingCall = undefined;
      }
      if (liveConfig) {
        if (typeof total === 'number' && Number.isSafeInteger(total) && total > 0) {
          providerUsage.totalTokens += total;
          providerUsage.measuredRequests++;
        } else {
          providerUsage.unmeasuredRequests++;
        }
      }
      const text = event.message.content.some((block) => block.type === 'toolCall') ? ''
        : event.message.content.filter((block) => block.type === 'text').map((block) => block.text).join('').trim();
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
      } else if (lastAssistant?.stopReason === 'toolUse' && publicReply) {
        outcome = { kind: 'unavailable', errorCode: 'MODEL_OUTPUT_INVALID' };
      } else if (lastAssistant?.stopReason === 'stop' && outcome.kind === 'unavailable' && assistantText && plan.missing.includes('meeting_date')) {
        outcome = { kind: 'missing', assistantText };
      } else if (assistantText && outcome.kind !== 'unavailable') {
        outcome = { ...outcome, assistantText, ...(policyResult ? { policyResult } : {}),
          ...(issueDetailResult ? { issueDetail: issueDetailResult } : {}),
          ...(collectedPolicyRefs.size ? { policyRefs: [...collectedPolicyRefs.values()] } : {}) };
      }
    }
    if (!liveConfig && (policyResult || issueDetailResult || collectedPolicyRefs.size)) {
      outcome = { ...outcome, ...(policyResult ? { policyResult } : {}),
        ...(issueDetailResult ? { issueDetail: issueDetailResult } : {}),
        ...(collectedPolicyRefs.size ? { policyRefs: [...collectedPolicyRefs.values()] } : {}) };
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
      registryVersion: registry.version,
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
