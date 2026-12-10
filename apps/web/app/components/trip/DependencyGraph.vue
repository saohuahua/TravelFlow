<script setup lang="ts">
import { ArrowRight } from 'lucide-vue-next';
import { money } from '~/lib/ui';

type NodeKey = 'schedule' | 'transport' | 'hotel' | 'incidentals' | 'policy' | 'budget';

const props = defineProps<{
  recomputedNodes?: readonly NodeKey[];
  returnDate?: string;
  transportFen?: number;
  hotelFen?: number;
  incidentalsFen?: number;
  policyStatus?: 'exceeds_limit' | 'within_limit' | 'unverified';
  totalFen?: number;
  excessFen?: number;
}>();

const activeSet = computed(() => new Set<NodeKey>(props.recomputedNodes?.length
  ? props.recomputedNodes
  : ['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget']));

const isPartial = computed(() => Boolean(props.recomputedNodes?.length && props.recomputedNodes.length < 6));
const nodeBadge = (key: NodeKey) => activeSet.value.has(key) ? (isPartial.value ? '增量重算' : '已计算') : '复用缓存';
const nodeClass = (key: NodeKey) => activeSet.value.has(key)
  ? 'border-primary/45 bg-[var(--coral-soft)]/60 text-foreground'
  : 'border-border bg-muted/40 text-muted-foreground';

const policyText = computed(() => props.policyStatus === 'within_limit'
  ? '符合标准'
  : props.policyStatus === 'exceeds_limit'
    ? '超出限额'
    : props.policyStatus === 'unverified'
      ? '待核实'
      : '已绑定快照');
</script>

<template>
  <div class="grid gap-2 text-xs" aria-label="六节点计算依赖图">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="font-semibold text-foreground">固定依赖计算图（6 节点）</span>
      <span class="text-[11px] text-muted-foreground">
        {{ isPartial ? `增量重算 ${recomputedNodes?.length}/6 节点` : '全量节点计算' }}
      </span>
    </div>

    <div class="grid gap-2">
      <div class="rounded-lg border px-3 py-2" :class="nodeClass('schedule')">
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold">1. 日程 Schedule</span>
          <span class="text-[10px]">{{ nodeBadge('schedule') }}</span>
        </div>
        <p v-if="returnDate" class="mt-0.5 text-[11px] text-muted-foreground tabular-nums">返程 {{ returnDate }}</p>
      </div>

      <div class="flex items-center justify-center text-muted-foreground" aria-hidden="true">
        <ArrowRight class="size-3.5 rotate-90" />
      </div>

      <div class="grid grid-cols-3 gap-1.5">
        <div class="rounded-lg border px-2 py-2" :class="nodeClass('transport')">
          <p class="font-semibold">2a. 交通</p>
          <p class="mt-0.5 text-[10px] opacity-80">{{ nodeBadge('transport') }}</p>
          <p v-if="transportFen !== undefined" class="mt-1 font-medium tabular-nums">{{ money(transportFen) }}</p>
        </div>
        <div class="rounded-lg border px-2 py-2" :class="nodeClass('hotel')">
          <p class="font-semibold">2b. 酒店</p>
          <p class="mt-0.5 text-[10px] opacity-80">{{ nodeBadge('hotel') }}</p>
          <p v-if="hotelFen !== undefined" class="mt-1 font-medium tabular-nums">{{ money(hotelFen) }}</p>
        </div>
        <div class="rounded-lg border px-2 py-2" :class="nodeClass('incidentals')">
          <p class="font-semibold">2c. 杂费</p>
          <p class="mt-0.5 text-[10px] opacity-80">{{ nodeBadge('incidentals') }}</p>
          <p v-if="incidentalsFen !== undefined" class="mt-1 font-medium tabular-nums">{{ money(incidentalsFen) }}</p>
        </div>
      </div>

      <div class="flex items-center justify-center text-muted-foreground" aria-hidden="true">
        <ArrowRight class="size-3.5 rotate-90" />
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div class="rounded-lg border px-2.5 py-2" :class="nodeClass('policy')">
          <div class="flex items-center justify-between gap-1">
            <span class="font-semibold whitespace-nowrap">3. 制度</span>
            <span class="shrink-0 whitespace-nowrap text-[10px]">{{ nodeBadge('policy') }}</span>
          </div>
          <p class="mt-0.5 text-[11px] text-muted-foreground">{{ policyText }}</p>
        </div>
        <div class="rounded-lg border px-2.5 py-2" :class="nodeClass('budget')">
          <div class="flex items-center justify-between gap-1">
            <span class="font-semibold whitespace-nowrap">4. 预算</span>
            <span class="shrink-0 whitespace-nowrap text-[10px]">{{ nodeBadge('budget') }}</span>
          </div>
          <p v-if="totalFen !== undefined" class="mt-0.5 text-[11px] tabular-nums" :class="excessFen ? 'text-[var(--risk)]' : 'text-muted-foreground'">
            {{ money(totalFen) }}{{ excessFen ? ` · 超 ${money(excessFen)}` : '' }}
          </p>
        </div>
      </div>
    </div>
  </div>
</template>
