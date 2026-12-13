<script setup lang="ts">
import { BookOpen, Database, House, Luggage, Search, ShieldCheck, SlidersHorizontal, UserRound, WalletCards } from 'lucide-vue-next';
import type { Identity } from '@travelflow/shared/protocol';

const route = useRoute();
const identity = useState<Identity | null>('identity', () => null);
const commandOpen = useState('command-palette-open', () => false);
const showcaseActive = useState<boolean>('showcase-active', () => false);
const switchingShowcase = ref(false);
const togglingDensity = ref(false);

const navigation = [
  { to: '/home', label: '首页', icon: House },
  { to: '/trips', label: '差旅', icon: Luggage },
  { to: '/ask', label: '制度', icon: BookOpen },
  { to: '/profile', label: '我的', icon: UserRound },
];

const active = (to: string) =>
  route.path === to
  || (to === '/trips' && route.path.startsWith('/trips/'))
  || (to === '/ask' && route.path === '/policies');

const breadcrumb = computed(() => {
  if (route.path === '/home') return '工作台';
  if (route.path === '/trips') return '行程列表';
  if (route.path.startsWith('/trips/')) return `行程明细 · ${route.params.tripId}`;
  if (route.path === '/agent') return '差旅助手';
  if (route.path === '/ask') return '制度问答';
  if (route.path === '/policies') return '差旅制度';
  if (route.path === '/profile') return '个人设置';
  return '工作台';
});

if (import.meta.client) {
  watch(
    () => identity.value?.actorId,
    async (actor) => {
      if (!actor) return;
      try {
        const res = await $fetch<{ active: boolean }>('/api/demo/showcase');
        showcaseActive.value = res.active;
      } catch {
        // Ignore non-showcase tenants
      }
    },
    { immediate: true },
  );
}

async function toggleShowcase() {
  if (switchingShowcase.value) return;
  switchingShowcase.value = true;
  try {
    const action = showcaseActive.value ? 'reset' : 'load';
    const res = await $fetch<{ active: boolean }>('/api/demo/showcase', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { action },
    });
    showcaseActive.value = res.active;
    await refreshNuxtData();
  } finally {
    switchingShowcase.value = false;
  }
}

async function toggleDensity() {
  if (togglingDensity.value || !identity.value) return;
  togglingDensity.value = true;
  try {
    const next = !identity.value.compact;
    const res = await $fetch<{ compact: boolean }>('/api/me/preferences', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { compact: next },
    });
    identity.value = { ...identity.value, compact: res.compact };
  } finally {
    togglingDensity.value = false;
  }
}
</script>

<template>
  <div class="shell" :class="{ 'compact-display': identity?.compact }">
    <a href="#work-area" class="skip-link rounded-xl bg-primary px-3 py-2 text-primary-foreground">跳到主要内容</a>
    <aside class="shell-side" aria-label="工作台侧栏">
      <NuxtLink to="/home" class="flex min-h-11 items-center rounded-xl px-2" aria-label="TravelFlow 首页"><BrandMark /></NuxtLink>
      <nav class="grid gap-1.5" aria-label="主导航">
        <NuxtLink
          v-for="item in navigation"
          :key="item.to"
          :to="item.to"
          :aria-label="item.label"
          :aria-current="active(item.to) ? 'page' : undefined"
          class="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors hover:bg-muted"
          :class="active(item.to) ? 'bg-[var(--coral-soft)] text-primary' : 'text-muted-foreground'"
        >
          <component :is="item.icon" class="size-4 shrink-0" aria-hidden="true" />
          <span class="nav-label">{{ item.label }}</span>
        </NuxtLink>
      </nav>

      <div class="mt-2 hidden gap-1 border-t border-border pt-3 lg:grid">
        <span class="px-3 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">其他入口</span>
        <NuxtLink to="/policies" class="flex min-h-8 items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
          <BookOpen class="size-3.5 shrink-0" aria-hidden="true" />制度与差标试算
        </NuxtLink>
        <NuxtLink to="/auth?next=/finance" class="flex min-h-8 items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
          <WalletCards class="size-3.5 shrink-0" aria-hidden="true" />财务工作台
        </NuxtLink>
        <NuxtLink to="/auth?next=/ai" class="flex min-h-8 items-center gap-2.5 rounded-lg px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
          <ShieldCheck class="size-3.5 shrink-0" aria-hidden="true" />AI 运行监控台
        </NuxtLink>
      </div>

      <div v-if="identity" class="mt-auto grid gap-2 border-t border-border pt-4 text-sm">
        <NuxtLink to="/profile" class="flex min-h-11 items-center gap-2.5 rounded-xl px-1" :aria-label="identity.name">
          <span class="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--coral-soft)] font-semibold text-primary">{{ identity.name[0] }}</span>
          <div class="nav-label min-w-0">
            <div class="truncate text-sm font-medium leading-tight">{{ identity.name }}</div>
            <div class="truncate text-[11px] text-muted-foreground">{{ identity.department }} · {{ identity.level }}</div>
          </div>
        </NuxtLink>
      </div>
    </aside>

    <div class="shell-main">
      <header class="shell-top">
        <NuxtLink to="/home" class="mobile-brand rounded-xl" aria-label="TravelFlow 首页"><BrandMark /></NuxtLink>
        <div v-if="identity" class="hidden min-w-0 items-center gap-2 text-xs md:flex">
          <span class="font-semibold text-foreground">{{ identity.organization }}</span>
          <span class="text-muted-foreground/60">/</span>
          <span class="truncate text-muted-foreground">{{ breadcrumb }}</span>
        </div>

        <div v-if="identity" class="ml-auto flex items-center gap-2">
          <button
            type="button"
            class="hidden h-8 items-center gap-2 rounded-lg border border-border bg-muted/50 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:inline-flex"
            aria-label="打开快捷检索"
            @click="commandOpen = true"
          >
            <Search class="size-3.5" aria-hidden="true" />
            <span>快捷检索</span>
            <span class="kbd-cap">⌘K</span>
          </button>

          <button
            type="button"
            :disabled="switchingShowcase"
            class="hidden h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors lg:inline-flex"
            :class="showcaseActive ? 'border-[#08785D]/40 bg-[#08785D]/10 text-[#08785D]' : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'"
            :aria-label="showcaseActive ? '恢复基础示例数据' : '加载演示数据'"
            @click="toggleShowcase"
          >
            <Database class="size-3.5" aria-hidden="true" />
            <span>{{ showcaseActive ? '已加载演示数据' : '加载演示数据' }}</span>
          </button>

          <button
            type="button"
            :disabled="togglingDensity"
            class="hidden h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:inline-flex"
            :title="identity.compact ? '切换为标准密度' : '切换为紧凑行高'"
            @click="toggleDensity"
          >
            <SlidersHorizontal class="size-3.5" aria-hidden="true" />
            <span>{{ identity.compact ? '紧凑' : '标准' }}</span>
          </button>

          <NuxtLink to="/policies" class="hidden rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:inline-flex">制度库</NuxtLink>
          <span class="rounded-lg bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">模拟业务数据</span>
        </div>
      </header>

      <main id="work-area" class="shell-content" tabindex="-1"><slot /></main>
    </div>

    <nav class="shell-bottom" aria-label="移动导航">
      <NuxtLink
        v-for="item in navigation"
        :key="item.to"
        :to="item.to"
        :aria-current="active(item.to) ? 'page' : undefined"
        class="grid min-h-13 place-items-center gap-0.5 text-[11px] font-medium"
        :class="active(item.to) ? 'text-primary' : 'text-muted-foreground'"
      >
        <component :is="item.icon" class="size-5" aria-hidden="true" /><span>{{ item.label }}</span>
      </NuxtLink>
    </nav>

    <UiCommandPalette v-if="identity" />
  </div>
</template>
