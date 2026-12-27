import { createHash } from 'node:crypto';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { SchemaValidator, ToolContext, ToolDefinition, ToolRegistry } from './registry.ts';

export type ToolErrorCode =
  | 'TOOL_UNKNOWN'
  | 'TOOL_FORBIDDEN'
  | 'TOOL_VALIDATION_FAILED'
  | 'TOOL_TIMEOUT'
  | 'TOOL_OUTPUT_INVALID'
  | 'TOOL_STALE_REVISION'
  | 'TOOL_CANCELLED'
  | 'TOOL_EXECUTION_FAILED';

export interface ToolAuditEvent {
  toolCallId: string;
  toolName: string;
  modelToolName: string;
  toolVersion: string;
  registryVersion: string;
  effect: 'read' | 'draft';
  status: 'running' | 'succeeded' | 'failed';
  revision: number;
  durationMs?: number;
  errorCode?: ToolErrorCode;
  retryable?: boolean;
  resultSummary?: string;
  validatedInput?: unknown;
  validatedOutput?: unknown;
  deduplicated?: boolean;
}

export type ToolGatewayResult<O = unknown> =
  | {
    ok: true;
    toolName: string;
    modelToolName: string;
    toolVersion: string;
    registryVersion: string;
    data: O;
    durationMs: number;
    deduplicated: boolean;
  }
  | {
    ok: false;
    toolName: string;
    modelToolName: string;
    toolVersion: string;
    registryVersion: string;
    errorCode: ToolErrorCode;
    retryable: boolean;
    message: string;
    durationMs: number;
    discarded?: boolean;
  };

function parseWith<T>(schema: SchemaValidator<T>, value: unknown): { success: true; data: T } | { success: false } {
  if (typeof schema.safeParse === 'function') {
    const parsed = schema.safeParse(value);
    return parsed.success ? { success: true, data: parsed.data } : { success: false };
  }
  try {
    return { success: true, data: schema.parse(value) };
  } catch {
    return { success: false };
  }
}

export class ToolCallError extends Error {
  readonly code: ToolErrorCode;
  readonly retryable: boolean;

  constructor(code: ToolErrorCode, message: string, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
    this.name = 'ToolCallError';
  }
}

function canonicalKey(context: ToolContext, toolName: string, input: unknown) {
  // Invariant: tool dedup cache must stay scoped to authorization, resource, revision, and factKey
  // so a cached read can never leak across tenants/users or survive a version drift.
  return `${toolName}:${createHash('sha256').update(JSON.stringify([
    context.tenantId,
    context.actorId,
    context.tripId ?? '',
    context.revision,
    context.factKey ?? '',
    input ?? null,
  ])).digest('hex')}`;
}

function classifyExecutionError(cause: unknown, timedOut: boolean, cancelled: boolean): { code: ToolErrorCode; retryable: boolean; message: string } {
  if (timedOut) return { code: 'TOOL_TIMEOUT', retryable: true, message: '工具调用超时，请稍后重试。' };
  if (cancelled) return { code: 'TOOL_CANCELLED', retryable: false, message: '当前运行已取消，工具结果已丢弃。' };
  if (cause instanceof ToolCallError) {
    return { code: cause.code, retryable: cause.retryable, message: cause.message };
  }
  const msg = cause instanceof Error ? cause.message : '';
  if (msg === 'TOOL_TIMEOUT') return { code: 'TOOL_TIMEOUT', retryable: true, message: '工具调用超时，请稍后重试。' };
  if (msg === 'TOOL_FORBIDDEN') return { code: 'TOOL_FORBIDDEN', retryable: false, message: '无权调用该工具或访问目标资源。' };
  if (msg === 'TOOL_STALE_REVISION') return { code: 'TOOL_STALE_REVISION', retryable: false, message: '运行版本已更新，旧工具调用已作废。' };
  return { code: 'TOOL_EXECUTION_FAILED', retryable: false, message: '工具执行失败，请稍后重试。' };
}

function summarizeOutput(data: unknown): string {
  if (!data || typeof data !== 'object') return 'ok';
  const record = data as Record<string, unknown>;
  if (typeof record.status === 'string') return `status:${record.status}`;
  if (typeof record.coverage === 'string') return `coverage:${record.coverage}`;
  if (typeof record.tripId === 'string') return `trip:${record.tripId}`;
  return 'ok';
}

export function createToolGateway(
  registry: ToolRegistry,
  context: ToolContext,
  observer: (event: ToolAuditEvent) => void,
) {
  const dedupCache = new Map<string, unknown>();

  async function isRevisionStale() {
    if (!context.getCurrentRevision) return false;
    return (await context.getCurrentRevision()) !== context.revision;
  }

  async function isFactKeyStale() {
    if (!context.factKey || !context.getCurrentFactKey) return false;
    return (await context.getCurrentFactKey()) !== context.factKey;
  }

  async function execute(
    toolCallId: string,
    nameOrModelName: string,
    rawInput: unknown,
    callSignal?: AbortSignal,
  ): Promise<ToolGatewayResult> {
    const startedAt = Date.now();
    const def = registry.get(nameOrModelName);
    if (!def) {
      observer({
        toolCallId,
        toolName: nameOrModelName,
        modelToolName: nameOrModelName,
        toolVersion: 'unknown',
        registryVersion: registry.version,
        effect: 'read',
        status: 'running',
        revision: context.revision,
      });
      const durationMs = Date.now() - startedAt;
      observer({
        toolCallId,
        toolName: nameOrModelName,
        modelToolName: nameOrModelName,
        toolVersion: 'unknown',
        registryVersion: registry.version,
        effect: 'read',
        status: 'failed',
        revision: context.revision,
        durationMs,
        errorCode: 'TOOL_UNKNOWN',
        retryable: false,
      });
      return {
        ok: false,
        toolName: nameOrModelName,
        modelToolName: nameOrModelName,
        toolVersion: 'unknown',
        registryVersion: registry.version,
        errorCode: 'TOOL_UNKNOWN',
        retryable: false,
        message: '未注册的工具名称。',
        durationMs,
      };
    }

    const baseAudit = {
      toolCallId,
      toolName: def.name,
      modelToolName: def.modelName ?? def.name,
      toolVersion: def.version,
      registryVersion: registry.version,
      effect: def.effect,
      revision: context.revision,
    };

    let validatedInput: unknown;
    observer({ ...baseAudit, status: 'running' });

    const failWith = (errorCode: ToolErrorCode, retryable: boolean, message: string, discarded = false): ToolGatewayResult => {
      const durationMs = Date.now() - startedAt;
      observer({ ...baseAudit, status: 'failed', durationMs, errorCode, retryable, validatedInput });
      return {
        ok: false,
        toolName: def.name,
        modelToolName: baseAudit.modelToolName,
        toolVersion: def.version,
        registryVersion: registry.version,
        errorCode,
        retryable,
        message,
        durationMs,
        ...(discarded ? { discarded: true } : {}),
      };
    };

    if (!context.capabilities.includes(def.capability)) {
      return failWith('TOOL_FORBIDDEN', false, '当前身份缺少调用该工具的权限。');
    }
    if (context.signal.aborted || callSignal?.aborted) {
      return failWith('TOOL_CANCELLED', false, '当前运行已取消。', true);
    }
    if (await isRevisionStale()) {
      return failWith('TOOL_STALE_REVISION', false, '运行版本已变更，工具调用已拒绝。', true);
    }

    const prepared = def.prepareArguments ? def.prepareArguments(rawInput) : rawInput;
    const parsedInput = parseWith(def.input, prepared);
    if (!parsedInput.success) {
      return failWith('TOOL_VALIDATION_FAILED', false, '工具输入参数校验未通过。');
    }
    validatedInput = parsedInput.data;

    const dedupId = canonicalKey(context, def.name, parsedInput.data);
    // Do not serve a cached result if the underlying factKey drifted within the same revision.
    const factStaleBeforeCache = await isFactKeyStale();
    if (factStaleBeforeCache) dedupCache.delete(dedupId);
    if (!factStaleBeforeCache && dedupCache.has(dedupId)) {
      const cached = dedupCache.get(dedupId);
      const durationMs = Date.now() - startedAt;
      observer({ ...baseAudit, status: 'succeeded', durationMs, resultSummary: summarizeOutput(cached),
        validatedInput, validatedOutput: cached, deduplicated: true });
      return {
        ok: true,
        toolName: def.name,
        modelToolName: baseAudit.modelToolName,
        toolVersion: def.version,
        registryVersion: registry.version,
        data: cached,
        durationMs,
        deduplicated: true,
      };
    }

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(new Error('TOOL_TIMEOUT')), def.timeoutMs);
    const boundedSignal = AbortSignal.any([
      context.signal,
      ...(callSignal ? [callSignal] : []),
      timeoutController.signal,
    ]);
    const toolContext: ToolContext = { ...context, signal: boundedSignal };

    try {
      const aborted = Promise.withResolvers<never>();
      const onAbort = () => aborted.reject(boundedSignal.reason ?? new Error('TOOL_CANCELLED'));
      if (boundedSignal.aborted) onAbort();
      else boundedSignal.addEventListener('abort', onAbort, { once: true });

      let rawOutput: unknown;
      try {
        rawOutput = await Promise.race([
          Promise.resolve().then(() => def.execute(parsedInput.data, toolContext)),
          aborted.promise,
        ]);
      } finally {
        boundedSignal.removeEventListener('abort', onAbort);
      }

      if (context.signal.aborted || callSignal?.aborted) {
        return failWith('TOOL_CANCELLED', false, '运行已取消，迟到工具结果已丢弃。', true);
      }
      if (await isRevisionStale()) {
        return failWith('TOOL_STALE_REVISION', false, '运行版本已推进，迟到工具结果已丢弃。', true);
      }

      const parsedOutput = parseWith(def.output, rawOutput);
      if (!parsedOutput.success) {
        return failWith('TOOL_OUTPUT_INVALID', false, '工具输出不符合契约结构。');
      }

      if (!(await isFactKeyStale())) {
        dedupCache.set(dedupId, parsedOutput.data);
      }
      const durationMs = Date.now() - startedAt;
      observer({ ...baseAudit, status: 'succeeded', durationMs, resultSummary: summarizeOutput(parsedOutput.data),
        validatedInput, validatedOutput: parsedOutput.data, deduplicated: false });
      return {
        ok: true,
        toolName: def.name,
        modelToolName: baseAudit.modelToolName,
        toolVersion: def.version,
        registryVersion: registry.version,
        data: parsedOutput.data,
        durationMs,
        deduplicated: false,
      };
    } catch (cause) {
      const classified = classifyExecutionError(
        cause,
        timeoutController.signal.aborted,
        context.signal.aborted || Boolean(callSignal?.aborted),
      );
      return failWith(classified.code, classified.retryable, classified.message, classified.code === 'TOOL_CANCELLED' || classified.code === 'TOOL_STALE_REVISION');
    } finally {
      clearTimeout(timer);
    }
  }

  function toAgentTools(
    allowNames?: readonly string[],
    formatResult?: (tool: ToolDefinition<any, any>, result: ToolGatewayResult) => { text: string; details: unknown; isError?: boolean },
  ): AgentTool<any>[] {
    const whitelist = registry.resolveModelWhitelist(context.capabilities, allowNames);
    return whitelist.map((descriptor) => {
      const def = registry.get(descriptor.name)!;
      return {
        name: descriptor.modelName,
        label: descriptor.label,
        description: descriptor.description,
        parameters: descriptor.parameters,
        prepareArguments: def.prepareArguments,
        async execute(toolCallId, params, toolSignal) {
          const result = await execute(toolCallId, descriptor.modelName, params, toolSignal);
          if (formatResult) {
            const formatted = formatResult(def, result);
            return {
              content: [{ type: 'text', text: formatted.text }],
              details: formatted.details,
              ...(formatted.isError ? { isError: true } : {}),
            };
          }
          if (!result.ok) {
            return {
              content: [{ type: 'text', text: result.message }],
              details: { errorCode: result.errorCode, retryable: result.retryable },
              isError: true,
            };
          }
          return {
            content: [{ type: 'text', text: JSON.stringify(result.data) }],
            details: result.data,
          };
        },
      } satisfies AgentTool<any>;
    });
  }

  return {
    registryVersion: registry.version,
    execute,
    toAgentTools,
  };
}
