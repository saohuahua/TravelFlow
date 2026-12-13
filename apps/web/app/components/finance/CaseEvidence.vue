<script setup lang="ts">
import { receiptCategoryLabels, receiptKindLabels, type ReimbursementSnapshot } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

const props = defineProps<{ caseId: string; snapshot: ReimbursementSnapshot }>();
const status = { processing: '识别中', ready: '已提取', needs_review: '待核对', failed: '识别失败' };
const names = computed(() => new Map(props.snapshot.precheck.attachments.map(({ id, name }) => [id, name])));
</script>

<template>
  <UiCard as="section" aria-label="凭证与时间线" class="grid content-start gap-4 p-4">
    <div class="flex items-center justify-between gap-2">
      <h2 class="font-semibold">凭证与时间线</h2>
      <span class="text-xs text-muted-foreground tabular-nums">{{ snapshot.precheck.attachments.length }} 份原件</span>
    </div>
    <ol class="relative grid gap-2 border-l-2 border-border pl-3.5 text-sm">
      <li v-for="event in snapshot.precheck.events" :key="event.id" class="relative rounded-lg border border-border bg-muted/30 px-3 py-2.5">
        <span class="absolute top-3.5 -left-[1.2rem] size-2 rounded-full bg-primary" />
        <div class="flex items-center justify-between gap-2">
          <p class="font-medium">{{ receiptCategoryLabels[event.category] }} · {{ event.date ?? '日期待核对' }}</p>
          <span class="text-xs font-semibold tabular-nums">{{ money(event.eligibleFen) }}</span>
        </div>
        <ul class="mt-1.5 flex flex-wrap gap-1.5 text-xs text-muted-foreground">
          <li v-for="evidence in event.evidence" :key="evidence.attachmentId" class="break-all rounded bg-background px-1.5 py-0.5">
            {{ names.get(evidence.attachmentId) }}{{ evidence.manual ? '（已订正）' : '' }}
          </li>
        </ul>
      </li>
    </ol>
    <ul class="divide-y divide-border border-t border-border">
      <li v-for="attachment in snapshot.precheck.attachments" :key="attachment.id" class="grid gap-1 py-2.5 text-sm">
        <div class="flex items-center justify-between gap-2">
          <p class="min-w-0 break-all font-medium">{{ attachment.name }}</p>
          <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{{ status[attachment.status] }}</span>
        </div>
        <p class="text-xs text-muted-foreground">
          {{ receiptKindLabels[attachment.fact?.kind ?? 'unknown'] }}
          <template v-if="attachment.fact?.amountFen !== undefined"> · {{ money(attachment.fact.amountFen) }}</template>
          <template v-if="attachment.fact?.locations.amountFen">
            · 金额在第 {{ attachment.fact.locations.amountFen.page }} 页
            <template v-if="attachment.fact.locations.amountFen.line">第 {{ attachment.fact.locations.amountFen.line }} 行</template>
          </template>
        </p>
        <p v-if="snapshot.precheck.corrections?.[attachment.id]" class="break-all text-xs text-primary">
          人工订正 · {{ receiptKindLabels[snapshot.precheck.corrections[attachment.id]!.kind] }}
          {{ snapshot.precheck.corrections[attachment.id]?.orderRef }} {{ snapshot.precheck.corrections[attachment.id]?.documentRef }}
          {{ snapshot.precheck.corrections[attachment.id]?.amountFen != null ? money(snapshot.precheck.corrections[attachment.id]!.amountFen!) : '' }}
        </p>
        <a :href="`/api/finance/cases/${encodeURIComponent(caseId)}/attachments/${encodeURIComponent(attachment.id)}`"
          class="inline-flex min-h-10 items-center justify-self-start text-xs font-medium text-primary hover:underline">下载原件<span class="sr-only"> {{ attachment.name }}</span></a>
      </li>
    </ul>
  </UiCard>
</template>
