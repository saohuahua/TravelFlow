<script setup lang="ts">
import { ArrowUpRight, Clock3, RefreshCw } from 'lucide-vue-next';
import { traceKinds, traceModes, traceStatuses, type TraceDetail, type TraceFilter, type TraceRun, type TraceSpan } from '@travelflow/shared/ai';

const route = useRoute();
const request = useRequestFetch();
const mode = ref<NonNullable<TraceFilter['mode']> | ''>('');
const status = ref<NonNullable<TraceFilter['status']> | ''>('');
const kind = ref<NonNullable<TraceFilter['kind']> | ''>('');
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
const selectedSpan = ref('');
watch(query, () => { if (route.query.run) void navigateTo({ path: '/ai', query: { tab: 'trace' } }, { replace: true }); });
watch(selectedRun, () => { selectedSpan.value = ''; });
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
const phaseLabels: Record<TraceSpan['kind'], string> = {
  travel: '差旅运行', policy: '制度问答', steering: '行程纠偏', trip_calculation: '行程试算', tool: '工具调用',
  receipt_extraction: '凭证识别', filter: '适用范围过滤', lexical: '词法检索', vector: '向量检索',
  fusion: '候选融合', rerank: '重排', coverage: '证据覆盖', retry: '补检',
};
const modeLabels: Record<TraceRun['mode'], string> = { mock: 'Mock', replay: 'Replay', live: 'Live', local: '本机处理', unknown: '处理中' };
const statuses: Record<TraceSpan['status'], string> = {
  running: '运行中', waiting_approval: '待审批', succeeded: '已完成', needs_review: '待人工核对', failed: '失败', interrupted: '已中断',
  cancelled: '已取消', superseded: '已被新修订替代', pending: '待执行', skipped: '已跳过',
};
const kindLabels = { travel: '差旅助手', policy: '制度问答', receipt: '凭证识别' };
const coverageLabels = { supported: '证据充分', partial: '部分支持', conflicted: '证据冲突', unsupported: '证据不足' };
const tokenLabels = { skill: 'Skill', historyBefore: '压缩前对话', historyAfter: '压缩后对话', evidence: '证据引用', tools: '工具定义' };

const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const timestamp = (value: string) => time.format(new Date(value));
const duration = (entry: TraceSpan) => entry.endAt ? Math.max(0, Date.parse(entry.endAt) - Date.parse(entry.startAt)) : null;
const start = computed(() => run.value ? Math.min(Date.parse(run.value.startAt), ...spans.value.map((entry) => Date.parse(entry.startAt))) : 0);
const width = computed(() => run.value ? Math.max(1, Date.parse(run.value.updatedAt) - start.value,
  ...spans.value.map((entry) => Date.parse(entry.endAt ?? entry.startAt) - start.value)) : 1);
function bar(entry: TraceSpan) {
  return { left: (100 * (Date.parse(entry.startAt) - start.value) / width.value) + '%',
    width: (100 * (duration(entry) ?? 0) / width.value) + '%' };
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
  <section class="grid items-start gap-4 lg:grid-cols-[minmax(15rem,19rem)_minmax(0,1fr)]" aria-label="Trace 运行诊断">
    <UiCard class="min-w-0 p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-semibold">运行记录</h2>
        <UiButton variant="outline" size="icon" aria-label="刷新运行记录" :disabled="listState === 'pending' || detailState === 'pending'" @click="refresh">
          <RefreshCw class="size-4" />
        </UiButton>
      </div>
      <div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
        <label class="grid gap-1 text-xs text-muted-foreground">类型
          <select v-model="kind" class="min-h-9 rounded-lg border border-border bg-background px-1.5 text-foreground">
            <option value="">全部类型</option><option v-for="item in traceKinds" :key="item" :value="item">{{ kindLabels[item] }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">模式
          <select v-model="mode" class="min-h-9 rounded-lg border border-border bg-background px-1.5 text-foreground">
            <option value="">全部模式</option><option v-for="item in traceModes" :key="item" :value="item">{{ modeLabels[item] }}</option>
          </select>
        </label>
        <label class="grid gap-1 text-xs text-muted-foreground">结果
          <select v-model="status" class="min-h-9 rounded-lg border border-border bg-background px-1.5 text-foreground">
            <option value="">全部结果</option><option v-for="item in traceStatuses" :key="item" :value="item">{{ statuses[item] }}</option>
          </select>
        </label>
      </div>
      <p v-if="listError" role="alert" class="mt-4 text-sm text-[var(--risk)]">读取运行记录失败，请刷新。</p>
      <p v-else-if="listState === 'pending'" role="status" class="mt-4 text-sm text-muted-foreground">正在读取运行记录</p>
      <p v-else-if="!listing?.runs.length" class="mt-4 text-sm text-muted-foreground">没有符合条件的运行。</p>
      <ul v-else class="mt-4 grid max-h-[36rem] gap-1 overflow-auto pr-1">
        <li v-for="item in listing.runs" :key="item.runId">
          <button type="button" :aria-pressed="item.runId === selectedRun"
            class="grid w-full gap-1 rounded-xl border border-transparent px-3 py-2.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
            :class="item.runId === selectedRun ? 'bg-[var(--coral-soft)]' : ''" @click="selectRun(item.runId)">
            <span class="flex items-center justify-between gap-2 text-sm font-medium">
              {{ kindLabels[item.kind] }}<span class="text-xs">{{ modeLabels[item.mode] }}</span>
            </span>
            <span class="text-xs text-muted-foreground">{{ timestamp(item.updatedAt) }} · {{ statuses[item.status] }}</span>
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
            <h2 class="text-lg font-semibold">{{ kindLabels[run.kind] }}瀑布图</h2>
            <p class="mt-1 text-xs text-muted-foreground">{{ modeLabels[run.mode] }} · {{ statuses[run.status] }} · 第 {{ run.revision }} 次修订／尝试</p>
          </div>
          <NuxtLink v-if="detail?.detail?.workbenchSignInUrl" :to="detail.detail.workbenchSignInUrl"
            class="flex items-center gap-1 text-sm text-primary underline underline-offset-4">用员工账号打开分支 <ArrowUpRight class="size-4" /></NuxtLink>
        </div>
        <div class="mt-4 flex justify-between gap-2 border-b border-border pb-2 text-xs text-muted-foreground">
          <span>{{ timestamp(run.startAt) }}</span><span>{{ width.toLocaleString() }} ms</span>
        </div>
        <ul class="mt-2 grid gap-1">
          <li v-for="entry in spans" :key="entry.spanId">
            <button type="button" :aria-pressed="entry.spanId === span?.spanId" @click="selectedSpan = entry.spanId"
              class="grid min-h-10 w-full grid-cols-[minmax(6rem,9rem)_1fr_auto] items-center gap-2 rounded-lg px-2 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary sm:text-sm"
              :class="entry.spanId === span?.spanId ? 'bg-[var(--coral-soft)]' : ''">
              <span :class="entry.parentSpanId ? 'pl-2 text-muted-foreground' : 'font-medium'">{{ phaseLabels[entry.kind] }}</span>
              <span class="relative h-2.5 rounded bg-background" aria-hidden="true">
                <span class="absolute h-full min-w-1 max-w-full rounded-sm"
                  :class="entry.status === 'failed' ? 'bg-[var(--risk)]' : entry.parentSpanId ? 'bg-primary/55' : 'bg-primary'"
                  :style="bar(entry)" />
              </span>
              <span class="min-w-12 text-right tabular-nums text-muted-foreground">{{ duration(entry) === null ? '进行中' : `${duration(entry)} ms` }}</span>
            </button>
          </li>
        </ul>
        <p v-if="!spans.length" class="mt-3 text-sm text-muted-foreground">这个运行暂无可查看的阶段。</p>
      </UiCard>
      <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <UiCard v-if="span" class="min-w-0 p-4 sm:p-5">
          <h3 class="font-semibold">{{ phaseLabels[span.kind] }}</h3>
          <p class="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Clock3 class="size-4" />第 {{ span.revision }} 次修订／尝试 · {{ statuses[span.status] }}
          </p>
          <p v-if="span.provider" class="mt-2 text-sm">来源 {{ span.provider }}<span v-if="span.fallbackFrom"> · 从 {{ span.fallbackFrom }} 降级</span></p>
          <p v-if="span.errorCode" class="mt-2 break-all text-sm text-[var(--risk)]">错误码 {{ span.errorCode }}</p>
          <template v-if="span.candidateCount !== undefined">
            <p class="mt-3 text-sm">候选 {{ span.candidateCount }} 条<span v-if="span.coverage"> · {{ coverageLabels[span.coverage] }}</span></p>
            <p v-if="previousStage" class="mt-1 text-xs text-muted-foreground">与{{ phaseLabels[previousStage.kind] }}比较（{{ previousStage.candidateCount }} 条）</p>
            <div v-if="span.candidates?.length" class="mt-2 overflow-x-auto">
              <table class="w-full text-left text-xs">
                <thead class="border-b border-border text-muted-foreground">
                  <tr><th scope="col" class="py-2 pr-2">排名</th><th v-if="previousStage" scope="col" class="pr-2">上阶段</th><th scope="col" class="pr-2">版本</th><th scope="col">条款锚点</th></tr>
                </thead>
                <tbody>
                  <tr v-for="candidate in span.candidates" :key="candidate.anchorId" class="border-b border-border/60">
                    <td class="py-2 pr-2">{{ candidate.rank }}</td><td v-if="previousStage" class="pr-2">{{ previousRanks.get(candidate.anchorId) ?? '—' }}</td><td class="pr-2">{{ candidate.versionId }}</td><td class="break-all">{{ candidate.anchorId }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>
        </UiCard>
        <UiCard class="p-4 sm:p-5">
          <h3 class="font-semibold">上下文 Token</h3>
          <p class="mt-2 text-xs text-muted-foreground">估算按字符折算，实际值由模型服务回传。</p>
          <dl class="mt-2 space-y-1.5 text-sm">
            <div v-for="(label, key) in tokenLabels" :key="key" class="flex justify-between gap-2">
              <dt>{{ label }}</dt><dd class="tabular-nums">{{ context?.estimates?.[key] ?? '不可用' }}</dd>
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
</template>
