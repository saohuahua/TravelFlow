<script setup lang="ts">
import { ArrowDown, ArrowRight, BookOpen, BriefcaseBusiness, History, PanelRight, Sparkles } from 'lucide-vue-next';
import type { DemoTrip, Identity, RunReference, SessionDetail, SessionSummary } from '@travelflow/shared/protocol';
import { isRunActive } from '@travelflow/shared/run-state';
import { errorStatus } from '~/lib/ui';

const props = defineProps<{ kind: 'travel' | 'policy' }>();
const policy = props.kind === 'policy';
const path = policy ? '/ask' : '/agent';
const heading = policy ? '制度问答' : '差旅助手';
const historyLabel = policy ? '制度会话' : '差旅会话';
const route = useRoute();
const request = useRequestFetch();
const identity = useState<Identity | null>('identity');
const { data: sessions, error: listError, refresh: reloadSessions } = await useAsyncData(`${props.kind}-sessions`, () =>
  request<SessionSummary[]>(`/api/sessions?kind=${props.kind}`));
const { data: trips } = await useAsyncData(`${props.kind}-workspace-trips`, async () => policy ? [] : request<DemoTrip[]>('/api/trips'), { immediate: !policy });
const { snapshot, connection, unsupported, start, stop, retry } = useRunStream();
const session = shallowRef<SessionDetail | null>(null);
const draft = ref('');
const mounted = ref(false);
const historyOpen = ref(false);
const selecting = ref(false);
const sending = ref(false);
const selectionError = ref('');
const submitError = ref('');
const nearBottom = ref(true);
const scroll = useTemplateRef('scroll');
const composer = useTemplateRef('composer');

const queryString = (value: unknown) => typeof value === 'string' && value.length <= 160 ? value : undefined;
const sessionId = computed(() => queryString(route.query.session));
const branchId = computed(() => queryString(route.query.branch));
const runId = computed(() => queryString(route.query.run));
const tripId = computed(() => session.value?.tripId ?? queryString(route.query.trip));
const currentTrip = computed(() => tripId.value ? trips.value?.find(({ id }) => id === tripId.value) : trips.value?.[0]);
const running = computed(() => snapshot.value?.status === 'running');
const turns = computed(() => {
  const current = snapshot.value;
  if (!current) return [];
  const earlier = session.value?.policyHistory ?? [];
  const index = earlier.findIndex(({ runId }) => runId === current.runId);
  const preceding = index >= 0 ? earlier.slice(0, index) : current.runId === session.value?.latestRunId ? earlier : [];
  return [...preceding, current];
});
const blocked = computed(() => selecting.value || !!selectionError.value || connection.value === 'connecting'
  || connection.value === 'recovering' || (snapshot.value ? isRunActive(snapshot.value.status) : Boolean(runId.value)));
const viewKey = computed(() => sessionId.value ?? `new:${queryString(route.query.trip) ?? ''}`);
const draftsKey = computed(() => `travelflow:draft:${identity.value?.tenantId}:${identity.value?.actorId}:${policy ? 'policy:' : ''}${viewKey.value}`);

let selection = 0;
let selectionLookup: AbortController | undefined;
let attempt: { draft: string; view: string; sessionKey: string; runKey: string;
  body?: { sessionId: string; branchId: string; expectedHeadId: string | null; input: string; kind?: 'policy' } } | undefined;

function loadDraft(key: string) {
  try { draft.value = window.sessionStorage.getItem(key) ?? ''; } catch { draft.value = ''; }
}

onMounted(() => { loadDraft(draftsKey.value); mounted.value = true; });
watch(draftsKey, (key) => { if (mounted.value) loadDraft(key); });
watch(draft, (value) => {
  if (!mounted.value) return;
  try { window.sessionStorage.setItem(draftsKey.value, value); } catch { /* The draft remains in memory. */ }
}, { flush: 'sync' });

async function loadSelection() {
  const epoch = ++selection;
  const id = sessionId.value;
  const branch = branchId.value;
  const run = runId.value;
  selectionLookup?.abort();
  stop();
  session.value = null;
  selectionError.value = '';
  submitError.value = '';
  nearBottom.value = true;
  selecting.value = Boolean(id);
  if (!id) {
    if (branch || run) selectionError.value = '链接缺少对应的差旅会话。';
    return;
  }

  const controller = new AbortController();
  selectionLookup = controller;
  try {
    const selected = await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`, { signal: controller.signal });
    if (epoch !== selection) return;
    if (selected.kind !== props.kind || (branch && branch !== selected.branchId)) {
      selectionError.value = '这个会话分支无法打开。';
      return;
    }
    session.value = selected;
    const latest = run ?? selected.latestRunId;
    if (latest) start({ runId: latest, sessionId: selected.id, branchId: selected.branchId });
  } catch (cause) {
    if (!controller.signal.aborted && epoch === selection) {
      selectionError.value = errorStatus(cause) === 404 ? '这个会话不存在或当前账号无法查看。' : '暂时无法读取会话。';
    }
  } finally {
    if (epoch === selection) selecting.value = false;
  }
}

watch([mounted, sessionId, branchId, runId], () => { if (mounted.value) void loadSelection(); });
onScopeDispose(() => selectionLookup?.abort());

function newSession() {
  historyOpen.value = false;
  return navigateTo({ path, query: currentTrip.value ? { trip: currentTrip.value.id } : {} });
}

function choose(item: SessionSummary) {
  historyOpen.value = false;
  return navigateTo({ path, query: {
    session: item.id, branch: item.branchId, ...(item.latestRunId ? { run: item.latestRunId } : {}),
  } });
}

async function send() {
  const value = draft.value.trim();
  if (!value || blocked.value || sending.value) return;
  const view = viewKey.value;
  const epoch = selection;
  const id = sessionId.value;
  const linkedTrip = policy ? undefined : tripId.value;
  const submission = attempt?.draft === value && attempt.view === view ? attempt : {
    draft: value, view, sessionKey: crypto.randomUUID(), runKey: crypto.randomUUID(),
  };
  attempt = submission;
  sending.value = true;
  submitError.value = '';
  try {
    if (!submission.body) {
      const target = id
        ? await $fetch<SessionSummary>(`/api/sessions/${encodeURIComponent(id)}`)
        : await $fetch<SessionSummary>('/api/sessions', {
          method: 'POST', body: { kind: props.kind, ...(linkedTrip ? { tripId: linkedTrip } : {}) },
          headers: { 'Idempotency-Key': submission.sessionKey },
        });
      if (selection !== epoch) return;
      submission.body = { sessionId: target.id, branchId: target.branchId, expectedHeadId: target.headId, input: value,
        ...(policy ? { kind: 'policy' } : {}) };
    }
    const ref = await $fetch<RunReference>('/api/runs', {
      method: 'POST', body: submission.body, headers: { 'Idempotency-Key': submission.runKey },
    });
    if (selection !== epoch) return;
    if (draft.value.trim() === value) draft.value = '';
    attempt = undefined;
    await navigateTo({ path, query: { session: submission.body.sessionId, branch: submission.body.branchId, run: ref.runId } });
    void reloadSessions();
  } catch (cause) {
    if (selection !== epoch) return;
    if (errorStatus(cause) === 409) {
      attempt = undefined;
      await loadSelection();
      submitError.value = '会话已经更新，请查看最新状态后再发送。';
    } else { submitError.value = '消息暂未发送，请重试。'; }
  } finally { sending.value = false; }
}

function scrollToBottom() {
  if (scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight;
  nearBottom.value = true;
}

function onScroll() {
  const node = scroll.value;
  if (node) nearBottom.value = node.scrollHeight - node.clientHeight - node.scrollTop < 64;
}

watch(() => snapshot.value?.lastSeq, () => { if (nearBottom.value) scrollToBottom(); }, { flush: 'post' });

function useSuggestion() {
  draft.value = policy ? '深圳 P5 酒店住宿限额是多少？' : '会议延期两天，帮我看下行程受哪些影响。';
  composer.value?.focus();
}
</script>

<template>
  <div class="agent-grid">
    <aside class="agent-history" :aria-label="historyLabel">
      <h2 class="mb-4 text-sm font-semibold">{{ historyLabel }}</h2>
      <AgentSessionList :sessions="sessions ?? []" :selected="sessionId" :error="Boolean(listError)"
        @choose="choose" @create="newSession" @retry="reloadSessions()" />
    </aside>

    <section class="agent-main" aria-labelledby="assistant-heading">
      <header class="flex min-h-[4.5rem] shrink-0 items-center gap-2 border-b border-border px-4 py-2.5 sm:gap-3 sm:px-6">
        <UiAdaptivePanel v-model:open="historyOpen" :title="historyLabel" description="打开已有会话或创建新会话">
          <template #trigger>
            <UiButton class="agent-history-button" variant="ghost" size="icon" aria-label="打开会话列表"><History aria-hidden="true" /></UiButton>
          </template>
          <AgentSessionList :sessions="sessions ?? []" :selected="sessionId" :error="Boolean(listError)" @choose="choose" @create="newSession" @retry="reloadSessions()" />
        </UiAdaptivePanel>
        <div class="min-w-0 flex-1">
          <h1 id="assistant-heading" class="truncate text-lg font-bold tracking-tight sm:text-xl">{{ heading }}</h1>
          <p class="text-xs text-muted-foreground">{{ snapshot?.mode === 'live' ? '实时检索' : '模拟模式' }}</p>
        </div>
        <UiButton v-if="policy" as-child variant="outline"><NuxtLink to="/policies"><BookOpen aria-hidden="true" />制度库</NuxtLink></UiButton>
        <UiAdaptivePanel v-else title="行程信息" description="查看本次对话的差旅上下文和预算">
          <template #trigger>
            <UiButton variant="outline" size="icon" aria-label="行程信息"><PanelRight aria-hidden="true" /></UiButton>
          </template>
          <TripSummary v-if="currentTrip" :trip="currentTrip" compact />
          <p v-else class="text-sm text-muted-foreground">暂无行程信息</p>
        </UiAdaptivePanel>
      </header>

      <div ref="scroll" class="agent-scroll" @scroll.passive="onScroll">
        <div v-if="selecting || connection === 'connecting'" class="px-5 py-4 text-sm text-muted-foreground" role="status">正在读取会话…</div>
        <div v-else-if="selectionError" class="agent-message-width grid justify-items-start gap-3 py-8" role="alert">
          <p class="text-sm">{{ selectionError }}</p><UiButton variant="outline" @click="newSession">开启新会话</UiButton>
        </div>
        <div v-else-if="!snapshot && connection === 'idle'" class="agent-message-width agent-empty">
          <span class="grid size-12 place-items-center rounded-2xl bg-[var(--coral-soft)] text-primary"><component :is="policy ? BookOpen : Sparkles" class="size-6" aria-hidden="true" /></span>
          <h2 class="mt-4 text-xl font-semibold tracking-tight sm:text-2xl">{{ policy ? '想查哪条差旅制度？' : '今天要处理哪项差旅？' }}</h2>
          <button class="mt-4 inline-flex max-w-full items-center gap-3 rounded-xl border border-border px-3.5 py-3 text-left text-sm hover:border-primary" type="button" @click="useSuggestion">
            <span>{{ policy ? '深圳 P5 酒店住宿限额是多少？' : '会议延期两天，帮我看下行程受哪些影响' }}</span><ArrowRight class="size-4 shrink-0 text-primary" aria-hidden="true" />
          </button>
        </div>
        <div v-if="snapshot" class="agent-message-width grid content-start gap-4 py-5 sm:gap-6">
          <template v-for="turn in turns" :key="turn.runId">
            <div v-for="message in turn.messages" :key="message.id" class="flex items-start gap-2.5" :class="message.role === 'user' ? 'justify-end' : ''">
              <span v-if="message.role === 'assistant'" class="grid size-8 shrink-0 place-items-center rounded-xl bg-[var(--coral-soft)] text-primary"><Sparkles class="size-4" aria-hidden="true" /></span>
              <div class="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-[1.75] whitespace-pre-wrap break-words sm:text-base"
                :class="message.role === 'user' ? 'bg-muted' : 'px-0'">
                <span class="sr-only">{{ message.role === 'user' ? '你：' : `${heading}：` }}</span>{{ message.text }}
              </div>
            </div>
            <AgentRunBlock v-for="block in turn.blocks" :key="block.id" :block="block" />
          </template>
          <p v-if="unsupported" class="text-sm text-muted-foreground" role="status">当前无法显示部分卡片。</p>
          <p v-if="snapshot.status === 'interrupted' || snapshot.status === 'failed'" class="text-sm text-[var(--risk)]" role="status">
            {{ snapshot.status === 'interrupted' ? '服务重启使本次运行中断。' : '本次运行失败。' }} 已保留会话，可以重新发送。
          </p>
        </div>
      </div>

      <footer class="agent-message-width shrink-0 bg-background pt-2 pb-3 sm:pb-4">
        <div v-if="!nearBottom" class="mb-2 flex justify-center"><UiButton variant="outline" @click="scrollToBottom"><ArrowDown aria-hidden="true" />查看最新消息</UiButton></div>
        <p v-if="connection === 'recovering'" class="mb-2 text-sm text-muted-foreground" role="status">正在恢复连接…</p>
        <div v-else-if="connection === 'error'" class="mb-2 flex items-center gap-2 text-sm text-[var(--risk)]" role="status">
          无法读取运行状态<UiButton variant="outline" @click="retry">重新连接</UiButton>
        </div>
        <p v-else-if="running" class="mb-2 text-sm text-muted-foreground" role="status">{{ policy ? '正在核对制度…' : '正在核对行程…' }}</p>
        <p v-if="submitError" class="mb-2 text-sm text-[var(--risk)]" role="alert">{{ submitError }}</p>
        <AgentPromptInput ref="composer" v-model="draft" :blocked="blocked" :pending="sending"
          :label="policy ? '制度问题' : undefined" :placeholder="policy ? '输入要查询的差旅制度…' : undefined" @send="send" />
      </footer>
    </section>

    <aside v-if="policy" class="agent-context" aria-label="制度原文">
      <h2 class="mb-4 flex items-center gap-2 text-sm font-semibold"><BookOpen class="size-4" aria-hidden="true" />制度原文</h2>
      <p class="text-sm text-muted-foreground">回答引用的条款可以打开原文核对。</p>
    </aside>
    <aside v-else class="agent-context" aria-label="当前差旅">
      <h2 class="mb-4 flex items-center gap-2 text-sm font-semibold"><BriefcaseBusiness class="size-4" aria-hidden="true" />当前差旅</h2>
      <TripSummary v-if="currentTrip" :trip="currentTrip" compact />
      <p v-else class="text-sm text-muted-foreground">暂无行程信息</p>
    </aside>
  </div>
</template>
