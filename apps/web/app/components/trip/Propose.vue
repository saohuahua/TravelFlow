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
    <summary class="flex min-h-11 cursor-pointer items-center font-medium">提交行程变更</summary>
    <form class="grid gap-3 pb-3.5" @submit.prevent="propose">
      <label class="grid gap-1">选择试算方案
        <select v-model="chosen" class="min-h-11 rounded-md border border-border bg-background px-2">
          <option disabled value="">请选择方案</option>
          <option v-for="scenario in scenarios" :key="scenario.calculationId" :value="scenario.calculationId">{{ scenario.label }}</option>
        </select>
      </label>
      <p v-if="preview" class="rounded-lg bg-muted p-3 tabular-nums">申请预览 · {{ preview.label }}，预计 {{ money(preview.totalFen) }}，超预算 {{ money(preview.excessFen ?? 0) }}。生成确认单不会预订或占用预算。</p>
      <label class="grid gap-1">变更理由
        <textarea v-model="reason" maxlength="500" rows="2" class="rounded-md border border-border bg-background p-2" />
      </label>
      <label class="flex min-h-11 items-center gap-2"><input v-model="forceMajeure" type="checkbox">申请不可抗力特批</label>
      <p v-if="error" role="alert" class="text-[var(--risk)]">{{ error }}</p>
      <UiButton type="submit" class="min-h-11 justify-self-start" :disabled="pending || !chosen || !reason.trim()">生成确认单</UiButton>
    </form>
  </details>
</template>
