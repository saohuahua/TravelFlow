<script setup lang="ts">
import { ArrowRight, CalendarDays, CloudSun } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { claimStatusLabel, money, tripDatePhase, tripDates, tripDaysCount } from '~/lib/ui';

const props = defineProps<{
  trip: DemoTrip;
  phase: string;
  today: string;
  weatherText?: string;
  secondaryAction?: boolean;
}>();

const datePhase = computed(() => tripDatePhase(props.trip.startDate, props.trip.endDate, props.today));
const claimLabel = computed(() => claimStatusLabel(props.trip.claimStatus));
const remainingFen = computed(() => props.trip.budgetFen - props.trip.estimatedFen);
const usedPct = computed(() => props.trip.budgetFen ? Math.min(100, Math.round((props.trip.estimatedFen / props.trip.budgetFen) * 100)) : 0);

const primaryAction = computed(() => {
  if (props.trip.claimStatus === 'returned') {
    return { label: '去补件', to: `/trips/${encodeURIComponent(props.trip.id)}#supplements` };
  }
  if (props.trip.claimStatus === 'approved') {
    return { label: '查看审批单', to: `/trips/${encodeURIComponent(props.trip.id)}#reimbursement` };
  }
  if (props.trip.claimStatus) {
    return { label: '继续报销', to: `/trips/${encodeURIComponent(props.trip.id)}#reimbursement` };
  }
  return { label: '上传票据', to: `/trips/${encodeURIComponent(props.trip.id)}#receipt-upload-section` };
});
</script>

<template>
  <article
    aria-label="行程通票主卡"
    class="grid overflow-hidden rounded-[14px] border border-border bg-card lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]"
  >
    <!-- 70% Left Boarding Pass Body -->
    <div class="grid gap-2.5 p-3.5 sm:gap-3.5 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{{ datePhase.label }}</span>
          <span
            v-if="claimLabel"
            class="rounded px-2 py-0.5 text-[11px] font-semibold"
            :class="trip.claimStatus === 'returned'
              ? 'bg-[var(--risk-soft)] text-[var(--risk)]'
              : trip.claimStatus === 'approved'
                ? 'bg-[var(--success-soft)] text-[var(--success)]'
                : 'bg-[var(--pending-soft)] text-[var(--pending)]'"
          >
            {{ claimLabel }}
          </span>
          <span
            v-else-if="trip.pendingChangeStatus === 'pending'"
            class="rounded bg-[var(--pending-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--pending)]"
          >
            变更待财务批
          </span>
        </div>
        <span v-if="weatherText" class="inline-flex items-center gap-1 rounded-full border border-border bg-muted/30 px-2.5 py-0.5 text-[11px] text-muted-foreground">
          <CloudSun class="size-3.5 text-primary" aria-hidden="true" />{{ weatherText }}
        </span>
      </div>

      <div class="flex flex-wrap items-baseline gap-2 sm:gap-3">
        <span class="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{{ trip.fromCity }}</span>
        <ArrowRight class="size-4 shrink-0 self-center text-primary" aria-hidden="true" />
        <span class="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{{ trip.toCity }}</span>
        <h2 class="min-w-0 text-sm font-semibold text-foreground sm:ml-auto">{{ trip.title }}</h2>
      </div>

      <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
        <span class="inline-flex items-center gap-1"><CalendarDays class="size-3.5" aria-hidden="true" />{{ tripDates(trip.startDate, trip.endDate) }}（{{ tripDaysCount(trip.startDate, trip.endDate) }} 天）</span>
        <span class="font-mono">{{ trip.id }}</span>
      </div>

      <div v-if="trip.claimStatus" class="pt-1">
        <TripLogisticsProgressBar :status="trip.claimStatus" />
      </div>
    </div>

    <!-- 30% Right Budget Coupon Stub -->
    <div class="flex flex-col justify-between gap-2.5 border-t border-dashed border-[var(--coral-border)] bg-[var(--coral-surface)] p-3.5 sm:gap-3.5 sm:p-5 lg:border-t-0 lg:border-l">
      <div class="grid gap-1 tabular-nums">
        <div class="flex items-baseline justify-between gap-2">
          <span class="text-[11px] font-medium text-muted-foreground">预计 / 批准预算</span>
          <span class="text-[11px] font-semibold" :class="remainingFen < 0 ? 'text-[var(--risk)]' : 'text-foreground'">
            {{ remainingFen >= 0 ? `余 ${money(remainingFen)}` : `超 ${money(Math.abs(remainingFen))}` }}
          </span>
        </div>
        <p class="text-lg font-bold tracking-tight text-foreground">
          {{ money(trip.estimatedFen) }}
          <span class="text-xs font-normal text-muted-foreground"> / {{ money(trip.budgetFen) }}</span>
        </p>
        <div class="mt-0.5 h-1.5 overflow-hidden rounded-full bg-border">
          <div class="h-full rounded-full" :class="remainingFen < 0 ? 'bg-[var(--risk)]' : 'bg-primary'" :style="{ width: `${usedPct}%` }" />
        </div>
      </div>

      <div class="grid gap-1.5">
        <UiButton as-child :variant="secondaryAction ? 'outline' : 'default'" class="min-h-11 w-full">
          <NuxtLink :to="primaryAction.to">
            {{ primaryAction.label }}<ArrowRight class="size-4" aria-hidden="true" />
          </NuxtLink>
        </UiButton>
        <div class="flex items-center justify-between text-xs">
          <NuxtLink :to="{ path: '/trips', query: { trip: trip.id } }" class="inline-flex min-h-9 items-center font-medium text-primary hover:underline">问这趟行程</NuxtLink>
          <NuxtLink :to="`/trips/${encodeURIComponent(trip.id)}`" class="inline-flex min-h-9 items-center text-muted-foreground hover:text-foreground">查看行程</NuxtLink>
        </div>
      </div>
    </div>
  </article>
</template>
