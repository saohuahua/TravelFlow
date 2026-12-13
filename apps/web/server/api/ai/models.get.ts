import type { AiModelChannelStatus, AiModelsReadiness } from '@travelflow/shared/ai';
import { aiApi } from '../../lib/ai-access';

export default aiApi(null, (event): AiModelsReadiness => {
  const config = useRuntimeConfig(event);

  const tripLiveRequested = config.tripMode !== 'mock';
  const tripConfigured = Boolean(String(config.tripApiKey ?? '').trim());

  const policyLiveRequested = config.policyMode === 'live';
  const policyConfigured = Boolean(String(config.policyApiKey ?? '').trim() && String(config.policyWorkspace ?? '').trim());

  const receiptLiveRequested = config.receiptMode === 'live';
  const receiptConfigured = Boolean(
    String(config.receiptDeepseekKey ?? '').trim()
    || (String(config.receiptStudioKey ?? '').trim() && String(config.receiptStudioWorkspace ?? '').trim()),
  );

  const channels: AiModelChannelStatus[] = [
    {
      id: 'trip_agent',
      label: '文本对话与评测模型',
      mode: tripLiveRequested ? 'live' : 'mock',
      provider: tripLiveRequested ? String(config.tripProvider || 'deepseek') : 'local-baseline',
      model: tripLiveRequested ? String(config.tripModel || 'deepseek-flash') : '本地基准调度',
      configured: tripConfigured,
      missingEnvVars: tripConfigured ? [] : ['NUXT_TRIP_API_KEY'],
      scopeSummary: '处理行程变更对话与 E1/E4 用例执行',
    },
    {
      id: 'policy_rag',
      label: '制度检索模型（向量与重排）',
      mode: policyLiveRequested ? 'live' : 'mock',
      provider: policyLiveRequested ? 'model-studio' : 'local-baseline',
      model: policyLiveRequested ? 'text-embedding-v4 + gte-rerank-v2' : '本地词法与哈希向量',
      configured: policyConfigured,
      missingEnvVars: [
        ...(String(config.policyApiKey ?? '').trim() ? [] : ['NUXT_POLICY_API_KEY']),
        ...(String(config.policyWorkspace ?? '').trim() ? [] : ['NUXT_POLICY_WORKSPACE']),
      ],
      scopeSummary: '处理制度问答召回与 E3 检索阶段评测',
    },
    {
      id: 'receipt_vision',
      label: '票据图像识别模型',
      mode: receiptLiveRequested ? 'live' : 'mock',
      provider: receiptLiveRequested ? (String(config.receiptDeepseekKey ?? '').trim() ? 'deepseek' : 'model-studio') : 'local-text',
      model: receiptLiveRequested ? 'vision-ocr' : 'PDF 确定性文本解析',
      configured: receiptConfigured,
      missingEnvVars: receiptConfigured ? [] : ['NUXT_RECEIPT_DEEPSEEK_KEY', 'NUXT_RECEIPT_STUDIO_KEY'],
      scopeSummary: '解析图片类报销凭证；金额与规则判定由本地规则引擎执行',
    },
  ];

  return {
    channels,
    liveReadyCount: channels.filter((c) => c.mode === 'live' && c.configured).length,
    totalChannels: channels.length,
  };
});
