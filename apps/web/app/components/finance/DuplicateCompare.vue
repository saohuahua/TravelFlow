<script setup lang="ts">
import { AlertTriangle, ArrowLeftRight } from 'lucide-vue-next';
import type { DuplicateComparePair } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

defineProps<{ pairs: DuplicateComparePair[] }>();
</script>

<template>
  <UiCard as="section" aria-label="疑似重复票据并排举证" class="grid gap-3 p-4 sm:p-5">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <ArrowLeftRight class="size-4 text-[var(--risk)]" aria-hidden="true" />
        <h2 class="text-sm font-semibold">疑似重复票据并排对比</h2>
      </div>
      <span class="text-xs text-muted-foreground tabular-nums">{{ pairs.length }} 组</span>
    </div>
    <p v-if="!pairs.length" class="text-xs text-muted-foreground">当前授权队列中未发现跨单据重复票号、支付流水号或同额同日重复凭证。</p>
    <ul v-else class="grid gap-3">
      <li v-for="pair in pairs" :key="pair.key" class="grid gap-2 rounded-xl border border-[var(--risk)]/30 bg-[var(--risk-soft)]/35 p-3 text-xs">
        <div class="flex items-center gap-1.5 font-medium text-[var(--risk)]">
          <AlertTriangle class="size-3.5 shrink-0" aria-hidden="true" />
          <span>{{ pair.reason }}</span>
        </div>
        <div class="grid gap-2 sm:grid-cols-2">
          <div v-for="(side, idx) in [pair.left, pair.right]" :key="side.attachmentId + idx" class="grid gap-1 rounded-lg border border-border bg-card p-2.5 tabular-nums">
            <div class="flex items-center justify-between gap-2">
              <strong class="truncate text-foreground">{{ side.name }}</strong>
              <NuxtLink :to="`/finance/cases/${side.caseId}`" class="shrink-0 font-medium text-primary hover:underline">查看单据 →</NuxtLink>
            </div>
            <p class="text-muted-foreground">{{ side.tripTitle }}（{{ side.tripId }}）</p>
            <p>日期：{{ side.serviceDate ?? '未知' }} · 金额：<strong>{{ side.amountFen !== undefined ? money(side.amountFen) : '未知' }}</strong></p>
            <p v-if="side.documentRef || side.paymentRef" class="font-mono text-[11px] text-muted-foreground">
              {{ side.documentRef ? `票号 ${side.documentRef}` : '' }} {{ side.paymentRef ? `流水 ${side.paymentRef}` : '' }}
            </p>
          </div>
        </div>
      </li>
    </ul>
  </UiCard>
</template>
