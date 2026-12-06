<script setup lang="ts">
import { ArrowLeft, BookOpen } from 'lucide-vue-next';
import type { PolicyDocument, PolicyVersion } from '@travelflow/shared/policy';

definePageMeta({ middleware: 'employee' });
useHead({ title: '制度库' });
const route = useRoute();
const request = useRequestFetch();
const { data: versions, error: listError, refresh: reloadList } = await useAsyncData('policy-library', () => request<PolicyVersion[]>('/api/policies'));
const chosen = computed(() => typeof route.query.version === 'string' ? route.query.version
  : versions.value?.find(({ versionId }) => versionId === 'hotel-v3')?.versionId ?? versions.value?.[0]?.versionId);
const anchor = computed(() => typeof route.query.anchor === 'string' ? route.query.anchor : undefined);
const { data: document, error: readError, status, refresh: reloadDocument } = await useAsyncData(
  () => `policy-document-${chosen.value ?? 'empty'}`, async () => chosen.value
    ? request<PolicyDocument>(`/api/policies/${encodeURIComponent(chosen.value)}`) : null,
);
const familyVersions = computed(() => versions.value?.filter(({ familyId }) => familyId === document.value?.familyId) ?? []);
const families = computed(() => {
  const byId = new Map<string, PolicyVersion>();
  for (const item of versions.value ?? []) if (!byId.has(item.familyId)) byId.set(item.familyId, item);
  return [...byId.values()];
});
</script>

<template>
  <div class="page-width">
    <UiButton as-child variant="ghost" class="mb-1 -ml-4"><NuxtLink to="/ask"><ArrowLeft aria-hidden="true" />制度问答</NuxtLink></UiButton>
    <h1 class="mb-5 text-[1.75rem] font-bold tracking-tight">制度库</h1>
    <div v-if="listError" class="flex flex-wrap items-center gap-3 text-sm" role="alert">制度列表暂不可用<UiButton variant="outline" @click="reloadList()">重试</UiButton></div>
    <p v-else-if="!families.length && !chosen" class="text-sm text-muted-foreground">当前账号暂无可查看的制度。</p>
    <div v-else class="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <UiCard v-if="families.length" class="min-w-0 px-3 py-2.5">
        <nav aria-label="制度目录" class="flex gap-1 overflow-x-auto lg:grid">
          <NuxtLink v-for="item in families" :key="item.familyId" :to="{ query: { version: item.versionId } }"
            :aria-current="item.familyId === document?.familyId ? 'page' : undefined"
            class="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-2.5 text-sm hover:bg-muted"
            :class="item.familyId === document?.familyId ? 'bg-[var(--coral-soft)] text-primary font-semibold' : 'text-muted-foreground'">
            <BookOpen class="size-4" aria-hidden="true" />{{ item.title }}
          </NuxtLink>
        </nav>
      </UiCard>
      <UiCard class="min-w-0 p-4 sm:p-6">
        <div v-if="readError" class="grid justify-items-start gap-3 text-sm" role="alert">
          <p>找不到这个制度版本，或当前账号没有查看权限。</p><UiButton variant="outline" @click="reloadDocument()">重新加载</UiButton>
        </div>
        <p v-else-if="status === 'pending'" class="text-sm text-muted-foreground" role="status">正在加载制度…</p>
        <template v-else-if="document">
          <nav v-if="familyVersions.length > 1" aria-label="制度版本" class="mb-4 flex flex-wrap gap-2">
            <UiButton v-for="item in familyVersions" :key="item.versionId" as-child :variant="item.versionId === document.versionId ? 'default' : 'outline'">
              <NuxtLink :to="{ query: { version: item.versionId } }" :aria-current="item.versionId === document.versionId ? 'page' : undefined">{{ item.versionLabel }}</NuxtLink>
            </UiButton>
          </nav>
          <PolicyDocument :document="document" :anchor="anchor" show-markdown />
        </template>
      </UiCard>
    </div>
  </div>
</template>
