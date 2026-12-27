<script setup lang="ts">
import { CircleAlert, CircleCheck, Info } from 'lucide-vue-next';
withDefaults(defineProps<{ tone?: 'error' | 'warning' | 'info' | 'success' }>(), { tone: 'info' });
</script>

<template>
  <div data-slot="alert" :role="tone === 'error' ? 'alert' : 'status'"
    class="flex items-start gap-2 rounded-xl border bg-card px-3 py-2.5 text-sm"
    :class="tone === 'error' ? 'border-[var(--risk)]/30 text-[var(--risk)]' : tone === 'warning' ? 'border-[var(--pending)]/35 bg-[var(--pending-soft)]/50 text-[var(--pending)]' : tone === 'success' ? 'text-[var(--success)]' : 'text-foreground'">
    <component :is="tone === 'error' || tone === 'warning' ? CircleAlert : tone === 'success' ? CircleCheck : Info" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
    <div class="min-w-0 break-words"><slot /></div>
  </div>
</template>
