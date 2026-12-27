<script setup lang="ts">
import { Activity, ShieldCheck } from 'lucide-vue-next';

const props = defineProps<{ canRun: boolean }>();
const request = useRequestFetch();

interface ChannelStat {
  channel: string; requests: number; succeeded: number; failed: number;
  successRatePct: number | null; p50LatencyMs: number | null; p95LatencyMs: number | null;
  errorCodes: Record<string, number>;
}
interface MetricsData {
  windowDays: number;
  live: { hasData: boolean; channels: ChannelStat[] };
  mock: { hasData: boolean; evalRuns: number; evalSuccessRatePct: number | null; note: string };
}
interface CandidatesData {
  corrections: { id: string; sourceKind: string; fieldName: string; confidenceBand: string; hadBbox: boolean; originalRedacted: string; correctedRedacted: string; createdAt: string }[];
  failedTraces: { id: string; sourceKind: 'trace_failure'; stage: string; errorCode: string; createdAt: string }[];
  promoted: { id: string; sourceKind: string; sourceId: string; split: string; summaryRedacted: string; expectedAssertion: string; createdAt: string }[];
}

const { data: metrics, refresh: refreshMetrics } = await useAsyncData('ai-channel-metrics', () => request<MetricsData>('/api/ai/metrics'));
const { data: candidates, refresh: refreshCandidates } = await useAsyncData('ai-eval-candidates', () => request<CandidatesData>('/api/ai/eval/candidates'));

const busy = ref('');
const statusMsg = ref('');
const failure = ref('');

const channelNames: Record<string, string> = { trip_agent: '差旅助手 (trip_agent)', policy_rag: '制度检索 (policy_rag)', receipt_vision: '视觉识图 (receipt_vision)' };

async function promote(sourceKind: 'vlm_correction' | 'trace_failure', sourceId: string, summaryRedacted: string, expectedAssertion: string) {
  if (!props.canRun || busy.value) return;
  busy.value = sourceId;
  statusMsg.value = '';
  failure.value = '';
  try {
    await $fetch('/api/ai/eval/candidates', {
      method: 'POST',
      body: { sourceKind, sourceId, split: 'dev', summaryRedacted, expectedAssertion },
    });
    statusMsg.value = '已沉淀为脱敏 dev 回归候选（冻结 holdout 集保持只读）。';
    await refreshCandidates();
  } catch (cause) {
    failure.value = (cause as { data?: { message?: string } })?.data?.message || '沉淀候选失败';
  } finally {
    busy.value = '';
  }
}
</script>

<template>
  <div class="grid gap-4">
    <!-- 7-Day Channel Health (strictly split Live vs Mock) -->
    <UiCard as="section" aria-label="近 7 日通道健康度" class="grid gap-3 p-4 sm:p-5 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Activity class="size-4 text-primary" aria-hidden="true" />
          <h2 class="text-sm font-semibold">近 7 日通道健康与延迟（Live / Mock 严格分列）</h2>
        </div>
        <UiButton size="sm" variant="ghost" @click="refreshMetrics()">刷新</UiButton>
      </div>
      <div v-if="metrics" class="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div class="grid gap-2 rounded-lg border border-border p-3">
          <div class="flex items-center justify-between">
            <strong class="font-semibold text-foreground">Live 真实调用通道</strong>
            <span class="rounded px-1.5 py-0.5 text-[10px]" :class="metrics.live.hasData ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-muted text-muted-foreground'">
              {{ metrics.live.hasData ? '有真实采样' : '未采集 / 无数据' }}
            </span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left tabular-nums">
              <thead class="border-b border-border text-muted-foreground">
                <tr><th class="py-1">通道</th><th class="py-1">请求</th><th class="py-1">成功率</th><th class="py-1">P50</th><th class="py-1">P95</th><th class="py-1">异常码</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr v-for="ch in metrics.live.channels" :key="ch.channel">
                  <td class="py-1.5 font-medium">{{ channelNames[ch.channel] ?? ch.channel }}</td>
                  <td class="py-1.5">{{ ch.requests }}</td>
                  <td class="py-1.5">{{ ch.successRatePct !== null ? `${ch.successRatePct}%` : '未采集' }}</td>
                  <td class="py-1.5">{{ ch.p50LatencyMs !== null ? `${ch.p50LatencyMs} ms` : '—' }}</td>
                  <td class="py-1.5">{{ ch.p95LatencyMs !== null ? `${ch.p95LatencyMs} ms` : '—' }}</td>
                  <td class="py-1.5 text-muted-foreground">{{ Object.entries(ch.errorCodes).map(([k, v]) => `${k}:${v}`).join(', ') || '无' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="grid content-start gap-1.5 rounded-lg border border-border bg-muted/30 p-3">
          <strong class="font-semibold text-foreground">Mock 评测运行</strong>
          <p class="tabular-nums">近 7 日 Mock 评测：<strong>{{ metrics.mock.hasData ? `${metrics.mock.evalRuns} 次` : '无数据' }}</strong></p>
          <p class="tabular-nums">通过率：<strong>{{ metrics.mock.evalSuccessRatePct !== null ? `${metrics.mock.evalSuccessRatePct}%` : '未采集' }}</strong></p>
          <p class="text-[11px] text-muted-foreground">{{ metrics.mock.note }}</p>
        </div>
      </div>
    </UiCard>

    <!-- Redacted Dev Eval Candidates -->
    <UiCard as="section" aria-label="脱敏 Eval 回归候选箱" class="grid gap-3 p-4 sm:p-5 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <ShieldCheck class="size-4 text-[var(--success)]" aria-hidden="true" />
          <h2 class="text-sm font-semibold">脱敏回归候选（仅允许转入 dev · 禁改 holdout）</h2>
        </div>
        <span class="rounded bg-muted px-2 py-0.5 text-[11px]">已沉淀 {{ candidates?.promoted.length ?? 0 }} 条 dev 候选</span>
      </div>
      <p v-if="statusMsg" role="status" class="rounded bg-[var(--success-soft)] px-3 py-1.5 text-[var(--success)]">{{ statusMsg }}</p>
      <p v-if="failure" role="alert" class="rounded bg-[var(--risk-soft)] px-3 py-1.5 text-[var(--risk)]">{{ failure }}</p>

      <div v-if="candidates" class="grid gap-3 sm:grid-cols-2">
        <div class="grid content-start gap-1.5">
          <span class="micro-label">VLM 人工订正 Diff（已脱敏）</span>
          <p v-if="!candidates.corrections.length" class="text-muted-foreground">暂无 VLM 人工订正记录。</p>
          <ul v-else class="grid gap-1.5">
            <li v-for="item in candidates.corrections.slice(0, 8)" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-2">
              <span class="min-w-0"><strong>{{ item.fieldName }}</strong> ({{ item.confidenceBand }}) · {{ item.originalRedacted || '空' }} → {{ item.correctedRedacted || '空' }}</span>
              <UiButton v-if="canRun" size="sm" variant="outline" class="h-6 min-h-6 px-2 text-[11px]" :disabled="Boolean(busy)"
                @click="promote('vlm_correction', item.id, `VLM字段订正 ${item.fieldName} (${item.confidenceBand})`, `期望抽取字段 ${item.fieldName} 与订正值一致`)">
                转入 dev
              </UiButton>
            </li>
          </ul>
        </div>
        <div class="grid content-start gap-1.5">
          <span class="micro-label">失败 / 中断 Trace 脱敏候选</span>
          <p v-if="!candidates.failedTraces.length" class="text-muted-foreground">暂无失败或中断调用记录。</p>
          <ul v-else class="grid gap-1.5">
            <li v-for="tr in candidates.failedTraces.slice(0, 8)" :key="tr.id" class="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-2">
              <span><strong>{{ tr.stage }}</strong> · {{ tr.errorCode }}</span>
              <UiButton v-if="canRun" size="sm" variant="outline" class="h-6 min-h-6 px-2 text-[11px]" :disabled="Boolean(busy)"
                @click="promote('trace_failure', tr.id, `通道 ${tr.stage} 失败 ${tr.errorCode}`, `断言错误分类与降级提示正确`)">
                转入 dev
              </UiButton>
            </li>
          </ul>
        </div>
      </div>
    </UiCard>
  </div>
</template>
