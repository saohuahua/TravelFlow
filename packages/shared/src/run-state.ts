import type { AppEvent, RunSnapshot } from './protocol.ts';

export function sameRun(left: Pick<RunSnapshot, 'runId' | 'sessionId' | 'branchId'>, right: typeof left) {
  return left.runId === right.runId && left.sessionId === right.sessionId && left.branchId === right.branchId;
}

export function isRunActive(status: RunSnapshot['status']) {
  return status === 'running' || status === 'waiting_approval';
}

export function eventCursor(state: RunSnapshot, event: Pick<AppEvent, 'runId' | 'sessionId' | 'branchId' | 'seq'>) {
  if (!sameRun(state, event) || event.seq <= state.lastSeq) return 'ignore';
  if (event.seq !== state.lastSeq + 1) return 'gap';
  return 'next';
}

export function reduceRun(state: RunSnapshot, event: AppEvent): RunSnapshot | null {
  const cursor = eventCursor(state, event);
  if (cursor === 'ignore') return state;
  if (cursor === 'gap') return null;
  const next = { ...state, lastSeq: event.seq };
  if (event.revision < state.revision) return next;
  if (event.type === 'revision.changed') {
    if (event.revision !== state.revision + 1 || event.payload.previousRevision !== state.revision) return null;
    return { ...next, revision: event.revision, blocks: [], approvals: [] };
  }
  if (event.revision !== state.revision) return null;
  switch (event.type) {
    case 'run.started': return { ...next, mode: event.payload.mode, status: 'running' };
    case 'run.status': return { ...next, ...event.payload };
    case 'message.delta':
    case 'message.completed': {
      const { messageId } = event.payload;
      const previous = state.messages.find(({ id }) => id === messageId);
      if (previous?.role === 'user') return null;
      if (previous?.complete && event.type === 'message.delta') return next;
      const message = {
        id: messageId, role: 'assistant' as const,
        text: event.type === 'message.completed' ? event.payload.text : (previous?.text ?? '') + event.payload.delta,
        complete: event.type === 'message.completed',
      };
      const messages = previous ? state.messages.map((item) => item.id === messageId ? message : item) : [...state.messages, message];
      return { ...next, messages };
    }
    case 'ui.block.upsert': {
      const { block } = event.payload;
      return { ...next, blocks: [...state.blocks.filter(({ id }) => id !== block.id), block] };
    }
    case 'approval.requested': return { ...next, approvals: [
      ...state.approvals.filter(({ actionId }) => actionId !== event.payload.actionId), event.payload,
    ] };
    case 'approval.resolved': return { ...next, approvals: state.approvals.map((approval) => approval.actionId === event.payload.actionId
      ? { ...approval, status: event.payload.status } : approval) };
    case 'steering.accepted': return event.payload.summary ? { ...next, messages: [...state.messages,
      { id: event.payload.steeringId, role: 'user', text: event.payload.summary, complete: true }] } : next;
    case 'tool.status': {
      const existing = state.toolCalls ?? [];
      const { toolCallId, name, status, errorCode, toolVersion, registryVersion, durationMs } = event.payload;
      const idx = existing.findIndex((item) => item.toolCallId === toolCallId && item.revision === event.revision);
      const prev = idx >= 0 ? existing[idx] : undefined;
      const updated = {
        toolCallId,
        name,
        status,
        revision: event.revision,
        ...(prev?.startedAt ? { startedAt: prev.startedAt } : event.at ? { startedAt: event.at } : {}),
        ...(status !== 'running' && event.at ? { endedAt: event.at } : {}),
        ...(errorCode ? { errorCode } : {}),
        ...(toolVersion ?? prev?.toolVersion ? { toolVersion: toolVersion ?? prev?.toolVersion } : {}),
        ...(registryVersion ?? prev?.registryVersion ? { registryVersion: registryVersion ?? prev?.registryVersion } : {}),
        ...(durationMs !== undefined ? { durationMs } : prev?.durationMs !== undefined ? { durationMs: prev.durationMs } : {}),
      };
      const toolCalls = idx >= 0 ? existing.map((item, i) => i === idx ? updated : item) : [...existing, updated];
      return { ...next, toolCalls };
    }
    case 'retrieval.stage': {
      const existing = state.retrievalStages ?? [];
      const { stage, count, candidates, errorCode, startedAt } = event.payload;
      const entry = {
        stage,
        count,
        revision: event.revision,
        ...(candidates ? { candidates } : {}),
        ...(errorCode ? { errorCode } : {}),
        ...(startedAt ?? event.at ? { startedAt: startedAt ?? event.at } : {}),
      };
      return { ...next, retrievalStages: [...existing, entry] };
    }
    default: return next;
  }
}
