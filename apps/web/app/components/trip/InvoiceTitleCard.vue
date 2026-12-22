<script setup lang="ts">
import { Copy, Sun } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { buildInvoiceQrPayload, type InvoiceTitleConfig } from '@travelflow/shared/enterprise';

const props = defineProps<{ title: InvoiceTitleConfig; compact?: boolean }>();

const qrText = computed(() => buildInvoiceQrPayload(props.title));

async function copyAll() {
  try {
    await navigator.clipboard.writeText(qrText.value);
    toast.success('已复制完整开票抬头信息');
  } catch {
    toast.error('复制失败，请长按文本复制');
  }
}

async function copyTaxId() {
  try {
    await navigator.clipboard.writeText(props.title.taxId);
    toast.success('已复制纳税人识别号');
  } catch {
    toast.error('复制失败，请手动选择');
  }
}
</script>

<template>
  <UiCard as="section" aria-label="企业开票抬头卡" class="grid gap-3 border-[var(--coral-border)] bg-[var(--coral-surface)] p-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1 grid gap-1.5">
        <div class="flex items-center gap-2">
          <span class="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-white">闪亮抬头卡</span>
          <span class="inline-flex items-center gap-1 text-[11px] text-muted-foreground sm:hidden">
            <Sun class="size-3" aria-hidden="true" />开票时建议调高屏幕亮度
          </span>
        </div>
        <h2 class="text-base font-bold tracking-tight text-foreground sm:text-lg">{{ title.companyName }}</h2>
        <p class="font-mono text-sm font-semibold tracking-wide text-primary tabular-nums break-all">{{ title.taxId }}</p>
        <p v-if="!compact && title.addressPhone" class="text-xs text-muted-foreground break-words">{{ title.addressPhone }}</p>
        <p v-if="!compact && (title.bankName || title.bankAccount)" class="text-xs text-muted-foreground break-words">
          {{ title.bankName }} <span class="font-mono tabular-nums">{{ title.bankAccount }}</span>
        </p>
      </div>
      <UiQrCode :text="qrText" :size="compact ? 88 : 108" :label="`${title.companyName} 开票二维码`" />
    </div>
    <div class="flex flex-wrap gap-2 border-t border-[var(--coral-border)] pt-2.5">
      <UiButton size="sm" @click="copyAll"><Copy class="size-3.5" aria-hidden="true" />一键复制抬头</UiButton>
      <UiButton size="sm" variant="outline" @click="copyTaxId">仅复制税号</UiButton>
    </div>
  </UiCard>
</template>
