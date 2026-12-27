<script setup lang="ts">
import { ArrowRight, ChevronRight, LayoutGrid, List } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { claimStatusLabel, money, tripDatePhase, tripDates, tripDaysCount } from '~/lib/ui';

const filterOptions = [
  ['all', '全部'],
  ['in_progress', '办理中'],
  ['returned', '待补件'],
  ['approved', '审批通过'],
] as const;
type TripFilter = typeof filterOptions[number][0];
const filterIds = filterOptions.map(([id]) => id) as TripFilter[];

const route = useRoute();
const router = useRouter();
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('trips-ledger', () => request<DemoTrip[]>('/api/trips'));

const initialFilter = filterIds.find((id) => id === route.query.filter);
const filter = ref<TripFilter>(initialFilter ?? 'all');
const viewMode = ref<'ledger' | 'cards'>(route.query.view === 'cards' ? 'cards' : 'ledger');

watch(() => route.query.filter, (value) => {
  filter.value = filterIds.find((id) => id === value) ?? 'all';
});
watch(() => route.query.view, (value) => {
  if (value === 'cards' || value === 'ledger') viewMode.value = value;
});

function syncQuery() {
  const query = { ...route.query };
  if (filter.value === 'all') delete query.filter;
  else query.filter = filter.value;
  query.view = viewMode.value;
  void router.replace({ query });
}

function selectFilter(next: TripFilter) {
  filter.value = next;
  syncQuery();
}

function selectView(next: 'ledger' | 'cards') {
  viewMode.value = next;
  syncQuery();
}

const filtered = computed(() => (data.value ?? []).filter((trip) => {
  if (filter.value === 'all') return true;
  if (filter.value === 'returned') return trip.claimStatus === 'returned';
  if (filter.value === 'approved') return trip.claimStatus === 'approved';
  return trip.status === 'in_progress' && trip.claimStatus !== 'approved';
}));

const totals = computed(() => (data.value ?? []).reduce(
  (acc, item) => ({
    estimatedFen: acc.estimatedFen + item.estimatedFen,
    budgetFen: acc.budgetFen + item.budgetFen,
    returned: acc.returned + (item.claimStatus === 'returned' ? 1 : 0),
    approved: acc.approved + (item.claimStatus === 'approved' ? 1 : 0),
  }),
  { estimatedFen: 0, budgetFen: 0, returned: 0, approved: 0 },
));

function statusBadge(trip: DemoTrip) {
  if (trip.claimStatus) {
    const cls = trip.claimStatus === 'returned'
      ? 'bg-[var(--risk-soft)] text-[var(--risk)]'
      : trip.claimStatus === 'approved'
        ? 'bg-[var(--success-soft)] text-[var(--success)]'
        : 'bg-[var(--pending-soft)] text-[var(--pending)]';
    return { label: claimStatusLabel(trip.claimStatus), cls };
  }
  if (trip.pendingChangeStatus === 'pending') {
    return { label: '变更待批', cls: 'bg-[var(--pending-soft)] text-[var(--pending)]' };
  }
  return { label: tripDatePhase(trip.startDate, trip.endDate).shortLabel, cls: 'bg-muted text-muted-foreground' };
}

function rowHref(trip: DemoTrip) {
  return `/trips/${trip.id}${trip.claimStatus === 'returned' ? '#supplements' : ''}`;
}
</script>

<template>
  <section aria-label="我的差旅行程" class="grid gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="inline-flex max-w-full overflow-x-auto rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="group" aria-label="行程状态筛选">
        <button
          v-for="tab in filterOptions"
          :key="tab[0]"
          type="button"
          class="shrink-0 rounded-md border px-2.5 py-1.5 transition-colors focus-visible:border-ring focus-visible:outline-none"
          :class="filter === tab[0] ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
          @click="selectFilter(tab[0])"
        >
          {{ tab[1] }}
        </button>
      </div>

      <div class="hidden sm:inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs" role="group" aria-label="视图模式">
        <button
          type="button"
          class="flex items-center gap-1 rounded-md border px-2 py-1.5 transition-colors focus-visible:border-ring focus-visible:outline-none"
          :class="viewMode === 'ledger' ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
          @click="selectView('ledger')"
        >
          <List class="size-3.5" aria-hidden="true" />明细表
        </button>
        <button
          type="button"
          class="flex items-center gap-1 rounded-md border px-2 py-1.5 transition-colors focus-visible:border-ring focus-visible:outline-none"
          :class="viewMode === 'cards' ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
          @click="selectView('cards')"
        >
          <LayoutGrid class="size-3.5" aria-hidden="true" />卡片
        </button>
      </div>
    </div>

    <!-- Desktop always-on KPI strip; mobile collapsed summary so first trip row appears immediately -->
    <div v-if="data?.length" class="hidden md:grid hairline-bento grid-cols-4">
      <div class="bg-card px-4 py-3">
        <span class="micro-label">行程总数</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">{{ data.length }} 项</p>
      </div>
      <div class="bg-card px-4 py-3">
        <span class="micro-label">预计开销合计</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">{{ money(totals.estimatedFen) }}</p>
      </div>
      <div class="bg-card px-4 py-3">
        <span class="micro-label">批准预算总额</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">{{ money(totals.budgetFen) }}</p>
      </div>
      <div class="bg-card px-4 py-3">
        <span class="micro-label">待补件 / 审批通过</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">
          <span :class="totals.returned ? 'text-[var(--risk)]' : ''">{{ totals.returned }}</span>
          <span class="mx-1 text-muted-foreground">/</span>
          <span class="text-[var(--success)]">{{ totals.approved }}</span>
        </p>
      </div>
    </div>

    <div v-if="error" role="alert" class="flex items-center gap-3 text-sm">行程暂不可用<UiButton @click="refresh()">重试</UiButton></div>

    <template v-else-if="filtered.length">
      <!-- Mobile compact list (default on <768px so first trip sits near the top of 390px/320px screen) -->
      <ul class="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card md:hidden">
        <li v-for="trip in filtered" :key="trip.id">
          <NuxtLink :to="rowHref(trip)" class="flex min-h-16 items-center justify-between gap-3 px-3.5 py-3 hover:bg-muted/40">
            <div class="min-w-0 flex-1 grid gap-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="truncate text-sm font-semibold text-foreground">{{ trip.title }}</span>
                <span class="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold" :class="statusBadge(trip).cls">
                  {{ statusBadge(trip).label }}
                </span>
              </div>
              <p class="truncate text-xs text-muted-foreground tabular-nums">
                {{ trip.fromCity }} → {{ trip.toCity }} · {{ tripDates(trip.startDate, trip.endDate) }}
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-1.5 text-right tabular-nums">
              <div>
                <p class="text-sm font-semibold text-foreground">{{ money(trip.estimatedFen) }}</p>
                <p class="text-[10px] text-muted-foreground">预算 {{ money(trip.budgetFen) }}</p>
              </div>
              <ChevronRight class="size-4 text-muted-foreground" aria-hidden="true" />
            </div>
          </NuxtLink>
        </li>
      </ul>

      <!-- Desktop ledger table or cards -->
      <div v-if="viewMode === 'ledger'" class="hidden md:block overflow-hidden rounded-xl border border-border bg-card">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[44rem] text-left text-sm">
            <thead class="border-b border-border bg-muted/50 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <tr>
                <th class="px-4 py-2.5">行程与路线</th>
                <th class="px-3 py-2.5">日期范围</th>
                <th class="px-3 py-2.5">预算进度</th>
                <th class="px-3 py-2.5">预计 / 批准</th>
                <th class="px-3 py-2.5">状态</th>
                <th class="px-4 py-2.5 text-right">操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              <tr v-for="trip in filtered" :key="trip.id" class="dense-row transition-colors hover:bg-muted/40">
                <td class="px-4 py-3">
                  <NuxtLink :to="`/trips/${trip.id}`" class="font-semibold text-foreground hover:text-primary">{{ trip.title }}</NuxtLink>
                  <div class="mt-0.5 text-xs text-muted-foreground">{{ trip.fromCity }} → {{ trip.toCity }} <span class="font-mono">· {{ trip.id }}</span></div>
                </td>
                <td class="px-3 py-3 text-xs text-muted-foreground tabular-nums">
                  <div class="font-medium text-foreground">{{ tripDates(trip.startDate, trip.endDate) }}</div>
                  <div>共 {{ tripDaysCount(trip.startDate, trip.endDate) }} 天</div>
                </td>
                <td class="px-3 py-3 tabular-nums">
                  <div class="flex items-center gap-2">
                    <div class="h-2 w-24 overflow-hidden rounded-full bg-muted">
                      <div
                        class="h-full rounded-full"
                        :class="trip.estimatedFen > trip.budgetFen ? 'bg-[var(--risk)]' : 'bg-[var(--success)]'"
                        :style="{ width: `${Math.min(100, Math.round((trip.estimatedFen / Math.max(1, trip.budgetFen)) * 100))}%` }"
                      />
                    </div>
                    <span class="font-mono text-xs text-muted-foreground">{{ Math.round((trip.estimatedFen / Math.max(1, trip.budgetFen)) * 100) }}%</span>
                  </div>
                </td>
                <td class="px-3 py-3 text-xs tabular-nums">
                  <div class="font-semibold text-foreground">{{ money(trip.estimatedFen) }}</div>
                  <div class="text-muted-foreground">批准 {{ money(trip.budgetFen) }}</div>
                </td>
                <td class="px-3 py-3 text-xs">
                  <span class="inline-flex rounded px-2 py-0.5 font-medium" :class="statusBadge(trip).cls">
                    {{ statusBadge(trip).label }}
                  </span>
                </td>
                <td class="px-4 py-3 text-right">
                  <div class="inline-flex items-center gap-2">
                    <NuxtLink :to="rowHref(trip)" class="rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted">
                      {{ trip.claimStatus === 'returned' ? '去补件' : '查看详情' }}
                    </NuxtLink>
                    <NuxtLink
                      :to="`/trips?trip=${encodeURIComponent(trip.id)}`"
                      class="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-[var(--coral-soft)] px-2.5 py-1 text-xs font-medium text-primary hover:border-primary"
                    >
                      问助手
                    </NuxtLink>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else class="hidden md:grid gap-4 md:grid-cols-2">
        <TripSummary v-for="trip in filtered" :key="trip.id" :trip="trip" detail>
          <template #actions>
            <UiButton as-child variant="outline" class="h-9 min-h-9 px-3 text-xs">
              <NuxtLink :to="`/trips?trip=${encodeURIComponent(trip.id)}`">
                问这趟行程<ArrowRight class="size-3.5" aria-hidden="true" />
              </NuxtLink>
            </UiButton>
          </template>
        </TripSummary>
      </div>

      <details v-if="data?.length" class="rounded-lg border border-border bg-card px-3.5 py-2 text-xs md:hidden">
        <summary class="cursor-pointer font-medium text-muted-foreground">查看汇总（共 {{ data.length }} 项 · 预计 {{ money(totals.estimatedFen) }}）</summary>
        <dl class="mt-2 grid grid-cols-2 gap-2 border-t border-border pt-2 tabular-nums">
          <div><dt class="text-muted-foreground">预计开销</dt><dd class="font-semibold">{{ money(totals.estimatedFen) }}</dd></div>
          <div><dt class="text-muted-foreground">批准预算</dt><dd class="font-semibold">{{ money(totals.budgetFen) }}</dd></div>
          <div><dt class="text-muted-foreground">待补件</dt><dd class="font-semibold text-[var(--risk)]">{{ totals.returned }} 项</dd></div>
          <div><dt class="text-muted-foreground">审批通过</dt><dd class="font-semibold text-[var(--success)]">{{ totals.approved }} 项</dd></div>
        </dl>
      </details>
    </template>
    <div v-else class="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
      <span>暂无符合条件的行程</span>
      <UiButton v-if="filter !== 'all'" size="sm" variant="outline" @click="selectFilter('all')">查看全部行程</UiButton>
    </div>
  </section>
</template>
