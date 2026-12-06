<script setup lang="ts">
import { ArrowUpRight, FileText } from 'lucide-vue-next';
import type { PolicyDocument, PolicySource } from '@travelflow/shared/policy';

const props = defineProps<{ source: PolicySource }>();
const open = ref(false);
const document = shallowRef<PolicyDocument | null>(null);
const loading = ref(false);
const error = ref(false);

async function load() {
  if (document.value || loading.value) return;
  loading.value = true;
  error.value = false;
  try { document.value = await $fetch<PolicyDocument>(`/api/policies/${encodeURIComponent(props.source.versionId)}`); }
  catch { error.value = true; }
  finally { loading.value = false; }
}

watch(open, (value) => { if (value) void load(); });
</script>

<template>
  <UiAdaptivePanel v-model:open="open" title="制度原文" description="查看当前回答所引用的版本和条款">
    <template #trigger>
      <UiButton variant="outline" class="max-w-full justify-start text-left whitespace-normal">
        <FileText aria-hidden="true" /><span>{{ source.title ?? source.versionId }} {{ source.versionLabel }}</span>
      </UiButton>
    </template>
    <div v-if="error" class="grid justify-items-start gap-2 text-sm" role="alert">无法加载制度原文。<UiButton variant="outline" @click="load">重试</UiButton></div>
    <p v-else-if="loading" class="text-sm text-muted-foreground" role="status">正在加载原文…</p>
    <template v-else-if="document">
      <PolicyDocument :document="document" :anchor="source.anchorId" />
      <UiButton as-child variant="ghost" class="mt-4 text-primary">
        <NuxtLink :to="{ path: '/policies', query: { version: source.versionId, anchor: source.anchorId } }" @click="open = false">
          在制度库查看<ArrowUpRight aria-hidden="true" />
        </NuxtLink>
      </UiButton>
    </template>
  </UiAdaptivePanel>
</template>
