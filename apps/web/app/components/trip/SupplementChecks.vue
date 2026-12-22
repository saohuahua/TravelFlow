<script setup lang="ts">
import { receiptKindLabels, type ReceiptPrecheck, type SupplementCheck } from '@travelflow/shared/receipt';

const props = defineProps<{ checks?: SupplementCheck[]; ledger: ReceiptPrecheck; finance?: boolean; approved?: boolean; embedded?: boolean }>();
const emit = defineEmits<{ upload: [] }>();
const states = { missing: '仍缺指定材料', processing: '识别中，尚未核实', ambiguous: '待人工核对', matched: '已匹配，待复核' };
const names = computed(() => new Map(props.ledger.attachments.map(a => [a.id,a.name])));
</script>

<template>
  <section v-if="checks?.length" aria-label="指定补件核对" class="grid gap-2 rounded-lg border bg-background p-3 text-sm">
    <h3 class="font-medium">指定补件核对</h3>
    <div v-for="check in checks" :key="check.kind" class="grid gap-1 border-t pt-2 text-xs leading-5 break-all">
      <span>{{ receiptKindLabels[check.kind as keyof typeof receiptKindLabels] ?? '其他材料' }} · {{ check.targetRef ?? '未能唯一定位订单' }}</span>
      <strong :class="check.state === 'matched' ? 'text-[var(--success)]' : 'text-[var(--risk)]'">
        {{ approved && check.state === 'matched' ? '已匹配' : states[check.state] }}
      </strong>
      <p v-for="id in check.evidenceIds" :key="id">{{ names.get(id) }} · {{ ledger.corrections?.[id] ? '人工订正' : '原始识别' }}</p>
      <p v-if="check.state !== 'matched' && check.otherOrders.length">其他订单 {{ check.otherOrders.join('、') }} 不能替代。</p>
      <p v-if="check.state === 'ambiguous' && check.eventId">请核对原件、关联及冲突，并确认对应费用。</p>
    </div>
    <p class="text-xs text-muted-foreground">仅作核对提示，最终以财务审核为准。</p>
    <UiButton v-if="!finance && embedded && checks.some(c => c.state !== 'matched')" type="button" variant="ghost" size="sm" class="justify-self-start px-0 text-primary" @click="emit('upload')">补充凭证 →</UiButton>
    <a v-else-if="!finance && checks.some(c => c.state !== 'matched')" href="#receipt-upload" class="inline-flex min-h-10 items-center text-primary">补充凭证 →</a>
  </section>
</template>
