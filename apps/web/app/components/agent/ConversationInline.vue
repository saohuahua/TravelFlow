<script setup lang="ts">
const props = defineProps<{ text: string }>();
const formatted = computed(() => {
  const pieces: { text: string; style?: 'code' | 'strong' | 'link'; href?: string }[] = [];
  let end = 0;
  // Elements are built from text nodes. Markdown image syntax stays literal.
  const inline = /(?<!!)(?:\[([^\]\n]+)\]\(([^)\s]+)\))|`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  for (const match of props.text.matchAll(inline)) {
    if (match.index > end) pieces.push({ text: props.text.slice(end, match.index) });
    if (match[3]) pieces.push({ text: match[3], style: 'code' });
    else if (match[4]) pieces.push({ text: match[4], style: 'strong' });
    else {
      let url: URL | undefined;
      try { url = new URL(match[2] ?? ''); } catch { /* Show the label as text for malformed destinations. */ }
      pieces.push(url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
        ? { text: match[1] ?? '', style: 'link', href: url.href } : { text: match[1] ?? match[0] });
    }
    end = match.index + match[0].length;
  }
  if (end < props.text.length) pieces.push({ text: props.text.slice(end) });
  return pieces;
});
</script>

<template>
  <template v-for="(part, index) in formatted" :key="index">
    <strong v-if="part.style === 'strong'">{{ part.text }}</strong>
    <code v-else-if="part.style === 'code'" class="rounded bg-muted px-1 text-[.9em]">{{ part.text }}</code>
    <a v-else-if="part.style === 'link'" :href="part.href" target="_blank" rel="noopener noreferrer" class="text-primary underline">{{ part.text }}</a>
    <template v-else>{{ part.text }}</template>
  </template>
</template>
