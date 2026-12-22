<script setup lang="ts">
import { ArrowRight, LayoutGrid, List, Sparkles } from 'lucide-vue-next';
import { reimbursementStatusLabels } from '@travelflow/shared/receipt';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { money, tripDates, tripDaysCount } from '~/lib/ui';

const filterOptions = [
  ['all', '全部'],
  ['in_progress', '进行中'],
  ['returned', '待补件'],
  ['approved', '已归档'],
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

onMounted(() => {
  if (route.query.view === 'ledger' || route.query.view === 'cards') return;
  if (window.matchMedia('(max-width: 767px)').matches) viewMode.value = 'cards';
});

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
</script>

<template>
  <section aria-label="我的差旅行程" class="grid gap-4">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="group" aria-label="行程状态筛选">
        <button
          v-for="tab in filterOptions"
          :key="tab[0]"
          type="button"
          class="rounded-md border px-2.5 py-1.5 transition-colors focus-visible:border-ring focus-visible:outline-none"
          :class="filter === tab[0] ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
          @click="selectFilter(tab[0])"
        >
          {{ tab[1] }}
        </button>
      </div>

      <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs" role="group" aria-label="视图模式">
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
          <LayoutGrid class="size-3.5" aria-hidden="true" />卡片视图
        </button>
      </div>
    </div>

    <div v-if="data?.length" class="hairline-bento grid-cols-2 md:grid-cols-4">
      <div class="bg-card px-4 py-3">
        <span class="micro-label">行程总数</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">{{ data.length }} 项</p>
      </div>
      <div class="bg-card px-4 py-3">
        <span class="micro-label">预计开销合计</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">{{ money(totals.estimatedFen) }}</p>
      </div>
      <div class="bg-card px-4 py-3">
        <span class="micro-label">批复预算总额</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">{{ money(totals.budgetFen) }}</p>
      </div>
      <div class="bg-card px-4 py-3">
        <span class="micro-label">待补件 / 已归档</span>
        <p class="mt-1 text-lg font-semibold tabular-nums">
          <span :class="totals.returned ? 'text-[var(--risk)]' : ''">{{ totals.returned }}</span>
          <span class="mx-1 text-muted-foreground">/</span>
          <span class="text-[#08785D]">{{ totals.approved }}</span>
        </p>
      </div>
    </div>

    <div v-if="error" role="alert" class="flex items-center gap-3 text-sm">行程暂不可用<UiButton @click="refresh()">重试</UiButton></div>

    <template v-else-if="filtered.length">
      <div v-if="viewMode === 'ledger'" class="overflow-hidden rounded-xl border border-border bg-card">
        <div class="overflow-x-auto">
          <table class="w-full min-w-[44rem] text-left text-sm">
            <thead class="border-b border-border bg-muted/50 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <tr>
                <th class="px-4 py-2.5">行程单与城市</th>
                <th class="px-3 py-2.5">日期范围</th>
                <th class="px-3 py-2.5">预算进度</th>
                <th class="px-3 py-2.5">预计 / 批复</th>
                <th class="px-3 py-2.5">业务状态</th>
                <th class="px-4 py-2.5 text-right">快捷操作</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              <tr v-for="trip in filtered" :key="trip.id" class="dense-row transition-colors hover:bg-muted/40">
                <td class="px-4 py-3">
                  <NuxtLink :to="`/trips/${trip.id}`" class="font-semibold text-foreground hover:text-primary">{{ trip.title }}</NuxtLink>
                  <div class="mt-0.5 font-mono text-xs text-muted-foreground">{{ trip.id }} · {{ trip.fromCity }} → {{ trip.toCity }}</div>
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
                        :class="trip.estimatedFen > trip.budgetFen ? 'bg-[var(--risk)]' : 'bg-[#08785D]'"
                        :style="{ width: `${Math.min(100, Math.round((trip.estimatedFen / Math.max(1, trip.budgetFen)) * 100))}%` }"
                      />
                    </div>
                    <span class="font-mono text-xs text-muted-foreground">{{ Math.round((trip.estimatedFen / Math.max(1, trip.budgetFen)) * 100) }}%</span>
                  </div>
                </td>
                <td class="px-3 py-3 text-xs tabular-nums">
                  <div class="font-semibold text-foreground">{{ money(trip.estimatedFen) }}</div>
                  <div class="text-muted-foreground">批复 {{ money(trip.budgetFen) }}</div>
                </td>
                <td class="px-3 py-3 text-xs">
                  <span
                    v-if="trip.claimStatus"
                    class="inline-flex rounded px-2 py-0.5 font-medium"
                    :class="trip.claimStatus === 'returned' ? 'bg-[var(--risk)]/10 text-[var(--risk)]' : trip.claimStatus === 'approved' ? 'bg-[#08785D]/10 text-[#08785D]' : 'bg-muted text-foreground'"
                  >
                    {{ reimbursementStatusLabels[trip.claimStatus as keyof typeof reimbursementStatusLabels] ?? trip.claimStatus }}
                  </span>
                  <span v-else-if="trip.pendingChangeStatus === 'pending'" class="inline-flex rounded bg-[#875100]/10 px-2 py-0.5 font-medium text-[#875100]">
                    变更待财务批准
                  </span>
                  <span v-else class="inline-flex rounded bg-muted px-2 py-0.5 text-muted-foreground">进行中</span>
                </td>
                <td class="px-4 py-3 text-right">
                  <div class="inline-flex items-center gap-2">
                    <NuxtLink :to="`/trips/${trip.id}${trip.claimStatus === 'returned' ? '#supplements' : ''}`" class="rounded-lg border border-border px-2.5 py-1 text-xs font-medium hover:bg-muted">{{ trip.claimStatus === 'returned' ? '查看补件要求' : '详情与凭证' }}</NuxtLink>
                    <NuxtLink
                      :to="`/trips?trip=${encodeURIComponent(trip.id)}`"
                      class="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-[var(--coral-soft)] px-2.5 py-1 text-xs font-medium text-primary hover:border-primary"
                    >
                      <Sparkles class="size-3" aria-hidden="true" />用助手
                    </NuxtLink>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div v-else class="grid gap-4 md:grid-cols-2">
        <TripSummary v-for="trip in filtered" :key="trip.id" :trip="trip" detail>
          <template #actions>
            <UiButton as-child variant="outline" class="h-9 min-h-9 px-3 text-xs">
              <NuxtLink :to="`/trips?trip=${encodeURIComponent(trip.id)}`">
                <Sparkles class="size-3.5" aria-hidden="true" />用助手<ArrowRight class="size-3.5" aria-hidden="true" />
              </NuxtLink>
            </UiButton>
          </template>
        </TripSummary>
      </div>
    </template>
    <div v-else class="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-5 text-sm text-muted-foreground">
      <span>暂无符合条件的行程</span>
      <UiButton v-if="filter !== 'all'" size="sm" variant="outline" @click="selectFilter('all')">查看全部行程</UiButton>
    </div>
  </section>
</template>
