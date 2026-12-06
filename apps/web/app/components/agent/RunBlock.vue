<script setup lang="ts">
import { Circle, CircleCheck, CircleX, LoaderCircle } from 'lucide-vue-next';
import type { AgentUIBlock } from '@travelflow/shared/protocol';

defineProps<{ block: AgentUIBlock }>();
const labels = { pending: '待处理', running: '进行中', succeeded: '已完成', failed: '失败', skipped: '已跳过' };
</script>

<template>
  <UiCard v-if="block.kind === 'execution_progress'" as="div" aria-label="运行进度" class="grid gap-2 bg-muted px-3.5 py-3 text-sm">
    <div v-for="step in block.data.steps" :key="step.id" class="flex items-center gap-2">
      <LoaderCircle v-if="step.status === 'running'" class="size-4 motion-safe:animate-spin" aria-hidden="true" />
      <CircleCheck v-else-if="step.status === 'succeeded'" class="size-4 text-[var(--success)]" aria-hidden="true" />
      <CircleX v-else-if="step.status === 'failed'" class="size-4 text-[var(--risk)]" aria-hidden="true" />
      <Circle v-else class="size-4" aria-hidden="true" />
      <span>{{ step.label }}</span><span class="ml-auto text-xs text-muted-foreground">{{ labels[step.status] }}</span>
    </div>
  </UiCard>
  <PolicyEvidence v-else-if="block.kind === 'policy_evidence'" :sources="block.data.refs" :level="block.data.level" />
  <p v-else-if="block.kind === 'missing_information'" class="text-sm text-muted-foreground">{{ block.data.message }}</p>
  <p v-else class="rounded-xl bg-muted p-3 text-sm text-muted-foreground">当前无法显示这张卡片。</p>
</template>
