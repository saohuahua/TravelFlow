<script setup lang="ts">
import { Check, CircleDot } from 'lucide-vue-next';

const props = defineProps<{
  budgetLabel: string;
  changeLabel?: string;
  receiptsLabel?: string;
  claimLabel?: string;
  activeStage: 1 | 2 | 3 | 4;
}>();

const stages = computed(() => [
  { step: 1, title: '行前基线', detail: props.budgetLabel },
  { step: 2, title: '行中试算与变更', detail: props.changeLabel ?? '未发起变更' },
  { step: 3, title: '凭证时间线', detail: props.receiptsLabel ?? '待行程结束后上传' },
  { step: 4, title: '报销与稽核', detail: props.claimLabel ?? '未建报销单' },
] as const);
</script>

<template>
  <nav aria-label="差旅全周期进度" class="overflow-hidden rounded-xl border border-border bg-card">
    <ol class="grid grid-cols-2 gap-px bg-border sm:grid-cols-4">
      <li v-for="item in stages" :key="item.step" class="flex items-start gap-2.5 bg-card px-3.5 py-3">
        <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold tabular-nums"
          :class="item.step < activeStage
            ? 'border-[var(--success)] bg-[#eaf7f2] text-[var(--success)]'
            : item.step === activeStage
              ? 'border-primary bg-[var(--coral-soft)] text-primary'
              : 'border-border bg-muted text-muted-foreground'">
          <Check v-if="item.step < activeStage" class="size-3" aria-hidden="true" />
          <CircleDot v-else-if="item.step === activeStage" class="size-3" aria-hidden="true" />
          <span v-else>{{ item.step }}</span>
        </span>
        <div class="min-w-0">
          <p class="text-xs font-semibold" :class="item.step === activeStage ? 'text-primary' : 'text-foreground'">{{ item.title }}</p>
          <p class="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">{{ item.detail }}</p>
        </div>
      </li>
    </ol>
  </nav>
</template>
