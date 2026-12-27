<script setup lang="ts">
import { AlertCircle, Check } from 'lucide-vue-next';
import { approvalStepCapabilityLabels, type ApprovalStepView } from '@travelflow/shared/enterprise';

const props = defineProps<{
  status: string | null | undefined;
  approvalSteps?: Pick<ApprovalStepView, 'requiredCapability' | 'status'>[];
}>();

interface FactualStep {
  key: string;
  label: string;
  roleLabel?: string;
  state: 'done' | 'current' | 'waiting' | 'returned';
}

const steps = computed<FactualStep[]>(() => {
  const s = props.status;
  if (props.approvalSteps?.length) {
    const out: FactualStep[] = [
      { key: 'submitted', label: '已提交', roleLabel: '本人', state: s && s !== 'draft' ? 'done' : 'waiting' },
    ];
    for (const [idx, step] of props.approvalSteps.entries()) {
      out.push({
        key: `step-${idx}`,
        label: approvalStepCapabilityLabels[step.requiredCapability]?.replace('审批', '') ?? '审批',
        state: step.status === 'approved' ? 'done' : step.status === 'returned' || step.status === 'rejected' ? 'returned' : step.status === 'pending' ? 'current' : 'waiting',
      });
    }
    if (s === 'approved') {
      out.push({ key: 'approved', label: '审批通过', state: 'done' });
    }
    return out;
  }

  if (!s || s === 'draft') {
    return [
      { key: 'submitted', label: '待提交', state: 'waiting' },
      { key: 'review', label: '财务审核', state: 'waiting' },
      { key: 'approved', label: '审批通过', state: 'waiting' },
    ];
  }
  if (s === 'returned') {
    return [
      { key: 'submitted', label: '已提交', state: 'done' },
      { key: 'returned', label: '待补件', roleLabel: '退回本人', state: 'returned' },
      { key: 'approved', label: '审批通过', state: 'waiting' },
    ];
  }
  if (s === 'approved') {
    return [
      { key: 'submitted', label: '已提交', state: 'done' },
      { key: 'review', label: '财务已审', state: 'done' },
      { key: 'approved', label: '审批通过', state: 'done' },
    ];
  }
  if (s === 'resubmitted') {
    return [
      { key: 'submitted', label: '补件已提交', state: 'done' },
      { key: 'review', label: '财务复核', state: 'current' },
      { key: 'approved', label: '审批通过', state: 'waiting' },
    ];
  }
  return [
    { key: 'submitted', label: '已提交', state: 'done' },
    { key: 'review', label: '财务审核中', state: s === 'in_review' ? 'current' : 'waiting' },
    { key: 'approved', label: '审批通过', state: 'waiting' },
  ];
});
</script>

<template>
  <div aria-label="报销审批进度" class="grid gap-1.5">
    <ol class="grid gap-1" :style="{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }">
      <li v-for="(step, idx) in steps" :key="step.key" class="relative grid justify-items-center gap-1 text-center">
        <div class="flex w-full items-center">
          <span class="h-0.5 flex-1" :class="idx === 0 ? 'opacity-0' : step.state === 'done' || step.state === 'current' ? 'bg-primary' : 'bg-border'" />
          <span
            class="grid size-5 shrink-0 place-items-center rounded-full border text-[10px] font-semibold transition-colors"
            :class="step.state === 'done'
              ? 'border-[var(--success)] bg-[var(--success-soft)] text-[var(--success)]'
              : step.state === 'current'
                ? 'border-primary bg-primary text-white'
                : step.state === 'returned'
                  ? 'border-[var(--risk)] bg-[var(--risk-soft)] text-[var(--risk)]'
                  : 'border-border bg-muted text-muted-foreground'"
          >
            <Check v-if="step.state === 'done'" class="size-3" aria-hidden="true" />
            <AlertCircle v-else-if="step.state === 'returned'" class="size-3" aria-hidden="true" />
            <span v-else>{{ idx + 1 }}</span>
          </span>
          <span class="h-0.5 flex-1" :class="idx === steps.length - 1 ? 'opacity-0' : step.state === 'done' ? 'bg-[var(--success)]' : 'bg-border'" />
        </div>
        <span class="text-[11px] leading-tight" :class="step.state === 'current' ? 'font-semibold text-primary' : step.state === 'returned' ? 'font-semibold text-[var(--risk)]' : 'text-foreground'">
          {{ step.label }}
        </span>
        <span v-if="step.roleLabel" class="hidden text-[10px] text-muted-foreground sm:block">{{ step.roleLabel }}</span>
      </li>
    </ol>
  </div>
</template>
