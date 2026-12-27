<script setup lang="ts">
import { ArrowRightLeft, CheckCircle2, Clock, XCircle } from 'lucide-vue-next';
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { approvalStepCapabilityLabels, type ApprovalInstanceView } from '@travelflow/shared/enterprise';
import { errorPayload, money, shortDate } from '~/lib/ui';

definePageMeta({ layout: false });
useHead({ title: '多级审批工作台' });

interface InboxData {
  pendingMine: ApprovalInstanceView[];
  requestedByMe: ApprovalInstanceView[];
  completedByMe: ApprovalInstanceView[];
  delegates: { actorId: string; name: string }[];
}

const request = useRequestFetch();
const { data, refresh } = await useAsyncData('approvals-inbox', () => request<InboxData>('/api/approvals'));
const { data: cfgAccess } = await useAsyncData('approvals-cfg-access', () =>
  request<{ canEdit: boolean }>('/api/tenant/config').catch(() => ({ canEdit: false })));
const canManage = computed(() => Boolean(cfgAccess.value?.canEdit));

const tab = ref<'pending' | 'requested' | 'completed'>('pending');
const noteMap = reactive<Record<string, string>>({});
const delegateMap = reactive<Record<string, string>>({});
const busyId = ref('');
const message = ref('');
const failure = ref('');

const activeList = computed(() => {
  if (!data.value) return [];
  if (tab.value === 'pending') return data.value.pendingMine;
  if (tab.value === 'requested') return data.value.requestedByMe;
  return data.value.completedByMe;
});

async function decide(inst: ApprovalInstanceView, decision: 'approve' | 'reject' | 'return') {
  const step = inst.steps.find((s) => s.stepOrder === inst.currentStepOrder && s.status === 'pending');
  if (!step || busyId.value) return;
  busyId.value = step.id;
  message.value = '';
  failure.value = '';
  try {
    await $fetch(`/api/approvals/${encodeURIComponent(inst.actionId)}/steps/${encodeURIComponent(step.id)}/decide`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: {
        expectedVersion: inst.version,
        payloadHash: inst.payloadHash,
        decision,
        ...(noteMap[step.id]?.trim() ? { note: noteMap[step.id]!.trim() } : {}),
      },
    });
    message.value = decision === 'approve' ? '已同意并推进至下一节点。' : decision === 'reject' ? '已拒绝该审批单。' : '已退回给申请人。';
    await refresh();
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '审批处理失败，请刷新后重试。';
  } finally {
    busyId.value = '';
  }
}

async function delegate(inst: ApprovalInstanceView) {
  const step = inst.steps.find((s) => s.stepOrder === inst.currentStepOrder && s.status === 'pending');
  const toActorId = step ? delegateMap[step.id] : '';
  if (!step || !toActorId || busyId.value) return;
  busyId.value = step.id;
  message.value = '';
  failure.value = '';
  try {
    await $fetch(`/api/approvals/${encodeURIComponent(inst.actionId)}/steps/${encodeURIComponent(step.id)}/delegate`, {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { expectedVersion: inst.version, toActorId, note: noteMap[step.id]?.trim() || '请假代理转交' },
    });
    message.value = '已转交代理审批人并写入不可变审计日志。';
    await refresh();
  } catch (cause) {
    failure.value = errorPayload(cause)?.message || '转交失败，请检查目标审批人。';
  } finally {
    busyId.value = '';
  }
}
</script>

<template>
  <div class="min-h-dvh bg-muted/40">
    <header class="sticky top-0 z-10 border-b border-border bg-card">
      <div class="mx-auto flex max-w-[68rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
        <div class="flex items-center gap-3">
          <BrandMark compact />
          <span class="text-border">/</span>
          <span class="text-sm font-medium">多级审批工作台</span>
        </div>
        <div class="flex items-center gap-2 text-xs">
          <NuxtLink to="/home" class="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">返回首页</NuxtLink>
          <template v-if="canManage">
            <NuxtLink to="/finance" class="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">财务工作台</NuxtLink>
            <NuxtLink to="/settings" class="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">企业配置</NuxtLink>
          </template>
        </div>
      </div>
    </header>

    <main class="mx-auto grid max-w-[68rem] gap-5 px-4 py-6 sm:px-8">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="text-2xl font-bold tracking-tight">审批中心</h1>
        <TabsRoot v-model="tab">
          <TabsList class="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs font-medium">
            <TabsTrigger value="pending" class="rounded-md px-3 py-1.5 text-muted-foreground data-[state=active]:bg-[var(--coral-soft)] data-[state=active]:text-primary">
              待我审批 ({{ data?.pendingMine.length ?? 0 }})
            </TabsTrigger>
            <TabsTrigger value="requested" class="rounded-md px-3 py-1.5 text-muted-foreground data-[state=active]:bg-[var(--coral-soft)] data-[state=active]:text-primary">
              我发起的 ({{ data?.requestedByMe.length ?? 0 }})
            </TabsTrigger>
            <TabsTrigger value="completed" class="rounded-md px-3 py-1.5 text-muted-foreground data-[state=active]:bg-[var(--coral-soft)] data-[state=active]:text-primary">
              已办 ({{ data?.completedByMe.length ?? 0 }})
            </TabsTrigger>
          </TabsList>
        </TabsRoot>
      </div>

      <p v-if="message" role="status" class="rounded-lg bg-[var(--success-soft)] px-4 py-2.5 text-sm text-[var(--success)]">{{ message }}</p>
      <p v-if="failure" role="alert" class="rounded-lg bg-[var(--risk-soft)] px-4 py-2.5 text-sm text-[var(--risk)]">{{ failure }}</p>

      <UiCard v-if="!activeList.length" class="p-8 text-center text-sm text-muted-foreground">
        当前分类下没有审批单据。
      </UiCard>

      <div v-else class="grid gap-3">
        <UiCard v-for="inst in activeList" :key="inst.actionId" class="grid gap-3 p-4 sm:p-5 text-sm">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="font-semibold">{{ inst.title }}</h2>
                <span v-if="inst.overBudget" class="rounded bg-[var(--risk-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--risk)]">超预算</span>
                <span class="rounded bg-muted px-2 py-0.5 text-[11px]">{{ { pending: '流转中', approved: '已通过', rejected: '已拒绝', returned: '已退回' }[inst.status] }}</span>
              </div>
              <p class="mt-0.5 text-xs text-muted-foreground tabular-nums">
                申请人：{{ inst.requesterName }} · 金额：{{ money(inst.amountFen) }} · 更新于 {{ shortDate(inst.updatedAt) }}
              </p>
            </div>
            <span class="font-mono text-xs text-muted-foreground">v{{ inst.version }}</span>
          </div>

          <ol class="flex flex-wrap items-center gap-2 text-xs">
            <li v-for="step in inst.steps" :key="step.id"
              class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1"
              :class="step.status === 'approved' ? 'border-[var(--success)]/40 bg-[var(--success-soft)] text-[var(--success)]'
                : step.status === 'pending' ? 'border-primary bg-[var(--coral-soft)] font-medium text-primary'
                  : step.status === 'rejected' || step.status === 'returned' ? 'border-[var(--risk)]/40 bg-[var(--risk-soft)] text-[var(--risk)]'
                    : 'border-border bg-muted/40 text-muted-foreground'">
              <CheckCircle2 v-if="step.status === 'approved'" class="size-3.5" aria-hidden="true" />
              <XCircle v-else-if="step.status === 'rejected' || step.status === 'returned'" class="size-3.5" aria-hidden="true" />
              <Clock v-else class="size-3.5" aria-hidden="true" />
              <span>{{ step.stepOrder }}. {{ approvalStepCapabilityLabels[step.requiredCapability] }}（{{ step.assigneeName }}）</span>
              <span v-if="step.delegatedFrom" class="text-[10px]">[转交]</span>
            </li>
          </ol>

          <div v-if="tab === 'pending'" class="grid gap-2 border-t border-border pt-3">
            <template v-for="step in inst.steps.filter(s => s.stepOrder === inst.currentStepOrder && s.status === 'pending')" :key="step.id">
              <div class="flex flex-wrap items-center gap-2">
                <UiInput v-model="noteMap[step.id]" placeholder="填写审批意见（可选）" class="min-w-0 flex-1 text-xs" />
                <UiButton size="sm" :disabled="Boolean(busyId)" @click="decide(inst, 'approve')">同意</UiButton>
                <UiButton size="sm" variant="outline" :disabled="Boolean(busyId)" @click="decide(inst, 'return')">退回</UiButton>
                <UiButton size="sm" variant="outline" class="text-[var(--risk)]" :disabled="Boolean(busyId)" @click="decide(inst, 'reject')">拒绝</UiButton>
              </div>
              <div v-if="data?.delegates.length" class="flex flex-wrap items-center gap-2 text-xs">
                <UiChoice v-model="delegateMap[step.id]" label="转交代理审批人" class="w-56"
                  :options="[{ value: '', label: '选择代理审批人' }, ...data.delegates.map(d => ({ value: d.actorId, label: d.name }))]" />
                <UiButton size="sm" variant="ghost" :disabled="Boolean(busyId) || !delegateMap[step.id]" @click="delegate(inst)">
                  <ArrowRightLeft class="size-3.5" aria-hidden="true" />转交审批
                </UiButton>
              </div>
            </template>
          </div>
        </UiCard>
      </div>
    </main>
  </div>
</template>
