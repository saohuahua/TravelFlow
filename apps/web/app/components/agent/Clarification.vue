<script setup lang="ts">
import type { TripSteering } from '@travelflow/shared/trip';

defineProps<{ fields: string[]; candidates?: { id: string; title: string; toCity: string; startDate: string; endDate: string }[]; pending?: boolean; message: string; newSessionRequired?: boolean }>();
const emit = defineEmits<{ adjust: [intent: TripSteering['intent']]; selectTrip: [option: { id: string; title: string }] }>();
const date = ref('');
</script>

<template>
  <UiCard class="grid gap-3 p-4 text-sm" aria-label="补充试算条件">
    <form v-if="fields.includes('meeting_date')" class="flex flex-wrap items-end gap-2"
      @submit.prevent="date && emit('adjust', { kind: 'meeting_date', date })">
      <UiTravelDate v-model="date" label="新会议日期" :disabled="pending" required />
      <UiButton type="submit" class="min-h-11" :disabled="pending || !date">应用日期</UiButton>
    </form>
    <UiButton v-else-if="fields.includes('return_ticket')" class="min-h-11" :disabled="pending"
      @click="emit('adjust', { kind: 'return_ticket', keepOriginalTicket: false })">允许改签并试算</UiButton>
    <template v-else-if="fields.includes('trip')">
      <p>{{ message }}</p>
      <UiButton v-for="trip in candidates" :key="trip.id" variant="outline" class="h-auto min-h-11 justify-start whitespace-normal text-left"
        :disabled="pending" @click="emit('selectTrip', trip)">{{ newSessionRequired ? '在新会话继续 · ' : '' }}{{ trip.title }} · {{ trip.toCity }} · {{ trip.startDate }} 至 {{ trip.endDate }}</UiButton>
      <NuxtLink v-if="!candidates?.length" :to="{ path: '/profile', query: { tab: 'trips' } }">查看我的行程</NuxtLink>
    </template>
    <p v-else>{{ message }}</p>
  </UiCard>
</template>
