<script setup lang="ts">
import { FileUp } from 'lucide-vue-next';
import { receiptKindLabels, type ReceiptAttachment } from '@travelflow/shared/receipt';
import { errorStatus, money } from '~/lib/ui';

const props = defineProps<{ tripId: string; locked?: boolean }>();
const emit = defineEmits<{ changed: [] }>();
const path = computed(() => `/api/trips/${encodeURIComponent(props.tripId)}/attachments`);
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData(() => `trip-attachments-${props.tripId}`,
  () => request<{ items: ReceiptAttachment[] }>(path.value));
const files = useTemplateRef('files');
const hydrated = ref(false);
onMounted(() => { hydrated.value = true; });
const action = ref('');
const message = ref('');
const failure = ref('');
const status = { processing: '识别中', ready: '已提取', needs_review: '待核对', failed: '识别失败' };
const source = { local: '本地解析', live: '实时识图', mock: '模拟模式' };
const failureReasons: Record<string, string> = { VISION_MANUAL_REVIEW: '图片需要人工核对', VISION_NOT_CONFIGURED: '识图服务未配置',
  VISION_RATE_LIMIT: '识图服务繁忙', VISION_TIMEOUT: '识图超时', VISION_UNAVAILABLE: '识图服务不可用', VISION_OUTPUT_INVALID: '识图结果不完整',
  PDF_PAGE_LIMIT: 'PDF 超过 12 页', PDF_TEXT_LIMIT: 'PDF 文本过长', PDF_IMAGE_PAGE: '请上传对应页面的图片',
  PDF_UNREADABLE: '无法提取 PDF 文本', RECEIPT_INTERRUPTED: '识别中断，可以重试', ATTACHMENT_UNAVAILABLE: '原件暂不可用' };

async function upload() {
  const selected = Array.from(files.value?.files ?? []);
  if (!selected.length || action.value) return;
  message.value = '';
  failure.value = '';
  action.value = 'upload';
  const body = new FormData();
  for (const file of selected) body.append('files', file);
  try {
    const result = await $fetch<{ items: (ReceiptAttachment & { duplicate: boolean })[] }>(path.value, {
      method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body,
    });
    const unique = result.items.filter(({ duplicate }) => !duplicate).length;
    message.value = `已上传 ${unique} 份，${result.items.length - unique} 份已存在。`;
    if (files.value) files.value.value = '';
    await refresh();
    emit('changed');
  } catch (cause) {
    failure.value = errorStatus(cause) === 413 ? '文件超出上传大小限制。' : '上传未完成，请检查文件格式、数量和行程状态。';
  } finally { action.value = ''; }
}

async function retry(item: ReceiptAttachment) {
  if (action.value) return;
  action.value = item.id;
  failure.value = '';
  try {
    await $fetch(`${path.value}/${encodeURIComponent(item.id)}/retry`, { method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { expectedAttempt: item.attempt } });
    await refresh();
    emit('changed');
  } catch { failure.value = '当前识别状态已更新或暂时无法重试。'; }
  finally { action.value = ''; }
}
</script>

<template>
  <UiCard as="section" aria-label="行程凭证" class="grid gap-4 p-4 sm:p-5">
    <div class="flex items-center gap-2"><FileUp class="size-4 text-primary" aria-hidden="true" /><h2 class="text-sm font-semibold">行程凭证</h2></div>
    <p v-if="locked" class="text-xs text-muted-foreground">报销审核中，当前材料只读。退回补件后可继续编辑。</p>
    <form v-else class="grid gap-2 text-sm" @submit.prevent="upload">
      <label for="receipt-upload" class="font-medium">选择凭证文件</label>
      <input id="receipt-upload" ref="files" type="file" name="files" accept=".png,.jpg,.jpeg,.pdf,.txt" multiple
        class="min-h-11 min-w-0 w-full rounded-md border border-border bg-muted/30 px-2 py-2" :disabled="Boolean(action)">
      <p class="text-xs text-muted-foreground">每批最多 8 份，每份最多 4 MiB。支持 PNG、JPEG、PDF 和 UTF-8 文本。</p>
      <UiButton type="submit" class="min-h-11 justify-self-start" :disabled="!hydrated || Boolean(action)">{{ action === 'upload' ? '正在上传和识别…' : '上传凭证' }}</UiButton>
    </form>
    <p v-if="message" role="status" class="text-sm text-[var(--success)]">{{ message }}</p>
    <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">{{ failure }}</p>
    <div v-if="error" class="flex items-center gap-2 text-sm">无法读取凭证<UiButton variant="outline" @click="refresh()">重试</UiButton></div>
    <ul v-else-if="data?.items.length" class="divide-y divide-border border-t border-border">
      <li v-for="item in data.items" :key="item.id" class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
        <div class="min-w-0">
          <p class="break-all font-semibold">{{ item.name }} <span class="font-normal text-muted-foreground">{{ status[item.status] }}</span></p>
          <p v-if="item.fact" class="text-xs text-muted-foreground">
            {{ receiptKindLabels[item.fact.kind] }} · {{ item.fact.serviceDate ?? '日期待核对' }} ·
            {{ item.fact.amountFen === undefined ? '金额待核对' : money(item.fact.amountFen) }}
          </p>
          <p v-if="item.source" class="text-xs text-muted-foreground">
            {{ source[item.source.mode] }}{{ item.source.model ? ` · ${item.source.model}` : '' }}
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
    <p v-else class="text-sm text-muted-foreground">尚未上传凭证。</p>
  </UiCard>
</template>
