<script setup lang="ts">
import type { PersonalItem } from '@travelflow/shared/tools';
import type { TripOverview } from '@travelflow/shared/trip';
import { errorPayload, money } from '~/lib/ui';

const props = defineProps<{ tripId: string }>();
const overview = ref<TripOverview | null>(null);
const checks = ref<PersonalItem[]>([]);
const error = ref('');
const loading = ref(false);

const statusLabels: Record<string, string> = { pending: '财务审核中', approved: '已批准', rejected: '未通过', stale: '已失效', expired: '已过期' };

const targets = computed(() => {
  const rows = (overview.value?.changeRequests ?? []).map((request) => ({
    key: `change-${request.id}`, title: `我已核对：${request.title}`,
    meta: `${statusLabels[request.status] ?? request.status} · 返程 ${request.returnDate} · ${money(request.totalFen)}`,
  }));
  if (!rows.length) rows.push({ key: 'trip-arrangement', title: '我已核对当前行程安排', meta: '按最新行程版本核对返程票、住宿与会议安排' });
  return rows;
});

const version = computed(() => overview.value?.trip.version ?? 1);
const existing = (key: string) => checks.value.find((item) => item.itemKey === key && item.sourceVersion === version.value);

async function load() {
  loading.value = true; error.value = '';
  try {
    const [detail, items] = await Promise.all([
      $fetch<TripOverview>(`/api/trips/${encodeURIComponent(props.tripId)}/overview`),
      $fetch<{ items: PersonalItem[] }>('/api/me/trip-items', { query: { tripId: props.tripId, kind: 'check' } }),
    ]);
    overview.value = detail;
    checks.value = items.items ?? [];
  } catch (cause) { error.value = errorPayload(cause)?.message || '核对信息加载失败'; }
  finally { loading.value = false; }
}

watch(() => props.tripId, load, { immediate: true });

async function addCheck(key: string, title: string) {
  error.value = '';
  try {
    const created = await $fetch<PersonalItem>('/api/me/trip-items', {
      method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { kind: 'check', tripId: props.tripId, itemKey: key, sourceVersion: version.value, title },
    });
    if (!existing(key) || existing(key)?.id !== created.id) checks.value = [created, ...checks.value.filter((item) => item.id !== created.id)];
  } catch (cause) { error.value = errorPayload(cause)?.message || '添加核对项失败'; }
}

async function toggle(item: PersonalItem) {
  error.value = '';
  try {
    const res = await $fetch<{ item: PersonalItem | null }>(`/api/me/trip-items/${encodeURIComponent(item.id)}`, {
      method: 'PATCH', headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { expectedVersion: item.version, action: 'check', done: !item.done },
    });
    if (res.item) checks.value = checks.value.map((row) => (row.id === res.item!.id ? res.item! : row));
  } catch (cause) { error.value = errorPayload(cause)?.message || '核对项更新失败，请重新加载'; }
}

async function withdraw(item: PersonalItem) {
  error.value = '';
  try {
    await $fetch(`/api/me/trip-items/${encodeURIComponent(item.id)}`, {
      method: 'PATCH', headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { expectedVersion: item.version, action: 'withdraw' },
    });
    checks.value = checks.value.filter((row) => row.id !== item.id);
  } catch (cause) { error.value = errorPayload(cause)?.message || '撤回失败，请重试'; }
}
</script>

<template>
  <div class="grid min-w-0 gap-3 text-sm">
    <p v-if="loading" class="text-xs text-muted-foreground">正在读取变更记录…</p>
    <p v-else-if="error" class="text-xs text-[var(--risk)]" role="alert">{{ error }}</p>
    <template v-if="overview">
      <section aria-label="变更记录" class="grid gap-1.5">
        <h3 class="text-xs font-semibold text-muted-foreground">原计划与批准记录（仅查看）</h3>
        <p v-if="!overview.changeRequests.length" class="text-xs text-muted-foreground">当前没有已提交的行程变更申请。</p>
        <ul v-else class="grid gap-1.5">
          <li v-for="request in overview.changeRequests" :key="request.id" class="rounded-lg border border-border px-2.5 py-2 text-xs">
            <span class="font-medium">{{ request.title }}</span>
            <span class="ml-1.5 text-muted-foreground">{{ statusLabels[request.status] ?? request.status }} · 返程 {{ request.returnDate }} · {{ money(request.totalFen) }}</span>
          </li>
        </ul>
      </section>
      <section aria-label="个人核对清单" class="grid gap-1.5">
        <h3 class="text-xs font-semibold text-muted-foreground">我的核对项（仅个人记录）</h3>
        <ul class="grid gap-1.5">
          <li v-for="target in targets" :key="target.key" class="flex items-start justify-between gap-2 rounded-lg border border-border p-2.5">
            <label v-if="existing(target.key)" class="flex min-w-0 flex-1 items-start gap-2">
              <input type="checkbox" class="mt-0.5 size-4" :checked="existing(target.key)!.done" @change="toggle(existing(target.key)!)" />
              <span class="min-w-0">
                <span class="block" :class="existing(target.key)!.done ? 'text-muted-foreground line-through' : ''">{{ target.title }}</span>
                <span class="mt-0.5 block text-[11px] text-muted-foreground">{{ target.meta }}</span>
              </span>
            </label>
            <div v-else class="min-w-0">
              <p>{{ target.title }}</p>
              <p class="mt-0.5 text-[11px] text-muted-foreground">{{ target.meta }}</p>
            </div>
            <UiButton v-if="!existing(target.key)" size="sm" variant="outline" @click="addCheck(target.key, target.title)">加入核对</UiButton>
            <UiButton v-else size="sm" variant="ghost" :aria-label="`撤回 ${target.title}`" @click="withdraw(existing(target.key)!)">撤回</UiButton>
          </li>
        </ul>
        <p class="text-[11px] text-muted-foreground">个人核对不代表已改签、已批准或已支付；行程版本变化后需要重新核对。</p>
      </section>
    </template>
  </div>
</template>
