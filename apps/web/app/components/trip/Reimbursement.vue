<script setup lang="ts">
import { receiptKindLabels, reimbursementStatusLabels, type ReceiptPrecheck, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { money, moneyChange } from '~/lib/ui';

const props = defineProps<{ tripId: string; precheck: ReceiptPrecheck | null }>();
const emit = defineEmits<{ status: [value: ReimbursementDetail['status'] | null] }>();
const path = computed(() => `/api/trips/${encodeURIComponent(props.tripId)}/reimbursements`);
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData(() => `reimbursement-${props.tripId}`,
  () => request<ReimbursementDetail | null>(path.value));
watch(data, (value) => emit('status', value?.status ?? null), { immediate: true });
const { busy, failure, write, propose, resolve } = useReimbursementActions(refresh);
const requiresRefresh = computed(() => Boolean(props.precheck && data.value?.status === 'draft' && props.precheck.version !== data.value.snapshot.precheck.version));
const route = useRoute();
watch([() => props.precheck?.attachments.length, () => route.hash], ([count, hash]) => {
  if (count && hash === '#reimbursement') document.getElementById('reimbursement')?.scrollIntoView({ block:'center' });
}, { flush:'post' });
const supplements = useTemplateRef('supplements');
watch([supplements, () => route.hash], ([element, hash]) => {
  if (element && hash === '#supplements') {
    element.focus();
    element.scrollIntoView({ block: 'center' });
  }
}, { flush: 'post' });
const editedSinceReturn = computed(() => Boolean(props.precheck && data.value?.status === 'returned' && props.precheck.version !== data.value.snapshot.precheck.version));

function newDraft() {
  if (!props.precheck) return;
  return write(path.value, { expectedEvidenceVersion: props.precheck.version,
    ...(data.value?.status === 'draft' ? { expectedVersion: data.value.version } : {}) });
}

function prepare(resubmit: boolean) {
  const claim = data.value;
  if (!claim || !props.precheck) return;
  return propose({ kind: resubmit ? 'reimbursement.resubmit' : 'reimbursement.submit',
    caseId: claim.id, expectedVersion: claim.version,
    ...(resubmit ? { expectedEvidenceVersion: props.precheck.version } : {}) });
}
</script>

<template>
  <UiCard v-if="precheck?.attachments.length" as="section" id="reimbursement" aria-label="行程报销" class="grid gap-3.5 p-4 text-sm sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="font-semibold">行程报销</h2>
      <span v-if="data" class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
        {{ reimbursementStatusLabels[data.status] }} · 快照 {{ data.snapshot.number }}
      </span>
    </div>

    <TripReimbursementStepper :status="data?.status ?? null" />

    <div v-if="error" class="flex gap-2">暂时无法读取报销单<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <template v-else-if="data">
      <div class="flex items-baseline justify-between gap-2 border-t border-border pt-3 tabular-nums">
        <span class="text-muted-foreground">快照确认金额</span>
        <strong class="text-base">{{ money(data.snapshot.precheck.totalFen) }}</strong>
      </div>
      <details v-if="data.status === 'approved' && data.snapshot.precheck.reconciliation">
        <summary class="min-h-10 cursor-pointer py-2 text-primary">查看已批准报销快照对账</summary>
        <TripReconciliation :ledger="data.snapshot.precheck" frozen />
      </details>
      <p v-if="data.previousSnapshot" class="text-xs text-muted-foreground tabular-nums">
        较上版快照 {{ data.previousSnapshot.number }} 变化 {{ moneyChange(data.snapshot.precheck.totalFen - data.previousSnapshot.precheck.totalFen) }}
      </p>
      <div v-if="data.status === 'returned'" class="grid gap-1 rounded-lg border border-[var(--risk)]/30 bg-[#fef2f2]/60 p-3" id="supplements" ref="supplements" tabindex="-1" aria-label="待补件">
        <p class="font-medium text-[var(--risk)]">退回理由</p>
        <p class="break-words">{{ data.returnReason }}</p>
        <p v-if="data.missingItems.length" class="text-xs text-[var(--risk)]">
          待补件 {{ data.missingItems.map((kind) => receiptKindLabels[kind as keyof typeof receiptKindLabels] ?? '其他材料').join('、') }}
        </p>
      </div>
      <TripSupplementChecks v-if="data.status === 'returned'" :checks="precheck.supplementChecks" :ledger="precheck" />
      <div v-if="data.pendingAction" class="grid gap-2 rounded-lg border border-border bg-muted/30 p-3">
        <p>{{ data.pendingAction.summary }}</p>
        <div class="flex flex-wrap gap-2">
          <UiButton type="button" class="min-h-11" :disabled="busy" @click="resolve(data.pendingAction!, 'approve')">
            {{ data.status === 'returned' ? '确认提交补件' : '确认提交报销' }}
          </UiButton>
          <UiButton type="button" variant="outline" class="min-h-11" :disabled="busy" @click="resolve(data.pendingAction!, 'reject')">取消确认</UiButton>
        </div>
      </div>
      <div v-else class="flex flex-wrap gap-2">
        <UiButton v-if="requiresRefresh" class="min-h-11" :disabled="busy || !precheck.totalFen" @click="newDraft">更新草稿快照</UiButton>
        <UiButton v-else-if="data.status === 'draft'" class="min-h-11" :disabled="busy" @click="prepare(false)">提交报销</UiButton>
        <UiButton v-else-if="data.status === 'returned'" class="min-h-11" :disabled="busy || !editedSinceReturn || !precheck.totalFen" @click="prepare(true)">提交补件</UiButton>
        <UiButton v-else-if="data.status === 'approved' && precheck.totalFen" class="min-h-11" :disabled="busy" @click="newDraft">为新费用建草稿</UiButton>
      </div>
    </template>
    <UiButton v-else class="min-h-11 justify-self-start" :disabled="busy || !precheck.totalFen" @click="newDraft">创建报销草稿</UiButton>
    <p v-if="failure" role="alert" class="text-[var(--risk)]">{{ failure }}</p>
  </UiCard>
</template>
