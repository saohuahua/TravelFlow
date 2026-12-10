import { randomUUID } from 'node:crypto';
import { defineEventHandler, getRequestHeader, getRequestURL, setResponseHeader, setResponseStatus, type H3Event } from 'h3';

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable = false) {
    super(message);
  }
}

export function fail(status: number, code: string, message: string, retryable = false): never {
  throw new ApiFailure(status, code, message, retryable);
}

export function api<T>(handler: (event: H3Event) => T) {
  return defineEventHandler(async (event) => {
    setResponseHeader(event, 'Cache-Control', 'no-store');
    try {
      if (!['GET', 'HEAD'].includes(event.method)) {
        const origin = useRuntimeConfig(event).demoOrigin || getRequestURL(event).origin;
        if (getRequestHeader(event, 'origin') !== origin) fail(403, 'ORIGIN_REQUIRED', '请求来源无法验证');
      }
      return await handler(event);
    } catch (error) {
      const requestId = randomUUID();
      if (error instanceof ApiFailure) {
        setResponseStatus(event, error.status);
        return { code: error.code, message: error.message, retryable: error.retryable, requestId };
      }
      console.error('TravelFlow API failure', { requestId, errorType: error instanceof Error ? error.name : typeof error });
      setResponseStatus(event, 500);
      return { code: 'INTERNAL_ERROR', message: '服务暂不可用', retryable: true, requestId };
    }
  });
}

export async function boundedBody(event: H3Event, maxBytes: number) {
  if (Number(getRequestHeader(event, 'content-length') ?? 0) > maxBytes) fail(413, 'BODY_TOO_LARGE', '请求内容过长');
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of event.node.req.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) fail(413, 'BODY_TOO_LARGE', '请求内容过长');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function input<T>(event: H3Event, schema: { safeParse: (raw: unknown) => { success: true; data: T } | { success: false } }) {
  if (!getRequestHeader(event, 'content-type')?.toLowerCase().startsWith('application/json')) {
    fail(422, 'INVALID_INPUT', '请使用 JSON 提交');
  }
  const body = await boundedBody(event, 16_384);
  let raw: unknown;
  try { raw = JSON.parse(body.toString('utf8')); } catch { fail(422, 'INVALID_INPUT', '请求内容无效'); }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) fail(422, 'INVALID_INPUT', '请检查输入后重试');
  return parsed.data;
}

export function idempotencyKey(event: H3Event) {
  const key = getRequestHeader(event, 'idempotency-key');
  if (!key || !/^[a-zA-Z0-9._-]{1,128}$/.test(key)) fail(422, 'IDEMPOTENCY_KEY_REQUIRED', '请求缺少有效的提交标识');
  return key;
}
