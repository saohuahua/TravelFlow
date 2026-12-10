<script setup lang="ts">
import { MessageCircle, Plus } from 'lucide-vue-next';
import type { SessionSummary } from '@travelflow/shared/protocol';
import { runStatusLabel } from '~/lib/ui';

defineProps<{ sessions: SessionSummary[]; selected?: string; error?: boolean }>();
defineEmits<{ choose: [session: SessionSummary]; create: []; retry: [] }>();
</script>

<template>
  <div class="grid min-w-0 gap-3">
    <UiButton variant="outline" class="justify-start" @click="$emit('create')"><Plus aria-hidden="true" />新会话</UiButton>
    <p v-if="error" class="grid justify-items-start gap-2 text-sm text-muted-foreground">会话列表暂不可用<UiButton variant="secondary" @click="$emit('retry')">重试</UiButton></p>
    <p v-else-if="!sessions.length" class="px-2 text-sm text-muted-foreground">暂无会话</p>
    <ul v-else class="grid min-w-0 gap-1.5">
      <li v-for="session in sessions" :key="session.id" class="min-w-0 rounded-lg border px-2.5 py-2 transition-colors"
        :class="selected === session.id ? 'border-primary/40 bg-[var(--coral-soft)]' : 'border-transparent hover:bg-muted'">
        <button type="button" :aria-current="selected === session.id ? 'true' : undefined"
          class="flex min-h-8 w-full items-center gap-2 text-left text-sm"
          :class="selected === session.id ? 'font-semibold text-primary' : 'font-medium text-foreground'"
          @click="$emit('choose', session)">
          <MessageCircle class="size-3.5 shrink-0" aria-hidden="true" /><span class="truncate">{{ session.title }}</span>
        </button>
        <div class="mt-1 flex items-center justify-between gap-2 pl-5 text-[11px] text-muted-foreground">
          <span class="truncate font-mono">{{ session.tripId ?? (session.kind === 'policy' ? '制度' : '差旅') }}</span>
          <span class="shrink-0">{{ session.latestStatus ? `状态：${runStatusLabel(session.latestStatus)}` : '草稿' }}</span>
        </div>
      </li>
    </ul>
  </div>
</template>
