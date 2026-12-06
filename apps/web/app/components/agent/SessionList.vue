<script setup lang="ts">
import { MessageCircle, Plus } from 'lucide-vue-next';
import type { SessionSummary } from '@travelflow/shared/protocol';

defineProps<{ sessions: SessionSummary[]; selected?: string; error?: boolean }>();
defineEmits<{ choose: [session: SessionSummary]; create: []; retry: [] }>();
</script>

<template>
  <div class="grid min-w-0 gap-3">
    <UiButton variant="outline" class="justify-start" @click="$emit('create')"><Plus aria-hidden="true" />新会话</UiButton>
    <p v-if="error" class="grid justify-items-start gap-2 text-sm text-muted-foreground">会话列表暂不可用<UiButton variant="secondary" @click="$emit('retry')">重试</UiButton></p>
    <p v-else-if="!sessions.length" class="px-2 text-sm text-muted-foreground">暂无会话</p>
    <ul v-else class="grid min-w-0 gap-1">
      <li v-for="session in sessions" :key="session.id" class="min-w-0">
        <button type="button" :aria-current="selected === session.id ? 'true' : undefined" class="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left text-sm hover:bg-muted"
          :class="selected === session.id ? 'bg-[var(--coral-soft)] font-semibold text-primary' : 'text-muted-foreground'" @click="$emit('choose', session)">
          <MessageCircle class="size-4 shrink-0" aria-hidden="true" /><span class="truncate">{{ session.title }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
