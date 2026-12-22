<script setup lang="ts">
import type { PersonalItem } from '@travelflow/shared/tools';
import { errorPayload, money } from '~/lib/ui';

const props = defineProps<{ tripId: string; mode: 'note' | 'expense' }>();
const items = ref<PersonalItem[]>([]);
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const title = ref('');
const note = ref('');
const day = ref('');
const amount = ref('');

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const totalFen = computed(() => items.value.reduce((sum, item) => sum + (item.amountFen ?? 0), 0));

async function load() {
  loading.value = true;
  error.value = '';
  try {
    const res = await $fetch<{ items: PersonalItem[] }>('/api/me/trip-items', { query: { tripId: props.tripId, kind: props.mode } });
    items.value = res.items ?? [];
  } catch (cause) { error.value = errorPayload(cause)?.message || '个人记录加载失败'; }
  finally { loading.value = false; }
}

watch(() => [props.tripId, props.mode], load, { immediate: true });

async function add() {
  const value = title.value.trim();
  if (!value) { error.value = '请填写标题'; return; }
  const body = props.mode === 'expense'
    ? (() => {
        const yuan = Number(amount.value);
        if (!Number.isFinite(yuan) || yuan <= 0) { error.value = '请填写大于 0 的金额'; return null; }
        return { kind: 'expense' as const, tripId: props.tripId, title: value, amountFen: Math.round(yuan * 100), businessDate: day.value || today(), ...(note.value.trim() ? { note: note.value.trim() } : {}) };
      })()
    : { kind: 'note' as const, tripId: props.tripId, title: value, ...(day.value ? { businessDate: day.value } : {}), ...(note.value.trim() ? { note: note.value.trim() } : {}) };
  if (!body) return;
  saving.value = true;
  error.value = '';
  try {
    const created = await $fetch<PersonalItem>('/api/me/trip-items', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body });
    items.value = [created, ...items.value];
    title.value = ''; note.value = ''; day.value = ''; amount.value = '';
  } catch (cause) { error.value = errorPayload(cause)?.message || '保存失败，请重试'; }
  finally { saving.value = false; }
}

async function withdraw(item: PersonalItem) {
  error.value = '';
  try {
    await $fetch(`/api/me/trip-items/${encodeURIComponent(item.id)}`, { method: 'PATCH', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { expectedVersion: item.version, action: 'withdraw' } });
    items.value = items.value.filter((row) => row.id !== item.id);
  } catch (cause) { error.value = errorPayload(cause)?.message || '撤回失败，请重试'; }
}
</script>

<template>
  <div class="grid min-w-0 gap-3 text-sm">
    <p class="text-xs text-muted-foreground">
      {{ mode === 'expense' ? '个人记录，仅自己可见，未计入报销、预算或审批。' : '个人备注，仅自己可见，默认不进入模型上下文或导出。' }}
    </p>
    <form class="grid gap-2" @submit.prevent="add">
      <UiInput v-model="title" :aria-label="mode === 'expense' ? '消费标题' : '备注标题'" :placeholder="mode === 'expense' ? '例如：机场打车' : '例如：会议室在 3 层'" maxlength="120" />
      <div v-if="mode === 'expense'" class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <UiInput v-model="amount" type="number" inputmode="decimal" min="0.01" step="0.01" aria-label="金额（元）" placeholder="金额（元）" />
        <UiTravelDate v-model="day" label="日期" />
      </div>
      <UiTravelDate v-if="mode === 'note'" v-model="day" label="日期（可选）" />
      <UiTextarea v-model="note" rows="2" maxlength="500" :aria-label="mode === 'expense' ? '消费备注' : '备注内容'" :placeholder="mode === 'expense' ? '补充说明（可选）' : '补充内容（可选）'" />
      <UiButton type="submit" size="sm" class="justify-self-start" :disabled="saving">{{ saving ? '保存中…' : mode === 'expense' ? '记一笔' : '保存备注' }}</UiButton>
    </form>
    <p v-if="error" class="text-xs text-[var(--risk)]" role="alert">{{ error }}</p>
    <p v-if="mode === 'expense' && items.length" class="text-xs font-medium">个人消费合计 {{ money(totalFen) }} · 不计入报销</p>
    <p v-if="loading" class="text-xs text-muted-foreground">正在加载…</p>
    <p v-else-if="!items.length" class="text-xs text-muted-foreground">暂无记录。</p>
    <ul v-else class="grid gap-2">
      <li v-for="item in items" :key="item.id" class="flex items-start justify-between gap-2 rounded-lg border border-border p-2.5">
        <div class="min-w-0">
          <p class="truncate font-medium">
            {{ item.title }}<span v-if="item.amountFen != null" class="ml-2 tabular-nums">{{ money(item.amountFen) }}</span>
          </p>
          <p v-if="item.businessDate || item.note" class="mt-0.5 text-xs text-muted-foreground">{{ item.businessDate }}<span v-if="item.note"> · {{ item.note }}</span></p>
        </div>
        <UiButton variant="ghost" size="sm" :aria-label="`撤回 ${item.title}`" @click="withdraw(item)">撤回</UiButton>
      </li>
    </ul>
  </div>
</template>
