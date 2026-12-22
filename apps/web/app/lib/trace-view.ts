import type { TraceSpan } from '@travelflow/shared/ai';

export const traceState: Record<TraceSpan['status'], string> = {
  running: '运行中', waiting_approval: '待审批', succeeded: '成功', needs_review: '待人工核对',
  failed: '失败', interrupted: '中断', cancelled: '取消', superseded: '已被替代', pending: '待运行', skipped: '已跳过',
};
export const traceKind: Record<TraceSpan['kind'], string> = {
  travel: '差旅处理', policy: '制度问答', steering: '条件修订', trip_calculation: '行程试算', tool: '工具',
  receipt_extraction: '凭证识别', filter: '适用范围过滤', lexical: '词法检索', vector: '向量检索', fusion: '候选融合',
  rerank: '重排', coverage: '证据覆盖', retry: '补检', user_input: '用户输入', llm: '模型', render: '界面渲染',
};
export const traceName = (span: TraceSpan) => span.summary?.actionLabel ??
  (span.stage ? { understanding: '模型理解', tools: '模型与工具', reply: '整理回复',
    embedding: '向量模型请求', reranking: '重排模型请求', vision: '视觉识别请求' }[span.stage] : traceKind[span.kind]);
export const traceTime = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai',
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(value));
export function elapsed(span: TraceSpan) {
  if (span.kind === 'user_input') return '事件';
  return span.endAt ? Math.max(0, Date.parse(span.endAt) - Date.parse(span.startAt)).toLocaleString() + ' ms'
    : span.status === 'running' ? '执行中' : '结束时间未记录';
}
export const traceFailed = (span: TraceSpan) => ['failed', 'interrupted'].includes(span.status);

export function traceRows(spans: TraceSpan[]) {
  const ids = new Set(spans.map(({ spanId }) => spanId));
  const grouped = new Map<string, TraceSpan[]>();
  const roots: TraceSpan[] = [];
  for (const span of [...spans].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
    if (!span.parentSpanId || !ids.has(span.parentSpanId)) roots.push(span);
    else {
      const siblings = grouped.get(span.parentSpanId) ?? [];
      siblings.push(span);
      grouped.set(span.parentSpanId, siblings);
    }
  }
  const seen = new Set<string>();
  const rows: { span: TraceSpan; depth: number; expandable: boolean; parents: string[] }[] = [];
  function visit(span: TraceSpan, parents: string[]) {
    if (seen.has(span.spanId)) return;
    seen.add(span.spanId);
    const children = grouped.get(span.spanId) ?? [];
    rows.push({ span, depth: parents.length, parents, expandable: Boolean(children.length) });
    for (const child of children) visit(child, [...parents, span.spanId]);
  }
  for (const root of roots) visit(root, []);
  for (const span of spans) if (!seen.has(span.spanId)) visit(span, []);
  return rows;
}
