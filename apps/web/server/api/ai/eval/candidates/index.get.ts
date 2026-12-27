import { aiApi } from '../../../../lib/ai-access';

export default aiApi('trace.read', (_event, db, scope) => {
  const corrections = db.prepare(`SELECT id, source_kind, field_name, confidence_band, had_bbox, original_redacted, corrected_redacted, created_at
    FROM demo_eval_correction_inbox WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 60`).all(scope.tenantId)
    .map((r) => ({
      id: String(r.id),
      sourceKind: String(r.source_kind),
      fieldName: String(r.field_name),
      confidenceBand: String(r.confidence_band),
      hadBbox: Boolean(r.had_bbox),
      originalRedacted: String(r.original_redacted),
      correctedRedacted: String(r.corrected_redacted),
      createdAt: String(r.created_at),
    }));

  const failedTraces = db.prepare(`SELECT span_id, resource_kind, safe_json, start_at
    FROM demo_trace_calls WHERE tenant_id = ? AND status IN ('failed', 'interrupted')
    ORDER BY start_at DESC LIMIT 30`).all(scope.tenantId)
    .map((r) => {
      let parsed: { stage?: string; errorCode?: string } = {};
      try { parsed = JSON.parse(String(r.safe_json || '{}')) as { stage?: string; errorCode?: string }; } catch { parsed = {}; }
      return {
        id: String(r.span_id),
        sourceKind: 'trace_failure' as const,
        stage: String(parsed.stage ?? r.resource_kind),
        errorCode: parsed.errorCode ? String(parsed.errorCode) : 'UNKNOWN',
        createdAt: String(r.start_at),
      };
    });

  const promoted = db.prepare(`SELECT id, source_kind, source_id, split, summary_redacted, expected_assertion, created_at
    FROM demo_eval_dev_candidates WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 60`).all(scope.tenantId)
    .map((r) => ({
      id: String(r.id),
      sourceKind: String(r.source_kind),
      sourceId: String(r.source_id),
      split: String(r.split),
      summaryRedacted: String(r.summary_redacted),
      expectedAssertion: String(r.expected_assertion),
      createdAt: String(r.created_at),
    }));

  return { corrections, failedTraces, promoted };
});
