<script setup lang="ts">
import { renderSVG } from 'uqr';

const props = withDefaults(defineProps<{
  text: string;
  size?: number;
  label?: string;
}>(), {
  size: 120,
  label: '二维码',
});

const svgMarkup = computed(() => {
  if (!props.text) return '';
  return renderSVG(props.text, {
    ecc: 'M',
    border: 1,
    whiteColor: '#FFFFFF',
    blackColor: '#111111',
  });
});
</script>

<template>
  <div
    class="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white p-1.5"
    :style="{ width: `${size}px`, height: `${size}px` }"
    role="img"
    :aria-label="label"
  >
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div class="h-full w-full [&>svg]:h-full [&>svg]:w-full" v-html="svgMarkup" />
  </div>
</template>
