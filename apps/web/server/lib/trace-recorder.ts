import type { DatabaseSync } from 'node:sqlite';
import type { Observation } from '@travelflow/ai-core/trace';
import type { TraceSpan } from '@travelflow/shared/ai';
import type { Scope } from './demo-identity.ts';

/**
 * 调用级观测的落库与回读。这里只接受白名单字段：
 * 不保存提示词、请求头、原始响应、工具参数或模型自由文本。
 */
const TERMINAL = new Set(['succeeded', 'failed', 'interrupted']);

function finite(value: unknown, max = 100_000_000): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : undefined;
}

function iso(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 40) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

function projection(observation: Observation) {
  const startAt = iso(observation.startAt);
  if (!startAt) throw new Error('TRACE_SPAN_START_INVALID');
  const endAt = iso(observation.endAt);
  return {
    startAt,
    endAt,
    firstPublicAt: iso(observation.firstPublicAt),
    firstResponseAt: iso(observation.firstResponseAt),
    modelId: identifier(observation.modelId),
    provider: identifier(observation.provider),
    stage: ['understanding', 'tools', 'reply', 'embedding', 'reranking', 'vision'].find((value) => value === observation.stage),
    stopReason: ['stop', 'length', 'toolUse', 'error', 'aborted', 'deferred'].find((value) => value === observation.stopReason),
    kind: observation.kind === 'tool' || observation.kind === 'trip_calculation' ? observation.kind : 'llm',
    toolCallId: identifier(observation.toolCallId),
    toolName: ['trip.read', 'policy.search', 'trip.propose_change'].find((name) => name === observation.toolName),
    toolVersion: identifier(observation.toolVersion),
    registryVersion: identifier(observation.registryVersion),
    errorCode: typeof observation.errorCode === 'string' && /^(MODEL|TOOL|VISION)_[A-Z_]{1,60}$/.test(observation.errorCode) ? observation.errorCode : undefined,
    deduplicated: typeof observation.deduplicated === 'boolean' ? observation.deduplicated : undefined,
    inputs: safeFields(observation.fields?.input),
    outputs: safeFields(observation.fields?.output),
    attempt: finite(observation.attempt, 100) ?? 1,
    usageSource: observation.usageSource === 'provider' || observation.usageSource === 'estimate' ? observation.usageSource : 'unavailable',
    inputTokens: finite(observation.inputTokens),
    outputTokens: finite(observation.outputTokens),
    totalTokens: finite(observation.totalTokens),
    cacheReadTokens: finite(observation.cacheReadTokens),
    cacheWriteTokens: finite(observation.cacheWriteTokens),
    parentSpanId: typeof observation.parentSpanId === 'string' && observation.parentSpanId.length <= 160 ? observation.parentSpanId : null,
  };
}

const fieldLabels: Record<string, string> = {
  cityTier: '城市等级', version: '业务版本', extendDays: '延长天数', budgetFen: '批准预算（分）',
  hotelQuoteAFen: '酒店 A 报价（分）', hotelQuoteBFen: '酒店 B 报价（分）', scenarioAFen: '方案 A（分）', scenarioBFen: '方案 B（分）',
  serviceDate: '服务日', checkOut: '离店日', startDate: '开始日期', endDate: '结束日期', meetingDate: '会议日',
  returnDate: '返程日', keepOriginalTicket: '保留原票', found: '找到记录', coverage: '证据覆盖',
  candidateCount: '证据条目', historyMessages: '历史消息数', goal: '任务意图', subject: '业务范围',
};
function safeFields(fields?: NonNullable<Observation['fields']>['input']): { label: string; value: string }[] | undefined {
  if (!fields) return;
  const observed = Object.entries(fields).flatMap(([field, item]) => {
    const label = fieldLabels[field];
    if (!label) return [];
    if (typeof item === 'number' && finite(item, 1_000_000_000_000) !== undefined) return [{ label, value: String(item) }];
    if (typeof item === 'boolean') return [{ label, value: item ? '是' : '否' }];
    if (typeof item !== 'string') return [];
    if (['goal','subject','coverage'].includes(field)) {
      if (['greet','office','redirect','plan','consult','trial','clarify','none','current','choose','mine','supported','partial','conflicted','unsupported'].includes(item))
        return [{ label, value: item }];
      return [];
    }
    return /^\d{4}-\d\d-\d\d$/.test(item) ? [{ label, value: item }] : [];
  });
  return observed.length ? observed : undefined;
}

function identifier(value: unknown) {
  return typeof value === 'string' && /^[\w./:-]{1,120}$/.test(value) && !/^sk[-_]/i.test(value) ? value : undefined;
}

export function recordTraceCall(
  db: DatabaseSync,
  scope: Scope,
  input: { runId: string; branchId: string; revision: number; resourceKind: 'travel' | 'policy' | 'receipt'; observation: Observation },
) {
  const safe = projection(input.observation);
  if (!input.observation.spanId || input.observation.spanId.length > 200) return;
  const existing = db.prepare(
    'SELECT status FROM demo_trace_calls WHERE tenant_id = ? AND trace_id = ? AND span_id = ?',
  ).get(scope.tenantId, input.runId, input.observation.spanId) as { status: string } | undefined;
  // 迟到的 running 观测不得覆盖已经落定的终态。
  if (existing && TERMINAL.has(existing.status) && !safe.endAt) return;
  const status = safe.endAt ? (input.observation.status === 'failed' || input.observation.status === 'interrupted'
    ? input.observation.status : 'succeeded') : 'running';
  const now = new Date().toISOString();
  const safeJson = JSON.stringify({
    ...safe,
    tenantId: scope.tenantId,
    resourceKind: input.resourceKind,
    resourceId: input.runId,
  });
  db.prepare(`
    INSERT INTO demo_trace_calls
      (tenant_id, trace_id, span_id, parent_span_id, resource_kind, resource_id, revision, attempt, start_at, end_at, status, safe_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, trace_id, span_id) DO UPDATE SET
      parent_span_id = excluded.parent_span_id,
      end_at = excluded.end_at,
      status = excluded.status,
      safe_json = excluded.safe_json,
      updated_at = excluded.updated_at
    WHERE demo_trace_calls.status = 'running'
  `).run(
    scope.tenantId, input.runId, input.observation.spanId, safe.parentSpanId,
    input.resourceKind, input.runId, input.revision, safe.attempt,
    safe.startAt, safe.endAt ?? null, status, safeJson, now,
  );
}

export function interruptOpenTraceCalls(db: DatabaseSync) {
  db.prepare(`
    UPDATE demo_trace_calls
       SET status = 'interrupted', updated_at = ?
     WHERE status = 'running'
  `).run(new Date().toISOString());
}

type TraceCallRow = {
  span_id: string; parent_span_id: string | null; attempt: number; revision: number; start_at: string; end_at: string | null;
  status: string; safe_json: string;
};

export function readTraceCalls(db: DatabaseSync, scope: Scope, runId: string): TraceSpan[] {
  const rows = db.prepare(`
    SELECT span_id, parent_span_id, attempt, revision, start_at, end_at, status, safe_json
      FROM demo_trace_calls
     WHERE tenant_id = ? AND resource_id = ?
     ORDER BY start_at ASC, attempt ASC
  `).all(scope.tenantId, runId) as TraceCallRow[];
  return rows.map((row) => {
    const safe = JSON.parse(row.safe_json) as Record<string, unknown>;
    const toolLabels = { 'trip.read': '读取已授权行程', 'policy.search': '查询差标', 'trip.propose_change': '计算方案 A/B' } as Record<string, string>;
    const kind = safe.kind === 'tool' || safe.kind === 'trip_calculation' ? safe.kind : 'llm';
    const summary = {
      ...(typeof safe.toolName === 'string' ? { actionLabel: toolLabels[safe.toolName] } : {}),
      ...(Array.isArray(safe.inputs) ? { inputs: safe.inputs as NonNullable<TraceSpan['summary']>['inputs'] } : {}),
      ...(Array.isArray(safe.outputs) ? { outputs: safe.outputs as NonNullable<TraceSpan['summary']>['outputs'] } : {}),
      ...(safe.deduplicated === true ? { note: '相同参数复用本轮已核验的工具结果' } : {}),
    };
    const span: TraceSpan = {
      spanId: row.span_id,
      ...(row.parent_span_id ? { parentSpanId: row.parent_span_id } : {}),
      runId,
      branchId: null,
      revision: row.revision,
      kind,
      status: row.status === 'running' ? 'running' : row.status === 'failed' ? 'failed' : row.status === 'interrupted' ? 'interrupted' : 'succeeded',
      startAt: row.start_at,
      ...(row.end_at ? { endAt: row.end_at } : {}),
      mode: 'live',
      attempt: finite(safe.attempt) ?? row.attempt,
      ...(typeof safe.firstPublicAt === 'string' ? { firstPublicAt: safe.firstPublicAt } : {}),
      ...(typeof safe.firstResponseAt === 'string' ? { firstResponseAt: safe.firstResponseAt } : {}),
      ...(typeof safe.provider === 'string' ? { provider: safe.provider } : {}),
      ...(typeof safe.modelId === 'string' ? { modelId: safe.modelId } : {}),
      ...(typeof safe.stage === 'string' ? { stage: safe.stage as TraceSpan['stage'] } : {}),
      ...(typeof safe.stopReason === 'string' ? { stopReason: safe.stopReason } : {}),
      usageSource: safe.usageSource === 'provider' || safe.usageSource === 'estimate' ? safe.usageSource : 'unavailable',
      ...(typeof safe.toolCallId === 'string' ? { toolCallId: safe.toolCallId } : {}),
      ...(typeof safe.toolVersion === 'string' ? { toolVersion: safe.toolVersion } : {}),
      ...(typeof safe.registryVersion === 'string' ? { registryVersion: safe.registryVersion } : {}),
      ...(typeof safe.errorCode === 'string' ? { errorCode: safe.errorCode } : {}),
      ...(Object.keys(summary).length ? { summary } : {}),
      ...(finite(safe.inputTokens) !== undefined ? { inputTokens: finite(safe.inputTokens) } : {}),
      ...(finite(safe.outputTokens) !== undefined ? { outputTokens: finite(safe.outputTokens) } : {}),
      ...(finite(safe.totalTokens) !== undefined ? { totalTokens: finite(safe.totalTokens) } : {}),
      ...(finite(safe.cacheReadTokens) !== undefined ? { cacheReadTokens: finite(safe.cacheReadTokens) } : {}),
      ...(finite(safe.cacheWriteTokens) !== undefined ? { cacheWriteTokens: finite(safe.cacheWriteTokens) } : {}),
      artifactRefs: [],
    };
    return span;
  });
}
