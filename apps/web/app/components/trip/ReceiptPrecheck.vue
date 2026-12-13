<script setup lang="ts">
import { receiptCategoryLabels, receiptEvidenceLabels, receiptKindLabels, type EvidenceChange, type ReceiptFields, type ReceiptPrecheck } from '@travelflow/shared/receipt';
import { errorStatus, money } from '~/lib/ui';

const props = defineProps<{ tripId: string; revision: number; locked?: boolean }>();
const emit = defineEmits<{ loaded: [precheck: ReceiptPrecheck] }>();
const endpoint = computed(() => `/api/trips/${encodeURIComponent(props.tripId)}`);
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData(() => `trip-precheck-${props.tripId}`,
  () => request<ReceiptPrecheck>(`${endpoint.value}/receipt-precheck`), { watch: [() => props.revision] });
watch(data, (value) => { if (value) emit('loaded', value); }, { immediate: true });
const busy = ref(false);
const failure = ref('');
const editPanel = useTemplateRef('editPanel');
const selected = ref('');
const target = ref('');
const kind = ref<keyof typeof receiptKindLabels>('unknown');
const subcategory = ref<'' | 'economy' | 'second' | 'meal' | 'entertainment'>('');
const date = ref('');
const endDate = ref('');
const amount = ref('');
const order = ref('');
const document = ref('');
const payment = ref('');
const routeName = ref('');
const names = computed(() => new Map(data.value?.attachments.map((item) => [item.id, item.name]) ?? []));
const picked = computed(() => data.value?.attachments.find(({ id }) => id === selected.value));
const changeable = computed(() => !!picked.value && picked.value.status !== 'processing');

const source = useTemplateRef('source');
const manual = computed(() => data.value?.corrections?.[selected.value]);
const fields = { kind: '类型', serviceDate: '日期', endDate: '退房日期', amountFen: '金额', orderRef: '订单号',
  documentRef: '票据号码', paymentRef: '支付流水号', route: '线路', subcategory: '类别' } as const;
type Field = keyof ReceiptFields['locations'];
function display(key: Field, value: string | number | undefined) {
  if (typeof value === 'number') return money(value);
  if (!value) return '未识别';
  if (key === 'kind') return receiptKindLabels[value as ReceiptFields['kind']];
  return value;
}
const differences = computed(() => (Object.keys(fields) as Field[]).flatMap(key => {
  const before = picked.value?.fact?.[key];
  const after = manual.value?.[key];
  return manual.value && before !== after ? [fields[key] + ' · ' + display(key, before) + ' → ' + display(key, after)] : [];
}));
function loadFields() {
  const fact = manual.value ?? picked.value?.fact;
  kind.value = fact?.kind ?? 'unknown';
  subcategory.value = fact?.subcategory ?? '';
  date.value = fact?.serviceDate ?? '';
  endDate.value = fact?.endDate ?? '';
  amount.value = fact?.amountFen === undefined ? '' : (fact.amountFen / 100).toFixed(2);
  order.value = fact?.orderRef ?? '';
  document.value = fact?.documentRef ?? '';
  payment.value = fact?.paymentRef ?? '';
  routeName.value = fact?.route ?? '';
  target.value = '';
}
watch([selected, () => picked.value?.attempt, () => JSON.stringify(manual.value)], loadFields);

function choose(id: string) {
  selected.value = id;
  if (editPanel.value) {
    editPanel.value.open = true;
    nextTick(() => editPanel.value?.scrollIntoView({ block: 'start' }));
  }
}

async function change(input: EvidenceChange['change']) {
  if (!data.value || busy.value || props.locked) return;
  busy.value = true;
  failure.value = '';
  try {
    data.value = await $fetch<ReceiptPrecheck>(`${endpoint.value}/evidence-links`, { method: 'PATCH',
      headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { expectedVersion: data.value.version, change: input } });
  } catch (cause) {
    failure.value = errorStatus(cause) === 409 ? '预检数据已更新，请核对后重试。' : '无法保存订正，请检查关联和凭证字段。';
    if (errorStatus(cause) === 409) { await refresh(); loadFields(); }
  } finally { busy.value = false; }
}

function saveFields() {
  if (!changeable.value) return;
  if (amount.value && !/^\d{1,12}(?:\.\d{1,2})?$/.test(amount.value)) { failure.value = '请输入有效的金额。'; return; }
  const [yuan = '', cents = ''] = amount.value.split('.');
  const amountFen = amount.value ? Number(yuan) * 100 + Number(cents.padEnd(2, '0')) : undefined;
  void change({ kind: 'fields', attachmentId: selected.value, fields: {
    kind: kind.value, subcategory: subcategory.value || undefined, serviceDate: date.value || undefined, endDate: endDate.value || undefined, amountFen,
    orderRef: order.value || undefined, documentRef: document.value || undefined, paymentRef: payment.value || undefined,
    route: routeName.value || undefined,
  } });
}
</script>

<template>
  <UiCard as="section" aria-label="费用时间线与预检" class="grid gap-4 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-sm font-semibold">费用时间线与预检</h2>
        <p v-if="data" class="mt-0.5 text-xs text-muted-foreground">按日期聚合多凭证事件，阻断缺件与孤立票据</p>
      </div>
      <p v-if="data" class="text-sm tabular-nums">已确认可报 <strong>{{ money(data.totalFen) }}</strong></p>
    </div>

    <UiComplianceMeter v-if="data && (data.events.length || data.totalFen > 0)"
      label="可报总额对照" :actual-fen="data.totalFen" :budget-fen="data.budget.tripBudgetFen" compact />

    <div v-if="error" class="flex gap-2 text-sm">无法读取预检<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <template v-else-if="data">
      <TripReconciliation v-if="data.attachments.length || data.reconciliation?.baselineFen != null" :ledger="data" />
      <ol v-if="data.events.length" class="relative grid gap-3 border-l-2 border-border pl-4">
        <li v-for="event in data.events" :key="event.id" :id="'expense-' + event.id" tabindex="-1" class="relative grid gap-2 rounded-xl border border-border bg-card p-3.5 text-sm">
          <span class="absolute top-4 -left-[1.35rem] size-2.5 rounded-full border-2 border-background"
            :class="event.status === 'confirmed' ? 'bg-[var(--success)]' : event.status === 'ready' ? 'bg-primary' : 'bg-[var(--risk)]'" />
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-semibold">{{ receiptCategoryLabels[event.category] }}</h3>
              <span class="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground tabular-nums">{{ event.date ?? '日期待核' }}</span>
              <span class="rounded px-2 py-0.5 text-[11px] font-medium"
                :class="event.status === 'confirmed' ? 'bg-[#eaf7f2] text-[var(--success)]' : event.status === 'ready' ? 'bg-[var(--coral-soft)] text-primary' : 'bg-[#fef2f2] text-[var(--risk)]'">
                {{ { blocked: '待补全', ready: '待确认', confirmed: '已确认' }[event.status] }}
              </span>
            </div>
            <span class="font-semibold tabular-nums">{{ money(event.amountFen) }}</span>
          </div>
          <ul class="flex flex-wrap gap-1.5 text-xs">
            <li v-for="item in event.evidence" :key="item.attachmentId"
              class="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-muted-foreground">
              <button class="min-h-9 break-all text-left text-primary" :aria-label="'核对 ' + names.get(item.attachmentId)" @click="choose(item.attachmentId)">{{ names.get(item.attachmentId) }}</button>{{ item.manual ? '（已订正）' : '' }}
            </li>
          </ul>
          <p v-if="event.missing.length || event.conflicts.length" class="text-xs font-medium text-[var(--risk)]">
            {{ [...event.missing, ...event.conflicts].map((code) => receiptEvidenceLabels[code] ?? code).join(' · ') }}
          </p>
          <div v-if="data.policy.find(rule => rule.eventId === event.id)?.sources.length" class="flex flex-wrap gap-1">
            <PolicyCitation v-for="ref in data.policy.find(rule => rule.eventId === event.id)?.sources" :key="ref.anchorId" :source="ref" />
          </div>
          <UiButton v-if="!locked && event.status === 'ready'" type="button" variant="outline" class="min-h-11 justify-self-start"
            :disabled="busy" @click="change({ kind: 'confirm', eventId: event.id })">确认{{ receiptCategoryLabels[event.category] }}费用</UiButton>
        </li>
      </ol>
      <p v-else class="text-sm text-muted-foreground">暂无可确认的费用事件。</p>

      <div v-if="data.unlinked.length" class="grid gap-2 rounded-xl border border-dashed border-border bg-muted/30 p-3.5 text-sm">
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-semibold">未计入的凭证</h3>
          <span class="text-xs text-muted-foreground tabular-nums">入账 ¥0</span>
        </div>
        <ul class="divide-y divide-border">
          <li v-for="item in data.unlinked" :key="item.attachmentId" class="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{{ names.get(item.attachmentId) }} · {{ { orphan: '孤立凭证', excluded: '已排除', ambiguous: '有多个候选', unreadable: '待识别' }[item.reason] }}
              {{ item.amountFen === null ? '' : money(item.amountFen) }}</span>
            <UiButton variant="outline" class="min-h-11" @click="choose(item.attachmentId)">选中凭证</UiButton>
          </li>
        </ul>
      </div>

      <ul v-if="data.warnings.length" aria-label="预检提示" class="grid gap-1 rounded-xl border border-[var(--risk)]/25 bg-[#fef2f2]/60 px-3.5 py-2.5 text-sm text-[var(--risk)]">
        <li v-for="warning in data.warnings" :key="`${warning.code}:${warning.eventId ?? ''}`">
          {{ receiptEvidenceLabels[warning.code] ?? warning.code }}{{ warning.amountFen ? ` · ${money(warning.amountFen)}` : '' }}
        </li>
      </ul>

      <details v-if="data.attachments.length" ref="editPanel" class="rounded-lg border border-border px-3 text-sm">
        <summary class="flex min-h-11 cursor-pointer items-center font-medium">{{ locked ? '核对凭证' : '订正凭证' }}</summary>
        <div class="grid gap-3 pb-3">
          <label class="grid gap-1">{{ locked ? '需核对的凭证' : '需订正的凭证' }}
            <select v-model="selected" class="min-h-11 rounded-md border border-border bg-background px-2">
              <option value="">请选择凭证</option>
              <option v-for="item in data.attachments" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
          </label>
          <div v-if="changeable && picked" class="grid min-w-0 gap-3">
            <p class="text-xs text-muted-foreground">第 {{ picked.attempt }} 次识别 · {{ picked.source?.mode === 'live' ? '实时识图' : picked.source?.mode === 'mock' ? '模拟模式' : '本地解析' }} · 点击字段查看原始依据</p>
            <div class="flex flex-wrap gap-2">
              <button v-for="(label,key) in fields" :key="key" class="min-h-10 max-w-full rounded-lg bg-muted px-2 text-xs break-all hover:text-primary"
                :aria-label="'定位' + label" @click="source?.locate(key)">{{ label }} · {{ display(key,picked.fact?.[key]) }}</button>
            </div>
            <div v-if="manual" class="grid gap-1 text-xs text-primary" role="status">人工订正已保存
              <p v-for="diff in differences" :key="diff" class="break-all">{{ diff }}</p>
            </div>
            <div class="grid min-w-0 grid-cols-1 items-start gap-3 md:grid-cols-2">
            <TripReceiptSource :key="picked.id + picked.attempt" ref="source" :item="picked" :url="endpoint + '/attachments/' + picked.id" />
            <form v-if="!locked" class="grid min-w-0 gap-2 sm:grid-cols-2 md:col-span-full" @submit.prevent="saveFields">
              <label class="grid gap-1">票据类型<select v-model="kind" class="min-h-11 rounded-md border border-border bg-background px-2">
                <option v-for="(label, value) in receiptKindLabels" :key="value" :value="value">{{ label }}</option>
              </select></label>
              <label class="grid gap-1">舱位、座席或餐费类别
                <select v-model="subcategory" class="min-h-11 rounded-md border border-border bg-background px-2">
                  <option value="">未标注</option><option value="economy">经济舱</option><option value="second">二等座</option>
                  <option value="meal">餐补</option><option value="entertainment">商务招待</option>
                </select>
              </label>
              <label class="grid gap-1">日期<input v-model="date" type="date" class="min-h-11 rounded-md border border-border px-2"></label>
              <label v-if="kind === 'hotel_order'" class="grid gap-1">退房日期<input v-model="endDate" type="date" class="min-h-11 rounded-md border border-border px-2"></label>
              <label class="grid gap-1">金额（元）<input v-model.trim="amount" inputmode="decimal" class="min-h-11 rounded-md border border-border px-2"></label>
              <label class="grid gap-1">订单号<input v-model.trim="order" maxlength="80" class="min-h-11 rounded-md border border-border px-2"></label>
              <label class="grid gap-1">票据号码<input v-model.trim="document" maxlength="80" class="min-h-11 rounded-md border border-border px-2"></label>
              <label class="grid gap-1">支付流水号<input v-model.trim="payment" maxlength="80" class="min-h-11 rounded-md border border-border px-2"></label>
              <label class="grid gap-1">线路<input v-model.trim="routeName" maxlength="80" class="min-h-11 rounded-md border border-border px-2"></label>
              <UiButton type="submit" class="min-h-11 justify-self-start sm:col-span-2" :disabled="busy">保存字段订正</UiButton>
            </form>
            </div>
            <label v-if="!locked" class="grid gap-1">关联到费用事件<select v-model="target" class="min-h-11 rounded-md border border-border bg-background px-2">
              <option value="">选择费用事件</option>
              <option v-for="event in data.events" :key="event.id" :value="event.id">{{ receiptCategoryLabels[event.category] }} · {{ event.date }} · {{ money(event.amountFen) }}</option>
            </select></label>
            <div v-if="!locked" class="flex flex-wrap gap-2">
              <UiButton type="button" variant="outline" class="min-h-11" :disabled="busy || !target"
                @click="change({ kind: 'link', attachmentId: selected, eventId: target })">保存关联</UiButton>
              <UiButton type="button" variant="outline" class="min-h-11" :disabled="busy"
                @click="change({ kind: 'link', attachmentId: selected, eventId: null })">排除凭证</UiButton>
            </div>
          </div>
        </div>
      </details>
      <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
    </template>
  </UiCard>
</template>

<style scoped>
label, input, select { min-width: 0; }
@media (min-width: 768px) { :deep(dialog[open]) + form { grid-column: 2; } }
</style>
