<script setup lang="ts">
import { AlertTriangle, CheckCircle2, GitCompare, Play, RotateCcw, Search, ShieldCheck } from 'lucide-vue-next';
import type { DumbbellRow } from '~/components/viz/VizDumbbellCompare.vue';
import type { EvalAttemptRecord, EvalExecutionKind, EvalExperiment, EvalListing, EvalMode, EvalRunDetail, EvalSplit } from '@travelflow/shared/eval';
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
const engineFilter = ref<'all' | EvalExecutionKind>('all');
const searchQuery = ref('');
const selectedCaseId = ref('');
const inspectorTab = ref<'replay' | 'diff' | 'trials'>('replay');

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
  const cur = activeRun.value;
  const base = compareData.value;
  if (!cur || !base || cur.status !== 'succeeded' || base.id !== compareRunId.value
    || !candidateBaselines.value.some(({ id }) => id === base.id)) return null;
  if (cur.manifest?.comparisonHash !== base.manifest?.comparisonHash) return null;
  if (cur.mode === 'live' && (!cur.manifest || cur.liveGateStatus !== 'verified' || base.liveGateStatus !== 'verified')) return null;
  const baseMap = new Map(base.cases.map((c) => [c.caseId, c]));
  if (baseMap.size !== cur.cases.length || cur.cases.some(({ caseId }) => !baseMap.has(caseId))) return null;
  const fixed: string[] = [];
  const regressed: string[] = [];
  for (const c of cur.cases) {
    const prev = baseMap.get(c.caseId);
    if (!prev) continue;
    if (!prev.pass && c.pass) fixed.push(c.caseId);
    else if (prev.pass && !c.pass) regressed.push(c.caseId);
  }
  const curRate = cur.passedCases / Math.max(1, cur.totalCases);
  const baseRate = base.passedCases / Math.max(1, base.totalCases);
  return {
    baseId: base.id,
    fixed,
    regressed,
    passDelta: cur.passedCases - base.passedCases,
    rateDeltaPct: Number(((curRate - baseRate) * 100).toFixed(1)),
    e1TokenDelta: cur.e1 && base.e1 ? cur.e1.onDemand.inputTokens - base.e1.onDemand.inputTokens : null,
    e3MrrDelta: cur.e3 && base.e3 ? Number((cur.e3.fullHybridRag.mrr - base.e3.fullHybridRag.mrr).toFixed(3)) : null,
  };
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

const engineLabels: Record<EvalExecutionKind, { label: string; cls: string }> = {
  protocol_stub: { label: '协议桩', cls: 'bg-muted text-muted-foreground' },
  unavailable: { label: '未执行或异常', cls: 'bg-muted text-muted-foreground' },
  live_retrieval: { label: '在线检索', cls: 'bg-muted text-muted-foreground' },
  live_llm: { label: '在线模型', cls: 'bg-[#08785D]/10 text-[#08785D]' },
  deterministic_engine: { label: '规则引擎', cls: 'bg-foreground/10 text-foreground' },
  mock_fixture: { label: '本地预设', cls: 'bg-muted text-muted-foreground' },
};

const displayAttempts = computed(() => {
  const run = activeRun.value;
  const repeated = run?.e4Attempts ?? [];
  const ids = new Set(repeated.map(a => a.caseId));
  return [...(run?.attempts ?? []).filter(a => !ids.has(a.caseId)), ...repeated];
});
const attemptsByCase = computed(() => {
  const map = new Map<string, EvalAttemptRecord[]>();
  for (const a of displayAttempts.value) {
    const list = map.get(a.caseId) ?? [];
    list.push(a);
    map.set(a.caseId, list.sort((x, y) => x.trial - y.trial));
  }
  return map;
});

const filteredCases = computed(() => {
  let cases = activeRun.value?.cases ?? [];
  if (filterState.value === 'failed') cases = cases.filter((c) => !c.pass);
  else if (filterState.value === 'dev') cases = cases.filter((c) => c.split === 'dev');
  else if (filterState.value === 'holdout') cases = cases.filter((c) => c.split === 'holdout');

  if (engineFilter.value !== 'all') {
    cases = cases.filter((c) => (c.executionKind ?? 'mock_fixture') === engineFilter.value);
  }
  const q = searchQuery.value.trim().toLowerCase();
  if (q) {
    cases = cases.filter((c) =>
      c.caseId.toLowerCase().includes(q)
      || (c.inputSummary?.toLowerCase().includes(q) ?? false)
      || (c.assertionDetail?.toLowerCase().includes(q) ?? false)
      || c.expectedSummary.toLowerCase().includes(q)
      || c.actualSummary.toLowerCase().includes(q),
    );
  }
  return cases;
});

const selectedCase = computed(() => {
  const cases = activeRun.value?.cases ?? [];
  return cases.find((c) => c.caseId === selectedCaseId.value) ?? filteredCases.value[0] ?? null;
});

const selectedCaseTrials = computed(() =>
  selectedCase.value ? (attemptsByCase.value.get(selectedCase.value.caseId) ?? []) : [],
);

// Dumbbell comparison rows for E1/E2/E3
const e1Dumbbell = computed<DumbbellRow[]>(() => {
  const e1 = activeRun.value?.e1;
  if (!e1) return [];
  const tokenSavedPct = Math.round(((e1.fullPreloaded.inputTokens - e1.onDemand.inputTokens) / Math.max(1, e1.fullPreloaded.inputTokens)) * 100);
  return [
    {
      id: 'e1-tok',
      label: '累计输入 Token（越低越优）',
      baseline: e1.fullPreloaded.inputTokens,
      candidate: e1.onDemand.inputTokens,
      baselineLabel: '全量',
      candidateLabel: '按需',
      formattedBaseline: e1.fullPreloaded.inputTokens.toLocaleString(),
      formattedCandidate: e1.onDemand.inputTokens.toLocaleString(),
      deltaText: `-${tokenSavedPct}%`,
      positive: e1.onDemand.inputTokens <= e1.fullPreloaded.inputTokens,
    },
    {
      id: 'e1-succ',
      label: '任务完成率',
      baseline: e1.fullPreloaded.taskSuccessRate * 100,
      candidate: e1.onDemand.taskSuccessRate * 100,
      baselineLabel: '全量',
      candidateLabel: '按需',
      formattedBaseline: percent.format(e1.fullPreloaded.taskSuccessRate),
      formattedCandidate: percent.format(e1.onDemand.taskSuccessRate),
      deltaText: `${Math.round((e1.onDemand.taskSuccessRate - e1.fullPreloaded.taskSuccessRate) * 100)}%`,
      positive: e1.onDemand.taskSuccessRate >= e1.fullPreloaded.taskSuccessRate,
    },
  ];
});

const e2Dumbbell = computed<DumbbellRow[]>(() => {
  const e2 = activeRun.value?.e2;
  if (!e2) return [];
  return [
    {
      id: 'e2-acc',
      label: '金额 0 分差精确率',
      baseline: e2.mentalMathBaseline.amountExactRate * 100,
      candidate: e2.ruleEngine.amountExactRate * 100,
      baselineLabel: '基线',
      candidateLabel: '引擎',
      formattedBaseline: percent.format(e2.mentalMathBaseline.amountExactRate),
      formattedCandidate: percent.format(e2.ruleEngine.amountExactRate),
      deltaText: `+${((e2.ruleEngine.amountExactRate - e2.mentalMathBaseline.amountExactRate) * 100).toFixed(1)}%`,
      positive: true,
    },
    {
      id: 'e2-diff',
      label: '平均绝对金额分差（越低越优）',
      baseline: e2.mentalMathBaseline.meanAbsDiffFen,
      candidate: e2.ruleEngine.meanAbsDiffFen,
      baselineLabel: '基线',
      candidateLabel: '引擎',
      formattedBaseline: money(e2.mentalMathBaseline.meanAbsDiffFen),
      formattedCandidate: money(e2.ruleEngine.meanAbsDiffFen),
      deltaText: `-${money(Math.max(0, e2.mentalMathBaseline.meanAbsDiffFen - e2.ruleEngine.meanAbsDiffFen))}`,
      positive: e2.ruleEngine.meanAbsDiffFen <= e2.mentalMathBaseline.meanAbsDiffFen,
    },
  ];
});

const e3Dumbbell = computed<DumbbellRow[]>(() => {
  const e3 = activeRun.value?.e3;
  if (!e3) return [];
  return [
    {
      id: 'e3-mrr',
      label: 'MRR 排序倒数均值',
      baseline: e3.vectorOnly.mrr * 100,
      candidate: e3.fullHybridRag.mrr * 100,
      baselineLabel: '纯向量',
      candidateLabel: 'Hybrid',
      formattedBaseline: e3.vectorOnly.mrr.toFixed(3),
      formattedCandidate: e3.fullHybridRag.mrr.toFixed(3),
      deltaText: `${e3.fullHybridRag.mrr - e3.vectorOnly.mrr >= 0 ? '+' : ''}${(e3.fullHybridRag.mrr - e3.vectorOnly.mrr).toFixed(3)}`,
      positive: e3.fullHybridRag.mrr >= e3.vectorOnly.mrr,
    },
    {
      id: 'e3-f1',
      label: '拒答精度 F1',
      baseline: e3.vectorOnly.refusalF1 * 100,
      candidate: e3.fullHybridRag.refusalF1 * 100,
      baselineLabel: '纯向量',
      candidateLabel: 'Hybrid',
      formattedBaseline: percent.format(e3.vectorOnly.refusalF1),
      formattedCandidate: percent.format(e3.fullHybridRag.refusalF1),
      deltaText: `${Math.round((e3.fullHybridRag.refusalF1 - e3.vectorOnly.refusalF1) * 100)}%`,
      positive: e3.fullHybridRag.refusalF1 >= e3.vectorOnly.refusalF1,
    },
  ];
});

function selectCase(id: string) {
  selectedCaseId.value = id;
}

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
              <option value="mock">本地预设</option>
              <option value="live">在线模型</option>
            </select>
            <UiButton :disabled="!canRun || starting || isRunning" @click="launchEval()">
              <Play class="size-4" aria-hidden="true" />
              {{ isRunning ? '评测运行中…' : starting ? '启动中…' : '运行评测' }}
            </UiButton>
          </div>
        </div>

        <p v-if="message" role="status" class="mt-3 text-sm text-[#08785D]">{{ message }}</p>
        <p v-if="failure" role="alert" class="mt-3 text-sm text-[var(--risk)]">{{ failure }}</p>

        <div v-if="listing.runs.length" class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div class="flex flex-wrap gap-2">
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

          <label v-if="candidateBaselines.length" class="flex items-center gap-2 text-xs text-muted-foreground">
            <GitCompare class="size-3.5" aria-hidden="true" />
            <span>对比基线</span>
            <select v-model="compareRunId" class="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground">
              <option value="">不对比</option>
              <option v-for="cand in candidateBaselines" :key="cand.id" :value="cand.id">
                {{ cand.experiment }} ({{ cand.mode }}) · {{ cand.passedCases }}/{{ cand.totalCases }} · {{ time.format(new Date(cand.createdAt)) }}
              </option>
            </select>
          </label>
        </div>
      </UiCard>

      <UiCard v-if="!activeRun" class="p-6 text-sm text-muted-foreground">
        暂无评测运行记录。点击上方「运行评测」启动隔离评测实验。
      </UiCard>

      <template v-else>
        <!-- Run Status + Braintrust Regression Diff Banner -->
        <div class="hairline-bento">
          <div class="flex flex-wrap items-center justify-between gap-3 bg-card px-5 py-3.5">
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
                <AlertTriangle class="size-3.5" aria-hidden="true" />Live 门槛未通过（通道、对照或断言未通过）
              </span>
              <span v-else-if="activeRun.liveGateStatus === 'verified'" class="flex items-center gap-1 rounded-md bg-[#08785D]/10 px-2 py-0.5 text-xs text-[#08785D]">
                <CheckCircle2 class="size-3.5" aria-hidden="true" />Live 门槛已验证
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-3 text-xs text-muted-foreground tabular-nums">
              <span class="font-semibold text-foreground">通过 {{ activeRun.passedCases }} / {{ activeRun.totalCases }}</span>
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

          <div v-if="regressionDiff" class="flex flex-wrap items-center justify-between gap-3 bg-muted/40 px-5 py-2.5 text-xs tabular-nums">
            <div class="flex flex-wrap items-center gap-3">
              <span class="font-semibold text-foreground">版本回归对比</span>
              <span
                class="rounded px-1.5 py-0.5 font-semibold"
                :class="regressionDiff.passDelta >= 0 ? 'bg-[#08785D]/10 text-[#08785D]' : 'bg-[var(--risk)]/10 text-[var(--risk)]'"
              >
                通过数 {{ regressionDiff.passDelta >= 0 ? '+' : '' }}{{ regressionDiff.passDelta }}（{{ regressionDiff.rateDeltaPct >= 0 ? '+' : '' }}{{ regressionDiff.rateDeltaPct }}%）
              </span>
              <span v-if="regressionDiff.fixed.length" class="text-[#08785D]">
                修复 {{ regressionDiff.fixed.length }} 项：
                <button
                  v-for="fid in regressionDiff.fixed"
                  :key="fid"
                  type="button"
                  class="mx-0.5 font-mono underline hover:text-primary"
                  @click="selectCase(fid)"
                >
                  {{ fid }}
                </button>
              </span>
              <span v-if="regressionDiff.regressed.length" class="text-[var(--risk)]">
                新回归 {{ regressionDiff.regressed.length }} 项：
                <button
                  v-for="rid in regressionDiff.regressed"
                  :key="rid"
                  type="button"
                  class="mx-0.5 font-mono underline"
                  @click="selectCase(rid)"
                >
                  {{ rid }}
                </button>
              </span>
            </div>
            <div class="flex items-center gap-3 text-muted-foreground">
              <span v-if="regressionDiff.e1TokenDelta !== null">E1 Token Δ {{ regressionDiff.e1TokenDelta }}</span>
              <span v-if="regressionDiff.e3MrrDelta !== null">E3 MRR {{ regressionDiff.e3MrrDelta >= 0 ? '+' : '' }}{{ regressionDiff.e3MrrDelta }}</span>
            </div>
          </div>
          <p v-if="detailError" class="bg-card px-5 py-2 text-xs text-[var(--risk)]">加载评测详情失败</p>
        </div>

        <!-- 72-Case Stability Heatstrip + Token/Latency Scatter Quadrant -->
        <UiCard v-if="activeRun.coverage" class="space-y-2 p-4 text-sm" aria-label="执行来源">
          <p>固定样本通过 {{ activeRun.passedCases }}/{{ activeRun.totalCases }} · Live 覆盖（含重复轮次）
            {{ activeRun.mode === 'live' && activeRun.coverage.eligible ? activeRun.coverage.measured + '/' + activeRun.coverage.eligible : '未测' }}
            · 协议桩 {{ activeRun.coverage.protocol }} · 缺失断言 {{ activeRun.coverage.missingAssertions }}</p>
          <p v-if="activeRun.mode === 'live' && activeRun.experiment !== 'E4'">在线配对对照未测，未计入合成基线。</p>
          <div v-if="activeRun.businessChecks" class="flex flex-wrap gap-3">
            <strong>开发夹具</strong>
            <span v-for="check in activeRun.businessChecks" :key="check.label" :class="{ 'text-[var(--risk)]': check.passed !== check.total }">{{ check.label }} {{ check.passed }}/{{ check.total }}</span>
            <span class="text-muted-foreground">界面另验 · 真人复核耗时未测</span>
          </div>
          <details v-if="activeRun.manifest"><summary class="cursor-pointer">复现实验配置</summary>
            <p v-for="(value,key) in activeRun.manifest" :key="key" class="break-all font-mono text-xs">{{ key }} · {{ value }}</p>
          </details>
        </UiCard>
        <div v-if="activeRun.status === 'succeeded' && activeRun.cases.length" class="grid gap-4 xl:grid-cols-[1.35fr_1fr]">
          <UiCard class="p-4 sm:p-5">
            <VizStabilityGrid
              :cases="activeRun.cases"
              :attempts="displayAttempts"
              :selected-case-id="selectedCase?.caseId"
              @select="selectCase"
            />
          </UiCard>
          <UiCard class="p-4 sm:p-5">
            <VizScatterQuadrant
              :cases="activeRun.cases"
              :selected-case-id="selectedCase?.caseId"
              @select="selectCase"
            />
          </UiCard>
        </div>

        <!-- E1-E4 Dumbbell Visual Comparison Cards with Explicit Attribution Badges -->
        <div v-if="activeRun.status === 'succeeded'" class="grid gap-4 lg:grid-cols-2">
          <UiCard v-if="activeRun.e1" aria-label="E1 对照结果" class="space-y-4 p-5">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <div class="flex items-center gap-2">
                <h3 class="font-semibold">E1 · Skill 按需加载与全量注入</h3>
                <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {{ activeRun.e1.baselineSource === 'token_heuristic' ? '本地基线对照' : '来源未记录' }}
                </span>
              </div>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e1.fixed.sampleCount }} · {{ activeRun.e1.fixed.model }}</span>
            </div>
            <VizDumbbellCompare :rows="e1Dumbbell" />
            <table class="w-full border-t border-border pt-2 text-xs tabular-nums">
              <thead class="border-b border-border text-left text-[11px] text-muted-foreground">
                <tr><th class="py-1.5">组别</th><th>输入 Token</th><th>成功率</th><th>P50 / P95</th><th>加载失败</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr>
                  <td class="py-1.5 font-medium">按需加载</td>
                  <td>{{ activeRun.e1.onDemand.inputTokens }}</td>
                  <td>{{ percent.format(activeRun.e1.onDemand.taskSuccessRate) }}</td>
                  <td>{{ activeRun.e1.onDemand.latencyP50Ms }} / {{ activeRun.e1.onDemand.latencyP95Ms }} ms</td>
                  <td>{{ activeRun.e1.onDemand.loadFailureCount }}</td>
                </tr>
                <tr>
                  <td class="py-1.5 text-muted-foreground">全量预注入</td>
                  <td>{{ activeRun.e1.fullPreloaded.inputTokens }}</td>
                  <td>{{ percent.format(activeRun.e1.fullPreloaded.taskSuccessRate) }}</td>
                  <td>{{ activeRun.e1.fullPreloaded.latencyP50Ms }} / {{ activeRun.e1.fullPreloaded.latencyP95Ms }} ms</td>
                  <td>{{ activeRun.e1.fullPreloaded.loadFailureCount }}</td>
                </tr>
              </tbody>
            </table>
          </UiCard>

          <UiCard v-if="activeRun.e2" aria-label="E2 对照结果" class="space-y-4 p-5">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <div class="flex items-center gap-2">
                <h3 class="font-semibold">E2 · 规则引擎与模型估算</h3>
                <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {{ activeRun.e2.baselineSource === 'synthetic_drift' ? '无工具静态对照' : activeRun.e2.baselineSource === 'live_no_tool' ? '无工具 LLM' : '来源未记录' }}
                </span>
              </div>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e2.fixed.sampleCount }} · {{ activeRun.e2.fixed.policySnapshot }}</span>
            </div>
            <VizDumbbellCompare :rows="e2Dumbbell" />
            <table class="w-full border-t border-border pt-2 text-xs tabular-nums">
              <thead class="border-b border-border text-left text-[11px] text-muted-foreground">
                <tr><th class="py-1.5">组别</th><th>金额精确率</th><th>平均分差</th><th>最大分差</th><th>合规准确率</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr>
                  <td class="py-1.5 font-medium">规则计算引擎</td>
                  <td>{{ percent.format(activeRun.e2.ruleEngine.amountExactRate) }}</td>
                  <td>{{ money(activeRun.e2.ruleEngine.meanAbsDiffFen) }}</td>
                  <td>{{ money(activeRun.e2.ruleEngine.maxAbsDiffFen) }}</td>
                  <td>{{ percent.format(activeRun.e2.ruleEngine.complianceAccuracy) }}</td>
                </tr>
                <tr>
                  <td class="py-1.5 text-muted-foreground">静态阈值对照</td>
                  <td>{{ percent.format(activeRun.e2.mentalMathBaseline.amountExactRate) }}</td>
                  <td>{{ money(activeRun.e2.mentalMathBaseline.meanAbsDiffFen) }}</td>
                  <td>{{ money(activeRun.e2.mentalMathBaseline.maxAbsDiffFen) }}</td>
                  <td>{{ percent.format(activeRun.e2.mentalMathBaseline.complianceAccuracy) }}</td>
                </tr>
              </tbody>
            </table>
          </UiCard>

          <UiCard v-if="activeRun.e3" aria-label="E3 对照结果" class="space-y-4 p-5">
            <div class="flex items-baseline justify-between gap-2">
              <h3 class="font-semibold">E3 · 混合检索与纯向量检索</h3>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e3.fixed.sampleCount }} · {{ activeRun.e3.fixed.corpus }}</span>
            </div>
            <VizDumbbellCompare :rows="e3Dumbbell" />
            <table class="w-full border-t border-border pt-2 text-xs tabular-nums">
              <thead class="border-b border-border text-left text-[11px] text-muted-foreground">
                <tr><th class="py-1.5">组别</th><th>Recall@5</th><th>MRR</th><th>引用支持</th><th>版本命中</th><th>拒答 F1</th></tr>
              </thead>
              <tbody class="divide-y divide-border">
                <tr>
                  <td class="py-1.5 font-medium">混合检索与重排</td>
                  <td>{{ activeRun.e3.fullHybridRag.rankedCount === 0 ? '未测' : percent.format(activeRun.e3.fullHybridRag.recallAt5) }}<small v-if="activeRun.e3.fullHybridRag.rankedCount"> ({{ activeRun.e3.fullHybridRag.rankedCount }})</small></td>
                  <td>{{ activeRun.e3.fullHybridRag.rankedCount === 0 ? '未测' : activeRun.e3.fullHybridRag.mrr.toFixed(3) }}</td>
                  <td>{{ percent.format(activeRun.e3.fullHybridRag.citationSupportRate) }}</td>
                  <td>{{ activeRun.e3.fullHybridRag.versionAccuracy == null ? '未测' : percent.format(activeRun.e3.fullHybridRag.versionAccuracy) + ' (' + activeRun.e3.fullHybridRag.versionCount + ')' }}</td>
                  <td>{{ percent.format(activeRun.e3.fullHybridRag.refusalF1) }}</td>
                </tr>
                <tr>
                  <td class="py-1.5 text-muted-foreground">纯向量基线</td>
                  <td>{{ activeRun.e3.vectorOnly.rankedCount === 0 ? '未测' : percent.format(activeRun.e3.vectorOnly.recallAt5) }}<small v-if="activeRun.e3.vectorOnly.rankedCount"> ({{ activeRun.e3.vectorOnly.rankedCount }})</small></td>
                  <td>{{ activeRun.e3.vectorOnly.rankedCount === 0 ? '未测' : activeRun.e3.vectorOnly.mrr.toFixed(3) }}</td>
                  <td>{{ percent.format(activeRun.e3.vectorOnly.citationSupportRate) }}</td>
                  <td>{{ activeRun.e3.vectorOnly.versionAccuracy == null ? '未测' : percent.format(activeRun.e3.vectorOnly.versionAccuracy) + ' (' + activeRun.e3.vectorOnly.versionCount + ')' }}</td>
                  <td>{{ percent.format(activeRun.e3.vectorOnly.refusalF1) }}</td>
                </tr>
              </tbody>
            </table>
          </UiCard>

          <UiCard v-if="activeRun.e4" aria-label="E4 稳定性结果" class="space-y-4 p-5">
            <div class="flex items-baseline justify-between gap-2">
              <h3 class="font-semibold">E4 · 重复运行稳定性 (3 次无缓存)</h3>
              <span class="text-xs text-muted-foreground tabular-nums">样本 {{ activeRun.e4.fixed.sampleCount }} · 分母 {{ activeRun.e4.fixed.rawDenominator }}</span>
            </div>
            <div class="grid grid-cols-3 gap-2.5 text-sm tabular-nums">
              <div class="rounded-lg border border-border bg-muted/40 p-3">
                <div class="text-xs text-muted-foreground">pass@1</div>
                <div class="mt-1 text-xl font-bold">{{ percent.format(activeRun.e4.passAt1) }}</div>
              </div>
              <div class="rounded-lg border border-border bg-muted/40 p-3">
                <div class="text-xs text-muted-foreground">pass^3</div>
                <div class="mt-1 text-xl font-bold text-[#08785D]">{{ percent.format(activeRun.e4.passPower3) }}</div>
              </div>
              <div class="rounded-lg border border-border bg-muted/40 p-3">
                <div class="text-xs text-muted-foreground">三次尝试通过率</div>
                <div class="mt-1.5 font-mono text-xs font-semibold">
                  {{ activeRun.e4.attemptRates.map((r) => percent.format(r)).join(' / ') }}
                </div>
              </div>
            </div>
            <VizSegmentedBar
              :segments="[
                { id: 'stable', label: '三次全通过 (pass^3)', value: Math.round(activeRun.e4.passPower3 * activeRun.e4.fixed.sampleCount), color: '#08785d' },
                { id: 'flaky', label: '单次未通过/降级', value: Math.max(0, activeRun.e4.fixed.sampleCount - Math.round(activeRun.e4.passPower3 * activeRun.e4.fixed.sampleCount)), color: '#b42318' },
              ]"
              :total="activeRun.e4.fixed.sampleCount"
              label="E4 稳定性分布"
            />
            <div v-if="Object.keys(activeRun.e4.failureBreakdown).length" class="text-xs text-[var(--risk)]">
              失败分类：{{ Object.entries(activeRun.e4.failureBreakdown).map(([k, v]) => `${k}: ${v}`).join('，') }}
            </div>
          </UiCard>
        </div>

        <!-- Master-Detail Sample Matrix & Multi-Tab Replay Inspector -->
        <UiCard v-if="activeRun.cases.length" aria-label="评测样本与只读回放" class="space-y-4 p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h3 class="font-semibold">样本明细与只读回放（{{ filteredCases.length }} / {{ activeRun.cases.length }}）</h3>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <div class="relative">
                <Search class="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <input v-model="searchQuery" type="search" placeholder="筛选用例或输入关键词…" class="h-8 w-40 rounded-lg border border-border bg-background pr-2 pl-7 text-xs outline-none" />
              </div>
              <select v-model="engineFilter" aria-label="按执行口径筛选" class="h-8 rounded-lg border border-border bg-background px-2 text-xs">
                <option value="all">全部口径</option>
                <option value="live_llm">在线模型</option>
                <option value="deterministic_engine">规则引擎</option>
                <option value="mock_fixture">本地预设</option>
              </select>
              <div class="flex flex-wrap gap-1">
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
          </div>

          <div class="grid min-w-0 gap-4 lg:grid-cols-[1.35fr_1fr]">
            <div class="max-h-[28rem] min-w-0 overflow-auto rounded-lg border border-border">
              <table class="w-full text-xs">
                <thead class="sticky top-0 z-10 border-b border-border bg-muted text-left text-[11px] text-muted-foreground">
                  <tr>
                    <th class="px-3 py-2">用例</th>
                    <th>划分</th>
                    <th>场景</th>
                    <th>口径</th>
                    <th>Token</th>
                    <th>耗时</th>
                    <th>E4</th>
                    <th class="pr-3 text-right">结果</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-border">
                  <tr
                    v-for="item in filteredCases"
                    :key="item.caseId"
                    class="cursor-pointer hover:bg-muted/60"
                    :class="selectedCase?.caseId === item.caseId ? 'bg-[var(--coral-soft)]/50' : ''"
                    @click="selectedCaseId = item.caseId"
                  >
                    <td class="px-3 py-2 font-mono font-semibold">{{ item.caseId }}</td>
                    <td>{{ item.split }}</td>
                    <td>{{ familyLabels[item.family] }}</td>
                    <td>
                      <span class="rounded px-1.5 py-0.5 text-[10px] font-medium" :class="engineLabels[item.executionKind ?? 'mock_fixture'].cls">
                        {{ item.executionKind ? engineLabels[item.executionKind].label : '来源未记录' }}
                      </span>
                    </td>
                    <td class="tabular-nums">{{ item.inputTokens }} <span class="text-muted-foreground">({{ item.tokenSource }})</span></td>
                    <td class="font-mono tabular-nums">{{ item.latencyMs }}ms</td>
                    <td>
                      <span v-if="attemptsByCase.get(item.caseId)?.length" class="inline-flex gap-1">
                        <span
                          v-for="att in attemptsByCase.get(item.caseId)?.slice(0, 3)"
                          :key="att.attemptId"
                          class="size-2 rounded-full"
                          :class="att.pass ? 'bg-[#08785D]' : 'bg-[var(--risk)]'"
                          :title="`Trial ${att.trial}: ${att.pass ? '通过' : '失败'}`"
                        />
                      </span>
                      <span v-else class="text-muted-foreground">—</span>
                    </td>
                    <td class="pr-3 text-right font-medium" :class="item.pass ? 'text-[#08785D]' : 'text-[var(--risk)]'">
                      {{ item.pass ? '通过' : item.failureCategory ?? '失败' }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div v-if="selectedCase" class="flex flex-col justify-between gap-3 rounded-lg border border-border bg-muted/35 p-4 text-sm">
              <div class="space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="font-mono text-base font-bold">{{ selectedCase.caseId }}</span>
                    <span class="rounded px-1.5 py-0.5 text-[10px] font-medium" :class="engineLabels[selectedCase.executionKind ?? 'mock_fixture'].cls">
                      {{ selectedCase.executionKind ? engineLabels[selectedCase.executionKind].label : '来源未记录' }}
                    </span>
                  </div>
                  <span class="rounded border border-border bg-card px-2 py-0.5 text-xs">只读回放 · 禁用写入</span>
                </div>

                <div v-if="selectedCase.inputSummary || selectedCase.assertionDetail" class="grid gap-1.5 rounded-lg border border-border bg-card p-3 text-xs">
                  <div v-if="selectedCase.inputSummary">
                    <span class="font-semibold text-foreground">测试输入：</span>
                    <span class="text-muted-foreground">{{ selectedCase.inputSummary }}</span>
                  </div>
                  <div v-if="selectedCase.assertionDetail">
                    <span class="font-semibold text-foreground">判定依据：</span>
                    <span class="text-muted-foreground">{{ selectedCase.assertionDetail }}</span>
                  </div>
                </div>

                <div class="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs font-medium">
                  <button type="button" class="rounded-md px-2.5 py-1" :class="inspectorTab === 'replay' ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground'" @click="inspectorTab = 'replay'">回放步骤</button>
                  <button type="button" class="rounded-md px-2.5 py-1" :class="inspectorTab === 'diff' ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground'" @click="inspectorTab = 'diff'">预期与实际对照</button>
                  <button type="button" class="rounded-md px-2.5 py-1" :class="inspectorTab === 'trials' ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground'" @click="inspectorTab = 'trials'">
                    3 次试运行 ({{ selectedCaseTrials.length }})
                  </button>
                </div>

                <div v-if="inspectorTab === 'replay'" class="space-y-2.5 text-xs">
                  <div class="text-muted-foreground">校验项：{{ selectedCase.graderIds.join(', ') }} · {{ selectedCase.graderReason }}</div>
                  <ol class="space-y-1.5 border-t border-border pt-2.5">
                    <li v-for="(step, idx) in selectedCase.replaySteps" :key="idx" class="flex items-start gap-2 rounded bg-card px-2.5 py-1.5">
                      <span class="font-mono font-semibold">{{ idx + 1 }}.</span>
                      <div>
                        <span class="font-medium">{{ step.step }}</span>
                        <span class="ml-1.5 text-muted-foreground">{{ step.detail }}</span>
                      </div>
                    </li>
                  </ol>
                </div>

                <div v-else-if="inspectorTab === 'diff'" class="grid gap-2 text-xs">
                  <div class="rounded border border-[#08785D]/30 bg-[#08785D]/5 p-2.5">
                    <div class="micro-label text-[#08785D]">预期结果</div>
                    <div class="mt-0.5 text-foreground">{{ selectedCase.expectedSummary }}</div>
                  </div>
                  <div class="rounded border p-2.5" :class="selectedCase.pass ? 'border-border bg-card' : 'border-[var(--risk)]/35 bg-[var(--risk)]/5'">
                    <div class="micro-label">实际输出</div>
                    <div class="mt-0.5 text-foreground">{{ selectedCase.actualSummary }}</div>
                  </div>
                  <div v-if="selectedCase.amountDiffFen !== undefined" class="font-mono text-muted-foreground tabular-nums">
                    金额差：{{ money(selectedCase.amountDiffFen) }}
                  </div>
                  <div v-if="selectedCase.requiredEvidenceIds.length" class="font-mono text-muted-foreground">
                    制度锚点：{{ selectedCase.matchedEvidenceIds.join(', ') || '无' }}
                  </div>
                </div>

                <div v-else class="space-y-2 text-xs">
                  <p v-if="!selectedCaseTrials.length" class="text-muted-foreground">该用例未纳入 E4 稳定性三轮测试。</p>
                  <div v-for="att in selectedCaseTrials" :key="att.attemptId" class="flex items-center justify-between rounded border border-border bg-card px-3 py-2 tabular-nums">
                    <span class="font-mono font-semibold">第 {{ att.trial }} 轮</span>
                    <span class="break-all">{{ att.requestedMode ?? '未知' }} → {{ att.actualMode ?? '来源未记录' }} · {{ att.tokenSource }}
                      · {{ att.latencyMs }}ms · {{ att.inputTokens }} Token
                      <br>写入 {{ att.writes ?? '未知' }} · {{ att.effects?.join('、') || (att.effects ? '无副作用' : '副作用未记录') }}</span>
                    <span class="font-semibold" :class="att.pass ? 'text-[#08785D]' : 'text-[var(--risk)]'">
                      {{ att.pass ? '通过' : att.failureCategory ?? '失败' }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </UiCard>
      </template>
    </template>
  </section>
</template>
