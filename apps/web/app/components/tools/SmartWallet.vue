<script setup lang="ts">
import { Check, FileUp, Inbox, Sparkles, Trash2 } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { invoiceSourceKindLabels, receiptEvidenceLabels, type SmartWalletItem } from '@travelflow/shared/receipt';
import { errorPayload, money } from '~/lib/ui';

const props = defineProps<{ trips: DemoTrip[]; defaultTripId?: string }>();
const emit = defineEmits<{ assigned: [tripId: string] }>();

const items = ref<SmartWalletItem[]>([]);
const loading = ref(false);
const busy = ref(false);
const textInput = ref('');
const targetTripId = ref(props.defaultTripId || props.trips[0]?.id || '');
const message = ref('');
const failure = ref('');
const fileInput = useTemplateRef('fileInput');
const swipedId = ref('');
const failedQueue = shallowRef<File[]>([]);

const tripOptions = computed(() => props.trips.map((t) => ({ value: t.id, label: t.title, description: `${t.fromCity} → ${t.toCity}` })));
const unassigned = computed(() => items.value.filter((item) => item.status === 'unassigned'));

async function load() {
  loading.value = true;
  try {
    const res = await $fetch<{ items: SmartWalletItem[] }>('/api/wallet');
    items.value = res.items ?? [];
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '无法读取万能票夹';
  } finally {
    loading.value = false;
  }
}

async function uploadFiles(files: File[]) {
  if (!files.length || busy.value) return;
  busy.value = true;
  failure.value = '';
  message.value = '';
  const form = new FormData();
  for (const f of files.slice(0, 8)) form.append('files', f);
  try {
    await $fetch('/api/wallet/files', { method: 'POST', body: form });
    failedQueue.value = [];
    message.value = `已分拣 ${Math.min(files.length, 8)} 份文件，绝不自动入账，请核对后归属行程。`;
    await load();
  } catch (cause) {
    failedQueue.value = [...files.slice(0, 8)];
    failure.value = errorPayload(cause)?.message || '上传失败，文件已暂存到本地重试队列';
  } finally {
    busy.value = false;
  }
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
    message.value = res.triageKind === 'bill_text'
      ? `已识别 ${res.parsedBills} 笔支付账单并加入模糊配对池。`
      : '已记录出行话术速记，可前往规划草稿箱新建草案。';
    await load();
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '解析文本失败';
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
    message.value = `已将 ${itemIds.length} 项归入行程 ${tripId}。`;
    await load();
    emit('assigned', tripId);
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '归属失败，请确认行程未被报销审核锁定';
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
  <section aria-label="万能票夹入口" class="grid gap-3 text-sm">
    <div
      class="grid gap-2 rounded-xl border border-dashed border-border bg-muted/30 p-3.5 transition-colors hover:border-primary/50"
      @dragover.prevent
      @drop.prevent="onDrop"
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 font-medium">
          <Inbox class="size-4 text-primary" aria-hidden="true" />
          <span>万能甩票入口（文件传输助手式）</span>
        </div>
        <span class="text-[11px] text-muted-foreground">按本人隔离 · 绝不自动入账</span>
      </div>
      <p class="text-xs text-muted-foreground">拖入 1–8 份数电 .xml / .ofd / .pdf / 图片，或粘贴微信/支付宝账单文本、出行话术。</p>
      <input ref="fileInput" type="file" multiple accept=".xml,.ofd,.pdf,.png,.jpg,.jpeg,.txt" class="hidden" @change="onFilePick" />
      <div class="flex flex-wrap gap-2">
        <UiButton type="button" size="sm" variant="outline" :disabled="busy" @click="fileInput?.click()">
          <FileUp class="size-3.5" aria-hidden="true" />选择多文件
        </UiButton>
        <UiButton v-if="failedQueue.length" type="button" size="sm" variant="outline" class="border-[var(--risk)]/40 text-[var(--risk)]" :disabled="busy" @click="uploadFiles(failedQueue)">
          重试暂存 ({{ failedQueue.length }})
        </UiButton>
      </div>
      <div class="grid gap-1.5 pt-1">
        <UiTextarea v-model="textInput" rows="2" placeholder="粘贴微信/支付宝账单（例：2026-12-02 滴滴出行 -60.00 微信支付），或出行想法…" class="min-h-14 text-xs" />
        <UiButton type="button" size="sm" class="justify-self-start" :disabled="busy || !textInput.trim()" @click="submitText">
          <Sparkles class="size-3.5" aria-hidden="true" />智能分拣文本
        </UiButton>
      </div>
    </div>

    <p v-if="message" role="status" class="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success)]">{{ message }}</p>
    <p v-if="failure" role="alert" class="rounded-lg bg-[var(--risk-soft)] px-3 py-2 text-xs text-[var(--risk)]">{{ failure }}</p>

    <div v-if="unassigned.length && trips.length" class="flex flex-wrap items-end justify-between gap-2 rounded-lg border border-border bg-card p-2.5">
      <UiChoice v-model="targetTripId" label="目标归属行程" :options="tripOptions" class="min-w-0 flex-1" />
      <UiButton size="sm" :disabled="busy || !targetTripId" @click="assignItem(unassigned.map(i => i.id))">
        一键归入全部 ({{ unassigned.length }})
      </UiButton>
    </div>

    <p v-if="loading && !items.length" class="text-xs text-muted-foreground">正在读取暂存项…</p>
    <p v-else-if="!items.length" class="text-xs text-muted-foreground">暂存箱为空。拖入文件或粘贴文本后会自动分类展示。</p>
    <ul v-else class="grid gap-2">
      <li
        v-for="item in items"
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
              <p class="text-[11px] text-muted-foreground">
                {{ invoiceSourceKindLabels[item.sourceKind] }}
                <template v-if="typeof item.detected.amountFen === 'number'"> · {{ money(item.detected.amountFen) }}</template>
                <template v-if="item.detected.serviceDate"> · {{ item.detected.serviceDate }}</template>
              </p>
            </div>
            <span
              class="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium"
              :class="item.status === 'assigned' ? 'bg-[var(--success-soft)] text-[var(--success)]' : 'bg-[var(--pending-soft)] text-[var(--pending)]'"
            >
              {{ item.status === 'assigned' ? '已归属' : '待归属' }}
            </span>
          </div>
          <p v-if="item.recommendedTripId && item.status === 'unassigned'" class="text-[11px] text-muted-foreground">
            推荐归属：{{ item.recommendedTripId }}（置信度 {{ Math.round((item.recommendedConfidence ?? 0) * 100) }}%）
          </p>
          <div v-if="item.warnings.length" class="flex flex-wrap gap-1">
            <span v-for="w in item.warnings" :key="w" class="rounded bg-[var(--risk-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--risk)]">
              {{ receiptEvidenceLabels[w] ?? w }}
            </span>
          </div>
          <div v-if="item.status === 'unassigned'" class="flex flex-wrap gap-1.5 pt-1">
            <UiButton v-if="item.recommendedTripId || targetTripId" size="sm" variant="outline" class="h-7 min-h-7 px-2 text-xs"
              :disabled="busy" @click="assignItem([item.id], item.recommendedTripId || targetTripId)">
              <Check class="size-3" aria-hidden="true" />归入推荐行程
            </UiButton>
            <NuxtLink v-if="item.itemKind === 'plan_text'" to="/profile?tab=trips&section=plans" class="inline-flex h-7 items-center px-2 text-xs font-medium text-primary hover:underline">
              打开规划草稿箱 →
            </NuxtLink>
            <UiButton size="sm" variant="ghost" class="h-7 min-h-7 px-2 text-xs text-muted-foreground" :disabled="busy" @click="dismiss(item.id)">
              <Trash2 class="size-3" aria-hidden="true" />移除
            </UiButton>
          </div>
        </div>
        <div v-if="swipedId === item.id && item.status === 'unassigned'" class="absolute inset-y-0 right-0 flex w-28 items-stretch border-l border-border bg-muted text-xs">
          <button type="button" class="flex-1 bg-primary text-white" @click="assignItem([item.id], item.recommendedTripId || targetTripId)">归属</button>
          <button type="button" class="flex-1 bg-[var(--risk)] text-white" @click="dismiss(item.id)">删除</button>
        </div>
      </li>
    </ul>
  </section>
</template>
