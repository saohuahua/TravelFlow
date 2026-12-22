import type { PlanBody, StoredPlan, PlanSummary } from '@travelflow/shared/plan';
import { errorPayload } from '~/lib/ui';

export type PlanSaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict' | 'offline';

/** Vue refs expose reactive proxies; clone through JSON so structuredClone never sees a proxy. */
function cloneBody(value: PlanBody): PlanBody {
  return JSON.parse(JSON.stringify(value)) as PlanBody;
}

/** Shared planning draft state: manual first save, then 800ms debounced single-flight autosave. */
export function usePlanEditor() {
  const plan = ref<StoredPlan | null>(null);
  const body = ref<PlanBody | null>(null);
  const state = ref<PlanSaveState>('saved');
  const error = ref('');
  const pending = ref(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saving = false;
  let queued = false;

  function clearTimer() { if (timer) { clearTimeout(timer); timer = undefined; } }

  function setPlan(next: StoredPlan | null) {
    clearTimer();
    plan.value = next;
    body.value = next ? cloneBody(next.body) : null;
    state.value = 'saved';
    error.value = '';
    pending.value = false;
  }

  function schedule() {
    clearTimer();
    pending.value = true;
    timer = setTimeout(() => { timer = undefined; void save(); }, 800);
  }

  function touch() {
    if (!plan.value) return;
    if (state.value !== 'saving') state.value = 'dirty';
    schedule();
  }

  async function save(): Promise<boolean> {
    if (!plan.value || !body.value) return false;
    if (!body.value.title.trim()) { pending.value = false; state.value = 'dirty'; error.value = '请填写规划标题'; return false; }
    if (saving) { queued = true; return false; }
    clearTimer();
    pending.value = false;
    saving = true;
    state.value = 'saving';
    error.value = '';
    const version = plan.value.version;
    const snapshot = cloneBody(body.value);
    try {
      const next = await $fetch<StoredPlan>(`/api/plans/${plan.value.id}`, {
        method: 'PATCH',
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { expectedVersion: version, body: snapshot },
      });
      if (plan.value?.id === next.id) {
        const changedDuringSave = JSON.stringify(snapshot) !== JSON.stringify(body.value);
        plan.value = next;
        if (!changedDuringSave) { body.value = cloneBody(next.body); state.value = 'saved'; }
        else state.value = 'dirty';
      }
      return true;
    } catch (cause) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        state.value = 'offline';
        error.value = '当前离线，修改保留在内存中，恢复后再保存';
      } else {
        const payload = errorPayload(cause) as { code?: string; message?: string };
        state.value = payload?.code === 'VERSION_CHANGED' || payload?.code === 'PLAN_TRASHED' ? 'conflict' : 'error';
        error.value = payload?.message ?? '保存未完成，请重试';
      }
      return false;
    } finally {
      saving = false;
      if (queued) {
        queued = false;
        if (state.value === 'dirty') schedule();
      }
    }
  }

  async function flush(): Promise<boolean> {
    clearTimer();
    if (!plan.value || state.value === 'saved') return true;
    return save();
  }

  async function create(bodyValue: PlanBody, copyOf?: { id: string; expectedVersion: number }): Promise<StoredPlan> {
    const created = await $fetch<StoredPlan>(copyOf ? `/api/plans` : '/api/plans', {
      method: 'POST',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: copyOf ? { copyOf: copyOf.id, expectedVersion: copyOf.expectedVersion } : { body: bodyValue },
    });
    setPlan(created);
    return created;
  }

  async function saveAsCopy(): Promise<StoredPlan | null> {
    if (!plan.value || !body.value) return null;
    const base = cloneBody(body.value);
    const suffix = '（副本）';
    const nextTitle = base.title.endsWith(suffix) ? base.title : `${base.title.slice(0, Math.max(1, 120 - suffix.length))}${suffix}`;
    const copyBody: PlanBody = {
      ...base,
      title: nextTitle,
      items: base.items.map((item) => ({
        ...item,
        id: crypto.randomUUID(),
        source: item.source === 'verified' ? 'suggestion' : item.source,
      })),
      checks: base.checks.map((check) => ({ ...check, id: crypto.randomUUID() })),
    };
    return create(copyBody);
  }

  async function reload(): Promise<StoredPlan> {
    if (!plan.value) throw new Error('no plan');
    const fresh = await $fetch<StoredPlan>(`/api/plans/${plan.value.id}`);
    setPlan(fresh);
    return fresh;
  }

  onScopeDispose(() => { clearTimer(); });

  return { plan, body, state, error, pending, setPlan, touch, save, flush, create, saveAsCopy, reload, clearTimer };
}

export function planSummaries(list: PlanSummary[]) {
  return list;
}
