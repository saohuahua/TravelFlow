<script setup lang="ts">
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import type { PlanBody, PlanItem, PlanPromoteProjection, PlanSummary, StoredPlan } from '@travelflow/shared/plan';
import { emptyPlanBody, planDayCount, planDayDate } from '@travelflow/shared/plan';
import { errorPayload } from '~/lib/ui';

const route = useRoute();
const router = useRouter();
const { plan, body, state, error, pending, setPlan, touch, flush, save, create, saveAsCopy, reload } = usePlanEditor();

const plans = ref<PlanSummary[]>([]);
const nextCursor = ref<string | null>(null);
const trash = ref(false);
const listLoading = ref(false);
const listError = ref('');
const opening = ref(false);
const actionError = ref('');
const actionBusy = ref('');
const promotePending = ref<PlanPromoteProjection | null>(null);
const promoteMsg = ref('');

async function proposePromote() {
  if (!plan.value || actionBusy.value || plan.value.linkedTripId) return;
  if (state.value !== 'saved') await flush();
  actionBusy.value = 'promote';
  actionError.value = '';
  promoteMsg.value = '';
  try {
    promotePending.value = await $fetch<PlanPromoteProjection>(`/api/plans/${encodeURIComponent(plan.value.id)}/promote`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { expectedVersion: plan.value.version, fromCity: '上海' },
    });
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? '发起立项确认失败';
  } finally {
    actionBusy.value = '';
  }
}

async function resolvePromote(decision: 'approve' | 'reject') {
  const pendingAct = promotePending.value;
  if (!pendingAct || actionBusy.value) return;
  actionBusy.value = 'promote-resolve';
  actionError.value = '';
  try {
    const receipt = await $fetch<{ status: string; tripId?: string | null }>(`/api/actions/${encodeURIComponent(pendingAct.actionId)}/resolve`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { decision, payloadHash: pendingAct.payloadHash },
    });
    promotePending.value = null;
    if (receipt.status === 'applied' && receipt.tripId) {
      promoteMsg.value = `已立项为正式行程 ${receipt.tripId}，原规划草稿已保留为只读引用。`;
      await reload();
    } else {
      promoteMsg.value = '已取消立项确认。';
    }
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? '确认立项失败';
  } finally {
    actionBusy.value = '';
  }
}

const stateLabel: Record<typeof state.value, string> = {
  saved: '已保存', dirty: '未保存', saving: '保存中…', error: '保存失败', conflict: '有新版本', offline: '离线待重试',
};

async function loadList(reset = true) {
  listLoading.value = true;
  listError.value = '';
  try {
    const result = await $fetch<{ plans: PlanSummary[]; nextCursor: string | null }>('/api/plans', {
      query: { trash: trash.value ? '1' : undefined, cursor: reset ? undefined : nextCursor.value ?? undefined, limit: 30 },
    });
    plans.value = reset ? result.plans : [...plans.value, ...result.plans];
    nextCursor.value = result.nextCursor;
  } catch (cause) {
    listError.value = (errorPayload(cause) as { message?: string })?.message ?? '无法读取规划草稿';
  } finally {
    listLoading.value = false;
  }
}

async function openPlan(id: string) {
  if (opening.value) return;
  opening.value = true;
  actionError.value = '';
  try {
    if (plan.value && state.value !== 'saved') await flush();
    const loaded = await $fetch<StoredPlan>(`/api/plans/${id}`);
    setPlan(loaded);
    await router.replace({ path: '/profile', query: { tab: 'trips', section: 'plans', plan: id } });
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? '无法打开该规划草稿';
  } finally {
    opening.value = false;
  }
}

async function closeEditor() {
  if (state.value !== 'saved' && plan.value) await flush();
  setPlan(null);
  await router.replace({ path: '/profile', query: { tab: 'trips', section: 'plans' } });
  await loadList();
}

async function newPlan() {
  if (opening.value) return;
  opening.value = true;
  actionError.value = '';
  try {
    const created = await create(emptyPlanBody({ title: '新规划草稿', tags: ['规划草案'], checks: [
      { id: crypto.randomUUID(), label: '证件随身携带', done: false },
      { id: crypto.randomUUID(), label: '交通与住宿已确认', done: false },
    ] }));
    await router.replace({ path: '/profile', query: { tab: 'trips', section: 'plans', plan: created.id } });
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? '新建草稿失败';
  } finally {
    opening.value = false;
  }
}

async function copyPlan(row: PlanSummary) {
  if (actionBusy.value) return;
  actionBusy.value = row.id;
  actionError.value = '';
  try {
    const copied = await $fetch<StoredPlan>('/api/plans', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { copyOf: row.id, expectedVersion: row.version },
    });
    setPlan(copied);
    await router.replace({ path: '/profile', query: { tab: 'trips', section: 'plans', plan: copied.id } });
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? '复制失败';
  } finally {
    actionBusy.value = '';
  }
}

async function setTrashed(row: PlanSummary, action: 'trash' | 'restore') {
  if (actionBusy.value) return;
  actionBusy.value = row.id;
  actionError.value = '';
  try {
    await $fetch(`/api/plans/${row.id}`, {
      method: 'PATCH',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { expectedVersion: row.version, action },
    });
    await loadList();
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? (action === 'trash' ? '移入回收站失败' : '恢复失败');
  } finally {
    actionBusy.value = '';
  }
}

function switchTrash(value: boolean) {
  trash.value = value;
  void loadList();
}

const dayCount = computed(() => {
  if (!body.value) return 0;
  return Math.max(planDayCount(body.value), ...body.value.items.map(item => item.day));
});

function itemsForDay(day: number): PlanItem[] {
  if (!body.value) return [];
  return body.value.items
    .filter(item => item.day === day)
    .slice()
    .sort((a, b) => (a.startAt ?? '9999').localeCompare(b.startAt ?? '9999') || a.order - b.order);
}

function updateDay(day: number, items: PlanItem[]) {
  if (!body.value) return;
  body.value.items = [
    ...body.value.items.filter(item => item.day !== day),
    ...items.map((item, index) => ({ ...item, day, order: index })),
  ];
  touch();
}

function moveDay(payload: { id: string; toDay: number }) {
  if (!body.value) return;
  body.value.items = body.value.items.map(item => (item.id === payload.id ? { ...item, day: payload.toDay } : item));
  touch();
}

function setChecks(checks: PlanBody['checks']) {
  if (!body.value) return;
  body.value.checks = checks;
  touch();
}

function setField(change: Partial<Pick<PlanBody, 'title' | 'city' | 'startDate' | 'endDate'>>) {
  if (!body.value) return;
  Object.assign(body.value, change);
  touch();
}

function dateLabel(day: number) {
  return body.value ? planDayDate(body.value, day) : undefined;
}

async function handleSaveAsCopy() {
  if (actionBusy.value) return;
  actionBusy.value = 'copy';
  actionError.value = '';
  try {
    const copied = await saveAsCopy();
    if (copied) {
      await router.replace({ path: '/profile', query: { tab: 'trips', section: 'plans', plan: copied.id } });
      await loadList();
    }
  } catch (cause) {
    actionError.value = (errorPayload(cause) as { message?: string })?.message ?? '另存为副本失败，请重试';
  } finally {
    actionBusy.value = '';
  }
}

async function copyBodyForLeaving() {
  if (!body.value) return;
  try {
    await navigator.clipboard.writeText(JSON.stringify(body.value, null, 2));
    actionError.value = '规划内容已复制为 JSON';
  } catch {
    actionError.value = '复制失败，请手动保存';
  }
}

watch(() => route.query.plan, async (value) => {
  const id = typeof value === 'string' && value.length <= 160 ? value : '';
  if (!id) { if (plan.value) setPlan(null); return; }
  if (id === plan.value?.id) return;
  await openPlan(id);
}, { immediate: true });

onBeforeRouteLeave(async () => {
  if (!plan.value || state.value === 'saved') return true;
  const ok = await flush();
  if (ok) return true;
  return window.confirm('当前修改尚未保存，仍要离开吗？离开前可以先复制内容。');
});

onMounted(() => { void loadList(); });
</script>

<template>
  <div class="grid gap-3">
    <template v-if="!plan">
      <UiCard as="section" aria-label="规划草稿箱" class="grid gap-3 p-4">
        <header class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-semibold">规划草稿箱</h2>
          <div class="flex flex-wrap items-center gap-2">
            <TabsRoot :model-value="trash ? 'trash' : 'draft'" @update:model-value="switchTrash($event === 'trash')">
              <TabsList class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" aria-label="规划草稿分类">
                <TabsTrigger value="draft" class="rounded-md border border-transparent px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">草稿</TabsTrigger>
                <TabsTrigger value="trash" class="rounded-md border border-transparent px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">回收站</TabsTrigger>
              </TabsList>
            </TabsRoot>
            <UiButton size="sm" :disabled="opening" @click="newPlan">新建规划</UiButton>
          </div>
        </header>
        <p v-if="listError" role="alert" class="text-xs text-[var(--risk)]">{{ listError }}</p>
        <div v-if="promotePending" role="region" aria-label="确认转为正式行程" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-[var(--coral-surface)] px-3 py-2 text-xs">
          <span>将「{{ promotePending.title }}」（{{ promotePending.fromCity }} → {{ promotePending.toCity }} · {{ promotePending.startDate }} 至 {{ promotePending.endDate }}）创建为正式行程</span>
          <div class="flex gap-1.5">
            <UiButton size="sm" :disabled="Boolean(actionBusy)" @click="resolvePromote('approve')">确认立项</UiButton>
            <UiButton size="sm" variant="outline" :disabled="Boolean(actionBusy)" @click="resolvePromote('reject')">取消</UiButton>
          </div>
        </div>
        <p v-if="promoteMsg" role="status" class="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success)]">{{ promoteMsg }}</p>
        <p v-if="actionError" role="alert" class="text-xs text-[var(--risk)]">{{ actionError }}</p>
        <p v-if="listLoading && !plans.length" class="text-sm text-muted-foreground">正在读取规划草稿…</p>
        <p v-else-if="!plans.length" class="text-sm text-muted-foreground">{{ trash ? '回收站是空的。' : '还没有规划草稿。可以从对话里的规划草案保存，或新建一份。' }}</p>
        <ul class="grid gap-2">
          <li v-for="row in plans" :key="row.id" class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
            <div class="min-w-0">
              <p class="truncate text-sm font-medium">{{ row.title }}</p>
              <p class="text-xs text-muted-foreground">
                {{ [row.city, row.startDate && row.endDate ? `${row.startDate} 至 ${row.endDate}` : row.startDate ?? '日期待定'].filter(Boolean).join(' · ') }}
                · {{ row.itemCount }} 项安排 · {{ row.unfinishedChecks }} 项待准备 · 更新于 {{ row.updatedAt }}
              </p>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <template v-if="!trash">
                <UiButton size="sm" variant="outline" :disabled="Boolean(actionBusy)" @click="openPlan(row.id)">打开</UiButton>
                <UiButton size="sm" variant="ghost" :disabled="Boolean(actionBusy)" @click="copyPlan(row)">复制</UiButton>
                <UiButton size="sm" variant="ghost" :disabled="Boolean(actionBusy)" @click="setTrashed(row, 'trash')">移入回收站</UiButton>
              </template>
              <UiButton v-else size="sm" variant="ghost" :disabled="Boolean(actionBusy)" @click="setTrashed(row, 'restore')">恢复</UiButton>
            </div>
          </li>
        </ul>
        <UiButton v-if="nextCursor" size="sm" variant="ghost" class="justify-self-center" :disabled="listLoading" @click="loadList(false)">加载更早的草稿</UiButton>
      </UiCard>
    </template>

    <template v-else-if="body">
      <UiCard as="section" aria-label="规划草稿编辑" class="grid gap-3 p-4">
        <header class="flex flex-wrap items-center gap-2">
          <UiButton size="sm" variant="ghost" @click="closeEditor">← 返回列表</UiButton>
          <span class="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground">
            {{ plan.linkedTripId ? `已立项 · 只读 (${plan.linkedTripId})` : '规划草案 · 未提交' }}
          </span>
          <NuxtLink v-if="plan.linkedTripId" :to="`/trips/${encodeURIComponent(plan.linkedTripId)}`" class="text-xs font-medium text-primary hover:underline">查看正式行程 →</NuxtLink>
          <UiButton v-else size="sm" variant="outline" :disabled="Boolean(actionBusy)" @click="proposePromote">一键转立项</UiButton>
          <NuxtLink to="/ask" class="text-xs font-medium text-primary hover:underline">核对差标</NuxtLink>
          <span class="ml-auto text-xs" :class="state === 'error' || state === 'conflict' || state === 'offline' ? 'text-[var(--risk)]' : 'text-muted-foreground'" aria-live="polite">{{ stateLabel[state] }}</span>
          <UiButton size="sm" :variant="state === 'dirty' || state === 'error' || state === 'offline' ? 'default' : 'outline'" :disabled="state === 'saving' || state === 'saved' || state === 'conflict'" @click="save()">立即保存</UiButton>
        </header>
        <div v-if="state === 'conflict'" role="alert" class="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--risk)]/40 bg-[var(--risk-soft)] p-2.5 text-xs text-[var(--risk)]">
          <span class="min-w-0 flex-1">{{ error || '这份规划在其他窗口被修改。' }}</span>
          <UiButton size="sm" variant="outline" @click="reload()">重新加载最新版本</UiButton>
          <UiButton size="sm" variant="outline" :disabled="actionBusy === 'copy'" @click="handleSaveAsCopy()">另存为副本</UiButton>
          <UiButton size="sm" variant="ghost" @click="copyBodyForLeaving">复制当前内容</UiButton>
        </div>
        <div v-else-if="state === 'offline'" role="alert" class="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 p-2.5 text-xs text-foreground">
          <span class="min-w-0 flex-1">{{ error }}</span>
          <UiButton size="sm" variant="outline" @click="save()">重试保存</UiButton>
          <UiButton size="sm" variant="ghost" @click="copyBodyForLeaving">复制当前内容</UiButton>
        </div>
        <p v-else-if="error" role="alert" class="text-xs text-[var(--risk)]">{{ error }}</p>
        <div v-if="promotePending" role="region" aria-label="确认转为正式行程" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-[var(--coral-surface)] px-3 py-2 text-xs">
          <span>将「{{ promotePending.title }}」（{{ promotePending.fromCity }} → {{ promotePending.toCity }} · {{ promotePending.startDate }} 至 {{ promotePending.endDate }}）创建为正式行程</span>
          <div class="flex gap-1.5">
            <UiButton size="sm" :disabled="Boolean(actionBusy)" @click="resolvePromote('approve')">确认立项</UiButton>
            <UiButton size="sm" variant="outline" :disabled="Boolean(actionBusy)" @click="resolvePromote('reject')">取消</UiButton>
          </div>
        </div>
        <p v-if="promoteMsg" role="status" class="rounded-lg bg-[var(--success-soft)] px-3 py-2 text-xs text-[var(--success)]">{{ promoteMsg }}</p>
        <p v-if="actionError" role="alert" class="text-xs text-[var(--risk)]">{{ actionError }}</p>

        <div class="grid gap-2 sm:grid-cols-2">
          <label class="grid gap-1 text-xs text-muted-foreground">标题
            <UiInput :model-value="body.title" aria-label="规划标题" @update:model-value="value => setField({ title: String(value ?? '') })" />
          </label>
          <label class="grid gap-1 text-xs text-muted-foreground">城市
            <UiInput :model-value="body.city ?? ''" aria-label="城市" placeholder="例如：上海" @update:model-value="value => setField({ city: String(value ?? '').trim() || undefined })" />
          </label>
          <UiTravelDate label="开始日期" :model-value="body.startDate ?? ''" @update:model-value="value => setField({ startDate: value || undefined })" />
          <UiTravelDate label="结束日期" :min="body.startDate" :model-value="body.endDate ?? ''" @update:model-value="value => setField({ endDate: value || undefined })" />
        </div>
        <p v-if="body.startDate && body.endDate && body.endDate < body.startDate" role="alert" class="text-xs text-[var(--risk)]">结束日期不能早于开始日期。</p>

        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-sm font-semibold">每天安排</h3>
          <span class="text-xs text-muted-foreground">共 {{ dayCount }} 天 · 拖动或调整日期后请核对受影响的日子</span>
        </div>
        <div class="grid gap-2">
          <PlanDayEditor v-for="day in dayCount" :key="`${day}-${dateLabel(day) ?? ''}`" :day="day" :date="dateLabel(day)"
            :items="itemsForDay(day)" @update:items="items => updateDay(day, items)" @move-day="moveDay" />
        </div>

        <PlanPackingList :checks="body.checks" @update:checks="setChecks" />

        <PlanPreview :plan="plan" :dirty="state !== 'saved'" :save-pending="flush" />
      </UiCard>
    </template>
  </div>
</template>
