<script setup lang="ts">
import { TabsRoot, TabsList, TabsTrigger, TabsContent } from 'reka-ui';
import type { TraceSpan } from '@travelflow/shared/ai';
import { toast } from 'vue-sonner';
import { elapsed, traceKind, traceName, traceState, traceTime } from '~/lib/trace-view';
const props = defineProps<{ span?: TraceSpan; sessionId?: string }>();
const panel = defineModel<string>('panel', { default: 'output' });
const json = ref(false);
const filter = ref('');
const notice = ref('');
const tabs = [{ id: 'input', label: '输入' }, { id: 'output', label: '输出' }, { id: 'execution', label: '执行信息' }, { id: 'metadata', label: '元数据' }];
const data = computed(() => {
  const s = props.span;
  if (!s) return {};
  const summary = (rows: NonNullable<TraceSpan['summary']>['inputs']) =>
    Object.fromEntries(rows?.map(({ label, value }) => [label, { value, source: s.kind === 'llm' ? '服务端采集' : '受控业务投影' }]) ?? []);
  return panel.value === 'input' ? summary(s.summary?.inputs)
    : panel.value === 'output' ? { ...summary(s.summary?.outputs),
      ...(s.summary?.note ? { 说明: s.summary.note } : {}),
      ...(s.stopReason ? { 结束原因: s.stopReason } : {}),
      ...(s.candidateCount !== undefined ? { 候选数: s.candidateCount } : {}),
      ...(s.coverage ? { 覆盖: s.coverage } : {}),
      ...(s.artifactRefs.length ? { 依据: s.artifactRefs } : {}),
    } : panel.value === 'execution' ? {
      状态: traceState[s.status], 开始: s.startAt, 结束: s.endAt ?? '未记录', 耗时: elapsed(s),
      ...(s.firstResponseAt ? { 提供方首响应: s.firstResponseAt } : {}),
      ...(s.firstPublicAt ? { 首段公开正文: s.firstPublicAt } : {}),
      ...(s.errorCode ? { 错误类别: s.errorCode } : {}),
      ...(s.attempt ? { 尝试序号: s.attempt } : {}),
    } : {
      traceId: s.runId, spanId: s.spanId, parentSpanId: s.parentSpanId, sessionId: props.sessionId,
      branchId: s.branchId, runId: s.runId, revision: s.revision, provider: s.provider, modelId: s.modelId,
      mode: s.mode, toolCallId: s.toolCallId, toolVersion: s.toolVersion, registryVersion: s.registryVersion,
      usageSource: s.usageSource, inputTokens: s.inputTokens, outputTokens: s.outputTokens, totalTokens: s.totalTokens,
      cacheReadTokens: s.cacheReadTokens, cacheWriteTokens: s.cacheWriteTokens,
    };
});
const visible = computed(() => Object.fromEntries(Object.entries(data.value)
  .filter(([key, value]) => value !== undefined && (!filter.value.trim() || (key + JSON.stringify(value)).toLowerCase().includes(filter.value.trim().toLowerCase())))));
const rendered = computed(() => JSON.stringify(visible.value, null, 2));
watch([panel, () => props.span?.spanId], () => { filter.value = ''; notice.value = ''; });
async function copy() {
  try { await navigator.clipboard.writeText(rendered.value); toast.success('已复制当前投影'); }
  catch { notice.value = '复制失败，请选择 JSON 内容复制。'; }
}
</script>

<template>
  <div v-if="span" class="grid gap-3">
    <header class="sticky top-0 z-10 grid gap-1 bg-card pb-2">
      <h3 class="break-words text-lg font-semibold">{{ traceName(span) }}</h3>
      <p class="text-xs text-muted-foreground">{{ traceKind[span.kind] }} · {{ traceState[span.status] }} · {{ traceTime(span.startAt) }} · {{ elapsed(span) }}</p>
      <p v-if="span.kind === 'llm'" class="text-xs text-muted-foreground">
        {{ span.totalTokens === undefined ? 'Token 未采集' : `输入 ${span.inputTokens ?? '未采集'} · 输出 ${span.outputTokens ?? '未采集'} · 合计 ${span.totalTokens} Token（${span.usageSource === 'provider' ? '提供方实测' : '估算'}）` }}
      </p>
    </header>
    <TabsRoot v-model="panel" class="min-w-0">
      <TabsList class="grid grid-cols-4 gap-0.5 rounded-lg bg-muted p-0.5" aria-label="节点详情">
        <TabsTrigger v-for="tab in tabs" :key="tab.id" :value="tab.id" class="min-h-10 rounded-md px-1 text-xs font-medium data-[state=active]:bg-card data-[state=active]:shadow-sm">{{ tab.label }}</TabsTrigger>
      </TabsList>
      <TabsContent v-for="tab in tabs" :key="tab.id" :value="tab.id" class="mt-3 grid gap-2">
        <div class="flex flex-wrap gap-1">
          <UiInput v-model="filter" type="search" aria-label="搜索当前字段" placeholder="搜索字段" class="w-0 min-w-24 flex-1" />
          <UiButton size="sm" variant="outline" :aria-pressed="json" @click="json = !json">{{ json ? '结构化' : 'JSON' }}</UiButton>
          <UiButton size="sm" variant="ghost" :disabled="!Object.keys(visible).length" @click="copy">复制</UiButton>
        </div>
        <p v-if="notice" role="status" class="text-xs text-muted-foreground">{{ notice }}</p>
        <p v-if="!Object.keys(visible).length" class="rounded-lg border bg-muted p-3 text-sm text-muted-foreground">
          {{ filter ? '没有匹配字段' : span.status === 'running' ? '正在执行，暂未收到字段' : span.kind === 'user_input' ? '对话正文受保护' : '本节点暂无已采集的数据' }}
        </p>
        <pre v-else-if="json" class="whitespace-pre-wrap break-all rounded-lg border bg-muted p-3 text-xs"><code>{{ rendered }}</code></pre>
        <dl v-else class="divide-y rounded-lg border">
          <div v-for="(value, field) in visible" :key="field" class="grid grid-cols-[minmax(6rem,1fr)_2fr] gap-2 p-2.5 text-sm">
            <dt class="break-all font-medium">{{ field }}</dt>
            <dd class="min-w-0 whitespace-pre-wrap break-words text-muted-foreground">{{ value !== null && typeof value === 'object' ? JSON.stringify(value, null, 2) : value ?? '不适用' }}</dd>
          </div>
        </dl>
      </TabsContent>
    </TabsRoot>
  </div>
  <p v-else class="text-sm text-muted-foreground">选择一个调用查看详情。</p>
</template>
