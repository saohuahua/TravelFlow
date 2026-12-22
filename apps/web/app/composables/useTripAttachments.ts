import type { ReceiptAttachment } from '@travelflow/shared/receipt';
import { errorPayload, errorStatus } from '~/lib/ui';

export function useTripAttachments(tripId: () => string, options: { localOnly?: boolean; onChanged?: () => void } = {}) {
  const path = computed(() => `/api/trips/${encodeURIComponent(tripId())}/attachments`);
  const request = useRequestFetch();
  const listing = useAsyncData(() => `trip-attachments-${tripId()}`, () => request<{ items: ReceiptAttachment[] }>(path.value));
  const action = ref('');
  const message = ref('');
  const failure = ref('');
  const failedQueue = shallowRef<File[]>([]);
  let uploadKey: { path: string; files: File[]; key: string } | undefined;
  const retryKeys = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function poll() {
    clearTimeout(timer);
    if (import.meta.client && !document.hidden && listing.data.value?.items.some((item) => item.status === 'processing')) {
      timer = setTimeout(async () => {
        await listing.refresh();
        options.onChanged?.();
        poll();
      }, 1500);
    }
  }
  onMounted(() => { document.addEventListener('visibilitychange', poll); poll(); });
  onScopeDispose(() => {
    clearTimeout(timer);
    if (import.meta.client) document.removeEventListener('visibilitychange', poll);
  });
  watch(listing.data, poll);

  async function upload(files: File[]) {
    if (!tripId() || !files.length || action.value) return;
    const target = path.value;
    message.value = ''; failure.value = ''; action.value = 'upload';
    const body = new FormData();
    for (const file of files) body.append('files', file);
    const existing = uploadKey?.path === target && uploadKey.files.length === files.length && uploadKey.files.every((file, i) => file === files[i]);
    if (!existing) uploadKey = { path: target, files: [...files], key: crypto.randomUUID() };
    try {
      if (existing) await listing.refresh();
      const result = await $fetch<{ items: (ReceiptAttachment & { duplicate: boolean })[] }>(target, {
        method: 'POST', headers: { 'Idempotency-Key': uploadKey!.key }, query: options.localOnly ? { channel: 'local' } : undefined, body,
      });
      const unique = result.items.filter(({ duplicate }) => !duplicate).length;
      message.value = `已上传 ${unique} 份，${result.items.length - unique} 份已存在。`;
      uploadKey = undefined;
      failedQueue.value = [];
      await listing.refresh();
      options.onChanged?.();
      return result.items;
    } catch (cause) {
      failedQueue.value = [...files];
      if (!errorStatus(cause)) await listing.refresh().catch(() => {});
      failure.value = errorPayload(cause)?.message ?? (errorStatus(cause) === 413 ? '文件超出上传大小限制。' : '上传结果待确认，文件已暂存队列，可点击重试。');
    } finally { action.value = ''; }
  }
  async function retryFailedUpload() {
    if (!failedQueue.value.length) return;
    return upload(failedQueue.value);
  }
  async function retry(item: ReceiptAttachment) {
    if (action.value) return;
    const key = item.id + ':' + item.attempt;
    const requestKey = retryKeys.get(key) ?? crypto.randomUUID();
    retryKeys.set(key, requestKey);
    action.value = item.id;
    failure.value = '';
    try {
      await $fetch(`${path.value}/${encodeURIComponent(item.id)}/retry`, {
        method: 'POST', headers: { 'Idempotency-Key': requestKey }, query: options.localOnly ? { channel: 'local' } : undefined,
        body: { expectedAttempt: item.attempt },
      });
      retryKeys.delete(key);
      options.onChanged?.();
    } catch (cause) { failure.value = errorPayload(cause)?.message ?? '当前识别状态已更新或暂时无法重试。'; }
    finally { await listing.refresh().catch(() => {}); action.value = ''; }
  }
  return { path, listing, action, message, failure, failedQueue, upload, retry, retryFailedUpload };
}
