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
  return index === 0 ? '主分支' : `分支 ${index}`;
};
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
      <UiButton type="button" size="icon" variant="ghost" aria-label="打开会话分支"><GitBranch aria-hidden="true" /></UiButton>
    </template>
    <div class="grid gap-5 p-4 text-sm">
      <ul class="grid gap-1" aria-label="分支列表">
        <li v-for="branch in branches" :key="branch.branchId">
          <button type="button" class="flex min-h-11 w-full items-center justify-between rounded-md border border-border px-3 text-left"
            :aria-current="branch.branchId === session.branchId ? 'true' : undefined"
            @click="open = false; emit('choose', branch.branchId)">
            <span>{{ label(branch.branchId) }}
              <span v-if="branch.parentBranchId" class="text-xs text-muted-foreground">· 来自{{ label(branch.parentBranchId) }}</span>
            </span>
            <span v-if="branch.branchId === session.branchId" class="text-xs text-muted-foreground">当前分支</span>
          </button>
        </li>
      </ul>
      <form v-if="choices.length" class="grid gap-2" @submit.prevent="fork">
        <label for="branch-checkpoint">分叉检查点</label>
        <select id="branch-checkpoint" v-model="checkpoint" class="min-h-11 w-full min-w-0 rounded-md border border-border bg-background px-2">
          <option v-for="choice in choices" :key="choice.nodeId" :value="choice.nodeId">{{ choice.label }}</option>
        </select>
        <UiButton type="submit" class="min-h-11" :disabled="busy || !checkpoint">从检查点创建分支</UiButton>
      </form>
      <div v-if="branches.length > 1" class="grid gap-2">
        <label for="branch-compare">对比其他分支</label>
        <select id="branch-compare" v-model="compared" class="min-h-11 rounded-md border border-border bg-background px-2">
          <option value="">选择分支</option>
          <option v-for="branch in branches.filter(({ branchId }) => branchId !== session.branchId)" :key="branch.branchId"
            :value="branch.branchId">{{ label(branch.branchId) }}</option>
        </select>
        <div v-if="other" class="grid grid-cols-2 gap-2" aria-label="分支试算对比">
          <div v-for="detail in [session, other]" :key="detail.branchId" class="rounded-md border border-border p-2">
            <p class="font-medium">{{ label(detail.branchId) }}</p>
            <p v-if="!totals(detail).length" class="text-muted-foreground">当前没有可对比的试算</p>
            <p v-for="item in totals(detail)" :key="item.calculationId">{{ item.label }} {{ money(item.totalFen) }}</p>
          </div>
        </div>
      </div>
      <p v-if="error" role="alert" class="text-[var(--risk)]">{{ error }}</p>
    </div>
  </UiAdaptivePanel>
</template>
