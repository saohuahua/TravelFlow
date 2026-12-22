<script setup lang="ts">
import type { PlanBody, PlanCheck, PlanItem } from '@travelflow/shared/plan';
import { errorPayload } from '~/lib/ui';

const props = defineProps<{
  title: string;
  city?: string;
  startDate?: string;
  endDate?: string;
  items: PlanItem[];
  checks: PlanCheck[];
  tags: string[];
}>();

const router = useRouter();
// One key per rendered card instance: repeated clicks/retries reuse the same draft.
const key = crypto.randomUUID();
const saving = ref(false);
const savedId = ref('');
const error = ref('');

const dateText = computed(() => {
  if (props.startDate && props.endDate) return `${props.startDate} 至 ${props.endDate}`;
  return props.startDate ?? props.endDate ?? '日期待定';
});
const unfinished = computed(() => props.checks.filter(check => !check.done).length);

async function saveDraft() {
  if (saving.value || savedId.value) return;
  saving.value = true;
  error.value = '';
  try {
    const body: PlanBody = {
      title: props.title,
      city: props.city,
      startDate: props.startDate,
      endDate: props.endDate,
      items: props.items,
      checks: props.checks,
      refs: [],
      tags: props.tags,
    };
    const created = await $fetch<{ id: string }>('/api/plans', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: { body },
    });
    savedId.value = created.id;
    await router.push({ path: '/profile', query: { tab: 'trips', section: 'plans', plan: created.id } });
  } catch (cause) {
    error.value = (errorPayload(cause) as { message?: string })?.message ?? '保存失败，请稍后重试';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <UiCard as="section" aria-label="规划草稿" class="grid gap-2 px-4 py-3 text-sm">
    <header class="flex flex-wrap items-center gap-2">
      <span class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">规划草案 · 未提交</span>
      <h3 class="font-semibold">{{ title }}</h3>
    </header>
    <p class="text-xs text-muted-foreground">{{ [city, dateText].filter(Boolean).join(' · ') }}</p>
    <p class="text-xs text-muted-foreground">{{ items.length }} 项安排 · {{ unfinished }} 项待准备</p>
    <UiButton size="sm" class="justify-self-start" :disabled="saving || Boolean(savedId)" @click="saveDraft">
      {{ saving ? '保存中…' : '存为规划草稿' }}
    </UiButton>
    <p v-if="error" role="alert" class="text-xs text-[var(--risk)]">{{ error }}</p>
  </UiCard>
</template>
