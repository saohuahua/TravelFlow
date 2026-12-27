<script setup lang="ts">
import { Camera, Check, ClipboardPaste, FileUp, Inbox, Trash2 } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { invoiceSourceKindLabels, receiptEvidenceLabels, type SmartWalletItem } from '@travelflow/shared/receipt';
import { errorPayload, money } from '~/lib/ui';

const MAX_BATCH = 8;

const props = defineProps<{ trips: DemoTrip[]; defaultTripId?: string }>();
const emit = defineEmits<{ assigned: [tripId: string] }>();

const items = ref<SmartWalletItem[]>([]);
const loading = ref(false);
const busy = ref(false);
const textOpen = ref(false);
const textInput = ref('');
const targetTripId = ref(props.defaultTripId || props.trips[0]?.id || '');
const message = ref('');
const failure = ref('');
const fileInput = useTemplateRef('fileInput');
const cameraInput = useTemplateRef('cameraInput');
const swipedId = ref('');

// Overflow files (> MAX_BATCH) waiting for next batch — never silently dropped.
const overflowFiles = shallowRef<File[]>([]);
// Failed batches kept in memory per batch — never cleared by unrelated successful uploads.
const failedBatches = shallowRef<{ id: string; files: File[]; reason: string }[]>([]);

const tripOptions = computed(() => props.trips.map((t) => ({ value: t.id, label: t.title, description: `${t.fromCity} → ${t.toCity}` })));
const unassigned = computed(() => items.value.filter((item) => item.status === 'unassigned'));
const assigned = computed(() => items.value.filter((item) => item.status === 'assigned'));
const totalFailedFiles = computed(() => failedBatches.value.reduce((s, b) => s + b.files.length, 0));
const visibleLimit = ref(12);
const visibleUnassigned = computed(() => unassigned.value.slice(0, visibleLimit.value));

function onPaste(e: ClipboardEvent) {
  const files = Array.from(e.clipboardData?.files ?? []);
  if (files.length) {
    e.preventDefault();
    void uploadFiles(files);
  }
}

async function load() {
  loading.value = true;
  try {
    const res = await $fetch<{ items: SmartWalletItem[] }>('/api/wallet');
    items.value = res.items ?? [];
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '暂时无法读取待分配票据';
  } finally {
    loading.value = false;
  }
}

async function uploadFiles(files: File[], options?: { retryBatchId?: string; fromOverflow?: boolean }) {
  if (!files.length || busy.value) return;
  const batch = files.slice(0, MAX_BATCH);
  const extra = files.slice(MAX_BATCH);

  if (options?.fromOverflow) {
    overflowFiles.value = extra;
  } else if (extra.length) {
    overflowFiles.value = [...overflowFiles.value, ...extra];
  }

  busy.value = true;
  failure.value = '';
  message.value = '';
  const form = new FormData();
  for (const f of batch) form.append('files', f);
  try {
    await $fetch('/api/wallet/files', { method: 'POST', body: form });
    if (options?.retryBatchId) {
      failedBatches.value = failedBatches.value.filter((b) => b.id !== options.retryBatchId);
    }
    message.value = extra.length
      ? `已添加前 ${batch.length} 份到待分配；剩余 ${overflowFiles.value.length} 份超出单批 ${MAX_BATCH} 份上限，请分批上传。`
      : `已添加 ${batch.length} 份到待分配，归入行程前需要你确认。`;
    await load();
  } catch (cause) {
    const reason = errorPayload(cause)?.message || '上传失败';
    if (!options?.retryBatchId) {
      failedBatches.value = [...failedBatches.value, { id: crypto.randomUUID(), files: batch, reason }];
    } else {
      failedBatches.value = failedBatches.value.map((b) => b.id === options.retryBatchId ? { ...b, reason } : b);
    }
    failure.value = `${reason}（${batch.length} 份未上传，已保留在当前页；离开本页后需重新选择）`;
  } finally {
    busy.value = false;
  }
}

function removeOverflow(index: number) {
  overflowFiles.value = overflowFiles.value.filter((_, i) => i !== index);
}

function discardFailedBatch(id: string) {
  failedBatches.value = failedBatches.value.filter((b) => b.id !== id);
}

async function submitText() {
  const raw = textInput.value.trim();
  if (!raw || busy.value) return;
  busy.value = true;
  failure.value = '';
  message.value = '';
  try {
    const res = await $fetch<{ triageKind: string; parsedBills: number }>('/api/wallet/text', {
      method: 'POST',
      body: { text: raw },
    });
    textInput.value = '';
    textOpen.value = false;
    message.value = res.triageKind === 'bill_text'
      ? `已识别 ${res.parsedBills} 笔账单，找到可能对应的消费后请核对。`
      : '已记录出行备忘，可前往规划草稿箱继续整理。';
    await load();
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '识别账单失败，请检查内容后重试';
  } finally {
    busy.value = false;
  }
}

async function assignItem(itemIds: string[], tripId = targetTripId.value) {
  if (!tripId || !itemIds.length || busy.value) return;
  busy.value = true;
  failure.value = '';
  message.value = '';
  try {
    await $fetch('/api/wallet/assign', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { itemIds, tripId },
    });
    const tripLabel = props.trips.find((t) => t.id === tripId)?.toCity ?? tripId;
    message.value = `已将 ${itemIds.length} 份归入 ${tripLabel} 行程。`;
    await load();
    emit('assigned', tripId);
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '归属失败，请确认行程未被审核锁定';
  } finally {
    busy.value = false;
  }
}

async function dismiss(id: string) {
  if (busy.value) return;
  busy.value = true;
  try {
    await $fetch(`/api/wallet/${encodeURIComponent(id)}`, { method: 'DELETE' });
    swipedId.value = '';
    await load();
  } catch {
    failure.value = '移除失败';
  } finally {
    busy.value = false;
  }
}

let touchStartX = 0;
function onTouchStart(e: TouchEvent) { touchStartX = e.touches[0]?.clientX ?? 0; }
function onTouchEnd(id: string, e: TouchEvent) {
  const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX;
  if (dx < -48) swipedId.value = id;
  else if (dx > 36 && swipedId.value === id) swipedId.value = '';
}

function onFilePick(e: Event) {
  const input = e.target as HTMLInputElement;
  void uploadFiles(Array.from(input.files ?? []));
  input.value = '';
}

function onDrop(e: DragEvent) {
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length) void uploadFiles(files);
}

onMounted(() => { void load(); });
</script>

<template>
  <section aria-label="待分配票据" class="grid gap-3 text-sm">
    <div
      tabindex="0"
      class="grid gap-2.5 rounded-xl border border-dashed border-border bg-muted/30 p-3 transition-colors hover:border-primary/50"
      @paste="onPaste"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-semibold">
          <Inbox class="size-4 text-primary" aria-hidden="true" />
          <span>添加票据</span>
        </div>
        <span class="text-[11px] text-muted-foreground">归入行程前需要你确认</span>
      </div>
      <input ref="fileInput" type="file" multiple accept=".xml,.ofd,.pdf,.png,.jpg,.jpeg,.txt" class="hidden" @change="onFilePick" />
      <input ref="cameraInput" type="file" accept="image/jpeg,image/png" capture="environment" class="hidden" @change="onFilePick" />
      <div class="grid grid-cols-3 gap-1.5">
        <UiButton type="button" size="sm" variant="outline" class="min-h-10 px-2 text-xs" :disabled="busy" @click="cameraInput?.click()">
          <Camera class="size-3.5 shrink-0" aria-hidden="true" /><span>拍照</span>
        </UiButton>
        <UiButton type="button" size="sm" variant="outline" class="min-h-10 px-2 text-xs" :disabled="busy" @click="fileInput?.click()">
          <FileUp class="size-3.5 shrink-0" aria-hidden="true" /><span>选文件</span>
        </UiButton>
        <UiButton type="button" size="sm" :variant="textOpen ? 'default' : 'outline'" class="min-h-10 px-2 text-xs" :disabled="busy" @click="textOpen = !textOpen">
          <ClipboardPaste class="size-3.5 shrink-0" aria-hidden="true" /><span>粘贴账单</span>
        </UiButton>
      </div>
      <p class="text-[11px] text-muted-foreground">每批最多 {{ MAX_BATCH }} 份，支持 XML / OFD / PDF / 图片 / TXT。</p>

      <div v-if="textOpen" class="grid gap-1.5 border-t border-border pt-2">
        <UiTextarea v-model="textInput" rows="2" placeholder="粘贴微信或支付宝账单记录，每行一笔…" class="min-h-16 text-xs" />
        <div class="flex items-center justify-end gap-2">
          <UiButton type="button" size="sm" variant="ghost" @click="textOpen = false">收起</UiButton>
          <UiButton type="button" size="sm" :disabled="busy || !textInput.trim()" @click="submitText">识别账单</UiButton>
        </div>
      </div>
    </div>

    <!-- Overflow files beyond MAX_BATCH -->
    <div v-if="overflowFiles.length" role="alert" class="grid gap-2 rounded-xl border border-[var(--pending)]/40 bg-[var(--pending-soft)] p-3 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="font-semibold text-[var(--pending)]">超出单批 {{ MAX_BATCH }} 份上限，以下 {{ overflowFiles.length }} 份尚未上传</p>
        <UiButton type="button" size="sm" :disabled="busy" @click="uploadFiles(overflowFiles, { fromOverflow: true })">
          上传下一批 ({{ Math.min(overflowFiles.length, MAX_BATCH) }})
        </UiButton>
      </div>
      <ul class="grid gap-1 text-foreground">
        <li v-for="(file, idx) in overflowFiles" :key="`${file.name}-${idx}`" class="flex items-center justify-between gap-2">
          <span class="min-w-0 truncate">{{ file.name }}</span>
          <button type="button" class="shrink-0 text-muted-foreground hover:text-foreground" @click="removeOverflow(idx)">移出</button>
        </li>
      </ul>
      <p class="text-[11px] text-muted-foreground">仅暂存在当前页面，离开本页后需重新选择。</p>
    </div>

    <!-- Preserved failed batches -->
    <div v-if="failedBatches.length" role="alert" class="grid gap-2 rounded-xl border border-[var(--risk)]/40 bg-[var(--risk-soft)] p-3 text-xs">
      <p class="font-semibold text-[var(--risk)]">有 {{ totalFailedFiles }} 份上传失败（离开本页后需重新选择）</p>
      <div v-for="batch in failedBatches" :key="batch.id" class="grid gap-1.5 border-t border-[var(--risk)]/20 pt-2">
        <p class="text-foreground">{{ batch.files.map((f) => f.name).join('、') }}</p>
        <p class="text-[var(--risk)]">{{ batch.reason }}</p>
        <div class="flex flex-wrap gap-2">
          <UiButton type="button" size="sm" variant="outline" class="h-8 min-h-8 border-[var(--risk)]/40 bg-background text-xs text-[var(--risk)]"
            :disabled="busy" @click="uploadFiles(batch.files, { retryBatchId: batch.id })">
            重试这 {{ batch.files.length }} 份
          </UiButton>
          <UiButton type="button" size="sm" variant="ghost" class="h-8 min-h-8 text-xs text-muted-foreground" @click="discardFailedBatch(batch.id)">
            移除
          </UiButton>
        </div>
      </div>
    </div>

    <p v-if="message" role="status" class="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success)]">{{ message }}</p>
    <p v-if="failure && !failedBatches.length" role="alert" class="rounded-lg bg-[var(--risk-soft)] px-3 py-2 text-xs text-[var(--risk)]">{{ failure }}</p>

    <!-- Unassigned inbox -->
    <div class="grid gap-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-xs font-semibold text-foreground">
          待分配
          <span class="ml-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground tabular-nums">{{ unassigned.length }}</span>
        </h3>
        <span v-if="assigned.length" class="text-[11px] text-muted-foreground tabular-nums">已归属 {{ assigned.length }} 份</span>
      </div>

      <div v-if="unassigned.length && trips.length" class="flex flex-wrap items-end justify-between gap-2 rounded-lg border border-border bg-card p-2.5">
        <UiChoice v-model="targetTripId" label="归入行程" :options="tripOptions" class="min-w-0 flex-1" />
        <UiButton size="sm" :disabled="busy || !targetTripId" @click="assignItem(unassigned.map((i) => i.id))">
          全部归入 ({{ unassigned.length }})
        </UiButton>
      </div>

      <p v-if="loading && !items.length" class="text-xs text-muted-foreground">正在读取待分配票据…</p>
      <p v-else-if="!unassigned.length" class="rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">暂无待分配票据。</p>
      <ul v-else class="grid gap-2">
        <li
          v-for="item in visibleUnassigned"
          :key="item.id"
          class="relative overflow-hidden rounded-xl border border-border bg-card"
          @touchstart.passive="onTouchStart"
          @touchend.passive="onTouchEnd(item.id, $event)"
        >
          <div
            class="grid gap-1.5 p-3 transition-transform duration-150"
            :class="swipedId === item.id ? '-translate-x-28' : ''"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate text-sm font-medium">{{ item.name }}</p>
                <p class="text-[11px] text-muted-foreground tabular-nums">
                  {{ invoiceSourceKindLabels[item.sourceKind] }}
                  <template v-if="typeof item.detected.amountFen === 'number'"> · {{ money(item.detected.amountFen) }}</template>
                  <template v-if="item.detected.serviceDate"> · {{ item.detected.serviceDate }}</template>
                </p>
              </div>
              <span class="shrink-0 rounded bg-[var(--pending-soft)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--pending)]">待分配</span>
            </div>
            <p v-if="item.recommendedTripId" class="text-[11px] text-muted-foreground">
              建议归入：{{ trips.find(t => t.id === item.recommendedTripId)?.title ?? item.recommendedTripId }}
            </p>
            <div v-if="item.warnings.length" class="flex flex-wrap gap-1">
              <span v-for="w in item.warnings" :key="w" class="rounded bg-[var(--risk-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--risk)]">
                {{ receiptEvidenceLabels[w] ?? w }}
              </span>
            </div>
            <div class="flex flex-wrap gap-1.5 pt-1">
              <UiButton v-if="item.recommendedTripId || targetTripId" size="sm" variant="outline" class="h-8 min-h-8 px-2.5 text-xs"
                :disabled="busy" @click="assignItem([item.id], item.recommendedTripId || targetTripId)">
                <Check class="size-3" aria-hidden="true" />
                归入{{ trips.find(t => t.id === (item.recommendedTripId || targetTripId))?.toCity ?? '行程' }}
              </UiButton>
              <NuxtLink v-if="item.itemKind === 'plan_text'" to="/profile?tab=trips&section=plans" class="inline-flex h-8 items-center px-2 text-xs font-medium text-primary hover:underline">
                打开规划草稿 →
              </NuxtLink>
              <UiButton size="sm" variant="ghost" class="h-8 min-h-8 px-2 text-xs text-muted-foreground" :disabled="busy" @click="dismiss(item.id)">
                <Trash2 class="size-3" aria-hidden="true" />移除
              </UiButton>
            </div>
          </div>
          <div v-if="swipedId === item.id" class="absolute inset-y-0 right-0 flex w-28 items-stretch border-l border-border bg-muted text-xs">
            <button type="button" class="flex-1 bg-primary text-white" @click="assignItem([item.id], item.recommendedTripId || targetTripId)">归属</button>
            <button type="button" class="flex-1 bg-[var(--risk)] text-white" @click="dismiss(item.id)">删除</button>
          </div>
        </li>
      </ul>
      <UiButton v-if="unassigned.length > visibleLimit" size="sm" variant="ghost" class="justify-self-center" @click="visibleLimit += 12">
        加载更多（剩余 {{ unassigned.length - visibleLimit }} 份）
      </UiButton>
    </div>
  </section>
</template>
