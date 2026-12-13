<script setup lang="ts">
import type { ReceiptAttachment, ReceiptFields } from '@travelflow/shared/receipt';

type Field = keyof ReceiptFields['locations'];
const props = defineProps<{ item: ReceiptAttachment; url: string }>();
const panel = useTemplateRef('panel');
const field = ref<Field>('amountFen');
const location = computed(() => props.item.fact?.locations[field.value]);
const region = computed(() => location.value?.page === 1 ? location.value.region : undefined);
const image = computed(() => props.item.mime.startsWith('image/'));
const blob = ref('');
const pages = shallowRef<{ page: number; text: string }[]>([]);
const failed = ref(false);
const zoom = ref(1);
const page = ref(1);
const lines = computed(() => pages.value.find(p => p.page === page.value)?.text.split(/\r?\n/) ?? []);
const line = computed(() => location.value?.page === page.value ? location.value?.line : undefined);
const start = computed(() => Math.max(0, (line.value ?? 1) - 5));
let controller: AbortController | undefined;
onScopeDispose(() => {
  controller?.abort();
  if (blob.value) URL.revokeObjectURL(blob.value);
});

async function locate(key: Field) {
  field.value = key;
  page.value = location.value?.page ?? 1;
  zoom.value = 1;
  const el = panel.value!;
  if (!el.open) {
    if (matchMedia('(max-width: 767px)').matches) el.showModal();
    else el.show();
  }
  if (!blob.value && !pages.value.length && !controller) {
    controller = new AbortController();
    const { signal } = controller;
    failed.value = false;
    try {
      if (image.value) {
        const file = await $fetch<Blob>(props.url, { responseType: 'blob', signal });
        if (!signal.aborted) blob.value = URL.createObjectURL(file);
      } else pages.value = await $fetch(props.url, { query: { preview: 'lines' }, signal });
    } catch { failed.value = true; }
    finally { controller = undefined; }
  }
  await nextTick();
  if (el.open && !el.matches(':modal')) el.scrollIntoView({ block: 'nearest' });
}
defineExpose({ locate });
</script>

<template>
  <dialog ref="panel" aria-label="原件定位" class="w-full min-w-0 rounded-xl border bg-card p-3 text-sm text-foreground backdrop:bg-black/35">
    <div class="flex items-center justify-between gap-2">
      <strong class="break-all">{{ item.name }}</strong>
      <button type="button" class="min-h-11 shrink-0 text-primary" @click="panel?.close()">收起原件</button>
    </div>
    <p class="mb-2 text-xs text-muted-foreground">
      {{ location ? '第 ' + location.page + ' 页' + (location.line ? ' · 第 ' + location.line + ' 行' : '') : '未提供坐标，请核对原件' }}
      {{ item.mime === 'application/pdf' ? ' · PDF 提取文本' : '' }}
    </p>
    <p v-if="failed">暂时无法预览，请下载原件核对。</p>
    <template v-else-if="blob">
      <label>缩放 <input v-model.number="zoom" type="range" min="1" max="3" step="0.25"></label>
      <div class="max-h-[55vh] overflow-auto">
        <div class="relative" :style="{ width: zoom * 100 + '%' }">
          <img :src="blob" alt="凭证原件" class="block w-full" @error="failed = true" />
          <mark v-if="region" class="absolute border-2 border-primary bg-primary/15"
            :style="{ left: region[0]*100+'%', top: region[1]*100+'%', width: region[2]*100+'%', height: region[3]*100+'%' }" />
        </div>
      </div>
    </template>
    <div v-else-if="pages.length" class="grid gap-1 rounded-lg bg-muted p-3 font-mono text-xs leading-6 break-all whitespace-pre-wrap">
      <div v-for="(value,i) in lines.slice(start,start+10)" :key="i">
        <span class="mr-2 text-muted-foreground">{{ start+i+1 }}</span><mark v-if="line === start+i+1">{{ value }}</mark><template v-else>{{ value }}</template>
      </div>
    </div>
    <p v-else>读取原件中…</p>
    <a class="inline-flex min-h-11 items-center text-primary" :href="url">下载完整原件</a>
  </dialog>
</template>

<style scoped>
dialog:modal { position: fixed; inset: auto 0 0; margin: 0 auto; max-height: 85dvh; }
dialog[open]:not(:modal) { position: static; margin: 0; max-width: 100%; }
</style>
