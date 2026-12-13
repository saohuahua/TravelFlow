<script setup lang="ts">
import { quoteToFen } from '~/lib/quote';
import type { TripSteering } from '@travelflow/shared/trip';

const props = defineProps<{ scenario: 'A' | 'B'; nightFen: number; pending?: boolean }>();
const emit = defineEmits<{ adjust: [intent: TripSteering['intent']]; dirty: [value: boolean] }>();
const quote = ref(String(props.nightFen / 100));
const fen = computed(() => quoteToFen(quote.value));
const dirty = computed(() => fen.value !== props.nightFen);
const valid = computed(() => fen.value > 0 && fen.value <= 1_000_000);
watch(dirty, value => emit('dirty', value));
function step(delta: number) {
  quote.value = (Math.max(1, Math.min(1_000_000, fen.value + delta)) / 100).toFixed(2);
}
function apply() {
  if (dirty.value && valid.value && !props.pending) emit('adjust', {
    kind: 'hotel_quote', scenario: props.scenario, nightFen: fen.value,
  });
}
</script>

<template>
  <form class="grid min-w-0 gap-2 rounded-xl bg-muted/40 p-3 text-sm" @submit.prevent="apply">
    <div class="grid gap-1">每晚报价（元）
      <span class="flex items-center gap-1">
        <UiButton type="button" aria-label="减少十元" variant="outline" class="min-h-11 min-w-11" :disabled="pending" @click="step(-1000)">−</UiButton>
        <input v-model.trim="quote" aria-label="每晚报价（元）" inputmode="decimal" maxlength="8" :disabled="pending"
          class="min-h-11 w-full min-w-0 rounded-lg border bg-background text-center tabular-nums" />
        <UiButton type="button" aria-label="增加十元" variant="outline" class="min-h-11 min-w-11" :disabled="pending" @click="step(1000)">+</UiButton>
      </span>
    </div>
    <p v-if="dirty" role="status" class="text-xs text-[var(--risk)]">{{ valid ? '未应用，合计仍为上次试算' : '请输入 0.01 至 10000 元，最多两位小数' }}</p>
    <UiButton type="submit" class="min-h-11" variant="outline" :disabled="pending || !dirty || !valid">{{ pending && dirty ? '正在重算…' : '应用报价' }}</UiButton>
  </form>
</template>
