<script setup lang="ts">
import { ArrowRight, FlaskConical, RotateCcw } from 'lucide-vue-next';
import type { SandboxDatasetId, SandboxDraft, SandboxListing, SandboxProposal, SandboxRun } from '@travelflow/shared/sandbox';
import { money, moneyChange } from '~/lib/ui';

const props = defineProps<{ canRun: boolean }>();
const route = useRoute();
const request = useRequestFetch();
const endpoint = '/api/ai/sandbox';
const { data: listing, error: listError, refresh } = await useAsyncData('sandbox-list', () => request<SandboxListing>(endpoint));
const example = '把深圳一线城市 P5–P6 的住宿限额从 500 元降到 450 元/晚';
const instruction = ref(example);
const selectedDatasetId = ref<SandboxDatasetId>('lodging-replay-v1');
const structuredCityTier = ref<1 | 2>(1);
const structuredLevelBand = ref<'P3-P4' | 'P5-P6' | 'P7-P8'>('P5-P6');
const structuredCapYuan = ref(450);
const useStructuredInput = ref(false);
const preview = ref<SandboxProposal>();
const selectedDraft = ref(listing.value?.drafts[0]?.id ?? '');
const runId = computed(() => typeof route.query.run === 'string' ? route.query.run : listing.value?.runs[0]?.id);
const { data: detail, error: detailError, status: detailStatus } = await useAsyncData(
  () => 'sandbox-run-' + (runId.value ?? 'empty'), async () => ({
    run: runId.value ? await request<SandboxRun>(endpoint + '/runs/' + encodeURIComponent(runId.value)) : null,
  }),
);
const pending = ref<'preview' | 'confirm' | 'run'>();
const message = ref('');
const failure = ref('');
const confirmKey = ref('');
const attempt = ref<{ draftId: string; key: string }>();
const draft = computed(() => listing.value?.drafts.find(({ id }) => id === selectedDraft.value));
const run = computed(() => detail.value?.run);
const metrics = computed(() => run.value?.result.metrics);
const activeSample = ref('');
const outcomeFilter = ref<'all' | 'new' | 'still' | 'recovered' | 'ok'>('all');
watch(runId, () => { activeSample.value = ''; outcomeFilter.value = 'all'; });
const sample = computed(() => run.value?.result.rows.find(({ sampleId }) => sampleId === activeSample.value));
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const levelSummary = (proposal: SandboxProposal) => proposal.target.levels.join('–') + ' · ' + (proposal.target.tier === 1 ? '一线城市' : '二线城市');

type RowItem = SandboxRun['result']['rows'][number];
const outcomeOf = (entry: RowItem) => entry.newExceeded && !entry.oldExceeded
  ? 'new'
  : entry.newExceeded
    ? 'still'
    : entry.oldExceeded
      ? 'recovered'
      : 'ok';

const filteredRows = computed(() => {
  const rows = run.value?.result.rows ?? [];
  if (outcomeFilter.value === 'all') return rows;
  return rows.filter((entry) => outcomeOf(entry) === outcomeFilter.value);
});

const outcomeCounts = computed(() => {
  const rows = run.value?.result.rows ?? [];
  return {
    all: rows.length,
    new: rows.filter((entry) => outcomeOf(entry) === 'new').length,
    still: rows.filter((entry) => outcomeOf(entry) === 'still').length,
    recovered: rows.filter((entry) => outcomeOf(entry) === 'recovered').length,
    ok: rows.filter((entry) => outcomeOf(entry) === 'ok').length,
  };
});

const priceBuckets = computed(() => {
  const rows = run.value?.result.rows ?? [];
  const map = new Map<number, { priceFen: number; count: number; oldExceeded: number; newExceeded: number; newlyExceeded: number }>();
  for (const row of rows) {
    const existing = map.get(row.actualFen) ?? { priceFen: row.actualFen, count: 0, oldExceeded: 0, newExceeded: 0, newlyExceeded: 0 };
    existing.count++;
    if (row.oldExceeded) existing.oldExceeded++;
    if (row.newExceeded) existing.newExceeded++;
    if (row.newExceeded && !row.oldExceeded) existing.newlyExceeded++;
    map.set(row.actualFen, existing);
  }
  return [...map.values()].sort((a, b) => a.priceFen - b.priceFen);
});

function report(cause: unknown) {
  const error = cause as { status?: number; data?: { message?: string } } | undefined;
  failure.value = error?.data?.message ?? '请求失败，请重试。';
  if (error?.status === 409 && pending.value === 'confirm') clearPreview();
}
function clearPreview() {
  preview.value = undefined;
  confirmKey.value = '';
}
function openRun(id: string) {
  return navigateTo({ path: '/ai', query: { tab: 'sandbox', run: id } }, { replace: true });
}
function syncInstructionFromForm() {
  useStructuredInput.value = true;
  const tierLabel = structuredCityTier.value === 1 ? '一线城市' : '二线城市';
  const band = structuredLevelBand.value.replace('-', '–');
  instruction.value = `把${tierLabel} ${band} 的住宿限额调整为 ${structuredCapYuan.value} 元/晚`;
  clearPreview();
}

async function propose() {
  if (pending.value || !props.canRun || !instruction.value.trim()) return;
  pending.value = 'preview';
  message.value = failure.value = '';
  clearPreview();
  try {
    const body = useStructuredInput.value
      ? {
          datasetId: selectedDatasetId.value,
          structuredPatch: {
            cityTier: structuredCityTier.value,
            levels: structuredLevelBand.value.split('-'),
            newCapFen: Math.max(100, Math.round(structuredCapYuan.value * 100)),
          },
        }
      : { instruction: instruction.value, datasetId: selectedDatasetId.value };
    preview.value = await $fetch<SandboxProposal>(endpoint + '/proposals', { method: 'POST', body });
    confirmKey.value = crypto.randomUUID();
  } catch (cause) { report(cause); }
  finally { pending.value = undefined; }
}
async function confirm() {
  if (pending.value || !preview.value || !props.canRun) return;
  pending.value = 'confirm';
  message.value = failure.value = '';
  try {
    const { proposalHash, baselineHash, patch, dataset: propDataset } = preview.value;
    const confirmDataset = propDataset.version === 'enterprise-mix-v1' ? 'enterprise-mix-v1' : 'lodging-replay-v1';
    const saved = await $fetch<SandboxDraft>(endpoint + '/drafts', { method: 'POST',
      headers: { 'Idempotency-Key': confirmKey.value },
      body: { proposalHash, baselineHash, patch, ...(confirmDataset !== 'lodging-replay-v1' ? { datasetId: confirmDataset } : {}) } });
    await refresh();
    selectedDraft.value = saved.id;
    clearPreview();
    message.value = '已保存草案。';
  } catch (cause) { report(cause); }
  finally { pending.value = undefined; }
}
async function execute(target: SandboxDraft | undefined) {
  if (!target || pending.value || !props.canRun) return;
  pending.value = 'run';
  message.value = failure.value = '';
  if (attempt.value?.draftId !== target.id) attempt.value = { draftId: target.id, key: crypto.randomUUID() };
  try {
    const result = await $fetch<SandboxRun>(endpoint + '/runs', { method: 'POST',
      headers: { 'Idempotency-Key': attempt.value.key }, body: { draftId: target.id, expectedDraftHash: target.draftHash } });
    await refresh();
    await openRun(result.id);
    attempt.value = undefined;
    message.value = '回放完成。';
  } catch (cause) { report(cause); }
  finally { pending.value = undefined; }
}
const rerunDraft = computed(() => listing.value?.drafts.find(({ id }) => id === run.value?.draftId));
</script>

<template>
  <section aria-label="规则沙盒" class="grid items-start gap-4 xl:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)]">
    <div class="grid min-w-0 gap-4">
      <UiCard class="min-w-0 space-y-4 overflow-hidden p-4 sm:p-5">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 class="flex items-center gap-2 text-lg font-semibold">规则沙盒 <FlaskConical class="size-4 text-primary" aria-hidden="true" /></h2>
            <p v-if="listing" class="mt-1 text-sm text-muted-foreground">
              住宿限额 V3 → V4 · {{ (listing.datasets?.find((d) => d.version === selectedDatasetId) ?? listing.dataset).count }} 条样本
            </p>
          </div>
          <span class="rounded-md bg-muted px-2 py-1 text-xs font-medium">只读回放</span>
        </div>
        <p v-if="listError" role="alert" class="text-sm text-[var(--risk)]">读取沙盒失败。<button type="button" class="ml-1 underline" @click="refresh()">重试</button></p>
        <p v-else-if="listing && !listing.baselineAvailable" class="text-sm text-muted-foreground">当前租户没有可回放的 V3 基线。</p>
        <p v-else-if="!canRun" class="text-sm text-muted-foreground">当前账号只有读取权限。</p>
        <form v-else class="grid min-w-0 gap-3" @submit.prevent="propose">
          <label class="grid min-w-0 gap-1 text-xs text-muted-foreground">回放样本集
            <select v-model="selectedDatasetId" class="h-9 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-xs text-foreground" @change="clearPreview">
              <option v-for="ds in (listing?.datasets ?? [listing!.dataset])" :key="ds.version" :value="ds.version">
                {{ ds.label ?? ds.version }}（{{ ds.count }} 笔）
              </option>
            </select>
          </label>

          <div class="grid min-w-0 grid-cols-3 gap-2 rounded-lg border border-border bg-muted/35 p-2.5 text-xs">
            <label class="grid min-w-0 gap-1">
              <span class="truncate text-muted-foreground">城市等级</span>
              <select v-model.number="structuredCityTier" class="h-8 w-full min-w-0 rounded border border-border bg-background px-1.5" @change="syncInstructionFromForm">
                <option :value="1">一线城市</option>
                <option :value="2">二线城市</option>
              </select>
            </label>
            <label class="grid min-w-0 gap-1">
              <span class="truncate text-muted-foreground">职级区间</span>
              <select v-model="structuredLevelBand" class="h-8 w-full min-w-0 rounded border border-border bg-background px-1.5" @change="syncInstructionFromForm">
                <option value="P3-P4">P3–P4</option>
                <option value="P5-P6">P5–P6</option>
                <option value="P7-P8">P7–P8</option>
              </select>
            </label>
            <label class="grid min-w-0 gap-1">
              <span class="truncate text-muted-foreground">新上限(元)</span>
              <input v-model.number="structuredCapYuan" type="number" min="100" step="10" class="h-8 w-full min-w-0 rounded border border-border bg-background px-2 tabular-nums" @change="syncInstructionFromForm" />
            </label>
          </div>

          <label for="sandbox-instruction" class="text-sm font-medium">修改说明</label>
          <textarea id="sandbox-instruction" v-model="instruction" maxlength="160" rows="2" :disabled="Boolean(pending)"
            class="w-full rounded-lg border border-border bg-background p-2.5 text-sm focus-visible:outline-2 focus-visible:outline-primary"
            @input="useStructuredInput = false; clearPreview()" />
          <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button v-for="preset in [
              { label: '一线 P5–P6 ¥420', tier: 1 as const, band: 'P5-P6' as const, cap: 420, text: '把深圳一线城市 P5–P6 的住宿限额从 500 元降到 420 元/晚' },
              { label: '一线 P5–P6 ¥450', tier: 1 as const, band: 'P5-P6' as const, cap: 450, text: '把深圳一线城市 P5–P6 的住宿限额从 500 元降到 450 元/晚' },
              { label: '一线 P5–P6 ¥480', tier: 1 as const, band: 'P5-P6' as const, cap: 480, text: '把深圳一线城市 P5–P6 的住宿限额从 500 元降到 480 元/晚' },
            ]" :key="preset.label" type="button" class="rounded border border-border px-2 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              @click="useStructuredInput = false; structuredCityTier = preset.tier; structuredLevelBand = preset.band; structuredCapYuan = preset.cap; instruction = preset.text; clearPreview()">
              {{ preset.label }}
            </button>
          </div>
          <UiButton type="submit" variant="outline" class="justify-self-start" :disabled="!instruction.trim() || Boolean(pending)">
            {{ pending === 'preview' ? '正在预览' : '预览改动' }}
          </UiButton>
        </form>
        <div v-if="preview" class="space-y-2 rounded-xl border border-border bg-muted/50 p-3 text-sm">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-semibold">V3 → V4 改动</h3><span class="text-xs text-muted-foreground">待确认提案</span>
          </div>
          <p>{{ levelSummary(preview) }}</p>
          <p class="flex flex-wrap items-center gap-2 font-semibold">
            <span>{{ money(preview.oldCapFen) }}/晚</span><ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
            <span class="text-primary">{{ money(preview.newCapFen) }}/晚</span>
          </p>
          <p class="break-all text-xs text-muted-foreground">{{ preview.basis.anchorId }}</p>
          <UiButton :disabled="Boolean(pending)" @click="confirm">{{ pending === 'confirm' ? '正在保存' : '确认保存草案' }}</UiButton>
        </div>
        <p v-if="message" role="status" class="text-sm text-foreground">{{ message }}</p>
        <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
      </UiCard>

      <UiCard class="space-y-3 p-4 sm:p-5">
        <h3 class="font-semibold">草案与回放记录</h3>
        <template v-if="listing?.drafts.length">
          <label class="grid gap-1.5 text-xs text-muted-foreground">已确认草案
            <select v-model="selectedDraft" class="min-h-10 w-full rounded-lg border border-border bg-background px-2 text-sm text-foreground">
              <option v-for="entry in listing.drafts" :key="entry.id" :value="entry.id">
                {{ levelSummary(entry) }} · {{ money(entry.newCapFen) }}/晚 · {{ time.format(new Date(entry.createdAt)) }}
              </option>
            </select>
          </label>
          <UiButton v-if="canRun" :disabled="!draft || Boolean(pending)" @click="execute(draft)">
            {{ pending === 'run' ? '正在回放' : '运行回放' }}<ArrowRight aria-hidden="true" />
          </UiButton>
        </template>
        <p v-else class="text-sm text-muted-foreground">暂无已确认草案。</p>
        <ol v-if="listing?.runs.length" class="grid max-h-60 gap-1 overflow-auto">
          <li v-for="(entry, index) in listing.runs" :key="entry.id">
            <NuxtLink :to="{ path: '/ai', query: { tab: 'sandbox', run: entry.id } }" :aria-current="entry.id === runId ? 'page' : undefined"
              class="flex flex-wrap justify-between gap-1 rounded-lg px-2 py-2 text-sm hover:bg-muted"
              :class="entry.id === runId ? 'bg-[var(--coral-soft)] text-primary' : 'text-muted-foreground'">
              <span>第 {{ listing.runs.length - index }} 次回放</span><span class="text-xs">{{ time.format(new Date(entry.createdAt)) }} · 已完成</span>
            </NuxtLink>
          </li>
        </ol>
      </UiCard>
    </div>

    <UiCard v-if="detailError" role="alert" class="p-5">
      {{ detailError.statusCode === 404 ? '该回放已过期或不可见。' : '读取回放失败，请刷新。' }}
    </UiCard>
    <UiCard v-else-if="detailStatus === 'pending'" role="status" class="p-5">正在读取回放结果</UiCard>
    <UiCard v-else-if="run && metrics" class="min-w-0 space-y-4 p-4 sm:p-5" role="region" aria-label="回放结果">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 class="text-lg font-semibold">回放结果</h2>
          <p class="mt-1 text-sm text-muted-foreground">{{ run.dataset.version }} · {{ metrics.samples }} 笔 · Replay</p>
        </div>
        <UiButton v-if="canRun && rerunDraft" variant="outline" :disabled="Boolean(pending)" @click="execute(rerunDraft)">
          <RotateCcw aria-hidden="true" />重跑同一草案
        </UiButton>
      </div>

      <dl class="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-3">
        <div class="grid gap-1 bg-card px-4 py-3">
          <dt class="text-xs text-muted-foreground">新增超标</dt>
          <dd class="text-lg font-semibold text-primary tabular-nums">{{ metrics.newlyExceeded }} 笔</dd>
        </div>
        <div class="grid gap-1 bg-card px-4 py-3">
          <dt class="text-xs text-muted-foreground">超标率</dt>
          <dd class="text-lg font-semibold tabular-nums">{{ percent.format(metrics.oldRate) }} → {{ percent.format(metrics.newRate) }}</dd>
        </div>
        <div class="col-span-2 grid gap-1 bg-card px-4 py-3 sm:col-span-1">
          <dt class="text-xs text-muted-foreground">理论可报变化</dt>
          <dd class="text-lg font-semibold tabular-nums">{{ moneyChange(metrics.deltaFen) }}</dd>
          <dd class="text-xs text-muted-foreground tabular-nums">{{ money(metrics.oldTotalFen) }} → {{ money(metrics.newTotalFen) }}</dd>
        </div>
      </dl>

      <div v-if="priceBuckets.length" class="grid gap-2.5 rounded-xl border border-border bg-muted/25 p-3.5 text-xs" aria-label="价位区间超标分布">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-semibold text-foreground">各价位样本超标变化分布</span>
          <div class="flex items-center gap-3 text-[11px] text-muted-foreground">
            <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-[var(--success)]" />合规</span>
            <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-primary" />V4 新增超标</span>
            <span class="inline-flex items-center gap-1"><span class="size-2 rounded-full bg-[var(--risk)]" />原已超标</span>
          </div>
        </div>
        <div class="grid gap-2">
          <div v-for="bucket in priceBuckets" :key="bucket.priceFen" class="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 tabular-nums">
            <span class="font-medium">{{ money(bucket.priceFen) }}/晚</span>
            <div class="flex h-3 overflow-hidden rounded-full bg-muted">
              <div v-if="bucket.oldExceeded" class="bg-[var(--risk)]" :style="{ width: `${(bucket.oldExceeded / bucket.count) * 100}%` }" />
              <div v-if="bucket.newlyExceeded" class="bg-primary" :style="{ width: `${(bucket.newlyExceeded / bucket.count) * 100}%` }" />
              <div v-if="bucket.count - bucket.newExceeded > 0" class="bg-[var(--success)]/75"
                :style="{ width: `${((bucket.count - bucket.newExceeded) / bucket.count) * 100}%` }" />
            </div>
            <span class="min-w-24 text-right text-muted-foreground">
              {{ bucket.newlyExceeded ? `新增 ${bucket.newlyExceeded}/${bucket.count} 超标`
                : bucket.newExceeded ? `原已超标 ${bucket.newExceeded}/${bucket.count}` : `全合规 (${bucket.count})` }}
            </span>
          </div>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="按回放结果筛选">
        <button v-for="item in ([
          { id: 'all', label: `全部 (${outcomeCounts.all})` },
          { id: 'new', label: `新增超标 (${outcomeCounts.new})` },
          { id: 'still', label: `仍超标 (${outcomeCounts.still})` },
          { id: 'ok', label: `均未超标 (${outcomeCounts.ok})` },
        ] as const)" :key="item.id" type="button" class="rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors"
          :class="outcomeFilter === item.id ? 'border-primary bg-[var(--coral-soft)] text-primary' : 'border-border text-muted-foreground hover:bg-muted'"
          @click="outcomeFilter = item.id">{{ item.label }}</button>
      </div>

      <div class="overflow-x-auto rounded-lg border border-border" tabindex="0" aria-label="逐笔结果，可横向滚动">
        <table class="w-full min-w-[38rem] text-left text-sm" aria-label="逐笔回放">
          <thead class="border-b border-border bg-muted/70 text-xs text-muted-foreground">
            <tr>
              <th scope="col" class="px-3 py-2">样本</th><th scope="col" class="px-2">实付</th>
              <th scope="col" class="px-2">V3 可报／限额</th><th scope="col" class="px-2">V4 可报／限额</th>
              <th scope="col" class="px-2">差额</th><th scope="col" class="px-2">结果</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in filteredRows" :key="entry.sampleId" class="border-b border-border/70 last:border-0"
              :class="entry.sampleId === activeSample ? 'bg-[var(--coral-soft)]' : ''">
              <th scope="row" class="px-3 py-1 text-left font-medium">
                <button type="button" :aria-pressed="entry.sampleId === activeSample"
                  class="min-h-9 rounded-sm text-primary underline underline-offset-4" @click="activeSample = entry.sampleId">{{ entry.sampleId }}</button>
                <div v-if="entry.cityName || entry.note" class="text-[11px] font-normal text-muted-foreground">
                  {{ [entry.cityName, entry.level, entry.departmentId].filter(Boolean).join(' · ') }}
                </div>
              </th>
              <td class="px-2 tabular-nums">{{ money(entry.actualFen) }}</td>
              <td class="px-2 tabular-nums">{{ money(entry.oldPayableFen) }} / {{ money(entry.oldCapFen) }}</td>
              <td class="px-2 tabular-nums">{{ money(entry.newPayableFen) }} / {{ money(entry.newCapFen) }}</td>
              <td class="px-2 tabular-nums">{{ moneyChange(entry.deltaFen) }}</td>
              <td class="px-2 text-xs">
                <span class="rounded px-1.5 py-0.5 font-medium"
                  :class="entry.newExceeded && !entry.oldExceeded ? 'bg-[var(--coral-soft)] text-primary'
                    : entry.newExceeded ? 'bg-[#fef2f2] text-[var(--risk)]' : 'bg-muted text-muted-foreground'">
                  {{ entry.newExceeded && !entry.oldExceeded ? '新增超标' : entry.newExceeded ? '仍超标' : entry.oldExceeded ? '恢复合规' : '均未超标' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="sample" class="rounded-lg border border-border p-3 text-sm">
        <h3 class="font-semibold">{{ sample.sampleId }} · {{ sample.level }} · {{ sample.serviceDate }}</h3>
        <dl class="mt-2 space-y-1 text-xs">
          <div class="flex flex-wrap gap-2"><dt>V3 条款</dt><dd class="break-all">{{ sample.oldAnchor.anchorId }}</dd></div>
          <div class="flex flex-wrap gap-2"><dt>V4 草案</dt><dd class="break-all">{{ sample.newAnchor.anchorId }}</dd></div>
        </dl>
      </div>
      <details class="rounded-lg border border-border p-3 text-xs text-muted-foreground">
        <summary class="cursor-pointer font-medium text-foreground">回放校验信息</summary>
        <dl class="mt-2 grid gap-1">
          <div><dt>输入哈希</dt><dd aria-label="输入哈希" class="break-all font-mono">{{ run.inputHash }}</dd></div>
          <div><dt>结果哈希</dt><dd class="break-all font-mono">{{ run.resultHash }}</dd></div>
        </dl>
      </details>
      <p class="text-xs text-muted-foreground">逐样本模型调用 {{ metrics.modelCalls }} 次</p>
    </UiCard>
    <UiCard v-else class="p-5">
      <h2 class="font-semibold">暂无回放结果</h2>
      <p v-if="canRun" class="mt-2 text-sm text-muted-foreground">确认一份草案后，运行回放查看逐笔差额。</p>
    </UiCard>
  </section>
</template>
