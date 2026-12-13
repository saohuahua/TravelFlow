<script setup lang="ts">
import type { DemoTrip } from '@travelflow/shared/protocol';
import type { TripSteering } from '@travelflow/shared/trip';

defineProps<{ fields: string[]; trips: DemoTrip[]; pending?: boolean; message: string }>();
const emit = defineEmits<{ adjust: [intent: TripSteering['intent']] }>();
const date = ref('');
</script>

<template>
  <UiCard class="grid gap-3 p-4 text-sm" aria-label="补充试算条件">
    <form v-if="fields.includes('meeting_date')" class="flex flex-wrap items-end gap-2"
      @submit.prevent="date && emit('adjust', { kind: 'meeting_date', date })">
      <label class="grid gap-1">新会议日期
        <input v-model="date" required type="date" class="min-h-11 rounded-lg border px-2" :disabled="pending" />
      </label>
      <UiButton type="submit" class="min-h-11" :disabled="pending || !date">应用日期</UiButton>
    </form>
    <UiButton v-else-if="fields.includes('return_ticket')" class="min-h-11" :disabled="pending"
      @click="emit('adjust', { kind: 'return_ticket', keepOriginalTicket: false })">允许改签并试算</UiButton>
    <template v-else-if="fields.includes('trip')">
      <NuxtLink v-for="trip in trips" :key="trip.id" :to="{ path: '/agent', query: { trip: trip.id } }"
        class="flex min-h-11 items-center text-primary">新建会话 · {{ trip.title }}</NuxtLink>
      <NuxtLink v-if="!trips.length" to="/trips">查看我的行程</NuxtLink>
    </template>
    <p v-else>{{ message }}</p>
  </UiCard>
</template>
