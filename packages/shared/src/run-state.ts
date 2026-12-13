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

type Turn = Pick<RunSnapshot, 'messages' | 'blocks' | 'parts' | 'revision'>;
type Part = NonNullable<Turn['parts']>[number];

export function ensureParts(turn: Turn): Part[] {
  return turn.parts ?? [
    ...turn.messages.map(({ id }) => ({ kind: 'message' as const, id, revision: turn.revision })),
    ...turn.blocks.map(({ id, revision }) => ({ kind: 'block' as const, id, revision })),
  ];
}

function register(turn: Turn, kind: Part['kind'], id: string) {
  const parts = ensureParts(turn);
  return parts.some(p => p.kind === kind && p.id === id) ? parts : [...parts, { kind, id, revision: turn.revision }];
}

export function reduceRun(state: RunSnapshot, event: AppEvent): RunSnapshot | null {
  const cursor = eventCursor(state, event);
  if (cursor === 'ignore') return state;
  if (cursor === 'gap') return null;
  const next = { ...state, lastSeq: event.seq };
  if (event.revision < state.revision) return next;
  if (event.type === 'revision.changed') {
    if (event.revision !== state.revision + 1 || event.payload.previousRevision !== state.revision) return null;
    return { ...next, revision: event.revision, blocks: [], approvals: [],
      messages: state.messages.filter(m => m.complete),
      parts: ensureParts(state).filter(p => p.kind === 'message' && state.messages.some(m => m.id === p.id && m.complete)) };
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
      return { ...next, messages, parts: register(state, 'message', messageId) };
    }
    case 'ui.block.upsert': {
      const { block } = event.payload;
      const blocks = state.blocks.some(b => b.id === block.id)
        ? state.blocks.map(b => b.id === block.id ? block : b) : [...state.blocks, block];
      return { ...next, blocks, parts: register(state, 'block', block.id) };
    }
    case 'approval.requested': return { ...next, approvals: [
      ...state.approvals.filter(({ actionId }) => actionId !== event.payload.actionId), event.payload,
    ] };
    case 'approval.resolved': return { ...next, approvals: state.approvals.map((approval) => approval.actionId === event.payload.actionId
      ? { ...approval, status: event.payload.status } : approval) };
    case 'steering.accepted': return event.payload.summary ? { ...next,
      parts: register(state, 'message', event.payload.steeringId), messages: [...state.messages,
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
