<script setup lang="ts">
import { receiptKindLabels, reimbursementStatusLabels, type ReceiptPrecheck, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

const props = defineProps<{ tripId: string; precheck: ReceiptPrecheck }>();
const path = computed(() => `/api/trips/${encodeURIComponent(props.tripId)}/reimbursements`);
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData(() => `reimbursement-${props.tripId}`,
  () => request<ReimbursementDetail | null>(path.value));
const { busy, failure, write, propose, resolve } = useReimbursementActions(refresh);
const requiresRefresh = computed(() => data.value?.status === 'draft' && props.precheck.version !== data.value.snapshot.precheck.version);
const editedSinceReturn = computed(() => data.value?.status === 'returned' && props.precheck.version !== data.value.snapshot.precheck.version);

function newDraft() {
  return write(path.value, { expectedEvidenceVersion: props.precheck.version,
    ...(data.value?.status === 'draft' ? { expectedVersion: data.value.version } : {}) });
}

function prepare(resubmit: boolean) {
  const claim = data.value;
  if (!claim) return;
  return propose({ kind: resubmit ? 'reimbursement.resubmit' : 'reimbursement.submit',
    caseId: claim.id, expectedVersion: claim.version,
    ...(resubmit ? { expectedEvidenceVersion: props.precheck.version } : {}) });
}
</script>

<template>
  <UiCard as="section" aria-label="行程报销" class="grid gap-3 p-4 text-sm sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="font-semibold">行程报销</h2>
      <span v-if="data">{{ reimbursementStatusLabels[data.status] }} · 快照 {{ data.snapshot.number }}</span>
    </div>
    <div v-if="error" class="flex gap-2">暂时无法读取报销单<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <template v-else-if="data">
      <p>快照确认金额 <strong>{{ money(data.snapshot.precheck.totalFen) }}</strong></p>
      <div v-if="data.status === 'returned'" class="grid gap-1 rounded-md bg-muted p-3" aria-label="待补件">
        <p class="font-medium">退回理由</p>
        <p class="break-words">{{ data.returnReason }}</p>
        <p v-if="data.missingItems.length">待补件 {{ data.missingItems.map((kind) => receiptKindLabels[kind as keyof typeof receiptKindLabels] ?? '其他材料').join('、') }}</p>
      </div>
      <div v-if="data.pendingAction" class="grid gap-2 rounded-md border border-border p-3">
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
