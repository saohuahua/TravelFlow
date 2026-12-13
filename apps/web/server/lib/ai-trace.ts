import { routeInput } from '@travelflow/shared/assistant';
import type { DatabaseSync } from 'node:sqlite';
import { AppEventSchema, type RunSnapshot } from '@travelflow/shared/protocol';
import type { TraceContext, TraceContextUsage, TraceDetail, TraceFilter, TraceRun, TraceSpan, TraceSpanSummary } from '@travelflow/shared/ai';
import type { Scope } from './demo-identity';
import { fail } from './demo-http';

type RunRow = { id: string; session_id: string; trip_id: string | null; kind: 'travel' | 'policy'; branch_id: string; revision: number; status: RunSnapshot['status'];
  mode: RunSnapshot['mode']; created_at: string; updated_at: string; coverage: TraceSpan['coverage'] };
type Attempt = { id: string; attempt: number; status: 'processing' | 'ready' | 'needs_review' | 'failed'; started_at: string;
  finished_at: string | null; mode: 'local' | 'mock' | 'live' | null; provider: string | null; fallback: string | null; error: string | null;
  fact_kind: string | null; fact_date: string | null; fact_amount_fen: number | null };

const runSql = `SELECT r.id, coalesce(s.root_session_id, s.id) AS session_id, s.trip_id, s.kind, r.branch_id, r.revision, r.status, r.created_at, r.updated_at, json_extract(r.snapshot_json, '$.mode') AS mode,
  (SELECT json_extract(block.value, '$.data.level') FROM json_each(r.snapshot_json, '$.blocks') AS block
    WHERE json_extract(block.value, '$.kind') = 'policy_evidence' LIMIT 1) AS coverage
  FROM demo_runs r JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id WHERE s.tenant_id = ?`;
const receiptSql = `SELECT a.id, x.attempt, x.status, x.started_at, x.finished_at, json_extract(x.result_json, '$.source.mode') AS mode,
  json_extract(x.result_json, '$.source.provider') AS provider, json_extract(x.result_json, '$.source.fallbackFrom') AS fallback,
  json_extract(x.result_json, '$.errorCode') AS error,
  json_extract(x.result_json, '$.fact.kind') AS fact_kind,
  json_extract(x.result_json, '$.fact.serviceDate') AS fact_date,
  json_extract(x.result_json, '$.fact.amountFen') AS fact_amount_fen
  FROM demo_attachments a JOIN demo_attachment_attempts x ON a.id = x.attachment_id WHERE a.tenant_id = ?`;
const knownErrors = new Set(['TRIP_RUN_FAILED', 'TRIP_BASE_CHANGED', 'POLICY_RUN_FAILED', 'SERVER_RESTART', 'RUN_DEADLINE_EXCEEDED',
  'MODEL_UNCONFIGURED', 'MODEL_AUTH_FAILED', 'MODEL_TIMEOUT', 'MODEL_UNAVAILABLE', 'MODEL_RATE_LIMIT', 'MODEL_STREAM_ABORTED', 'MODEL_OUTPUT_INVALID',
  'TOOL_UNKNOWN', 'TOOL_FORBIDDEN', 'TOOL_VALIDATION_FAILED', 'TOOL_TIMEOUT', 'TOOL_OUTPUT_INVALID', 'TOOL_STALE_REVISION', 'TOOL_EXECUTION_FAILED',
  'ATTACHMENT_UNAVAILABLE', 'RECEIPT_INTERRUPTED', 'PDF_IMAGE_PAGE', 'PDF_PAGE_LIMIT', 'PDF_TEXT_LIMIT', 'PDF_UNREADABLE',
  'VISION_MANUAL_REVIEW', 'VISION_NOT_CONFIGURED', 'VISION_OUTPUT_INVALID', 'VISION_RATE_LIMIT', 'VISION_TIMEOUT', 'VISION_UNAVAILABLE']);
const providers = new Set(['text', 'pdf', 'manual', 'storage', 'model-studio', 'deepseek']);
const safeError = (code?: string | null) => code ? knownErrors.has(code) ? code : 'OPERATION_FAILED' : undefined;
const safeRef = (value: string) => /^[a-z0-9][a-z0-9_.:-]{0,127}$/i.test(value);
const safeProvider = (provider: string | null) => provider && providers.has(provider) ? provider : undefined;

function asRun(row: RunRow): TraceRun {
  return { runId: row.id, branchId: row.branch_id, revision: row.revision, kind: row.kind, mode: row.mode, status: row.status,
    startAt: row.created_at, updatedAt: row.updated_at };
}

function receiptStatus(status: Attempt['status']): TraceRun['status'] {
  if (status === 'processing') return 'running';
  if (status === 'ready') return 'succeeded';
  return status;
}

function asReceipt(row: Attempt, first = row.started_at): TraceRun {
  return { runId: 'receipt-' + row.id, branchId: null, revision: row.attempt, kind: 'receipt', mode: row.mode ?? 'unknown',
    status: receiptStatus(row.status), startAt: first, updatedAt: row.finished_at ?? row.started_at };
}

export function traceList(db: DatabaseSync, scope: Scope, filter: TraceFilter) {
  const runs = db.prepare(`SELECT * FROM (${runSql}) WHERE (? IS NULL OR mode = ?) AND (? IS NULL OR status = ?)
    AND (? IS NULL OR kind = ?) ORDER BY updated_at DESC, id LIMIT 60`).all(scope.tenantId,
    filter.mode ?? null, filter.mode ?? null, filter.status ?? null, filter.status ?? null, filter.kind ?? null, filter.kind ?? null) as unknown as RunRow[];
  const receipts = db.prepare(`SELECT * FROM (${receiptSql} AND x.attempt = a.active_attempt)
    WHERE (? IS NULL OR coalesce(mode, 'unknown') = ?) AND (? IS NULL OR CASE status WHEN 'processing' THEN 'running'
      WHEN 'ready' THEN 'succeeded' ELSE status END = ?) ORDER BY coalesce(finished_at, started_at) DESC, id LIMIT 60`)
    .all(scope.tenantId, filter.mode ?? null, filter.mode ?? null, filter.status ?? null, filter.status ?? null) as unknown as Attempt[];
  return [...runs.map(asRun), ...(filter.kind && filter.kind !== 'receipt' ? [] : receipts.map((row) => asReceipt(row)))]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.runId.localeCompare(b.runId)).slice(0, 60);
}

function formatYuan(fen?: number | null) {
  if (typeof fen !== 'number' || !Number.isFinite(fen)) return null;
  return `¥${(fen / 100).toLocaleString('zh-CN', { minimumFractionDigits: fen % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
}

const receiptKindLabels: Record<string, string> = {
  flight_order: '机票订单',
  flight_itinerary: '机票行程单',
  hotel_invoice: '酒店发票',
  payment: '支付流水',
  taxi_receipt: '市内交通票据',
  meal_receipt: '餐饮票据',
};

const stageActionLabels: Record<string, string> = {
  filter: '适用范围预过滤',
  lexical: '词法关键词匹配',
  vector: '语义向量检索',
  fusion: '多路候选融合',
  rerank: '精排重排序',
  coverage: '证据覆盖度校验',
  retry: '检索缺口补检',
};

function readReceipt(db: DatabaseSync, scope: Scope, id: string): TraceDetail {
  const attempts = db.prepare(receiptSql + ' AND a.id = ? ORDER BY x.attempt')
    .all(scope.tenantId, id.slice('receipt-'.length)) as unknown as Attempt[];
  const latest = attempts.at(-1);
  if (!latest) fail(404, 'TRACE_NOT_FOUND', '未找到该运行');
  const run = asReceipt(latest, attempts[0]!.started_at);
  const spans = attempts.map((attempt): TraceSpan => {
    const factLabel = attempt.fact_kind ? (receiptKindLabels[attempt.fact_kind] ?? attempt.fact_kind) : '待识别票据';
    const amountText = formatYuan(attempt.fact_amount_fen);
    return {
      spanId: `${run.runId}:${attempt.attempt}`, runId: run.runId, branchId: null, revision: attempt.attempt,
      kind: 'receipt_extraction', status: receiptStatus(attempt.status), startAt: attempt.started_at,
      endAt: attempt.finished_at ?? undefined, errorCode: safeError(attempt.error), mode: attempt.mode ?? 'unknown',
      provider: safeProvider(attempt.provider), fallbackFrom: safeProvider(attempt.fallback), artifactRefs: [],
      summary: {
        actionLabel: `票据结构化提取（第 ${attempt.attempt} 次）`,
        inputs: [
          { label: '解析通道', value: `${attempt.mode ?? 'local'} / ${safeProvider(attempt.provider) ?? 'text'}` },
          { label: '识别类型', value: factLabel },
        ],
        outputs: [
          ...(attempt.fact_date ? [{ label: '发生日期', value: attempt.fact_date }] : []),
          ...(amountText ? [{ label: '提取金额', value: amountText }] : []),
          { label: '提取结论', value: attempt.error ? `异常（${safeError(attempt.error)}）` : receiptStatus(attempt.status) },
        ],
        rules: ['receipt-ledger:deterministic-audit'],
      },
    };
  });
  return { run, spans, contexts: [], workbenchSignInUrl: null };
}

export function traceDetail(db: DatabaseSync, scope: Scope, id: string): TraceDetail {
  if (id.startsWith('receipt-')) return readReceipt(db, scope, id);
  const row = db.prepare(runSql + ' AND r.id = ?').get(scope.tenantId, id) as RunRow | undefined;
  if (!row) fail(404, 'TRACE_NOT_FOUND', '未找到该运行');
  const run = asRun(row);
  const stored = db.prepare(`SELECT e.event_json FROM demo_trace_events e JOIN demo_runs r ON r.id = e.run_id
    JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id
    WHERE s.tenant_id = ? AND e.run_id = ? AND json_extract(e.event_json, '$.type') IN
      ('run.started', 'run.status', 'tool.status', 'retrieval.stage', 'revision.changed') ORDER BY e.seq`).all(scope.tenantId, id);
  const spans: TraceSpan[] = [];
  const question = db.prepare(`SELECT json_extract(r.snapshot_json, '$.messages[0].text') AS question
    FROM demo_runs r JOIN demo_sessions s ON s.id=r.session_id WHERE s.tenant_id=? AND r.id=?`).get(scope.tenantId, id);
  const intent = routeInput(String(question?.question ?? ''));
  const tools = new Map<string, TraceSpan>();
  let root: TraceSpan | undefined;
  let phaseAt = run.startAt;
  for (const record of stored) {
    const result = AppEventSchema.safeParse(JSON.parse(String(record.event_json)));
    if (!result.success) continue;
    const event = result.data;
    const base = { runId: id, branchId: row.branch_id, revision: event.revision, mode: row.mode, artifactRefs: [] };
    if (event.type === 'run.started' || event.type === 'revision.changed') {
      if (root && !root.endAt) { root.status = 'superseded'; root.endAt = event.at; }
      root = { ...base, spanId: `${id}:rev:${event.revision}`, kind: event.revision > 1 ? 'steering' : row.kind,
        status: 'running', startAt: event.at };
      phaseAt = event.at;
      spans.push(root);
    } else if (event.type === 'run.status') {
      if (root?.revision !== event.revision) continue;
      root.status = event.payload.status;
      root.errorCode = safeError(event.payload.errorCode);
      root.endAt = event.payload.status === 'running' ? undefined : event.at;
    } else if (event.type === 'tool.status') {
      const key = `${event.revision}:${event.payload.toolCallId}`;
      const tool = tools.get(key);
      const status = event.payload.status;
      const errorCode = safeError(event.payload.errorCode);
      if (tool && status !== 'running') {
        tool.endAt = event.at;
        tool.status = status;
        tool.errorCode = errorCode;
      } else if (!tool) {
        const entry: TraceSpan = { ...base, spanId: `${id}:${event.seq}`, parentSpanId: root?.spanId,
          kind: event.payload.name === 'propose_trip_change' ? 'trip_calculation' : 'tool', status, startAt: event.at,
          endAt: status === 'running' ? undefined : event.at, errorCode };
        spans.push(entry);
        tools.set(key, entry);
      }
    } else if (event.type === 'retrieval.stage') {
      const { payload } = event;
      const candidates = payload.candidates?.flatMap(({ versionId, anchorId }, index) =>
        safeRef(versionId) && safeRef(anchorId) ? [{ versionId, anchorId, rank: index + 1 }] : []) ?? [];
      spans.push({ ...base, spanId: `${id}:${event.seq}`, parentSpanId: root?.spanId, kind: payload.stage,
        status: payload.errorCode ? 'failed' : 'succeeded', startAt: payload.startedAt ?? phaseAt, endAt: event.at,
        errorCode: safeError(payload.errorCode), candidateCount: payload.count, candidates, artifactRefs: candidates, usage: payload.usage,
        coverage: payload.stage === 'coverage' && ['supported', 'partial', 'unsupported', 'conflicted'].includes(row.coverage ?? '')
          ? row.coverage : undefined });
      phaseAt = event.at;
    }
  }
  // A cancelled or superseded revision can end before its in-flight tool reports back.
  const parents = new Map(spans.map((span) => [span.spanId, span]));
  for (const span of tools.values()) {
    const parent = span.parentSpanId ? parents.get(span.parentSpanId) : undefined;
    if (span.status === 'running' && parent?.endAt) {
      span.status = ['interrupted', 'cancelled', 'superseded'].includes(parent.status) ? parent.status : 'interrupted';
      span.endAt = parent.endAt;
    }
  }
  const storedDetails = new Map<string, TraceSpanSummary>();
  for (const dRow of db.prepare('SELECT span_key, detail_json FROM demo_trace_span_details WHERE run_id = ?').all(id) as Array<{ span_key: string; detail_json: string }>) {
    try { storedDetails.set(dRow.span_key, JSON.parse(dRow.detail_json) as TraceSpanSummary); } catch { /* ignore malformed */ }
  }
  const tripInfo = row.trip_id
    ? (db.prepare('SELECT id, title, from_city, to_city, start_date, end_date, budget_fen FROM demo_trips WHERE tenant_id = ? AND id = ?')
      .get(scope.tenantId, row.trip_id) as { id: string; title: string; from_city: string; to_city: string; start_date: string; end_date: string; budget_fen: number } | undefined)
    : undefined;
  const draftByRev = new Map<number, { scenario: string; constraints: Record<string, unknown> }>();
  for (const dr of db.prepare('SELECT revision, scenario, draft_json FROM demo_trip_drafts WHERE run_id = ?').all(id) as Array<{ revision: number; scenario: string; draft_json: string }>) {
    try {
      const parsed = JSON.parse(dr.draft_json) as { constraints?: Record<string, unknown> };
      draftByRev.set(Number(dr.revision), { scenario: dr.scenario, constraints: parsed.constraints ?? {} });
    } catch { /* ignore */ }
  }
  const calcByRev = new Map<number, { title: string; evidenceIds: string[]; budget?: { totalFen?: number; deltaFen?: number; excessFen?: number }; hotel?: { totalFen?: number }; transport?: { totalFen?: number } }>();
  for (const cr of db.prepare('SELECT d.revision, c.calculation_json FROM demo_trip_calculations c JOIN demo_trip_drafts d ON d.id = c.draft_id WHERE c.run_id = ?').all(id) as Array<{ revision: number; calculation_json: string }>) {
    try {
      const parsed = JSON.parse(cr.calculation_json) as { title?: string; evidenceIds?: string[]; result?: { nodes?: { budget?: { totalFen?: number; deltaFen?: number; excessFen?: number }; hotel?: { totalFen?: number }; transport?: { totalFen?: number } } } };
      calcByRev.set(Number(cr.revision), {
        title: parsed.title ?? '变更试算',
        evidenceIds: Array.isArray(parsed.evidenceIds) ? parsed.evidenceIds.filter((e) => safeRef(e)) : [],
        budget: parsed.result?.nodes?.budget,
        hotel: parsed.result?.nodes?.hotel,
        transport: parsed.result?.nodes?.transport,
      });
    } catch { /* ignore */ }
  }

  for (const span of spans) {
    const preset = storedDetails.get(span.spanId)
      ?? storedDetails.get(`${span.revision}:${span.kind}`);
    if (preset) {
      span.summary = preset;
      continue;
    }
    const draft = draftByRev.get(span.revision);
    const calc = calcByRev.get(span.revision);
    if (span.kind in stageActionLabels) {
      const coverageMap: Record<string, string> = {
        supported: '全量支持', partial: '部分支持', conflicted: '规则冲突', unsupported: '未覆盖/拒答',
      };
      span.summary = {
        actionLabel: stageActionLabels[span.kind] ?? span.kind,
        inputs: [
          { label: '检索阶段', value: span.kind },
          { label: '路由', value: span.kind === 'steering' ? 'steering' : row.kind + ' / ' + intent },
        { label: '运行通道', value: span.mode },
        ],
        outputs: [
          { label: '候选数量', value: `${span.candidateCount ?? 0} 条` },
          ...(span.candidates?.[0] ? [{ label: '首选锚点', value: span.candidates[0].anchorId }] : []),
          ...(span.coverage ? [{ label: '覆盖判定', value: coverageMap[span.coverage] ?? span.coverage }] : []),
        ],
        rules: (span.candidates ?? []).slice(0, 4).map((c) => c.anchorId),
      };
    } else if (span.kind === 'trip_calculation' || span.kind === 'tool') {
      const inputs: Array<{ label: string; value: string }> = [];
      if (tripInfo) inputs.push({ label: '关联行程', value: `${tripInfo.id} (${tripInfo.from_city} → ${tripInfo.to_city})` });
      if (draft?.constraints.extendDays !== undefined) inputs.push({ label: '延长天数', value: `${String(draft.constraints.extendDays)} 天` });
      if (draft?.constraints.keepOriginalTicket !== undefined) inputs.push({ label: '保留原票', value: draft.constraints.keepOriginalTicket ? '是' : '否' });
      if (draft?.scenario) inputs.push({ label: '试算方案', value: `方案 ${draft.scenario}` });
      const outputs: Array<{ label: string; value: string }> = [];
      if (calc?.budget?.totalFen !== undefined) outputs.push({ label: '方案总费用', value: formatYuan(calc.budget.totalFen) ?? '-' });
      if (calc?.budget?.deltaFen !== undefined) outputs.push({ label: '较基准增减', value: formatYuan(calc.budget.deltaFen) ?? '-' });
      if (calc?.budget?.excessFen !== undefined) outputs.push({ label: '超出预算', value: formatYuan(calc.budget.excessFen) ?? '¥0' });
      span.summary = {
        actionLabel: span.kind === 'trip_calculation' ? '差旅依赖图重算（6 节点）' : '工具执行',
        inputs,
        outputs,
        rules: calc?.evidenceIds ?? [],
      };
    } else if (span.kind === 'travel' || span.kind === 'steering' || span.kind === 'policy') {
      const inputs: Array<{ label: string; value: string }> = [
        { label: '运行通道', value: `${span.mode} / 分支修订 R${span.revision}` },
      ];
      if (tripInfo) inputs.push({ label: '业务单据', value: `${tripInfo.id} · ${tripInfo.title}` });
      const outputs: Array<{ label: string; value: string }> = [
        { label: '阶段结果', value: span.status },
      ];
      if (calc?.budget?.totalFen !== undefined) outputs.push({ label: '最终测算总额', value: formatYuan(calc.budget.totalFen) ?? '-' });
      if (span.coverage) outputs.push({ label: '制度覆盖', value: span.coverage });
      span.summary = {
        actionLabel: span.kind === 'steering' ? `第 ${span.revision} 次条件修订重算` : span.kind === 'policy' ? '制度合规问答主流程' : '差旅变更分析主流程',
        inputs,
        outputs,
        rules: calc?.evidenceIds ?? [],
      };
    }
  }

  const rows = db.prepare(`SELECT c.revision, c.skill_tokens, c.history_before, c.history_after, c.evidence_tokens, c.tool_tokens, c.provider_json
    FROM demo_trace_context c JOIN demo_runs r ON r.id = c.run_id JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id
    WHERE s.tenant_id = ? AND c.run_id = ? ORDER BY c.revision`).all(scope.tenantId, id);
  const contexts: TraceContext[] = rows.map((entry) => ({ revision: Number(entry.revision),
    estimates: { skill: Number(entry.skill_tokens), historyBefore: Number(entry.history_before), historyAfter: Number(entry.history_after),
      evidence: Number(entry.evidence_tokens), tools: Number(entry.tool_tokens) },
    provider: entry.provider_json ? JSON.parse(String(entry.provider_json)) as TraceContextUsage : null }));
  const branch = row.kind === 'travel' ? new URLSearchParams({ session: row.session_id, branch: row.branch_id, run: id }) : null;
  // The destination resolves the branch against the employee's session after sign-in.
  const workbenchSignInUrl = branch ? '/auth?next=' + encodeURIComponent('/agent?' + branch.toString()) : null;
  const measurements = spans.filter((span) => span.usage !== undefined);
  for (const { revision, usage } of measurements) {
    if (!usage) continue;
    const context = contexts.find((entry) => entry.revision === revision);
    if (!context) { contexts.push({ revision, estimates: null, provider: { ...usage } }); continue; }
    if (!context.provider) { context.provider = { ...usage }; continue; }
    context.provider.totalTokens += usage.totalTokens;
    context.provider.measuredRequests += usage.measuredRequests;
    context.provider.unmeasuredRequests += usage.unmeasuredRequests;
  }
  return { run, spans, contexts, workbenchSignInUrl };
}

export function saveTraceContext(db: DatabaseSync, scope: Scope, runId: string, revision: number,
  usage: NonNullable<TraceContext['estimates']>, provider?: TraceContextUsage | null) {
  db.prepare(`INSERT INTO demo_trace_context
    SELECT r.id, r.revision, ?, ?, ?, ?, ?, ? FROM demo_runs r JOIN demo_sessions s ON s.id = r.session_id AND s.branch_id = r.branch_id
    WHERE r.id = ? AND r.revision = ? AND s.tenant_id = ? AND s.actor_id = ? ON CONFLICT DO NOTHING`)
    .run(usage.skill, usage.historyBefore, usage.historyAfter, usage.evidence, usage.tools,
      provider ? JSON.stringify(provider) : null, runId, revision, scope.tenantId, scope.actorId);
}
