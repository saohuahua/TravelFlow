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

function readReceipt(db: DatabaseSync, scope: Scope, id: string): TraceDetail {
  const attempts = db.prepare(receiptSql + ' AND a.id = ? ORDER BY x.attempt')
    .all(scope.tenantId, id.slice('receipt-'.length)) as unknown as Attempt[];
  const latest = attempts.at(-1);
  if (!latest) fail(404, 'TRACE_NOT_FOUND', '未找到该运行');
  const run = asReceipt(latest, attempts[0]!.started_at);
  const spans = attempts.map((attempt): TraceSpan => ({
    spanId: `${run.runId}:${attempt.attempt}`, runId: run.runId, branchId: null, revision: attempt.attempt,
    kind: 'receipt_extraction', status: receiptStatus(attempt.status), startAt: attempt.started_at,
    endAt: attempt.finished_at ?? undefined, errorCode: safeError(attempt.error), mode: attempt.mode ?? 'unknown',
    provider: safeProvider(attempt.provider), fallbackFrom: safeProvider(attempt.fallback), artifactRefs: [],
  }));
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
