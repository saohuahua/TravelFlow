<script setup lang="ts">
import { ChevronDown, ChevronUp, Sparkles } from 'lucide-vue-next';
import type { AiAuditBrief, AiAuditBriefPoint } from '@travelflow/shared/receipt';

defineProps<{ brief: AiAuditBrief }>();
const emit = defineEmits<{ jump: [point: AiAuditBriefPoint] }>();
const expanded = ref(false);
</script>

<template>
  <section
    aria-label="AI 稽核摘要"
    class="rounded-xl border border-[var(--coral-border)] bg-[var(--coral-surface)] px-3.5 py-2.5 text-sm"
  >
    <div class="flex items-center justify-between gap-2">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 text-left font-medium text-foreground"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <Sparkles class="size-4 shrink-0 text-primary" aria-hidden="true" />
        <span class="truncate">{{ brief.headline }}</span>
      </button>
      <div class="flex shrink-0 items-center gap-1.5">
        <span class="rounded bg-background px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground border border-border">
          {{ brief.mode === 'deterministic' ? '快照直出' : brief.mode === 'live' ? '在线模型' : '模拟' }}
        </span>
        <button
          type="button"
          class="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          :aria-label="expanded ? '收起稽核摘要' : '展开稽核摘要'"
          @click="expanded = !expanded"
        >
          <ChevronUp v-if="expanded" class="size-4" aria-hidden="true" />
          <ChevronDown v-else class="size-4" aria-hidden="true" />
        </button>
      </div>
    </div>
    <ul v-if="expanded" class="mt-2.5 grid gap-1.5 border-t border-[var(--coral-border)] pt-2.5 text-xs">
      <li v-for="(point, idx) in brief.points" :key="idx" class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-foreground">{{ idx + 1 }}. {{ point.text }}</span>
        <button
          type="button"
          class="shrink-0 rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-primary hover:border-primary"
          @click="emit('jump', point)"
        >
          {{ point.anchorLabel }} →
        </button>
      </li>
    </ul>
  </section>
</template>
