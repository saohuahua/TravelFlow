<script setup lang="ts">
import { routeInput } from '@travelflow/shared/assistant';
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, BriefcaseBusiness, History, PanelRight, Sparkles } from 'lucide-vue-next';
import type { EmployeeAllowances, PolicySource } from '@travelflow/shared/policy';
import type { AgentUIBlock, DemoTrip, Identity, RunReference, RunSnapshot, RunTrajectoryView, SessionDetail, SessionSummary } from '@travelflow/shared/protocol';
import type { TripOverview, TripSteering } from '@travelflow/shared/trip';
import { ensureParts, isRunActive } from '@travelflow/shared/run-state';
import { errorPayload, errorStatus, money, moneyChange, runErrorMessage } from '~/lib/ui';

const props = defineProps<{ kind: 'travel' | 'policy' }>();
const policy = props.kind === 'policy';
const path = policy ? '/ask' : '/agent';
const heading = policy ? '制度问答' : '差旅助手';
const historyLabel = policy ? '制度会话' : '差旅会话';
const route = useRoute();
const request = useRequestFetch();
const identity = useState<Identity | null>('identity');
const sessionsQuery = useAsyncData(`${props.kind}-sessions`, () => request<SessionSummary[]>(`/api/sessions?kind=${props.kind}`));
const tripsQuery = useAsyncData(`${props.kind}-workspace-trips`, () => request<DemoTrip[]>('/api/trips'), { immediate: !policy });
const allowanceQuery = useAsyncData(`${props.kind}-allowances`, () => request<EmployeeAllowances>('/api/me/allowances'));
const { data: sessions, error: listError, refresh: reloadSessions } = sessionsQuery;
const { data: trips } = tripsQuery;
const { data: allowances } = allowanceQuery;
const { snapshot, connection, unsupported, start, stop, retry } = useRunStream();
const session = shallowRef<SessionDetail | null>(null);
const draft = ref('');
const mounted = ref(false);
const historyOpen = ref(false);
const contextTab = ref<'context' | 'trajectory'>('context');
const selecting = ref(false);
const sending = ref(false);
const steering = ref(false);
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
const listedTrip = computed(() => tripId.value ? trips.value?.find(({ id }) => id === tripId.value) : trips.value?.length === 1 ? trips.value[0] : undefined);

const overviewId = computed(() => policy || (sessionId.value && !session.value) ? undefined : tripId.value ?? listedTrip.value?.id);
const overviewQuery = useAsyncData(
  () => `${props.kind}-trip-overview-${overviewId.value ?? 'none'}`,
  async () => overviewId.value ? request<TripOverview>(`/api/trips/${encodeURIComponent(overviewId.value)}/overview`) : null,
);
await Promise.all([sessionsQuery, tripsQuery, allowanceQuery, overviewQuery]);
const tripOverview = computed(() => overviewQuery.data.value?.trip.id === overviewId.value ? overviewQuery.data.value : null);
const currentTrip = computed(() => tripOverview.value?.trip ?? (overviewId.value ? listedTrip.value : undefined));
const staleContext = ref(false);
let refreshEpoch = 0;
let lastReceipt = '';
const receipt = computed(() => snapshot.value?.approvals.map(a => a.actionId + '/' + a.status).join(','));
async function refreshContext() {
  const epoch = ++refreshEpoch;
  const key = receipt.value;
  const scope = selection;
  const id = overviewId.value;
  clearNuxtData('employee-home');
  await Promise.allSettled([tripsQuery.refresh(), overviewQuery.refresh()]);
  if (epoch !== refreshEpoch || scope !== selection || id !== overviewId.value) return;
  staleContext.value = !!(tripsQuery.error.value || overviewQuery.error.value || !tripOverview.value);
  if (!staleContext.value) lastReceipt = key ?? '';
}
watch(receipt, (key) => {
  if (!key || policy || key === lastReceipt) return;
  clearNuxtData('employee-home');
  const actions = snapshot.value?.approvals ?? [];
  if (!actions.some(a => a.status !== 'pending')) return;
  const submitted = actions.find(a => a.requiredCapability === 'trip.change.submit');
  const change = submitted && tripOverview.value?.changeRequests.find(c => c.submittedActionId === submitted.actionId);
  const latest = actions.at(-1);
  if (!staleContext.value && change && latest && change.status === (latest.status === 'applied' ? 'approved' : latest.status)) {
    lastReceipt = key;
    return;
  }
  void refreshContext();
});
function resumePending() {
  if (!document.hidden && snapshot.value?.status === 'waiting_approval') retry();
}
onMounted(() => document.addEventListener('visibilitychange', resumePending));
onScopeDispose(() => document.removeEventListener('visibilitychange', resumePending));

const activeTrajectory = shallowRef<RunTrajectoryView | null>(null);
watch([() => snapshot.value?.runId, () => snapshot.value?.revision, () => snapshot.value?.status,
  () => contextTab.value === 'trajectory' && snapshot.value?.status === 'running'],
async ([id, revision, status, showRunning], _, cleanup) => {
  activeTrajectory.value = null;
  if (!id || (status === 'running' && !showRunning)) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const result = await $fetch<RunTrajectoryView>(`/api/runs/${encodeURIComponent(id)}/trajectory`, { signal: controller.signal });
    if (!controller.signal.aborted && result.revision === revision) activeTrajectory.value = result;
  } catch { /* Snapshot progress remains available. */ }
});

const running = computed(() => snapshot.value?.status === 'running');
const actionable = computed(() => !policy && !!snapshot.value && !selecting.value && !selectionError.value && !unsupported.value
  && (connection.value === 'idle' || connection.value === 'live') && snapshot.value.mode !== 'replay'
  && snapshot.value.sessionId === session.value?.id && snapshot.value.branchId === session.value?.branchId
  && snapshot.value.runId === session.value?.latestRunId);
const editableTrial = computed(() => actionable.value
  && snapshot.value?.status === 'succeeded' && !snapshot.value.approvals.some(({ status }) => status === 'applied' || status === 'pending'));
const canSteer = computed(() => actionable.value && snapshot.value && snapshot.value.runId === session.value?.latestRunId
  && (snapshot.value.status === 'running' || (editableTrial.value
    && snapshot.value.blocks.some(({ kind }) => kind === 'scenario_compare' || kind === 'missing_information'))));

const steeringKey = useCommandKey();
const adjustedHotel = ref<'A' | 'B'>();
let pendingQuote: { run: string; revision: number; scenario: 'A' | 'B' } | undefined;
watch([() => snapshot.value?.revision, () => snapshot.value?.status], async () => {
  const target = pendingQuote;
  if (!target || snapshot.value?.runId !== target.run || snapshot.value.revision !== target.revision
    || snapshot.value.status !== 'succeeded') return;
  pendingQuote = undefined;
  await nextTick();
  scroll.value?.querySelector<HTMLElement>('[data-hotel="' + target.scenario + '"]')?.focus();
}, { flush: 'post' });
async function adjustTrial(intent: TripSteering['intent']) {
  const current = snapshot.value;
  if (!canSteer.value || !current || steering.value) return;
  const epoch = selection;
  if (intent.kind === 'hotel_quote') {
    adjustedHotel.value = intent.scenario;
    pendingQuote = { run: current.runId, revision: current.revision + 1, scenario: intent.scenario };
  }
  steering.value = true;
  submitError.value = '';
  try {
    await $fetch(`/api/runs/${encodeURIComponent(current.runId)}/steering`, { method: 'POST',
      headers: { 'Idempotency-Key': steeringKey([current.runId, current.revision, intent]) }, body: { expectedRevision: current.revision, intent } });
    if (selection === epoch && snapshot.value?.runId === current.runId) {
      consultation.value = null;
      retry();
    }
  } catch (cause) {
    if (selection !== epoch || snapshot.value?.runId !== current.runId) return;
    pendingQuote = undefined;
    const status = errorStatus(cause);
    const payload = errorPayload(cause);
    submitError.value = status === 422 ? '请先提供有效的会议延期日期。'
      : status === 409 ? '行程或试算已更新，请核对最新状态后再调整。'
      : payload?.code === 'MODEL_UNCONFIGURED' ? (payload.message || runErrorMessage('MODEL_UNCONFIGURED'))
      : '调整暂未送达，请重试。';
    if (status === 409 || status === 410) retry();
  } finally { steering.value = false; }
}

async function cancelTrial() {
  const current = snapshot.value;
  if (!actionable.value || !current || !running.value || steering.value) return;
  steering.value = true;
  submitError.value = '';
  try {
    await $fetch(`/api/runs/${encodeURIComponent(current.runId)}/cancel`, { method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() }, body: { expectedRevision: current.revision } });
    if (snapshot.value?.runId === current.runId) retry();
  } catch (cause) {
    if (snapshot.value?.runId !== current.runId) return;
    submitError.value = errorStatus(cause) === 409 ? '这轮试算已结束。' : '暂时无法取消，请重试。';
    retry();
  } finally { steering.value = false; }
}

interface RenderTurn {
  runId: string;
  parts?: RunSnapshot['parts'];
  messages: RunSnapshot['messages'];
  blocks: AgentUIBlock[];
  status: RunSnapshot['status'];
  mode: RunSnapshot['mode'];
  revision: number;
  toolCalls?: RunSnapshot['toolCalls'];
  retrievalStages?: RunSnapshot['retrievalStages'];
}

const turns = computed<RenderTurn[]>(() => {
  const current = snapshot.value;
  if (!current) return [];
  const earlier: RenderTurn[] = (session.value?.policyHistory ?? []).map((item) => ({
    ...item, status: 'succeeded', mode: current.mode, revision: 1,
  }));
  const travelEarlier: RenderTurn[] = (session.value?.travelHistory ?? []).map((item) => ({ ...item }));
  const combined = policy ? earlier : travelEarlier;
  const index = combined.findIndex(({ runId }) => runId === current.runId);
  const preceding = index >= 0 ? combined.slice(0, index) : current.runId === session.value?.latestRunId ? combined : [];
  return [...preceding, current];
});

const orderedTurns = computed(() => turns.value.map(turn => {
  const messages = new Map(turn.messages.map(m => [m.id, m]));
  const blocks = new Map(turn.blocks.map(b => [b.id, b]));
  const parts = ensureParts(turn).map(p => ({
    key: [turn.runId, p.revision, p.kind, p.id].join('/'),
    message: p.kind === 'message' ? messages.get(p.id) : undefined,
    block: p.kind === 'block' ? blocks.get(p.id) : undefined,
  })).filter(p => p.message || (p.block && p.block.kind !== 'execution_progress'));
  return { ...turn, ordered: parts };
}));

const activeScenarios = computed(() => {
  const block = snapshot.value?.blocks.find((item): item is Extract<AgentUIBlock, { kind: 'scenario_compare' }> =>
    item.kind === 'scenario_compare');
  return block?.data.scenarios ?? [];
});

const activeImpact = computed(() => {
  const block = snapshot.value?.blocks.find((item): item is Extract<AgentUIBlock, { kind: 'trip_change_impact' }> =>
    item.kind === 'trip_change_impact');
  return block?.data;
});

const funnelStages = computed(() => {
  if (activeTrajectory.value?.retrievalFunnel.length) return activeTrajectory.value.retrievalFunnel;
  return (snapshot.value?.retrievalStages ?? []).map((item) => ({
    stage: item.stage,
    count: item.count,
    errorCode: item.errorCode,
  }));
});

const citedSources = computed(() => {
  const byAnchor = new Map<string, PolicySource>();
  for (const turn of turns.value) {
    for (const block of turn.blocks) {
      if (block.kind !== 'policy_evidence') continue;
      for (const ref of block.data.refs) if (!byAnchor.has(ref.anchorId)) byAnchor.set(ref.anchorId, ref);
    }
  }
  return [...byAnchor.values()];
});

const quickPrompts = computed(() => policy
  ? [
      '2025-12-31 P5 深圳住宿限额是多少？',
      'P5 深圳酒店 2025-12-31 入住，2026-01-02 退房，每晚住宿限额多少？',
      '打车和餐补报销需要保留什么凭证？',
    ]
  : [
      '会议延期两天，但保留原机票',
      '会议改到 2026-12-04，帮我试算方案',
      '目前行程有哪些已预订费用和预算？',
    ]);

const blocked = computed(() => snapshot.value?.mode === 'replay' || connection.value === 'error' || steering.value || selecting.value || !!selectionError.value || connection.value === 'connecting'
  || connection.value === 'recovering' || (snapshot.value
    ? (policy ? isRunActive(snapshot.value.status) : snapshot.value.status === 'running') : Boolean(runId.value)));
const viewKey = computed(() => sessionId.value ? `${sessionId.value}:${branchId.value ?? ''}` : `new:${queryString(route.query.trip) ?? ''}`);
const draftsKey = computed(() => `travelflow:draft:${identity.value?.tenantId}:${identity.value?.actorId}:${policy ? 'policy:' : ''}${viewKey.value}`);

let selection = 0;
let selectionLookup: AbortController | undefined;
let attempt: { draft: string; view: string; sessionKey: string; runKey: string;
  body?: { sessionId: string; branchId: string; expectedHeadId: string | null; input: string; kind?: 'policy'; retryOfRunId?: string; replaceActionId?: string } } | undefined;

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
  consultation.value = null;
  replacement.value = null;
  attempt = undefined;
  refreshEpoch++;
  pendingQuote = undefined;
  adjustedHotel.value = undefined;
  lastReceipt = '';
  staleContext.value = false;
  const id = sessionId.value;
  const branch = branchId.value;
  const run = runId.value;
  selectionLookup?.abort();
  stop();
  session.value = null;
  activeTrajectory.value = null;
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
    const selected = await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(id)}`, { query: { branch }, signal: controller.signal });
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

watch([mounted, sessionId, branchId, runId, () => identity.value?.actorId, () => identity.value?.tenantId], () => { if (mounted.value) void loadSelection(); });
onScopeDispose(() => selectionLookup?.abort());

watch([() => snapshot.value?.status, () => snapshot.value?.revision], ([status, revision], [before]) => {
  const current = snapshot.value;
  if (!current || status === 'running') return;
  // Fast steering can go straight from succeeded to succeeded on the next revision.
  const stored = session.value?.travelHistory?.find(t => t.runId === current.runId);
  if (!before && (policy || (stored?.status === status && stored?.revision === revision))) return;
  void reloadSessions();
  if (policy || status !== 'succeeded' || current.runId !== session.value?.latestRunId) return;
  const epoch = selection;
  void $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(current.sessionId)}`, { query: { branch: current.branchId } })
    .then((updated) => { if (epoch === selection && snapshot.value?.lastSeq === current.lastSeq) session.value = updated; }, () => {});
});

function chooseBranch(branch: string, run?: string) {
  if (!session.value) return;
  return navigateTo({ path, query: { session: session.value.id, branch, ...(run ? { run } : {}) } });
}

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

const preview = shallowRef<{ scenario: string; runId: string; revision: number }>();
function previewDecision(scenario: string) {
  const run = snapshot.value;
  if (run && editableTrial.value) preview.value = { scenario, runId: run.runId, revision: run.revision };
}
const consultation = shallowRef<{ question: string; kind: ReturnType<typeof routeInput>; trip?: string } | null>(null);
const replacement = ref<{ text: string; action: string } | null>(null);
watch(draft, () => { replacement.value = null; });
async function send(overrideText?: string, retryOfRunId?: string, replaceActionId?: string) {
  const value = (typeof overrideText === 'string' ? overrideText : draft.value).trim();
  if (!value || blocked.value || sending.value) return;
  const kind = routeInput(value);
  const pending = snapshot.value?.approvals.find(a => a.status === 'pending');
  if (!policy && kind === 'change' && !tripId.value && trips.value?.length !== 1) {
    consultation.value = { question: value, kind };
    await nextTick();
    scrollToBottom();
    return;
  }
  const quick = policy ? ['help', 'upload', 'stay'] : ['budget', 'pool', 'claim', 'approval', 'trip', 'upload', 'help', 'stay', 'decision'];
  if (!retryOfRunId && quick.includes(kind)) {
    consultation.value = { question: value, kind, trip: tripId.value ?? (trips.value?.length === 1 ? trips.value[0]?.id : undefined) };
    if (!overrideText) draft.value = '';
    submitError.value = '';
    await nextTick();
    scroll.value?.querySelector('[aria-label="只读查询"]')?.scrollIntoView({ block: 'start' });
    return;
  }
  if (pending && pending.actionId !== replaceActionId) {
    if (kind === 'change') replacement.value = { text: value, action: pending.actionId };
    else submitError.value = '当前申请正在审批。可查询预算和进度，其他问题请另开会话。';
    return;
  }
  consultation.value = null;
  replacement.value = null;
  const view = viewKey.value;
  const epoch = selection;
  const id = sessionId.value;
  const linkedTrip = policy ? undefined : tripId.value ?? (trips.value?.length === 1 ? trips.value[0]?.id : undefined);
  const submission = attempt?.draft === value && attempt.view === view && attempt.body?.replaceActionId === replaceActionId && !retryOfRunId ? attempt : {
    draft: value, view, sessionKey: crypto.randomUUID(), runKey: crypto.randomUUID(),
  };
  attempt = submission;
  sending.value = true;
  submitError.value = '';
  try {
    if (!submission.body) {
      const target = id
        ? await $fetch<SessionSummary>(`/api/sessions/${encodeURIComponent(id)}`, { query: { branch: branchId.value } })
        : await $fetch<SessionSummary>('/api/sessions', {
          method: 'POST', body: { kind: props.kind, ...(linkedTrip ? { tripId: linkedTrip } : {}) },
          headers: { 'Idempotency-Key': submission.sessionKey },
        });
      if (selection !== epoch) return;
      submission.body = { sessionId: target.id, branchId: target.branchId, expectedHeadId: target.headId, input: value, replaceActionId,
        ...(policy ? { kind: 'policy' } : {}), ...(retryOfRunId ? { retryOfRunId } : {}) };
    }
    const ref = await $fetch<RunReference>('/api/runs', {
      method: 'POST', body: submission.body, headers: { 'Idempotency-Key': submission.runKey },
    });
    if (selection !== epoch) return;
    if (!overrideText && draft.value.trim() === value) draft.value = '';
    attempt = undefined;
    await navigateTo({ path, query: { session: submission.body.sessionId, branch: submission.body.branchId, run: ref.runId } });
    void reloadSessions();
  } catch (cause) {
    if (selection !== epoch) return;
    if (errorStatus(cause) === 409) {
      attempt = undefined;
      await loadSelection();
      submitError.value = '会话已经更新，请查看最新状态后再发送。';
    } else {
      const payload = errorPayload(cause);
      if (payload?.code === 'MODEL_UNCONFIGURED') {
        attempt = undefined;
        submitError.value = payload.message || runErrorMessage('MODEL_UNCONFIGURED');
      } else {
        submitError.value = payload?.message || '消息暂未发送，请重试。';
      }
    }
  } finally { sending.value = false; }
}

function resendLastPrompt() {
  const current = snapshot.value;
  if (!current || (current.status !== 'failed' && current.status !== 'interrupted')) return;
  const lastUser = [...current.messages].reverse().find((m) => m.role === 'user')?.text;
  if (lastUser) void send(lastUser, current.runId);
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

function fillSuggestion(text: string) {
  draft.value = text;
  composer.value?.focus();
}

function useSuggestion() {
  fillSuggestion(policy ? '深圳 P5 酒店住宿限额是多少？' : '会议延期两天，帮我看下行程受哪些影响。');
}
</script>

<template>
  <div class="agent-grid">
    <aside class="agent-history" :aria-label="historyLabel">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-sm font-semibold">{{ historyLabel }}</h2>
        <span v-if="sessions?.length" class="text-xs text-muted-foreground tabular-nums">{{ sessions.length }}</span>
      </div>
      <AgentSessionList :sessions="sessions ?? []" :selected="sessionId" :error="Boolean(listError)"
        @choose="choose" @create="newSession" @retry="reloadSessions()" />
    </aside>

    <section class="agent-main" aria-labelledby="assistant-heading">
      <header class="flex min-h-[4.25rem] shrink-0 items-center gap-2 border-b border-border px-4 py-2 sm:gap-3 sm:px-6">
        <UiAdaptivePanel v-model:open="historyOpen" :title="historyLabel" description="打开已有会话或创建新会话">
          <template #trigger>
            <UiButton class="agent-history-button" variant="ghost" size="icon" aria-label="打开会话列表"><History aria-hidden="true" /></UiButton>
          </template>
          <AgentSessionList :sessions="sessions ?? []" :selected="sessionId" :error="Boolean(listError)" @choose="choose" @create="newSession" @retry="reloadSessions()" />
        </UiAdaptivePanel>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <h1 id="assistant-heading" class="truncate text-lg font-bold tracking-tight sm:text-xl">{{ heading }}</h1>
            <span class="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {{ snapshot?.mode === 'live' ? '在线模型' : snapshot?.mode === 'replay' ? '只读回放' : '本地基线' }}
            </span>
          </div>
          <p v-if="!policy && currentTrip" class="truncate text-xs text-muted-foreground">
            {{ currentTrip.id }} · {{ currentTrip.title }}
          </p>
          <p v-else-if="policy && identity" class="truncate text-xs text-muted-foreground">
            {{ identity.department }} · {{ identity.level }}
          </p>
        </div>

        <AgentBranches v-if="!policy && session && snapshot?.mode !== 'replay'" :key="session.branchId" :session="session" @choose="chooseBranch" @created="chooseBranch" />
        <template v-if="policy">
          <UiAdaptivePanel title="制度参考" description="查看个人常用差旅标准与当前会话引用条款">
            <template #trigger>
              <UiButton variant="outline" size="icon" aria-label="制度参考" class="min-[1330px]:hidden"><PanelRight aria-hidden="true" /></UiButton>
            </template>
            <div class="grid gap-4">
              <NuxtLink to="/policies?tab=knowledge" class="justify-self-start text-sm font-medium text-primary hover:underline">从知识文档找依据</NuxtLink>
              <div v-if="funnelStages.length" class="rounded-xl border border-border p-3.5">
                <p class="mb-2.5 text-xs font-semibold text-muted-foreground">本轮检索漏斗</p>
                <PolicyRagFunnel :stages="funnelStages" />
              </div>
              <div v-if="allowances?.items.length" class="overflow-hidden rounded-xl border border-border">
                <div class="border-b border-border bg-muted/40 px-3.5 py-2 text-xs font-semibold text-muted-foreground">个人差标速查</div>
                <ul class="divide-y divide-border text-sm">
                  <li v-for="item in allowances.items" :key="item.id" class="flex items-center justify-between gap-2 px-3.5 py-2">
                    <span>{{ item.label }}</span>
                    <NuxtLink :to="{ path: '/policies', query: { version: item.source.versionId, anchor: item.source.anchorId } }"
                      class="font-semibold text-primary tabular-nums hover:underline">{{ item.limitText }}</NuxtLink>
                  </li>
                </ul>
              </div>
              <div v-if="citedSources.length" class="overflow-hidden rounded-xl border border-border">
                <div class="border-b border-border bg-muted/40 px-3.5 py-2 text-xs font-semibold text-muted-foreground">本轮引用条目</div>
                <ul class="divide-y divide-border text-xs">
                  <li v-for="refItem in citedSources" :key="refItem.anchorId">
                    <NuxtLink :to="{ path: '/policies', query: { version: refItem.versionId, anchor: refItem.anchorId } }"
                      class="flex items-center justify-between gap-2 px-3.5 py-2 hover:bg-muted/50">
                      <span class="truncate font-medium">{{ refItem.title ?? refItem.versionId }} {{ refItem.versionLabel }}</span>
                      <ArrowUpRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </NuxtLink>
                  </li>
                </ul>
              </div>
            </div>
          </UiAdaptivePanel>
          <UiButton as-child variant="outline"><NuxtLink to="/policies"><BookOpen aria-hidden="true" />制度库</NuxtLink></UiButton>
        </template>

        <UiAdaptivePanel v-else title="行程信息" description="查看本次对话的差旅上下文和预算">
          <template #trigger>
            <UiButton variant="outline" size="icon" aria-label="行程信息"><PanelRight aria-hidden="true" /></UiButton>
          </template>
          <div class="grid gap-4">
            <section v-if="currentTrip" aria-label="最新行程">
              <TripSummary :trip="currentTrip" compact :breakdown="tripOverview?.terms" />
              <p v-if="tripOverview?.terms" class="mt-2 text-xs tabular-nums">正式返程 {{ tripOverview.terms.returnDate }} · 项目余额 {{ money(tripOverview.terms.projectAvailableFen) }}</p>
            </section>
            <p v-else class="text-sm text-muted-foreground">暂无行程信息</p>
            <div v-if="snapshot" class="rounded-xl border border-border p-3.5">
              <TripDependencyGraph :recomputed-nodes="activeTrajectory?.recomputedNodes" :return-date="activeImpact?.schedule?.returnDate"
                :total-fen="activeImpact?.totalFen" :excess-fen="activeImpact?.excessFen" />
            </div>
            <div v-if="tripOverview?.terms" class="overflow-hidden rounded-xl border border-border text-xs">
              <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">基准参数</div>
              <dl class="divide-y divide-border tabular-nums">
                <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">关键会议日</dt><dd class="font-medium">{{ tripOverview.terms.meetingDate }}</dd></div>
                <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">项目可用余额</dt><dd class="font-medium">{{ money(tripOverview.terms.projectAvailableFen) }}</dd></div>
                <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">协议酒店参考</dt><dd class="font-medium">{{ money(tripOverview.terms.agreementNightFen) }}/晚</dd></div>
              </dl>
            </div>
            <UiButton v-if="currentTrip" as-child variant="outline">
              <NuxtLink :to="`/trips/${currentTrip.id}`">查看完整行程单<ArrowUpRight aria-hidden="true" /></NuxtLink>
            </UiButton>
          </div>
        </UiAdaptivePanel>
      </header>

      <div ref="scroll" class="agent-scroll" @scroll.passive="onScroll">
        <div v-if="selecting || (!snapshot && connection === 'connecting')" class="px-5 py-4 text-sm text-muted-foreground" role="status">正在读取会话…</div>
        <div v-else-if="selectionError" class="agent-message-width grid justify-items-start gap-3 py-8" role="alert">
          <p class="text-sm">{{ selectionError }}</p><UiButton variant="outline" @click="newSession">开启新会话</UiButton>
        </div>
        <div v-else-if="!snapshot && !consultation && connection === 'idle'" class="agent-message-width agent-empty">
          <span class="grid size-11 place-items-center rounded-xl border border-border bg-muted text-foreground">
            <component :is="policy ? BookOpen : Sparkles" class="size-5" aria-hidden="true" />
          </span>
          <h2 class="mt-4 text-xl font-semibold tracking-tight sm:text-2xl">{{ policy ? '想查哪条差旅制度？' : '今天要处理哪项差旅？' }}</h2>
          <button class="mt-4 inline-flex max-w-full items-center gap-3 rounded-xl border border-border bg-background px-4 py-3 text-left text-sm font-medium hover:border-primary"
            type="button" @click="useSuggestion">
            <span>{{ policy ? '深圳 P5 酒店住宿限额是多少？' : '会议延期两天，帮我看下行程受哪些影响' }}</span>
            <ArrowRight class="size-4 shrink-0 text-primary" aria-hidden="true" />
          </button>
          <div class="mt-3 flex max-w-xl flex-wrap justify-center gap-2">
            <button v-for="promptText in quickPrompts" :key="promptText" type="button"
              class="rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-left text-xs text-muted-foreground hover:border-primary hover:text-foreground"
              @click="fillSuggestion(promptText)">
              {{ promptText }}
            </button>
          </div>
        </div>
        <div v-if="snapshot" class="agent-message-width grid grid-cols-1 content-start gap-4 py-5 sm:gap-6">
          <template v-for="turn in orderedTurns" :key="turn.runId">
            <template v-for="({ key, message, block }, index) in turn.ordered" :key="key">
              <div v-if="message" class="flex items-start gap-2.5" :class="message.role === 'user' ? 'justify-end' : ''">
                <span v-if="message.role === 'assistant'" class="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted text-foreground">
                  <Sparkles class="size-3.5" aria-hidden="true" />
                </span>
                <div class="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-[1.75] whitespace-pre-wrap break-words sm:text-base"
                  :class="message.role === 'user' ? 'bg-muted' : 'px-0'">
                  <span class="sr-only">{{ message.role === 'user' ? '你：' : `${heading}：` }}</span>{{ message.text }}
                </div>
              </div>
              <AgentRunBlock v-else-if="block" :block="block" :run-id="turn.runId"
                :stay-question="policy && snapshot.runId === turn.runId && snapshot.runId === session?.latestRunId && snapshot.mode !== 'replay' && snapshot.status === 'succeeded' ? turn.messages[0]?.text : undefined"
                :level="identity?.level"
                :preview="preview" :hotel="adjustedHotel" :trips="trips" :pending="steering" @adjust="adjustTrial"
                :can-propose="editableTrial && turn.runId === snapshot.runId && block.revision === snapshot.revision
                  && (block.kind !== 'scenario_compare' || block.data.scenarios.every(s => s.branchId === snapshot?.branchId))"
                :can-resolve="actionable && turn.runId === snapshot.runId && block.revision === snapshot.revision
                  && snapshot.status === 'waiting_approval' && block.kind === 'approval_action'
                  && snapshot.approvals.some(a => a.status === 'pending' && a.actionId === block.data.actionId && a.payloadHash === block.data.payloadHash)" @updated="retry" />
              <AgentRunTrajectory v-if="index === 0" :current="turn.runId === snapshot.runId" :trajectory="turn.runId === snapshot.runId ? activeTrajectory : null" :run-id="turn.runId" :kind="props.kind" :mode="turn.mode" :status="turn.status"
                :revision="turn.revision" :tool-calls="turn.toolCalls" :retrieval-stages="turn.retrievalStages" />
            </template>
          </template>
          <p v-if="snapshot.mode === 'replay' || snapshot.runId !== session?.latestRunId" class="text-sm text-muted-foreground">历史结果仅供查看</p>
          <p v-if="unsupported" class="text-sm text-muted-foreground" role="status">当前无法显示部分卡片。</p>
          <div v-if="snapshot.status === 'interrupted' || snapshot.status === 'failed'" class="flex flex-wrap items-center gap-2 text-sm text-[var(--risk)]" role="status">
            <span>{{ snapshot.status === 'interrupted' ? '服务重启使本次运行中断。' : runErrorMessage(snapshot.errorCode) }} 已保留会话，可以重新发送。</span>
            <UiButton variant="outline" :disabled="sending || blocked" @click="resendLastPrompt">重新发送</UiButton>
          </div>
          <p v-if="snapshot.status === 'cancelled'" class="text-sm text-muted-foreground" role="status">本轮试算已取消。</p>
        </div>
        <AgentConsultation v-if="consultation" :key="consultation.question" :request="consultation" :trips="trips ?? []"
          :run="snapshot" :level="identity?.level" :editable="editableTrial && !steering" @preview="previewDecision" @adjust="adjustTrial" @close="consultation = null" />
      </div>

      <footer class="agent-message-width shrink-0 bg-background pt-2 pb-3 sm:pb-4">
        <div v-if="!nearBottom" class="mb-2 flex justify-center"><UiButton variant="outline" @click="scrollToBottom"><ArrowDown aria-hidden="true" />查看最新消息</UiButton></div>
        <p v-if="connection === 'recovering'" class="mb-2 text-sm text-muted-foreground" role="status">正在恢复连接…</p>
        <div v-else-if="connection === 'error'" class="mb-2 flex items-center gap-2 text-sm text-[var(--risk)]" role="status">
          无法读取运行状态<UiButton variant="outline" @click="retry">重新连接</UiButton>
        </div>
        <div v-else-if="running" class="mb-2 flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <p role="status">{{ policy ? '正在核对制度…' : (snapshot?.revision ?? 1) > 1 ? '正在重新试算…' : '正在核对行程…' }}</p>
          <UiButton v-if="!policy" variant="outline" :disabled="steering" @click="cancelTrial">取消试算</UiButton>
        </div>
        <p v-else-if="snapshot?.status === 'waiting_approval'" class="mb-2 text-sm text-muted-foreground">可继续查询，替换待审申请需确认。</p>
        <p v-if="staleContext" role="alert" class="text-sm">行程数据未刷新 <UiButton variant="outline" @click="refreshContext">重新读取</UiButton></p>
        <div v-if="replacement" class="mb-2 flex flex-wrap gap-2 text-sm">
          <UiButton @click="send(undefined, undefined, replacement.action)">撤回待审申请并重新试算</UiButton>
          <UiButton variant="outline" @click="replacement = null">保留申请</UiButton>
        </div>
        <div v-if="!policy && !blocked && !consultation" class="mb-2 flex gap-3 overflow-x-auto text-xs whitespace-nowrap">
          <button v-for="q in ['我的预算还剩多少','项目余额','报销进度','审批进度','行程详情','最低费用']" :key="q" class="min-h-8 hover:text-primary" @click="send(q)">{{ q }}</button>
        </div>
        <p v-if="submitError" class="mb-2 text-sm text-[var(--risk)]" role="alert">{{ submitError }}</p>
        <TripSteering v-if="canSteer && !snapshot?.blocks.some(b => b.kind === 'missing_information')" :pending="steering" @adjust="adjustTrial" />
        <AgentPromptInput ref="composer" v-model="draft" :blocked="blocked" :pending="sending"
          :label="policy ? '制度问题' : undefined" :placeholder="policy ? '输入要查询的差旅制度…' : undefined" @send="send()" />
      </footer>
    </section>

    <aside v-if="policy" class="agent-context" aria-label="制度原文">
      <div class="grid gap-4">
        <div class="flex items-center justify-between gap-2">
          <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="tablist" aria-label="制度右侧栏视图">
            <button type="button" role="tab" :aria-selected="contextTab === 'context'" class="rounded-md px-2.5 py-1 transition-colors"
              :class="contextTab === 'context' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'" @click="contextTab = 'context'">
              制度参考
            </button>
            <button type="button" role="tab" :aria-selected="contextTab === 'trajectory'" class="rounded-md px-2.5 py-1 transition-colors"
              :class="contextTab === 'trajectory' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'" @click="contextTab = 'trajectory'">
              检索轨迹
            </button>
          </div>
          <div class="flex flex-wrap gap-x-2 text-xs font-medium text-primary">
            <NuxtLink to="/policies" class="hover:underline">制度库</NuxtLink>
            <NuxtLink to="/policies?tab=knowledge" class="hover:underline">知识文档</NuxtLink>
          </div>
        </div>

        <template v-if="contextTab === 'context'">
          <UiCard v-if="allowances" class="overflow-hidden text-xs">
            <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">
              适用口径（{{ allowances.department }} · {{ allowances.level }}）
            </div>
            <ul class="divide-y divide-border">
              <li v-for="item in allowances.items.slice(0, 6)" :key="item.id" class="flex items-center justify-between gap-2 px-3.5 py-2">
                <span class="text-muted-foreground">{{ item.label }}</span>
                <NuxtLink :to="{ path: '/policies', query: { version: item.source.versionId, anchor: item.source.anchorId } }"
                  class="font-semibold text-foreground tabular-nums hover:text-primary hover:underline">
                  {{ item.limitText }}
                </NuxtLink>
              </li>
            </ul>
          </UiCard>

          <UiCard v-if="citedSources.length" class="overflow-hidden text-xs">
            <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">本轮引用锚点</div>
            <ul class="divide-y divide-border">
              <li v-for="refItem in citedSources" :key="refItem.anchorId">
                <NuxtLink :to="{ path: '/policies', query: { version: refItem.versionId, anchor: refItem.anchorId } }"
                  class="flex items-center justify-between gap-2 px-3.5 py-2 hover:bg-muted/50">
                  <div class="min-w-0">
                    <p class="truncate font-medium text-foreground">{{ refItem.title ?? refItem.versionId }} {{ refItem.versionLabel }}</p>
                    <p class="truncate font-mono text-[11px] text-muted-foreground">{{ refItem.applicableOn }}</p>
                  </div>
                  <ArrowUpRight class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                </NuxtLink>
              </li>
            </ul>
          </UiCard>
          <p v-else class="text-xs leading-relaxed text-muted-foreground">回答引用的条款可随时打开原文锚点或跳转到制度库对比版本。</p>
        </template>

        <template v-else>
          <UiCard class="p-3.5">
            <PolicyRagFunnel v-if="funnelStages.length" :stages="funnelStages" />
            <p v-else class="text-xs text-muted-foreground">提交问题后显示检索各阶段命中数量。</p>
          </UiCard>
        </template>
      </div>
    </aside>

    <aside v-else class="agent-context" aria-label="当前差旅">
      <div class="grid gap-4">
        <div class="flex items-center justify-between gap-2">
          <div class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" role="tablist" aria-label="差旅右侧栏视图">
            <button type="button" role="tab" :aria-selected="contextTab === 'context'" class="rounded-md px-2.5 py-1 transition-colors"
              :class="contextTab === 'context' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'" @click="contextTab = 'context'">
              业务上下文
            </button>
            <button type="button" role="tab" :aria-selected="contextTab === 'trajectory'" class="rounded-md px-2.5 py-1 transition-colors"
              :class="contextTab === 'trajectory' ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground'" @click="contextTab = 'trajectory'">
              轨迹与计算
            </button>
          </div>
          <NuxtLink v-if="currentTrip" :to="`/trips/${currentTrip.id}`" class="text-xs font-medium text-primary hover:underline">完整账单</NuxtLink>
        </div>

        <template v-if="contextTab === 'context'">
          <section v-if="currentTrip" aria-label="最新行程">
              <TripSummary :trip="currentTrip" compact :breakdown="tripOverview?.terms" />
              <p v-if="tripOverview?.terms" class="mt-2 text-xs tabular-nums">正式返程 {{ tripOverview.terms.returnDate }} · 项目余额 {{ money(tripOverview.terms.projectAvailableFen) }}</p>
            </section>
          <p v-else class="text-sm text-muted-foreground">暂无行程信息</p>

          <UiCard v-if="tripOverview?.terms" class="overflow-hidden text-xs">
            <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">基线与预算参考</div>
            <dl class="divide-y divide-border tabular-nums">
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">关键会议日</dt><dd class="font-medium">{{ tripOverview.terms.meetingDate }}</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">原定返程</dt><dd class="font-medium">{{ tripOverview.terms.returnDate }}</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">改签费参考</dt><dd class="font-medium">{{ money(tripOverview.terms.changeFeeFen) }}</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">协议酒店参考</dt><dd class="font-medium">{{ money(tripOverview.terms.agreementNightFen) }}/晚</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">项目月度余额</dt><dd class="font-semibold">{{ money(tripOverview.terms.projectAvailableFen) }}</dd></div>
            </dl>
          </UiCard>

          <UiCard v-if="activeScenarios.length" class="overflow-hidden text-xs">
            <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">当前对比摘要</div>
            <ul class="divide-y divide-border tabular-nums">
              <li v-for="item in activeScenarios" :key="item.draftId" class="flex items-center justify-between gap-2 px-3.5 py-2">
                <div class="min-w-0">
                  <p class="truncate font-medium text-foreground">{{ item.label }}</p>
                  <p v-if="item.deltaFen !== undefined" class="text-[11px] text-muted-foreground">较原方案 {{ moneyChange(item.deltaFen) }}</p>
                </div>
                <div class="text-right">
                  <p class="font-semibold">{{ money(item.totalFen) }}</p>
                  <p v-if="item.excessFen" class="text-[11px] text-[var(--risk)]">超 {{ money(item.excessFen) }}</p>
                </div>
              </li>
            </ul>
          </UiCard>

          <UiCard v-if="allowances?.items.length" class="overflow-hidden text-xs">
            <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">适用差标</div>
            <ul class="divide-y divide-border">
              <li v-for="item in allowances.items.slice(0, 4)" :key="item.id" class="flex items-center justify-between gap-2 px-3.5 py-2">
                <span class="text-muted-foreground">{{ item.label }}</span>
                <NuxtLink :to="{ path: '/policies', query: { version: item.source.versionId, anchor: item.source.anchorId } }"
                  class="font-semibold text-foreground tabular-nums hover:text-primary hover:underline">{{ item.limitText }}</NuxtLink>
              </li>
            </ul>
          </UiCard>
        </template>

        <template v-else>
          <UiCard class="p-3.5">
            <TripDependencyGraph v-if="snapshot" :recomputed-nodes="activeTrajectory?.recomputedNodes"
              :return-date="activeImpact?.schedule?.returnDate" :total-fen="activeImpact?.totalFen" :excess-fen="activeImpact?.excessFen" />
            <p v-else class="text-xs text-muted-foreground">发起试算后，此处将实时展示 6 节点依赖传播与增量重算状态。</p>
          </UiCard>
          <UiCard v-if="tripOverview?.terms && currentTrip" class="p-3.5">
            <p class="mb-2 text-xs font-semibold text-muted-foreground">原定费用结构拆解</p>
            <VizSegmentedBar
              :segments="[
                { id: 'transport', label: '交通', value: tripOverview.terms.transportFen, color: '#222222' },
                { id: 'hotel', label: '住宿', value: tripOverview.terms.hotelFen, color: '#c52248' },
                { id: 'incidentals', label: '杂费', value: tripOverview.terms.incidentalsFen, color: '#08785d' },
              ]"
              :total="currentTrip.budgetFen"
              :height="8"
              :format-value="money"
              label="当前行程原定费用占比"
            />
          </UiCard>

          <UiCard v-if="activeTrajectory" class="overflow-hidden text-xs">
            <div class="border-b border-border bg-muted/40 px-3.5 py-2 font-semibold text-muted-foreground">运行摘要</div>
            <dl class="divide-y divide-border tabular-nums">
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">当前修订</dt><dd class="font-medium">rev {{ activeTrajectory.revision }}</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">记录步骤</dt><dd class="font-medium">{{ activeTrajectory.steps.length }} 步</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">证据账本</dt><dd class="font-medium">{{ activeTrajectory.evidenceCount }} 条</dd></div>
              <div class="flex justify-between px-3.5 py-2"><dt class="text-muted-foreground">上下文保护</dt><dd class="font-medium">{{ activeTrajectory.contextCompressed ? '已压缩保留事实' : '未触发压缩' }}</dd></div>
            </dl>
          </UiCard>
        </template>
      </div>
    </aside>
  </div>
</template>
