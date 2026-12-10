<script setup lang="ts">
import { BookOpen, House, Luggage, UserRound } from 'lucide-vue-next';
import type { Identity } from '@travelflow/shared/protocol';

const route = useRoute();
const identity = useState<Identity | null>('identity', () => null);
const navigation = [
  { to: '/home', label: '首页', icon: House }, { to: '/trips', label: '差旅', icon: Luggage },
  { to: '/ask', label: '制度', icon: BookOpen }, { to: '/profile', label: '我的', icon: UserRound },
];
const active = (to: string) => route.path === to || (to === '/trips' && route.path.startsWith('/trips/'))
  || (to === '/ask' && route.path === '/policies');
</script>

<template>
  <div class="shell" :class="{ 'compact-display': identity?.compact }">
    <a href="#work-area" class="skip-link rounded-xl bg-primary px-3 py-2 text-primary-foreground">跳到主要内容</a>
    <aside class="shell-side" aria-label="工作台侧栏">
      <NuxtLink to="/home" class="flex min-h-11 items-center rounded-xl px-2" aria-label="TravelFlow 首页"><BrandMark /></NuxtLink>
      <nav class="grid gap-1.5" aria-label="主导航">
        <NuxtLink v-for="item in navigation" :key="item.to" :to="item.to" :aria-label="item.label"
          :aria-current="active(item.to) ? 'page' : undefined" class="flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium hover:bg-muted"
          :class="active(item.to) ? 'bg-[var(--coral-soft)] text-primary' : 'text-muted-foreground'">
          <component :is="item.icon" class="size-5 shrink-0" aria-hidden="true" /><span class="nav-label">{{ item.label }}</span>
        </NuxtLink>
      </nav>
      <div v-if="identity" class="mt-auto grid gap-2 border-t border-border pt-4 text-sm">
        <NuxtLink to="/profile" class="flex min-h-11 items-center gap-2.5 rounded-xl px-1" :aria-label="identity.name">
          <span class="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--coral-soft)] font-semibold text-primary">{{ identity.name[0] }}</span>
          <span class="nav-label truncate">{{ identity.name }}</span>
        </NuxtLink>
      </div>
    </aside>
    <div class="shell-main">
      <header class="shell-top">
        <NuxtLink to="/home" class="mobile-brand rounded-xl" aria-label="TravelFlow 首页"><BrandMark /></NuxtLink>
        <span v-if="identity" class="hidden text-sm font-medium text-foreground md:inline">{{ identity.organization }}</span>
        <span v-if="identity" class="hidden text-xs text-muted-foreground md:inline">{{ identity.department }} · {{ identity.level }}</span>
        <div v-if="identity" class="ml-auto flex items-center gap-2">
          <NuxtLink to="/policies" class="hidden rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:inline-flex">制度库</NuxtLink>
          <span class="rounded-lg bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">模拟业务数据</span>
        </div>
      </header>
      <main id="work-area" class="shell-content" tabindex="-1"><slot /></main>
    </div>
    <nav class="shell-bottom" aria-label="主导航">
      <NuxtLink v-for="item in navigation" :key="item.to" :to="item.to" :aria-current="active(item.to) ? 'page' : undefined"
        class="flex min-h-[3.75rem] flex-col items-center justify-center gap-1 rounded-xl text-xs font-medium"
        :class="active(item.to) ? 'text-primary' : 'text-muted-foreground'">
        <component :is="item.icon" class="size-5" aria-hidden="true" />{{ item.label }}
      </NuxtLink>
    </nav>
  </div>
</template>
