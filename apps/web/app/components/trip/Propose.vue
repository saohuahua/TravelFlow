<script setup lang="ts">
import type { AgentUIBlock } from '@travelflow/shared/protocol';
import { errorStatus, money } from '~/lib/ui';

const props = defineProps<{
  scenarios: Extract<AgentUIBlock, { kind: 'scenario_compare' }>['data']['scenarios'];
  runId: string;
  revision: number;
  selectedId?: string;
}>();
const emit = defineEmits<{ updated: [] }>();
const panel = useTemplateRef('panel');
const chosen = ref(props.selectedId ?? '');
const reason = ref('');
const forceMajeure = ref(false);
const pending = ref(false);
const error = ref('');

watch(() => props.selectedId, (value) => {
  if (!value) return;
  chosen.value = value;
  if (panel.value) {
    panel.value.open = true;
    panel.value.querySelector('textarea')?.focus();
  }
});

const commandKey = useCommandKey();
const preview = computed(() => props.scenarios.find(s => s.calculationId === chosen.value));
async function propose() {
  if (pending.value || !chosen.value || !reason.value.trim()) return;
  pending.value = true;
  error.value = '';
  try {
    const body = {
      kind: 'trip.change', runId: props.runId, expectedRevision: props.revision, calculationId: chosen.value,
      reason: reason.value, forceMajeure: forceMajeure.value,
    };
    await $fetch('/api/actions', { method: 'POST', headers: { 'Idempotency-Key': commandKey(body) }, body });
    emit('updated');
  } catch (cause) {
    if ([409, 410].includes(errorStatus(cause) ?? 0)) {
      chosen.value = '';
      emit('updated');
    }
    error.value = errorStatus(cause) === 409 ? '行程或试算已更新，请重新试算后提交。' : '无法生成确认单，请检查试算和制度证据。';
  } finally { pending.value = false; }
}
</script>

<template>
  <details ref="panel" class="rounded-xl border border-border bg-muted/20 px-3.5 text-sm">
    <summary class="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium">
      <span>提交行程变更</span>
      <span class="text-xs font-normal text-muted-foreground">生成确认单</span>
    </summary>
    <form class="grid gap-3 border-t border-border pt-3 pb-3.5" @submit.prevent="propose">
      <UiChoice
        v-model="chosen"
        label="选择试算方案"
        placeholder="请选择方案"
        :options="scenarios.map((scenario) => ({ value: scenario.calculationId, label: scenario.label }))"
      />
      <p v-if="preview" class="rounded-lg border border-border bg-muted/40 p-3 tabular-nums">申请预览 · {{ preview.label }}，预计 {{ money(preview.totalFen) }}，超预算 {{ money(preview.excessFen ?? 0) }}。生成确认单不会预订或占用预算。</p>
      <label class="grid gap-1 text-xs font-medium text-muted-foreground">变更理由
        <UiTextarea v-model="reason" maxlength="500" rows="2" class="text-foreground" />
      </label>
      <label class="flex min-h-11 items-center gap-2"><input v-model="forceMajeure" type="checkbox" class="size-4 accent-[var(--primary)]">申请不可抗力特批</label>
      <UiStatusNotice v-if="error" tone="error">{{ error }}</UiStatusNotice>
      <UiButton type="submit" class="min-h-11 justify-self-start" :disabled="pending || !chosen || !reason.trim()">生成确认单</UiButton>
    </form>
  </details>
</template>
