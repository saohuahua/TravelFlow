<script setup lang="ts">
import { receiptCategoryLabels, receiptKindLabels, type ReimbursementSnapshot } from '@travelflow/shared/receipt';

const props = defineProps<{ caseId: string; snapshot: ReimbursementSnapshot }>();
const status = { processing: '识别中', ready: '已提取', needs_review: '待核对', failed: '识别失败' };
const names = computed(() => new Map(props.snapshot.precheck.attachments.map(({ id, name }) => [id, name])));
</script>

<template>
  <UiCard as="section" aria-label="凭证与时间线" class="grid content-start gap-4 p-4">
    <h2 class="font-semibold">凭证与时间线</h2>
    <ol class="grid gap-2 text-sm">
      <li v-for="event in snapshot.precheck.events" :key="event.id" class="rounded-md bg-muted px-3 py-2">
        <p class="font-medium">{{ receiptCategoryLabels[event.category] }} · {{ event.date ?? '日期待核对' }}</p>
        <ul class="mt-1 grid gap-1 text-xs text-muted-foreground">
          <li v-for="evidence in event.evidence" :key="evidence.attachmentId" class="break-all">
            {{ names.get(evidence.attachmentId) }}{{ evidence.manual ? '（已订正）' : '' }}
          </li>
        </ul>
      </li>
    </ol>
    <ul class="divide-y divide-border">
      <li v-for="attachment in snapshot.precheck.attachments" :key="attachment.id" class="grid gap-1 py-2 text-sm">
        <p class="min-w-0 break-all font-medium">{{ attachment.name }}</p>
        <p class="text-xs text-muted-foreground">
          {{ receiptKindLabels[attachment.fact?.kind ?? 'unknown'] }} · {{ status[attachment.status] }}
          <template v-if="attachment.fact?.locations.amountFen">
            · 金额在第 {{ attachment.fact.locations.amountFen.page }} 页
            <template v-if="attachment.fact.locations.amountFen.line">第 {{ attachment.fact.locations.amountFen.line }} 行</template>
          </template>
        </p>
        <a :href="`/api/finance/cases/${encodeURIComponent(caseId)}/attachments/${encodeURIComponent(attachment.id)}`"
          class="inline-flex min-h-11 items-center justify-self-start text-primary hover:underline">下载原件<span class="sr-only"> {{ attachment.name }}</span></a>
      </li>
    </ul>
  </UiCard>
</template>
