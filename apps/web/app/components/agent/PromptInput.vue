<script setup lang="ts">
import { ArrowUp } from 'lucide-vue-next';

const props = withDefaults(defineProps<{ blocked: boolean; pending: boolean; label?: string; placeholder?: string }>(),
  { label: '差旅消息', placeholder: '告诉我行程有什么变化…' });
const model = defineModel<string>({ default: '' });
const emit = defineEmits<{ send: [] }>();
const composing = ref(false);
const field = useTemplateRef('field');
const canSend = computed(() => Boolean(model.value.trim()) && !props.blocked && !props.pending);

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
  <form class="flex items-end gap-2 rounded-[1.25rem] border border-border bg-background p-2 shadow-sm focus-within:ring-1 focus-within:ring-ring" @submit.prevent="send">
    <label for="travel-prompt" class="sr-only">{{ label }}</label>
    <textarea id="travel-prompt" ref="field" v-model="model" rows="1" maxlength="2000" :placeholder="placeholder"
      class="max-h-28 min-h-11 min-w-0 flex-1 resize-y px-2 py-2.5 text-base outline-none placeholder:text-muted-foreground focus-visible:outline-none"
      @compositionstart="composing = true" @compositionend="composing = false" @keydown.enter="onEnter" />
    <UiButton type="submit" size="icon" class="rounded-full" :disabled="!canSend" aria-label="发送消息"><ArrowUp aria-hidden="true" /></UiButton>
  </form>
</template>
