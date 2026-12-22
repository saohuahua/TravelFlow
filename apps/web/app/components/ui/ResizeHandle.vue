<script setup lang="ts">
defineProps<{ label: string; value: number; minimum?: number; maximum?: number }>();
const emit = defineEmits<{ resize: [delta: number]; reset: [] }>();
let cleanup: (() => void) | undefined;
function start(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  let previous = event.clientX;
  const move = (next: PointerEvent) => {
    emit('resize', next.clientX - previous);
    previous = next.clientX;
  };
  cleanup?.();
  const finish = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    cleanup = undefined;
  };
  cleanup = finish;
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}
onScopeDispose(() => cleanup?.());
</script>

<template>
  <div data-slot="resizable-handle" role="separator" tabindex="0" aria-orientation="vertical" :aria-label="label"
    :aria-valuenow="Math.round(value)" :aria-valuemin="minimum" :aria-valuemax="maximum"
    class="absolute inset-y-0 z-10 w-2 -translate-x-1/2 cursor-col-resize touch-none hover:bg-primary/20 focus-visible:bg-primary/20"
    @pointerdown="start" @keydown.left.prevent="emit('resize', -12)" @keydown.right.prevent="emit('resize', 12)"
    @keydown.home.prevent="emit('reset')" @dblclick="emit('reset')" />
</template>
