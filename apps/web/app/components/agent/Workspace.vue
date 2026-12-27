<script setup lang="ts">
import { quickTexts, routeInput, type TravelQuick } from '@travelflow/shared/assistant';
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, History, PanelLeft, PanelLeftClose, PanelRight, PanelRightClose } from 'lucide-vue-next';
import { TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import type { EmployeeAllowances, PolicySource } from '@travelflow/shared/policy';
import type { AgentUIBlock, ConsultationStartSchema, DemoTrip, Identity, RunReference, RunSnapshot, RunTrajectoryView, SessionDetail, SessionSummary, RunStartSchema, TravelTurn } from '@travelflow/shared/protocol';
import type { TripOverview, TripSteering } from '@travelflow/shared/trip';
import { ensureParts, isRunActive } from '@travelflow/shared/run-state';
import { clearAllPendingCommands, clearPendingCommand, pendingScope, readPendingCommand, savePendingCommand } from '~/lib/pending-commands';
import { errorPayload, errorStatus, money, moneyChange, runErrorMessage } from '~/lib/ui';

const props = defineProps<{ kind: 'travel' | 'policy' }>();
const policy = props.kind === 'policy';
const path = policy ? '/ask' : '/trips';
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
const { snapshot, connection, errorKind, unsupported, snapshotEpoch, start, stop, retry } = useRunStream();
const { played, update: playText, clear: clearPlayback } = useStreamingText();
type RunStart = typeof RunStartSchema['_output'];

watch([snapshot, snapshotEpoch], ([current, epoch], [previous, priorEpoch]) => {
  if (!current) { clearPlayback(); return; }
  const live = current.status === 'running' && current.mode !== 'replay';
  for (const message of current.messages) {
    if (message.role !== 'assistant') continue;
    const prior = previous?.messages?.find(item => item.id === message.id);
    const complete = message.complete === true || !live;
    if (epoch !== priorEpoch || current.status === 'cancelled') {
      playText(message.id, message.text, { instant: true, complete });
    } else if (!prior) {
      playText(message.id, message.text, { instant: !live, complete });
    } else if (prior.text !== message.text) {
      playText(message.id, message.text, { complete });
    } else if (complete) {
      playText(message.id, message.text, { complete: true });
    }
  }
}, { immediate: true });
const session = shallowRef<SessionDetail | null>(null);
const loadingEarlier = ref(false);
async function loadEarlier() {
  const selected = session.value;
  if (!selected?.before || loadingEarlier.value) return;
  loadingEarlier.value = true;
  const epoch = selection;
  try {
    const area = scroll.value?.viewport();
    const height = area?.scrollHeight ?? 0;
    const offset = area?.scrollTop ?? 0;
    const old = await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(selected.id)}`, {
      query: { branch: selected.branchId, before: selected.before },
    });
    if (epoch !== selection || !session.value) return;
    const merge = <T extends { runId: string }>(prior: T[] = [], current: T[] = []) =>
      [...new Map([...prior, ...current].map((turn) => [turn.runId, turn])).values()];
    session.value = { ...session.value, before: old.before,
      travelHistory: merge(old.travelHistory, session.value.travelHistory),
      policyHistory: merge(old.policyHistory, session.value.policyHistory),
    };
    nearBottom.value = false;
    await nextTick();
    if (area) area.scrollTop = offset + area.scrollHeight - height;
  } catch { submitError.value = '暂时无法读取更早的消息，请重试。'; }
  finally { loadingEarlier.value = false; }
}
const draft = ref('');
const mounted = ref(false);
const historyOpen = ref(false);
const historyCollapsed = ref(false);
const contextCollapsed = ref(false);
const contextTab = ref<'context' | 'trajectory'>('context');
const selecting = ref(false);
const sending = ref(false);
const pendingPrompt = ref('');
const steering = ref(false);
const selectionError = ref('');
const submitError = ref('');
const nearBottom = ref(true);
const scroll = useTemplateRef('scroll');
const composer = useTemplateRef('composer');
const receiptOpen = ref(false);
const receiptTrip = ref<string>();
const receiptInitialFiles = shallowRef<File[]>();
const receiptReference = shallowRef<Extract<AgentUIBlock, { kind: 'receipt_review' }>['data']>();
const receiptKey = useCommandKey();
const receiptLinking = ref(false);
const receiptError = ref('');
function openReceipts(reference?: Extract<AgentUIBlock, { kind: 'receipt_review' }>['data'], pastedFiles?: File[]) {
  receiptReference.value = reference;
  receiptTrip.value = reference?.tripId ?? tripId.value;
  receiptInitialFiles.value = pastedFiles?.length ? pastedFiles : undefined;
  receiptError.value = '';
  receiptOpen.value = true;
}
async function linkReceipt(trip: string, attachmentIds: string[]) {
  if (receiptLinking.value) return;
  if (running.value && session.value?.tripId === trip) {
    receiptError.value = '等待当前回答结束后再添加凭证卡。'; return;
  }
  receiptLinking.value = true;
  receiptError.value = '';
  const epoch = selection;
  try {
    let source: { sessionId: string; branchId: string; expectedHeadId: string | null; expectedFollowupHeadId?: string | null } | undefined;
    const active = session.value;
    if (active?.tripId === trip) {
      const child = active.followup?.branchId ? await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(active.id)}`, {
        query: { branch: active.followup.branchId },
      }) : undefined;
      source = { sessionId: active.id, branchId: active.branchId, expectedHeadId: active.headId, expectedFollowupHeadId: child?.headId ?? null };
    }
    if (epoch !== selection) return;
    const body = { tripId: trip, attachmentIds, source };
    const ref = await $fetch<RunReference & { sessionId: string; branchId: string }>('/api/sessions/receipts', {
      method: 'POST', body, headers: { 'Idempotency-Key': receiptKey(body) },
    });
    if (epoch !== selection) return;
    receiptOpen.value = false;
    await navigateTo({ path, query: { session: ref.sessionId, branch: ref.branchId, run: ref.runId } });
    void reloadSessions();
  } catch (cause) { receiptError.value = errorPayload(cause)?.message ?? '凭证已上传，可重试添加核对卡。'; }
  finally { receiptLinking.value = false; }
}

const queryString = (value: unknown) => typeof value === 'string' && value.length <= 160 ? value : undefined;
const sessionId = computed(() => queryString(route.query.session));
const branchId = computed(() => queryString(route.query.branch));
const runId = computed(() => queryString(route.query.run));
const tripId = computed(() => session.value?.tripId ?? queryString(route.query.trip));
const listedTrip = computed(() => tripId.value ? trips.value?.find(({ id }) => id === tripId.value) : undefined);

const contextPills = computed(() => {
  if (policy) return [];
  const pills: { key: string; label: string; to?: string; action?: 'open_receipts' }[] = [];
  if (walletUnassignedCount.value > 0) {
    pills.push({ key: 'wallet', label: `待归属票据 ${walletUnassignedCount.value}`, to: '/tools?tool=wallet' });
  }
  if (snapshot.value?.approvals.some((a) => a.status === 'pending')) {
    pills.push({ key: 'pending', label: '待确认方案 1', to: currentTrip.value ? `/trips/${currentTrip.value.id}` : undefined });
  }
  if (returnedCount.value > 0) {
    pills.push({ key: 'returned', label: `待补件行程 ${returnedCount.value}`, to: '/profile?tab=trips&filter=returned' });
  }
  return pills;
});
const walletUnassignedCount = ref(0);
const returnedCount = ref(0);
onMounted(async () => {
  if (policy) return;
  try {
    const w = await $fetch<{ items: { status: string }[] }>('/api/wallet?status=unassigned');
    walletUnassignedCount.value = w.items?.length ?? 0;
  } catch { /* ignore */ }
  try {
    const prog = await $fetch<{ mine: { status: string }[] }>('/api/me/progress');
    returnedCount.value = (prog.mine ?? []).filter((m) => m.status === '已退回').length;
  } catch { /* ignore */ }
});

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
  if (document.hidden) return;
  // Network/stream recovery for active Runs is owned by useRunStream (single-flight).
  if (session.value?.protectedSource) void refreshSessionView();
}
onMounted(() => document.addEventListener('visibilitychange', resumePending));
onScopeDispose(() => document.removeEventListener('visibilitychange', resumePending));

function scrollToPendingApproval() {
  const pending = snapshot.value?.approvals.find((a) => a.status === 'pending');
  const selector = pending
    ? `[data-approval-action="${CSS.escape(pending.actionId)}"]`
    : 'section[aria-label="员工提交确认"], section[aria-label="财务审批"]';
  const el = scroll.value?.viewport()?.querySelector<HTMLElement>(selector);
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el?.focus?.({ preventScroll: true });
}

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
  scroll.value?.viewport()?.querySelector<HTMLElement>('[data-hotel="' + target.scenario + '"]')?.focus();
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
  variant?: TravelTurn['variant'];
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
  return [...preceding, { ...current, variant: combined[index]?.variant }];
});

const orderedTurns = computed(() => turns.value.map(turn => {
  const messages = new Map(turn.messages.map(m => [m.id, m]));
  const blocks = new Map(turn.blocks.map(b => [b.id, b]));
  const parts = ensureParts(turn).map(p => ({
    key: [turn.runId, p.revision, p.kind, p.id].join('/'),
    message: p.kind === 'message' ? messages.get(p.id) : undefined,
    block: p.kind === 'block' ? blocks.get(p.id) : undefined,
  })).filter(p => p.message || (p.block && (p.block.kind !== 'execution_progress' ||
    (turn.status === 'running' && !turn.toolCalls?.length))));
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
      '住宿能报多少？',
      '打车要交哪些材料？',
      '怎么查以前的差旅标准？',
    ]
  : [
      '会议延期两天，但保留原机票',
      '会议改到 2026-12-04，帮我试算方案',
      '目前行程有哪些已预订费用和预算？',
    ]);

const quickEntries: { id: TravelQuick; label: string; hint: string }[] = [
  { id: 'itinerary', label: '问行程', hint: '行程与预订' },
  { id: 'budget', label: '看预算', hint: '费用与批准预算' },
  { id: 'progress', label: '查进度', hint: '待办与审批' },
];

const blocked = computed(() => snapshot.value?.mode === 'replay' || connection.value === 'error' || steering.value || selecting.value || !!selectionError.value || connection.value === 'connecting'
  || connection.value === 'recovering' || (snapshot.value
    ? (policy ? isRunActive(snapshot.value.status) : snapshot.value.status === 'running') : Boolean(runId.value)));
const viewKey = computed(() => sessionId.value ? `${sessionId.value}:${branchId.value ?? ''}` : `new:${queryString(route.query.trip) ?? ''}`);
const draftNamespace = computed(() => identity.value ? `travelflow:draft:${identity.value.tenantId}:${identity.value.actorId}:${policy ? 'policy:' : ''}` : '');
const commandScope = computed(() => pendingScope(identity.value?.tenantId, identity.value?.actorId));
const draftsKey = computed(() => draftNamespace.value ? draftNamespace.value + viewKey.value : '');
const memoryDrafts = new Map<string, string>();
const storageBlocked = ref(false);
const pendingNotice = ref<{
  kind: 'run.start' | 'session.create';
  resourceId: string;
  tone: 'warning' | 'info';
  message: string;
  canRetrySameKey?: boolean;
} | null>(null);
const verifyingSubmission = ref(false);

function reconcilePendingSubmission(selected?: SessionDetail | null) {
  const scope = commandScope.value;
  if (!scope) { pendingNotice.value = null; return; }
  if (selected) {
    const runRef = readPendingCommand(scope, 'run.start', selected.id);
    if (runRef && (!runRef.branchId || runRef.branchId === selected.branchId)) {
      if (selected.latestRunId && selected.latestRunId !== runRef.previousLatestRunId) {
        // Invariant: latest Run alone cannot prove attribution across devices or tabs.
        pendingNotice.value = {
          kind: 'run.start',
          resourceId: selected.id,
          tone: 'info',
          message: '会话已更新（检测到新记录），当前无法仅凭最新记录确认是否属于本次发送，尚未确认，请核对上方会话内容。',
        };
      } else {
        pendingNotice.value = {
          kind: 'run.start',
          resourceId: selected.id,
          tone: 'warning',
          message: '尚未确认本次发送是否已受理，请先核实最新会话状态。',
          canRetrySameKey: Boolean(attempt?.body && attempt.body.sessionId === selected.id && attempt.runKey === runRef.key),
        };
      }
      return;
    }
    pendingNotice.value = null;
    return;
  }
  if (!sessionId.value) {
    const sessionRef = readPendingCommand(scope, 'session.create', tripId.value ?? 'new');
    if (sessionRef) {
      pendingNotice.value = {
        kind: 'session.create',
        resourceId: sessionRef.resourceId,
        tone: 'warning',
        message: '尚未确认新会话是否已创建，请先核对左侧会话列表。',
      };
      return;
    }
  }
  pendingNotice.value = null;
}

async function verifySubmission() {
  if (verifyingSubmission.value) return;
  verifyingSubmission.value = true;
  try {
    if (pendingNotice.value?.kind === 'session.create') {
      await reloadSessions();
      reconcilePendingSubmission(null);
    } else if (sessionId.value) {
      const latest = await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(sessionId.value)}`, { query: { branch: branchId.value } });
      session.value = latest;
      reconcilePendingSubmission(latest);
      if (latest.latestRunId && latest.latestRunId !== snapshot.value?.runId) {
        start({ runId: latest.latestRunId, sessionId: latest.id, branchId: latest.branchId });
      }
    }
  } catch (cause) {
    if ([401, 403, 404].includes(errorStatus(cause) ?? 0)) {
      clearAllPendingCommands(commandScope.value);
      pendingNotice.value = null;
      stop();
      session.value = null;
      selectionError.value = errorStatus(cause) === 401 ? '登录已失效，请重新登录。' : '无法访问此会话。';
    }
  } finally {
    verifyingSubmission.value = false;
  }
}

function dismissPendingNotice() {
  const current = pendingNotice.value;
  if (current) clearPendingCommand(commandScope.value, current.kind, current.resourceId);
  pendingNotice.value = null;
}

function retryPendingAttempt() {
  if (!attempt?.body) return;
  void send(attempt.draft);
}

let selection = 0;
let selectionLookup: AbortController | undefined;
let attempt: { draft: string; view: string; sessionKey: string; runKey: string;
  signature: string; body?: RunStart } | undefined;
let consultationAttempt: { signature: string; view: string; key: string; body?: typeof ConsultationStartSchema['_output'] } | undefined;
const quoted = ref<RunStart['quote']>();
const editing = ref<RunStart['variantOf']>();

function loadDraft(key: string) {
  let value = memoryDrafts.get(key) ?? '';
  if (key) {
    try { value = window.sessionStorage.getItem(key) ?? value; }
    catch { storageBlocked.value = true; }
  }
  draft.value = value;
}

function saveDraft(key: string, value: string) {
  if (!key) return;
  if (value) memoryDrafts.set(key, value);
  else memoryDrafts.delete(key);
  try {
    if (value) window.sessionStorage.setItem(key, value);
    else window.sessionStorage.removeItem(key);
  } catch { storageBlocked.value = true; }
}

onMounted(() => { loadDraft(draftsKey.value); mounted.value = true; });
watch(draftsKey, (key) => { if (mounted.value) loadDraft(key); });
watch(draft, (value) => {
  if (!mounted.value) return;
  saveDraft(draftsKey.value, value);
}, { flush: 'sync' });
watch(draftNamespace, (namespace, prior) => {
  if (!mounted.value || !prior || namespace) return;
  for (const key of memoryDrafts.keys()) if (key.startsWith(prior)) memoryDrafts.delete(key);
  try {
    const keys = Object.keys(window.sessionStorage).filter((key) => key.startsWith(prior));
    for (const key of keys) window.sessionStorage.removeItem(key);
  } catch { /* The in-memory copy is already cleared. */ }
  clearAllPendingCommands();
  pendingNotice.value = null;
});

async function loadSelection() {
  const epoch = ++selection;
  consultation.value = null;
  replacement.value = null;
  attempt = undefined;
  quoted.value = undefined;
  editing.value = undefined;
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
  pendingNotice.value = null;
  selecting.value = Boolean(id);
  if (!id) {
    if (branch || run) selectionError.value = '链接缺少对应的差旅会话。';
    else reconcilePendingSubmission(null);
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
    reconcilePendingSubmission(selected);
    if (!run && !branch && selected.followup) {
      await navigateTo({ path, query: { session: selected.id, branch: selected.followup.branchId, run: selected.followup.latestRunId } }, { replace: true });
      return;
    }
    const latest = run ?? selected.latestRunId;
    if (latest) start({ runId: latest, sessionId: selected.id, branchId: selected.branchId });
  } catch (cause) {
    if (!controller.signal.aborted && epoch === selection) {
      const status = errorStatus(cause);
      if (status === 401 || status === 403 || status === 404) clearAllPendingCommands(commandScope.value);
      selectionError.value = status === 401 ? '登录已失效，请重新登录。'
        : status === 403 || status === 404 ? '无法访问此会话。' : '暂时无法读取会话。';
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
  if (policy || current.runId !== session.value?.latestRunId) return;
  void refreshSessionView();
});

async function refreshSessionView() {
  const current = snapshot.value;
  if (!current) return;
  const epoch = selection;
  await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(current.sessionId)}`, { query: { branch: current.branchId } })
    .then((updated) => { if (epoch === selection && snapshot.value?.lastSeq === current.lastSeq) session.value = updated; }, () => {});
}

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
  return navigateTo({ path, query: { session: item.id } });
}

const preview = shallowRef<{ scenario: string; runId: string; revision: number }>();
function previewDecision(scenario: string) {
  const run = snapshot.value;
  if (run && editableTrial.value) preview.value = { scenario, runId: run.runId, revision: run.revision };
}
function openCalculator(kind: 'decision' | 'stay') {
  consultation.value = { kind, question: draft.value.trim() || (kind === 'decision' ? '行程决策试算' : '住宿标准试算'), trip: tripId.value };
  nextTick(() => scroll.value?.viewport()?.querySelector('[aria-label="只读查询"]')?.scrollIntoView({ block: 'start' }));
}
const consultation = shallowRef<{ question: string; kind: ReturnType<typeof routeInput>; trip?: string } | null>(null);
const replacement = ref<{ text: string; action: string } | null>(null);
const replacementDiff = ref<{
  actionId: string; scenario: string; reason: string; returnDate: string; meetingDate: string;
  totalFen: number; baselineFen: number; deltaFen: number; excessFen: number; needsFinance: boolean;
} | null>(null);
const replacementError = ref('');
watch(draft, () => { replacement.value = null; replacementDiff.value = null; replacementError.value = ''; });

/** 替换待审申请前先展示当前冻结负载与本次调整，确认后才撤回并重新试算。 */
async function previewReplacement() {
  const pending = snapshot.value?.approvals.find(a => a.status === 'pending');
  const id = tripId.value;
  if (!pending || !id) return;
  replacementError.value = '';
  replacement.value = { text: draft.value, action: pending.actionId };
  try {
    replacementDiff.value = await $fetch(`/api/trips/${encodeURIComponent(id)}/pending-action`);
  } catch (cause) {
    replacementDiff.value = null;
    replacementError.value = errorPayload(cause)?.message || '暂时无法读取待审申请，请稍后重试。';
  }
}
/** 确认提交、撤回等动作会推进分支 head，替换前先取回最新 head，避免用旧版本撤回。 */
async function confirmReplacement() {
  const pending = replacement.value;
  if (!pending || !sessionId.value) return;
  replacementDiff.value = null;
  try {
    const latest = await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(sessionId.value)}`, {
      query: { branch: branchId.value },
    });
    if (latest.kind !== 'travel') throw new Error('SESSION_KIND_MISMATCH');
    session.value = latest;
  } catch (cause) {
    replacementError.value = errorPayload(cause)?.message || '无法读取最新会话状态，请稍后重试。';
    return;
  }
  await send(pending.text, undefined, pending.action);
}

/**
 * 来源分支已有可编辑试算或待审申请时，普通提问落到受保护的追问分支，
 * 不触碰原任务的 head、审批与试算记录。
 */
function needsConsultation(replaceActionId?: string) {
  const current = snapshot.value;
  const active = session.value;
  if (policy || replaceActionId || !current || !active || current.runId !== active.latestRunId) return false;
  if (active.protectedSource) return false;
  if (current.status === 'waiting_approval') return true;
  const trial = current.blocks.some(({ kind }) => kind === 'scenario_compare' || kind === 'trip_change_impact');
  return trial && editableTrial.value;
}

async function sendConsultation(value: string, quick?: TravelQuick, variantOf?: RunStart['variantOf'], clearDraft = true) {
  const current = snapshot.value;
  const active = session.value;
  if (!current || !active || sending.value) return false;
  const view = viewKey.value;
  const epoch = selection;
  const signature = JSON.stringify([value, quick, variantOf, quoted.value]);
  const submission = consultationAttempt?.signature === signature && consultationAttempt.view === view
    ? consultationAttempt : { signature, view, key: crypto.randomUUID() };
  consultationAttempt = submission;
  sending.value = true;
  submitError.value = '';
  try {
    if (!submission.body) {
      const child = active.followup?.branchId ? await $fetch<SessionDetail>(`/api/sessions/${encodeURIComponent(active.id)}`, {
        query: { branch: active.followup.branchId },
      }) : undefined;
      if (selection !== epoch) return true;
      submission.body = {
        sourceBranchId: current.branchId, sourceRunId: current.runId, expectedRevision: current.revision,
        expectedHeadId: active.headId, input: value, expectedFollowupHeadId: child?.headId ?? null,
        quick, variantOf, quote: !quick ? quoted.value : undefined,
      };
    }
    let ref: (RunReference & { sessionId: string; branchId: string }) | undefined;
    for (let retry = 0; retry < 3; retry++) {
      try {
        ref = await $fetch<RunReference & { sessionId: string; branchId: string }>(
          `/api/sessions/${encodeURIComponent(active.id)}/consultations`,
          { method: 'POST', headers: { 'Idempotency-Key': submission.key }, body: submission.body });
        break;
      } catch (cause) {
        if (retry < 2 && !errorStatus(cause)) { await new Promise(resolve => setTimeout(resolve, 300 * (retry + 1))); continue; }
        throw cause;
      }
    }
    if (!ref) throw new Error('CONSULTATION_NOT_CREATED');
    if (selection !== epoch) return true;
    consultationAttempt = undefined;
    if (clearDraft && draft.value.trim() === value) draft.value = '';
    attempt = undefined;
    await navigateTo({ path, query: { session: ref.sessionId, branch: ref.branchId, run: ref.runId } });
    void reloadSessions();
    return true;
  } catch (cause) {
    if (selection !== epoch) return true;
    const status = errorStatus(cause);
    if (status) consultationAttempt = undefined;
    submitError.value = status === 409 ? '来源会话已经更新，请核对最新状态后再追问。'
      : errorPayload(cause)?.message || '追问暂未发送，请重试。';
    if (status === 409) await loadSelection();
    return true;
  } finally { sending.value = false; }
}

function sendQuick(quick: TravelQuick) {
  return send(quickTexts[quick], undefined, undefined, quick);
}

function planTrip() {
  return send('帮我规划一次出差');
}

async function send(overrideText?: string, retryOfRunId?: string, replaceActionId?: string, quick?: TravelQuick,
  variantOf?: RunStart['variantOf'], continueFrom?: RunStart['continueFrom'], newTrip?: string) {
  const value = (typeof overrideText === 'string' ? overrideText : draft.value).trim();
  if (!value || blocked.value || sending.value) return;
  const kind = routeInput(value);
  if (policy && !retryOfRunId && ['help', 'upload', 'stay'].includes(kind)) {
    consultation.value = { question: value, kind, trip: tripId.value ?? (trips.value?.length === 1 ? trips.value[0]?.id : undefined) };
    if (!overrideText) draft.value = '';
    submitError.value = '';
    await nextTick();
    scroll.value?.viewport()?.querySelector('[aria-label="只读查询"]')?.scrollIntoView({ block: 'start' });
    return;
  }
  const variant = !quick && !policy ? variantOf ?? editing.value : undefined;
  if (!overrideText && !continueFrom && !policy && snapshot.value?.runId === session.value?.latestRunId) {
    const run = snapshot.value;
    const missing = run?.blocks.find((block) => block.kind === 'missing_information' && block.data.fields.includes('trip'));
    if (run && missing?.kind === 'missing_information') {
      const matches = missing.data.candidates?.filter((item) => [item.id, item.title, item.toCity, item.toCity + '那趟', item.toCity + '那一趟'].includes(value));
      if (matches?.length === 1) continueFrom = { runId: run.runId, revision: run.revision, tripId: matches[0]!.id };
    }
  }
  if (!newTrip && needsConsultation(replaceActionId)) {
    await sendConsultation(value, quick, variant, !overrideText);
    return;
  }
  consultation.value = null;
  replacement.value = null;
  const view = viewKey.value;
  const epoch = selection;
  const id = newTrip ? undefined : sessionId.value;
  const linkedTrip = policy ? undefined : newTrip ?? tripId.value;
  const signature = JSON.stringify([value, retryOfRunId, replaceActionId, quick, variant, continueFrom, quoted.value, newTrip]);
  const submission = attempt?.signature === signature && attempt.view === view ? attempt : {
    draft: value, view, signature, sessionKey: crypto.randomUUID(), runKey: crypto.randomUUID(),
  };
  attempt = submission;
  sending.value = true;
  pendingPrompt.value = value;
  submitError.value = '';
  try {
    let previousLatestRunId: string | null = session.value?.latestRunId ?? null;
    if (!submission.body) {
      let target: SessionSummary;
      if (id) {
        target = await $fetch<SessionSummary>(`/api/sessions/${encodeURIComponent(id)}`, { query: { branch: branchId.value } });
        previousLatestRunId = target.latestRunId ?? null;
      } else {
        const sessionResource = linkedTrip ?? 'new';
        savePendingCommand(commandScope.value, { kind: 'session.create', key: submission.sessionKey, resourceId: sessionResource });
        target = await $fetch<SessionSummary>('/api/sessions', {
          method: 'POST', body: { kind: props.kind, ...(linkedTrip ? { tripId: linkedTrip } : {}) },
          headers: { 'Idempotency-Key': submission.sessionKey },
        });
        clearPendingCommand(commandScope.value, 'session.create', sessionResource);
        previousLatestRunId = target.latestRunId ?? null;
      }
      if (selection !== epoch) return;
      submission.body = { sessionId: target.id, branchId: target.branchId, expectedHeadId: target.headId, input: value, replaceActionId,
        ...(policy ? { kind: 'policy' } : { quote: quick || newTrip ? undefined : quoted.value, variantOf: newTrip ? undefined : variant, continueFrom }),
        ...(retryOfRunId ? { retryOfRunId } : {}), ...(quick ? { quick } : {}) };
    }
    // Save minimal pending locator before POST /api/runs so a lost response after server commit can be verified on reload.
    savePendingCommand(commandScope.value, {
      kind: 'run.start',
      key: submission.runKey,
      resourceId: submission.body.sessionId,
      sessionId: submission.body.sessionId,
      branchId: submission.body.branchId,
      previousLatestRunId,
      previousHeadId: submission.body.expectedHeadId,
    });
    // 网络抖动时用同一幂等键重试；服务端按键返回首次结果，不会重复创建 Run。
    let ref: RunReference | undefined;
    for (let retry = 0; retry < 3; retry++) {
      try {
        ref = await $fetch<RunReference>('/api/runs', {
          method: 'POST', body: submission.body, headers: { 'Idempotency-Key': submission.runKey },
        });
        break;
      } catch (cause) {
        if (retry < 2 && !errorStatus(cause)) { await new Promise(resolve => setTimeout(resolve, 300 * (retry + 1))); continue; }
        throw cause;
      }
    }
    if (!ref) throw new Error('RUN_NOT_CREATED');
    clearPendingCommand(commandScope.value, 'run.start', submission.body.sessionId);
    pendingNotice.value = null;
    if (selection !== epoch) return;
    if (quick && draft.value && !id) {
      const prior = draftsKey.value;
      saveDraft(draftNamespace.value + `${submission.body.sessionId}:${submission.body.branchId}`, draft.value);
      saveDraft(prior, '');
    }
    if (!overrideText && draft.value.trim() === value) draft.value = '';
    attempt = undefined;
    await navigateTo({ path, query: { session: submission.body.sessionId, branch: submission.body.branchId, run: ref.runId } });
    void reloadSessions();
  } catch (cause) {
    if (selection !== epoch) return;
    const status = errorStatus(cause);
    if (status === 409) {
      if (submission.body) clearPendingCommand(commandScope.value, 'run.start', submission.body.sessionId);
      else clearPendingCommand(commandScope.value, 'session.create', linkedTrip ?? 'new');
      attempt = undefined;
      pendingNotice.value = null;
      await loadSelection();
      submitError.value = '会话已经更新，请查看最新状态后再发送。';
    } else if (status && status < 500) {
      if (submission.body) clearPendingCommand(commandScope.value, 'run.start', submission.body.sessionId);
      else clearPendingCommand(commandScope.value, 'session.create', linkedTrip ?? 'new');
      pendingNotice.value = null;
      const payload = errorPayload(cause);
      submitError.value = payload?.message || '消息暂未发送，请核对后重试。';
    } else {
      const payload = errorPayload(cause);
      if (payload?.code === 'MODEL_UNCONFIGURED') {
        if (submission.body) clearPendingCommand(commandScope.value, 'run.start', submission.body.sessionId);
        pendingNotice.value = null;
        submitError.value = payload.message || runErrorMessage('MODEL_UNCONFIGURED');
      } else {
        // Response lost or 5xx: keep locator intact and offer read-only verification instead of claiming failure.
        pendingNotice.value = {
          kind: submission.body ? 'run.start' : 'session.create',
          resourceId: submission.body ? submission.body.sessionId : (linkedTrip ?? 'new'),
          tone: 'warning',
          message: submission.body ? '尚未确认本次发送是否已受理，请先核实会话状态。' : '尚未确认新会话是否已创建，请先核对左侧会话列表。',
          canRetrySameKey: Boolean(submission.body),
        };
      }
    }
  } finally { sending.value = false; pendingPrompt.value = ''; }
}

function resendLastPrompt() {
  const current = snapshot.value;
  if (!current || (current.status !== 'failed' && current.status !== 'interrupted')) return;
  if (current.approvals.some((approval) => approval.status === 'pending')) {
    scrollToPendingApproval();
    return;
  }
  const lastUser = [...current.messages].reverse().find((m) => m.role === 'user')?.text;
  if (lastUser) void send(lastUser, current.runId);
}

function scrollToBottom() {
  scroll.value?.latest();
}

watch(() => snapshot.value?.lastSeq, () => { if (nearBottom.value) scrollToBottom(); }, { flush: 'post' });

function quoteMessage(run: string, messageId: string) {
  quoted.value = { runId: run, messageId };
  composer.value?.focus();
}

function editMessage(run: string, text: string) {
  editing.value = { runId: run, mode: 'edit' };
  fillSuggestion(text);
}

function regenerate(turn: RenderTurn) {
  const original = turn.messages.find(({ role }) => role === 'user');
  if (original) void send(original.text, undefined, undefined, undefined, { runId: turn.runId, mode: 'regenerate' });
}
function scrollToOriginal(run: string) {
  const id = turns.value.find((item) => item.runId === run)?.messages[0]?.id;
  if (id) document.getElementById(id)?.scrollIntoView({ block: 'center' });
}

function chooseTrip(option: { id: string; title: string }, turn: RenderTurn) {
  if (turn.blocks.some(block => block.kind === 'missing_information' && block.data.newSessionRequired)) {
    const question = turn.messages.find(({ role }) => role === 'user')?.text;
    if (question) void send(question, undefined, undefined, undefined, undefined, undefined, option.id);
    return;
  }
  void send(option.title, undefined, undefined, undefined, undefined, { runId: turn.runId, revision: turn.revision, tripId: option.id });
}

function fillSuggestion(text: string) {
  draft.value = text;
  composer.value?.focus();
}

function useSuggestion() {
  fillSuggestion(policy ? '住宿能报多少？' : '会议延期两天，帮我看下行程受哪些影响。');
}
</script>

<template>
  <div class="agent-grid" :class="{ 'is-history-collapsed': historyCollapsed, 'is-context-collapsed': contextCollapsed }">
    <aside class="agent-history" :aria-label="historyLabel">
      <div class="mb-3 flex items-center justify-between gap-2">
        <h2 class="text-sm font-semibold">{{ historyLabel }}</h2>
        <div class="flex items-center gap-1">
          <span v-if="sessions?.length" class="text-xs text-muted-foreground tabular-nums">{{ sessions.length }}</span>
          <UiButton type="button" variant="ghost" size="icon" class="size-7" aria-label="收起会话列表" @click="historyCollapsed = true">
            <PanelLeftClose class="size-3.5" aria-hidden="true" />
          </UiButton>
        </div>
      </div>
      <AgentSessionList :sessions="sessions ?? []" :kind="props.kind" :selected="sessionId" :error="Boolean(listError)"
        @choose="choose" @create="newSession" @retry="reloadSessions()" />
    </aside>

    <section class="agent-main" aria-labelledby="assistant-heading">
      <header class="flex min-h-[4rem] shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2 sm:min-h-[4.25rem] sm:flex-nowrap sm:gap-3 sm:px-6">
        <UiButton v-if="historyCollapsed" type="button" variant="ghost" size="icon" class="hidden lg:inline-flex" aria-label="展开会话列表" @click="historyCollapsed = false">
          <PanelLeft class="size-4" aria-hidden="true" />
        </UiButton>
        <UiAdaptivePanel v-model:open="historyOpen" :title="historyLabel" description="打开已有会话或创建新会话">
          <template #trigger>
            <UiButton class="agent-history-button" variant="ghost" size="icon" aria-label="打开会话列表"><History aria-hidden="true" /></UiButton>
          </template>
          <AgentSessionList :sessions="sessions ?? []" :kind="props.kind" :selected="sessionId" :error="Boolean(listError)" @choose="choose" @create="newSession" @retry="reloadSessions()" />
        </UiAdaptivePanel>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <h1 id="assistant-heading" class="truncate text-lg font-bold tracking-tight sm:text-xl">{{ heading }}</h1>
            <span v-if="snapshot" class="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {{ snapshot.blocks.some(block => block.kind === 'receipt_review') ? '凭证记录'
                : snapshot.mode === 'replay' ? '只读回放' : snapshot.mode === 'live' ? (policy ? '在线检索' : '在线模型') : '本地基线' }}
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
          <UiButton v-if="contextCollapsed" type="button" variant="outline" size="icon" class="hidden min-[1330px]:inline-flex" aria-label="展开制度参考栏" @click="contextCollapsed = false">
            <PanelRight class="size-4" aria-hidden="true" />
          </UiButton>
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

        <template v-else>
          <UiButton v-if="contextCollapsed" type="button" variant="outline" size="icon" class="hidden min-[1330px]:inline-flex" aria-label="展开详情栏" @click="contextCollapsed = false">
            <PanelRight class="size-4" aria-hidden="true" />
          </UiButton>
          <UiAdaptivePanel title="行程信息" description="查看本次对话的差旅上下文和预算">
            <template #trigger>
              <UiButton variant="outline" size="icon" aria-label="行程信息" class="min-[1330px]:hidden"><PanelRight aria-hidden="true" /></UiButton>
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
        </template>
      </header>

      <AgentConversationThread ref="scroll" v-model:near-bottom="nearBottom">
        <div v-if="selecting || (!snapshot && connection === 'connecting')" class="agent-message-width grid gap-4 py-6" role="status" aria-label="正在读取会话">
          <div class="ml-auto h-10 w-48 skeleton-line" />
          <div class="grid gap-2">
            <div class="h-4 w-3/4 skeleton-line" />
            <div class="h-4 w-1/2 skeleton-line" />
          </div>
          <span class="sr-only">正在读取会话…</span>
        </div>
        <div v-else-if="selectionError" class="agent-message-width grid justify-items-start gap-3 py-8" role="alert">
          <p class="text-sm">{{ selectionError }}</p><UiButton variant="outline" @click="newSession">开启新会话</UiButton>
        </div>
        <div v-else-if="!snapshot && pendingPrompt" class="agent-message-width grid grid-cols-1 content-start gap-4 py-5 sm:gap-6" role="status">
          <div class="flex justify-end">
            <div class="max-w-[90%] rounded-2xl bg-muted px-3.5 py-2.5 text-sm leading-[1.75] sm:text-base">{{ pendingPrompt }}</div>
          </div>
          <div class="flex items-start gap-2.5">
            <span class="grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-muted text-xs font-semibold text-primary">行</span>
            <div class="grid flex-1 gap-2 py-2">
              <p class="text-xs text-muted-foreground">正在读取行程与规则…</p>
              <div class="h-4 w-2/3 skeleton-line" />
            </div>
          </div>
        </div>
        <div v-else-if="!snapshot && !consultation && connection === 'idle'" class="agent-message-width agent-empty">
          <h2 class="text-lg font-semibold tracking-tight sm:text-xl">{{ policy ? '查差旅制度与标准' : currentTrip ? `${currentTrip.fromCity} → ${currentTrip.toCity} · ${currentTrip.title}` : '差旅助手' }}</h2>
          <p v-if="!policy && !currentTrip" class="mt-1 text-xs text-muted-foreground">可先问行程、看预算，或在对话中说明需求。</p>
          <p v-else-if="policy && identity" class="mt-1 text-xs text-muted-foreground">按 {{ identity.department }} · {{ identity.level }} 适用标准查询</p>
          <template v-if="policy">
            <div class="mt-4 grid w-full max-w-md gap-2">
              <button v-for="promptText in quickPrompts" :key="promptText" type="button"
                class="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border bg-background px-4 py-2.5 text-left text-sm font-medium hover:border-primary"
                @click="fillSuggestion(promptText)">
                <span>{{ promptText }}</span>
                <ArrowRight class="size-4 shrink-0 text-primary" aria-hidden="true" />
              </button>
            </div>
          </template>
          <div v-else class="mt-4 grid w-full max-w-lg grid-cols-3 gap-2">
            <button v-for="entry in quickEntries" :key="entry.id" type="button" :disabled="sending"
              class="flex min-h-14 flex-col items-start justify-center gap-0.5 rounded-xl border border-border bg-background px-3 py-2.5 text-left hover:border-primary disabled:opacity-60 sm:px-4"
              @click="sendQuick(entry.id)">
              <span class="text-sm font-medium">{{ entry.label }}</span>
              <span class="hidden text-xs text-muted-foreground sm:block">{{ entry.hint }}</span>
            </button>
          </div>
        </div>
        <div v-if="snapshot" class="agent-message-width grid grid-cols-1 content-start gap-4 py-5 sm:gap-6">
          <UiButton v-if="session?.before" class="justify-self-center" variant="ghost" :disabled="loadingEarlier" @click="loadEarlier">加载更早消息</UiButton>
          <section v-if="session?.protectedSource" aria-label="受保护分支冻结提示"
            class="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--coral-border)] bg-[var(--coral-surface)] px-3.5 py-2.5 text-xs shadow-sm sm:text-sm">
            <div class="min-w-0">
              <strong class="font-semibold text-primary">假设方案 2 · 只读冻结</strong>
              <span class="ml-2 text-muted-foreground">当前追问不影响已提交申请（{{ { trial: '方案 1（试算）', employee: '方案 1（当前待审）', finance: '方案 1（财务审核中）', closed: '历史备选方案' }[session.protectedSource.state] }}）</span>
            </div>
            <div class="flex flex-wrap gap-1.5">
              <UiButton variant="ghost" size="sm" @click="refreshSessionView">刷新状态</UiButton>
              <UiButton variant="outline" size="sm" @click="chooseBranch(session.protectedSource.branchId, session.protectedSource.runId)">查看原申请</UiButton>
              <UiButton v-if="session.protectedSource.state === 'employee'" size="sm" @click="chooseBranch(session.protectedSource.branchId, session.protectedSource.runId)">以此替换原申请</UiButton>
            </div>
          </section>
          <template v-for="turn in orderedTurns" :key="turn.runId">
            <p v-if="turn.variant" class="text-xs text-muted-foreground">
              {{ { regenerate: '重新回答', edit: '编辑重问', retry: '重试' }[turn.variant.mode] }}
              <UiButton v-if="turns.some(item => item.runId === turn.variant?.runId)" size="sm" variant="ghost"
                @click="scrollToOriginal(turn.variant.runId)">查看原问题</UiButton>
            </p>
            <template v-for="({ key, message, block }, index) in turn.ordered" :key="key">
              <AgentConversationMessage v-if="message" :message="message" :heading="heading" :visible="played[message.id] ?? message.text"
                :actions="!policy && !blocked && !sending && turn.mode !== 'replay'" :failed="turn.status === 'failed' || turn.status === 'interrupted' || turn.status === 'cancelled'"
                @quote="quoteMessage(turn.runId, message.id)" @edit="editMessage(turn.runId, message.text)" @regenerate="regenerate(turn)" />
              <AgentRunBlock v-else-if="block" :block="block" :run-id="turn.runId"
                :stay-question="policy && snapshot.runId === turn.runId && snapshot.runId === session?.latestRunId && snapshot.mode !== 'replay' && snapshot.status === 'succeeded' ? turn.messages[0]?.text : undefined"
                :level="identity?.level"
                :preview="preview" :hotel="adjustedHotel" :trips="trips" :pending="steering" @adjust="adjustTrial"
                :can-select-trip="snapshot.runId === turn.runId && turn.runId === session?.latestRunId && !blocked && !sending"
                @select-trip="chooseTrip($event, turn)" @review-receipt="openReceipts"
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
            <span>{{ snapshot.status === 'interrupted'
              ? '服务重启使本次运行中断，未完成片段仅供参考。重新处理会重新核对权限与最新业务事实，已确认操作不会自动重复。'
              : `${runErrorMessage(snapshot.errorCode)} 已保留会话，可以重新处理。` }}</span>
            <UiButton v-if="snapshot.approvals.some(a => a.status === 'pending')" variant="outline" @click="scrollToPendingApproval">查看当前审批</UiButton>
            <UiButton v-else variant="outline" :disabled="sending || blocked" @click="resendLastPrompt">重新处理</UiButton>
          </div>
          <p v-if="snapshot.status === 'cancelled'" class="text-sm text-muted-foreground" role="status">本轮试算已取消。</p>
        </div>
        <div v-else-if="connection === 'error' && (errorKind === 'unauthorized' || errorKind === 'forbidden' || errorKind === 'not_found')"
          class="agent-message-width grid justify-items-start gap-3 py-8" role="alert">
          <p class="text-sm text-[var(--risk)]">{{ errorKind === 'unauthorized' ? '登录已失效，请重新登录。' : '无法访问此会话。' }}</p>
          <UiButton v-if="errorKind === 'unauthorized'" as-child variant="outline">
            <NuxtLink :to="{ path: '/auth', query: { next: route.fullPath } }">重新登录</NuxtLink>
          </UiButton>
          <UiButton v-else variant="outline" @click="newSession">开启新会话</UiButton>
        </div>
        <AgentConsultation v-if="consultation" :key="consultation.question" :request="consultation" :trips="trips ?? []"
          :run="snapshot" :level="identity?.level" :editable="editableTrial && !steering" @preview="previewDecision" @adjust="adjustTrial" @close="consultation = null" />
      </AgentConversationThread>

      <footer class="agent-message-width shrink-0 bg-background pt-2 pb-3 sm:pb-4">
        <div v-if="!nearBottom" class="mb-2 flex justify-center"><UiButton variant="outline" @click="scrollToBottom"><ArrowDown aria-hidden="true" />查看最新消息</UiButton></div>
        <p v-if="connection === 'recovering'" class="mb-2 text-sm text-muted-foreground" role="status">正在同步进度…</p>
        <div v-else-if="connection === 'error' && errorKind === 'network'" class="mb-2 flex flex-wrap items-center gap-2 text-sm text-[var(--risk)]" role="status">
          <span>暂时无法获取最新进度</span>
          <UiButton variant="outline" @click="retry">重新连接</UiButton>
        </div>
        <div v-else-if="running" class="mb-2 flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <p role="status">{{ policy ? '正在核对制度…' : (snapshot?.revision ?? 1) > 1 ? '正在重新试算…' : '正在整理回答…' }}</p>
        </div>
        <div v-else-if="snapshot?.status === 'waiting_approval'" class="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>等待审核，可继续查询；替换待审申请需确认。</span>
          <UiButton v-if="snapshot.approvals.some(a => a.status === 'pending')" size="sm" variant="outline" @click="scrollToPendingApproval">查看当前审批</UiButton>
        </div>
        <UiStatusNotice v-if="pendingNotice" class="mb-2" :tone="pendingNotice.tone === 'warning' ? 'warning' : 'info'">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>{{ pendingNotice.message }}</span>
            <div class="flex flex-wrap gap-1.5">
              <UiButton size="sm" variant="outline" :disabled="verifyingSubmission" @click="verifySubmission">重新核实</UiButton>
              <UiButton v-if="pendingNotice.canRetrySameKey" size="sm" variant="outline" :disabled="sending" @click="retryPendingAttempt">按原请求重试</UiButton>
              <UiButton size="sm" variant="ghost" @click="dismissPendingNotice">{{ pendingNotice.tone === 'info' ? '知道了' : '清除提示' }}</UiButton>
            </div>
          </div>
        </UiStatusNotice>
        <UiStatusNotice v-if="staleContext" class="mb-2" tone="error">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>行程数据未刷新，请重新读取。</span>
            <UiButton size="sm" variant="outline" @click="refreshContext">重新读取</UiButton>
          </div>
        </UiStatusNotice>
        <div v-if="replacementDiff" class="mb-2 rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm" role="region" aria-label="替换差异预览">
          <p class="font-medium">将撤回当前待审申请，并按本次调整重新试算</p>
          <dl class="mt-2 grid gap-1">
            <div class="flex justify-between gap-3"><dt class="text-muted-foreground">当前待审方案</dt><dd class="text-right">{{ replacementDiff.scenario }}</dd></div>
            <div class="flex justify-between gap-3"><dt class="text-muted-foreground">申请金额</dt><dd class="text-right tabular-nums">{{ money(replacementDiff.totalFen) }}（较基准 {{ moneyChange(replacementDiff.deltaFen) }}，超出 {{ money(replacementDiff.excessFen) }}）</dd></div>
            <div class="flex justify-between gap-3"><dt class="text-muted-foreground">当前返程日期</dt><dd class="text-right">{{ replacementDiff.returnDate }}</dd></div>
            <div class="flex justify-between gap-3"><dt class="text-muted-foreground">财务审批</dt><dd class="text-right">{{ replacementDiff.needsFinance ? '需要' : '不需要' }}</dd></div>
            <div class="flex justify-between gap-3"><dt class="shrink-0 text-muted-foreground">本次调整</dt><dd class="text-right">{{ replacement?.text }}</dd></div>
          </dl>
          <p class="mt-2 text-xs text-muted-foreground">撤回后需重新试算并再次确认；金额以重新试算结果为准，正式行程和项目余额在确认前保持不变。</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <UiButton @click="confirmReplacement">确认撤回并重新试算</UiButton>
            <UiButton variant="outline" @click="replacement = null; replacementDiff = null">取消</UiButton>
          </div>
        </div>
        <div v-else-if="replacement" class="mb-2 rounded-xl border border-border bg-muted/30 px-3 py-2 text-sm">
          <p>{{ replacementError || '正在读取待审申请…' }}</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <UiButton @click="confirmReplacement">撤回待审申请并重新试算</UiButton>
            <UiButton variant="outline" @click="replacement = null; replacementError = ''">保留申请</UiButton>
          </div>
        </div>
        <div v-else-if="!policy && snapshot?.approvals.some(a => a.status === 'pending') && routeInput(draft) === 'change'" class="mb-2 flex flex-wrap gap-2">
          <UiButton variant="outline" @click="previewReplacement">预览替换待审申请</UiButton>
        </div>
        <div v-if="quoted || editing" class="mb-2 flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-sm">
          <span>{{ quoted ? '已引用上方回答' : '根据历史问题重问' }}</span>
          <UiButton variant="ghost" size="sm" @click="quoted = undefined; editing = undefined">移除</UiButton>
        </div>
        <UiStatusNotice v-if="submitError" class="mb-2" tone="error">{{ submitError }}</UiStatusNotice>
        <p v-if="storageBlocked && draft" role="status" class="mb-2 text-xs text-muted-foreground">浏览器限制了草稿存储，当前文字保留在此页面。</p>
        <TripSteering v-if="canSteer && !snapshot?.blocks.some(b => b.kind === 'missing_information')" :pending="steering" @adjust="adjustTrial" />
        <div v-if="!policy && contextPills.length" aria-label="快捷上下文提示" class="mb-2 flex gap-1.5 overflow-x-auto pb-0.5 md:hidden">
          <NuxtLink
            v-for="pill in contextPills"
            :key="pill.key"
            :to="pill.to ?? '/tools'"
            class="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--coral-border)] bg-[var(--coral-surface)] px-3 text-xs font-medium text-primary"
          >
            {{ pill.label }} →
          </NuxtLink>
        </div>
        <div v-if="!policy && currentTrip && !running && !selecting" class="mb-1 flex flex-wrap gap-1">
          <UiButton size="sm" variant="ghost" class="h-8 min-h-8 px-2 text-xs text-muted-foreground hover:text-foreground" @click="openCalculator('decision')">行程决策</UiButton>
          <UiButton size="sm" variant="ghost" class="h-8 min-h-8 px-2 text-xs text-muted-foreground hover:text-foreground" @click="openCalculator('stay')">住宿试算</UiButton>
        </div>
        <AgentPromptInput ref="composer" v-model="draft" :blocked="blocked" :pending="sending"
          :running="running && !policy" :label="policy ? '制度问题' : undefined" :placeholder="policy ? '输入要查询的差旅制度…' : undefined"
          :attachments="!policy" @send="send()" @stop="cancelTrial" @attachments="openReceipts()" @plan="planTrip()"
          @paste-files="files => openReceipts(undefined, files)" />
      </footer>
      <AgentReceiptComposer v-if="!policy && receiptOpen" v-model:open="receiptOpen" :trips="trips ?? []" :initial-trip="receiptTrip"
        :initial-files="receiptInitialFiles" :reference-ids="receiptReference?.attachmentIds" :reference-version="receiptReference?.evidenceVersion"
        :linking="receiptLinking" :link-error="receiptError" @link="linkReceipt" @progress-changed="tripsQuery.refresh()" />
    </section>

    <aside v-if="policy" class="agent-context" aria-label="制度原文">
      <div class="grid gap-4">
        <div class="flex items-center justify-between gap-2">
          <TabsRoot v-model="contextTab">
            <TabsList class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" aria-label="制度右侧栏视图">
              <TabsTrigger value="context" class="rounded-md border border-transparent px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
                制度参考
              </TabsTrigger>
              <TabsTrigger value="trajectory" class="rounded-md border border-transparent px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
                检索轨迹
              </TabsTrigger>
            </TabsList>
          </TabsRoot>
          <div class="flex items-center gap-2 text-xs font-medium text-primary">
            <NuxtLink to="/policies" class="hover:underline">制度库</NuxtLink>
            <NuxtLink to="/policies?tab=knowledge" class="hover:underline">知识文档</NuxtLink>
            <UiButton type="button" variant="ghost" size="icon" class="size-7 text-muted-foreground" aria-label="收起制度参考栏" @click="contextCollapsed = true">
              <PanelRightClose class="size-3.5" aria-hidden="true" />
            </UiButton>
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
          <TabsRoot v-model="contextTab">
            <TabsList class="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs font-medium" aria-label="差旅右侧栏视图">
              <TabsTrigger value="context" class="rounded-md border border-transparent px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
                业务上下文
              </TabsTrigger>
              <TabsTrigger value="trajectory" class="rounded-md border border-transparent px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:border-ring focus-visible:outline-none data-[state=active]:border-border data-[state=active]:bg-background data-[state=active]:text-foreground">
                轨迹与计算
              </TabsTrigger>
            </TabsList>
          </TabsRoot>
          <div class="flex items-center gap-1">
            <NuxtLink v-if="currentTrip" :to="`/trips/${currentTrip.id}`" class="text-xs font-medium text-primary hover:underline">完整账单</NuxtLink>
            <UiButton type="button" variant="ghost" size="icon" class="size-7 text-muted-foreground" aria-label="收起详情栏" @click="contextCollapsed = true">
              <PanelRightClose class="size-3.5" aria-hidden="true" />
            </UiButton>
          </div>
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
