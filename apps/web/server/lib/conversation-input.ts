import type { DatabaseSync } from 'node:sqlite';
import type { Identity, SessionSummary } from '@travelflow/shared/protocol';
import { branchHistory, consultationSource, readRun, readSessionBranch } from './demo-repository';
import { fail } from './demo-http';

export function visibleConversationRun(db: DatabaseSync, scope: Identity, target: SessionSummary & { rowId: string }, runId: string) {
  const run = readRun(db, scope, runId).snapshot;
  if (run.sessionId !== target.id) fail(404, 'RUN_NOT_FOUND', '未找到该会话中的回答');
  if (run.branchId === target.branchId) return run;
  const source = consultationSource(db, scope, target);
  if (source?.anchor.runId === runId) return source.anchor;
  const ancestor = branchHistory(db, scope, target.rowId, 64).find((item) => item.runId === runId);
  if (!ancestor) fail(404, 'RUN_NOT_FOUND', '未找到该会话中的回答');
  return ancestor;
}

export function conversationInputs(db: DatabaseSync, scope: Identity, sessionId: string, branchId: string, body: {
  input: string;
  quote?: { runId: string; messageId: string };
  variantOf?: { runId: string; mode: 'edit' | 'regenerate' };
  retryOfRunId?: string;
}) {
  const target = readSessionBranch(db, scope, sessionId, branchId);
  let quoteText: string | undefined;
  let variantSource: { runId: string; revision: number; mode: 'edit' | 'regenerate' | 'retry' } | undefined;
  const variant = body.variantOf?.runId ?? body.retryOfRunId;
  if (body.quote) {
    const quoted = visibleConversationRun(db, scope, target, body.quote.runId);
    const message = quoted.messages.find((item) => item.id === body.quote!.messageId && item.role === 'assistant' && item.complete);
    if (!message || quoted.mode === 'replay') fail(404, 'QUOTE_NOT_FOUND', '未找到可引用的完整回答');
    quoteText = message.text;
  }
  if (variant) {
    const parent = visibleConversationRun(db, scope, target, variant);
    if (parent.status === 'running' || parent.mode === 'replay') fail(409, 'RUN_NOT_SETTLED', '请等待回答完成后重试');
    if ((body.variantOf?.mode === 'regenerate' || body.retryOfRunId)
        && parent.messages.find(({ role }) => role === 'user')?.text !== body.input) {
      fail(422, 'VARIANT_INPUT_CHANGED', '重答必须使用原问题');
    }
    variantSource = { runId: parent.runId, revision: parent.revision, mode: body.variantOf?.mode ?? 'retry' };
  }
  return { quoteText, beforeRunId: variant, variantSource };
}

export function saveConversationVariant(db: DatabaseSync, runId: string, variant?: NonNullable<ReturnType<typeof conversationInputs>['variantSource']>) {
  if (!variant) return;
  db.prepare('INSERT INTO demo_conversation_variants VALUES (?, ?, ?, ?)').run(runId, variant.runId, variant.revision, variant.mode);
}
