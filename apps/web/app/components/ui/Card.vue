<script setup lang="ts">
import { Primitive, type PrimitiveProps } from 'reka-ui';
import { cn } from '~/lib/ui';

defineProps<PrimitiveProps & { class?: string }>();
</script>

<template>
  <Primitive data-slot="card" :as="as || 'section'" :as-child="asChild" :class="cn('rounded-xl border border-border bg-card text-foreground', $props.class)">
    <slot />
  </Primitive>
</template>
