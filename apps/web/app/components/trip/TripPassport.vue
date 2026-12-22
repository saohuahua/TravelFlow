<script setup lang="ts">
import { ArrowRight, CalendarDays, CloudSun, MapPin } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { money, tripDates, tripDaysCount } from '~/lib/ui';

const props = defineProps<{
  trip: DemoTrip;
  phase: string;
  today: string;
  weatherText?: string;
}>();

const daysLeft = computed(() => {
  const startMs = Date.parse(`${props.trip.startDate}T00:00:00Z`);
  const todayMs = Date.parse(`${props.today}T00:00:00Z`);
  return Math.round((startMs - todayMs) / 86_400_000);
});

const countdownLabel = computed(() => {
  if (props.trip.endDate < props.today) return '已结束';
  if (daysLeft.value > 0) return `距出发 ${daysLeft.value} 天`;
  if (daysLeft.value === 0) return '今日出发';
  return '行程进行中';
});

const remainingFen = computed(() => props.trip.budgetFen - props.trip.estimatedFen);
const usedPct = computed(() => props.trip.budgetFen ? Math.min(100, Math.round((props.trip.estimatedFen / props.trip.budgetFen) * 100)) : 0);

const activeStage = computed(() => {
  if (props.trip.claimStatus === 'approved') return 4;
  if (props.trip.claimStatus) return 3;
  if (props.trip.pendingChangeStatus === 'pending') return 2;
  return 1;
});
const stages = ['行程核准', '变更试算', '凭证归集', '报销打款'];
</script>

<template>
  <article
    aria-label="行程通票主卡"
    class="grid overflow-hidden rounded-[14px] border border-border bg-card lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]"
  >
    <!-- 70% Left Boarding Pass Body -->
    <div class="grid gap-4 p-5 sm:p-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2">
          <span class="rounded bg-[var(--coral-soft)] px-2 py-0.5 text-[11px] font-semibold text-primary">{{ phase }}</span>
          <span class="font-mono text-xs text-muted-foreground">{{ trip.id }}</span>
          <span class="rounded border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium tabular-nums">{{ countdownLabel }}</span>
        </div>
        <span v-if="weatherText" class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/30 px-2.5 py-0.5 text-[11px] text-muted-foreground">
          <CloudSun class="size-3.5 text-primary" aria-hidden="true" />{{ weatherText }}
        </span>
      </div>

      <div class="flex flex-wrap items-baseline gap-3">
        <span class="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{{ trip.fromCity }}</span>
        <span class="flex items-center gap-1 text-sm font-medium text-muted-foreground">
          <span class="h-px w-6 bg-border" />
          <ArrowRight class="size-4 text-primary" aria-hidden="true" />
          <span class="h-px w-6 bg-border" />
        </span>
        <span class="text-3xl font-bold tracking-tight text-foreground sm:text-4xl">{{ trip.toCity }}</span>
        <span class="ml-auto text-sm font-semibold text-foreground">{{ trip.title }}</span>
      </div>

      <div class="flex flex-wrap items-center gap-4 text-xs text-muted-foreground tabular-nums">
        <span class="inline-flex items-center gap-1"><CalendarDays class="size-3.5" aria-hidden="true" />{{ tripDates(trip.startDate, trip.endDate) }}（{{ tripDaysCount(trip.startDate, trip.endDate) }} 天）</span>
        <span class="inline-flex items-center gap-1"><MapPin class="size-3.5" aria-hidden="true" />目的地 {{ trip.toCity }}</span>
      </div>

      <!-- 4-segment lifecycle track -->
      <ol class="grid grid-cols-4 gap-2 pt-1" aria-label="行程四段进展">
        <li v-for="(label, idx) in stages" :key="label" class="grid gap-1">
          <div class="h-1.5 rounded-full transition-colors" :class="idx + 1 <= activeStage ? 'bg-primary' : 'bg-muted'" />
          <span class="text-[11px]" :class="idx + 1 === activeStage ? 'font-semibold text-primary' : 'text-muted-foreground'">{{ label }}</span>
        </li>
      </ol>
    </div>

    <!-- 30% Right Budget Coupon Stub -->
    <div class="flex flex-col justify-between gap-4 border-t border-dashed border-[var(--coral-border)] bg-[var(--coral-surface)] p-5 lg:border-t-0 lg:border-l">
      <div class="grid gap-1 tabular-nums">
        <span class="text-[11px] font-medium text-muted-foreground">行程预算余量</span>
        <p class="text-2xl font-bold tracking-tight" :class="remainingFen < 0 ? 'text-[var(--risk)]' : 'text-foreground'">
          {{ remainingFen >= 0 ? money(remainingFen) : `超 ${money(Math.abs(remainingFen))}` }}
        </p>
        <p class="text-[11px] text-muted-foreground">预计 {{ money(trip.estimatedFen) }} / 批复 {{ money(trip.budgetFen) }}</p>
        <div class="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border">
          <div class="h-full rounded-full" :class="remainingFen < 0 ? 'bg-[var(--risk)]' : 'bg-primary'" :style="{ width: `${usedPct}%` }" />
        </div>
      </div>

      <div class="grid gap-2">
        <UiButton as-child class="w-full">
          <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}#receipt-upload`">
            上传票据 / 办理报销<ArrowRight class="size-4" aria-hidden="true" />
          </NuxtLink>
        </UiButton>
        <div class="flex items-center justify-between text-xs">
          <NuxtLink :to="{ path: '/trips', query: { trip: trip.id } }" class="font-medium text-primary hover:underline">问这趟行程</NuxtLink>
          <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}`" class="text-muted-foreground hover:text-foreground">行程明细</NuxtLink>
        </div>
      </div>
    </div>
  </article>
</template>
