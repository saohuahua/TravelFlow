<script setup lang="ts">
import { AspectRatio, CheckboxRoot, CheckboxIndicator, SwitchRoot, SwitchThumb, TabsRoot, TabsList, TabsTrigger, TabsContent,
  CollapsibleRoot, CollapsibleTrigger, CollapsibleContent, Separator, ProgressRoot, ProgressIndicator } from 'reka-ui';
import { Check, LoaderCircle, Paperclip } from 'lucide-vue-next';
import type { TraceSpan } from '@travelflow/shared/ai';
import type { RunSnapshot } from '@travelflow/shared/protocol';

definePageMeta({ layout: false });
useHead({ title: 'TravelFlow · 开发组件样例' });
const route = useRoute();
const frame = computed(() => route.query.preview === '1');
const widths = [320, 390, 768, 1024, 1440];
const width = ref(1024);
const compact = ref(false);
const reduced = ref(false);
const section = ref('base');
const groups = [
  { id: 'base', label: '基础', sources: 'ui/Button.vue · ui/Card.vue · ui/StatusNotice.vue' },
  { id: 'forms', label: '选择和表单', sources: 'ui/Choice.vue · ui/TravelDate.vue · ui/MoneyField.vue' },
  { id: 'lists', label: '导航和列表', sources: 'Reka Tabs · Separator · 列表条目' },
  { id: 'overlays', label: '弹层反馈', sources: 'ui/AdaptivePanel.vue · ui/StatusNotice.vue' },
  { id: 'chat', label: '聊天', sources: 'agent/ConversationThread.vue · ConversationMessage.vue · PromptInput.vue' },
  { id: 'receipts', label: '票据', sources: 'Aspect Ratio · Progress · trip/ReimbursementStepper.vue' },
  { id: 'trace', label: '轨迹', sources: 'ai/TraceTree.vue · TraceFlame.vue · TraceInspector.vue' },
];
const previewUrl = computed(() => '/__dev/ui?' + new URLSearchParams({ preview: '1', compact: compact.value ? '1' : '0',
  reduced: reduced.value ? '1' : '0', section: section.value }));
watch(() => route.query.section, (id) => { if (typeof id === 'string' && groups.some((row) => row.id === id)) section.value = id; }, { immediate: true });
const options = [{ value: 0, label: '数字 0' }, { value: 1, label: '数字 1' }, { value: '1', label: '文本 1' },
  { value: '', label: '全部' }, { value: 'long', label: '很长的行程名称与所属业务单位，用于检查布局及可访问标签' },
  { value: 'locked', label: '不可选', disabled: true }];
const value = ref<string | number>(0);
const date = ref('2026-12-14');
const amount = ref('0');
const checkbox = ref(false);
const draft = ref('');
const panel = ref(false);
const step = ref(0);
const data = ['已收到你的问题。\n\n- 已按服务日核对可用条款\n- 请再核对行程及引用', '\n\n请确认是否需要按新日期重新试算？'];
const message = computed((): RunSnapshot['messages'][number] => ({
  id: 'gallery-assistant', role: 'assistant', text: data.slice(0, Math.min(3, step.value)).join(''), complete: step.value >= 3,
}));
const scene = ref<'failed' | 'success'>('failed');
const spans = computed((): TraceSpan[] => {
  const base = { runId: 'gallery-run', branchId: 'gallery-branch', revision: 1, mode: 'live' as const, artifactRefs: [] };
  return [
    { ...base, spanId: 'run', kind: 'travel', status: scene.value === 'failed' ? 'failed' : 'succeeded', startAt: '2026-12-14T01:02:00.000Z', endAt: '2026-12-14T01:02:05.000Z' },
    { ...base, spanId: 'tool', parentSpanId: 'run', kind: 'tool', status: 'succeeded', startAt: '2026-12-14T01:02:01.000Z', endAt: '2026-12-14T01:02:02.250Z',
      summary: { actionLabel: '查询差标', inputs: [{ label: '城市等级', value: '1' }], outputs: [{ label: '证据覆盖', value: '部分支持' }] } },
    { ...base, spanId: 'model', parentSpanId: 'run', kind: 'llm', stage: 'reply', status: scene.value === 'failed' ? 'failed' : 'succeeded',
      startAt: '2026-12-14T01:02:02.350Z', endAt: '2026-12-14T01:02:05.000Z', modelId: 'example-model', provider: 'fixture',
      ...(scene.value === 'success' ? { usageSource: 'estimate' as const, inputTokens: 34, outputTokens: 12, totalTokens: 46 } : { errorCode: 'MODEL_TIMEOUT' }),
    },
  ];
});
const spanKey = ref('tool');
const inspectorPanel = ref('output');
watch(scene, (value) => { spanKey.value = value === 'failed' ? 'tool' : 'model'; inspectorPanel.value = value === 'failed' ? 'output' : 'metadata'; });
const span = computed(() => spans.value.find((item) => item.spanId === spanKey.value));
</script>

<template>
  <main v-if="!frame" class="min-h-dvh bg-muted px-3 py-4 sm:px-5">
    <header class="mb-4 flex flex-wrap items-center gap-3">
      <h1 class="mr-auto text-lg font-semibold">开发组件样例</h1>
      <UiChoice v-model="width" label="视口宽度" :options="widths.map(value => ({ value, label: value + ' px' }))" />
      <UiChoice v-model="section" label="样例分类" :options="groups.map(item => ({ value: item.id, label: item.label }))" />
      <label class="flex min-h-11 items-center gap-2 text-sm"><SwitchRoot v-model="compact" class="gallery-switch"><SwitchThumb class="gallery-thumb" /></SwitchRoot>紧凑</label>
      <label class="flex min-h-11 items-center gap-2 text-sm"><SwitchRoot v-model="reduced" class="gallery-switch"><SwitchThumb class="gallery-thumb" /></SwitchRoot>减少动效</label>
      <UiButton size="sm" variant="outline" @click="($refs.preview as HTMLIFrameElement)?.contentWindow?.document.querySelector<HTMLElement>('button')?.focus()">移入键盘焦点</UiButton>
    </header>
    <div class="overflow-auto rounded-xl border bg-background">
      <iframe ref="preview" :src="previewUrl" title="组件样例视口" class="block h-[80dvh] max-w-none" :style="{ width: width + 'px' }" />
    </div>
  </main>
  <main v-else class="page-width min-h-dvh" :class="[route.query.compact === '1' && 'compact-display', route.query.reduced === '1' && 'reduce-interface-motion']">
    <p class="mb-3 text-sm text-muted-foreground">隔离合成样例</p>
    <TabsRoot v-model="section">
      <TabsList class="mb-4 flex flex-wrap gap-1 rounded-xl bg-muted p-1" aria-label="组件分类">
        <TabsTrigger v-for="group in groups" :key="group.id" :value="group.id" class="min-h-11 rounded-lg px-2 text-sm data-[state=active]:bg-card">{{ group.label }}</TabsTrigger>
      </TabsList>
      <p class="mb-3 break-all text-xs text-muted-foreground">{{ groups.find(item => item.id === section)?.sources }}</p>
      <TabsContent value="base" class="grid gap-3">
        <UiCard class="flex flex-wrap gap-2 p-4">
          <UiButton>默认</UiButton><UiButton variant="outline">次要</UiButton><UiButton disabled>禁用</UiButton>
          <UiButton disabled><LoaderCircle class="motion-safe:animate-spin" />正在读取</UiButton>
        </UiCard>
        <div class="flex flex-wrap gap-2 text-xs">
          <span class="rounded px-2 py-1 font-medium bg-[var(--success-soft)] text-[var(--success)]">合规</span>
          <span class="rounded px-2 py-1 font-medium bg-[var(--pending-soft)] text-[var(--pending)]">待审</span>
          <span class="rounded px-2 py-1 font-medium bg-[var(--risk-soft)] text-[var(--risk)]">风险</span>
        </div>
        <div class="grid gap-1.5" aria-label="骨架屏占位"><div class="h-4 w-2/3 skeleton-line" /><div class="h-4 w-1/2 skeleton-line" /></div>
        <UiStatusNotice tone="success">保存完成</UiStatusNotice>
        <UiStatusNotice tone="error">保存失败。请重试。</UiStatusNotice>
      </TabsContent>
      <TabsContent value="forms" class="grid gap-3 sm:grid-cols-2">
        <UiChoice v-model="value" label="类型可区分" :options="options" />
        <UiChoice v-model="value" label="可搜索行程" searchable :options="options" />
        <UiChoice label="正在加载" loading :options="[]" />
        <UiChoice label="禁用选择" disabled :options="options" />
        <UiTravelDate v-model="date" label="服务日" />
        <UiMoneyField v-model="amount" label="确认金额（元）" negative />
        <label class="flex items-center gap-2 text-sm">
          <CheckboxRoot v-model="checkbox" class="grid size-5 place-items-center rounded border data-[state=checked]:bg-primary data-[state=checked]:text-white">
            <CheckboxIndicator><Check class="size-4" /></CheckboxIndicator>
          </CheckboxRoot>选择一份凭证
        </label>
      </TabsContent>
      <TabsContent value="lists" class="grid gap-2">
        <UiCard class="grid gap-3 p-4"><p>本人差旅 · 行程账本</p><Separator class="border-t" /><p>没有匹配记录</p></UiCard>
        <CollapsibleRoot><CollapsibleTrigger as-child><UiButton variant="outline">查看费用明细</UiButton></CollapsibleTrigger>
          <CollapsibleContent class="rounded-lg border p-4 text-sm">住宿 · 预计 ¥450.00 / 晚</CollapsibleContent>
        </CollapsibleRoot>
      </TabsContent>
      <TabsContent value="overlays" class="grid gap-3">
        <UiAdaptivePanel v-model:open="panel" title="凭证示例" description="弹层焦点与响应布局">
          <template #trigger><UiButton variant="outline" class="justify-self-start">打开面板</UiButton></template>
          <UiStatusNotice>使用 Escape 关闭并返回触发器。</UiStatusNotice>
        </UiAdaptivePanel>
      </TabsContent>
      <TabsContent value="chat" class="grid gap-3">
        <div class="flex flex-wrap gap-2"><UiButton variant="outline" @click="step = 0">重置</UiButton><UiButton @click="step = Math.min(step + 1, 6)">下一事件</UiButton></div>
        <div class="flex h-48 min-w-0 flex-col rounded-xl border p-2">
          <AgentConversationThread><AgentConversationMessage heading="助手" :message="message" :visible="message.text" />
            <UiStatusNotice v-if="step === 4">连接断开，正在尝试恢复</UiStatusNotice>
            <UiStatusNotice v-if="step === 5" tone="success">已恢复，已读记录保持顺序</UiStatusNotice>
            <UiStatusNotice v-if="step === 6" tone="error">确认已过期，需重核</UiStatusNotice>
          </AgentConversationThread>
        </div>
        <AgentPromptInput v-model="draft" :pending="false" :blocked="false" :running="step > 0 && step < 3" @stop="step = 3" />
      </TabsContent>
      <TabsContent value="receipts" class="grid gap-3">
        <UiCard class="grid gap-2 p-4">
          <AspectRatio :ratio="4 / 1" class="grid place-items-center rounded-lg border bg-muted"><Paperclip aria-label="凭证预览占位" /></AspectRatio>
          <div class="text-sm">凭证处理中</div>
          <ProgressRoot aria-label="识别阶段" class="h-1.5 overflow-hidden rounded-full bg-muted"><ProgressIndicator class="h-full w-1/3 rounded-full bg-primary" /></ProgressRoot>
        </UiCard>
        <TripReimbursementStepper status="returned" />
      </TabsContent>
      <TabsContent value="trace" class="grid gap-3">
        <UiChoice v-model="scene" label="观察场景" inline="toggle" :options="[{ value: 'failed', label: '失败轮次的成功工具' }, { value: 'success', label: '成功轮次的模型元数据' }]" />
        <div class="grid gap-3 lg:grid-cols-2">
          <div class="grid gap-3"><AiTraceTree :spans="spans" :selected="spanKey" @select="spanKey = $event.spanId" />
            <AiTraceFlame :spans="spans" :selected="spanKey" @select="spanKey = $event.spanId" /></div>
          <AiTraceInspector v-model:panel="inspectorPanel" :span="span" session-id="gallery-session" />
        </div>
      </TabsContent>
    </TabsRoot>
  </main>
</template>

<style scoped>
.gallery-switch { width: 30px; height: 18px; border-radius: 100px; background: var(--border); padding: 2px; }
.gallery-switch[data-state=checked] { background: var(--primary); }
.gallery-thumb { display: block; width: 14px; height: 14px; border-radius: 50%; background: white; }
.gallery-thumb[data-state=checked] { translate: 12px; }
</style>
