<script setup lang="ts">
import { DialogRoot, DialogPortal, DialogOverlay, DialogContent, DialogTitle, DialogDescription, DialogClose } from 'reka-ui';
import { ArrowLeft, RefreshCw, X } from 'lucide-vue-next';
import type { TraceDetail, TraceFilter, TracePage, TraceSession, TraceSpan, TraceTurn } from '@travelflow/shared/ai';
import { traceFailed, traceState, traceTime } from '~/lib/trace-view';
import { errorStatus } from '~/lib/ui';

const props = defineProps<{ filters: TraceFilter; initialRun?: string }>();
const open = defineModel<boolean>('open', { default: false });
const route = useRoute();
const queryText = (key: string) => typeof route.query[key] === 'string' ? String(route.query[key]).slice(0, 200) : '';
const session = ref('');
const activeRun = ref('');
const selected = ref('');
const revision = ref<number>();
const panel = ref('output');
const view = ref<'tree' | 'flame'>('tree');
const level = ref(0);
const sessions = shallowRef<TracePage<TraceSession>>();
const turns = shallowRef<TracePage<TraceTurn>>();
const detail = shallowRef<TraceDetail>();
const follow = ref(true);
const hidden = ref(false);
const error = ref('');
const busy = ref(false);
const model = ref('');
const since = ref('');
const until = ref('');
const filter = computed(() => ({ ...props.filters, model: model.value || undefined, since: since.value || undefined, until: until.value || undefined }));
const columnWidths = ref([214, 226, 332]);
const columns = computed(() => columnWidths.value.map((width) => width + 'px').join(' ') + ' minmax(0, 1fr)');
const spans = computed(() => detail.value?.spans.filter((span) => !revision.value || span.revision === revision.value) ?? []);
const span = computed(() => spans.value.find(({ spanId }) => spanId === selected.value));
const revisions = computed(() => [...new Set(detail.value?.spans.map(({ revision }) => revision) ?? [])]);
const modelCalls = computed(() => spans.value.filter(({ kind }) => kind === 'llm'));
const measured = computed(() => modelCalls.value.filter((node) => node.usageSource === 'provider' && node.totalTokens !== undefined));
const tokens = computed(() => measured.value.reduce((sum, node) => sum + (node.totalTokens ?? 0), 0));
const running = computed(() => detail.value?.run.status === 'running');
const wall = computed(() => {
  const root = spans.value.find(({ parentSpanId, kind }) => !parentSpanId && kind !== 'user_input');
  return root?.endAt ? Math.max(0, Date.parse(root.endAt) - Date.parse(root.startAt)).toLocaleString() + ' ms'
    : running.value ? '执行中' : '未记录';
});
let controller: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let generation = 0;

function updateUrl() {
  if (!open.value) return;
  void navigateTo({ path: '/ai', query: { ...route.query, tab: 'trace', panel: panel.value,
    session: session.value || undefined, run: activeRun.value || undefined, branch: detail.value?.run.branchId ?? undefined,
    span: selected.value || undefined, view: view.value, revision: revision.value || undefined,
  } }, { replace: true });
}

function halt() { clearTimeout(timer); controller?.abort(); generation++; }
function schedule() {
  clearTimeout(timer);
  if (open.value && follow.value && !hidden.value && running.value) timer = setTimeout(() => loadDetail(true), 1600);
}
function changedVisibility() {
  hidden.value = document.hidden;
  if (hidden.value) clearTimeout(timer);
  else if (open.value && follow.value && running.value) void loadDetail(true);
}
onMounted(() => document.addEventListener('visibilitychange', changedVisibility));
onScopeDispose(() => { halt(); if (import.meta.client) document.removeEventListener('visibilitychange', changedVisibility); });
function handleError(cause: unknown) {
  if (errorStatus(cause) === 401 || errorStatus(cause) === 403) {
    sessions.value = undefined; turns.value = undefined; detail.value = undefined; follow.value = false;
    error.value = '轨迹读取权限已经失效。';
  } else error.value = '轨迹连接中断，请刷新。';
}

async function loadDetail(poll = false, signal?: AbortSignal) {
  if (!activeRun.value) return;
  const id = activeRun.value;
  const epoch = generation;
  try {
    const next = await $fetch<TraceDetail>(`/api/ai/trace/${encodeURIComponent(id)}`, { signal: signal ?? controller?.signal });
    if (!open.value || epoch !== generation || id !== activeRun.value) return;
    const changed = !poll || JSON.stringify(next) !== JSON.stringify(detail.value);
    if (changed) detail.value = next;
    if (next.run.sessionId && session.value !== next.run.sessionId) {
      session.value = next.run.sessionId;
      if (!poll) await loadTurns();
      if (epoch !== generation) return;
    }
    if (!revision.value || !next.spans.some((item) => item.revision === revision.value)) revision.value = next.run.revision;
    if (!selected.value || !spans.value.some(({ spanId }) => spanId === selected.value)) {
      selected.value = (spans.value.find(traceFailed) ?? spans.value.find((node) => node.kind === 'llm') ?? spans.value[0])?.spanId ?? '';
    }
    error.value = '';
    if (!poll) updateUrl();
    schedule();
  } catch (cause) { if (epoch === generation && open.value) handleError(cause); }
}

async function loadTurns(append = false) {
  if (!session.value) return;
  const target = session.value;
  const page = await $fetch<TracePage<TraceTurn>>(`/api/ai/trace/sessions/${encodeURIComponent(target)}/turns`, {
    query: { ...filter.value, cursor: append ? turns.value?.nextCursor : undefined }, signal: controller?.signal,
  });
  if (target !== session.value || !open.value) return;
  turns.value = append ? { ...page, items: [...(turns.value?.items ?? []), ...page.items] } : page;
}

async function loadSessions(append = false) {
  if (append && busy.value) return;
  const epoch = generation;
  busy.value = true;
  error.value = '';
  try {
    const page = await $fetch<TracePage<TraceSession>>('/api/ai/trace/sessions', {
      query: { ...filter.value, cursor: append ? sessions.value?.nextCursor : undefined }, signal: controller?.signal,
    });
    if (!open.value || epoch !== generation) return;
    sessions.value = append ? { ...page, items: [...(sessions.value?.items ?? []), ...page.items] } : page;
    if (append) return;
    const first = page.items.find((item) => item.id === session.value || item.latestRunId === activeRun.value) ?? page.items[0];
    if (!session.value) session.value = first?.id ?? '';
    if (!activeRun.value && !queryText('session')) activeRun.value = first?.latestRunId ?? '';
    await Promise.all([loadTurns(), loadDetail(false, controller?.signal)]);
  } catch (cause) { if (open.value && epoch === generation) handleError(cause); }
  finally { if (epoch === generation) busy.value = false; }
}

function refresh() {
  halt();
  controller = new AbortController();
  void loadSessions();
}
function selectSession(item: TraceSession) {
  halt();
  controller = new AbortController();
  session.value = item.id; activeRun.value = ''; selected.value = ''; revision.value = undefined;
  detail.value = undefined; turns.value = undefined; level.value = 1;
  updateUrl();
  const epoch = generation;
  void loadTurns().catch((cause) => { if (epoch === generation) handleError(cause); });
}
function selectTurn(item: TraceTurn) {
  halt();
  controller = new AbortController();
  activeRun.value = item.runId; selected.value = ''; revision.value = item.revision; detail.value = undefined; level.value = 2;
  void loadDetail();
}
function selectSpan(item: TraceSpan) {
  selected.value = item.spanId;
  level.value = 3;
  updateUrl();
}
function resize(index: number, delta: number) {
  columnWidths.value[index] = Math.min(index === 2 ? 415 : 290, Math.max(index === 2 ? 270 : 165, (columnWidths.value[index] ?? 200) + delta));
}
watch(open, (value, before) => {
  if (import.meta.server) return;
  if (!value) {
    halt();
    if (!before) return;
    const { session: _session, span: _span, view: _view, revision: _rev, panel: _panel, branch: _branch, ...query } = route.query;
    void navigateTo({ path: '/ai', query }, { replace: true });
    return;
  }
  session.value = queryText('session');
  activeRun.value = queryText('run') || props.initialRun || '';
  selected.value = queryText('span');
  panel.value = ['input','output','execution','metadata'].includes(queryText('panel')) ? queryText('panel') : 'output';
  view.value = queryText('view') === 'flame' ? 'flame' : 'tree';
  revision.value = Number(queryText('revision')) || undefined;
  level.value = selected.value ? 3 : activeRun.value ? 2 : session.value ? 1 : 0;
  refresh();
}, { immediate: true });
watch(filter, () => {
  if (!open.value) return;
  session.value = ''; turns.value = undefined; activeRun.value = ''; selected.value = ''; detail.value = undefined; level.value = 0;
  refresh();
});
watch([panel, view], updateUrl);
watch(follow, (value) => { if (value && running.value) void loadDetail(true); else clearTimeout(timer); });
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/35" />
      <DialogContent class="fixed inset-0 z-[51] flex flex-col overflow-hidden border bg-card shadow-2xl sm:inset-3 sm:rounded-2xl">
        <DialogDescription class="sr-only">按会话和轮次检查实际运行的调用、时长及脱敏详情。</DialogDescription>
        <header class="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
          <UiButton v-if="level" size="sm" variant="ghost" class="min-[1440px]:hidden" aria-label="返回上一栏" @click="level--"><ArrowLeft aria-hidden="true" /></UiButton>
          <DialogTitle class="text-base font-semibold">调用历史</DialogTitle>
          <span class="text-xs text-muted-foreground">{{ sessions ? sessions.total + ' 个会话' : '读取会话' }}</span>
          <div class="ml-auto flex flex-wrap items-center gap-1">
            <UiButton size="sm" variant="ghost" :aria-pressed="follow" @click="follow = !follow">{{ error ? '失联' : !follow || hidden ? '跟进已暂停' : running ? '实时跟进' : '手动刷新' }}</UiButton>
            <UiButton size="sm" variant="outline" aria-label="刷新轨迹" :disabled="busy" @click="refresh"><RefreshCw aria-hidden="true" />刷新</UiButton>
            <DialogClose as-child><UiButton size="sm" variant="ghost" aria-label="关闭轨迹"><X aria-hidden="true" /></UiButton></DialogClose>
          </div>
        </header>
        <form class="flex shrink-0 flex-wrap items-end gap-2 border-b px-3 py-2" @submit.prevent="refresh">
          <UiTravelDate :model-value="since" label="起始日期" @update:model-value="since = $event; refresh()" />
          <UiTravelDate :model-value="until" :min="since || undefined" label="截止日期" @update:model-value="until = $event; refresh()" />
          <label class="grid gap-0.5 text-xs">模型标识<UiInput v-model="model" class="min-h-9 w-36" maxlength="120" @change="refresh" /></label>
          <p v-if="error" class="text-sm text-[var(--risk)]" role="alert">{{ error }}</p>
        </form>
        <div class="trace-explorer grid min-h-0 flex-1 overflow-hidden" :style="{ '--trace-columns': columns }">
          <section class="trace-column" :class="level !== 0 && 'hidden'" aria-label="会话">
            <h3 class="mb-2 text-sm font-semibold">会话</h3>
            <UiButton v-for="item in sessions?.items" :key="item.id" variant="ghost" size="sm" :aria-pressed="item.id === session"
              class="trace-row" :class="item.id === session && 'trace-selected'" @click="selectSession(item)">
              <span>{{ item.title }} · {{ item.id.slice(-6) }}</span><span class="trace-meta">{{ item.mode }} · {{ item.turnCount }} 轮 · {{ traceTime(item.updatedAt) }}</span>
            </UiButton>
            <UiButton v-if="sessions?.nextCursor" size="sm" variant="outline" @click="loadSessions(true)">更多会话</UiButton>
            <p v-if="sessions && !sessions.items.length" class="text-sm text-muted-foreground">没有匹配的会话</p>
          </section>
          <section class="trace-column" :class="level !== 1 && 'hidden'" aria-label="调用轮次">
            <h3 class="mb-2 text-sm font-semibold">调用轮次 <span v-if="turns" class="text-xs text-muted-foreground">{{ turns.total }}</span></h3>
            <UiButton v-for="item in turns?.items" :key="item.runId + ':' + item.revision" variant="ghost" size="sm"
              :aria-pressed="item.runId === activeRun && item.revision === revision" class="trace-row"
              :class="item.runId === activeRun && item.revision === revision && 'trace-selected'" @click="selectTurn(item)">
              <span>第 {{ item.turnNumber }} 轮 · {{ traceState[item.status] }}</span>
              <span class="trace-meta">{{ traceTime(item.startAt) }}{{ item.branchId ? ' · ' + item.branchId.slice(-6) : '' }}</span>
            </UiButton>
            <UiButton v-if="turns?.nextCursor" size="sm" variant="outline" @click="loadTurns(true).catch(handleError)">更多轮次</UiButton>
            <p v-if="!turns?.items.length" class="text-sm text-muted-foreground">选择会话查看轮次</p>
          </section>
          <section class="trace-column" :class="level !== 2 && 'hidden'" aria-label="调用与火焰图">
            <div v-if="detail" class="mb-3 grid gap-1">
              <span class="text-sm font-semibold">{{ traceState[detail.run.status] }} · {{ wall }}</span>
              <span class="trace-meta">{{ measured.length ? tokens + ' Token 实测 · ' + measured.length + '/' + modelCalls.length + ' 次调用' : 'Token 未采集' }}</span>
              <span v-if="detail.run.status === 'waiting_approval'" class="trace-meta">等待审批，当前可手动刷新</span>
              <UiChoice v-if="revisions.length > 1" :model-value="String(revision ?? '')" label="选择修订"
                :options="revisions.map((number) => ({ value: String(number), label: '修订 ' + number }))"
                @update:model-value="revision = Number($event); selected = spans[0]?.spanId ?? ''; updateUrl()" />
            </div>
            <div class="mb-2 flex gap-1">
              <UiButton size="sm" :variant="view === 'tree' ? 'secondary' : 'ghost'" :aria-pressed="view === 'tree'" @click="view = 'tree'">调用树</UiButton>
              <UiButton size="sm" :variant="view === 'flame' ? 'secondary' : 'ghost'" :aria-pressed="view === 'flame'" @click="view = 'flame'">火焰图</UiButton>
            </div>
            <AiTraceTree v-if="view === 'tree'" :spans="spans" :selected="selected" @select="selectSpan" />
            <AiTraceFlame v-else :spans="spans" :selected="selected" @select="selectSpan" />
          </section>
          <section class="trace-column" :class="level !== 3 && 'hidden'" aria-label="调用详情">
            <AiTraceInspector v-model:panel="panel" :span="span" :session-id="session" />
          </section>
          <UiResizeHandle v-for="(width, index) in columnWidths" :key="index"
            class="trace-resize hidden min-[1440px]:block" :style="{ left: columnWidths.slice(0, index + 1).reduce((a, b) => a + b, 0) + 'px' }"
            :label="'调整第 ' + (index + 1) + ' 栏'" :value="width" @resize="resize(index, $event)" @reset="columnWidths = [214,226,332]" />
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.trace-explorer { position: relative; }
.trace-column { min-width: 0; min-height: 0; overflow: auto; padding: 12px; border-inline-end: 1px solid var(--border); }
.trace-row { display: grid; width: 100%; height: auto; min-width: 0; margin-bottom: 4px; justify-content: stretch; gap: 0; text-align: left; white-space: normal; overflow-wrap: anywhere; }
.trace-selected { background: var(--coral-soft); outline: 1px solid var(--primary); outline-offset: -1px; }
.trace-meta { color: var(--muted-foreground); font-size: .6875rem; }
@media (min-width: 1440px) {
  .trace-explorer { grid-template-columns: var(--trace-columns); }
  .trace-column { display: block; }
}
</style>
