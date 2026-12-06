<script setup lang="ts">
import type { DemoTrip } from '@travelflow/shared/protocol';

definePageMeta({ middleware: 'employee' });
useHead({ title: '我的差旅' });
const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('trips', () => request<DemoTrip[]>('/api/trips'));
</script>

<template>
  <div class="page-width">
    <h1 class="mb-6 text-[1.75rem] font-bold tracking-tight">我的差旅</h1>
    <div v-if="error" role="alert" class="flex items-center gap-3 text-sm">行程暂不可用<UiButton @click="refresh()">重试</UiButton></div>
    <div v-else-if="data?.length" class="grid gap-4 md:grid-cols-2"><TripSummary v-for="trip in data" :key="trip.id" :trip="trip" detail /></div>
    <p v-else class="text-sm text-muted-foreground">暂无行程</p>
  </div>
</template>
