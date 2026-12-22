<script setup lang="ts">
import { BookOpen, Check, ChevronsUpDown, Database, House, Luggage, Search, ShieldCheck, SlidersHorizontal, UserRound, WalletCards, Wrench } from 'lucide-vue-next';
import type { Identity } from '@travelflow/shared/protocol';
import { AvatarRoot, AvatarFallback, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui';

const route = useRoute();
const identity = useState<Identity | null>('identity', () => null);
const commandOpen = useState('command-palette-open', () => false);
const showcaseActive = useState<boolean>('showcase-active', () => false);
const demoMode = useState<boolean>('demo-mode-enabled', () => false);
const switchingShowcase = ref(false);
const togglingDensity = ref(false);
const keyboardOpen = ref(false);
const viewportHeight = ref('');

if (import.meta.client) {
  onMounted(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const syncViewport = () => {
      const focused = document.activeElement?.tagName;
      const isTextInput = focused === 'TEXTAREA' || focused === 'INPUT';
      const shrunk = window.innerHeight - vv.height > 140;
      keyboardOpen.value = Boolean(isTextInput && shrunk);
      viewportHeight.value = shrunk ? `${Math.round(vv.height)}px` : '';
    };
    vv.addEventListener('resize', syncViewport);
    window.addEventListener('focusin', syncViewport);
    window.addEventListener('focusout', syncViewport);
    onScopeDispose(() => {
      vv.removeEventListener('resize', syncViewport);
      window.removeEventListener('focusin', syncViewport);
      window.removeEventListener('focusout', syncViewport);
    });
  });
}

const navigation = [
  { to: '/home', label: '首页', icon: House },
  { to: '/trips', label: '差旅', icon: Luggage },
  { to: '/ask', label: '制度', icon: BookOpen },
  { to: '/profile', label: '我的', icon: UserRound },
];

const active = (to: string) =>
  route.path === to
  || (to === '/profile' && route.path.startsWith('/trips/'))
  || (to === '/ask' && route.path === '/policies');

const breadcrumb = computed(() => {
  if (route.path === '/home') return '工作台';
  if (route.path === '/trips') return '差旅助手';
  if (route.path.startsWith('/trips/')) return `行程明细 · ${route.params.tripId}`;
  if (route.path === '/agent') return '差旅助手';
  if (route.path === '/ask') return '制度问答';
  if (route.path === '/policies') return '差旅制度';
  if (route.path === '/profile') return '个人设置';
  if (route.path === '/tools') return '工具中心';
  return '工作台';
});

if (import.meta.client) {
  watch(
    () => identity.value?.actorId,
    async (actor) => {
      if (!actor) return;
      try {
        const mode = await $fetch<{ demoEnabled: boolean }>('/api/auth/mode');
        demoMode.value = mode.demoEnabled;
        if (mode.demoEnabled) {
          const res = await $fetch<{ active: boolean }>('/api/demo/showcase');
          showcaseActive.value = res.active;
        }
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
  <div class="shell" :class="{ 'compact-display': identity?.compact, 'keyboard-open': keyboardOpen }"
    :style="viewportHeight ? { '--vvh': viewportHeight } : undefined">
    <a href="#work-area" class="skip-link rounded-xl bg-primary px-3 py-2 text-primary-foreground">跳到主要内容</a>
    <aside data-slot="sidebar" class="shell-side" aria-label="工作台侧栏">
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
        <NuxtLink
          to="/tools"
          aria-label="工具中心"
          :aria-current="active('/tools') ? 'page' : undefined"
          class="flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors hover:bg-muted"
          :class="active('/tools') ? 'bg-[var(--coral-soft)] text-primary' : 'text-muted-foreground'"
        >
          <Wrench class="size-4 shrink-0" aria-hidden="true" />
          <span class="nav-label">工具中心</span>
        </NuxtLink>
      </nav>

      <div v-if="identity" class="mt-auto grid gap-1.5 border-t border-border pt-3 text-sm">
        <DropdownMenuRoot>
          <DropdownMenuTrigger as-child>
            <button type="button" class="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none" :aria-label="`${identity.name} 账号与偏好设置`">
              <AvatarRoot class="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--coral-soft)] font-semibold text-primary"><AvatarFallback>{{ identity.name[0] }}</AvatarFallback></AvatarRoot>
              <div class="nav-label min-w-0 flex-1">
                <div class="truncate text-sm font-medium leading-tight">{{ identity.name }}</div>
                <div class="truncate text-[11px] text-muted-foreground">{{ identity.department }} · {{ identity.level }}</div>
              </div>
              <ChevronsUpDown class="nav-label size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuPortal>
            <DropdownMenuContent side="top" align="start" :side-offset="8" class="z-[80] w-60 rounded-xl border border-border bg-popover p-1.5 text-sm shadow-lg">
              <DropdownMenuLabel class="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">界面与演示设置</DropdownMenuLabel>
              <DropdownMenuItem as-child class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 outline-none data-[highlighted]:bg-muted">
                <NuxtLink to="/profile"><UserRound class="size-3.5 text-muted-foreground" aria-hidden="true" />个人中心与差标</NuxtLink>
              </DropdownMenuItem>
              <DropdownMenuItem class="flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 outline-none data-[highlighted]:bg-muted" :disabled="togglingDensity" @select="toggleDensity">
                <span class="flex items-center gap-2"><SlidersHorizontal class="size-3.5 text-muted-foreground" aria-hidden="true" />紧凑行高</span>
                <Check v-if="identity.compact" class="size-3.5 text-primary" aria-hidden="true" />
              </DropdownMenuItem>
              <DropdownMenuItem v-if="demoMode" class="flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 outline-none data-[highlighted]:bg-muted" :disabled="switchingShowcase" @select="toggleShowcase">
                <span class="flex items-center gap-2"><Database class="size-3.5 text-muted-foreground" aria-hidden="true" />{{ showcaseActive ? '恢复基础示例数据' : '加载演示数据' }}</span>
                <Check v-if="showcaseActive" class="size-3.5 text-[var(--success)]" aria-hidden="true" />
              </DropdownMenuItem>
              <DropdownMenuSeparator class="my-1 h-px bg-border" />
              <DropdownMenuLabel class="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">跨工作台入口</DropdownMenuLabel>
              <DropdownMenuItem as-child class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 outline-none data-[highlighted]:bg-muted">
                <NuxtLink to="/policies"><BookOpen class="size-3.5 text-muted-foreground" aria-hidden="true" />制度库与差标试算</NuxtLink>
              </DropdownMenuItem>
              <DropdownMenuItem as-child class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 outline-none data-[highlighted]:bg-muted">
                <NuxtLink to="/auth?next=/finance"><WalletCards class="size-3.5 text-muted-foreground" aria-hidden="true" />财务工作台</NuxtLink>
              </DropdownMenuItem>
              <DropdownMenuItem as-child class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2.5 outline-none data-[highlighted]:bg-muted">
                <NuxtLink to="/auth?next=/ai"><ShieldCheck class="size-3.5 text-muted-foreground" aria-hidden="true" />AI 运行监控台</NuxtLink>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
      </div>
    </aside>

    <div class="shell-main">
      <header class="shell-top">
        <NuxtLink to="/home" class="mobile-brand rounded-xl" aria-label="TravelFlow 首页"><BrandMark /></NuxtLink>
        <nav v-if="identity" data-slot="breadcrumb" aria-label="当前位置" class="hidden min-w-0 text-xs md:flex">
          <ol class="flex min-w-0 items-center gap-2">
            <li class="font-semibold text-foreground"><NuxtLink to="/home">{{ identity.organization }}</NuxtLink></li>
            <li aria-hidden="true" class="text-muted-foreground/60">/</li>
            <li aria-current="page" class="truncate text-muted-foreground">{{ breadcrumb }}</li>
          </ol>
        </nav>

        <div v-if="identity" class="ml-auto flex items-center gap-1.5 sm:gap-2">
          <UiButton variant="outline" size="icon"
            type="button"
            class="size-9 rounded-lg sm:hidden"
            aria-label="打开快捷检索"
            @click="commandOpen = true"
          >
            <Search class="size-4" aria-hidden="true" />
          </UiButton>
          <UiButton variant="outline" size="sm"
            type="button"
            class="hidden h-8 items-center gap-2 rounded-lg border border-border bg-muted/50 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:inline-flex"
            aria-label="打开快捷检索"
            @click="commandOpen = true"
          >
            <Search class="size-3.5" aria-hidden="true" />
            <span>快捷检索</span>
            <kbd class="kbd-cap">Ctrl/⌘ K</kbd>
          </UiButton>

          <NuxtLink to="/policies" class="hidden rounded-lg border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground sm:inline-flex">制度库</NuxtLink>
          <span v-if="demoMode && showcaseActive" class="hidden rounded-lg border border-[var(--success)]/30 bg-[var(--success-soft)] px-2 py-1 text-[11px] font-medium text-[var(--success)] lg:inline-flex">演示数据已加载</span>
          <span v-if="demoMode" class="rounded-lg bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">模拟业务数据</span>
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
