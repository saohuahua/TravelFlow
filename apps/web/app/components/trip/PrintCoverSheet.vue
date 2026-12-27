<script setup lang="ts">
import { Printer } from 'lucide-vue-next';
import { receiptCategoryLabels, type ReceiptPrecheck } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

const props = defineProps<{
  caseId: string;
  tripId: string;
  tripTitle: string;
  department?: string;
  employeeName?: string;
  precheck: ReceiptPrecheck;
}>();

const optionalMemo = ref('');
const qrValue = computed(() => JSON.stringify({ caseId: props.caseId, tripId: props.tripId, totalFen: props.precheck.totalFen }));
const settlement = computed(() => props.precheck.settlement ?? {
  totalCompanyCostFen: props.precheck.totalFen,
  employeeReimburseFen: props.precheck.totalFen,
  corporateCardFen: 0,
  companyDirectFen: 0,
});
const categoryTotals = computed(() => {
  const map = new Map<string, number>();
  for (const ev of props.precheck.events) {
    if (ev.eligibleFen <= 0) continue;
    map.set(ev.category, (map.get(ev.category) ?? 0) + ev.eligibleFen);
  }
  return [...map.entries()].map(([cat, fen]) => ({
    label: receiptCategoryLabels[cat as keyof typeof receiptCategoryLabels] ?? cat,
    fen,
  }));
});

function printCover() {
  if (import.meta.client) window.print();
}
</script>

<template>
  <div class="grid gap-2">
    <div class="no-print flex flex-col gap-2 sm:flex-row sm:items-center">
      <UiInput v-model="optionalMemo" maxlength="120" placeholder="可选：1 句话出差备忘（打印于封面底部）" class="min-w-0 flex-1 text-xs" />
      <UiButton size="sm" variant="outline" class="shrink-0 justify-center" @click="printCover">
        <Printer class="size-3.5" aria-hidden="true" />打印贴票封面
      </UiButton>
    </div>

    <!-- Printable Receipt Pasting Cover (hidden on screen, printed cleanly on A4) -->
    <section class="print-only rounded-none border-2 border-black bg-white p-6 text-black" aria-label="报销贴票封面">
      <header class="flex items-start justify-between border-b-2 border-black pb-4">
        <div class="grid gap-1">
          <h1 class="text-2xl font-bold tracking-tight">差旅费用报销贴票封面</h1>
          <p class="text-xs">单号：<span class="font-mono font-semibold">{{ caseId }}</span> · 行程：{{ tripId }}（{{ tripTitle }}）</p>
          <p class="text-xs">报销人：{{ employeeName || '—' }} · 部门/成本中心：{{ department || '—' }}</p>
        </div>
        <UiQrCode :text="qrValue" :size="92" label="报销单贴票封面二维码" />
      </header>

      <div class="my-4 grid grid-cols-4 gap-2 border border-black p-3 text-xs tabular-nums">
        <div><p class="text-neutral-600">公司总成本</p><p class="mt-0.5 text-base font-bold">{{ money(settlement.totalCompanyCostFen) }}</p></div>
        <div><p class="text-neutral-600">实际应打员工</p><p class="mt-0.5 text-base font-bold">{{ money(settlement.employeeReimburseFen) }}</p></div>
        <div><p class="text-neutral-600">公务卡/月结</p><p class="mt-0.5 text-sm font-semibold">{{ money(settlement.corporateCardFen) }}</p></div>
        <div><p class="text-neutral-600">公司对公直付</p><p class="mt-0.5 text-sm font-semibold">{{ money(settlement.companyDirectFen) }}</p></div>
      </div>

      <table class="w-full border-collapse border border-black text-xs tabular-nums">
        <thead>
          <tr class="bg-neutral-100">
            <th class="border border-black px-2 py-1.5 text-left">费用类别</th>
            <th class="border border-black px-2 py-1.5 text-right">核定金额</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in categoryTotals" :key="row.label">
            <td class="border border-black px-2 py-1.5">{{ row.label }}</td>
            <td class="border border-black px-2 py-1.5 text-right font-semibold">{{ money(row.fen) }}</td>
          </tr>
          <tr v-if="!categoryTotals.length">
            <td colspan="2" class="border border-black px-2 py-2 text-center text-neutral-500">暂无已确认费用明细</td>
          </tr>
        </tbody>
      </table>

      <div class="my-5 grid h-64 place-items-center border-2 border-dashed border-black/70 text-xs text-neutral-500">
        原始票据粘贴区（请沿此虚线框整齐粘贴发票、行程单与支付水单，勿遮挡二维码与金额）
      </div>

      <p v-if="optionalMemo.trim()" class="mb-4 border-l-2 border-black pl-3 text-xs">
        <strong>出差备忘（可选）：</strong>{{ optionalMemo.trim() }}
      </p>

      <footer class="grid grid-cols-3 gap-6 border-t border-black pt-6 text-xs">
        <div>报销人签字：______________</div>
        <div>部门审批签字：______________</div>
        <div>财务复核签字：______________</div>
      </footer>
    </section>
  </div>
</template>
