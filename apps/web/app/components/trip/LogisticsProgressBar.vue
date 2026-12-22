<script setup lang="ts">
import { AlertCircle, Check } from 'lucide-vue-next';
import { buildLogisticsSteps, type ApprovalStepView } from '@travelflow/shared/enterprise';

const props = defineProps<{
  status: string | null | undefined;
  approvalSteps?: Pick<ApprovalStepView, 'requiredCapability' | 'status'>[];
}>();

const steps = computed(() => buildLogisticsSteps(props.status, props.approvalSteps));
</script>

<template>
  <div aria-label="物流式报销进度" class="grid gap-1.5">
    <ol class="grid grid-cols-5 gap-1">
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
        <span class="hidden text-[10px] text-muted-foreground sm:block">{{ step.roleLabel }}</span>
      </li>
    </ol>
  </div>
</template>
