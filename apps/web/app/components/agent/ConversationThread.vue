<script setup lang="ts">
const area = useTemplateRef('area');
const nearBottom = defineModel<boolean>('nearBottom', { default: true });
let observer: ResizeObserver | undefined;
function update() {
  const el = area.value;
  if (el) nearBottom.value = el.scrollHeight - el.clientHeight - el.scrollTop < 72;
}
function latest() {
  const el = area.value;
  if (el) el.scrollTop = el.scrollHeight;
  nearBottom.value = true;
}
onMounted(() => {
  const content = area.value?.firstElementChild;
  if (!content) return;
  observer = new ResizeObserver(() => { if (nearBottom.value) latest(); });
  observer.observe(content);
});
onScopeDispose(() => observer?.disconnect());
defineExpose({ latest, viewport: () => area.value });
</script>

<template>
  <div ref="area" data-slot="message-scroller-viewport" class="agent-scroll" @scroll.passive="update">
    <div data-slot="message-scroller-content" class="min-h-full min-w-0">
      <slot />
    </div>
  </div>
</template>
