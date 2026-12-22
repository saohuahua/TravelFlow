<script setup lang="ts" generic="T extends string | number = string">
import type { ClassValue } from 'clsx';
import { cn } from '~/lib/ui';
defineProps<{ class?: ClassValue }>();
const model = defineModel<T>();
const field = useTemplateRef('field');
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <input ref="field" v-model="model" data-slot="input"
    :class="cn('min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 text-base outline-none focus:border-ring disabled:opacity-50 aria-invalid:border-[var(--risk)] sm:min-h-9 sm:text-sm', $props.class)" />
</template>
