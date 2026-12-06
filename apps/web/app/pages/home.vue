<script setup lang="ts">
import { ArrowRight, BookOpen, CircleCheck, Sparkles } from 'lucide-vue-next';
import type { DemoTrip, Identity } from '@travelflow/shared/protocol';

definePageMeta({ middleware: 'employee' });
useHead({ title: '首页' });
const identity = useState<Identity | null>('identity');
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('employee-home', () => request<{
  trip: DemoTrip | null; todos: { id: string; label: string }[];
}>('/api/home'));
</script>

<template>
  <div class="page-width">
    <header class="mb-6 sm:mb-8">
      <h1 class="text-[1.75rem] font-bold tracking-tight">{{ identity?.name }}，欢迎回来</h1>
    </header>
    <p v-if="error" role="alert" class="mb-4 flex flex-wrap items-center gap-3 text-sm text-[var(--risk)]">
      首页数据暂不可用。 <UiButton variant="secondary" @click="refresh()">重试</UiButton>
    </p>
    <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] lg:gap-6">
      <section aria-labelledby="current-trip" class="grid gap-3">
        <h2 id="current-trip" class="text-base font-semibold">当前差旅</h2>
        <TripSummary v-if="data?.trip" :trip="data.trip" detail />
        <UiCard v-else-if="data" class="grid min-h-36 content-center justify-items-start gap-2 p-5">
          <p class="text-sm text-muted-foreground">暂无当前行程</p>
          <UiButton as-child><NuxtLink to="/agent">开始差旅规划<ArrowRight aria-hidden="true" /></NuxtLink></UiButton>
        </UiCard>
      </section>
      <section aria-labelledby="todos" class="grid gap-3">
        <h2 id="todos" class="text-base font-semibold">待办</h2>
        <UiCard v-if="data" class="grid min-h-[11.25rem] content-center p-5 sm:p-6">
          <ul v-if="data.todos.length" class="grid gap-3 text-sm"><li v-for="todo in data.todos" :key="todo.id">{{ todo.label }}</li></ul>
          <div v-else class="flex items-center gap-3 text-sm text-muted-foreground">
            <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-muted"><CircleCheck class="size-5" aria-hidden="true" /></span>
            暂无需要处理的待办
          </div>
        </UiCard>
      </section>
    </div>

    <div class="mt-6 grid gap-3 sm:mt-8 sm:grid-cols-2 sm:gap-5">
      <UiCard as-child class="group flex min-h-[6rem] items-center gap-4 border-[#f5dce2] bg-[var(--coral-soft)] p-4 transition-colors hover:border-primary sm:p-5">
        <NuxtLink :to="{ path: '/agent', query: data?.trip ? { trip: data.trip.id } : {} }">
          <span class="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Sparkles class="size-5" aria-hidden="true" /></span>
          <span class="grid gap-1"><strong>差旅助手</strong><span class="text-sm text-muted-foreground">规划行程，梳理差旅变更</span></span>
          <ArrowRight class="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />
        </NuxtLink>
      </UiCard>
      <UiCard as-child class="group flex min-h-[6rem] items-center gap-4 p-4 transition-colors hover:border-primary sm:p-5">
        <NuxtLink to="/ask">
          <span class="grid size-11 shrink-0 place-items-center rounded-xl bg-muted"><BookOpen class="size-5" aria-hidden="true" /></span>
          <span class="grid gap-1"><strong>制度问答</strong><span class="text-sm text-muted-foreground">查差旅标准和制度出处</span></span>
          <ArrowRight class="ml-auto size-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
        </NuxtLink>
      </UiCard>
    </div>
  </div>
</template>
