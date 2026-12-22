<script setup lang="ts">
import { ArrowRight, BookOpen, Compass, Database, FileSpreadsheet, Luggage, NotebookPen, Search, ShieldCheck, Sparkles, Wrench } from 'lucide-vue-next';
import { DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';
import type { EmployeeAllowances, PolicyVersion } from '@travelflow/shared/policy';
import type { DemoTrip } from '@travelflow/shared/protocol';
import type { PlanSummary } from '@travelflow/shared/plan';
import { travelTools, type MeSearchResult } from '@travelflow/shared/tools';
import { money, tripDates } from '~/lib/ui';

interface CommandItem {
  id: string;
  group: string;
  title: string;
  meta: string;
  to?: string;
  action?: () => Promise<void> | void;
  icon: 'trip' | 'policy' | 'agent' | 'ask' | 'finance' | 'ai' | 'data' | 'tools' | 'plan';
}

const open = useState('command-palette-open', () => false);
const query = ref('');
const activeIndex = ref(0);
const loading = ref(false);
const composing = ref(false);
const trips = ref<DemoTrip[]>([]);
const policies = ref<PolicyVersion[]>([]);
const allowances = ref<EmployeeAllowances | null>(null);
const plans = ref<PlanSummary[]>([]);
const serverResults = ref<MeSearchResult[]>([]);
const serverSearching = ref(false);
const listContainer = useTemplateRef('listContainer');
const showcaseActive = useState<boolean>('showcase-active', () => false);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchToken = 0;

async function loadData() {
  if (!import.meta.client) return;
  loading.value = true;
  try {
    const [tripList, policyList, allowData, showcase, planList] = await Promise.all([
      $fetch<DemoTrip[]>('/api/trips').catch(() => []),
      $fetch<PolicyVersion[]>('/api/policies').catch(() => []),
      $fetch<EmployeeAllowances>('/api/me/allowances').catch(() => null),
      $fetch<{ active: boolean }>('/api/demo/showcase').catch(() => ({ active: false })),
      $fetch<{ plans: PlanSummary[] }>('/api/plans', { query: { limit: 20 } }).catch(() => ({ plans: [] })),
    ]);
    trips.value = tripList;
    policies.value = policyList;
    allowances.value = allowData;
    showcaseActive.value = showcase.active;
    plans.value = planList.plans ?? [];
  } finally {
    loading.value = false;
  }
}

async function runServerSearch(value: string) {
  const token = ++searchToken;
  const text = value.trim();
  if (!text) { serverResults.value = []; serverSearching.value = false; return; }
  serverSearching.value = true;
  try {
    const res = await $fetch<{ results: MeSearchResult[] }>('/api/me/search', {
      method: 'POST', body: { query: text, kinds: ['trip', 'session', 'policy', 'plan'], limit: 10 },
    });
    if (token === searchToken && query.value.trim() === text) serverResults.value = res.results ?? [];
  } catch {
    if (token === searchToken) serverResults.value = [];
  } finally {
    if (token === searchToken) serverSearching.value = false;
  }
}

watch(query, (value) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    if (!composing.value) void runServerSearch(value);
  }, 200);
});

watch(open, (val) => {
  if (val) {
    query.value = '';
    activeIndex.value = 0;
    serverResults.value = [];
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
    { id: 'nav-agent', group: '业务办理', title: '问差旅助手（对话、试算与行程安排）', meta: '/trips', to: '/trips', icon: 'agent' },
    { id: 'nav-tools', group: '业务办理', title: '打开工具中心（行前、途中、报销）', meta: '/tools', to: '/tools', icon: 'tools' },
    { id: 'nav-ask', group: '业务办理', title: '打开制度问答', meta: '/ask', to: '/ask', icon: 'ask' },
    { id: 'nav-my-trips', group: '我的差旅', title: '查看我的差旅行程列表', meta: '/profile?tab=trips', to: '/profile?tab=trips', icon: 'trip' },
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

  for (const tool of travelTools) {
    items.push({
      id: `tool-${tool.key}`, group: '工具中心', title: tool.title, meta: tool.description,
      to: `/tools?tool=${encodeURIComponent(tool.key)}`, icon: 'tools',
    });
  }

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

  for (const plan of plans.value) {
    items.push({
      id: `plan-${plan.id}`, group: '规划草稿', title: plan.title,
      meta: `规划草稿 · ${plan.startDate ?? '日期待定'} · v${plan.version}`,
      to: `/profile?tab=trips&section=plans&plan=${encodeURIComponent(plan.id)}`, icon: 'plan',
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
  const local = allItems.value.filter(
    (item) =>
      item.title.toLowerCase().includes(q)
      || item.meta.toLowerCase().includes(q)
      || item.group.toLowerCase().includes(q),
  );
  const extra: CommandItem[] = serverResults.value.map((result) => ({
    id: `server-${result.kind}-${result.id}`, group: '搜索结果', title: result.title, meta: result.meta, to: result.to,
    icon: result.kind === 'trip' ? 'trip' : result.kind === 'policy' ? 'policy' : result.kind === 'plan' ? 'plan' : 'ask',
  }));
  const seen = new Set(local.map((item) => item.to));
  return [...local, ...extra.filter((item) => !seen.has(item.to))].slice(0, 16);
});

watch(filtered, () => {
  activeIndex.value = 0;
});

watch(activeIndex, async () => {
  await nextTick();
  listContainer.value?.querySelector<HTMLElement>('[data-command-active="true"]')?.scrollIntoView({ block: 'nearest' });
});

const groupedFiltered = computed(() => {
  const groups: { group: string; items: { item: CommandItem; index: number }[] }[] = [];
  const byName = new Map<string, { group: string; items: { item: CommandItem; index: number }[] }>();
  filtered.value.forEach((item, index) => {
    let bucket = byName.get(item.group);
    if (!bucket) {
      bucket = { group: item.group, items: [] };
      byName.set(item.group, bucket);
      groups.push(bucket);
    }
    bucket.items.push({ item, index });
  });
  return groups;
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
    if (e.isComposing || composing.value || e.keyCode === 229) return;
    e.preventDefault();
    void runItem(filtered.value[activeIndex.value]);
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true);
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown, true);
  if (searchTimer) clearTimeout(searchTimer);
});
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="panel-overlay" />
      <DialogContent
        class="fixed top-[10%] left-1/2 z-50 w-[min(94vw,38rem)] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-card shadow-2xl outline-none"
      >
        <DialogTitle class="sr-only">快捷检索</DialogTitle>
        <DialogDescription class="sr-only">检索工具、行程、会话、制度标准、规划草稿或切换工作台</DialogDescription>

        <div class="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
          <Search class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            v-model="query"
            type="text"
            autofocus
            placeholder="搜索工具、行程、会话、制度或规划草稿…"
            aria-label="搜索条目"
            class="h-8 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            @compositionstart="composing = true" @compositionend="composing = false"
          />
          <span class="kbd-cap">ESC</span>
        </div>

        <div ref="listContainer" class="max-h-[min(60dvh,24rem)] overflow-y-auto p-1.5">
          <div v-if="loading && !filtered.length" class="grid gap-1.5 p-2" role="status" aria-label="正在加载索引">
            <div class="h-10 w-full skeleton-line" />
            <div class="h-10 w-5/6 skeleton-line" />
            <span class="sr-only">正在加载索引…</span>
          </div>
          <p v-else-if="!filtered.length" class="px-3 py-6 text-center text-xs text-muted-foreground">未找到匹配项</p>
          <div v-else class="grid gap-2">
            <div v-for="section in groupedFiltered" :key="section.group" class="space-y-0.5">
              <p class="px-3 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">{{ section.group }}</p>
              <button
                v-for="{ item, index: idx } in section.items"
                :key="item.id"
                type="button"
                :data-command-active="idx === activeIndex ? 'true' : undefined"
                class="flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors focus-visible:border-ring focus-visible:outline-none"
                :class="idx === activeIndex ? 'border-primary bg-[var(--coral-soft)] text-foreground' : 'border-transparent hover:bg-muted/60'"
                @mouseenter="activeIndex = idx"
                @click="runItem(item)"
              >
                <div class="flex min-w-0 items-center gap-2.5">
                  <Luggage v-if="item.icon === 'trip'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <BookOpen v-else-if="item.icon === 'policy'" class="size-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
                  <Sparkles v-else-if="item.icon === 'agent'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <Wrench v-else-if="item.icon === 'tools'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <NotebookPen v-else-if="item.icon === 'plan'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <Compass v-else-if="item.icon === 'ask'" class="size-4 shrink-0 text-foreground" aria-hidden="true" />
                  <FileSpreadsheet v-else-if="item.icon === 'finance'" class="size-4 shrink-0 text-[var(--pending)]" aria-hidden="true" />
                  <Database v-else-if="item.icon === 'data'" class="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <ShieldCheck v-else class="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <div class="min-w-0">
                    <div class="truncate text-sm font-medium">{{ item.title }}</div>
                    <div class="truncate text-[11px] text-muted-foreground tabular-nums">{{ item.meta }}</div>
                  </div>
                </div>
                <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </button>
            </div>
            <p v-if="serverSearching" class="px-3 py-1 text-[11px] text-muted-foreground" role="status">正在检索我的行程、会话与制度…</p>
          </div>
        </div>

        <div class="flex items-center justify-between border-t border-border bg-muted/40 px-3.5 py-2 text-[11px] text-muted-foreground">
          <span>↑↓ 选择 · Enter 打开 · Esc 关闭</span>
          <span>工作台快捷检索</span>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
