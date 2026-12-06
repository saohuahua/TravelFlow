<script setup lang="ts">
import { Navigation } from 'lucide-vue-next';
defineProps<{ compact?: boolean }>();
</script>

<template>
  <span class="inline-flex items-center gap-2.5 whitespace-nowrap font-bold tracking-tight">
    <span class="grid size-8 shrink-0 place-items-center rounded-[10px] bg-primary text-primary-foreground">
      <Navigation class="size-[17px]" aria-hidden="true" />
    </span>
    <span v-if="!compact" class="nav-label">TravelFlow</span>
  </span>
</template>
