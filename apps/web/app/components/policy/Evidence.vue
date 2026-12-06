<script setup lang="ts">
import type { PolicySource } from '@travelflow/shared/policy';

defineProps<{ sources: PolicySource[]; level: 'supported' | 'partial' | 'conflicted' | 'unsupported' }>();
const states = { supported: '已找到依据', partial: '部分有依据', conflicted: '条款有冲突', unsupported: '暂无可引用依据' };
</script>

<template>
  <UiCard as="section" class="px-3.5 py-3" aria-label="制度依据">
    <p class="text-sm font-medium" :class="level === 'conflicted' ? 'text-[var(--risk)]' : 'text-muted-foreground'">{{ states[level] }}</p>
    <ul v-if="sources.length" class="mt-2 flex flex-wrap gap-2">
      <li v-for="source in sources" :key="source.anchorId" class="min-w-0"><PolicyCitation :source="source" /></li>
    </ul>
  </UiCard>
</template>
