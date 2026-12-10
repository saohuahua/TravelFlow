<script setup lang="ts">
import { AlertCircle, Check } from 'lucide-vue-next';
import type { ReimbursementStatus } from '@travelflow/shared/receipt';

const props = defineProps<{ status: ReimbursementStatus | null }>();

const mainSteps: { key: ReimbursementStatus; label: string }[] = [
  { key: 'draft', label: '1·草稿' },
  { key: 'submitted', label: '2·已提交' },
  { key: 'in_review', label: '3·审核中' },
  { key: 'approved', label: '4·已通过' },
];

const rank: Record<ReimbursementStatus, number> = {
  draft: 0,
  submitted: 1,
  in_review: 2,
  returned: 2,
  resubmitted: 2,
  approved: 3,
};

const currentRank = computed(() => props.status ? rank[props.status] : -1);
</script>

<template>
  <div class="grid gap-2" aria-label="报销流转进度">
    <ol class="grid grid-cols-4 gap-1.5">
      <li v-for="(step, idx) in mainSteps" :key="step.key" class="grid gap-1">
        <div class="flex items-center gap-1.5">
          <span class="grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold tabular-nums"
            :class="status === 'approved' || idx < currentRank
              ? 'border-[var(--success)] bg-[#eaf7f2] text-[var(--success)]'
              : idx === currentRank
                ? 'border-primary bg-[var(--coral-soft)] text-primary'
                : 'border-border bg-muted text-muted-foreground'">
            <Check v-if="status === 'approved' || idx < currentRank" class="size-3" aria-hidden="true" />
            <span v-else>{{ idx + 1 }}</span>
          </span>
          <span class="h-px flex-1 bg-border" :class="idx === mainSteps.length - 1 ? 'opacity-0' : ''" />
        </div>
        <span class="text-[11px]" :class="idx === currentRank ? 'font-semibold text-primary' : 'text-muted-foreground'">
          {{ step.label }}
        </span>
      </li>
    </ol>
    <div v-if="status === 'returned' || status === 'resubmitted'"
      class="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs">
      <AlertCircle class="size-3.5 shrink-0" :class="status === 'returned' ? 'text-[var(--risk)]' : 'text-primary'" aria-hidden="true" />
      <span class="font-medium">{{ status === 'returned' ? '退回待补充材料 → 修改后重新提交' : '已提交补件 → 等待财务重新复核' }}</span>
    </div>
  </div>
</template>
