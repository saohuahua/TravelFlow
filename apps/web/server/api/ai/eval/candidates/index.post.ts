import { randomUUID } from 'node:crypto';
import { readBody } from 'h3';
import { aiApi } from '../../../../lib/ai-access';
import { fail } from '../../../../lib/demo-http';

export default aiApi('eval.run', async (event, db, scope, grants) => {
  if (!grants.includes('trace.read')) {
    fail(403, 'TRACE_READ_REQUIRED', '同时需要 trace.read 与 eval.run 权限才能沉淀脱敏回归候选');
  }
  const raw = await readBody<Record<string, unknown>>(event);
  if (!raw || typeof raw !== 'object') fail(422, 'INVALID_INPUT', '请提供有效的候选参数');
  const requestedSplit = raw.split ?? 'dev';
  if (requestedSplit !== 'dev') {
    fail(403, 'HOLDOUT_IMMUTABLE', '冻结留出集 holdout 严禁修改，脱敏候选仅允许写入 dev 开发回归集');
  }
  const sourceKind = raw.sourceKind === 'trace_failure' ? 'trace_failure' : raw.sourceKind === 'vlm_correction' ? 'vlm_correction' : null;
  const sourceId = typeof raw.sourceId === 'string' && raw.sourceId.trim().length > 0 ? raw.sourceId.trim().slice(0, 120) : '';
  const summaryRedacted = typeof raw.summaryRedacted === 'string' ? raw.summaryRedacted.trim().slice(0, 240) : '';
  const expectedAssertion = typeof raw.expectedAssertion === 'string' ? raw.expectedAssertion.trim().slice(0, 240) : '';
  if (!sourceKind || !sourceId || !summaryRedacted || !expectedAssertion) {
    fail(422, 'INVALID_INPUT', '请完整填写来源与脱敏期望断言');
  }

  const id = randomUUID();
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO demo_eval_dev_candidates (id, tenant_id, source_kind, source_id, split, summary_redacted, expected_assertion, created_by, created_at)
    VALUES (?, ?, ?, ?, 'dev', ?, ?, ?, ?)
    ON CONFLICT (tenant_id, source_kind, source_id) DO NOTHING`).run(
    id, scope.tenantId, sourceKind, sourceId, summaryRedacted, expectedAssertion, scope.actorId, at,
  );
  const row = db.prepare(`SELECT id, source_kind, source_id, split, summary_redacted, expected_assertion, created_at
    FROM demo_eval_dev_candidates WHERE tenant_id = ? AND source_kind = ? AND source_id = ?`).get(scope.tenantId, sourceKind, sourceId);
  return {
    id: String(row?.id ?? id),
    sourceKind,
    sourceId,
    split: 'dev' as const,
    summaryRedacted: String(row?.summary_redacted ?? summaryRedacted),
    expectedAssertion: String(row?.expected_assertion ?? expectedAssertion),
    createdAt: String(row?.created_at ?? at),
  };
});
