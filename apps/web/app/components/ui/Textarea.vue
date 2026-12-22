<script setup lang="ts">
import type { ClassValue } from 'clsx';
import { cn } from '~/lib/ui';
defineProps<{ class?: ClassValue }>();
const model = defineModel<string>();
const field = useTemplateRef('field');
defineExpose({ focus: () => field.value?.focus(), element: () => field.value });
</script>

<template>
  <textarea ref="field" v-model="model" data-slot="textarea"
    :class="cn('min-h-11 w-full min-w-0 resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-base outline-none focus:border-ring disabled:opacity-50 aria-invalid:border-[var(--risk)]', $props.class)" />
</template>
