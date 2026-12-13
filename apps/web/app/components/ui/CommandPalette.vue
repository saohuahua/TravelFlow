<script setup lang="ts">
import { ArrowRight, BookOpen, Compass, Database, FileSpreadsheet, Luggage, Search, ShieldCheck, Sparkles } from 'lucide-vue-next';
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';
import type { EmployeeAllowances, PolicyVersion } from '@travelflow/shared/policy';
import type { DemoTrip } from '@travelflow/shared/protocol';
import { money, tripDates } from '~/lib/ui';

interface CommandItem {
  id: string;
  group: string;
  title: string;
  meta: string;
  to?: string;
  action?: () => Promise<void> | void;
  icon: 'trip' | 'policy' | 'agent' | 'ask' | 'finance' | 'ai' | 'data';
}

const open = useState('command-palette-open', () => false);
const query = ref('');
const activeIndex = ref(0);
const loading = ref(false);
const trips = ref<DemoTrip[]>([]);
const policies = ref<PolicyVersion[]>([]);
const allowances = ref<EmployeeAllowances | null>(null);
const showcaseActive = useState<boolean>('showcase-active', () => false);

async function loadData() {
  if (!import.meta.client) return;
  loading.value = true;
  try {
    const [tripList, policyList, allowData, showcase] = await Promise.all([
      $fetch<DemoTrip[]>('/api/trips').catch(() => []),
      $fetch<PolicyVersion[]>('/api/policies').catch(() => []),
      $fetch<EmployeeAllowances>('/api/me/allowances').catch(() => null),
      $fetch<{ active: boolean }>('/api/demo/showcase').catch(() => ({ active: false })),
    ]);
    trips.value = tripList;
    policies.value = policyList;
    allowances.value = allowData;
    showcaseActive.value = showcase.active;
  } finally {
    loading.value = false;
  }
}

watch(open, (val) => {
  if (val) {
    query.value = '';
    activeIndex.value = 0;
    void loadData();
  }
});

async function toggleShowcase() {
  const action = showcaseActive.value ? 'reset' : 'load';
  await $fetch('/api/demo/showcase', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: { action },
  });
  showcaseActive.value = action === 'load';
  open.value = false;
  await refreshNuxtData();
}

const allItems = computed<CommandItem[]>(() => {
  const items: CommandItem[] = [
    { id: 'nav-agent', group: '业务办理', title: '打开差旅助手（变更试算与方案比对）', meta: '/agent', to: '/agent', icon: 'agent' },
    { id: 'nav-ask', group: '业务办理', title: '打开制度问答', meta: '/ask', to: '/ask', icon: 'ask' },
    { id: 'nav-matrix', group: '制度与标准', title: '差旅制度与住宿差标试算', meta: '/policies', to: '/policies', icon: 'policy' },
    {
      id: 'act-showcase',
      group: '数据预设',
      title: showcaseActive.value ? '恢复基础示例数据（仅保留 TRIP-001）' : '填充演示数据（4 条行程、3 个预算池与 2 轮评测记录）',
      meta: showcaseActive.value ? '已加载演示数据' : '写入示例业务数据',
      action: toggleShowcase,
      icon: 'data',
    },
    { id: 'role-finance', group: '切换工作台', title: '前往财务工作台（需财务账号登录）', meta: '/auth?next=/finance', to: '/auth?next=/finance', icon: 'finance' },
    { id: 'role-ai', group: '切换工作台', title: '前往 AI 运行监控台（需管理员账号）', meta: '/auth?next=/ai', to: '/auth?next=/ai', icon: 'ai' },
  ];

  for (const trip of trips.value) {
    items.push({
      id: `trip-${trip.id}`,
      group: '我的差旅',
      title: `${trip.title} · ${trip.fromCity} → ${trip.toCity}`,
      meta: `${trip.id} · ${tripDates(trip.startDate, trip.endDate)} · ${money(trip.estimatedFen)} / ${money(trip.budgetFen)}`,
      to: `/trips/${encodeURIComponent(trip.id)}`,
      icon: 'trip',
    });
  }

  for (const rule of allowances.value?.items ?? []) {
    items.push({
      id: `allow-${rule.id}`,
      group: '当前适用差标速查',
      title: `${rule.label}：${rule.limitText}`,
      meta: `${rule.basis} · ${rule.source.anchorId}`,
      to: `/policies?version=${encodeURIComponent(rule.source.versionId)}&anchor=${encodeURIComponent(rule.source.anchorId)}`,
      icon: 'policy',
    });
  }

  for (const ver of policies.value.slice(0, 12)) {
    items.push({
      id: `pol-${ver.versionId}`,
      group: '制度版本目录',
      title: `${ver.title} (${ver.versionLabel})`,
      meta: `${ver.versionId} · 生效 ${ver.effectiveFrom}`,
      to: `/policies?version=${encodeURIComponent(ver.versionId)}`,
      icon: 'policy',
    });
  }
  return items;
});

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return allItems.value.slice(0, 14);
  return allItems.value.filter(
    (item) =>
      item.title.toLowerCase().includes(q)
      || item.meta.toLowerCase().includes(q)
      || item.group.toLowerCase().includes(q),
  ).slice(0, 16);
});

watch(filtered, () => {
  activeIndex.value = 0;
});

async function runItem(item?: CommandItem) {
  if (!item) return;
  if (item.action) {
    await item.action();
    return;
  }
  if (item.to) {
    open.value = false;
    await navigateTo(item.to);
  }
}

function onKeyDown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    open.value = !open.value;
    return;
  }
  if (!open.value) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % Math.max(1, filtered.value.length);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    activeIndex.value = (activeIndex.value - 1 + Math.max(1, filtered.value.length)) % Math.max(1, filtered.value.length);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    void runItem(filtered.value[activeIndex.value]);
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown, true);
});
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="panel-overlay" />
      <DialogContent
        class="fixed top-[12%] left-1/2 z-50 w-[min(92vw,38rem)] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-card shadow-2xl outline-none"
      >
        <DialogTitle class="sr-only">快捷检索</DialogTitle>
        <DialogDescription class="sr-only">检索差旅单号、制度标准或切换工作台</DialogDescription>

        <div class="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            v-model="query"
            type="text"
            autofocus
            placeholder="搜索差旅单号、城市差标（如深圳住宿）、制度条款或工作台…"
            aria-label="搜索条目"
            class="h-8 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
          <span class="kbd-cap">ESC</span>
        </div>

        <div class="max-h-[24rem] overflow-y-auto p-1.5">
          <p v-if="loading && !filtered.length" class="px-3 py-6 text-center text-xs text-muted-foreground">正在加载索引…</p>
          <p v-else-if="!filtered.length" class="px-3 py-6 text-center text-xs text-muted-foreground">未找到匹配项</p>
          <div v-else class="space-y-0.5">
            <button
              v-for="(item, idx) in filtered"
              :key="item.id"
              type="button"
              class="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors"
              :class="idx === activeIndex ? 'bg-[var(--coral-soft)] text-foreground' : 'hover:bg-muted/60'"
              @mouseenter="activeIndex = idx"
              @click="runItem(item)"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <Luggage v-if="item.icon === 'trip'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                <BookOpen v-else-if="item.icon === 'policy'" class="size-4 shrink-0 text-[#08785D]" aria-hidden="true" />
                <Sparkles v-else-if="item.icon === 'agent'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                <Compass v-else-if="item.icon === 'ask'" class="size-4 shrink-0 text-foreground" aria-hidden="true" />
                <FileSpreadsheet v-else-if="item.icon === 'finance'" class="size-4 shrink-0 text-[#875100]" aria-hidden="true" />
                <Database v-else-if="item.icon === 'data'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                <ShieldCheck v-else class="size-4 shrink-0 text-primary" aria-hidden="true" />
                <div class="min-w-0">
                  <div class="truncate text-sm font-medium">{{ item.title }}</div>
                  <div class="truncate text-[11px] text-muted-foreground tabular-nums">{{ item.group }} · {{ item.meta }}</div>
                </div>
              </div>
              <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div class="flex items-center justify-between border-t border-border bg-muted/40 px-3.5 py-2 text-[11px] text-muted-foreground">
          <span>↑↓ 选择 · Enter 打开</span>
          <span>工作台快捷检索</span>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
