<script setup lang="ts">
export interface DumbbellRow {
  id: string;
  label: string;
  baseline: number;
  candidate: number;
  baselineLabel: string;
  candidateLabel: string;
  formattedBaseline: string;
  formattedCandidate: string;
  deltaText: string;
  positive: boolean;
}

const props = defineProps<{
  rows: DumbbellRow[];
}>();

const scaled = computed(() => {
  const maxVal = Math.max(1, ...props.rows.flatMap((r) => [r.baseline, r.candidate]));
  return props.rows.map((r) => {
    const basePct = Math.max(4, Math.min(96, (r.baseline / maxVal) * 88 + 6));
    const candPct = Math.max(4, Math.min(96, (r.candidate / maxVal) * 88 + 6));
    return {
      ...r,
      basePct,
      candPct,
      minPct: Math.min(basePct, candPct),
      spanPct: Math.abs(candPct - basePct),
    };
  });
});
</script>

<template>
  <div class="space-y-3">
    <div v-for="row in scaled" :key="row.id" class="grid gap-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-medium text-foreground">{{ row.label }}</span>
        <div class="flex items-center gap-2 tabular-nums">
          <span class="text-muted-foreground">{{ row.baselineLabel }} {{ row.formattedBaseline }}</span>
          <span class="text-muted-foreground/60">→</span>
          <span class="font-semibold text-foreground">{{ row.candidateLabel }} {{ row.formattedCandidate }}</span>
          <span
            class="rounded px-1.5 py-0.5 text-[11px] font-semibold"
            :class="row.positive ? 'bg-[#08785D]/10 text-[#08785D]' : 'bg-[var(--risk)]/10 text-[var(--risk)]'"
          >
            {{ row.deltaText }}
          </span>
        </div>
      </div>
      <div class="relative h-4 w-full rounded-full bg-muted/70">
        <div
          class="absolute top-1/2 h-1 -translate-y-1/2 rounded-full"
          :class="row.positive ? 'bg-[#08785D]/35' : 'bg-[var(--risk)]/35'"
          :style="{ left: `${row.minPct}%`, width: `${Math.max(1.5, row.spanPct)}%` }"
        />
        <div
          class="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#595959] bg-background"
          :style="{ left: `${row.basePct}%` }"
          :title="`${row.baselineLabel}: ${row.formattedBaseline}`"
        />
        <div
          class="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background"
          :class="row.positive ? 'bg-[#08785D]' : 'bg-primary'"
          :style="{ left: `${row.candPct}%` }"
          :title="`${row.candidateLabel}: ${row.formattedCandidate}`"
        />
      </div>
    </div>
  </div>
</template>
