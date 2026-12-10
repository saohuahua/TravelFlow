<script setup lang="ts">
import type { PolicySource } from '@travelflow/shared/policy';
import type { FinancePolicyAnchor, ReimbursementSnapshot } from '@travelflow/shared/receipt';
import { money } from '~/lib/ui';

const props = defineProps<{ caseId: string; snapshot: ReimbursementSnapshot }>();
const loading = ref(false);
const failure = ref(false);
const selected = shallowRef<FinancePolicyAnchor | null>(null);
const sources = computed(() => [...new Map(props.snapshot.precheck.policy.flatMap(({ sources }) =>
  sources.map((source) => [`${source.versionId}:${source.anchorId}`, source] as const))).values()]);

async function open(source: PolicySource) {
  loading.value = true;
  failure.value = false;
  selected.value = null;
  try {
    selected.value = await $fetch<FinancePolicyAnchor>(`/api/finance/cases/${encodeURIComponent(props.caseId)}/policy`,
      { query: { version: source.versionId, anchor: source.anchorId } });
  } catch { failure.value = true; }
  finally { loading.value = false; }
}
</script>

<template>
  <UiCard as="section" aria-label="适用制度" class="grid content-start gap-3 p-4">
    <h2 class="font-semibold">适用制度</h2>
    <p v-if="!sources.length" class="text-sm text-muted-foreground">此快照暂无法定位适用制度。</p>
    <ul v-else class="grid gap-1">
      <li v-for="source in sources" :key="`${source.versionId}:${source.anchorId}`">
        <button type="button" class="min-h-11 w-full rounded-md border border-border px-2 py-1 text-left text-sm text-primary hover:bg-muted"
          :disabled="loading" @click="open(source)">
          {{ source.title ?? source.versionId }} {{ source.versionLabel }} <span class="block text-xs text-muted-foreground">{{ source.applicableOn }}</span>
        </button>
      </li>
    </ul>
    <p v-if="loading" role="status" class="text-sm text-muted-foreground">正在读取条款…</p>
    <p v-if="failure" role="alert" class="text-sm text-[var(--risk)]">暂时无法打开条款。</p>
    <div v-if="selected" aria-label="制度条款" class="grid gap-2 rounded-lg bg-muted p-3 text-sm">
      <h3 class="font-semibold">{{ selected.section.title }}</h3>
      <p class="break-words">{{ selected.section.text }}</p>
      <p v-if="selected.section.cell">{{ selected.section.cell.levelLabel }} · {{ selected.section.cell.cityLabel }}
        <strong>{{ money(selected.section.cell.amountFen) }}</strong>
      </p>
    </div>
  </UiCard>
</template>
