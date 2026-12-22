<script setup lang="ts">
useHead({
  htmlAttrs: { lang: 'zh-CN' },
  titleTemplate: (title) => title ? `${title} · TravelFlow` : 'TravelFlow',
  meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content' }],
});
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <ClientOnly><UiSonner /></ClientOnly>
</template>
