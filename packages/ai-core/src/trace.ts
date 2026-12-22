/**
 * 调用级观测的窄接口。应用侧负责鉴权、脱敏与持久化；
 * ai-core 只报告与本次外部调用直接相关的时间和用量，不携带提示词、请求头或原始响应。
 */
export interface Observation {
  kind?: 'llm' | 'tool' | 'trip_calculation';
  spanId: string;
  parentSpanId?: string;
  attempt: number;
  startAt: string;
  endAt?: string;
  queuedAt?: string;
  firstPublicAt?: string;
  firstResponseAt?: string;
  stage?: 'understanding' | 'tools' | 'reply' | 'embedding' | 'reranking' | 'vision';
  status?: 'running' | 'succeeded' | 'failed' | 'interrupted';
  provider?: string;
  modelId?: string;
  stopReason?: 'stop' | 'length' | 'toolUse' | 'error' | 'aborted' | 'deferred';
  toolCallId?: string;
  toolName?: string;
  toolVersion?: string;
  registryVersion?: string;
  errorCode?: string;
  deduplicated?: boolean;
  fields?: { input?: Record<string, string | number | boolean>; output?: Record<string, string | number | boolean> };
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  usageSource: 'provider' | 'estimate' | 'unavailable';
}

export type ObservationSink = (observation: Observation) => void;

export function observationSpanId(runId: string, revision: number, attempt: number): string {
  return `${runId}:call:${revision}:${attempt}`;
}
