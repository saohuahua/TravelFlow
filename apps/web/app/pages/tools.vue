<script setup lang="ts">
import { ArrowUpRight, Search, X } from 'lucide-vue-next';
import type { DemoTrip } from '@travelflow/shared/protocol';
import type { InvoiceTitleConfig } from '@travelflow/shared/enterprise';
import type { MeSearchResult, ShortcutItem, ToolEntry } from '@travelflow/shared/tools';
import { emptyPlanBody } from '@travelflow/shared/plan';
import { findTool, toolGroupLabels, toolGroups, travelTools } from '~/lib/travel-tools';
import { errorPayload } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '工具中心' });

const route = useRoute();
const router = useRouter();
const request = useRequestFetch();
const { data: trips } = await useAsyncData('tools-trips', () => request<DemoTrip[]>('/api/trips'));
const { data: tenantCfg } = await useAsyncData('tools-tenant-cfg', () => request<{ config: { invoiceTitle: InvoiceTitleConfig } }>('/api/tenant/config'));
const tripList = computed(() => trips.value ?? []);
const requestedTrip = computed(() => typeof route.query.trip === 'string' ? route.query.trip : '');
const invalidTripParam = computed(() => Boolean(requestedTrip.value && !tripList.value.some((trip) => trip.id === requestedTrip.value)));
const tripId = computed(() => {
  if (requestedTrip.value) {
    return tripList.value.some((trip) => trip.id === requestedTrip.value) ? requestedTrip.value : '';
  }
  return tripList.value[0]?.id ?? '';
});
const selectedTrip = computed(() => tripList.value.find((trip) => trip.id === tripId.value));
const tripOptions = computed(() => tripList.value.map((trip) => ({ value: trip.id, label: trip.title, description: `${trip.fromCity} → ${trip.toCity} · ${trip.startDate}` })));

const toolKey = computed(() => (typeof route.query.tool === 'string' ? route.query.tool : ''));
const activeTool = computed(() => findTool(toolKey.value));

const shortcuts = ref<ShortcutItem[]>([]);
const pinnedKeys = computed(() => shortcuts.value.filter((item) => item.resourceType === 'tool' && item.pinned).map((item) => item.resourceId));
const favorites = computed(() => shortcuts.value.filter((item) => item.pinned));
const recent = computed(() => shortcuts.value.filter((item) => !item.pinned && item.lastOpenedAt).slice(0, 6));

const q = ref('');
const composing = ref(false);
const searchResults = ref<MeSearchResult[]>([]);
const searching = ref(false);
const panelMessage = ref('');
const creating = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchToken = 0;

const needle = computed(() => q.value.trim().toLowerCase());
const visibleTools = computed(() => travelTools.filter((tool) => !needle.value || `${tool.title} ${tool.description} ${tool.keywords.join(' ')} ${tool.key}`.toLowerCase().includes(needle.value)));
const sections = computed(() => toolGroups.map((group) => ({ group, label: toolGroupLabels[group], tools: visibleTools.value.filter((tool) => tool.group === group) })).filter((section) => !needle.value || section.tools.length));

async function loadShortcuts() {
  try {
    const res = await $fetch<{ items: ShortcutItem[] }>('/api/me/shortcuts');
    shortcuts.value = res.items ?? [];
  } catch { shortcuts.value = []; }
}

async function patchShortcut(action: 'pin' | 'unpin' | 'open', resourceType: 'tool' | 'trip' | 'plan', resourceId: string) {
  try {
    const res = await $fetch<{ items: ShortcutItem[] }>('/api/me/shortcuts', {
      method: 'PATCH', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { resourceType, resourceId, action },
    });
    shortcuts.value = res.items ?? [];
  } catch { /* 收藏失败不阻断主流程 */ }
}

function togglePin(key: string) {
  void patchShortcut(pinnedKeys.value.includes(key) ? 'unpin' : 'pin', 'tool', key);
}

const panelRef = useTemplateRef('panelRef');
let lastFocused: HTMLElement | null = null;

async function openTool(tool: ToolEntry) {
  panelMessage.value = '';
  if (import.meta.client && document.activeElement instanceof HTMLElement) lastFocused = document.activeElement;
  if (tool.placement === 'page') {
    if (tool.key === 'plan') {
      if (creating.value) return;
      creating.value = true;
      try {
        const plan = await $fetch<{ id: string }>('/api/plans', {
          method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
          body: { body: emptyPlanBody({ title: '新的出行规划', tags: ['规划草案'] }) },
        });
        await router.push({ path: '/profile', query: { tab: 'trips', section: 'plans', plan: plan.id } });
      } catch (cause) { panelMessage.value = errorPayload(cause)?.message || '新建规划失败，请重试'; }
      finally { creating.value = false; }
      return;
    }
    void patchShortcut('open', 'tool', tool.key);
    await router.push({ path: '/profile', query: { tab: 'trips', section: 'plans' } });
    return;
  }
  await router.replace({ path: '/tools', query: { ...route.query, tool: tool.key } });
  void patchShortcut('open', 'tool', tool.key);
}

function selectTrip(value: string | undefined) {
  const next = { ...route.query } as Record<string, string | undefined>;
  if (value) next.trip = value; else delete next.trip;
  void router.replace({ query: next });
}

function closePanel() {
  const next = { ...route.query } as Record<string, string | undefined>;
  delete next.tool;
  void router.replace({ query: next });
  nextTick(() => {
    lastFocused?.focus();
    lastFocused = null;
  });
}

watch(activeTool, async (value) => {
  if (!value || !import.meta.client) return;
  await nextTick();
  panelRef.value?.focus();
});

function scrollToGroup(group: string) {
  document.getElementById(`tools-group-${group}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function runServerSearch(value: string) {
  const token = ++searchToken;
  const text = value.trim();
  if (!text) { searchResults.value = []; searching.value = false; return; }
  searching.value = true;
  try {
    const res = await $fetch<{ results: MeSearchResult[] }>('/api/me/search', {
      method: 'POST', body: { query: text, kinds: ['trip', 'plan', 'policy', 'session'], limit: 8 },
    });
    if (token === searchToken && q.value.trim() === text) searchResults.value = res.results ?? [];
  } catch {
    if (token === searchToken) searchResults.value = [];
  } finally {
    if (token === searchToken) searching.value = false;
  }
}

watch(q, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (composing.value) return;
    void runServerSearch(value);
  }, 200);
});

function onCompositionEnd() {
  composing.value = false;
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runServerSearch(q.value), 120);
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && activeTool.value && !composing.value) {
    event.preventDefault();
    closePanel();
  }
}

onMounted(() => {
  void loadShortcuts();
  window.addEventListener('keydown', onKeyDown);
});
onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer);
  window.removeEventListener('keydown', onKeyDown);
});
</script>

<template>
  <div class="page-width">
    <header class="mb-4">
      <h1 class="text-[1.75rem] font-bold tracking-tight">工具中心</h1>
      <p class="mt-1 text-sm text-muted-foreground">行前、途中与报销的小工具都在这里；不强制通过 AI 完成。</p>
    </header>

    <div class="mb-4 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] md:items-end">
      <div class="grid gap-1 text-sm">
        <label for="tools-search" class="text-xs font-medium text-muted-foreground">搜索工具与我的记录</label>
        <div class="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-background px-3 focus-within:border-ring sm:min-h-9">
          <Search class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input id="tools-search" v-model="q" type="text" autocomplete="off"
            placeholder="例如：缺票、下一站、差标、规划…" class="w-full bg-transparent text-base outline-none placeholder:text-muted-foreground sm:text-sm"
            @compositionstart="composing = true" @compositionend="onCompositionEnd" />
          <button v-if="q" type="button" aria-label="清除搜索" class="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted" @click="q = ''"><X class="size-3.5" aria-hidden="true" /></button>
        </div>
      </div>
      <UiChoice v-if="tripList.length" label="当前行程" :model-value="tripId || undefined" :options="tripOptions" @update:model-value="selectTrip" />
      <p v-else class="text-xs text-muted-foreground">还没有正式行程，可以先规划或查差标；需要行程的工具会在选择行程后可用。</p>
    </div>

    <p v-if="invalidTripParam" class="mb-3 rounded-lg border border-[var(--risk)]/30 bg-[var(--risk-soft)] px-3 py-2 text-sm text-[var(--risk)]" role="alert">
      未找到链接指定的行程（{{ requestedTrip }}），已暂停自动归属。请在上方重新选择你的行程。
    </p>
    <p v-if="panelMessage" class="mb-3 text-sm text-[var(--risk)]" role="alert">{{ panelMessage }}</p>

    <section v-if="tenantCfg?.config.invoiceTitle" aria-label="企业开票抬头" class="mb-4">
      <TripInvoiceTitleCard :title="tenantCfg.config.invoiceTitle" compact />
    </section>

    <section v-if="favorites.length" aria-label="收藏" class="mb-4">
      <h2 class="mb-1.5 text-xs font-semibold text-muted-foreground">收藏</h2>
      <div class="flex flex-wrap gap-1.5">
        <NuxtLink v-for="item in favorites" :key="`${item.resourceType}-${item.resourceId}`" :to="item.to"
          class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium hover:border-primary/40">{{ item.title }}</NuxtLink>
      </div>
    </section>
    <section v-if="recent.length" aria-label="最近使用" class="mb-4">
      <h2 class="mb-1.5 text-xs font-semibold text-muted-foreground">最近使用</h2>
      <div class="flex flex-wrap gap-1.5">
        <NuxtLink v-for="item in recent" :key="`${item.resourceType}-${item.resourceId}`" :to="item.to"
          class="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-muted-foreground hover:text-foreground">{{ item.title }}</NuxtLink>
      </div>
    </section>

    <nav aria-label="工具分组" class="sticky top-0 z-10 mb-3 flex gap-1.5 bg-background/95 py-2 backdrop-blur">
      <button v-for="section in sections" :key="section.group" type="button"
        class="min-h-9 rounded-lg border border-border px-3 text-xs font-medium hover:bg-muted" @click="scrollToGroup(section.group)">{{ section.label }}</button>
    </nav>

    <div class="grid gap-5">
      <section v-for="section in sections" :id="`tools-group-${section.group}`" :key="section.group" class="scroll-mt-16">
        <h2 class="mb-2 text-sm font-semibold">{{ section.label }}</h2>
        <ToolsToolGrid :tools="section.tools" :pinned="pinnedKeys" @open="openTool" @pin="togglePin" />
      </section>
    </div>

    <p v-if="needle && !sections.length" class="text-sm text-muted-foreground">没有匹配的工具。可以试试「缺票」「下一站」「差标」或直接问差旅助手。</p>

    <section v-if="needle" aria-label="其他匹配" class="mt-5">
      <h2 class="mb-2 text-sm font-semibold">我的记录与制度</h2>
      <p v-if="searching" class="text-xs text-muted-foreground">正在搜索…</p>
      <p v-else-if="!searchResults.length" class="text-xs text-muted-foreground">没有匹配的行程、会话、制度或规划草稿。</p>
      <ul v-else class="grid gap-1.5">
        <li v-for="item in searchResults" :key="item.id">
          <NuxtLink :to="item.to" class="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted/50">
            <span class="min-w-0"><span class="block truncate font-medium">{{ item.title }}</span><span class="text-xs text-muted-foreground">{{ item.meta }}</span></span>
            <ArrowUpRight class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </NuxtLink>
        </li>
      </ul>
    </section>

    <div v-if="activeTool" class="fixed inset-0 z-40 flex justify-end bg-black/20" @click.self="closePanel">
      <div ref="panelRef" tabindex="-1" class="h-full w-full max-w-[min(100vw,26rem)] border-l border-border bg-card shadow-xl outline-none" role="dialog" aria-modal="true" :aria-label="activeTool.title">
        <ToolsToolPanel :tool="activeTool" :trip="selectedTrip" :trips="tripList" @close="closePanel" />
      </div>
    </div>
  </div>
</template>
