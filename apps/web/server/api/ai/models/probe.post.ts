import type { AiModelProbeChannel, AiModelsProbeReport } from '@travelflow/shared/ai';
import { aiApi } from '../../../lib/ai-access';

async function pingEndpoint(url: string, init: RequestInit): Promise<{ ok: boolean; statusCode?: number; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(5000) });
    return { ok: res.ok, statusCode: res.status, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error && err.name === 'TimeoutError' ? '连接超时（> 5000 ms）' : '网络不可达',
    };
  }
}

export default aiApi(null, async (event): Promise<AiModelsProbeReport> => {
  const config = useRuntimeConfig(event);
  const checkedAt = new Date().toISOString();

  const tripKey = String(config.tripApiKey ?? '').trim();
  const tripBase = String(config.tripBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  const tripMode = config.tripMode === 'mock' ? 'mock' : 'live';
  let tripProbe: AiModelProbeChannel;
  if (!tripKey) {
    tripProbe = {
      id: 'trip_agent',
      label: '文本对话与评测模型',
      mode: tripMode,
      configured: false,
      ok: false,
      latencyMs: null,
      message: tripMode === 'live'
        ? '未检测到 NUXT_TRIP_API_KEY 配置，真实模型不可用（MODEL_UNCONFIGURED）'
        : '测试桩模式（未配置真实密钥）',
    };
  } else {
    const res = await pingEndpoint(`${tripBase}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tripKey}` },
    });
    tripProbe = {
      id: 'trip_agent',
      label: '文本对话与评测模型',
      mode: tripMode,
      configured: true,
      ok: res.ok,
      latencyMs: res.latencyMs,
      statusCode: res.statusCode,
      message: res.ok ? `连通正常（${res.latencyMs} ms）` : (res.error ?? `鉴权或服务异常（HTTP ${res.statusCode}）`),
    };
  }

  const policyKey = String(config.policyApiKey ?? '').trim();
  const policyWs = String(config.policyWorkspace ?? '').trim();
  const policyMode = config.policyMode === 'live' ? 'live' : 'mock';
  let policyProbe: AiModelProbeChannel;
  if (!policyKey || !policyWs) {
    policyProbe = {
      id: 'policy_rag',
      label: '制度检索模型（向量与重排）',
      mode: policyMode,
      configured: false,
      ok: false,
      latencyMs: null,
      message: '未完整配置检索密钥与工作空间，当前使用本地基线',
    };
  } else {
    const res = await pingEndpoint('https://dashscope.aliyuncs.com/api/v1/services/embeddings/text-embedding/text-embedding', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${policyKey}`,
        'X-DashScope-WorkSpace': policyWs,
      },
      body: JSON.stringify({ model: 'text-embedding-v4', input: { texts: ['connectivity-check'] } }),
    });
    policyProbe = {
      id: 'policy_rag',
      label: '制度检索模型（向量与重排）',
      mode: policyMode,
      configured: true,
      ok: res.ok,
      latencyMs: res.latencyMs,
      statusCode: res.statusCode,
      message: res.ok ? `连通正常（${res.latencyMs} ms）` : (res.error ?? `鉴权或工作空间异常（HTTP ${res.statusCode}）`),
    };
  }

  const dsVisionKey = String(config.receiptDeepseekKey ?? '').trim();
  const studioVisionKey = String(config.receiptStudioKey ?? '').trim();
  const studioVisionWs = String(config.receiptStudioWorkspace ?? '').trim();
  const receiptConfigured = Boolean(dsVisionKey || (studioVisionKey && studioVisionWs));
  const receiptMode = config.receiptMode === 'live' ? 'live' : 'mock';
  let receiptProbe: AiModelProbeChannel;
  if (!receiptConfigured) {
    receiptProbe = {
      id: 'receipt_vision',
      label: '票据图像识别模型',
      mode: receiptMode,
      configured: false,
      ok: false,
      latencyMs: null,
      message: '未配置图像识别密钥，当前仅启用确定性文本解析',
    };
  } else if (dsVisionKey) {
    const res = await pingEndpoint('https://api.deepseek.com/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${dsVisionKey}` },
    });
    receiptProbe = {
      id: 'receipt_vision',
      label: '票据图像识别模型',
      mode: receiptMode,
      configured: true,
      ok: res.ok,
      latencyMs: res.latencyMs,
      statusCode: res.statusCode,
      message: res.ok ? `连通正常（${res.latencyMs} ms）` : (res.error ?? `鉴权异常（HTTP ${res.statusCode}）`),
    };
  } else {
    const res = await pingEndpoint('https://dashscope.aliyuncs.com/compatible-mode/v1/models', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${studioVisionKey}`,
        'X-DashScope-WorkSpace': studioVisionWs,
      },
    });
    receiptProbe = {
      id: 'receipt_vision',
      label: '票据图像识别模型',
      mode: receiptMode,
      configured: true,
      ok: res.ok,
      latencyMs: res.latencyMs,
      statusCode: res.statusCode,
      message: res.ok ? `连通正常（${res.latencyMs} ms）` : (res.error ?? `鉴权或工作空间异常（HTTP ${res.statusCode}）`),
    };
  }

  return {
    checkedAt,
    channels: [tripProbe, policyProbe, receiptProbe],
  };
});
