import { z } from 'zod';
import type { RetrievalUsage, RunSnapshot } from './protocol.ts';

export const aiCapabilities = ['trace.read', 'eval.read', 'eval.run', 'sandbox.read', 'sandbox.run'] as const;
export type AiCapability = typeof aiCapabilities[number];
export type AiTab = 'trace' | 'eval' | 'sandbox';
export type AiAccess = { name: string; capabilities: AiCapability[] };

export const traceModes = ['mock', 'live', 'replay', 'local', 'unknown'] as const;
export const traceKinds = ['travel', 'policy', 'receipt'] as const;
export const traceStatuses = ['running', 'waiting_approval', 'succeeded', 'failed', 'cancelled', 'interrupted', 'needs_review'] as const;
export const TraceFilterSchema = z.strictObject({
  mode: z.enum(traceModes).optional(), kind: z.enum(traceKinds).optional(), status: z.enum(traceStatuses).optional(),
});
export const TracePageSchema = TraceFilterSchema.extend({
  cursor: z.string().max(300).optional(), limit: z.coerce.number().int().min(1).max(60).default(24),
  since: z.iso.date().optional(), until: z.iso.date().optional(), model: z.string().regex(/^[\w./:-]{1,120}$/).optional(),
});
export type TracePageFilter = z.infer<typeof TracePageSchema>;
export type TraceFilter = z.infer<typeof TraceFilterSchema>;
export type TraceRun = {
  runId: string; sessionId?: string; branchId: string | null; revision: number; kind: typeof traceKinds[number]; mode: typeof traceModes[number];
  status: RunSnapshot['status'] | 'needs_review'; startAt: string; updatedAt: string;
};
export type TraceSession = { id: string; title: string; kind: TraceRun['kind']; updatedAt: string; latestRunId: string; mode: TraceRun['mode']; turnCount: number };
export type TraceTurn = TraceRun & { turnNumber: number; sessionId: string };
export type TracePage<T> = { items: T[]; total: number; nextCursor: string | null };
type Anchor = { versionId: string; anchorId: string };
export type TraceSpanSummary = {
  actionLabel?: string;
  inputs?: Array<{ label: string; value: string }>;
  outputs?: Array<{ label: string; value: string }>;
  rules?: string[];
  note?: string;
};
export type TraceSpan = {
  spanId: string; parentSpanId?: string; runId: string; branchId: string | null; revision: number;
  kind: 'travel' | 'policy' | 'steering' | 'trip_calculation' | 'tool' | 'receipt_extraction'
    | 'filter' | 'lexical' | 'vector' | 'fusion' | 'rerank' | 'coverage' | 'retry'
    | 'user_input' | 'llm' | 'render';
  status: TraceRun['status'] | 'superseded' | 'pending' | 'skipped'; startAt: string; endAt?: string; errorCode?: string;
  mode: TraceRun['mode']; provider?: string; fallbackFrom?: string; artifactRefs: Anchor[];
  candidateCount?: number; candidates?: (Anchor & { rank: number })[]; usage?: RetrievalUsage;
  inputTokens?: number; outputTokens?: number; totalTokens?: number;
  cacheReadTokens?: number; cacheWriteTokens?: number;
  firstPublicAt?: string; attempt?: number;
  firstResponseAt?: string; modelId?: string; stage?: 'understanding' | 'tools' | 'reply' | 'embedding' | 'reranking' | 'vision'; stopReason?: string;
  usageSource?: 'provider' | 'estimate' | 'unavailable';
  toolCallId?: string; toolVersion?: string; registryVersion?: string;
  coverage?: 'supported' | 'partial' | 'unsupported' | 'conflicted';
  summary?: TraceSpanSummary;
};
export type TraceContextUsage = { provider: string; totalTokens: number; measuredRequests: number; unmeasuredRequests: number };
export type TraceContext = {
  revision: number; estimates: { skill: number; historyBefore: number; historyAfter: number; evidence: number; tools: number } | null;
  provider: TraceContextUsage | null;
};
export type TraceDetail = { run: TraceRun; spans: TraceSpan[]; contexts: TraceContext[]; workbenchSignInUrl: string | null };

export interface AiModelChannelStatus {
  id: 'trip_agent' | 'policy_rag' | 'receipt_vision';
  label: string;
  mode: 'mock' | 'live';
  provider: string;
  model: string;
  configured: boolean;
  missingEnvVars: string[];
  scopeSummary: string;
}

export interface AiModelsReadiness {
  channels: AiModelChannelStatus[];
  liveReadyCount: number;
  totalChannels: number;
}

export interface AiModelProbeChannel {
  id: AiModelChannelStatus['id'];
  label: string;
  mode: 'mock' | 'live';
  configured: boolean;
  ok: boolean;
  latencyMs: number | null;
  statusCode?: number;
  message: string;
}

export interface AiModelsProbeReport {
  checkedAt: string;
  channels: AiModelProbeChannel[];
}
