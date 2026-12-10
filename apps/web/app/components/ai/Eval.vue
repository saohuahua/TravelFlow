<script setup lang="ts">
import { AlertTriangle, CheckCircle2, Play, RotateCcw, ShieldCheck } from 'lucide-vue-next';
import type { EvalExperiment, EvalListing, EvalMode, EvalRunDetail, EvalSplit } from '@travelflow/shared/eval';
import { money } from '~/lib/ui';

const props = defineProps<{ canRun: boolean }>();
const route = useRoute();
const request = useRequestFetch();

const { data: listing, error: listError, refresh } = await useAsyncData('eval-list', () => request<EvalListing>('/api/ai/eval'));

const experiment = ref<EvalExperiment>('all');
const split = ref<EvalSplit>('all');
const mode = ref<EvalMode>('mock');
const starting = ref(false);
const message = ref('');
const failure = ref('');
const filterState = ref<'all' | 'failed' | 'dev' | 'holdout'>('all');
const selectedCaseId = ref('');

const selectedRunId = computed(() =>
  typeof route.query.run === 'string'
    ? route.query.run
    : listing.value?.runs[0]?.id,
);

const { data: detailData, error: detailError, refresh: refreshDetail } = await useAsyncData(
  () => 'eval-run-' + (selectedRunId.value ?? 'empty'),
  async () => ({
    run: selectedRunId.value
      ? await request<EvalRunDetail>('/api/ai/eval/runs/' + encodeURIComponent(selectedRunId.value))
      : listing.value?.latest ?? null,
  }),
);

const activeRun = computed(() => detailData.value?.run ?? listing.value?.latest ?? null);
const isRunning = computed(() => Boolean(listing.value?.activeRunId) || activeRun.value?.status === 'running');

const baselineSelection = ref<string | null>(null);
const candidateBaselines = computed(() => {
  const current = activeRun.value;
  if (current?.status !== 'succeeded' || (current.mode === 'live' && current.liveGateStatus !== 'verified')) return [];
  return (listing.value?.runs ?? []).filter((run) => run.status === 'succeeded' && run.id !== current.id
    && run.datasetVersion === current.datasetVersion && run.holdoutHash === current.holdoutHash
    && run.experiment === current.experiment && run.split === current.split && run.mode === current.mode
    && run.totalCases === current.totalCases && (run.mode !== 'live' || run.liveGateStatus === 'verified'));
});
const compareRunId = computed({
  get() {
    const choice = baselineSelection.value;
    if (choice === '' || candidateBaselines.value.some(({ id }) => id === choice)) return choice ?? '';
    return candidateBaselines.value[0]?.id ?? '';
  },
  set(id) { baselineSelection.value = id; },
});

watch(() => activeRun.value?.id, () => { baselineSelection.value = null; });

const { data: compareData } = await useAsyncData(
  () => 'eval-compare-' + (compareRunId.value || 'none'),
  async () => compareRunId.value
    ? request<EvalRunDetail>('/api/ai/eval/runs/' + encodeURIComponent(compareRunId.value))
    : null,
);

const regressionDiff = computed(() => {
  const current = activeRun.value;
  const base = compareData.value;
  if (!current || !base || base.id !== compareRunId.value
    || !candidateBaselines.value.some(({ id }) => id === base.id)) return null;
  const baseById = new Map(base.cases.map(({ caseId, pass }) => [caseId, pass]));
  if (baseById.size !== current.cases.length || current.cases.some(({ caseId }) => !baseById.has(caseId))) return null;
  const fixed = current.cases.filter(({ caseId, pass }) => pass && !baseById.get(caseId)).length;
  const regressed = current.cases.filter(({ caseId, pass }) => !pass && baseById.get(caseId)).length;
  return { passDelta: current.passedCases - base.passedCases, fixed, regressed };
});

let pollTimer: ReturnType<typeof setInterval> | undefined;
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = undefined;
  }
}

watch(isRunning, (running) => {
  if (!import.meta.client) return;
  stopPolling();
  if (running) {
    pollTimer = setInterval(async () => {
      await refresh();
      await refreshDetail();
      if (!listing.value?.activeRunId && activeRun.value?.status !== 'running') {
        stopPolling();
      }
    }, 500);
  }
}, { immediate: true });

onBeforeUnmount(stopPolling);

watch(selectedRunId, () => {
  selectedCaseId.value = '';
});

const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
});

const familyLabels = {
  trip_change: '行程纠偏',
  receipt_audit: '凭证稽核',
  policy_rag: '制度 RAG',
  policy_sandbox: '规则沙盒',
  auth_recovery_write: '权限与恢复',
} as const;

const filteredCases = computed(() => {
  const cases = activeRun.value?.cases ?? [];
  if (filterState.value === 'failed') return cases.filter((c) => !c.pass);
  if (filterState.value === 'dev') return cases.filter((c) => c.split === 'dev');
  if (filterState.value === 'holdout') return cases.filter((c) => c.split === 'holdout');
  return cases;
});

const selectedCase = computed(() => {
  const cases = activeRun.value?.cases ?? [];
  return cases.find((c) => c.caseId === selectedCaseId.value) ?? filteredCases.value[0] ?? null;
});

async function openRun(id: string) {
  await navigateTo({ path: '/ai', query: { tab: 'eval', run: id } }, { replace: true });
}

async function launchEval(override?: { experiment: EvalExperiment; split: EvalSplit; mode: EvalMode }) {
  if (starting.value || isRunning.value || !props.canRun) return;
  starting.value = true;
  message.value = '';
  failure.value = '';
  const payload = override ?? { experiment: experiment.value, split: split.value, mode: mode.value };
  try {
    const res = await $fetch<{ run: EvalRunDetail }>('/api/ai/eval/runs', {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      body: payload,
    });
    message.value = `已启动评测 ${res.run.experiment} (${res.run.mode})。`;
    await refresh();
    await openRun(res.run.id);
    await refreshDetail();
  } catch (cause) {
    const err = cause as { data?: { message?: string } };
    failure.value = err?.data?.message ?? '无法启动评测，请重试。';
  } finally {
    starting.value = false;
  }
}
</script>

<template>
  <section aria-label="Eval 评测控制台" class="space-y-5">
    <UiCard v-if="listError" class="grid justify-items-start gap-3 p-5">
      <h2 class="font-semibold">读取 Eval 状态失败</h2>
      <UiButton variant="outline" @click="refresh()">重试</UiButton>
    </UiCard>

    <template v-else-if="listing">
      <UiCard class="p-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <ShieldCheck class="size-4 text-primary" aria-hidden="true" />
              <h2 class="text-base font-semibold">金标数据集 · {{ listing.dataset.version }}</h2>
              <span class="rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums">
                {{ listing.dataset.totalCases }} 条（开发 {{ listing.dataset.devCases }} / 冻结留出 {{ listing.dataset.holdoutCases }}）
              </span>
            </div>
            <p class="mt-2 font-mono text-xs text-muted-foreground">
              留出集指纹 {{ listing.dataset.holdoutHash.slice(0, 16) }}… · 行程 {{ listing.dataset.familyCounts.trip_change }} · 凭证 {{ listing.dataset.familyCounts.receipt_audit }} · 制度 {{ listing.dataset.familyCounts.policy_rag }} · 沙盒 {{ listing.dataset.familyCounts.policy_sandbox }} · 权限恢复 {{ listing.dataset.familyCounts.auth_recovery_write }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select v-model="experiment" aria-label="选择实验" class="min-h-10 rounded-lg border border-border bg-background px-3 text-sm">
              <option value="all">全部实验 (E1–E4)</option>
              <option value="E1">E1 · Skill 按需 vs 全量</option>
              <option value="E2">E2 · 规则引擎 vs 口算</option>
              <option value="E3">E3 · 完整 RAG vs 纯向量</option>
              <option value="E4">E4 · 重复运行稳定性 (×3)</option>
            </select>
            <select v-model="split" aria-label="选择数据集划分" class="min-h-10 rounded-lg border border-border bg-background px-3 text-sm">
              <option value="all">全部 (72 条)</option>
              <option value="dev">开发回归 (52 条)</option>
              <option value="holdout">冻结留出 (20 条)</option>
            </select>
            <select v-model="mode" aria-label="选择运行模式" class="min-h-10 rounded-lg border border-border bg-background px-3 text-sm">
              <option value="mock">Mock 离线</option>
              <option value="live">Live 模型</option>
            </select>
            <UiButton :disabled="!canRun || starting || isRunning" @click="launchEval()">
              <Play class="size-4" aria-hidden="true" />
              {{ isRunning ? '评测运行中…' : starting ? '启动中…' : '运行评测' }}
            </UiButton>
          </div>
        </div>

        <p v-if="message" role="status" class="mt-3 text-sm text-[#08785D]">{{ message }}</p>
        <p v-if="failure" role="alert" class="mt-3 text-sm text-[var(--risk)]">{{ failure }}</p>

        <div v-if="listing.runs.length" class="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
          <button
            v-for="(item, idx) in listing.runs"
            :key="item.id"
            type="button"
            class="flex min-h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium"
            :class="activeRun?.id === item.id ? 'border-primary bg-[var(--coral-soft)] text-primary' : 'border-border bg-background hover:bg-muted'"
            @click="openRun(item.id)"
          >
            <span>#{{ listing.runs.length - idx }}</span>
            <span>{{ item.experiment }}</span>
            <span class="uppercase">{{ item.mode }}</span>
            <span class="tabular-nums">{{ item.status === 'succeeded' ? `${item.passedCases}/${item.totalCases}` : item.status }}</span>
          </button>
        </div>
      </UiCard>

      <UiCard v-if="!activeRun" class="p-6 text-sm text-muted-foreground">
        暂无评测运行记录。点击上方「运行评测」启动 Promptfoo 隔离实验。
      </UiCard>

      <template v-else>
        <UiCard class="p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-2">
              <span class="rounded-md bg-muted px-2 py-0.5 text-xs font-medium uppercase">{{ activeRun.mode }}</span>
              <span
                class="rounded-md px-2 py-0.5 text-xs font-medium"
                :class="activeRun.status === 'succeeded' && activeRun.failedCases === 0
                  ? 'bg-[#08785D]/10 text-[#08785D]'
                  : activeRun.status === 'running'
                    ? 'bg-[#875100]/10 text-[#875100]'
                    : 'bg-[var(--risk)]/10 text-[var(--risk)]'"
              >
                {{ activeRun.status === 'succeeded' ? '已完成' : activeRun.status === 'running' ? '运行中' : activeRun.status === 'interrupted' ? '已中断' : '失败' }}
              </span>
              <span v-if="activeRun.liveGateStatus === 'unconfigured'" class="flex items-center gap-1 rounded-md bg-[var(--risk)]/10 px-2 py-0.5 text-xs text-[var(--risk)]">
                <AlertTriangle class="size-3.5" aria-hidden="true" />Live 门槛未通过（缺少凭据或存在降级）
              </span>
              <span v-else-if="activeRun.liveGateStatus === 'verified'" class="flex items-center gap-1 rounded-md bg-[#08785D]/10 px-2 py-0.5 text-xs text-[#08785D]">
                <CheckCircle2 class="size-3.5" aria-hidden="true" />Live 门槛已验证
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground tabular-nums">
              <span>通过 {{ activeRun.passedCases }} / {{ activeRun.totalCases }}</span>
              <span>失败 {{ activeRun.failedCases }}</span>
              <span>降级 {{ activeRun.degradedCases }}</span>
              <span>原始分母 {{ activeRun.rawDenominator }}</span>
              <span>{{ time.format(new Date(activeRun.createdAt)) }}</span>
              <UiButton
                v-if="canRun && (activeRun.status === 'interrupted' || activeRun.status === 'failed')"
                variant="outline"
                :disabled="isRunning"
                @click="launchEval({ experiment: activeRun.experiment, split: activeRun.split, mode: activeRun.mode })"
              >
                <RotateCcw class="size-3.5" aria-hidden="true" />重跑实验
              </UiButton>
            </div>
          </div>
          <div v-if="candidateBaselines.length" class="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3 text-xs">
            <label class="flex items-center gap-2">
              <span>对比基线</span>
              <select v-model="compareRunId" class="min-h-8 rounded-lg border border-border bg-background px-2">
                <option value="">不对比</option>
                <option v-for="candidate in candidateBaselines" :key="candidate.id" :value="candidate.id">
                  {{ time.format(new Date(candidate.createdAt)) }} · {{ candidate.passedCases }}/{{ candidate.totalCases }}
                </option>
              </select>
            </label>
            <div v-if="regressionDiff" class="flex flex-wrap items-center gap-2 tabular-nums">
              <strong>版本回归对比</strong>
              <span>通过数 {{ regressionDiff.passDelta >= 0 ? '+' : '' }}{{ regressionDiff.passDelta }}</span>
              <span>修复 {{ regressionDiff.fixed }} 项 · 退化 {{ regressionDiff.regressed }} 项</span>
            </div>
          </div>
          <p v-if="detailError" class="mt-2 text-xs text-[var(--risk)]">加载评测详情失败</p>
        </UiCard>

        <div v-if="activeRun.status === 'succeeded'" class="grid gap-4 lg:grid-cols-2">
          <UiCard v-if="activeRun.e1" aria-label="E1 对照结果" class="p-5">
            <div class="flex items-baseline justify-between gap-2">
              <h3 class="font-semibold">E1 · Skill 按需 vs 全量预注入</h3>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e1.fixed.sampleCount }} · {{ activeRun.e1.fixed.model }}</span>
            </div>
            <table class="mt-3 w-full text-sm tabular-nums">
              <thead class="border-b border-border text-left text-xs text-muted-foreground">
                <tr><th class="py-1.5">组别</th><th>输入 Token</th><th>成功率</th><th>P50 / P95</th><th>加载失败</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr>
                  <td class="py-2 font-medium">按需加载</td>
                  <td>{{ activeRun.e1.onDemand.inputTokens }}</td>
                  <td>{{ percent.format(activeRun.e1.onDemand.taskSuccessRate) }}</td>
                  <td>{{ activeRun.e1.onDemand.latencyP50Ms }} / {{ activeRun.e1.onDemand.latencyP95Ms }} ms</td>
                  <td>{{ activeRun.e1.onDemand.loadFailureCount }}</td>
                </tr>
                <tr>
                  <td class="py-2 text-muted-foreground">全量预注入</td>
                  <td>{{ activeRun.e1.fullPreloaded.inputTokens }}</td>
                  <td>{{ percent.format(activeRun.e1.fullPreloaded.taskSuccessRate) }}</td>
                  <td>{{ activeRun.e1.fullPreloaded.latencyP50Ms }} / {{ activeRun.e1.fullPreloaded.latencyP95Ms }} ms</td>
                  <td>{{ activeRun.e1.fullPreloaded.loadFailureCount }}</td>
                </tr>
              </tbody>
            </table>
          </UiCard>

          <UiCard v-if="activeRun.e2" aria-label="E2 对照结果" class="p-5">
            <div class="flex items-baseline justify-between gap-2">
              <h3 class="font-semibold">E2 · 规则引擎 vs 模型口算</h3>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e2.fixed.sampleCount }} · {{ activeRun.e2.fixed.policySnapshot }}</span>
            </div>
            <table class="mt-3 w-full text-sm tabular-nums">
              <thead class="border-b border-border text-left text-xs text-muted-foreground">
                <tr><th class="py-1.5">组别</th><th>金额精确率</th><th>平均分差</th><th>最大分差</th><th>合规准确率</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr>
                  <td class="py-2 font-medium">Rule DSL 引擎</td>
                  <td>{{ percent.format(activeRun.e2.ruleEngine.amountExactRate) }}</td>
                  <td>{{ money(activeRun.e2.ruleEngine.meanAbsDiffFen) }}</td>
                  <td>{{ money(activeRun.e2.ruleEngine.maxAbsDiffFen) }}</td>
                  <td>{{ percent.format(activeRun.e2.ruleEngine.complianceAccuracy) }}</td>
                </tr>
                <tr>
                  <td class="py-2 text-muted-foreground">隔离口算基线</td>
                  <td>{{ percent.format(activeRun.e2.mentalMathBaseline.amountExactRate) }}</td>
                  <td>{{ money(activeRun.e2.mentalMathBaseline.meanAbsDiffFen) }}</td>
                  <td>{{ money(activeRun.e2.mentalMathBaseline.maxAbsDiffFen) }}</td>
                  <td>{{ percent.format(activeRun.e2.mentalMathBaseline.complianceAccuracy) }}</td>
                </tr>
              </tbody>
            </table>
          </UiCard>

          <UiCard v-if="activeRun.e3" aria-label="E3 对照结果" class="p-5">
            <div class="flex items-baseline justify-between gap-2">
              <h3 class="font-semibold">E3 · 完整 RAG vs 纯向量</h3>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e3.fixed.sampleCount }} · {{ activeRun.e3.fixed.corpus }}</span>
            </div>
            <table class="mt-3 w-full text-sm tabular-nums">
              <thead class="border-b border-border text-left text-xs text-muted-foreground">
                <tr><th class="py-1.5">组别</th><th>Recall@5</th><th>MRR</th><th>引用支持</th><th>拒答 F1</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr>
                  <td class="py-2 font-medium">Hybrid + Rerank</td>
                  <td>{{ percent.format(activeRun.e3.fullHybridRag.recallAt5) }}</td>
                  <td>{{ activeRun.e3.fullHybridRag.mrr.toFixed(3) }}</td>
                  <td>{{ percent.format(activeRun.e3.fullHybridRag.citationSupportRate) }}</td>
                  <td>{{ percent.format(activeRun.e3.fullHybridRag.refusalF1) }}</td>
                </tr>
                <tr>
                  <td class="py-2 text-muted-foreground">纯向量基线</td>
                  <td>{{ percent.format(activeRun.e3.vectorOnly.recallAt5) }}</td>
                  <td>{{ activeRun.e3.vectorOnly.mrr.toFixed(3) }}</td>
                  <td>{{ percent.format(activeRun.e3.vectorOnly.citationSupportRate) }}</td>
                  <td>{{ percent.format(activeRun.e3.vectorOnly.refusalF1) }}</td>
                </tr>
              </tbody>
            </table>
          </UiCard>

          <UiCard v-if="activeRun.e4" aria-label="E4 稳定性结果" class="p-5">
            <div class="flex items-baseline justify-between gap-2">
              <h3 class="font-semibold">E4 · 重复运行稳定性 (3 次无缓存)</h3>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e4.fixed.sampleCount }} · 分母 {{ activeRun.e4.fixed.rawDenominator }}</span>
            </div>
            <div class="mt-3 grid grid-cols-3 gap-3 text-sm tabular-nums">
              <div class="rounded-lg bg-muted p-3">
                <div class="text-xs text-muted-foreground">pass@1</div>
                <div class="mt-1 text-lg font-bold">{{ percent.format(activeRun.e4.passAt1) }}</div>
              </div>
              <div class="rounded-lg bg-muted p-3">
                <div class="text-xs text-muted-foreground">pass^3</div>
                <div class="mt-1 text-lg font-bold">{{ percent.format(activeRun.e4.passPower3) }}</div>
              </div>
              <div class="rounded-lg bg-muted p-3">
                <div class="text-xs text-muted-foreground">三次通过率</div>
                <div class="mt-1 text-xs font-medium">
                  {{ activeRun.e4.attemptRates.map((r) => percent.format(r)).join(' / ') }}
                </div>
              </div>
            </div>
            <div v-if="Object.keys(activeRun.e4.failureBreakdown).length" class="mt-3 text-xs text-[var(--risk)]">
              失败分类：{{ Object.entries(activeRun.e4.failureBreakdown).map(([k, v]) => `${k}: ${v}`).join('，') }}
            </div>
          </UiCard>
        </div>

        <UiCard v-if="activeRun.cases.length" aria-label="评测样本与只读回放" class="p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h3 class="font-semibold">样本明细与只读回放</h3>
            <div class="flex flex-wrap gap-1.5 text-xs">
              <button
                v-for="item in ([['all', '全部'], ['failed', '仅失败'], ['dev', '开发集'], ['holdout', '留出集']] as const)"
                :key="item[0]"
                type="button"
                class="min-h-8 rounded-lg border px-2.5"
                :class="filterState === item[0] ? 'border-primary bg-[var(--coral-soft)] text-primary' : 'border-border bg-background'"
                @click="filterState = item[0]"
              >
                {{ item[1] }}
              </button>
            </div>
          </div>

          <div class="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <div class="max-h-96 overflow-auto rounded-lg border border-border">
              <table class="w-full text-sm">
                <thead class="sticky top-0 border-b border-border bg-muted text-left text-xs text-muted-foreground">
                  <tr><th class="px-3 py-2">用例</th><th>划分</th><th>场景</th><th>Token</th><th>结果</th></tr>
                </thead>
                <tbody class="divide-y divide-border">
                  <tr
                    v-for="item in filteredCases"
                    :key="item.caseId"
                    class="cursor-pointer hover:bg-muted/60"
                    :class="selectedCase?.caseId === item.caseId ? 'bg-[var(--coral-soft)]/50' : ''"
                    @click="selectedCaseId = item.caseId"
                  >
                    <td class="px-3 py-2 font-mono text-xs font-medium">{{ item.caseId }}</td>
                    <td class="text-xs">{{ item.split }}</td>
                    <td class="text-xs">{{ familyLabels[item.family] }}</td>
                    <td class="text-xs tabular-nums">{{ item.inputTokens }} ({{ item.tokenSource }})</td>
                    <td class="text-xs font-medium" :class="item.pass ? 'text-[#08785D]' : 'text-[var(--risk)]'">
                      {{ item.pass ? '通过' : item.failureCategory ?? '失败' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div v-if="selectedCase" class="space-y-3 rounded-lg border border-border bg-muted/40 p-4 text-sm">
              <div class="flex items-center justify-between gap-2">
                <span class="font-mono font-semibold">{{ selectedCase.caseId }}</span>
                <span class="rounded bg-card px-2 py-0.5 text-xs">只读回放 · 禁用写入</span>
              </div>
              <div class="text-xs text-muted-foreground">Grader：{{ selectedCase.graderIds.join(', ') }} · {{ selectedCase.graderReason }}</div>
              <div class="grid gap-1 text-xs">
                <div><span class="text-muted-foreground">期望：</span>{{ selectedCase.expectedSummary }}</div>
                <div><span class="text-muted-foreground">实际：</span>{{ selectedCase.actualSummary }}</div>
                <div v-if="selectedCase.amountDiffFen !== undefined"><span class="text-muted-foreground">金额差：</span>{{ money(selectedCase.amountDiffFen) }}</div>
                <div v-if="selectedCase.requiredEvidenceIds.length">
                  <span class="text-muted-foreground">制度锚点：</span>{{ selectedCase.matchedEvidenceIds.join(', ') || '无' }}
                </div>
              </div>
              <ol class="space-y-1.5 border-t border-border pt-2.5 text-xs">
                <li v-for="(step, idx) in selectedCase.replaySteps" :key="idx" class="flex items-start gap-2">
                  <span class="font-medium">{{ idx + 1 }}. {{ step.step }}</span>
                  <span class="text-muted-foreground">{{ step.detail }}</span>
                </li>
              </ol>
            </div>
          </div>
        </UiCard>
      </template>
    </template>
  </section>
</template>
