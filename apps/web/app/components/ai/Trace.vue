<script setup lang="ts">
import { ArrowUpRight, Clock3, Cpu, RefreshCw, Search, Wrench } from 'lucide-vue-next';
import { traceKinds, traceModes, traceStatuses, type TraceDetail, type TraceFilter, type TraceRun, type TraceSpan } from '@travelflow/shared/ai';

const route = useRoute();
const request = useRequestFetch();
const mode = ref<NonNullable<TraceFilter['mode']> | ''>('');
const status = ref<NonNullable<TraceFilter['status']> | ''>('');
const kind = ref<NonNullable<TraceFilter['kind']> | ''>('');
const viewMode = ref<'waterfall' | 'structure'>('waterfall');
const explorerOpen = ref(typeof route.query.panel === 'string' || typeof route.query.session === 'string');
const query = computed(() => ({ mode: mode.value || undefined, status: status.value || undefined, kind: kind.value || undefined }));
const { data: listing, status: listState, error: listError, refresh: refreshList } = await useAsyncData('trace-runs',
  () => request<{ runs: TraceRun[] }>('/api/ai/trace', { query: query.value }), { watch: [query] });

const selectedRun = computed(() => typeof route.query.run === 'string' ? route.query.run : listing.value?.runs[0]?.runId);
const { data: detail, status: detailState, error: detailError, refresh: refreshDetail } = await useAsyncData(
  () => 'trace-run-' + (selectedRun.value ?? 'empty'),
  async () => ({ detail: selectedRun.value ? await request<TraceDetail>('/api/ai/trace/' + encodeURIComponent(selectedRun.value)) : null }),
);
const run = computed(() => detail.value?.detail?.run);
const spans = computed(() => detail.value?.detail?.spans ?? []);
const selectedSpan = ref(typeof route.query.span === 'string' ? route.query.span : '');
watch(query, () => { if (route.query.run) void navigateTo({ path: '/ai', query: { tab: 'trace' } }, { replace: true }); });
watch([selectedRun, () => route.query.span], () => { selectedSpan.value = typeof route.query.span === 'string' ? route.query.span : ''; viewMode.value = 'waterfall'; });
const span = computed(() => spans.value.find(({ spanId }) => spanId === selectedSpan.value) ?? spans.value[0]);
const previousStage = computed(() => {
  const selected = span.value;
  if (!selected) return undefined;
  return spans.value.slice(0, spans.value.indexOf(selected)).findLast(
    (entry) => entry.revision === selected.revision && entry.candidates !== undefined);
});
const previousRanks = computed(() => new Map(previousStage.value?.candidates?.map(({ anchorId, rank }) => [anchorId, rank])));
const revision = computed(() => span.value?.revision ?? run.value?.revision ?? 1);
const context = computed(() => detail.value?.detail?.contexts.find((entry) => entry.revision === revision.value));

const ragStages = computed(() => spans.value
  .filter((entry) => entry.candidateCount !== undefined)
  .map((entry) => ({ stage: entry.kind, label: phaseLabels[entry.kind], count: entry.candidateCount ?? 0, errorCode: entry.errorCode })));

const summaryMetrics = computed(() => {
  const runs = listing.value?.runs ?? [];
  const total = runs.length;
  const succeeded = runs.filter((item) => item.status === 'succeeded').length;
  const issues = runs.filter((item) => item.status === 'failed' || item.status === 'interrupted' || item.status === 'needs_review').length;
  const durations = runs.map((item) => Math.max(0, Date.parse(item.updatedAt) - Date.parse(item.startAt)));
  const avgMs = durations.length ? Math.round(durations.reduce((sum, val) => sum + val, 0) / durations.length) : 0;
  return { total, succeeded, issues, avgMs, successRate: total ? Math.round((succeeded / total) * 100) : 0 };
});

const tokenSegments = computed(() => {
  const est = context.value?.estimates;
  if (!est) return null;
  const activeTotal = Math.max(1, est.skill + est.historyAfter + est.evidence + est.tools);
  const saved = est.historyBefore > est.historyAfter ? est.historyBefore - est.historyAfter : 0;
  const compressionPct = est.historyBefore > 0 ? Math.round((saved / est.historyBefore) * 100) : 0;
  return {
    activeTotal,
    saved,
    compressionPct,
    parts: [
      { key: 'skill', label: 'Skill', value: est.skill, pct: Math.round((est.skill / activeTotal) * 100), color: 'bg-primary' },
      { key: 'historyAfter', label: '对话历史', value: est.historyAfter, pct: Math.round((est.historyAfter / activeTotal) * 100), color: 'bg-[#08785D]' },
      { key: 'evidence', label: '证据引用', value: est.evidence, pct: Math.round((est.evidence / activeTotal) * 100), color: 'bg-[#875100]' },
      { key: 'tools', label: '工具定义', value: est.tools, pct: Math.round((est.tools / activeTotal) * 100), color: 'bg-foreground/65' },
    ],
  };
});

const phaseLabels: Record<TraceSpan['kind'], string> = {
  travel: '差旅运行', policy: '制度问答', steering: '行程纠偏', trip_calculation: '行程试算', tool: '工具调用',
  receipt_extraction: '凭证识别', filter: '适用范围过滤', lexical: '词法检索', vector: '向量检索',
  fusion: '候选融合', rerank: '重排', coverage: '证据覆盖', retry: '补检',
  user_input: '用户输入', llm: '模型调用', render: '界面渲染',
};
const modeLabels: Record<TraceRun['mode'], string> = { mock: '本地基线', replay: '沙盒回放', live: '在线模型', local: '本机处理', unknown: '处理中' };
const statuses: Record<TraceSpan['status'], string> = {
  running: '运行中', waiting_approval: '待审批', succeeded: '已完成', needs_review: '待人工核对', failed: '失败', interrupted: '已中断',
  cancelled: '已取消', superseded: '已被新修订替代', pending: '待执行', skipped: '已跳过',
};
const kindLabels = { travel: '差旅助手', policy: '制度问答', receipt: '凭证识别' };
const coverageLabels = { supported: '证据充分', partial: '部分支持', conflicted: '证据冲突', unsupported: '证据不足' };
const tokenLabels = { skill: 'Skill', historyBefore: '压缩前对话', historyAfter: '压缩后对话', evidence: '证据引用', tools: '工具定义' };
const kindOptions = computed(() => [{ value: '', label: '全部类型' },
  ...traceKinds.map((item) => ({ value: item, label: kindLabels[item] }))]);
const modeOptions = computed(() => [{ value: '', label: '全部模式' },
  ...traceModes.map((item) => ({ value: item, label: modeLabels[item] }))]);
const statusOptions = computed(() => [{ value: '', label: '全部结果' },
  ...traceStatuses.map((item) => ({ value: item, label: statuses[item] }))]);

const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const timestamp = (value: string) => time.format(new Date(value));
const duration = (entry: TraceSpan) => entry.endAt ? Math.max(0, Date.parse(entry.endAt) - Date.parse(entry.startAt)) : null;
const runDuration = (entry: TraceRun) => Math.max(0, Date.parse(entry.updatedAt) - Date.parse(entry.startAt));
const start = computed(() => run.value ? Math.min(Date.parse(run.value.startAt), ...spans.value.map((entry) => Date.parse(entry.startAt))) : 0);
const width = computed(() => run.value ? Math.max(1, Date.parse(run.value.updatedAt) - start.value,
  ...spans.value.map((entry) => Date.parse(entry.endAt ?? entry.startAt) - start.value)) : 1);
function bar(entry: TraceSpan) {
  return { left: (100 * (Date.parse(entry.startAt) - start.value) / width.value) + '%',
    width: Math.max(2, 100 * (duration(entry) ?? 0) / width.value) + '%' };
}
function spanBarTone(entry: TraceSpan) {
  if (entry.status === 'failed') return 'bg-[var(--risk)]';
  if (entry.status === 'superseded') return 'bg-muted-foreground/50';
  if (entry.kind === 'tool' || entry.kind === 'trip_calculation') return 'bg-[#08785D]';
  if (entry.parentSpanId) return 'bg-primary/65';
  return 'bg-primary';
}
function rankDelta(anchorId: string, currentRank: number) {
  const prev = previousRanks.value.get(anchorId);
  if (prev === undefined) return { text: '新进', tone: 'text-primary' };
  const diff = prev - currentRank;
  if (diff > 0) return { text: `↑${diff}`, tone: 'text-[var(--success)]' };
  if (diff < 0) return { text: `↓${Math.abs(diff)}`, tone: 'text-[var(--pending)]' };
  return { text: '—', tone: 'text-muted-foreground' };
}
async function refresh() {
  await refreshList();
  if (selectedRun.value) await refreshDetail();
}
async function selectRun(id: string) {
  await navigateTo({ path: '/ai', query: { tab: 'trace', run: id } }, { replace: true });
}
</script>

<template>
  <div class="grid gap-4">
    <div class="flex justify-end">
      <UiButton variant="outline" @click="explorerOpen = true">打开调用工作台</UiButton>
    </div>
    <AiTraceExplorer v-model:open="explorerOpen" :filters="query" :initial-run="selectedRun" />
    <UiCard v-if="listing" as="section" aria-label="Trace 运行概览" class="grid grid-cols-2 gap-px overflow-hidden bg-border md:grid-cols-4">
      <div class="bg-card px-4 py-3">
        <p class="text-xs text-muted-foreground">最近匹配的运行</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums">{{ summaryMetrics.total }} 条</p>
      </div>
      <div class="bg-card px-4 py-3">
        <p class="text-xs text-muted-foreground">完成率</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums">{{ summaryMetrics.successRate }}%
          <span class="text-xs font-normal text-muted-foreground">({{ summaryMetrics.succeeded }}/{{ summaryMetrics.total }})</span>
        </p>
      </div>
      <div class="bg-card px-4 py-3">
        <p class="text-xs text-muted-foreground">平均记录跨度</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums">{{ summaryMetrics.avgMs.toLocaleString() }} ms</p>
      </div>
      <div class="bg-card px-4 py-3">
        <p class="text-xs text-muted-foreground">异常 / 待核对</p>
        <p class="mt-0.5 text-lg font-semibold tabular-nums" :class="summaryMetrics.issues ? 'text-[var(--risk)]' : ''">
          {{ summaryMetrics.issues }} 条
        </p>
      </div>
    </UiCard>

    <section class="grid items-start gap-4 lg:grid-cols-[minmax(16rem,20rem)_minmax(0,1fr)]" aria-label="Trace 运行诊断">
      <UiCard class="min-w-0 p-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold">运行记录</h2>
          <UiButton variant="outline" size="icon" aria-label="刷新运行记录" :disabled="listState === 'pending' || detailState === 'pending'" @click="refresh">
            <RefreshCw class="size-4" />
          </UiButton>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
          <UiChoice v-model="kind" label="类型" :options="kindOptions" />
          <UiChoice v-model="mode" label="模式" :options="modeOptions" />
          <UiChoice v-model="status" label="结果" :options="statusOptions" />
        </div>
        <p v-if="listError" role="alert" class="mt-4 text-sm text-[var(--risk)]">读取运行记录失败，请刷新。</p>
        <p v-else-if="listState === 'pending'" role="status" class="mt-4 text-sm text-muted-foreground">正在读取运行记录</p>
        <p v-else-if="!listing?.runs.length" class="mt-4 text-sm text-muted-foreground">没有符合条件的运行。</p>
        <ul v-else class="mt-4 grid max-h-[36rem] gap-1.5 overflow-auto pr-1">
          <li v-for="item in listing.runs" :key="item.runId">
            <button type="button" :aria-pressed="item.runId === selectedRun"
              class="grid w-full gap-1 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:border-ring focus-visible:outline-none"
              :class="item.runId === selectedRun ? 'border-primary bg-[var(--coral-soft)]' : 'border-transparent hover:border-border hover:bg-muted/50'"
              @click="selectRun(item.runId)">
              <span class="flex items-center justify-between gap-2 text-sm font-medium">
                <span>{{ kindLabels[item.kind] }}</span>
                <span class="flex items-center gap-1.5 text-[11px]">
                  <span v-if="item.revision > 1" class="rounded bg-background px-1.5 py-0.5 font-mono text-primary">rev {{ item.revision }}</span>
                  <span class="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">{{ modeLabels[item.mode] }}</span>
                </span>
              </span>
              <span class="flex items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>{{ timestamp(item.updatedAt) }} · {{ statuses[item.status] }}</span>
                <span>{{ runDuration(item).toLocaleString() }} ms</span>
              </span>
            </button>
          </li>
        </ul>
      </UiCard>

      <UiCard v-if="detailError" class="p-5" role="alert">
        {{ detailError.statusCode === 404 ? '该运行已过期或不可见。' : '读取运行详情失败，请刷新。' }}
      </UiCard>
      <UiCard v-else-if="detailState === 'pending'" class="p-5" role="status">正在读取运行详情</UiCard>
      <div v-else-if="run" class="grid min-w-0 gap-4">
        <UiCard class="min-w-0 p-4 sm:p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-lg font-semibold">{{ kindLabels[run.kind] }}瀑布图</h2>
                <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{{ modeLabels[run.mode] }}</span>
                <span class="rounded bg-muted px-2 py-0.5 text-xs font-medium" :class="run.status === 'failed' ? 'text-[var(--risk)]' : 'text-foreground'">
                  {{ statuses[run.status] }}
                </span>
              </div>
              <p class="mt-1 text-xs text-muted-foreground tabular-nums">
                第 {{ run.revision }} 次修订／尝试 · 共 {{ spans.length }} 个阶段 · 记录跨度 {{ runDuration(run).toLocaleString() }} ms
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <div v-if="ragStages.length || run.kind === 'travel'" class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="tablist" aria-label="Trace 视图切换">
                <button type="button" role="tab" :aria-selected="viewMode === 'waterfall'" class="rounded-md px-2.5 py-1 transition-colors"
                  :class="viewMode === 'waterfall' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'" @click="viewMode = 'waterfall'">
                  瀑布时序
                </button>
                <button type="button" role="tab" :aria-selected="viewMode === 'structure'" class="rounded-md px-2.5 py-1 transition-colors"
                  :class="viewMode === 'structure' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'" @click="viewMode = 'structure'">
                  {{ run.kind === 'policy' ? '检索漏斗' : '依赖概览' }}
                </button>
              </div>
              <NuxtLink v-if="detail?.detail?.workbenchSignInUrl" :to="detail.detail.workbenchSignInUrl"
                class="flex items-center gap-1 text-sm text-primary underline underline-offset-4">用员工账号打开分支 <ArrowUpRight class="size-4" /></NuxtLink>
            </div>
          </div>

          <AiReplay v-if="span" :key="run.runId" :run="run" :spans="spans" :current="span" :runs="listing?.runs ?? []" @select="selectedSpan = $event" />
          <p v-if="selectedSpan && span?.spanId !== selectedSpan" class="text-sm">指定步骤缺失，已定位到首个可读步骤。</p>
          <template v-if="viewMode === 'waterfall'">
            <div class="mt-4 grid grid-cols-[minmax(7rem,10.5rem)_1fr_auto] items-center gap-2 border-b border-border pb-2 text-[11px] text-muted-foreground tabular-nums">
              <span>阶段 / 修订</span>
              <div class="flex justify-between">
                <span>0 ms</span>
                <span>{{ Math.round(width / 2).toLocaleString() }} ms</span>
                <span>{{ width.toLocaleString() }} ms</span>
              </div>
              <span class="min-w-12 text-right">耗时</span>
            </div>
            <ul class="mt-2 grid gap-1">
              <li v-for="entry in spans" :key="entry.spanId">
                <button type="button" :aria-pressed="entry.spanId === span?.spanId" @click="selectedSpan = entry.spanId"
                  class="grid min-h-10 w-full grid-cols-[minmax(7rem,10.5rem)_1fr_auto] items-center gap-2 rounded-lg px-2 text-left text-xs hover:bg-muted focus-visible:outline-primary sm:text-sm"
                  :class="entry.spanId === span?.spanId ? 'bg-[var(--coral-soft)]' : ''">
                  <span class="flex min-w-0 items-center gap-1.5" :class="entry.parentSpanId ? 'border-l-2 border-border pl-2.5 text-muted-foreground' : 'font-medium text-foreground'">
                    <Wrench v-if="entry.kind === 'tool' || entry.kind === 'trip_calculation'" class="size-3.5 shrink-0 text-[#08785D]" aria-hidden="true" />
                    <Search v-else-if="entry.candidateCount !== undefined" class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <Cpu v-else class="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <span class="truncate">{{ phaseLabels[entry.kind] }}</span>
                    <span v-if="!entry.parentSpanId && entry.revision > 1" class="shrink-0 rounded bg-muted px-1 text-[10px] text-primary">r{{ entry.revision }}</span>
                  </span>
                  <span class="relative h-3.5 overflow-hidden rounded bg-muted/60" aria-hidden="true">
                    <span class="absolute inset-y-0 left-1/2 w-px bg-border/80" />
                    <span class="absolute top-0.5 bottom-0.5 min-w-1 max-w-full rounded-sm" :class="spanBarTone(entry)" :style="bar(entry)" />
                  </span>
                  <span class="min-w-16 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {{ duration(entry) === null ? '未记录' : `${duration(entry)} ms` }}
                    <span v-if="duration(entry) !== null" class="ml-1 text-[10px] text-muted-foreground/75">({{ Math.round(((duration(entry) ?? 0) / width) * 100) }}%)</span>
                  </span>
                </button>
              </li>
            </ul>
            <p v-if="!spans.length" class="mt-3 text-sm text-muted-foreground">这个运行暂无可查看的阶段。</p>
          </template>

          <div v-else class="mt-4">
            <PolicyRagFunnel v-if="run.kind === 'policy' && ragStages.length" :stages="ragStages" />
            <TripDependencyGraph v-else-if="run.kind === 'travel'" />
            <p v-else class="text-sm text-muted-foreground">当前运行无结构化阶段视图。</p>
          </div>
        </UiCard>

        <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18.5rem]">
          <UiCard v-if="span" class="min-w-0 p-4 sm:p-5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="font-semibold">{{ span.summary?.actionLabel ?? phaseLabels[span.kind] }}</h3>
                <p v-if="span.summary?.actionLabel" class="text-[11px] text-muted-foreground">{{ phaseLabels[span.kind] }}</p>
              </div>
              <span class="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">{{ statuses[span.status] }}</span>
            </div>
            <p class="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground tabular-nums">
              <Clock3 class="size-4" />第 {{ span.revision }} 次修订／尝试
              <span v-if="duration(span) !== null">· 耗时 {{ duration(span) }} ms</span>
            </p>
            <p v-if="span.provider" class="mt-2 text-sm">来源 {{ span.provider }}<span v-if="span.fallbackFrom"> · 从 {{ span.fallbackFrom }} 降级</span></p>
            <div v-if="span.kind === 'llm'" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-muted-foreground">
              <span>第 {{ span.attempt ?? 1 }} 次调用</span>
              <span v-if="span.totalTokens">输入 {{ span.inputTokens ?? '未采集' }} · 输出 {{ span.outputTokens ?? '未采集' }} · 合计 {{ span.totalTokens }}</span>
              <span v-else>{{ span.endAt ? '用量未采集' : '用量待采集' }}</span>
              <span v-if="span.cacheReadTokens">缓存读 {{ span.cacheReadTokens }}</span>
              <span v-if="span.firstPublicAt">首片段 {{ Math.max(0, Date.parse(span.firstPublicAt) - Date.parse(span.startAt)) }} ms</span>
            </div>
            <p v-if="span.errorCode" class="mt-2 break-all text-sm text-[var(--risk)]">错误码 {{ span.errorCode }}</p>

            <!-- Structured sanitized execution summary -->
            <div v-if="span.summary" class="mt-3 grid gap-2.5 text-xs">
              <div v-if="span.summary.inputs?.length" class="rounded-lg border border-border bg-muted/35 p-3">
                <div class="mb-1.5 font-semibold text-foreground">输入参数</div>
                <dl class="grid gap-1 sm:grid-cols-2">
                  <div v-for="item in span.summary.inputs" :key="item.label" class="flex flex-wrap gap-1.5">
                    <dt class="text-muted-foreground">{{ item.label }}：</dt>
                    <dd class="font-medium text-foreground">{{ item.value }}</dd>
                  </div>
                </dl>
              </div>
              <div v-if="span.summary.rules?.length" class="flex flex-wrap items-center gap-1.5">
                <span class="text-muted-foreground">判定依据：</span>
                <span v-for="ruleId in span.summary.rules" :key="ruleId" class="rounded border border-border bg-card px-2 py-0.5 font-mono text-[11px] text-foreground">
                  {{ ruleId }}
                </span>
              </div>
              <div v-if="span.summary.outputs?.length" class="rounded-lg border border-[#08785D]/25 bg-[#08785D]/5 p-3">
                <div class="mb-1.5 font-semibold text-[#08785D]">执行结果</div>
                <dl class="grid gap-1 sm:grid-cols-2">
                  <div v-for="item in span.summary.outputs" :key="item.label" class="flex flex-wrap gap-1.5">
                    <dt class="text-muted-foreground">{{ item.label }}：</dt>
                    <dd class="font-semibold text-foreground tabular-nums">{{ item.value }}</dd>
                  </div>
                </dl>
              </div>
            </div>
            <p class="mt-3 text-xs text-muted-foreground">后续影响 · {{ span.summary?.note ?? (span.status === 'superseded' ? '后续判断请使用新修订' : span.errorCode ? '请核对错误与后续恢复点' : '回放仅查看记录，不执行工具或审批') }}</p>
            <template v-if="span.candidateCount !== undefined">
              <p class="mt-3 text-sm">候选 {{ span.candidateCount }} 条<span v-if="span.coverage"> · {{ coverageLabels[span.coverage] }}</span></p>
              <p v-if="previousStage" class="mt-1 text-xs text-muted-foreground">与{{ phaseLabels[previousStage.kind] }}比较（{{ previousStage.candidateCount }} 条）</p>
              <div v-if="span.candidates?.length" class="mt-2 overflow-x-auto rounded-lg border border-border">
                <table class="w-full text-left text-xs">
                  <thead class="border-b border-border bg-muted/50 text-muted-foreground">
                    <tr>
                      <th scope="col" class="px-2.5 py-2">排名</th>
                      <th v-if="previousStage" scope="col" class="px-2">上阶段</th>
                      <th v-if="previousStage" scope="col" class="px-2">变化</th>
                      <th scope="col" class="px-2">版本</th>
                      <th scope="col" class="px-2.5">条款锚点</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-border/60 tabular-nums">
                    <tr v-for="candidate in span.candidates" :key="candidate.anchorId">
                      <td class="px-2.5 py-2 font-medium">{{ candidate.rank }}</td>
                      <td v-if="previousStage" class="px-2">{{ previousRanks.get(candidate.anchorId) ?? '—' }}</td>
                      <td v-if="previousStage" class="px-2 font-medium" :class="rankDelta(candidate.anchorId, candidate.rank).tone">
                        {{ rankDelta(candidate.anchorId, candidate.rank).text }}
                      </td>
                      <td class="px-2">{{ candidate.versionId }}</td>
                      <td class="px-2.5 break-all">{{ candidate.anchorId }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
          </UiCard>

          <UiCard class="p-4 sm:p-5">
            <h3 class="font-semibold">上下文 Token</h3>
            <p class="mt-1 text-xs text-muted-foreground">估算按字符折算，实际值由模型服务回传。</p>

            <div v-if="tokenSegments" class="mt-3 grid gap-2">
              <div class="flex h-2.5 overflow-hidden rounded-full bg-muted" role="presentation">
                <div v-for="seg in tokenSegments.parts.filter((item) => item.value > 0)" :key="seg.key" :class="seg.color"
                  :style="{ width: `${Math.max(seg.pct, 2)}%` }" :title="`${seg.label} ${seg.value}`" />
              </div>
              <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                <span v-for="seg in tokenSegments.parts" :key="seg.key" class="inline-flex items-center gap-1">
                  <span class="size-2 rounded-full" :class="seg.color" />{{ seg.label }} {{ seg.pct }}%
                </span>
              </div>
              <div v-if="tokenSegments.saved > 0" class="rounded-lg bg-muted/50 px-2.5 py-2 text-xs text-foreground tabular-nums">
                历史压缩节省 {{ tokenSegments.compressionPct }}%（{{ context?.estimates?.historyBefore }} → {{ context?.estimates?.historyAfter }}）
              </div>
            </div>

            <dl class="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
              <div v-for="(label, key) in tokenLabels" :key="key" class="flex justify-between gap-2">
                <dt class="text-muted-foreground">{{ label }}</dt>
                <dd class="font-medium tabular-nums">{{ context?.estimates?.[key] ?? '不可用' }}</dd>
              </div>
            </dl>
            <p class="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
              模型实测 {{ context?.provider ? `${context.provider.totalTokens.toLocaleString()} · ${context.provider.measuredRequests} 次检索` : '不可用' }}
              <span v-if="context?.provider?.unmeasuredRequests"> · {{ context.provider.unmeasuredRequests }} 次未回传用量</span>
            </p>
          </UiCard>
        </div>
      </div>
      <UiCard v-else class="p-5"><h2 class="font-semibold">选择一条运行查看详情</h2></UiCard>
    </section>
  </div>
</template>
