<script setup lang="ts">
import { ArrowUpRight, Copy, RefreshCw, X } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import type { ToolEntry } from '@travelflow/shared/tools';
import type { DemoTrip } from '@travelflow/shared/protocol';
import type { EmployeeAllowances } from '@travelflow/shared/policy';
import {
  receiptCategoryLabels, receiptEvidenceLabels, receiptKindLabels, reimbursementStatusLabels,
  type ReceiptAttachment, type ReceiptPrecheck, type ReimbursementDetail,
} from '@travelflow/shared/receipt';
import { errorPayload, money, tripDates } from '~/lib/ui';

interface ProgressEntry { id: string; title: string; status: string; next: string; at?: string; href: string; group: string }
interface ProgressData { mine: ProgressEntry[]; waiting: ProgressEntry[]; recent: ProgressEntry[] }

const props = defineProps<{ tool: ToolEntry; trip?: DemoTrip; trips?: DemoTrip[] }>();
const emit = defineEmits<{ close: [] }>();

const loading = ref(false);
const error = ref('');
const message = ref('');
const retryingId = ref('');
const walletStatusFilter = ref<'all' | 'needs_review' | 'failed' | 'ready'>('all');
const allowances = ref<EmployeeAllowances | null>(null);
const attachments = ref<ReceiptAttachment[]>([]);
const precheck = ref<ReceiptPrecheck | null>(null);
const claim = ref<ReimbursementDetail | null>(null);
const progress = ref<ProgressData | null>(null);

const today = computed(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
const receiptStatus: Record<string, string> = { processing: '识别中', ready: '已提取', needs_review: '待核对', failed: '识别失败' };
const supplementStateLabels: Record<string, string> = { missing: '仍缺指定材料', processing: '识别中', ambiguous: '待人工核对', matched: '已匹配，待复核' };

const nextStopText = computed(() => {
  const trip = props.trip;
  if (!trip) return '';
  if (today.value < trip.startDate) return `出行前：${trip.startDate} 从 ${trip.fromCity} 出发前往 ${trip.toCity}`;
  if (today.value > trip.endDate) return `行程已结束：${trip.startDate} 至 ${trip.endDate}`;
  return `今天在 ${trip.toCity}（行程 ${trip.startDate} 至 ${trip.endDate}）`;
});
const mapUrl = computed(() => props.trip ? `https://www.amap.com/search?query=${encodeURIComponent(props.trip.toCity)}` : '');
const locked = computed(() => ['submitted', 'resubmitted', 'in_review', 'approved'].includes(claim.value?.status ?? ''));

const filteredAttachments = computed(() => {
  if (walletStatusFilter.value === 'all') return attachments.value;
  return attachments.value.filter((item) => item.status === walletStatusFilter.value);
});

const precheckGaps = computed(() =>
  (precheck.value?.events ?? []).filter((ev) => ev.missing.length > 0 || ev.conflicts.length > 0),
);

async function load(silent = false) {
  if (!silent) loading.value = true;
  error.value = '';
  if (!silent) message.value = '';
  try {
    if (props.tool.key === 'policy') {
      allowances.value = await $fetch<EmployeeAllowances>('/api/me/allowances');
    } else if (props.tool.key === 'wallet' && props.trip) {
      const id = encodeURIComponent(props.trip.id);
      const [attRes, preRes, claimRes] = await Promise.all([
        $fetch<{ items: ReceiptAttachment[] }>(`/api/trips/${id}/attachments`),
        $fetch<ReceiptPrecheck>(`/api/trips/${id}/receipt-precheck`).catch(() => null),
        $fetch<ReimbursementDetail | null>(`/api/trips/${id}/reimbursements`).catch(() => null),
      ]);
      attachments.value = attRes.items ?? [];
      precheck.value = preRes;
      claim.value = claimRes;
    } else if (props.tool.key === 'missing' && props.trip) {
      const id = encodeURIComponent(props.trip.id);
      const [progRes, preRes, claimRes] = await Promise.all([
        $fetch<ProgressData>('/api/me/progress', { query: { tripId: props.trip.id } }),
        $fetch<ReceiptPrecheck>(`/api/trips/${id}/receipt-precheck`).catch(() => null),
        $fetch<ReimbursementDetail | null>(`/api/trips/${id}/reimbursements`).catch(() => null),
      ]);
      progress.value = progRes;
      precheck.value = preRes;
      claim.value = claimRes;
    } else if (props.tool.key === 'progress' && props.trip) {
      progress.value = await $fetch<ProgressData>('/api/me/progress', { query: { tripId: props.trip.id } });
    }
  } catch (cause) { error.value = errorPayload(cause)?.message || '工具数据加载失败，请重试'; }
  finally { loading.value = false; }
}

async function retryAttachment(file: ReceiptAttachment) {
  if (!props.trip || retryingId.value || locked.value) return;
  retryingId.value = file.id;
  message.value = '';
  error.value = '';
  try {
    await $fetch(`/api/trips/${encodeURIComponent(props.trip.id)}/attachments/${encodeURIComponent(file.id)}/retry`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { expectedAttempt: file.attempt },
    });
    message.value = `已提交 ${file.name} 重新识别`;
    await load();
  } catch (cause) {
    error.value = errorPayload(cause)?.message || '重新识别失败，请前往行程详情核对';
  } finally {
    retryingId.value = '';
  }
}

watch(() => [props.tool.key, props.trip?.id], () => { void load(); }, { immediate: true });

async function copyText(value: string, label: string) {
  message.value = '';
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`已复制${label}`);
  } catch {
    message.value = '复制失败，请手动选择文本复制';
  }
}

const missingEntries = computed(() => progress.value?.mine.filter((entry) => /补件|退回|缺|待/.test(`${entry.status}${entry.next}`)) ?? []);
</script>

<template>
  <section class="flex h-full min-h-0 flex-col" aria-label="工具面板">
    <header class="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
      <div class="min-w-0">
        <h2 class="text-base font-semibold">{{ tool.title }}</h2>
        <p class="text-xs text-muted-foreground">{{ tool.description }}</p>
      </div>
      <UiButton variant="ghost" size="icon" aria-label="关闭工具面板" @click="emit('close')"><X aria-hidden="true" /></UiButton>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto p-4">
      <div v-if="tool.needs !== 'none' && !trip" class="rounded-lg border border-border bg-muted/30 p-4 text-sm">
        <p class="font-medium">请先选择当前行程</p>
        <p class="mt-1 text-xs text-muted-foreground">这个工具需要绑定一趟你自己的正式行程。可在页面上方切换行程；未绑定行程时不会上传或记录任何内容。</p>
      </div>
      <div v-else-if="loading" class="grid gap-2.5" role="status" aria-label="正在加载工具">
        <div class="h-5 w-1/2 skeleton-line" />
        <div class="h-14 w-full skeleton-line" />
        <div class="h-14 w-full skeleton-line" />
        <span class="sr-only">正在加载…</span>
      </div>
      <p v-else-if="error" class="text-sm text-[var(--risk)]" role="alert">{{ error }}</p>

      <template v-else-if="tool.key === 'policy'">
        <p class="mb-3 text-xs text-muted-foreground">仅显示当前账号适用差标与制度出处；住宿标准试算在制度与标准页完成。</p>
        <ul v-if="allowances?.items.length" class="grid gap-1.5 text-sm">
          <li v-for="item in allowances.items" :key="item.id" class="flex items-start justify-between gap-3 rounded-lg border border-border p-2.5">
            <span class="min-w-0">
              <span class="block font-medium">{{ item.label }}</span>
              <span class="text-xs text-muted-foreground">{{ item.basis }}</span>
            </span>
            <span class="shrink-0 font-semibold tabular-nums">{{ item.limitText }}</span>
          </li>
        </ul>
        <p v-else class="text-sm text-muted-foreground">当前账号暂无匹配的差旅标准。</p>
        <NuxtLink to="/policies" class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">打开差旅制度与住宿标准试算<ArrowUpRight class="size-3" aria-hidden="true" /></NuxtLink>
      </template>

      <template v-else-if="tool.key === 'next-stop' && trip">
        <p class="text-base font-semibold">{{ nextStopText }}</p>
        <p class="mt-1 text-sm text-muted-foreground">{{ trip.title }}</p>
        <p class="mt-0.5 text-sm">{{ trip.fromCity }} → {{ trip.toCity }} · {{ tripDates(trip.startDate, trip.endDate) }}</p>
        <p class="mt-3 text-[11px] text-muted-foreground">当前没有接入实时班次/日历，以上按行程登记日期计算。</p>
        <div class="mt-3 flex items-center gap-2">
          <UiButton size="sm" variant="outline" @click="copyText(trip.toCity, '目的地')"><Copy aria-hidden="true" />复制目的地</UiButton>
          <span class="text-xs text-muted-foreground" role="status">{{ message }}</span>
        </div>
        <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}`" class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">查看行程明细<ArrowUpRight class="size-3" aria-hidden="true" /></NuxtLink>
      </template>

      <template v-else-if="tool.key === 'transport' && trip">
        <dl class="grid gap-2 text-sm">
          <div class="flex justify-between gap-3"><dt class="text-muted-foreground">行程</dt><dd class="text-right font-medium">{{ trip.title }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-muted-foreground">城市</dt><dd class="text-right">{{ trip.fromCity }} → {{ trip.toCity }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-muted-foreground">日期</dt><dd class="text-right">{{ tripDates(trip.startDate, trip.endDate) }}</dd></div>
          <div class="flex justify-between gap-3"><dt class="text-muted-foreground">预计费用 / 批准预算</dt><dd class="text-right tabular-nums">{{ money(trip.estimatedFen) }} / {{ money(trip.budgetFen) }}</dd></div>
        </dl>
        <p class="mt-3 text-[11px] text-muted-foreground">具体票务、班次与酒店以公司预订记录和行程明细为准；本面板不虚构订单号。</p>
        <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}`" class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">查看行程明细<ArrowUpRight class="size-3" aria-hidden="true" /></NuxtLink>
      </template>

      <template v-else-if="tool.key === 'map' && trip">
        <p class="text-sm">目的地：<span class="font-medium">{{ trip.toCity }}</span></p>
        <p class="mt-1 text-xs text-muted-foreground">仅将城市名称传给授权地图入口，不携带姓名、订单号、行程号或会话信息。</p>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <UiButton size="sm" variant="outline" @click="copyText(trip.toCity, '地址')"><Copy aria-hidden="true" />复制地址</UiButton>
          <a :href="mapUrl" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">打开地图搜索<ArrowUpRight class="size-3" aria-hidden="true" /></a>
          <span class="text-xs text-muted-foreground" role="status">{{ message }}</span>
        </div>
      </template>

      <template v-else-if="tool.key === 'notes' && trip">
        <ToolsPersonalNote :trip-id="trip.id" mode="note" />
      </template>

      <template v-else-if="tool.key === 'help'">
        <ul class="grid gap-2 text-sm">
          <li class="rounded-lg border border-border p-2.5"><NuxtLink to="/policies" class="font-medium text-primary hover:underline">差旅制度与差标</NuxtLink><p class="mt-0.5 text-xs text-muted-foreground">查制度版本、住宿标准与限额。</p></li>
          <li class="rounded-lg border border-border p-2.5"><NuxtLink to="/ask" class="font-medium text-primary hover:underline">制度问答</NuxtLink><p class="mt-0.5 text-xs text-muted-foreground">用自然语言查询适用条款和版本。</p></li>
          <li class="rounded-lg border border-border p-2.5"><NuxtLink to="/trips" class="font-medium text-primary hover:underline">差旅助手</NuxtLink><p class="mt-0.5 text-xs text-muted-foreground">核对行程、试算费用与提交变更。</p></li>
        </ul>
        <p class="mt-3 text-[11px] text-muted-foreground">差旅支持与紧急联系方式以公司公布的正式信息为准；本页不展示未经配置的电话号码。</p>
      </template>

      <template v-else-if="tool.key === 'changes' && trip">
        <ToolsChangeChecklist :trip-id="trip.id" />
      </template>

      <template v-else-if="tool.key === 'weather' && trip">
        <ToolsTripUpdates :trip="trip" />
        <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}`" class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">查看行程明细<ArrowUpRight class="size-3" aria-hidden="true" /></NuxtLink>
      </template>

      <template v-else-if="tool.key === 'quick-note' && trip">
        <ToolsPersonalNote :trip-id="trip.id" mode="expense" />
      </template>

      <template v-else-if="tool.key === 'wallet' && trip">
        <div class="grid gap-4">
          <ToolsSmartWallet :trips="props.trips?.length ? props.trips : [trip]" :default-trip-id="trip.id" @assigned="load(true)" />
          <div class="grid gap-3 border-t border-border pt-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold text-foreground">
                {{ trip.toCity }}行程 · {{ attachments.length }} 份
              </h3>
              <span v-if="claim" class="rounded px-2 py-0.5 text-[11px] font-semibold"
                :class="claim.status === 'returned' ? 'bg-[var(--risk-soft)] text-[var(--risk)]' : claim.status === 'approved' ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-[var(--pending-soft)] text-[var(--pending)]'">
                {{ reimbursementStatusLabels[claim.status] }}
              </span>
            </div>

            <div v-if="claim?.status === 'returned'" class="rounded-lg border border-[var(--risk)]/30 bg-[var(--risk-soft)]/70 p-2.5 text-xs">
              <p class="font-semibold text-[var(--risk)]">财务退回待补件</p>
              <p class="mt-0.5 text-foreground">{{ claim.returnReason }}</p>
              <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}#supplements`" class="mt-1 inline-flex items-center gap-1 font-medium text-primary hover:underline">
                去{{ trip.toCity }}补件<ArrowUpRight class="size-3" aria-hidden="true" />
              </NuxtLink>
            </div>

            <div class="inline-flex w-fit rounded-lg border border-border bg-muted/40 p-0.5 text-xs" role="group" aria-label="票据状态筛选">
              <button v-for="tab in ([
                { id: 'all', label: `全部 (${attachments.length})` },
                { id: 'needs_review', label: '待核对' },
                { id: 'failed', label: '失败' },
                { id: 'ready', label: '已提取' },
              ] as const)" :key="tab.id" type="button"
                class="rounded-md border px-2 py-1 transition-colors focus-visible:border-ring focus-visible:outline-none"
                :class="walletStatusFilter === tab.id ? 'border-border bg-background font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
                @click="walletStatusFilter = tab.id">{{ tab.label }}</button>
            </div>

            <UiStatusNotice v-if="precheck?.warnings.length" tone="error">
              <p class="font-medium">预检发现 {{ precheck.warnings.length }} 项待核对</p>
              <ul class="mt-1 list-disc pl-4 text-xs">
                <li v-for="w in precheck.warnings" :key="`${w.code}:${w.eventId ?? ''}`">
                  {{ receiptEvidenceLabels[w.code] ?? w.code }}{{ w.amountFen ? ` · ${money(w.amountFen)}` : '' }}
                </li>
              </ul>
            </UiStatusNotice>

            <p v-if="message" role="status" class="text-xs text-[var(--success)]">{{ message }}</p>

            <p v-if="!attachments.length" class="text-xs text-muted-foreground">这趟行程还没上传凭证。可在上方添加后归入本行程。</p>
            <p v-else-if="!filteredAttachments.length" class="text-xs text-muted-foreground">当前筛选下没有票据。</p>
            <ul v-else class="divide-y divide-border overflow-hidden rounded-xl border border-border text-sm">
              <li v-for="file in filteredAttachments" :key="file.id" class="grid gap-1.5 p-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <p class="truncate font-medium">{{ file.name }}</p>
                    <p class="text-xs text-muted-foreground tabular-nums">
                      {{ file.fact ? `${receiptKindLabels[file.fact.kind]} · ${file.fact.serviceDate ?? '日期待核'} · ${file.fact.amountFen !== undefined ? money(file.fact.amountFen) : '金额待核'}` : `${Math.max(1, Math.ceil(file.size / 1024))} KiB` }}
                    </p>
                  </div>
                  <span class="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium"
                    :class="file.status === 'failed' ? 'bg-[var(--risk-soft)] text-[var(--risk)]' : file.status === 'needs_review' ? 'bg-[var(--pending-soft)] text-[var(--pending)]' : 'bg-muted text-muted-foreground'">
                    {{ receiptStatus[file.status] ?? file.status }}
                  </span>
                </div>
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}?attachment=${encodeURIComponent(file.id)}#receipt-precheck`"
                    class="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                    去{{ trip.toCity }}核对<ArrowUpRight class="size-3" aria-hidden="true" />
                  </NuxtLink>
                  <UiButton v-if="!locked && (file.status === 'needs_review' || file.status === 'failed')" size="sm" variant="outline"
                    class="h-7 min-h-7 px-2 text-xs" :disabled="Boolean(retryingId)" @click="retryAttachment(file)">
                    <RefreshCw class="size-3" :class="retryingId === file.id ? 'animate-spin' : ''" aria-hidden="true" />重新识别
                  </UiButton>
                </div>
              </li>
            </ul>

            <div class="flex flex-wrap items-center gap-3 border-t border-border pt-2.5 text-xs">
              <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}#reimbursement`" class="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                前往{{ trip.toCity }}报销<ArrowUpRight class="size-3" aria-hidden="true" />
              </NuxtLink>
              <NuxtLink v-if="precheckGaps.length || claim?.status === 'returned'"
                :to="{ path: '/tools', query: { tool: 'missing', trip: trip.id } }"
                class="inline-flex items-center gap-1 font-medium text-[var(--risk)] hover:underline">
                查看缺票与补件<ArrowUpRight class="size-3" aria-hidden="true" />
              </NuxtLink>
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="(tool.key === 'progress' || tool.key === 'missing') && trip">
        <p class="mb-2 text-xs text-muted-foreground">仅显示你自己的单据、预检缺件与退回要求；审批通过不代表已付款。</p>
        <template v-if="tool.key === 'missing'">
          <div class="grid gap-3">
            <div v-if="claim?.status === 'returned'" class="grid gap-2 rounded-lg border border-[var(--risk)]/30 bg-[var(--risk-soft)]/70 p-3 text-xs">
              <div class="flex items-center justify-between gap-2">
                <strong class="text-sm text-[var(--risk)]">退回待补件（必补）</strong>
                <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}#supplements`" class="font-medium text-primary hover:underline">定位补件区 →</NuxtLink>
              </div>
              <p class="text-foreground">{{ claim.returnReason }}</p>
              <ul v-if="precheck?.supplementChecks?.length" class="grid gap-1 border-t border-[var(--risk)]/20 pt-2">
                <li v-for="chk in precheck.supplementChecks" :key="chk.kind" class="flex items-center justify-between gap-2">
                  <span>{{ receiptKindLabels[chk.kind as keyof typeof receiptKindLabels] ?? '其他材料' }}{{ chk.targetRef ? ` · ${chk.targetRef}` : '' }}</span>
                  <span class="font-medium" :class="chk.state === 'matched' ? 'text-[var(--success)]' : 'text-[var(--risk)]'">{{ supplementStateLabels[chk.state] ?? chk.state }}</span>
                </li>
              </ul>
            </div>

            <div v-if="precheckGaps.length" class="grid gap-1.5">
              <p class="text-xs font-semibold text-muted-foreground">预检缺件与冲突（建议核对）</p>
              <ul class="grid gap-1.5 text-sm">
                <li v-for="ev in precheckGaps" :key="ev.id" class="rounded-lg border border-border p-2.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-medium">{{ receiptCategoryLabels[ev.category] }} · {{ ev.date ?? '日期待核' }}</span>
                    <span class="text-xs tabular-nums">{{ money(ev.amountFen) }}</span>
                  </div>
                  <p class="mt-0.5 text-xs text-[var(--risk)]">
                    {{ [...ev.missing, ...ev.conflicts].map((code) => receiptEvidenceLabels[code] ?? code).join(' · ') }}
                  </p>
                  <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}#receipt-upload`" class="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                    补充或核对凭证<ArrowUpRight class="size-3" aria-hidden="true" />
                  </NuxtLink>
                </li>
              </ul>
            </div>

            <div v-if="precheck?.unlinked.length" class="grid gap-1.5">
              <p class="text-xs font-semibold text-muted-foreground">未关联凭证（待人工归类）</p>
              <ul class="grid gap-1.5 text-xs">
                <li v-for="item in precheck.unlinked" :key="item.attachmentId" class="flex items-center justify-between gap-2 rounded-lg border border-border p-2.5">
                  <span>{{ precheck.attachments.find(a => a.id === item.attachmentId)?.name ?? item.attachmentId }}</span>
                  <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}?attachment=${encodeURIComponent(item.attachmentId)}#receipt-precheck`"
                    class="shrink-0 font-medium text-primary hover:underline">去关联 →</NuxtLink>
                </li>
              </ul>
            </div>

            <ul v-if="missingEntries.length" class="grid gap-1.5 text-sm">
              <li v-for="entry in missingEntries" :key="entry.id" class="rounded-lg border border-border p-2.5">
                <p class="font-medium">{{ entry.title }}</p>
                <p class="mt-0.5 text-xs text-muted-foreground">{{ entry.status }} · {{ entry.next }}</p>
                <NuxtLink :to="entry.href" class="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">去处理<ArrowUpRight class="size-3" aria-hidden="true" /></NuxtLink>
              </li>
            </ul>

            <p v-if="claim?.status !== 'returned' && !precheckGaps.length && !precheck?.unlinked.length && !missingEntries.length"
              class="text-sm text-muted-foreground">当前行程没有待补件或缺票记录。</p>
          </div>
        </template>
        <template v-else>
          <p class="text-xs font-semibold text-muted-foreground">我的待办</p>
          <p v-if="!progress?.mine.length" class="text-sm text-muted-foreground">没有需要我处理的单据。</p>
          <ul v-else class="mt-1 grid gap-1.5 text-sm">
            <li v-for="entry in progress.mine" :key="entry.id" class="rounded-lg border border-border p-2.5">
              <p class="font-medium">{{ entry.title }}</p>
              <p class="mt-0.5 text-xs text-muted-foreground">{{ entry.status }} · {{ entry.next }}</p>
              <NuxtLink :to="entry.href" class="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">查看并处理<ArrowUpRight class="size-3" aria-hidden="true" /></NuxtLink>
            </li>
          </ul>
          <p class="mt-3 text-xs font-semibold text-muted-foreground">等待他人处理</p>
          <p v-if="!progress?.waiting.length" class="text-sm text-muted-foreground">没有等待中的单据。</p>
          <ul v-else class="mt-1 grid gap-1.5 text-sm">
            <li v-for="entry in progress.waiting" :key="entry.id" class="rounded-lg border border-border p-2.5">
              <p class="font-medium">{{ entry.title }}</p>
              <p class="mt-0.5 text-xs text-muted-foreground">{{ entry.status }} · {{ entry.next }}</p>
            </li>
          </ul>
        </template>
      </template>

      <template v-else-if="tool.key === 'summary' && trip">
        <ToolsSharePreview :trip="trip" />
      </template>

      <p v-else class="text-sm text-muted-foreground">这个工具正在整理中，请从行程明细或规划草稿继续。</p>
    </div>
  </section>
</template>
