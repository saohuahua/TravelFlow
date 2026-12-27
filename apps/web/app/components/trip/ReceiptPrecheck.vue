<script setup lang="ts">
import {
  invoiceSourceKindLabels,
  paymentMethodLabels,
  receiptCategoryLabels,
  receiptEvidenceLabels,
  receiptKindLabels,
  type EvidenceChange,
  type PaymentMethod,
  type ReceiptFields,
  type ReceiptPrecheck,
} from '@travelflow/shared/receipt';
import { errorStatus, money } from '~/lib/ui';

const props = defineProps<{ tripId: string; revision: number; locked?: boolean; embedded?: boolean; initialAttachment?: string }>();
const emit = defineEmits<{ loaded: [precheck: ReceiptPrecheck]; goUpload: [] }>();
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
const position = computed(() => data.value?.attachments.findIndex(({ id }) => id === selected.value) ?? -1);
const changeable = computed(() => !!picked.value && picked.value.status !== 'processing');

const billText = ref('');
const billOpen = ref(false);
const allowanceOpen = ref(false);
const redOffsetTarget = ref('');
const statusMsg = ref('');

function fieldConfClass(key: Field): string {
  const fact = picked.value?.fact;
  if (!fact) return 'border-border bg-muted/50';
  const band = fact.fieldConfidence?.[key] ?? (fact[key] === undefined ? 'low' : fact.confidence === 'low' ? 'medium' : 'high');
  if (band === 'low') return 'border-[var(--risk)]/40 bg-[var(--risk-soft)] text-[var(--risk)]';
  if (band === 'medium') return 'border-[var(--pending)]/40 bg-[var(--pending-soft)] text-[var(--pending)]';
  return 'border-border bg-muted/50 hover:border-primary/40 hover:text-primary';
}

async function setPaymentMethod(eventId: string, paymentMethod: PaymentMethod) {
  if (!data.value || busy.value || props.locked) return;
  busy.value = true;
  failure.value = '';
  try {
    data.value = await $fetch<ReceiptPrecheck>(`${endpoint.value}/payment-method`, {
      method: 'PATCH',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { eventId, paymentMethod },
    });
    emit('loaded', data.value);
  } catch {
    failure.value = '更新结算方式失败。';
  } finally { busy.value = false; }
}

async function importBills() {
  if (!billText.value.trim() || busy.value || props.locked) return;
  busy.value = true;
  failure.value = '';
  statusMsg.value = '';
  try {
    const res = await $fetch<{ imported: unknown[]; suggestions: unknown[] }>(`${endpoint.value}/bills`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { rawText: billText.value.trim() },
    });
    billText.value = '';
    statusMsg.value = `已导入 ${res.imported.length} 笔账单，生成 ${res.suggestions.length} 条模糊配对建议。`;
    await refresh();
  } catch {
    failure.value = '导入账单失败，请检查粘贴格式。';
  } finally { busy.value = false; }
}

async function markRedOffset() {
  if (!selected.value || busy.value || props.locked) return;
  busy.value = true;
  failure.value = '';
  statusMsg.value = '';
  try {
    const res = await $fetch<{ precheck: ReceiptPrecheck }>(`${endpoint.value}/red-offset`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: {
        oldAttachmentId: selected.value,
        ...(redOffsetTarget.value ? { newAttachmentId: redOffsetTarget.value } : {}),
        markType: 'red_offset',
      },
    });
    data.value = res.precheck;
    emit('loaded', res.precheck);
    redOffsetTarget.value = '';
    statusMsg.value = '已标记为红冲/作废并关联替换票，不会重复计入。';
  } catch {
    failure.value = '红冲替换关联失败。';
  } finally { busy.value = false; }
}

const source = useTemplateRef('source');
const sourceOpen = ref(false);
const activeField = ref<Field | ''>('');
watch(selected, () => { sourceOpen.value = false; activeField.value = ''; });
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
watch([() => props.initialAttachment, () => data.value?.attachments.at(0)?.id], ([preferred]) => {
  if (preferred && data.value?.attachments.some(({ id }) => id === preferred)) choose(preferred);
}, { immediate: true });

function choose(id: string) {
  selected.value = id;
  if (editPanel.value) {
    editPanel.value.open = true;
    nextTick(() => editPanel.value?.scrollIntoView({ block: 'start' }));
  }
}
function stepReceipt(offset: number) {
  const item = data.value?.attachments[position.value + offset];
  if (item) choose(item.id);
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
    if (errorStatus(cause) === 409) {
      const draft = [kind.value, subcategory.value, date.value, endDate.value, amount.value, order.value, document.value, payment.value, routeName.value, target.value] as const;
      await refresh();
      await nextTick();
      [kind.value, subcategory.value, date.value, endDate.value, amount.value, order.value, document.value, payment.value, routeName.value, target.value] = draft;
    }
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
const hasPendingExpenses = computed(() => {
  const d = data.value;
  if (!d) return false;
  return d.events.some(e => e.status !== 'confirmed') || d.unlinked.length > 0 || d.warnings.length > 0 || Boolean(d.incompletePairCount);
});
const totalSummaryLabel = computed(() => {
  const d = data.value;
  if (!d) return '';
  if (d.totalFen === 0 && hasPendingExpenses.value) return '待核对（已确认 ¥0）';
  return `已确认可报 ${money(d.totalFen)}`;
});
</script>

<template>
  <UiCard as="section" aria-label="费用时间线与预检" class="grid gap-4 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-sm font-semibold">费用与凭证核对</h2>
        <p v-if="data" class="mt-0.5 text-xs text-muted-foreground">按日期合并同一笔消费的多份材料，缺件与未关联凭证暂不计入</p>
      </div>
      <p v-if="data" class="text-sm tabular-nums" :class="data.totalFen === 0 && hasPendingExpenses ? 'font-medium text-[var(--pending)]' : ''">
        <strong>{{ totalSummaryLabel }}</strong>
      </p>
    </div>

    <UiComplianceMeter v-if="data && (data.events.length || data.totalFen > 0)"
      label="可报总额对照" :actual-fen="data.totalFen" :budget-fen="data.budget.tripBudgetFen" :pending-review="hasPendingExpenses" compact />

    <div v-if="error" class="flex gap-2 text-sm">无法读取预检<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <template v-else-if="data">
      <TripSettlementSplitBar v-if="data.settlement && (data.events.length || data.settlement.totalCompanyCostFen > 0)" :settlement="data.settlement" />
      <div v-if="data.incompletePairCount" role="alert" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--risk)]/40 bg-[var(--risk-soft)] px-3 py-2 text-xs text-[var(--risk)]">
        <span>有 {{ data.incompletePairCount }} 笔打车电子发票还缺行程单，补齐后才能提交。</span>
        <UiButton size="sm" variant="outline" @click="emit('goUpload')">补充行程单</UiButton>
      </div>
      <div class="flex flex-wrap gap-2">
        <UiButton type="button" size="sm" variant="outline" @click="billOpen = !billOpen">{{ billOpen ? '收起账单配对' : '粘贴支付账单配对' }}</UiButton>
        <UiButton type="button" size="sm" variant="outline" @click="allowanceOpen = !allowanceOpen">{{ allowanceOpen ? '收起津贴计算' : '出差津贴按天计算' }}</UiButton>
      </div>
      <div v-if="billOpen" class="grid gap-2 rounded-xl border border-border bg-muted/25 p-3 text-xs">
        <p class="font-medium text-foreground">微信 / 支付宝账单匹配（按金额与日期 ±1 天）</p>
        <UiTextarea v-model="billText" rows="2" placeholder="每行一笔，例：2026-12-02 滴滴出行 -60.00 微信支付" class="min-h-14" />
        <UiButton size="sm" class="justify-self-start" :disabled="busy || !billText.trim()" @click="importBills">解析并匹配</UiButton>
        <ul v-if="data.billSuggestions?.length" class="grid gap-1 border-t border-border pt-2">
          <li v-for="sug in data.billSuggestions" :key="sug.billId + sug.attachmentId" class="flex flex-wrap items-center justify-between gap-2">
            <span>{{ sug.attachmentName }} · {{ money(sug.amountFen) }} · {{ sug.reason }}</span>
            <span class="rounded bg-[var(--success-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--success)]">置信 {{ Math.round(sug.score * 100) }}%</span>
          </li>
        </ul>
      </div>
      <TripAllowanceCalculator v-if="allowanceOpen" :trip-id="tripId" :start-date="data.events[0]?.date ?? '2026-12-01'" :end-date="data.events.at(-1)?.date ?? '2026-12-03'" :initial="data.allowance" :default-daily-rate-fen="data.defaultDailyAllowanceFen" :locked="locked" @saved="refresh()" />
      <p v-if="statusMsg" role="status" class="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success)]">{{ statusMsg }}</p>
      <TripReconciliation v-if="data.attachments.length || data.reconciliation?.baselineFen != null" :ledger="data" />
      <ol v-if="data.events.length" class="relative grid gap-3 border-l-2 border-border pl-4">
        <li v-for="event in data.events" :key="event.id" :id="embedded ? undefined : 'expense-' + event.id" tabindex="-1" class="relative grid gap-2 rounded-xl border border-border bg-card p-3.5 text-sm">
          <span class="absolute top-4 -left-[1.35rem] size-2.5 rounded-full border-2 border-background"
            :class="event.status === 'confirmed' ? 'bg-[var(--success)]' : event.status === 'ready' ? 'bg-primary' : 'bg-[var(--risk)]'" />
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class="font-semibold">{{ receiptCategoryLabels[event.category] }}</h3>
              <span class="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground tabular-nums">{{ event.date ?? '日期待核' }}</span>
              <span class="rounded px-2 py-0.5 text-[11px] font-medium"
                :class="event.status === 'confirmed' ? 'bg-[var(--success-soft)] text-[var(--success)]' : event.status === 'ready' ? 'bg-[var(--coral-soft)] text-primary' : 'bg-[var(--risk-soft)] text-[var(--risk)]'">
                {{ { blocked: '待补全', ready: '待确认', confirmed: '已确认' }[event.status] }}
              </span>
              <span v-if="event.subtype === 'refund_fee'" class="rounded bg-[var(--pending-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--pending)]">退改签手续费</span>
              <span v-if="event.pairStatus === 'incomplete_pair'" class="rounded bg-[var(--risk-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--risk)]">缺成对行程单</span>
              <span v-else-if="event.pairStatus === 'complete'" class="rounded bg-[var(--success-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--success)]">成对水单齐全</span>
            </div>
            <span class="font-semibold tabular-nums">{{ money(event.amountFen) }}</span>
          </div>
          <div v-if="!locked" class="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span class="text-muted-foreground">结算：</span>
            <button v-for="m in (['personal_advance', 'corporate_card', 'company_direct'] as const)" :key="m" type="button"
              class="rounded border px-2 py-0.5 transition-colors"
              :class="(event.paymentMethod ?? 'personal_advance') === m ? 'border-primary bg-[var(--coral-soft)] font-medium text-primary' : 'border-border bg-background text-muted-foreground hover:border-primary/40'"
              @click="setPaymentMethod(event.id, m)">{{ paymentMethodLabels[m] }}</button>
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

      <ul v-if="data.warnings.length" aria-label="预检提示" class="grid gap-1 rounded-xl border border-[var(--risk)]/25 bg-[var(--risk-soft)]/70 px-3.5 py-2.5 text-sm text-[var(--risk)]">
        <li v-for="warning in data.warnings" :key="`${warning.code}:${warning.eventId ?? ''}`">
          {{ receiptEvidenceLabels[warning.code] ?? warning.code }}{{ warning.amountFen ? ` · ${money(warning.amountFen)}` : '' }}
        </li>
      </ul>

      <details v-if="data.attachments.length" ref="editPanel" class="rounded-lg border border-border px-3 text-sm">
        <summary class="flex min-h-11 cursor-pointer items-center font-medium">{{ locked ? '核对凭证' : '订正凭证' }}</summary>
        <div class="grid gap-3 pb-3">
          <UiChoice v-model="selected" :label="locked ? '需核对的凭证' : '需订正的凭证'" searchable :within-panel="embedded"
            :options="[{ value: '', label: '请选择凭证' }, ...data.attachments.map(item => ({ value: item.id, label: item.name }))]" />
          <div v-if="position >= 0 && data.attachments.length > 1" class="flex items-center justify-between gap-2" data-slot="carousel">
            <UiButton variant="outline" size="sm" :disabled="position === 0 || busy" @click="stepReceipt(-1)">上一份</UiButton>
            <p class="text-xs text-muted-foreground tabular-nums" aria-live="polite">{{ position + 1 }} / {{ data.attachments.length }}</p>
            <UiButton variant="outline" size="sm" :disabled="position >= data.attachments.length - 1 || busy" @click="stepReceipt(1)">下一份</UiButton>
          </div>
          <div v-if="changeable && picked" class="grid min-w-0 gap-3">
            <p class="text-xs text-muted-foreground">
              第 {{ picked.attempt }} 次识别 · {{ picked.sourceKind ? invoiceSourceKindLabels[picked.sourceKind] : (picked.source?.mode === 'live' ? '实时识图' : picked.source?.mode === 'mock' ? '模拟模式' : '本地解析') }}
              <span v-if="picked.isRedOffset || picked.isVoided" class="ml-1 rounded bg-[var(--pending-soft)] px-1.5 py-0.5 text-[10px] text-[var(--pending)]">已红冲/作废</span>
              · 点击字段查看原始依据
            </p>
            <div class="flex flex-wrap gap-2">
              <button v-for="(label,key) in fields" :key="key" type="button"
                class="min-h-10 max-w-full rounded-lg border px-2.5 text-xs break-all transition-colors focus-visible:border-ring focus-visible:outline-none"
                :class="sourceOpen && activeField === key ? 'border-primary bg-[var(--coral-soft)] font-medium text-primary' : fieldConfClass(key)"
                :aria-label="'定位' + label" @click="activeField = key; source?.locate(key)">{{ label }} · {{ display(key,picked.fact?.[key]) }}</button>
            </div>
            <div v-if="manual" class="grid gap-1 text-xs text-primary" role="status">人工订正已保存
              <p v-for="diff in differences" :key="diff" class="break-all">{{ diff }}</p>
            </div>
            <div class="grid min-w-0 grid-cols-1 items-start gap-3 max-sm:grid-rows-[35dvh_minmax(0,65dvh)] max-sm:overflow-hidden md:grid-cols-2">
            <TripReceiptSource :key="picked.id + picked.attempt" ref="source" v-model:open="sourceOpen" :item="picked" :url="endpoint + '/attachments/' + picked.id" class="max-sm:h-full max-sm:overflow-y-auto" />
            <form v-if="!locked" class="grid min-w-0 gap-2 max-sm:h-full max-sm:overflow-y-auto sm:grid-cols-2" :class="sourceOpen ? 'md:col-start-2' : 'md:col-span-full'" @submit.prevent="saveFields">
              <UiChoice v-model="kind" label="票据类型" :options="Object.entries(receiptKindLabels).map(([value, label]) => ({ value, label }))" />
              <UiChoice v-model="subcategory" label="舱位、座席或餐费类别" :options="[{ value: '', label: '未标注' },
                { value: 'economy', label: '经济舱' }, { value: 'second', label: '二等座' }, { value: 'meal', label: '餐补' }, { value: 'entertainment', label: '商务招待' }]" />
              <UiTravelDate v-model="date" label="日期" />
              <UiTravelDate v-if="kind === 'hotel_order'" v-model="endDate" :min="date" label="退房日期" />
              <UiMoneyField v-model="amount" label="金额（元）" />
              <label class="grid gap-1 text-xs font-medium text-muted-foreground">订单号<UiInput v-model.trim="order" maxlength="80" class="text-foreground" /></label>
              <label class="grid gap-1 text-xs font-medium text-muted-foreground">票据号码<UiInput v-model.trim="document" maxlength="80" class="text-foreground" /></label>
              <label class="grid gap-1 text-xs font-medium text-muted-foreground">支付流水号<UiInput v-model.trim="payment" maxlength="80" class="text-foreground" /></label>
              <label class="grid gap-1 text-xs font-medium text-muted-foreground">线路<UiInput v-model.trim="routeName" maxlength="80" class="text-foreground" /></label>
              <UiButton type="submit" class="min-h-11 justify-self-start sm:col-span-2" :disabled="busy">保存字段订正</UiButton>
            </form>
            </div>
            <div v-if="!locked" class="grid gap-2 border-t border-border pt-3">
              <UiChoice v-model="target" label="关联到费用事件" searchable :within-panel="embedded" :options="[{ value: '', label: '选择费用事件' },
                ...data.events.map(event => ({ value: event.id, label: receiptCategoryLabels[event.category] + ' · ' + event.date + ' · ' + money(event.amountFen) }))]" />
              <div class="flex flex-wrap gap-2">
                <UiButton type="button" variant="outline" class="min-h-11" :disabled="busy || !target"
                  @click="change({ kind: 'link', attachmentId: selected, eventId: target })">保存关联</UiButton>
                <UiButton type="button" variant="outline" class="min-h-11" :disabled="busy"
                  @click="change({ kind: 'link', attachmentId: selected, eventId: null })">排除凭证</UiButton>
              </div>
              <div class="mt-2 grid gap-2 border-t border-border pt-2 sm:flex sm:items-end">
                <UiChoice v-model="redOffsetTarget" label="红冲/作废旧票关联新票替换" :within-panel="embedded" class="flex-1"
                  :options="[{ value: '', label: '仅标记为已红冲/作废' }, ...data.attachments.filter(a => a.id !== selected).map(a => ({ value: a.id, label: a.name }))]" />
                <UiButton type="button" size="sm" variant="outline" :disabled="busy" @click="markRedOffset">标记红冲替换</UiButton>
              </div>
            </div>
          </div>
        </div>
      </details>
      <UiStatusNotice v-if="failure" tone="error">{{ failure }}</UiStatusNotice>
    </template>
  </UiCard>
</template>

<style scoped>
label, input { min-width: 0; }
</style>
