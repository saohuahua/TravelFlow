<script setup lang="ts">
import type { ReceiptAttachment, ReceiptFields } from '@travelflow/shared/receipt';
import { SliderRoot, SliderTrack, SliderRange, SliderThumb } from 'reka-ui';

type Field = keyof ReceiptFields['locations'];
const props = defineProps<{ item: ReceiptAttachment; url: string }>();
const panel = useTemplateRef('panel');
const open = defineModel<boolean>('open', { default: false });
const field = ref<Field>('amountFen');
const location = computed(() => props.item.fact?.locations[field.value]);
const region = computed(() => location.value?.page === 1 ? location.value.region : undefined);
const image = computed(() => props.item.mime.startsWith('image/'));
const blob = ref('');
const pages = shallowRef<{ page: number; text: string }[]>([]);
const failed = ref(false);
const zoom = ref(1);
const page = ref(1);
const fullscreen = ref(false);
const lines = computed(() => pages.value.find(p => p.page === page.value)?.text.split(/\r?\n/) ?? []);
const line = computed(() => location.value?.page === page.value ? location.value?.line : undefined);
const start = computed(() => Math.max(0, (line.value ?? 1) - 5));
let controller: AbortController | undefined;
onScopeDispose(() => {
  controller?.abort();
  if (blob.value) URL.revokeObjectURL(blob.value);
});
function close() {
  open.value = false;
  controller?.abort();
  if (blob.value) URL.revokeObjectURL(blob.value);
  blob.value = '';
  pages.value = [];
}

async function locate(key: Field) {
  field.value = key;
  page.value = location.value?.page ?? 1;
  zoom.value = location.value?.region ? 1.5 : 1;
  open.value = true;
  if (!blob.value && !pages.value.length && !controller) {
    controller = new AbortController();
    const { signal } = controller;
    failed.value = false;
    try {
      if (image.value) {
        const file = await $fetch<Blob>(props.url, { responseType: 'blob', signal });
        if (!signal.aborted) blob.value = URL.createObjectURL(file);
      } else pages.value = await $fetch(props.url, { query: { preview: 'lines' }, signal });
    } catch { if (!signal.aborted) failed.value = true; }
    finally { controller = undefined; }
  }
  await nextTick();
  if (open.value) panel.value?.scrollIntoView({ block: 'nearest' });
}
defineExpose({ locate });
</script>

<template>
  <section v-if="open" ref="panel" aria-label="原件定位" class="w-full min-w-0 rounded-xl border bg-card p-3 text-sm text-foreground">
    <div class="flex items-center justify-between gap-2">
      <strong class="break-all">{{ item.name }}</strong>
      <UiButton type="button" variant="ghost" size="sm" class="text-primary" @click="close">收起原件</UiButton>
    </div>
    <p class="mb-2 text-xs text-muted-foreground">
      {{ location ? '第 ' + location.page + ' 页' + (location.line ? ' · 第 ' + location.line + ' 行' : '') : '未提供坐标，请核对原件' }}
      {{ item.mime === 'application/pdf' ? ' · PDF 提取文本' : '' }}
    </p>
    <p v-if="failed">暂时无法预览，请下载原件核对。</p>
    <template v-else-if="blob">
      <SliderRoot :model-value="[zoom]" :min="1" :max="3" :step="0.25" class="relative flex h-8 w-full touch-none items-center"
        @update:model-value="zoom = $event?.[0] ?? 1">
        <SliderTrack class="relative h-1 w-full grow rounded bg-muted"><SliderRange class="absolute h-full rounded bg-primary" /></SliderTrack>
        <SliderThumb class="block size-4 rounded-full border border-border bg-background shadow focus-visible:border-primary focus-visible:outline-none" aria-label="原件缩放" />
      </SliderRoot>
      <div class="max-h-[55vh] overflow-auto" :class="fullscreen ? 'fixed inset-0 z-[90] max-h-none bg-black/90 p-4' : ''">
        <button v-if="fullscreen" type="button" class="fixed top-4 right-4 z-[91] rounded-lg bg-background px-3 py-1.5 text-xs font-medium text-foreground" @click="fullscreen = false">退出全屏</button>
        <div class="relative cursor-zoom-in" :style="{ width: zoom * 100 + '%' }" @click="fullscreen = !fullscreen">
          <img :src="blob" alt="凭证原件" class="block w-full" @error="failed = true" />
          <mark v-if="region" class="absolute border-2 border-primary bg-primary/15 transition-all"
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
  </section>
</template>
