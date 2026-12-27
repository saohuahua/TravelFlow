<script setup lang="ts">
import { ArrowRight, CalendarDays, MapPin } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { claimStatusLabel, money, tripDatePhase, tripDates, tripDaysCount } from '~/lib/ui';

const props = defineProps<{
  trip: DemoTrip;
  badge?: string;
  compact?: boolean;
  detail?: boolean;
  breakdown?: { transportFen: number; hotelFen: number; incidentalsFen: number } | null;
}>();
const used = computed(() => props.trip.budgetFen ? Math.round((props.trip.estimatedFen / props.trip.budgetFen) * 100) : 0);
const days = computed(() => tripDaysCount(props.trip.startDate, props.trip.endDate));
const remaining = computed(() => props.trip.budgetFen - props.trip.estimatedFen);
const datePhase = computed(() => tripDatePhase(props.trip.startDate, props.trip.endDate));
const claimLabel = computed(() => claimStatusLabel(props.trip.claimStatus));
</script>

<template>
  <UiCard class="overflow-hidden">
    <div class="p-5 sm:p-6" :class="{ 'p-4!': compact }">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs text-muted-foreground">
          <span class="font-mono font-medium">{{ trip.id }}</span>
          <span>·</span>
          <span>{{ days }} 天 {{ Math.max(days - 1, 0) }} 晚</span>
        </div>
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{{ badge ?? datePhase.shortLabel }}</span>
          <span v-if="claimLabel" class="rounded-md px-2 py-0.5 text-xs font-semibold"
            :class="trip.claimStatus === 'returned' ? 'bg-[var(--risk-soft)] text-[var(--risk)]' : trip.claimStatus === 'approved' ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-[var(--pending-soft)] text-[var(--pending)]'">
            {{ claimLabel }}
          </span>
        </div>
      </div>
      <h2 class="mt-2 text-lg font-semibold tracking-tight" :class="{ 'sm:text-xl': !compact }">{{ trip.title }}</h2>
      <div class="mt-2.5 grid gap-1.5 text-sm text-muted-foreground" :class="{ 'sm:flex sm:items-center sm:gap-5': !compact }">
        <span class="flex items-center gap-1.5"><MapPin class="size-3.5 shrink-0" aria-hidden="true" />{{ trip.fromCity }} <ArrowRight class="size-3" aria-label="到" /> {{ trip.toCity }}</span>
        <span class="flex items-center gap-1.5"><CalendarDays class="size-3.5 shrink-0" aria-hidden="true" />{{ tripDates(trip.startDate, trip.endDate) }}</span>
      </div>

      <dl v-if="breakdown" class="mt-4 grid grid-cols-3 divide-x divide-border rounded-lg border border-border bg-muted/40 py-2.5 text-xs tabular-nums">
        <div class="px-3">
          <dt class="text-muted-foreground">交通</dt>
          <dd class="mt-0.5 font-semibold text-foreground">{{ money(breakdown.transportFen) }}</dd>
        </div>
        <div class="px-3">
          <dt class="text-muted-foreground">住宿</dt>
          <dd class="mt-0.5 font-semibold text-foreground">{{ money(breakdown.hotelFen) }}</dd>
        </div>
        <div class="px-3">
          <dt class="text-muted-foreground">杂费</dt>
          <dd class="mt-0.5 font-semibold text-foreground">{{ money(breakdown.incidentalsFen) }}</dd>
        </div>
      </dl>

      <div class="mt-4 border-t border-border pt-3.5">
        <div class="flex items-baseline justify-between gap-2 text-sm">
          <span class="text-muted-foreground">预计 / 批准预算</span>
          <span class="text-right tabular-nums">
            <strong class="font-semibold">{{ money(trip.estimatedFen) }}</strong>
            <span class="text-muted-foreground"> / {{ money(trip.budgetFen) }}</span>
          </span>
        </div>
        <div class="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="预计预算占比" :aria-valuenow="Math.min(used, 100)" :aria-valuetext="`${used}%`">
          <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.min(used, 100)}%` }" />
        </div>
        <p v-if="!compact" class="mt-2 flex items-center justify-between text-xs text-muted-foreground tabular-nums" :class="{ 'max-sm:hidden': detail }">
          <span>已占用 {{ used }}%</span>
          <span>{{ remaining >= 0 ? `剩余可用 ${money(remaining)}` : `超出 ${money(-remaining)}` }}</span>
        </p>
      </div>
    </div>
    <div v-if="detail" class="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-2 sm:px-5">
      <UiButton as-child variant="ghost" class="h-9 min-h-9 px-2 text-primary">
        <NuxtLink :to="`/trips/${trip.id}`">查看行程<ArrowRight aria-hidden="true" /></NuxtLink>
      </UiButton>
      <slot name="actions" />
    </div>
  </UiCard>
</template>
