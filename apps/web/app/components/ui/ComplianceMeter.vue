<script setup lang="ts">
import { money } from '~/lib/ui';

const props = defineProps<{
  label?: string;
  actualFen: number;
  limitFen?: number | null;
  budgetFen?: number | null;
  limitLabel?: string;
  budgetLabel?: string;
  compact?: boolean;
  pendingReview?: boolean;
}>();

const scale = computed(() => Math.max(props.actualFen, props.limitFen ?? 0, props.budgetFen ?? 0, 1) * 1.08);
const pct = (value: number) => `${Math.min(100, Math.max(props.actualFen === 0 ? 0 : 4, Math.round((value / scale.value) * 100)))}%`;

const tone = computed(() => {
  if (props.limitFen != null && props.actualFen > props.limitFen) return 'risk';
  if (props.budgetFen != null && props.actualFen > props.budgetFen) return 'pending';
  if (props.pendingReview) return 'pending';
  return 'success';
});

const statusText = computed(() => {
  if (props.limitFen != null && props.actualFen > props.limitFen) return '超出制度标准';
  if (props.budgetFen != null && props.actualFen > props.budgetFen) return '超预算需审批';
  if (props.pendingReview) return '待核对（尚未计入全部费用）';
  return '符合标准与预算';
});

const barClass = computed(() => tone.value === 'risk'
  ? 'bg-[var(--risk)]'
  : tone.value === 'pending'
    ? 'bg-[var(--pending)]'
    : 'bg-[var(--success)]');

const textClass = computed(() => tone.value === 'risk'
  ? 'text-[var(--risk)]'
  : tone.value === 'pending'
    ? 'text-[var(--pending)]'
    : 'text-[var(--success)]');
</script>

<template>
  <div class="grid gap-1.5 text-xs">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <span v-if="label" class="font-medium text-muted-foreground">{{ label }}</span>
      <span class="font-medium" :class="textClass">{{ statusText }}</span>
    </div>
    <div class="relative h-2 overflow-visible rounded-full bg-muted" role="presentation">
      <div class="h-full rounded-full transition-all" :class="barClass" :style="{ width: pct(actualFen) }" />
      <span v-if="limitFen != null" class="absolute -top-0.5 h-3 w-0.5 bg-foreground/70" :style="{ left: pct(limitFen) }"
        :title="`${limitLabel ?? '制度线'} ${money(limitFen)}`" />
      <span v-if="budgetFen != null" class="absolute -top-0.5 h-3 w-0.5 bg-primary" :style="{ left: pct(budgetFen) }"
        :title="`${budgetLabel ?? '预算线'} ${money(budgetFen)}`" />
    </div>
    <div v-if="!compact" class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground tabular-nums">
      <span>当前 {{ money(actualFen) }}</span>
      <div class="flex flex-wrap gap-2">
        <span v-if="limitFen != null">{{ limitLabel ?? '制度线' }} {{ money(limitFen) }}</span>
        <span v-if="budgetFen != null">{{ budgetLabel ?? '批准预算' }} {{ money(budgetFen) }}</span>
      </div>
    </div>
  </div>
</template>
