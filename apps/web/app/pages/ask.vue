<script setup lang="ts">
import { ArrowLeft, BookOpen } from 'lucide-vue-next';

definePageMeta({ middleware: 'employee' });
useHead({ title: '制度问答' });
</script>

<template>
  <div class="page-width">
    <h1 class="mb-6 text-[1.75rem] font-bold tracking-tight">制度问答</h1>
    <UiCard class="grid max-w-xl justify-items-start gap-3 p-5 sm:p-6">
      <BookOpen class="size-5 text-muted-foreground" aria-hidden="true" />
      <p class="text-sm text-muted-foreground" role="status">制度问答尚未开放。</p>
      <UiButton as-child variant="outline"><NuxtLink to="/home"><ArrowLeft aria-hidden="true" />返回首页</NuxtLink></UiButton>
    </UiCard>
  </div>
</template>
