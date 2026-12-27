<script setup lang="ts">
import type { SettlementSplit } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

defineProps<{ settlement: SettlementSplit; approved?: boolean }>();
</script>

<template>
  <dl aria-label="费用支付拆分" class="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border text-xs tabular-nums sm:grid-cols-4">
    <div class="bg-card px-3 py-2">
      <dt class="text-muted-foreground">公司总成本</dt>
      <dd class="mt-0.5 text-sm font-semibold text-foreground">{{ money(settlement.totalCompanyCostFen) }}</dd>
    </div>
    <div class="bg-[var(--coral-surface)] px-3 py-2">
      <dt class="text-primary">{{ approved ? '核定个人可报' : '预计个人可报' }}</dt>
      <dd class="mt-0.5 text-sm font-bold text-primary">{{ money(settlement.employeeReimburseFen) }}</dd>
    </div>
    <div class="bg-muted/30 px-3 py-2">
      <dt class="text-muted-foreground">公司支付（月结）</dt>
      <dd class="mt-0.5 font-medium text-foreground">{{ money(settlement.corporateCardFen) }}</dd>
    </div>
    <div class="bg-muted/30 px-3 py-2">
      <dt class="text-muted-foreground">公司直付</dt>
      <dd class="mt-0.5 font-medium text-foreground">{{ money(settlement.companyDirectFen) }}</dd>
    </div>
  </dl>
</template>
