import type { DatabaseSync } from 'node:sqlite';
import { AppEventSchema, type RunSnapshot } from '@travelflow/shared/protocol';
import type { TraceContext, TraceContextUsage, TraceDetail, TraceFilter, TracePage, TracePageFilter, TraceRun, TraceSession, TraceSpan, TraceSpanSummary, TraceTurn } from '@travelflow/shared/ai';
import type { Scope } from './demo-identity';
import { fail } from './demo-http';
import { readTraceCalls } from './trace-recorder';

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
  return { runId: row.id, sessionId: row.session_id, branchId: row.branch_id, revision: row.revision, kind: row.kind, mode: row.mode, status: row.status,
    startAt: row.created_at, updatedAt: row.updated_at };
}

function tracePageCursor(cursor: string | undefined): [string, string] {
  if (!cursor) return ['', ''];
  try {
    const value: unknown = JSON.parse(cursor);
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && Number.isFinite(Date.parse(value[0]))
      && typeof value[1] === 'string' && safeRef(value[1])) return [value[0], value[1]];
  } catch { /* Rejected as an invalid cursor below. */ }
  return fail(422, 'INVALID_FILTER', '轨迹分页游标无效');
}

function traceTurnQuery(scope: Scope, filter: TracePageFilter) {
  const sql = `WITH all_turns AS (
    SELECT id, session_id, branch_id, kind, mode, revision, status, created_at, updated_at,
      row_number() OVER (PARTITION BY session_id ORDER BY created_at,id) AS turn_number
    FROM (${runSql})
    UNION ALL
    SELECT 'receipt-' || id, 'receipt-' || id, NULL, 'receipt', coalesce(mode,'unknown'), attempt,
      CASE status WHEN 'processing' THEN 'running' WHEN 'ready' THEN 'succeeded' ELSE status END,
      started_at, coalesce(finished_at,started_at), attempt FROM (${receiptSql})
  ), matched AS (
    SELECT * FROM all_turns WHERE (? IS NULL OR mode=?) AND (? IS NULL OR kind=?) AND (? IS NULL OR status=?)
      AND (? IS NULL OR updated_at>=?) AND (? IS NULL OR updated_at<?) AND (? IS NULL OR EXISTS (
        SELECT 1 FROM demo_trace_calls c WHERE c.tenant_id=? AND c.trace_id=all_turns.id AND json_extract(c.safe_json,'$.modelId')=?
      ))
  )`;
  const since = filter.since ? new Date(filter.since + 'T00:00:00+08:00').toISOString() : null;
  const until = filter.until ? new Date(Date.parse(filter.until + 'T00:00:00+08:00') + 86_400_000).toISOString() : null;
  const params = [scope.tenantId, scope.tenantId, filter.mode ?? null, filter.mode ?? null,
    filter.kind ?? null, filter.kind ?? null, filter.status ?? null, filter.status ?? null, since, since, until, until,
    filter.model ?? null, scope.tenantId, filter.model ?? null] as const;
  return { sql, params };
}

export function traceSessions(db: DatabaseSync, scope: Scope, filter: TracePageFilter): TracePage<TraceSession> {
  const { sql, params } = traceTurnQuery(scope, filter);
  const [at, id] = tracePageCursor(filter.cursor);
  const grouped = `, sessions AS (
    SELECT session_id, id, kind, mode, updated_at, count(*) OVER (PARTITION BY session_id) AS turn_count,
      row_number() OVER (PARTITION BY session_id ORDER BY updated_at DESC, id DESC) AS pos FROM matched
  )`;
  const total = Number(db.prepare(sql + ' SELECT count(DISTINCT session_id) AS n FROM matched').get(...params)?.n ?? 0);
  const rows = db.prepare(sql + grouped + ` SELECT * FROM sessions WHERE pos=1 AND (?='' OR updated_at<? OR (updated_at=? AND session_id<?))
    ORDER BY updated_at DESC,session_id DESC LIMIT ?`).all(...params, at, at, at, id, filter.limit + 1);
  const items = rows.slice(0, filter.limit).map((row): TraceSession => ({
    id: String(row.session_id), title: row.kind === 'receipt' ? '凭证识别' : row.kind === 'policy' ? '制度问答' : '差旅会话',
    kind: row.kind as TraceSession['kind'], mode: row.mode as TraceSession['mode'],
    updatedAt: String(row.updated_at), latestRunId: String(row.id), turnCount: Number(row.turn_count),
  }));
  const last = items.at(-1);
  return { items, total, nextCursor: rows.length > filter.limit && last ? JSON.stringify([last.updatedAt, last.id]) : null };
}

export function traceTurns(db: DatabaseSync, scope: Scope, sessionId: string, filter: TracePageFilter): TracePage<TraceTurn> {
  const { sql, params } = traceTurnQuery(scope, filter);
  const [at, id] = tracePageCursor(filter.cursor);
  const total = Number(db.prepare(sql + ' SELECT count(*) AS n FROM matched WHERE session_id=?').get(...params, sessionId)?.n ?? 0);
  const rows = db.prepare(sql + ` SELECT * FROM matched WHERE session_id=? AND (?='' OR created_at>? OR (created_at=? AND id>?))
    ORDER BY created_at,id,revision LIMIT ?`).all(...params, sessionId, at, at, at, id, filter.limit + 1) as unknown as (RunRow & { turn_number: number })[];
  const items = rows.slice(0, filter.limit).map((row): TraceTurn => ({
    ...asRun(row), sessionId: row.session_id, turnNumber: row.turn_number,
  }));
  const last = items.at(-1);
  return { items, total, nextCursor: rows.length > filter.limit && last ? JSON.stringify([last.startAt, last.runId]) : null };
}

function receiptStatus(status: Attempt['status']): TraceRun['status'] {
  if (status === 'processing') return 'running';
  if (status === 'ready') return 'succeeded';
  return status;
}

function asReceipt(row: Attempt, first = row.started_at): TraceRun {
  return { runId: 'receipt-' + row.id, sessionId: 'receipt-' + row.id, branchId: null, revision: row.attempt, kind: 'receipt', mode: row.mode ?? 'unknown',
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
  return { run, spans: [...spans, ...readTraceCalls(db, scope, run.runId)], contexts: [], workbenchSignInUrl: null };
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
  const tools = new Map<string, TraceSpan>();
  const toolLabels = new Map<string,string>();
  let root: TraceSpan | undefined;
  let phaseAt = run.startAt;
  for (const record of stored) {
    const result = AppEventSchema.safeParse(JSON.parse(String(record.event_json)));
    if (!result.success) continue;
    const event = result.data;
    const base = { runId: id, branchId: row.branch_id, revision: event.revision, mode: row.mode, artifactRefs: [] };
    if (event.type === 'run.started' || event.type === 'revision.changed') {
      if (root && root.revision < event.revision) root.status = 'superseded';
      root = { ...base, spanId: `${id}:rev:${event.revision}`, kind: event.revision > 1 ? 'steering' : row.kind,
        status: 'running', startAt: event.at };
      phaseAt = event.at;
      spans.push(root);
      if (event.type === 'run.started') spans.push({ ...base, spanId: `${id}:input`, parentSpanId: root.spanId,
        kind: 'user_input', status: 'succeeded', startAt: event.at, summary: { actionLabel: '用户输入', note: '受保护的会话正文' } });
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
          endAt: status === 'running' ? undefined : event.at, errorCode,
          toolCallId: safeRef(event.payload.toolCallId) ? event.payload.toolCallId : undefined,
          toolVersion: event.payload.toolVersion, registryVersion: event.payload.registryVersion,
        };
        spans.push(entry);
        tools.set(key, entry);
        if (event.payload.name === 'read_trip') toolLabels.set(entry.spanId,'读取行程');
        if (event.payload.name === 'search_policy') toolLabels.set(entry.spanId,'检索制度');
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
    if (span.status === 'running' && (parent?.endAt || parent?.status === 'superseded')) {
      span.status = ['interrupted', 'cancelled', 'superseded'].includes(parent.status) ? parent.status : 'interrupted';
      // The enclosing revision ended; the tool itself did not report an end time.
    }
  }
  // 调用级观测优先：每次真实模型调用一个节点，挂在所属 revision 下。
  const callSpans = readTraceCalls(db, scope, id);
  const observedTools = new Set(callSpans.filter((span) => span.toolCallId).map((span) => span.revision + ':' + span.toolCallId));
  for (let index = spans.length - 1; index >= 0; index--) {
    const span = spans[index]!;
    if (span.toolCallId && observedTools.has(span.revision + ':' + span.toolCallId)) spans.splice(index, 1);
  }
  for (const call of callSpans) {
    if (call.status === 'running' && run.status !== 'running' && run.status !== 'waiting_approval') {
      call.status = 'interrupted';
    }
    spans.push({ ...call, mode: run.mode, branchId: row.branch_id });
  }
  const storedDetails = new Map<string, TraceSpanSummary>();
  for (const dRow of db.prepare('SELECT span_key, detail_json FROM demo_trace_span_details WHERE run_id = ?').all(id) as Array<{ span_key: string; detail_json: string }>) {
    try { storedDetails.set(dRow.span_key, JSON.parse(dRow.detail_json) as TraceSpanSummary); } catch { /* ignore malformed */ }
  }
  const draftByRev = new Map<number, { scenario: string; constraints: Record<string, unknown> }>();
  for (const dr of db.prepare('SELECT revision, scenario, draft_json FROM demo_trip_drafts WHERE run_id = ?').all(id) as Array<{ revision: number; scenario: string; draft_json: string }>) {
    try {
      const parsed = JSON.parse(dr.draft_json) as { constraints?: Record<string, unknown> };
      draftByRev.set(Number(dr.revision), { scenario: dr.scenario, constraints: parsed.constraints ?? {} });
    } catch { /* ignore */ }
  }
  const totals = new Map<number, { label: string; value: string }[]>();
  const evidenceByRev = new Map<number, Set<string>>();
  for (const cr of db.prepare('SELECT d.revision, d.scenario, c.calculation_json FROM demo_trip_calculations c JOIN demo_trip_drafts d ON d.id = c.draft_id WHERE c.run_id = ? ORDER BY d.revision,d.scenario').all(id) as Array<{ revision: number; scenario: string; calculation_json: string }>) {
    try {
      const parsed = JSON.parse(cr.calculation_json) as { title?: string; evidenceIds?: string[]; result?: { nodes?: { budget?: { totalFen?: number; deltaFen?: number; excessFen?: number }; hotel?: { totalFen?: number }; transport?: { totalFen?: number } } } };
      const total = parsed.result?.nodes?.budget?.totalFen;
      if (total !== undefined) {
        const entries = totals.get(cr.revision) ?? [];
        entries.push({ label: '方案 ' + cr.scenario + ' 总费用', value: formatYuan(total) ?? '-' });
        totals.set(cr.revision, entries);
      }
      const refs = evidenceByRev.get(cr.revision) ?? new Set<string>();
      for (const ref of parsed.evidenceIds ?? []) if (safeRef(ref)) refs.add(ref);
      evidenceByRev.set(cr.revision, refs);
    } catch { /* ignore */ }
  }

  for (const span of spans) {
    const preset = storedDetails.get(span.spanId)
      ?? storedDetails.get(`${span.revision}:${span.kind}`);
    if (preset) {
      span.summary = preset;
      continue;
    }
    if (span.summary) continue;
    const draft = draftByRev.get(span.revision);
    const evidence = [...evidenceByRev.get(span.revision) ?? []];
    if (span.kind in stageActionLabels) {
      const coverageMap: Record<string, string> = {
        supported: '全量支持', partial: '部分支持', conflicted: '规则冲突', unsupported: '未覆盖/拒答',
      };
      span.summary = {
        actionLabel: stageActionLabels[span.kind] ?? span.kind,
        inputs: [
          { label: '检索阶段', value: span.kind },
          { label: '渠道', value: row.kind },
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
      if (draft?.constraints.extendDays !== undefined) inputs.push({ label: '延长天数', value: `${String(draft.constraints.extendDays)} 天` });
      if (draft?.constraints.keepOriginalTicket !== undefined) inputs.push({ label: '保留原票', value: draft.constraints.keepOriginalTicket ? '是' : '否' });
      const outputs = span.kind === 'trip_calculation' ? totals.get(span.revision) ?? [] : [];
      span.summary = {
        actionLabel: span.kind === 'trip_calculation' ? '差旅依赖图重算（6 节点）' : toolLabels.get(span.spanId) ?? '工具执行',
        inputs,
        outputs,
        rules: evidence,
      };
    } else if (span.kind === 'travel' || span.kind === 'steering' || span.kind === 'policy') {
      const inputs: Array<{ label: string; value: string }> = [
        { label: '运行通道', value: `${span.mode} / 分支修订 R${span.revision}` },
      ];
      const outputs: Array<{ label: string; value: string }> = [
        { label: '阶段结果', value: span.status },
      ];
      outputs.push(...totals.get(span.revision) ?? []);
      if (span.coverage) outputs.push({ label: '制度覆盖', value: span.coverage });
      span.summary = {
        actionLabel: span.kind === 'steering' ? `第 ${span.revision} 次条件修订重算` : span.kind === 'policy' ? '制度合规问答主流程' : '差旅变更分析主流程',
        inputs,
        outputs,
        rules: evidence,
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
  const workbenchSignInUrl = branch ? '/auth?next=' + encodeURIComponent('/trips?' + branch.toString()) : null;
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
