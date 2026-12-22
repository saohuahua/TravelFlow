<script setup lang="ts">
import { Copy, Ellipsis, Pencil, Quote, RefreshCw, Sparkles } from 'lucide-vue-next';
import { DropdownMenuRoot, DropdownMenuTrigger, DropdownMenuPortal, DropdownMenuContent, DropdownMenuItem } from 'reka-ui';
import type { RunSnapshot } from '@travelflow/shared/protocol';
import { toast } from 'vue-sonner';

const props = defineProps<{ message: RunSnapshot['messages'][number]; visible: string; heading: string; actions?: boolean; failed?: boolean }>();
const emit = defineEmits<{ quote: []; edit: []; regenerate: [] }>();
const copied = ref('');
const copyOpen = ref(false);
const safeCopy = ref('');
function parseBlocks(text: string) {
  return text.split(/\n{2,}/).filter(Boolean).map((section) => {
    const lines = section.split('\n');
    if (/^```[\w+-]*\n[\s\S]*\n```$/.test(section)) return { kind: 'code', lines: [lines.slice(1, -1).join('\n')] };
    if (lines.length >= 2 && /^\s*\|?[\s|:-]+\|\s*$/.test(lines[1] ?? '') && lines.every((line) => line.includes('|'))) {
      return { kind: 'table', lines: lines.filter((_, i) => i !== 1) };
    }
    if (lines.every((line) => /^\s*[-*] /.test(line))) return { kind: 'list', lines: lines.map((line) => line.replace(/^\s*[-*] /, '')) };
    if (lines.every((line) => /^\s*\d{1,3}[.)] /.test(line))) return { kind: 'ordered', lines: lines.map((line) => line.replace(/^\s*\d{1,3}[.)] /, '')) };
    if (lines.length === 1 && /^#{1,4} /.test(section)) return { kind: 'heading', lines: [section.replace(/^#{1,4} /, '')] };
    return { kind: 'text', lines: [section] };
  });
}

const streamed = computed(() => {
  const full = props.message.complete && props.visible === props.message.text;
  if (full) return { parts: parseBlocks(props.visible), tail: '' };
  const text = props.visible;
  const fenceCount = (text.match(/^```/gm) ?? []).length;
  if (fenceCount % 2 === 1) return { parts: [], tail: text };
  const cut = text.lastIndexOf('\n\n');
  if (cut <= 0) return { parts: [], tail: text };
  return { parts: parseBlocks(text.slice(0, cut)), tail: text.slice(cut + 2) };
});
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
async function writeCopy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copyOpen.value = false;
    copied.value = '';
    toast.success('已复制正文');
  } catch { copied.value = '复制失败，请选中文字后复制'; }
}
function copy() {
  const text = props.message.text;
  const redacted = text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[邮箱已隐藏]')
    .replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号已隐藏]')
    .replace(/(?<!\d)\d{17}[\dX](?!\d)/gi, '[证件号已隐藏]')
    .replace(/(票据号码|订单号|支付流水号|证件号码|客户名|联系人)\s*[：:]\s*[^，。,.;；\n]+/g, '$1：[已隐藏]');
  if (redacted !== text) { safeCopy.value = redacted; copyOpen.value = true; }
  else void writeCopy(text);
}
</script>

<template>
  <article :id="message.id" data-slot="message" class="group flex min-w-0 items-start gap-2.5" :class="message.role === 'user' ? 'justify-end' : ''">
    <span v-if="message.role === 'assistant'" class="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted">
      <Sparkles class="size-3.5" aria-hidden="true" />
    </span>
    <div class="min-w-0 max-w-[90%] text-sm leading-[1.75] sm:text-base">
      <span class="sr-only">{{ message.role === 'user' ? '你：' : heading + '：' }}</span>
      <div data-slot="message-content" :class="message.role === 'user' ? 'rounded-2xl bg-muted px-3.5 py-2.5' : 'py-2'"
        class="whitespace-pre-wrap [overflow-wrap:anywhere]" aria-live="off">
        <template v-if="message.role === 'assistant' && streamed.parts.length">
          <div v-for="(part, index) in streamed.parts" :key="index" class="mb-2 last:mb-0">
            <pre v-if="part.kind === 'code'" class="overflow-auto rounded-lg bg-muted p-3 text-sm"><code>{{ part.lines[0] }}</code></pre>
            <ul v-else-if="part.kind === 'list'" class="list-disc pl-5"><li v-for="(line, i) in part.lines" :key="i"><AgentConversationInline :text="line" /></li></ul>
            <ol v-else-if="part.kind === 'ordered'" class="list-decimal pl-5"><li v-for="(line, i) in part.lines" :key="i"><AgentConversationInline :text="line" /></li></ol>
            <h4 v-else-if="part.kind === 'heading'" class="font-semibold"><AgentConversationInline :text="part.lines[0] ?? ''" /></h4>
            <div v-else-if="part.kind === 'table'" class="overflow-auto rounded-lg border">
              <table class="w-full text-left text-sm">
                <thead class="bg-muted"><tr><th v-for="(cell, i) in cells(part.lines[0] ?? '')" :key="i" scope="col" class="p-2">{{ cell }}</th></tr></thead>
                <tbody><tr v-for="(line, i) in part.lines.slice(1)" :key="i" class="border-t"><td v-for="(cell, j) in cells(line)" :key="j" class="p-2">{{ cell }}</td></tr></tbody>
              </table>
            </div>
            <p v-else><AgentConversationInline :text="part.lines[0] ?? ''" /></p>
          </div>
          <p v-if="streamed.tail" class="mt-2">{{ streamed.tail }}</p>
        </template>
        <template v-else>{{ visible }}</template>
      </div>
      <p v-if="failed && !message.complete" class="text-xs text-[var(--risk)]">回答未完成</p>
      <div v-if="message.complete" data-slot="message-actions" class="flex items-center gap-1 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        <UiButton size="icon" variant="ghost" aria-label="复制消息" title="复制消息" @click="copy"><Copy aria-hidden="true" /></UiButton>
        <UiButton v-if="actions && message.role === 'assistant'" size="icon" variant="ghost" aria-label="引用追问" title="引用追问" @click="emit('quote')"><Quote aria-hidden="true" /></UiButton>
        <UiButton v-if="actions && message.role === 'user'" size="icon" variant="ghost" aria-label="编辑重问" title="编辑重问" @click="emit('edit')"><Pencil aria-hidden="true" /></UiButton>
        <DropdownMenuRoot v-if="actions && message.role === 'assistant'">
          <DropdownMenuTrigger as-child><UiButton size="icon" variant="ghost" aria-label="更多消息操作"><Ellipsis aria-hidden="true" /></UiButton></DropdownMenuTrigger>
          <DropdownMenuPortal><DropdownMenuContent :side-offset="4" class="z-50 min-w-36 rounded-md border bg-popover p-1 shadow-lg">
            <DropdownMenuItem class="flex cursor-default items-center gap-2 rounded px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-muted" @select="emit('regenerate')">
              <RefreshCw class="size-4" aria-hidden="true" /> 重新回答
            </DropdownMenuItem>
          </DropdownMenuContent></DropdownMenuPortal>
        </DropdownMenuRoot>
        <span v-if="copied" role="status" class="px-1 text-xs text-muted-foreground">{{ copied }}</span>
      </div>
      <UiAdaptivePanel v-if="copyOpen" v-model:open="copyOpen" title="复制正文预览" description="核对准备复制的脱敏内容">
        <div class="grid gap-2 py-1">
          <UiTextarea v-model="safeCopy" aria-label="脱敏正文" rows="5" readonly />
          <UiButton @click="writeCopy(safeCopy)">复制脱敏正文</UiButton>
          <span v-if="copied" role="alert" class="text-xs text-[var(--risk)]">{{ copied }}</span>
        </div>
      </UiAdaptivePanel>
    </div>
  </article>
</template>
