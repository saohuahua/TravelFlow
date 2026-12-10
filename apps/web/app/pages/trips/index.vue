<script setup lang="ts">
import { ArrowRight, Sparkles } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { money } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '我的差旅' });
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('trips', () => request<DemoTrip[]>('/api/trips'));
const filter = ref<'all' | 'in_progress'>('all');
const filtered = computed(() => (data.value ?? []).filter((trip) => filter.value === 'all' || trip.status === filter.value));
const totals = computed(() => (data.value ?? []).reduce(
  (acc, item) => ({ estimatedFen: acc.estimatedFen + item.estimatedFen, budgetFen: acc.budgetFen + item.budgetFen }),
  { estimatedFen: 0, budgetFen: 0 },
));
</script>

<template>
  <div class="page-width">
    <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-[1.75rem] font-bold tracking-tight">我的差旅</h1>
        <p v-if="data?.length" class="mt-1 text-xs text-muted-foreground tabular-nums">
          共 {{ data.length }} 项行程 · 预计合计 {{ money(totals.estimatedFen) }} · 批准预算合计 {{ money(totals.budgetFen) }}
        </p>
      </div>
      <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="group" aria-label="行程状态筛选">
        <button type="button" class="rounded-md px-3 py-1.5 transition-colors" :class="filter === 'all' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'"
          @click="filter = 'all'">全部</button>
        <button type="button" class="rounded-md px-3 py-1.5 transition-colors" :class="filter === 'in_progress' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'"
          @click="filter = 'in_progress'">进行中</button>
      </div>
    </div>

    <div v-if="error" role="alert" class="flex items-center gap-3 text-sm">行程暂不可用<UiButton @click="refresh()">重试</UiButton></div>
    <div v-else-if="filtered.length" class="grid gap-4 md:grid-cols-2">
      <TripSummary v-for="trip in filtered" :key="trip.id" :trip="trip" detail>
        <template #actions>
          <UiButton as-child variant="outline" class="h-9 min-h-9 px-3 text-xs">
            <NuxtLink :to="{ path: '/agent', query: { trip: trip.id } }">
              <Sparkles class="size-3.5" aria-hidden="true" />方案试算<ArrowRight class="size-3.5" aria-hidden="true" />
            </NuxtLink>
          </UiButton>
        </template>
      </TripSummary>
    </div>
    <p v-else class="text-sm text-muted-foreground">暂无符合条件的行程</p>
  </div>
</template>
