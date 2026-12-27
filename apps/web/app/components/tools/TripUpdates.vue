<script setup lang="ts">
import { AlertTriangle, CloudSun, Plane, RefreshCw, TrainFront } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import type { PersonalItem } from '@travelflow/shared/tools';
import type { DepartureReminder, TransportStatus, TripUpdatesProjection, UpdateEnvelope } from '@travelflow/shared/trip-updates';
import { errorPayload } from '~/lib/ui';

const props = defineProps<{ trip: DemoTrip; compact?: boolean }>();

const loading = ref(false);
const refreshing = ref(false);
const error = ref('');
const leadMinutes = ref(120);
const updates = shallowRef<TripUpdatesProjection | null>(null);
const personalChecks = ref<PersonalItem[]>([]);
const checkBusy = ref('');

const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const statusLabels: Record<TransportStatus, string> = {
  on_time: '准点',
  delayed: '延误',
  cancelled: '已取消',
  gate_changed: '登机口变更',
  station_changed: '车站变更',
  unknown: '状态未知',
};

const envelopeBadge = (env: UpdateEnvelope<unknown>) => {
  if (env.state === 'ready') return { text: '已核实', cls: 'bg-[#08785D]/10 text-[#08785D]' };
  if (env.state === 'stale') return { text: '已过期 · 缓存', cls: 'bg-[#875100]/10 text-[#875100]' };
  if (env.state === 'unconfigured') return { text: '未配置', cls: 'bg-muted text-muted-foreground' };
  if (env.state === 'ambiguous') return { text: '待核对标识', cls: 'bg-[#875100]/10 text-[#875100]' };
  if (env.state === 'out_of_range') return { text: '超出范围', cls: 'bg-muted text-muted-foreground' };
  return { text: '暂不可用', cls: 'bg-[var(--risk)]/10 text-[var(--risk)]' };
};

const envelopeReason = (env: UpdateEnvelope<unknown>, fallback: string) =>
  'reason' in env ? (env.reason || fallback) : fallback;

async function load(refresh = false) {
  if (!props.trip?.id) return;
  if (refresh) refreshing.value = true;
  else loading.value = true;
  error.value = '';
  try {
    const [u, c] = await Promise.all([
      $fetch<TripUpdatesProjection>(`/api/trips/${encodeURIComponent(props.trip.id)}/updates`, {
        query: { leadMinutes: leadMinutes.value, ...(refresh ? { refresh: '1' } : {}) },
      }),
      $fetch<{ items: PersonalItem[] }>('/api/me/trip-items', {
        query: { tripId: props.trip.id, kind: 'check' },
      }).catch(() => ({ items: [] })),
    ]);
    updates.value = u;
    personalChecks.value = c.items ?? [];
  } catch (cause) {
    error.value = errorPayload(cause)?.message || '暂时无法读取出行动态';
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

function existingCheck(itemKey: string) {
  const version = updates.value?.tripVersion ?? 1;
  return personalChecks.value.find((row) => row.itemKey === itemKey && row.sourceVersion === version);
}

async function toggleReminderCheck(reminder: DepartureReminder) {
  if (checkBusy.value) return;
  checkBusy.value = reminder.id;
  try {
    const existing = existingCheck(reminder.itemKey);
    if (!existing) {
      const created = await $fetch<PersonalItem>('/api/me/trip-items', {
        method: 'POST',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: {
          kind: 'check',
          tripId: props.trip.id,
          itemKey: reminder.itemKey,
          sourceVersion: reminder.sourceVersion,
          title: reminder.title,
          done: true,
        },
      });
      personalChecks.value = [created, ...personalChecks.value];
    } else {
      const updated = await $fetch<{ item: PersonalItem | null }>(`/api/me/trip-items/${encodeURIComponent(existing.id)}`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { expectedVersion: existing.version, action: 'check', done: !existing.done },
      });
      if (updated.item) {
        personalChecks.value = personalChecks.value.map((row) => (row.id === updated.item!.id ? updated.item! : row));
      }
    }
  } catch {
    error.value = '个人核对保存失败，请重试';
  } finally {
    checkBusy.value = '';
  }
}

function onVisibilityChange() {
  if (!document.hidden) void load(false);
}

onMounted(() => {
  if (import.meta.client) document.addEventListener('visibilitychange', onVisibilityChange);
});
onScopeDispose(() => {
  if (import.meta.client) document.removeEventListener('visibilitychange', onVisibilityChange);
});

const allUnconfigured = computed(() => {
  const u = updates.value;
  if (!u) return false;
  return u.weather.state === 'unconfigured' && u.flight.state === 'unconfigured' && u.rail.state === 'unconfigured' && u.reminders.length === 0;
});

watch(() => [props.trip.id, leadMinutes.value], () => { void load(false); }, { immediate: true });
</script>

<template>
  <section aria-label="外部出行动态" class="grid min-w-0 gap-3 text-sm">
    <div v-if="compact && allUnconfigured" class="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>暂无实时出行信息</span>
      <UiButton size="sm" variant="ghost" class="h-8 min-h-8 px-2 text-xs" :disabled="loading || refreshing" @click="load(true)">
        <RefreshCw class="size-3.5" :class="refreshing ? 'animate-spin' : ''" aria-hidden="true" />刷新
      </UiButton>
    </div>
    <template v-else>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="min-w-0">
        <p class="text-xs text-muted-foreground">{{ trip.fromCity }} → {{ trip.toCity }} · {{ trip.startDate }} 至 {{ trip.endDate }}</p>
      </div>
      <div class="flex items-center gap-1.5">
        <UiChoice v-if="!compact" v-model="leadMinutes" label="提前提醒" hide-label
          :options="[{ value: 60, label: '提前 60 分钟' }, { value: 120, label: '提前 2 小时' }, { value: 180, label: '提前 3 小时' }]" />
        <UiButton size="sm" variant="outline" :disabled="loading || refreshing" @click="load(true)">
          <RefreshCw class="size-3.5" :class="refreshing ? 'animate-spin' : ''" aria-hidden="true" />
          {{ refreshing ? '刷新中' : '手动刷新' }}
        </UiButton>
      </div>
    </div>

    <UiStatusNotice v-if="error" tone="error">{{ error }}</UiStatusNotice>
    <p v-else-if="loading && !updates" role="status" class="text-xs text-muted-foreground">正在检查可用数据源…</p>

    <template v-else-if="updates">
      <!-- 天气通道 -->
      <div class="rounded-lg border border-border bg-card p-3 text-xs">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 font-semibold text-foreground">
            <CloudSun class="size-3.5 text-primary" aria-hidden="true" />目的地天气（{{ trip.toCity }}）
          </span>
          <span class="rounded px-1.5 py-0.5 text-[11px] font-medium" :class="envelopeBadge(updates.weather).cls">
            {{ envelopeBadge(updates.weather).text }}
          </span>
        </div>
        <template v-if="updates.weather.state === 'ready' || updates.weather.state === 'stale'">
          <p class="mt-1.5 text-sm font-semibold text-foreground">{{ updates.weather.data.summary }}</p>
          <p class="mt-0.5 text-muted-foreground">{{ updates.weather.data.advice }}</p>
          <ul v-if="!compact" class="mt-2 grid gap-1 border-t border-border pt-2 tabular-nums">
            <li v-for="day in updates.weather.data.days" :key="day.date" class="flex items-center justify-between gap-2">
              <span class="font-mono text-muted-foreground">{{ day.date }}</span>
              <span>{{ day.summary }}</span>
              <span class="font-medium">{{ day.tempMinC }}–{{ day.tempMaxC }}°C</span>
            </li>
          </ul>
          <p class="mt-2 text-[11px] text-muted-foreground">
            来源：{{ updates.weather.source }} · {{ updates.weather.state === 'stale' ? '上次更新于 ' : '更新于 ' }}{{ timeFormat.format(new Date(updates.weather.observedAt)) }}
          </p>
        </template>
        <p v-else class="mt-1.5 text-muted-foreground">{{ envelopeReason(updates.weather, '当前未接入可用天气源，不展示模拟数值。') }}</p>
      </div>

      <!-- 航班与铁路通道 -->
      <div v-for="item in ([
        { key: 'flight', label: '航班动态', icon: Plane, env: updates.flight },
        { key: 'rail', label: '铁路与车站动态', icon: TrainFront, env: updates.rail },
      ] as const)" :key="item.key" class="rounded-lg border border-border bg-card p-3 text-xs">
        <div class="flex items-center justify-between gap-2">
          <span class="flex items-center gap-1.5 font-semibold text-foreground">
            <component :is="item.icon" class="size-3.5 text-primary" aria-hidden="true" />{{ item.label }}
          </span>
          <div class="flex items-center gap-1.5">
            <span v-if="(item.env.state === 'ready' || item.env.state === 'stale') && item.env.data.changed"
              class="rounded bg-[var(--coral-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-primary">有更新</span>
            <span class="rounded px-1.5 py-0.5 text-[11px] font-medium" :class="envelopeBadge(item.env).cls">
              {{ envelopeBadge(item.env).text }}
            </span>
          </div>
        </div>
        <template v-if="item.env.state === 'ready' || item.env.state === 'stale'">
          <div class="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <span class="font-mono text-sm font-semibold text-foreground">{{ item.env.data.identifier }}</span>
            <span class="font-medium">{{ statusLabels[item.env.data.status] }}</span>
          </div>
          <dl class="mt-1.5 grid gap-1 text-muted-foreground tabular-nums">
            <div v-if="item.env.data.scheduledDeparture" class="flex justify-between gap-2">
              <dt>原计划出发</dt><dd>{{ item.env.data.scheduledDeparture }}</dd>
            </div>
            <div v-if="item.env.data.estimatedDeparture || item.env.data.actualDeparture" class="flex justify-between gap-2 text-foreground">
              <dt>{{ item.env.data.actualDeparture ? '实际出发' : '最新预计' }}</dt>
              <dd class="font-medium">{{ item.env.data.actualDeparture ?? item.env.data.estimatedDeparture }}</dd>
            </div>
            <div v-if="item.env.data.terminalOrStation" class="flex justify-between gap-2">
              <dt>航站楼 / 车站</dt>
              <dd>
                <span v-if="item.env.data.previousTerminalOrStation" class="mr-1 line-through">{{ item.env.data.previousTerminalOrStation }}</span>
                <span>{{ item.env.data.terminalOrStation }}</span>
              </dd>
            </div>
          </dl>
          <p class="mt-2 text-[11px] text-muted-foreground">
            来源：{{ item.env.source }} · {{ item.env.state === 'stale' ? '上次更新于 ' : '更新于 ' }}{{ timeFormat.format(new Date(item.env.observedAt)) }}
          </p>
        </template>
        <p v-else class="mt-1.5 text-muted-foreground">{{ envelopeReason(item.env, '当前未配置实时数据源，请以预订渠道为准。') }}</p>
      </div>

      <!-- 站内出发提醒（仅基于已确认动态，且个人核对不代表外部确认） -->
      <div v-if="updates.reminders.length" class="grid gap-1.5 rounded-lg border border-border bg-muted/25 p-3 text-xs">
        <p class="flex items-center gap-1.5 font-semibold text-foreground">
          <AlertTriangle class="size-3.5 text-primary" aria-hidden="true" />站内出行提醒
        </p>
        <ul class="grid gap-1.5">
          <li v-for="rem in updates.reminders" :key="rem.id" class="flex items-start justify-between gap-2 rounded-md border border-border bg-card p-2">
            <div class="min-w-0">
              <p class="font-medium" :class="existingCheck(rem.itemKey)?.done ? 'text-muted-foreground line-through' : ''">{{ rem.title }}</p>
              <p class="mt-0.5 text-muted-foreground">{{ rem.detail }}</p>
            </div>
            <UiButton size="sm" variant="outline" class="h-7 min-h-7 shrink-0 px-2 text-xs"
              :disabled="checkBusy === rem.id" @click="toggleReminderCheck(rem)">
              {{ existingCheck(rem.itemKey)?.done ? '已核对' : '标记已核对' }}
            </UiButton>
          </li>
        </ul>
        <p class="text-[11px] text-muted-foreground">个人核对不代表外部订单已确认；本页面不承诺接驳必达或自动推送。</p>
      </div>
    </template>
    </template>
  </section>
</template>
