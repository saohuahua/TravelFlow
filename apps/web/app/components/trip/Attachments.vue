<script setup lang="ts">
import { Camera, FileUp, Paperclip, X } from 'lucide-vue-next';
import { invoiceSourceKindLabels, receiptKindLabels, type ReceiptAttachment } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

const props = defineProps<{ tripId: string; locked?: boolean; embedded?: boolean; initialFiles?: File[]; targetHint?: string; showReturnToSupplements?: boolean }>();
const emit = defineEmits<{ changed: []; uploaded: [items: ReceiptAttachment[]]; pending: [value: boolean]; busy: [value: boolean]; returnToSupplements: [] }>();
const port = useTripAttachments(() => props.tripId, { localOnly: props.embedded, onChanged: () => emit('changed') });
const { path, message, failure, action, failedQueue, retry, retryFailedUpload } = port;
const { data, error, refresh } = await port.listing;
const files = useTemplateRef('files');
const camera = useTemplateRef('camera');
const hydrated = ref(false);
onMounted(() => {
  hydrated.value = true;
  if (props.initialFiles?.length) add(props.initialFiles);
});
watch(() => props.initialFiles, (incoming) => {
  if (hydrated.value && incoming?.length) add(incoming);
});
const pending = shallowRef<{ file: File; url?: string }[]>([]);
const issues = ref<string[]>([]);
const pickerId = props.embedded ? useId() : 'receipt-upload';
const accepted = new Set(['image/png', 'image/jpeg', 'application/pdf', 'text/plain', 'application/xml', 'text/xml', 'application/ofd', 'application/x-ofd']);
const maxBatchBytes = 12 * 1024 * 1024;
watch(pending, (items) => emit('pending', items.length > 0));
watch(action, (value) => emit('busy', Boolean(value)));
onScopeDispose(() => { for (const row of pending.value) if (row.url) URL.revokeObjectURL(row.url); });

function add(selected: File[]) {
  if (props.locked || action.value || !props.tripId) return;
  const next = [...pending.value];
  issues.value = [];
  for (const file of selected) {
    if (!file.size || file.size > 4 * 1024 * 1024) issues.value.push(file.name + '：请选择 4 MiB 以内的非空原件');
    else if (file.type && file.type !== 'application/octet-stream' ? (!accepted.has(file.type) && !/\.(?:xml|ofd)$/i.test(file.name))
      : !/\.(?:png|jpe?g|pdf|txt|xml|ofd)$/i.test(file.name)) issues.value.push(file.name + '：请选 PNG、JPEG、PDF、XML、OFD 或 UTF-8 文本');
    else if (next.length >= 8) issues.value.push(file.name + '：每批最多 8 份');
    else if (next.reduce((sum, row) => sum + row.file.size, file.size) > maxBatchBytes) issues.value.push(file.name + '：超出本批 12 MiB 上限，请分批上传');
    else next.push({ file, url: ['image/jpeg','image/png'].includes(file.type) ? URL.createObjectURL(file) : undefined });
  }
  pending.value = next;
}
function readSelection(event: Event) {
  const input = event.target as HTMLInputElement;
  add(Array.from(input.files ?? []));
  input.value = '';
}
function paste(event: ClipboardEvent) {
  const selected = Array.from(event.clipboardData?.files ?? []);
  if (!selected.length) return;
  event.preventDefault();
  add(selected);
}
function remove(index: number) {
  const item = pending.value[index];
  if (item?.url) URL.revokeObjectURL(item.url);
  pending.value = pending.value.filter((_, i) => i !== index);
}
const status = { processing: '识别中', ready: '已提取', needs_review: '待核对', failed: '识别失败' };
const source = { local: '本地解析', live: '实时识图', mock: '模拟模式' };
const failureReasons: Record<string, string> = { VISION_MANUAL_REVIEW: '图片需要人工核对', VISION_NOT_CONFIGURED: '识图服务未配置',
  VISION_RATE_LIMIT: '识图服务繁忙', VISION_TIMEOUT: '识图超时', VISION_UNAVAILABLE: '识图服务不可用', VISION_OUTPUT_INVALID: '识图结果不完整',
  PDF_PAGE_LIMIT: 'PDF 超过 12 页', PDF_TEXT_LIMIT: 'PDF 文本过长', PDF_IMAGE_PAGE: '请上传对应页面的图片',
  PDF_UNREADABLE: '无法提取 PDF 文本', RECEIPT_INTERRUPTED: '识别中断，可以重试', ATTACHMENT_UNAVAILABLE: '原件暂不可用' };

async function upload() {
  const items = await port.upload(pending.value.map(({ file }) => file));
  if (!items) return;
  for (const row of pending.value) if (row.url) URL.revokeObjectURL(row.url);
  pending.value = [];
  issues.value = [];
  emit('uploaded', items);
}
</script>

<template>
  <UiCard :id="embedded ? undefined : 'receipt-upload-section'" as="section" aria-label="行程凭证" class="grid gap-4 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2"><FileUp class="size-4 text-primary" aria-hidden="true" /><h2 class="text-sm font-semibold">上传凭证</h2></div>
      <UiButton v-if="showReturnToSupplements && !embedded" type="button" variant="ghost" size="sm" class="h-8 min-h-8 px-2 text-xs text-primary" @click="emit('returnToSupplements')">
        返回补件要求
      </UiButton>
    </div>
    <p v-if="targetHint" role="status" class="rounded-lg border border-[var(--coral-border)] bg-[var(--coral-surface)] px-3 py-2 text-xs font-medium text-primary">
      {{ targetHint }}
    </p>
    <p v-if="locked" class="text-xs text-muted-foreground">审核中，暂不能更改材料。退回补件后可继续上传。</p>
    <form v-else-if="hydrated" class="grid gap-2 text-sm" @submit.prevent="upload" @paste="paste" @dragover.prevent @drop.prevent="add(Array.from($event.dataTransfer?.files ?? []))">
      <label :for="pickerId" class="font-medium" :class="embedded && 'sr-only'">选择凭证文件</label>
      <input :id="pickerId" ref="files" type="file" name="files" accept=".png,.jpg,.jpeg,.pdf,.txt,.xml,.ofd" multiple
        :class="embedded ? 'sr-only' : 'min-h-11 min-w-0 w-full rounded-md border border-border bg-muted/30 px-2 py-2'"
        :disabled="Boolean(action)" @change="readSelection">
      <template v-if="embedded">
        <input ref="camera" type="file" accept="image/jpeg,image/png" capture="environment" class="hidden" aria-label="拍摄凭证" @change="readSelection" />
        <div tabindex="0" class="grid gap-2 rounded-xl border border-dashed p-3">
          <div class="flex flex-wrap gap-2">
            <UiButton type="button" variant="outline" :disabled="Boolean(action)" @click="camera?.click()"><Camera aria-hidden="true" />拍照</UiButton>
            <UiButton type="button" variant="outline" :disabled="Boolean(action)" @click="files?.click()"><Paperclip aria-hidden="true" />选择文件</UiButton>
          </div>
          <p class="text-xs text-muted-foreground">也可拖入文件或按 Ctrl/⌘ + V 粘贴图片。本地提取 PDF 和文本，图片可预览并人工订正。</p>
        </div>
      </template>
      <p class="text-xs text-muted-foreground">每批最多 8 份、合计 12 MiB，每份最多 4 MiB。支持 PNG、JPEG、PDF、数电 XML/OFD 和 UTF-8 文本。</p>
      <ul v-if="pending.length" data-slot="attachments" class="grid gap-2">
        <li v-for="({ file, url }, index) in pending" :key="index" class="flex items-center gap-2 rounded-lg border p-2">
          <img v-if="url" :src="url" alt="" class="size-11 shrink-0 rounded bg-muted object-contain" />
          <span class="min-w-0 flex-1 break-all">{{ file.name }}<small class="block text-muted-foreground">{{ Math.max(1, Math.ceil(file.size / 1024)) }} KiB</small></span>
          <UiButton size="icon" type="button" variant="ghost" :aria-label="'移除 ' + file.name" :disabled="Boolean(action)" @click="remove(index)"><X aria-hidden="true" /></UiButton>
        </li>
      </ul>
      <ul v-if="issues.length" class="text-xs text-[var(--risk)]" role="alert"><li v-for="issue in issues" :key="issue">{{ issue }}</li></ul>
      <UiButton type="submit" class="min-h-11 justify-self-start" :disabled="!hydrated || Boolean(action) || !pending.length">{{ action === 'upload' ? '正在上传和识别…' : embedded ? '上传并识别 ' + pending.length + ' 份' : '上传凭证' }}</UiButton>
    </form>
    <p v-if="message" role="status" class="text-sm text-[var(--success)]">{{ message }}</p>
    <div v-if="failure" role="alert" class="flex flex-wrap items-center justify-between gap-2 text-sm text-[var(--risk)]">
      <span>{{ failure }}</span>
      <UiButton v-if="failedQueue.length" type="button" size="sm" variant="outline" :disabled="Boolean(action)" @click="retryFailedUpload">
        重试暂存队列 ({{ failedQueue.length }})
      </UiButton>
    </div>
    <div v-if="error" class="flex items-center gap-2 text-sm">无法读取凭证<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <ul v-else-if="data?.items.length" class="divide-y divide-border border-t border-border">
      <li v-for="item in data.items" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
        <div class="min-w-0">
          <p class="break-all font-semibold">{{ item.name }} <span class="font-normal text-muted-foreground">{{ status[item.status] }}</span></p>
          <p v-if="item.fact" class="text-xs text-muted-foreground">
            {{ receiptKindLabels[item.fact.kind] }} · {{ item.fact.serviceDate ?? '日期待核对' }} ·
            {{ item.fact.amountFen === undefined ? '金额待核对' : money(item.fact.amountFen) }}
          </p>
          <p v-if="item.source || item.sourceKind" class="text-xs text-muted-foreground">
            {{ item.sourceKind ? invoiceSourceKindLabels[item.sourceKind] : source[item.source!.mode] }}{{ item.source?.model ? ` · ${item.source.model}` : '' }}
            {{ item.errorCode ? ` · ${failureReasons[item.errorCode] ?? '请核对原件'}` : '' }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-1">
          <a :href="`${path}/${encodeURIComponent(item.id)}`" class="inline-flex min-h-11 items-center px-2 font-medium text-primary">下载原件</a>
          <UiButton v-if="!locked && (item.status === 'needs_review' || item.status === 'failed')" type="button" variant="outline" class="min-h-11"
            :disabled="Boolean(action)" @click="retry(item)">重新识别</UiButton>
        </div>
      </li>
    </ul>
    <div v-else class="grid justify-items-center gap-2 rounded-xl border-2 border-dashed border-border bg-muted/20 p-6 text-center text-xs text-muted-foreground"
      tabindex="0" @paste="paste" @dragover.prevent @drop.prevent="add(Array.from($event.dataTransfer?.files ?? []))">
      <FileUp class="size-6 text-muted-foreground" aria-hidden="true" />
      <p class="font-medium text-foreground">拖入发票文件或按 Ctrl/⌘ + V 粘贴截图</p>
      <p>支持数电 .xml / .ofd / .pdf / PNG / JPEG / TXT · 自动识别来源，仅图片走 VLM</p>
      <UiButton v-if="!locked" type="button" size="sm" variant="outline" @click="files?.click()">选择文件</UiButton>
    </div>
  </UiCard>
</template>
