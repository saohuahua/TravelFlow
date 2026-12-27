<script setup lang="ts">
import { receiptKindLabels, reimbursementStatusLabels, returnReasonLabels, type ReceiptPrecheck, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { money, moneyChange, scrollToWithHeaderOffset } from '~/lib/ui';
import { AlertDialogRoot, AlertDialogPortal, AlertDialogOverlay, AlertDialogContent, AlertDialogTitle,
  AlertDialogDescription, AlertDialogCancel } from 'reka-ui';

const props = defineProps<{ tripId: string; precheck: ReceiptPrecheck | null; embedded?: boolean }>();
const emit = defineEmits<{ status: [value: ReimbursementDetail['status'] | null]; goUpload: [] }>();
const path = computed(() => `/api/trips/${encodeURIComponent(props.tripId)}/reimbursements`);
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData(() => `reimbursement-${props.tripId}`,
  () => request<ReimbursementDetail | null>(path.value));
watch(data, (value) => emit('status', value?.status ?? null), { immediate: true });
const { busy, verifying, failure, notice, hasUnconfirmed, checkPending, verify, clearNotice, write, propose, resolve } = useReimbursementActions(refresh, {
  resourceId: () => data.value?.id ?? props.tripId,
});
watch(data, (value) => {
  if (!value) return;
  const settled = !value.pendingAction;
  checkPending('action.create', value.id, Boolean(value.pendingAction) || ['submitted', 'in_review', 'resubmitted', 'approved'].includes(value.status), reimbursementStatusLabels[value.status]);
  if (settled) checkPending('reimbursement.write', value.id, true, reimbursementStatusLabels[value.status]);
}, { immediate: true });
const requiresRefresh = computed(() => Boolean(props.precheck && data.value?.status === 'draft' && props.precheck.version !== data.value.snapshot.precheck.version));
const route = useRoute();
const previewOpen = ref(false);
const proposed = ref<{ resubmit: boolean; version: number; evidence: string }>();
watch([() => props.precheck?.attachments.length, () => route.hash], ([count, hash]) => {
  if (!props.embedded && count && hash === '#reimbursement') {
    nextTick(() => scrollToWithHeaderOffset(document.getElementById('reimbursement')));
  }
}, { flush: 'post' });
const supplements = useTemplateRef('supplements');
watch([supplements, () => route.hash], ([element, hash]) => {
  if (!props.embedded && element && hash === '#supplements') {
    nextTick(() => scrollToWithHeaderOffset(element, element));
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
function preview(resubmit: boolean) {
  if (!props.embedded) return prepare(resubmit);
  if (!data.value || !props.precheck) return;
  proposed.value = { resubmit, version: data.value.version, evidence: props.precheck.version };
  previewOpen.value = true;
}
const previewCurrent = computed(() => proposed.value?.version === data.value?.version && proposed.value?.evidence === props.precheck?.version);
async function preparePreview() {
  if (!previewCurrent.value || !proposed.value) return;
  await prepare(proposed.value.resubmit);
  if (!failure.value) previewOpen.value = false;
}
</script>

<template>
  <UiCard v-if="precheck && (precheck.attachments.length || data)" as="section" :id="embedded ? undefined : 'reimbursement'" aria-label="行程报销" class="grid gap-3.5 p-4 text-sm sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="font-semibold">行程报销</h2>
      <span v-if="data" class="rounded bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
        {{ reimbursementStatusLabels[data.status] }} · 第 {{ data.snapshot.number }} 版
      </span>
    </div>

    <TripLogisticsProgressBar :status="data?.status ?? null" />

    <div v-if="error" class="flex gap-2">暂时无法读取报销单<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <template v-else-if="data">
      <div class="flex items-baseline justify-between gap-2 border-t border-border pt-3 tabular-nums">
        <span class="text-muted-foreground">{{ data.status === 'draft' ? '本次核对金额' : data.status === 'approved' ? '审批通过金额' : '上次送审金额' }}</span>
        <strong class="text-base">{{ money(data.snapshot.precheck.totalFen) }}</strong>
      </div>
      <details v-if="data.status === 'approved' && data.snapshot.precheck.reconciliation">
        <summary class="min-h-10 cursor-pointer py-2 text-primary">查看审批通过时的对账明细</summary>
        <TripReconciliation :ledger="data.snapshot.precheck" frozen />
      </details>
      <p v-if="data.previousSnapshot" class="text-xs text-muted-foreground tabular-nums">
        较上次提交（第 {{ data.previousSnapshot.number }} 版）变化 {{ moneyChange(data.snapshot.precheck.totalFen - data.previousSnapshot.precheck.totalFen) }}
      </p>
      <TripSettlementSplitBar v-if="data.snapshot.precheck.settlement" :settlement="data.snapshot.precheck.settlement" :approved="data.status === 'approved'" />
      <div v-if="precheck.incompletePairCount" role="alert" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--risk)]/40 bg-[var(--risk-soft)] px-3 py-2 text-xs text-[var(--risk)]">
        <span>有 {{ precheck.incompletePairCount }} 笔打车电子发票还缺行程单，补齐后才能提交。</span>
        <UiButton size="sm" variant="outline" @click="emit('goUpload')">补充行程单</UiButton>
      </div>
      <div v-if="data.status === 'returned'" class="grid gap-1.5 rounded-lg border border-[var(--risk)]/30 bg-[#fef2f2]/60 p-3" :id="embedded ? undefined : 'supplements'" ref="supplements" tabindex="-1" aria-label="待补件">
        <p class="font-medium text-[var(--risk)]">退回理由</p>
        <p class="break-words">{{ data.returnReason }}</p>
        <p v-if="data.missingItems.length" class="text-xs text-[var(--risk)]">
          待补件 {{ data.missingItems.map((kind) => receiptKindLabels[kind as keyof typeof receiptKindLabels] ?? '其他材料').join('、') }}
        </p>
        <ul v-if="data.itemAnnotations?.length" class="mt-1 grid gap-1.5 border-t border-[var(--risk)]/20 pt-2 text-xs">
          <li v-for="(ann, idx) in data.itemAnnotations" :key="idx" class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--risk)] bg-background px-2.5 py-1.5 text-[var(--risk)]">
            <span><strong>{{ returnReasonLabels[ann.reasonCode] }}</strong>{{ ann.note ? ` · ${ann.note}` : '' }}</span>
            <UiButton size="sm" variant="outline" class="h-7 min-h-7 px-2 text-xs" @click="emit('goUpload')">替换上传</UiButton>
          </li>
        </ul>
      </div>
      <TripSupplementChecks v-if="data.status === 'returned'" :checks="precheck.supplementChecks" :ledger="precheck" :embedded="embedded" @upload="emit('goUpload')" />
      <div v-if="data.pendingAction" class="grid gap-2 rounded-lg border border-border bg-muted/30 p-3">
        <p>{{ data.pendingAction.summary }}</p>
        <div class="flex flex-wrap gap-2">
          <UiButton type="button" class="min-h-11" :disabled="busy" @click="resolve(data.pendingAction!, 'approve')">
            {{ data.status === 'returned' ? '确认提交补件' : '确认提交报销' }}
          </UiButton>
          <UiButton type="button" variant="outline" class="min-h-11" :disabled="busy" @click="resolve(data.pendingAction!, 'reject')">取消确认</UiButton>
        </div>
      </div>
      <div v-else class="grid gap-1.5">
        <p v-if="data.status === 'returned' && (!editedSinceReturn || !precheck.totalFen || precheck.incompletePairCount)" class="text-xs text-muted-foreground">
          {{ precheck.incompletePairCount ? '请先补齐缺少的打车行程单后再提交。' : !editedSinceReturn ? '请先补充并核对凭证后再提交补件。' : '至少需确认一笔费用后才能提交。' }}
        </p>
        <div class="flex flex-wrap gap-2">
          <UiButton v-if="requiresRefresh" class="min-h-11" :disabled="busy || !precheck.totalFen || Boolean(precheck.incompletePairCount)" @click="newDraft">更新报销草稿</UiButton>
          <UiButton v-else-if="data.status === 'draft'" class="min-h-11" :disabled="busy || Boolean(precheck.incompletePairCount)" @click="preview(false)">{{ embedded ? '预览提交' : '提交报销' }}</UiButton>
          <UiButton v-else-if="data.status === 'returned'" class="min-h-11" :disabled="busy || !editedSinceReturn || !precheck.totalFen || Boolean(precheck.incompletePairCount)" @click="preview(true)">{{ embedded ? '预览补件提交' : '提交补件' }}</UiButton>
          <UiButton v-else-if="!embedded && data.status === 'approved' && precheck.totalFen" class="min-h-11" :disabled="busy" @click="newDraft">为新费用建草稿</UiButton>
        </div>
      </div>
    </template>
    <UiButton v-else class="min-h-11 justify-self-start" :disabled="busy || !precheck.totalFen || Boolean(precheck.incompletePairCount)" @click="newDraft">{{ embedded ? '保存报销草稿' : '创建报销草稿' }}</UiButton>
    <p v-if="data && ['submitted','in_review','resubmitted','approved'].includes(data.status)" role="status" class="stamp-morph flex items-center justify-between gap-2 rounded-lg border border-[var(--success)]/35 bg-[var(--success-soft)]/50 p-3 text-sm">
      <span>已固化 · 单据 <code class="font-mono text-xs">{{ data.id.slice(-8) }}</code> · {{ reimbursementStatusLabels[data.status] }}。{{ data.status === 'approved' ? '可查看审批回执。' : '下一步由审批链处理。' }}</span>
      <span class="rounded border border-[var(--success)]/40 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--success)]">已存证</span>
    </p>
    <div v-if="notice" role="status" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
      <span>{{ notice }}</span>
      <div class="flex flex-wrap gap-1.5">
        <UiButton v-if="hasUnconfirmed" size="sm" variant="outline" :disabled="verifying" @click="verify">重新核实</UiButton>
        <UiButton size="sm" variant="ghost" @click="clearNotice">知道了</UiButton>
      </div>
    </div>
    <p v-if="failure" role="alert" class="text-[var(--risk)]">{{ failure }}</p>
    <AlertDialogRoot v-model:open="previewOpen">
      <AlertDialogPortal>
        <AlertDialogOverlay class="fixed inset-0 z-[80] bg-black/40" />
        <AlertDialogContent class="fixed inset-x-3 bottom-3 z-[81] grid max-h-[85dvh] gap-3 overflow-auto rounded-xl border bg-card p-4 shadow-xl sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-[min(28rem,90vw)] sm:-translate-x-1/2 sm:-translate-y-1/2">
          <AlertDialogTitle class="text-base font-semibold">{{ proposed?.resubmit ? '核对补件提交范围' : '核对报销提交范围' }}</AlertDialogTitle>
          <AlertDialogDescription class="text-sm text-muted-foreground">确认单将冻结所列费用和凭证。生成后，由你确认提交给财务审核。</AlertDialogDescription>
          <dl v-if="data" class="grid grid-cols-2 gap-2 rounded-lg bg-muted p-3 text-sm">
            <dt>报销单</dt><dd class="break-all">{{ data.id }}</dd>
            <dt>本次金额</dt><dd>{{ money(proposed?.resubmit ? precheck.totalFen : data.snapshot.precheck.totalFen) }}</dd>
            <dt>凭证数量</dt><dd>{{ (proposed?.resubmit ? precheck : data.snapshot.precheck).attachments.length }} 份</dd>
          </dl>
          <p v-if="!previewCurrent" role="alert" class="text-sm text-[var(--risk)]">报销或凭证版本已更新，请关闭后重新核对。</p>
          <div class="flex flex-wrap justify-end gap-2">
            <AlertDialogCancel as-child><UiButton variant="outline">继续核对</UiButton></AlertDialogCancel>
            <UiButton :disabled="busy || !previewCurrent" @click="preparePreview">生成确认单</UiButton>
          </div>
        </AlertDialogContent>
      </AlertDialogPortal>
    </AlertDialogRoot>
  </UiCard>
</template>
