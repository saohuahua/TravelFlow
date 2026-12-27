<script setup lang="ts">
import { stayLabel } from '@travelflow/shared/assistant';
import { ArrowLeft, BookOpen, Calculator, Grid3x3, Library, Search, ShieldAlert, ShieldCheck } from 'lucide-vue-next';
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import type { EmployeeAllowances, PolicyDocument, PolicyMatrixCell, PolicyMatrixRow, PolicyMatrixView, PolicySimulationResult, PolicyVersion } from '@travelflow/shared/policy';
import type { Identity } from '@travelflow/shared/protocol';
import { money, moneyChange } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '制度库' });
const route = useRoute();
const request = useRequestFetch();
const identity = useState<Identity | null>('identity');

type StudioTab = 'matrix' | 'documents' | 'knowledge';
const studioTab = ref<StudioTab>('matrix');
watch(() => [route.query.tab, route.query.version, route.query.anchor], ([tab, ver, anc]) => {
  if (tab === 'knowledge' || tab === 'references') studioTab.value = 'knowledge';
  else if (ver || anc || tab === 'documents') studioTab.value = 'documents';
  else studioTab.value = 'matrix';
}, { immediate: true });

function openStudioTab(tab: StudioTab) {
  if (tab === studioTab.value) return;
  if (tab === 'knowledge' || studioTab.value === 'knowledge') {
    return navigateTo({ path: '/policies', query: tab === 'matrix' ? {} : { tab } });
  }
  studioTab.value = tab;
}

const { data: versions, error: listError, refresh: reloadList } = await useAsyncData('policy-library', () => request<PolicyVersion[]>('/api/policies'));
const { data: matrixView } = await useAsyncData('policy-matrix', () => request<PolicyMatrixView>('/api/policies/matrix'));
const { data: myAllowances } = await useAsyncData('policy-my-allowances', () => request<EmployeeAllowances>('/api/me/allowances'));

const chosen = computed(() => typeof route.query.version === 'string' ? route.query.version
  : versions.value?.find(({ versionId }) => versionId === 'hotel-v3')?.versionId ?? versions.value?.[0]?.versionId);
const anchor = computed(() => typeof route.query.anchor === 'string' ? route.query.anchor : undefined);
const { data: document, error: readError, status, refresh: reloadDocument } = await useAsyncData(
  () => `policy-document-${chosen.value ?? 'empty'}`, async () => chosen.value
    ? request<PolicyDocument>(`/api/policies/${encodeURIComponent(chosen.value)}`) : null,
);

const familyVersions = computed(() => versions.value?.filter(({ familyId }) => familyId === document.value?.familyId) ?? []);
const previousVersion = computed(() => {
  const list = versions.value?.filter(({ familyId }) => familyId === versions.value?.find(({ versionId }) => versionId === chosen.value)?.familyId) ?? [];
  if (list.length < 2 || !chosen.value) return null;
  const currentIdx = list.findIndex(({ versionId }) => versionId === chosen.value);
  return currentIdx >= 0 && currentIdx + 1 < list.length ? list[currentIdx + 1]! : list[0]?.versionId === chosen.value ? list[1] : null;
});
const { data: comparisonDoc } = await useAsyncData(
  () => `policy-compare-${chosen.value ?? 'none'}-${previousVersion.value?.versionId ?? 'none'}`,
  async () => previousVersion.value && previousVersion.value.versionId !== chosen.value
    ? request<PolicyDocument>(`/api/policies/${encodeURIComponent(previousVersion.value.versionId)}`) : null,
);
const diffNotes = computed(() => {
  const current = document.value;
  const baseline = comparisonDoc.value;
  if (!current || !baseline) return [];
  const baseCells = new Map(baseline.sections.filter(({ cell }) => cell).map(({ cell }) => [`${cell!.levelLabel}:${cell!.cityLabel}`, cell!.amountFen]));
  const notes: string[] = [];
  for (const section of current.sections) {
    if (!section.cell) continue;
    const key = `${section.cell.levelLabel}:${section.cell.cityLabel}`;
    const prev = baseCells.get(key);
    if (prev !== undefined && prev !== section.cell.amountFen) {
      notes.push(`${section.cell.levelLabel} ${section.cell.cityLabel}：¥${prev / 100} → ¥${section.cell.amountFen / 100} (${moneyChange(section.cell.amountFen - prev)})`);
    }
  }
  return notes;
});

const query = ref('');
const group = ref<'all' | 'lodging' | 'transport' | 'allowance' | 'process'>('all');
const onlyMine = ref(false);
const showDiff = ref(true);
const selectedCell = ref<PolicyMatrixCell | null>(null);

const categoryOf = (familyId: string): 'lodging' | 'transport' | 'allowance' | 'process' => {
  if (familyId.startsWith('hotel') || familyId === 'lodging') return 'lodging';
  if (familyId === 'flight' || familyId === 'rail' || familyId === 'taxi') return 'transport';
  if (familyId === 'meal' || familyId === 'entertainment') return 'allowance';
  return 'process';
};

const families = computed(() => {
  const byId = new Map<string, PolicyVersion>();
  for (const item of versions.value ?? []) if (!byId.has(item.familyId)) byId.set(item.familyId, item);
  const keyword = query.value.trim().toLowerCase();
  return [...byId.values()].filter((item) => {
    if (group.value !== 'all' && categoryOf(item.familyId) !== group.value) return false;
    if (onlyMine.value && !item.departmentScoped && !['hotel', 'flight', 'rail', 'taxi', 'meal', 'entertainment', 'invoice', 'filing'].includes(item.familyId)) return false;
    if (keyword && !item.title.toLowerCase().includes(keyword) && !item.familyId.toLowerCase().includes(keyword)) return false;
    return true;
  });
});

// Interactive Rule Simulator state
const simForm = reactive({
  category: 'hotel' as 'hotel' | 'flight' | 'rail' | 'taxi' | 'meal',
  subcategory: 'meal',
  cityTier: 1 as 1 | 2,
  level: identity.value?.level || 'P5',
  serviceDate: '2026-12-01',
  checkOut: '2026-12-03',
  amountYuan: 1080,
});
const simResult = shallowRef<PolicySimulationResult | null>(null);
const simError = ref('');
const simLoading = ref(false);

async function runSimulation() {
  simLoading.value = true;
  simError.value = '';
  try {
    simResult.value = await $fetch<PolicySimulationResult>('/api/policies/simulate', {
      method: 'POST',
      body: {
        category: simForm.category,
        ...(simForm.category === 'meal' ? { subcategory: simForm.subcategory } : {}),
        ...(simForm.category === 'hotel' ? { cityTier: simForm.cityTier, checkOut: simForm.checkOut } : {}),
        level: simForm.level,
        serviceDate: simForm.serviceDate,
        amountFen: Math.max(0, Math.round(simForm.amountYuan * 100)),
      },
    });
  } catch (cause) {
    const err = cause as { data?: { message?: string } };
    simError.value = err?.data?.message ?? '试算失败，请核对日期参数';
  } finally {
    simLoading.value = false;
  }
}

function selectMatrixCell(cell: PolicyMatrixCell, row: PolicyMatrixRow) {
  selectedCell.value = cell;
  simForm.category = row.category;
  simForm.level = cell.levelGroup.split('–')[0] || 'P5';
  if (cell.cityTier) simForm.cityTier = cell.cityTier;
  if (row.id === 'entertainment-app') simForm.subcategory = 'entertainment';
  else if (row.id === 'meal-cap') simForm.subcategory = 'meal';
  if (cell.v3Fen !== null) {
    simForm.amountYuan = row.category === 'hotel' ? Math.round((cell.v3Fen * 2) / 100) + 40 : Math.round(cell.v3Fen / 100);
  }
  void runSimulation();
}

function applyPreset(preset: 'cross_year' | 'tier2_special' | 'entertainment') {
  if (preset === 'cross_year') {
    simForm.category = 'hotel';
    simForm.cityTier = 1;
    simForm.level = 'P5';
    simForm.serviceDate = '2025-12-31';
    simForm.checkOut = '2026-01-02';
    simForm.amountYuan = 980;
  } else if (preset === 'tier2_special') {
    simForm.category = 'hotel';
    simForm.cityTier = 2;
    simForm.level = 'P5';
    simForm.serviceDate = '2026-12-01';
    simForm.checkOut = '2026-12-03';
    simForm.amountYuan = 880;
  } else {
    simForm.category = 'meal';
    simForm.subcategory = 'entertainment';
    simForm.level = 'P5';
    simForm.serviceDate = '2026-12-01';
    simForm.amountYuan = 600;
  }
  void runSimulation();
}

async function jumpToAnchor(versionId: string, anchorId: string) {
  studioTab.value = 'documents';
  await navigateTo({ path: '/policies', query: { version: versionId, anchor: anchorId } });
}

if (import.meta.client) {
  onMounted(() => watch(studioTab, (tab) => {
    if (tab === 'matrix' && !simResult.value && !simLoading.value) void runSimulation();
  }, { immediate: true }));
}
</script>

<template>
  <div class="page-width">
    <UiButton as-child variant="ghost" class="mb-1 -ml-4"><NuxtLink to="/ask"><ArrowLeft aria-hidden="true" />制度问答</NuxtLink></UiButton>
    <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <span class="micro-label">差旅制度</span>
        <h1 class="mt-0.5 text-[1.625rem] font-bold tracking-tight">制度库</h1>
        <p v-if="versions?.length" class="mt-1 text-xs text-muted-foreground">
          {{ identity?.department }} · {{ identity?.level }} 适用标准与制度原文
        </p>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <TabsRoot :model-value="studioTab" @update:model-value="openStudioTab($event as StudioTab)">
          <TabsList class="inline-flex max-w-full flex-wrap rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" aria-label="制度工作台视图">
            <TabsTrigger value="matrix"
              class="flex items-center gap-1.5 rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
              <Grid3x3 class="size-3.5" aria-hidden="true" />标准矩阵与试算
            </TabsTrigger>
            <TabsTrigger value="documents"
              class="flex items-center gap-1.5 rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
              <BookOpen class="size-3.5" aria-hidden="true" />制度正文与版本变更
            </TabsTrigger>
            <TabsTrigger value="knowledge"
              class="flex items-center gap-1.5 rounded-md border border-transparent px-3 py-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
              <Library class="size-3.5" aria-hidden="true" />知识文档
            </TabsTrigger>
          </TabsList>
        </TabsRoot>

        <div v-if="studioTab === 'documents'" class="relative w-full sm:w-auto">
          <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <UiInput v-model="query" type="search" placeholder="筛选制度名称…" aria-label="筛选制度名称"
            class="h-9 w-full rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none focus:border-ring sm:w-44" />
        </div>
        <button v-if="studioTab === 'documents'" type="button" class="h-9 rounded-lg border px-3 text-xs font-medium transition-colors"
          :class="onlyMine ? 'border-primary bg-[var(--coral-soft)] text-primary' : 'border-border text-muted-foreground hover:bg-muted'"
          @click="onlyMine = !onlyMine">
          仅看核心差标
        </button>
      </div>
    </div>

    <!-- Mode 1: Policy Matrix + Live Rule Simulator -->
    <div v-if="studioTab === 'matrix'" class="grid min-w-0 gap-5">
      <!-- Mobile-first personal allowances summary (zero horizontal scroll, no internal anchor ids) -->
      <section v-if="myAllowances?.items.length" aria-label="本人适用差标" class="overflow-hidden rounded-xl border border-border bg-card sm:hidden">
        <div class="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2.5">
          <h2 class="text-sm font-semibold text-foreground">我的适用差标</h2>
          <span class="text-xs text-muted-foreground">{{ myAllowances.level }} · {{ myAllowances.department }}</span>
        </div>
        <ul class="divide-y divide-border text-sm">
          <li v-for="item in myAllowances.items" :key="item.id" class="flex items-center justify-between gap-3 px-4 py-3">
            <div class="min-w-0">
              <p class="font-medium text-foreground">{{ item.label }}</p>
              <p class="truncate text-xs text-muted-foreground">{{ item.basis }}</p>
            </div>
            <button type="button" class="shrink-0 font-semibold text-primary tabular-nums"
              @click="jumpToAnchor(item.source.versionId, item.source.anchorId)">
              {{ item.limitText }}
            </button>
          </li>
        </ul>
      </section>

      <section aria-label="住宿与费用标准矩阵" class="min-w-0 space-y-3">
        <div class="hidden sm:flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-foreground">住宿与费用标准矩阵</h2>
          </div>
          <div class="flex items-center gap-2 text-xs">
            <label class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5">
              <input v-model="showDiff" type="checkbox" class="accent-primary" />
              <span>显示 V2 → V3 限额变化</span>
            </label>
            <button
              v-if="selectedCell"
              type="button"
              class="rounded-lg border border-primary/40 bg-[var(--coral-soft)] px-2.5 py-1.5 font-medium text-primary hover:border-primary"
              @click="jumpToAnchor(selectedCell.versionId, selectedCell.anchorId)"
            >
              查看对应条款 →
            </button>
          </div>
        </div>
        <div class="hidden sm:block">
          <VizRuleHeatmap
            v-if="matrixView"
            :rows="matrixView.rows"
            :show-diff="showDiff"
            :selected-cell-id="selectedCell?.id"
            @select="selectMatrixCell"
          />
        </div>
        <details v-if="matrixView" class="rounded-xl border border-border bg-card sm:hidden">
          <summary class="cursor-pointer px-4 py-3 text-sm font-medium text-foreground">查看全部职级差标矩阵</summary>
          <div class="border-t border-border p-2">
            <VizRuleHeatmap
              :rows="matrixView.rows"
              :show-diff="showDiff"
              :selected-cell-id="selectedCell?.id"
              @select="selectMatrixCell"
            />
          </div>
        </details>
      </section>

      <!-- Live What-If Rule Simulator -->
      <section aria-label="差标合规试算" class="grid min-w-0 gap-4 overflow-hidden rounded-xl border border-border bg-card p-5 lg:grid-cols-[1.25fr_1fr]">
        <div class="min-w-0 space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <Calculator class="size-4 text-primary" aria-hidden="true" />
              <h2 class="text-sm font-semibold">差标合规试算</h2>
            </div>
            <div class="flex flex-wrap gap-1.5 text-[11px]">
              <button type="button" class="rounded border border-border px-2 py-1 hover:bg-muted" @click="applyPreset('cross_year')">跨年切分 (12-31→01-02)</button>
              <button type="button" class="rounded border border-border px-2 py-1 hover:bg-muted" @click="applyPreset('tier2_special')">二线特则 (¥420)</button>
              <button type="button" class="rounded border border-border px-2 py-1 hover:bg-muted" @click="applyPreset('entertainment')">商务招待检视</button>
            </div>
          </div>

          <div class="grid min-w-0 grid-cols-1 gap-3 text-xs sm:grid-cols-2 md:grid-cols-3">
            <UiChoice v-model="simForm.category" label="费用类目" :options="[{ value: 'hotel', label: '酒店住宿' }, { value: 'meal', label: '餐补 / 招待' },
              { value: 'taxi', label: '市内打车' }, { value: 'flight', label: '民航客机' }, { value: 'rail', label: '高铁动车' }]" />
            <UiChoice v-if="simForm.category === 'hotel'" v-model="simForm.cityTier" label="城市等级"
              :options="[{ value: 1, label: '一线城市' }, { value: 2, label: '二线城市' }]" />
            <UiChoice v-else-if="simForm.category === 'meal'" v-model="simForm.subcategory" label="子类目"
              :options="[{ value: 'meal', label: '日常餐补' }, { value: 'entertainment', label: '商务招待' }]" />
            <UiChoice v-model="simForm.level" label="员工职级" :options="[{ value: 'P3', label: 'P3–P4' }, { value: 'P5', label: 'P5–P6' }, { value: 'P7', label: 'P7–P8' }]" />
            <UiTravelDate v-model="simForm.serviceDate" :label="simForm.category === 'hotel' ? '入住日期' : '发生日期'" />
            <UiTravelDate v-if="simForm.category === 'hotel'" v-model="simForm.checkOut" :min="simForm.serviceDate" label="离店日期" />
            <label class="grid min-w-0 gap-1">
              <span class="font-medium text-muted-foreground">申报总额 (元)</span>
              <input v-model.number="simForm.amountYuan" type="number" min="0" step="10" class="min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 text-sm tabular-nums outline-none focus:border-ring sm:min-h-9" />
            </label>
          </div>

          <div class="flex items-center gap-3">
            <UiButton :disabled="simLoading" @click="runSimulation">{{ simLoading ? '规则求解中…' : '运行规则试算' }}</UiButton>
            <span v-if="simError" role="alert" class="text-xs text-[var(--risk)]">{{ simError }}</span>
          </div>
        </div>

        <div class="flex min-w-0 flex-col justify-between rounded-xl border border-border bg-muted/35 p-4 text-xs">
          <template v-if="simResult">
            <div class="space-y-3">
              <div class="flex items-center justify-between gap-2">
                <span
                  class="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-semibold"
                  :class="simResult.status === 'exceeds_limit' || simResult.status === 'conflicted'
                    ? 'bg-[var(--risk)]/10 text-[var(--risk)]'
                    : !['allowed', 'within_limit'].includes(simResult.status)
                      ? 'bg-[#875100]/10 text-[#875100]'
                      : 'bg-[#08785D]/10 text-[#08785D]'"
                >
                  <ShieldAlert v-if="simResult.status === 'exceeds_limit'" class="size-3.5" aria-hidden="true" />
                  <ShieldCheck v-else-if="['allowed','within_limit'].includes(simResult.status)" class="size-3.5" aria-hidden="true" />
                  {{ simResult.status === 'exceeds_limit' ? `超出限额 ${money(simResult.excessFen)}` : simResult.status === 'requires_approval' ? '须财务审批' : simResult.status === 'allowed' ? '符合制度标准' : stayLabel(simResult.status) }}
                </span>
                <span v-if="simResult.totalCapFen !== null" class="font-mono text-muted-foreground tabular-nums">
                  核定总限额 {{ money(simResult.totalCapFen) }}
                </span>
              </div>

              <p class="leading-relaxed text-foreground">{{ simResult.explanation }}</p>

              <!-- Night-by-night version split visualization -->
              <div v-if="simResult.nights?.length" class="space-y-1.5 border-t border-border pt-2.5">
                <span class="micro-label">逐晚版本切分明细</span>
                <div class="grid gap-1">
                  <div v-for="n in simResult.nights" :key="n.date" class="flex items-center justify-between rounded bg-card px-2.5 py-1.5 tabular-nums">
                    <span class="font-mono">{{ n.date }}</span>
                    <span class="text-muted-foreground">{{ n.versionId ?? '无版本' }}</span>
                    <span class="font-semibold">{{ n.capFen !== null ? `${money(n.capFen)}/晚` : '—' }}</span>
                  </div>
                </div>
              </div>
            </div>

            <div v-if="simResult.sources.length" class="mt-3 flex flex-wrap gap-1.5 border-t border-border pt-3">
              <button
                v-for="src in simResult.sources"
                :key="`${src.versionId}-${src.anchorId}-${src.applicableOn}`"
                type="button"
                class="max-w-full break-all rounded-md border border-border bg-card px-2 py-1 text-left font-mono text-[11px] hover:border-primary hover:text-primary"
                @click="jumpToAnchor(src.versionId, src.anchorId)"
              >
                {{ src.title }} {{ src.versionLabel }} · {{ src.anchorId }} →
              </button>
            </div>
          </template>
          <p v-else class="text-muted-foreground">选择参数后点击「运行规则试算」查看确定性计算路径。</p>
        </div>
      </section>
    </div>

    <PolicyKnowledgeLibrary v-else-if="studioTab === 'knowledge'" />

    <!-- Mode 2: Full Document Tree + Version Diff (preserves all existing policy.spec.mjs selectors) -->
    <template v-else>
      <div v-if="listError" class="flex flex-wrap items-center gap-3 text-sm" role="alert">制度列表暂不可用<UiButton variant="outline" @click="reloadList()">重试</UiButton></div>
      <p v-else-if="!versions?.length && !chosen" class="text-sm text-muted-foreground">当前账号暂无可查看的制度。</p>
      <div v-else class="grid items-start gap-4 lg:grid-cols-[16.5rem_minmax(0,1fr)]">
        <UiCard class="min-w-0 overflow-hidden">
          <div class="flex flex-wrap gap-1 border-b border-border bg-muted/40 p-2" role="group" aria-label="制度类目筛选">
            <button v-for="tab in [
              { id: 'all', label: '全部' },
              { id: 'lodging', label: '住宿' },
              { id: 'transport', label: '交通' },
              { id: 'allowance', label: '补贴' },
              { id: 'process', label: '流程' },
            ] as const" :key="tab.id" type="button" class="rounded-md border px-2 py-1 text-xs font-medium transition-colors focus-visible:border-ring focus-visible:outline-none"
              :class="group === tab.id ? 'border-border bg-background text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'"
              @click="group = tab.id">{{ tab.label }}</button>
          </div>
          <nav aria-label="制度目录" class="flex gap-1 overflow-x-auto p-2 lg:grid lg:max-h-[42rem] lg:overflow-y-auto">
            <NuxtLink v-for="item in families" :key="item.familyId" :to="{ query: { version: item.versionId } }"
              :aria-current="item.familyId === document?.familyId ? 'page' : undefined"
              class="inline-flex min-h-10 shrink-0 items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm hover:bg-muted"
              :class="item.familyId === document?.familyId ? 'bg-[var(--coral-soft)] text-primary font-semibold' : 'text-muted-foreground'">
              <span class="flex min-w-0 items-center gap-2">
                <BookOpen class="size-3.5 shrink-0" aria-hidden="true" />
                <span class="truncate">{{ item.title }}</span>
              </span>
              <span v-if="item.departmentScoped" class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground">特则</span>
            </NuxtLink>
            <div v-if="!families.length" class="flex flex-wrap items-center gap-2 px-2.5 py-3 text-xs text-muted-foreground">
              <span>没有匹配的制度条款</span>
              <UiButton size="sm" variant="outline" @click="query = ''; group = 'all'; onlyMine = false">重置筛选</UiButton>
            </div>
          </nav>
        </UiCard>

        <UiCard class="min-w-0 p-4 sm:p-6">
          <div v-if="readError" class="grid justify-items-start gap-3 text-sm" role="alert">
            <p>找不到这个制度版本，或当前账号没有查看权限。</p><UiButton variant="outline" @click="reloadDocument()">重新加载</UiButton>
          </div>
          <p v-else-if="status === 'pending'" class="text-sm text-muted-foreground" role="status">正在加载制度…</p>
          <template v-else-if="document">
            <nav v-if="familyVersions.length > 1" aria-label="制度版本" class="mb-4 flex flex-wrap items-center gap-2">
              <UiButton v-for="item in familyVersions" :key="item.versionId" as-child :variant="item.versionId === document.versionId ? 'default' : 'outline'">
                <NuxtLink :to="{ query: { version: item.versionId } }" :aria-current="item.versionId === document.versionId ? 'page' : undefined">{{ item.versionLabel }}</NuxtLink>
              </UiButton>
            </nav>
            <div v-if="diffNotes.length" class="mb-4 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-xs">
              <p class="font-semibold text-foreground">与 {{ comparisonDoc?.versionLabel }} 差异对比</p>
              <ul class="mt-1 grid gap-0.5 text-muted-foreground tabular-nums">
                <li v-for="note in diffNotes" :key="note">{{ note }}</li>
              </ul>
            </div>
            <PolicyDocument :document="document" :anchor="anchor" :highlight-level="identity?.level" show-markdown />
          </template>
        </UiCard>
      </div>
    </template>
  </div>
</template>
