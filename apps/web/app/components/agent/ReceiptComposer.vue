<script setup lang="ts">
import type { DemoTrip } from '@travelflow/shared/protocol';
import { reimbursementStatusLabels, type ReceiptAttachment, type ReceiptPrecheck, type ReimbursementDetail } from '@travelflow/shared/receipt';
import { AlertDialogRoot, AlertDialogPortal, AlertDialogOverlay, AlertDialogContent, AlertDialogTitle,
  AlertDialogDescription, AlertDialogCancel, AlertDialogAction, TabsRoot, TabsList, TabsTrigger, TabsContent } from 'reka-ui';

const props = defineProps<{ trips: DemoTrip[]; initialTrip?: string; initialFiles?: File[]; referenceIds?: string[]; referenceVersion?: string; linkError?: string; linking?: boolean }>();
const emit = defineEmits<{ link: [tripId: string, ids: string[]]; progressChanged: [] }>();
const open = defineModel<boolean>('open', { default: false });
const tripId = ref(props.initialTrip ?? '');
const trip = computed(() => props.trips.find((item) => item.id === tripId.value));
const tab = ref(props.referenceIds?.length ? 'review' : 'files');
const revision = ref(0);
const precheck = shallowRef<ReceiptPrecheck | null>(null);
const status = ref<ReimbursementDetail['status'] | null>(null);
const loadingClaim = ref(false);
const claimError = ref(false);
const pending = ref(false);
const busy = ref(false);
const switchOpen = ref(false);
const targetTrip = ref('');
const attachments = shallowRef<string[]>([]);
const selected = computed(() => attachments.value.length ? attachments.value : props.referenceIds ?? []);
const locked = computed(() => ['submitted', 'resubmitted', 'in_review', 'approved'].includes(status.value ?? ''));
watch(open, (value) => {
  if (!value) return;
  if (!tripId.value || props.referenceIds?.length) tripId.value = props.initialTrip ?? tripId.value;
  if (props.referenceIds?.length) tab.value = 'review';
});
watch([tripId, open], async ([id, opened], _, cleanup) => {
  if (!opened || !id) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  status.value = null;
  loadingClaim.value = true;
  claimError.value = false;
  try {
    const claim = await $fetch<ReimbursementDetail | null>(`/api/trips/${encodeURIComponent(id)}/reimbursements`, { signal: controller.signal });
    if (!controller.signal.aborted) status.value = claim?.status ?? null;
  } catch { if (!controller.signal.aborted) claimError.value = true; }
  finally { if (!controller.signal.aborted) loadingClaim.value = false; }
}, { immediate: true });
function switchTrip(id?: string) {
  if (!id || id === tripId.value || busy.value) return;
  if (pending.value) { targetTrip.value = id; switchOpen.value = true; }
  else applyTrip(id);
}
function applyTrip(id: string) {
  tripId.value = id; pending.value = false; attachments.value = []; precheck.value = null; tab.value = 'files';
}
function uploaded(items: ReceiptAttachment[]) {
  attachments.value = [...new Set(items.map(({ id }) => id))];
}
</script>

<template>
  <UiAdaptivePanel v-model:open="open" title="凭证与报销" description="确认行程后上传、核对和办理报销">
    <div class="grid gap-3">
      <UiChoice v-if="trips.length" :model-value="tripId || undefined" label="凭证所属行程" placeholder="先选择行程" :disabled="busy || linking"
        :options="trips.map(row => ({ value: row.id, label: row.title + ' · ' + row.toCity + ' · ' + row.startDate }))" @update:model-value="switchTrip" />
      <p v-else class="text-sm text-muted-foreground">目前没有可绑定的行程。可在「我的差旅」查看行程记录。</p>
      <template v-if="trip">
        <p class="text-sm text-muted-foreground">{{ trip.toCity }} · {{ trip.startDate }} 至 {{ trip.endDate }} · {{ status ? reimbursementStatusLabels[status] : '暂无报销单' }}</p>
        <p v-if="claimError" role="alert" class="text-sm text-[var(--risk)]">暂时无法核对报销权限，请重新打开面板。</p>
        <p v-else-if="loadingClaim" role="status" class="text-sm text-muted-foreground">正在核对行程和报销状态…</p>
        <TabsRoot v-else v-model="tab" class="min-w-0">
          <TabsList class="mb-3 grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/50 p-1" aria-label="凭证办理">
            <TabsTrigger value="files" class="min-h-10 rounded-md border border-transparent text-xs font-medium text-muted-foreground transition-colors focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:text-foreground sm:text-sm">上传原件</TabsTrigger>
            <TabsTrigger value="review" class="min-h-10 rounded-md border border-transparent text-xs font-medium text-muted-foreground transition-colors focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:text-foreground sm:text-sm">核对费用</TabsTrigger>
            <TabsTrigger value="claim" class="min-h-10 rounded-md border border-transparent text-xs font-medium text-muted-foreground transition-colors focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-card data-[state=active]:text-foreground sm:text-sm">报销与补件</TabsTrigger>
          </TabsList>
          <TabsContent value="files" force-mount :hidden="tab !== 'files'">
            <TripAttachments :key="trip.id" :trip-id="trip.id" :locked="locked" :initial-files="initialFiles" embedded
              @changed="revision++" @pending="pending = $event" @busy="busy = $event" @uploaded="uploaded" />
          </TabsContent>
          <TabsContent value="review" force-mount :hidden="tab !== 'review'">
            <p v-if="referenceVersion && precheck && referenceVersion !== precheck.version" class="mb-2 text-sm text-muted-foreground">材料已更新，以下按当前版本核对。</p>
            <TripReceiptPrecheck :key="trip.id" :trip-id="trip.id" :revision="revision" :locked="locked"
              :embedded="true" :initial-attachment="selected[0]" @loaded="precheck = $event" @go-upload="tab = 'files'" />
          </TabsContent>
          <TabsContent value="claim">
            <TripReimbursement :key="trip.id" :trip-id="trip.id" :precheck="precheck" embedded
              @status="status = $event; emit('progressChanged')" @go-upload="tab = 'files'" />
            <p v-if="!precheck?.attachments.length && !status" class="text-sm text-muted-foreground">上传凭证并确认费用后，可以保存报销草稿。</p>
          </TabsContent>
        </TabsRoot>
        <div v-if="attachments.length" class="sticky bottom-0 flex flex-wrap gap-2 rounded-lg border bg-card p-2 shadow-sm">
          <UiButton type="button" variant="outline" @click="tab = 'review'">核对本批凭证</UiButton>
          <UiButton type="button" :disabled="linking || busy" @click="emit('link', trip.id, attachments)">将凭证核对卡添加到对话</UiButton>
        </div>
        <p v-if="linkError" role="alert" class="text-sm text-[var(--risk)]">{{ linkError }}</p>
        <NuxtLink :to="'/trips/' + encodeURIComponent(trip.id) + '#reimbursement'" class="w-fit text-sm text-primary underline">打开完整行程与对账</NuxtLink>
      </template>
    </div>
    <AlertDialogRoot v-model:open="switchOpen">
      <AlertDialogPortal>
        <AlertDialogOverlay class="fixed inset-0 z-[80] bg-black/40" />
        <AlertDialogContent class="fixed right-3 bottom-3 left-3 z-[81] grid gap-3 rounded-xl border bg-card p-4 shadow-xl sm:inset-auto sm:top-1/2 sm:left-1/2 sm:w-96 sm:-translate-x-1/2 sm:-translate-y-1/2">
          <AlertDialogTitle class="font-semibold">切换凭证所属行程？</AlertDialogTitle>
          <AlertDialogDescription class="text-sm text-muted-foreground">切换会清除这一批尚未上传的文件。你可以留在当前行程继续上传。</AlertDialogDescription>
          <div class="flex flex-wrap justify-end gap-2">
            <AlertDialogCancel as-child><UiButton variant="outline">留在当前行程</UiButton></AlertDialogCancel>
            <AlertDialogAction as-child><UiButton @click="applyTrip(targetTrip)">清空并切换</UiButton></AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialogPortal>
    </AlertDialogRoot>
  </UiAdaptivePanel>
</template>
