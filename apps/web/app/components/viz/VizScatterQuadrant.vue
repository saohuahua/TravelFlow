<script setup lang="ts">
import type { EvalCaseReport, EvalFamily } from '@travelflow/shared/eval';

const props = defineProps<{
  cases: EvalCaseReport[];
  selectedCaseId?: string;
}>();

const emit = defineEmits<{ select: [caseId: string] }>();

const familyColors: Record<EvalFamily, string> = {
  trip_change: '#c52248',
  receipt_audit: '#875100',
  policy_rag: '#08785d',
  policy_sandbox: '#475569',
  auth_recovery_write: '#2563eb',
};

const familyNames: Record<EvalFamily, string> = {
  trip_change: '行程',
  receipt_audit: '凭证',
  policy_rag: '制度检索',
  policy_sandbox: '沙盒',
  auth_recovery_write: '权限',
};

const padL = 38;
const padR = 14;
const padT = 22;
const padB = 24;
const width = 420;
const height = 180;
const plotW = width - padL - padR;
const plotH = height - padT - padB;

const bounds = computed(() => {
  const maxLat = Math.max(10, ...props.cases.map((c) => c.latencyMs));
  const maxTok = Math.max(300, ...props.cases.map((c) => c.inputTokens));
  const sortedLat = [...props.cases.map((c) => c.latencyMs)].sort((a, b) => a - b);
  const p50Lat = sortedLat[Math.floor(sortedLat.length * 0.5)] ?? 0;
  return { maxLat, maxTok, p50Lat };
});

const points = computed(() =>
  props.cases.map((c, idx) => {
    // Deterministic micro-jitter in plot coordinates so dense zero-token deterministic cases remain distinguishable
    const jx = ((idx % 5) - 2) * 1.4;
    const jy = (((idx * 3) % 5) - 2) * 1.4;
    const x = padL + (c.latencyMs / bounds.value.maxLat) * plotW + jx;
    const y = padT + plotH - (c.inputTokens / bounds.value.maxTok) * plotH + jy;
    return {
      case: c,
      x: Number(Math.max(padL + 4, Math.min(width - padR - 4, x)).toFixed(1)),
      y: Number(Math.max(padT + 4, Math.min(height - padB - 4, y)).toFixed(1)),
      color: c.pass ? familyColors[c.family] : '#b42318',
    };
  }),
);

const p50X = computed(() => Number((padL + (bounds.value.p50Lat / bounds.value.maxLat) * plotW).toFixed(1)));
const activeDot = ref<EvalCaseReport | null>(null);
</script>

<template>
  <div class="space-y-2" aria-label="耗时与 Token 分布">
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex flex-wrap items-center gap-2.5 text-[11px] text-muted-foreground">
        <span v-for="(name, key) in familyNames" :key="key" class="flex items-center gap-1">
          <span class="size-2 rounded-full" :style="{ backgroundColor: familyColors[key] }" />{{ name }}
        </span>
      </div>
      <span v-if="activeDot" class="font-mono text-[11px] text-foreground tabular-nums">
        {{ activeDot.caseId }} · {{ activeDot.latencyMs }}ms · {{ activeDot.inputTokens }} Token
      </span>
    </div>

    <div class="rounded-lg border border-border bg-card p-2">
      <svg :viewBox="`0 0 ${width} ${height}`" class="h-44 w-full" role="img" aria-label="评测样本耗时与 Token 散点图">
        <!-- Grid lines -->
        <line :x1="padL" :y1="padT" :x2="padL" :y2="padT + plotH" stroke="#e5e5e5" stroke-width="1" />
        <line :x1="padL" :y1="padT + plotH" :x2="width - padR" :y2="padT + plotH" stroke="#e5e5e5" stroke-width="1" />
        <line :x1="padL" :y1="padT + plotH / 2" :x2="width - padR" :y2="padT + plotH / 2" stroke="#e5e5e5" stroke-dasharray="3 3" stroke-width="1" />
        <line :x1="p50X" :y1="padT" :x2="p50X" :y2="padT + plotH" stroke="#c52248" stroke-opacity="0.35" stroke-dasharray="3 3" stroke-width="1" />

        <text :x="padL - 4" :y="padT + 4" text-anchor="end" class="fill-[#595959] font-mono text-[9px]">{{ bounds.maxTok }}</text>
        <text :x="padL - 4" :y="padT + plotH" text-anchor="end" class="fill-[#595959] font-mono text-[9px]">0</text>
        <text :x="p50X" :y="12" text-anchor="middle" class="fill-[#c52248] font-mono text-[8.5px]">P50 {{ bounds.p50Lat }}ms</text>
        <text :x="width - padR" :y="height - 6" text-anchor="end" class="fill-[#595959] font-mono text-[9px]">{{ bounds.maxLat }} ms →</text>

        <g v-for="pt in points" :key="pt.case.caseId">
          <circle
            v-if="selectedCaseId === pt.case.caseId"
            :cx="pt.x"
            :cy="pt.y"
            r="7"
            fill="none"
            stroke="#c52248"
            stroke-width="1.5"
          />
          <circle
            :cx="pt.x"
            :cy="pt.y"
            :r="selectedCaseId === pt.case.caseId || !pt.case.pass ? 4.2 : 3.2"
            :fill="pt.color"
            :fill-opacity="pt.case.pass ? 0.85 : 1"
            class="cursor-pointer outline-none"
            tabindex="0"
            @mouseenter="activeDot = pt.case"
            @mouseleave="activeDot = null"
            @click="emit('select', pt.case.caseId)"
            @keydown.enter.prevent="emit('select', pt.case.caseId)"
          >
            <title>{{ pt.case.caseId }} ({{ pt.case.latencyMs }}ms, {{ pt.case.inputTokens }} tok)</title>
          </circle>
        </g>
      </svg>
    </div>
  </div>
</template>
