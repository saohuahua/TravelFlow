<script setup lang="ts">
import type { PlanCheck } from '@travelflow/shared/plan';

const props = defineProps<{ checks: PlanCheck[]; disabled?: boolean }>();
const emit = defineEmits<{ 'update:checks': [checks: PlanCheck[]] }>();
const copied = ref(false);

const unfinished = computed(() => props.checks.filter(check => !check.done));

function toggle(id: string) {
  emit('update:checks', props.checks.map(check => (check.id === id ? { ...check, done: !check.done } : check)));
}

function rename(id: string, label: string) {
  emit('update:checks', props.checks.map(check => (check.id === id ? { ...check, label } : check)));
}

function add() {
  if (props.disabled) return;
  emit('update:checks', [...props.checks, { id: crypto.randomUUID(), label: '新的准备事项', done: false }]);
}

function remove(id: string) {
  emit('update:checks', props.checks.filter(check => check.id !== id));
}

async function copyUnfinished() {
  const text = unfinished.value.length
    ? `出发前未完成事项：\n${unfinished.value.map(check => `- ${check.label}`).join('\n')}`
    : '出发前准备事项已全部完成';
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 2000);
  } catch {
    copied.value = false;
  }
}
</script>

<template>
  <section class="grid gap-2 rounded-xl border border-border bg-background p-3" aria-label="出发前清单">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h4 class="text-sm font-semibold">出发前准备 <span class="text-xs font-normal text-muted-foreground">{{ unfinished.length }} 项未完成</span></h4>
      <div class="flex items-center gap-1">
        <UiButton size="sm" variant="ghost" @click="copyUnfinished">{{ copied ? '已复制' : '复制未完成项' }}</UiButton>
        <UiButton size="sm" variant="outline" :disabled="disabled" @click="add">添加</UiButton>
      </div>
    </header>
    <p v-if="!checks.length" class="text-xs text-muted-foreground">还没有准备事项。</p>
    <ul class="grid gap-1.5">
      <li v-for="check in checks" :key="check.id" class="flex items-center gap-2">
        <label class="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-sm">
          <input type="checkbox" class="size-4 accent-[var(--primary)]" :checked="check.done" :disabled="disabled"
            :aria-label="`已完成：${check.label}`" @change="toggle(check.id)" />
          <UiInput class="min-h-9" :model-value="check.label" :disabled="disabled" aria-label="准备事项"
            :class="check.done ? 'text-muted-foreground line-through' : ''"
            @update:model-value="value => rename(check.id, String(value ?? ''))" />
        </label>
        <UiButton size="sm" variant="ghost" :disabled="disabled" :aria-label="`删除 ${check.label}`" @click="remove(check.id)">删除</UiButton>
      </li>
    </ul>
  </section>
</template>
