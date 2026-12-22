<script setup lang="ts">
import type { Component } from 'vue';
import {
  Activity, CalendarDays, CloudSun, Coins, Compass, Copy, FileText, LifeBuoy, ListChecks, Map, Navigation, NotebookPen, Pin, Scale, Share2, Star, TramFront, Wallet,
} from 'lucide-vue-next';
import type { ToolEntry } from '@travelflow/shared/tools';

defineProps<{ tools: ToolEntry[]; pinned: string[] }>();
const emit = defineEmits<{ open: [tool: ToolEntry]; pin: [key: string] }>();

const icons: Record<string, Component> = {
  map: Map, copy: Copy, calendar: CalendarDays, list: ListChecks, scale: Scale,
  navigation: Navigation, tram: TramFront, pin: Pin, note: NotebookPen, 'life-buoy': LifeBuoy,
  cloud: CloudSun, coins: Coins, wallet: Wallet, file: FileText, activity: Activity, share: Share2,
};
const needLabel: Record<ToolEntry['needs'], string> = { none: '', trip: '需要行程', plan: '前往草稿箱', case: '需要单据' };
</script>

<template>
  <div class="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5">
    <article v-for="tool in tools" :key="tool.key" class="relative rounded-xl border border-border bg-card transition-colors hover:border-primary/40">
      <button type="button" class="grid w-full gap-2 rounded-xl p-3 pr-9 text-left focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-ring" :aria-label="`打开工具：${tool.title}`" @click="emit('open', tool)">
        <span class="grid size-9 place-items-center rounded-lg bg-[var(--coral-soft)] text-primary">
          <component :is="icons[tool.icon] ?? Compass" class="size-4" aria-hidden="true" />
        </span>
        <span class="text-sm font-semibold leading-tight">{{ tool.title }}</span>
        <span class="text-[11px] text-muted-foreground">{{ needLabel[tool.needs] || tool.description }}</span>
      </button>
      <button type="button" class="absolute top-2 right-2 grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted"
        :aria-label="pinned.includes(tool.key) ? `取消收藏${tool.title}` : `收藏${tool.title}`" :aria-pressed="pinned.includes(tool.key)"
        @click="emit('pin', tool.key)">
        <Star class="size-4" :class="pinned.includes(tool.key) ? 'fill-primary text-primary' : ''" aria-hidden="true" />
      </button>
    </article>
  </div>
</template>
