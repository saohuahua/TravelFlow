<script setup lang="ts">
import { ArrowUp, Plus, Square } from 'lucide-vue-next';
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui';

const props = withDefaults(defineProps<{ blocked: boolean; pending: boolean; running?: boolean; attachments?: boolean; label?: string; placeholder?: string }>(),
  { label: '差旅消息', placeholder: '告诉我行程有什么变化…' });
const model = defineModel<string>({ default: '' });
const emit = defineEmits<{ send: []; stop: []; attachments: []; plan: []; pasteFiles: [files: File[]] }>();
const composing = ref(false);
const field = useTemplateRef('field');
const canSend = computed(() => Boolean(model.value.trim()) && !props.blocked && !props.pending);

function syncHeight() {
  const el = field.value?.element?.();
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(Math.max(el.scrollHeight, 44), 144)}px`;
}

watch(model, () => { nextTick(syncHeight); }, { immediate: true });
onMounted(syncHeight);

function onPaste(event: ClipboardEvent) {
  if (!props.attachments) return;
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.length) return;
  event.preventDefault();
  emit('pasteFiles', files);
}

function send() {
  if (canSend.value && !composing.value) emit('send');
}

function onEnter(event: KeyboardEvent) {
  if (event.isComposing || composing.value || event.keyCode === 229 || event.shiftKey || event.repeat) return;
  event.preventDefault();
  send();
}

defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <form data-slot="input-group" class="flex items-end gap-2 rounded-[1.25rem] border border-border bg-background p-2 shadow-sm focus-within:border-ring" @submit.prevent="send">
    <DropdownMenuRoot v-if="attachments">
      <DropdownMenuTrigger as-child>
        <UiButton type="button" variant="ghost" size="icon" class="rounded-full" aria-label="上传凭证、规划出差或打开工具中心"><Plus aria-hidden="true" /></UiButton>
      </DropdownMenuTrigger>
      <DropdownMenuPortal>
        <DropdownMenuContent align="start" :side-offset="6" class="z-[80] w-56 rounded-xl border border-border bg-popover p-1 text-sm shadow-md">
          <DropdownMenuItem class="flex min-h-9 cursor-pointer items-center rounded-lg px-2.5 outline-none data-[highlighted]:bg-[var(--coral-soft)]" @select="emit('attachments')">拍照 / 传凭证</DropdownMenuItem>
          <DropdownMenuItem class="flex min-h-9 cursor-pointer items-center rounded-lg px-2.5 outline-none data-[highlighted]:bg-[var(--coral-soft)]" @select="emit('plan')">规划出差</DropdownMenuItem>
          <DropdownMenuItem as-child class="flex min-h-9 cursor-pointer items-center rounded-lg px-2.5 outline-none data-[highlighted]:bg-[var(--coral-soft)]">
            <NuxtLink to="/policies">查差标</NuxtLink>
          </DropdownMenuItem>
          <DropdownMenuSeparator class="my-1 h-px bg-border" />
          <DropdownMenuItem as-child class="flex min-h-9 cursor-pointer items-center rounded-lg px-2.5 text-muted-foreground outline-none data-[highlighted]:bg-[var(--coral-soft)]">
            <NuxtLink to="/tools">工具中心与更多工具…</NuxtLink>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenuPortal>
    </DropdownMenuRoot>
    <label for="travel-prompt" class="sr-only">{{ label }}</label>
    <UiTextarea id="travel-prompt" ref="field" v-model="model" rows="1" maxlength="2000" :placeholder="placeholder"
      class="max-h-36 min-h-11 min-w-0 flex-1 resize-none overflow-y-auto border-0 px-2 py-2.5 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:outline-none"
      @compositionstart="composing = true" @compositionend="composing = false" @keydown.enter="onEnter" @paste="onPaste" />
    <span v-if="model.length >= 1600" class="self-center font-mono text-[11px] tabular-nums" :class="model.length >= 1950 ? 'text-[var(--risk)]' : 'text-muted-foreground'">
      {{ model.length }}/2000
    </span>
    <UiButton v-if="running" type="button" size="icon" class="rounded-full" aria-label="停止生成" @click="emit('stop')"><Square aria-hidden="true" /></UiButton>
    <UiButton v-else type="submit" size="icon" class="rounded-full" :disabled="!canSend" aria-label="发送消息"><ArrowUp aria-hidden="true" /></UiButton>
  </form>
</template>
