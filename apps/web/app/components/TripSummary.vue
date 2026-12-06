<script setup lang="ts">
import { ArrowRight, CalendarDays, MapPin } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { money, tripDates } from '~/lib/ui';

const props = defineProps<{ trip: DemoTrip; compact?: boolean; detail?: boolean }>();
const used = computed(() => props.trip.budgetFen ? Math.round((props.trip.estimatedFen / props.trip.budgetFen) * 100) : 0);
</script>

<template>
  <UiCard class="overflow-hidden">
    <div class="p-5 sm:p-6" :class="{ 'pb-4!': compact }">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-medium tracking-wide text-muted-foreground">{{ trip.id }}</span>
        <span class="rounded-full bg-[#eaf7f2] px-2.5 py-1 text-xs font-semibold text-[var(--success)]">行程中</span>
      </div>
      <h2 class="mt-2 text-lg font-semibold" :class="{ 'sm:text-xl': !compact }">{{ trip.title }}</h2>
      <div class="mt-3 grid gap-2 text-sm text-muted-foreground" :class="{ 'sm:flex sm:gap-5': !compact }">
        <span class="flex items-center gap-2"><MapPin class="size-4" aria-hidden="true" />{{ trip.fromCity }} <ArrowRight class="size-3" aria-label="到" /> {{ trip.toCity }}</span>
        <span class="flex items-center gap-2"><CalendarDays class="size-4" aria-hidden="true" />{{ tripDates(trip.startDate, trip.endDate) }}</span>
      </div>
      <div class="mt-5 border-t border-border pt-4">
        <div class="flex items-end justify-between gap-2 text-sm">
          <span class="text-muted-foreground">预计 / 批准预算</span>
          <span class="text-right tabular-nums"><strong class="font-semibold">{{ money(trip.estimatedFen) }}</strong><span class="text-muted-foreground"> / {{ money(trip.budgetFen) }}</span></span>
        </div>
        <div class="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="预计预算占比" :aria-valuenow="Math.min(used, 100)" :aria-valuetext="`${used}%`">
          <div class="h-full rounded-full bg-primary" :style="{ width: `${Math.min(used, 100)}%` }" />
        </div>
      </div>
    </div>
    <div v-if="detail" class="border-t border-border px-4 py-2 sm:px-5">
      <UiButton as-child variant="ghost" class="text-primary"><NuxtLink :to="`/trips/${trip.id}`">查看行程<ArrowRight aria-hidden="true" /></NuxtLink></UiButton>
    </div>
  </UiCard>
</template>
