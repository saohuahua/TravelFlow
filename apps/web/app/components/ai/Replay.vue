<script setup lang="ts">
import type { TraceRun, TraceSpan, TraceDetail } from '@travelflow/shared/ai';

const props = defineProps<{ run: TraceRun; spans: TraceSpan[]; current: TraceSpan; runs: TraceRun[] }>();
const emit = defineEmits<{ select: [key: string] }>();
const index = computed(() => props.spans.indexOf(props.current));
const playing = ref(false);
function jump(i: number) {
  const target = props.spans[i];
  if (target) emit('select',target.spanId);
}
watch(playing,(active,_,cleanup) => {
  if (!active) return;
  if (index.value === props.spans.length-1) jump(0);
  const timer = setInterval(() => {
    if (index.value >= props.spans.length-1) playing.value = false;
    else jump(index.value+1);
  },1500);
  cleanup(() => clearInterval(timer));
});
function issue(s: TraceSpan) {
  if (/TIMEOUT|DEADLINE/.test(s.errorCode ?? '')) return '执行超时';
  if (s.status === 'failed' || s.errorCode) return '执行失败';
  if (s.coverage && s.coverage !== 'supported') return '证据不足或冲突';
  if (s.status === 'interrupted') return '执行中断';
  if (s.status === 'superseded') return '已由新修订替代';
  if (s.kind === 'retry' || s.kind === 'steering') return '恢复点';
  return '';
}
const markers = computed(() => {
  const seen = new Set<string>();
  return props.spans.map((s,i) => ({ label: issue(s), i, at: s.endAt ?? s.startAt }))
    .filter(m => m.label).sort((a,b) => a.at.localeCompare(b.at))
    .filter(m => !seen.has(m.label) && seen.add(m.label));
});
const peer = ref('');
const other = shallowRef<TraceDetail>();
const failed = ref(false);
watch(peer,async (id,_,cleanup) => {
  other.value = undefined;
  failed.value = false;
  if (!id) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const value = await $fetch<TraceDetail>('/api/ai/trace/' + encodeURIComponent(id),{ signal: controller.signal, retry:0 });
    if (!controller.signal.aborted && value.run.runId === id) other.value = value;
  } catch { if (!controller.signal.aborted) failed.value = true; }
});
function align(spans: TraceSpan[]) {
  const counts = new Map<string,number>();
  return spans.map((s,i) => {
    const stage = [s.revision,s.kind,s.summary?.actionLabel].join('/');
    const n = (counts.get(stage) ?? 0)+1;
    counts.set(stage,n);
    return { key: stage+'/'+n, span:s, i };
  });
}
const diff = computed(() => {
  if (!other.value) return;
  const entries = align(props.spans);
  const peers = new Map(align(other.value.spans).map(e => [e.key,e.span]));
  const time = (s: TraceSpan) => s.endAt ? Date.parse(s.endAt)-Date.parse(s.startAt)+' ms' : '未记录';
  for (const { key,span:s,i } of entries) {
    const p = peers.get(key);
    if (!p) return {i, text:'对照记录缺少该步骤'};
    peers.delete(key);
    const differences = [
      s.status !== p.status || s.errorCode !== p.errorCode ? '状态' : '',
      JSON.stringify(s.summary?.outputs) !== JSON.stringify(p.summary?.outputs) ? '输出' : '',
      JSON.stringify(s.artifactRefs) !== JSON.stringify(p.artifactRefs) || s.coverage !== p.coverage ? '证据' : '',
      JSON.stringify(s.summary?.rules?.filter(r => !/^[a-f0-9-]{36}$/i.test(r))) !== JSON.stringify(p.summary?.rules?.filter(r => !/^[a-f0-9-]{36}$/i.test(r))) ? '规则' : '',
    ].filter(Boolean);
    if (differences.length) return {i,text: differences.join('、') + '不同 · 当前 ' + time(s) + ' / 对照 ' + time(p),
      detail:p.summary?.outputs?.map(o => o.label + ' ' + o.value).join('、')};
  }
  return {i:-1, text: peers.size ? '对照运行另有 ' + peers.size + ' 步' : '可对齐的状态、输出与依据一致'};
});
const link = computed(() => ({ path:'/ai',query:{tab:'trace',run:props.run.runId,span:props.current.spanId} }));
</script>

<template>
  <section aria-label="只读回放" class="mt-4 grid min-w-0 gap-2 rounded-lg bg-muted/50 p-3 text-xs">
    <div class="flex flex-wrap items-center gap-2">
      <strong aria-live="polite">只读回放 · 第 {{ index+1 }} 步 / {{ spans.length }}</strong>
      <UiButton variant="outline" class="h-9 px-3 text-xs" :disabled="!index" @click="playing=false; jump(index-1)">上一步</UiButton>
      <UiButton variant="outline" class="h-9 px-3 text-xs" :disabled="spans.length<2" @click="playing=!playing">{{ playing ? '暂停' : '播放' }}</UiButton>
      <UiButton variant="outline" class="h-9 px-3 text-xs" :disabled="index===spans.length-1" @click="playing=false; jump(index+1)">下一步</UiButton>
      <NuxtLink class="text-primary" :to="link">定位当前步骤</NuxtLink>
    </div>
    <p class="break-words">{{ current.summary?.actionLabel ?? current.kind }} · {{ issue(current) || '查看下方阶段详情' }}</p>
    <p v-if="!current.endAt || (current.parentSpanId && !spans.some(e => e.spanId === current.parentSpanId))">记录不完整，缺失步骤或结束时间无法还原。</p>
    <div v-if="markers.length" class="flex flex-wrap gap-2">
      <button v-for="m in markers" :key="m.label" class="min-h-8 text-primary" @click="playing=false; jump(m.i)">{{ m.label }} · 第 {{ m.i+1 }} 步</button>
    </div>
    <select v-model="peer" aria-label="选择同类运行对照" class="min-h-10 w-full min-w-0 rounded border bg-background px-2">
      <option value="">选择同类运行对照</option>
      <option v-for="r in runs.filter(r=>r.kind===run.kind && r.runId!==run.runId)" :key="r.runId" :value="r.runId">{{ r.mode }} · {{ r.startAt }} · {{ r.runId.slice(-6) }}</option>
    </select>
    <p v-if="failed">对照记录不可见或已过期。</p>
    <div v-if="diff" class="break-all">
      <button v-if="diff.i>=0" class="text-primary" @click="playing=false; jump(diff.i)">首个差异 · 第 {{ diff.i+1 }} 步 →</button>
      {{ diff.text }}<p v-if="diff.detail">对照输出 · {{ diff.detail }}</p>
    </div>
  </section>
</template>
