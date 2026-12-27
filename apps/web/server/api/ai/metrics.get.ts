import { aiApi } from '../../lib/ai-access';

interface ChannelStat {
  channel: string;
  requests: number;
  succeeded: number;
  failed: number;
  successRatePct: number | null;
  p50LatencyMs: number | null;
  p95LatencyMs: number | null;
  errorCodes: Record<string, number>;
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

export default aiApi('trace.read', (_event, db, scope) => {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  // demo_trace_calls stores resource_kind and safe_json (stage/errorCode live inside safe_json).
  const rawRows = db.prepare(`SELECT resource_kind, status, safe_json, start_at, end_at
    FROM demo_trace_calls WHERE tenant_id = ? AND start_at >= ? ORDER BY start_at DESC LIMIT 2000`)
    .all(scope.tenantId, since) as { resource_kind: string; status: string; safe_json: string; start_at: string; end_at: string | null }[];

  const rows = rawRows.map((r) => {
    let parsed: { stage?: string; errorCode?: string } = {};
    try { parsed = JSON.parse(r.safe_json || '{}') as { stage?: string; errorCode?: string }; } catch { parsed = {}; }
    return {
      resourceKind: r.resource_kind,
      stage: parsed.stage ?? r.resource_kind,
      status: r.status,
      errorCode: parsed.errorCode ?? null,
      start_at: r.start_at,
      end_at: r.end_at,
    };
  });

  const mapChannel = (resourceKind: string, stage: string) => {
    if (resourceKind === 'receipt' || stage === 'vision') return 'receipt_vision';
    if (resourceKind === 'policy' || stage === 'embedding' || stage === 'reranking' || stage === 'rerank' || stage === 'retrieval') return 'policy_rag';
    return 'trip_agent';
  };

  // All persisted rows in demo_trace_calls originate exclusively from real provider calls (live mode).
  const buildBucket = (sourceRows: typeof rows): ChannelStat[] => {
    const channels = ['trip_agent', 'policy_rag', 'receipt_vision'];
    return channels.map((channel) => {
      const matched = sourceRows.filter((r) => mapChannel(r.resourceKind, r.stage) === channel);
      const succeeded = matched.filter((r) => r.status === 'succeeded').length;
      const failed = matched.filter((r) => r.status === 'failed' || r.status === 'interrupted').length;
      const latencies = matched
        .map((r) => (r.end_at ? Math.max(0, Date.parse(r.end_at) - Date.parse(r.start_at)) : null))
        .filter((v): v is number => v !== null && Number.isFinite(v))
        .sort((a, b) => a - b);
      const errorCodes: Record<string, number> = {};
      for (const r of matched) {
        if (r.errorCode) errorCodes[r.errorCode] = (errorCodes[r.errorCode] ?? 0) + 1;
      }
      return {
        channel,
        requests: matched.length,
        succeeded,
        failed,
        successRatePct: matched.length ? Math.round((succeeded / matched.length) * 100) : null,
        p50LatencyMs: percentile(latencies, 50),
        p95LatencyMs: percentile(latencies, 95),
        errorCodes,
      };
    });
  };

  // Separate live vs mock strictly (never mixed!)
  const evalRows = db.prepare(`SELECT mode, status FROM demo_eval_runs WHERE tenant_id = ? AND created_at >= ?`)
    .all(scope.tenantId, since) as { mode: string; status: string }[];
  const mockEvalCount = evalRows.filter((r) => r.mode === 'mock').length;
  const mockEvalOk = evalRows.filter((r) => r.mode === 'mock' && r.status === 'succeeded').length;

  return {
    windowDays: 7,
    live: {
      hasData: rows.length > 0,
      channels: buildBucket(rows),
    },
    mock: {
      hasData: mockEvalCount > 0,
      evalRuns: mockEvalCount,
      evalSuccessRatePct: mockEvalCount ? Math.round((mockEvalOk / mockEvalCount) * 100) : null,
      note: 'Mock 评测与 Live 调用严格分列，绝不混算成功率或延迟。',
    },
  };
});
