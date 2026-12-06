<script setup lang="ts">
import { ArrowLeft, Sparkles } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';

definePageMeta({ middleware: 'employee' });
useHead({ title: '行程详情' });
const route = useRoute();
const request = useRequestFetch();
const { data, error } = await useAsyncData(() => `trip-${route.params.tripId}`, () => request<DemoTrip>(`/api/trips/${encodeURIComponent(String(route.params.tripId))}`));
</script>

<template>
  <div class="page-width">
    <UiButton as-child variant="ghost" class="mb-2 -ml-4"><NuxtLink to="/trips"><ArrowLeft aria-hidden="true" />我的差旅</NuxtLink></UiButton>
    <h1 class="mb-5 text-[1.75rem] font-bold tracking-tight">行程详情</h1>
    <p v-if="error" role="alert" class="text-sm">行程不存在或当前账号无法查看。</p>
    <div v-else-if="data" class="grid max-w-[42rem] gap-4">
      <TripSummary :trip="data" />
      <UiButton as-child class="justify-self-start"><NuxtLink :to="{ path: '/agent', query: { trip: data.id } }"><Sparkles aria-hidden="true" />用差旅助手处理</NuxtLink></UiButton>
    </div>
  </div>
</template>
