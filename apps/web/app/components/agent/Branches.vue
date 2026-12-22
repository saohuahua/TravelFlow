<script setup lang="ts">
import type { SessionDetail } from '@travelflow/shared/protocol';
import { GitBranch } from 'lucide-vue-next';
import { money } from '~/lib/ui';

const props = defineProps<{ session: SessionDetail }>();
const emit = defineEmits<{ choose: [branchId: string]; created: [branchId: string, runId: string] }>();
const open = ref(false);
const busy = ref(false);
const error = ref('');
const checkpoint = ref('');
const compared = ref('');
const other = shallowRef<SessionDetail | null>(null);
const branches = computed(() => props.session.branches ?? []);
const choices = computed(() => props.session.checkpoints ?? []);
const label = (id: string) => {
  const index = branches.value.findIndex(({ branchId }) => branchId === id);
  if (index === 0) return '方案 1（当前待审）';
  if (index === 1) return '假设方案 2';
  return `历史备选方案 ${index + 1}`;
};
const treeRows = computed(() => {
  const byParent = new Map<string | null, typeof branches.value>();
  for (const branch of branches.value) {
    const list = byParent.get(branch.parentBranchId ?? null) ?? [];
    list.push(branch);
    byParent.set(branch.parentBranchId ?? null, list);
  }
  const rows: { branch: typeof branches.value[number]; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const branch of byParent.get(parentId) ?? []) {
      rows.push({ branch, depth });
      walk(branch.branchId, depth + 1);
    }
  };
  walk(null, 0);
  return rows.length === branches.value.length ? rows : branches.value.map((branch) => ({ branch, depth: branch.parentBranchId ? 1 : 0 }));
});

watch(choices, (list) => {
  if (!list.some(({ nodeId }) => nodeId === checkpoint.value)) checkpoint.value = list[0]?.nodeId ?? '';
}, { immediate: true });
watch(compared, async (branch, _, onCleanup) => {
  other.value = null;
  if (!branch) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    other.value = await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(props.session.id)}`, { query: { branch }, signal: controller.signal });
  } catch {
    if (!controller.signal.aborted) error.value = '暂时无法读取对比分支。';
  }
});
const totals = (detail: SessionDetail) => {
  const latest = detail.travelHistory?.findLast(({ runId }) => runId === detail.latestRunId);
  const block = latest?.blocks.find(({ kind }) => kind === 'scenario_compare');
  return block?.kind === 'scenario_compare' ? block.data.scenarios : [];
};

async function fork() {
  if (!checkpoint.value || busy.value) return;
  busy.value = true;
  error.value = '';
  try {
    const result = await $fetch<{ branchId: string; latestRunId: string }>(`/api/sessions/${encodeURIComponent(props.session.id)}/branches`, {
      method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { sourceBranchId: props.session.branchId, forkNodeId: checkpoint.value, expectedHeadId: props.session.headId },
    });
    open.value = false;
    emit('created', result.branchId, result.latestRunId);
  } catch { error.value = '分支未创建，请刷新会话后重试。'; }
  finally { busy.value = false; }
}
</script>

<template>
  <UiAdaptivePanel v-model:open="open" title="会话分支" description="切换分支，或从已完成的检查点创建分支">
    <template #trigger>
      <UiButton type="button" :size="branches.length > 1 || session.branchId !== branches[0]?.branchId ? 'sm' : 'icon'" variant="ghost" aria-label="打开会话分支" class="gap-1.5">
        <GitBranch class="size-4" aria-hidden="true" />
        <span v-if="branches.length > 1 || session.branchId !== branches[0]?.branchId" class="hidden text-xs font-medium sm:inline">
          {{ label(session.branchId) }} · {{ branches.length }}
        </span>
      </UiButton>
    </template>
    <div class="grid gap-5 p-4 text-sm">
      <ul class="grid gap-1.5" aria-label="分支列表">
        <li v-for="{ branch, depth } in treeRows" :key="branch.branchId"
          class="rounded-lg border px-3 py-2 transition-colors"
          :class="[
            branch.branchId === session.branchId ? 'border-primary bg-[var(--coral-soft)]' : 'border-border hover:bg-muted/50',
            depth > 0 ? 'ml-4' : '',
          ]">
          <div class="flex items-center justify-between gap-2">
            <button type="button" class="flex min-h-8 flex-1 items-center gap-1.5 text-left font-medium"
              :aria-current="branch.branchId === session.branchId ? 'true' : undefined"
              @click="open = false; emit('choose', branch.branchId)">
              <span v-if="depth > 0" class="text-xs text-muted-foreground" aria-hidden="true">└─</span>
              <span>{{ label(branch.branchId) }}</span>
            </button>
            <span v-if="branch.branchId === session.branchId" class="rounded bg-background px-1.5 py-0.5 text-[11px] font-medium text-primary">当前分支</span>
          </div>
          <p v-if="branch.parentBranchId" class="mt-0.5 pl-4 text-xs text-muted-foreground">来自{{ label(branch.parentBranchId) }}</p>
        </li>
      </ul>
      <form v-if="choices.length" class="grid gap-2 border-t border-border pt-4" @submit.prevent="fork">
        <UiChoice
          id="branch-checkpoint"
          v-model="checkpoint"
          label="分叉检查点"
          placeholder="选择检查点"
          :options="choices.map((choice) => ({ value: choice.nodeId, label: choice.label }))"
        />
        <UiButton type="submit" class="min-h-11" :disabled="busy || !checkpoint">从检查点创建分支</UiButton>
      </form>
      <div v-if="branches.length > 1" class="grid gap-2 border-t border-border pt-4">
        <UiChoice
          id="branch-compare"
          v-model="compared"
          label="对比其他分支"
          placeholder="选择分支"
          :options="[
            { value: '', label: '选择分支' },
            ...branches.filter(({ branchId }) => branchId !== session.branchId).map((branch) => ({ value: branch.branchId, label: label(branch.branchId) })),
          ]"
        />
        <div v-if="other" class="grid grid-cols-1 gap-2 sm:grid-cols-2" aria-label="分支试算对比">
          <div v-for="detail in [session, other]" :key="detail.branchId" class="rounded-md border border-border bg-muted/25 p-2.5">
            <p class="font-medium">{{ label(detail.branchId) }}</p>
            <p v-if="!totals(detail).length" class="mt-1 text-xs text-muted-foreground">当前没有可对比的试算</p>
            <p v-for="item in totals(detail)" :key="item.calculationId" class="mt-1 text-xs tabular-nums">{{ item.label }} {{ money(item.totalFen) }}</p>
          </div>
        </div>
      </div>
      <p v-if="error" role="alert" class="text-[var(--risk)]">{{ error }}</p>
    </div>
  </UiAdaptivePanel>
</template>
