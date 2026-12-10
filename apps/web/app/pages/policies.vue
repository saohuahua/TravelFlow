<script setup lang="ts">
import { ArrowLeft, BookOpen, Search } from 'lucide-vue-next';
import type { PolicyDocument, PolicyVersion } from '@travelflow/shared/policy';
import type { Identity } from '@travelflow/shared/protocol';
import { moneyChange } from '~/lib/ui';

definePageMeta({ middleware: 'employee' });
useHead({ title: '制度库' });
const route = useRoute();
const request = useRequestFetch();
const identity = useState<Identity | null>('identity');
const { data: versions, error: listError, refresh: reloadList } = await useAsyncData('policy-library', () => request<PolicyVersion[]>('/api/policies'));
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
</script>

<template>
  <div class="page-width">
    <UiButton as-child variant="ghost" class="mb-1 -ml-4"><NuxtLink to="/ask"><ArrowLeft aria-hidden="true" />制度问答</NuxtLink></UiButton>
    <div class="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-[1.75rem] font-bold tracking-tight">制度库</h1>
        <p v-if="versions?.length" class="mt-1 text-xs text-muted-foreground">
          当前账号共授权 {{ versions.length }} 份制度版本（含 {{ identity?.department }} 适用规则）
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <div class="relative">
          <Search class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <input v-model="query" type="search" placeholder="筛选制度名称…" aria-label="筛选制度名称"
            class="h-9 w-48 rounded-lg border border-border bg-background pr-3 pl-8 text-xs outline-none focus-visible:ring-1 focus-visible:ring-ring" />
        </div>
        <button type="button" class="h-9 rounded-lg border px-3 text-xs font-medium transition-colors"
          :class="onlyMine ? 'border-primary bg-[var(--coral-soft)] text-primary' : 'border-border text-muted-foreground hover:bg-muted'"
          @click="onlyMine = !onlyMine">
          仅看核心差标
        </button>
      </div>
    </div>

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
          ] as const" :key="tab.id" type="button" class="rounded-md px-2 py-1 text-xs font-medium transition-colors"
            :class="group === tab.id ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'"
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
          <p v-if="!families.length" class="px-2.5 py-3 text-xs text-muted-foreground">没有匹配的制度条款</p>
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
  </div>
</template>
