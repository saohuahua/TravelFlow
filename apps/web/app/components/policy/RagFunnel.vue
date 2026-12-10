<script setup lang="ts">
const props = defineProps<{
  stages: { stage: string; label?: string; count: number; errorCode?: string }[];
}>();

const labels: Record<string, string> = {
  filter: '适用范围过滤', lexical: '词法检索', vector: '向量检索',
  fusion: 'RRF 融合', rerank: '精排重排序', retry: '缺口补检', coverage: '证据覆盖',
};
const maxCount = computed(() => Math.max(1, ...props.stages.map((item) => item.count)));
const barWidth = (count: number) => count === 0 ? '4%' : `${Math.max(10, Math.round((count / maxCount.value) * 100))}%`;
</script>

<template>
  <div class="grid gap-2 text-xs" aria-label="检索阶段漏斗">
    <div v-for="(item, idx) in stages" :key="`${item.stage}-${idx}`" class="grid gap-1">
      <div class="flex items-center justify-between gap-2">
        <span class="font-medium text-foreground">{{ item.label ?? labels[item.stage] ?? item.stage }}</span>
        <span class="tabular-nums" :class="item.errorCode ? 'text-[var(--risk)]' : 'text-muted-foreground'">
          {{ item.errorCode ? `降级 (${item.errorCode})` : `${item.count} 条` }}
        </span>
      </div>
      <div class="h-2 overflow-hidden rounded-full bg-muted">
        <div class="h-full rounded-full transition-all"
          :class="item.errorCode ? 'bg-[var(--risk)]/75' : item.stage === 'coverage' ? 'bg-[var(--success)]' : 'bg-primary'"
          :style="{ width: barWidth(item.count) }" />
      </div>
    </div>
  </div>
</template>
