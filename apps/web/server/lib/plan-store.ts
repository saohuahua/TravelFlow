import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { planBodySchema, type PlanBody, type PlanSummary, type StoredPlan } from '@travelflow/shared/plan';
import type { Scope } from './demo-identity';
import { fail } from './demo-http';

const now = () => new Date().toISOString();
const owner = (scope: Scope) => [scope.tenantId, scope.actorId] as const;

interface PlanRow {
  id: string;
  version: number;
  title: string;
  city: string | null;
  start_date: string | null;
  end_date: string | null;
  body_json: string;
  created_at: string;
  updated_at: string;
  trashed_at: string | null;
}

function parseBody(raw: string): PlanBody {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { fail(500, 'PLAN_CORRUPT', '规划草稿无法读取'); }
  const parsed = planBodySchema.safeParse(value);
  if (!parsed.success) fail(500, 'PLAN_CORRUPT', '规划草稿无法读取');
  return parsed.data;
}

function summarize(row: PlanRow): { summary: PlanSummary; body: PlanBody } {
  const body = parseBody(row.body_json);
  return {
    body,
    summary: {
      id: row.id,
      version: row.version,
      title: row.title,
      ...(row.city ? { city: row.city } : {}),
      ...(row.start_date ? { startDate: row.start_date } : {}),
      ...(row.end_date ? { endDate: row.end_date } : {}),
      itemCount: body.items.length,
      unfinishedChecks: body.checks.filter((check) => !check.done).length,
      updatedAt: row.updated_at,
      trashedAt: row.trashed_at,
    },
  };
}

function linkedTripOf(db: DatabaseSync, scope: Scope, planId: string): string | null {
  const row = db.prepare('SELECT trip_id FROM demo_plan_promotions WHERE tenant_id = ? AND actor_id = ? AND plan_id = ?')
    .get(scope.tenantId, scope.actorId, planId);
  return row?.trip_id ? String(row.trip_id) : null;
}

export function listPlans(db: DatabaseSync, scope: Scope, options: { trash?: boolean; cursor?: string; limit?: number } = {}) {
  const rows = db.prepare(`SELECT * FROM demo_travel_plans
    WHERE tenant_id = ? AND actor_id = ? AND (trashed_at IS NOT NULL) = ?
    ORDER BY updated_at DESC, id DESC`).all(...owner(scope), options.trash ? 1 : 0) as unknown as PlanRow[];
  const summaries = rows.map((row) => ({ ...summarize(row).summary, linkedTripId: linkedTripOf(db, scope, row.id) }));
  const cursorOf = (plan: PlanSummary) => JSON.stringify([plan.updatedAt, plan.id]);
  if (!options.cursor) {
    const limit = options.limit ?? 20;
    const plans = summaries.slice(0, limit);
    return { plans, nextCursor: plans.length < summaries.length ? cursorOf(plans.at(-1)!) : null };
  }
  const index = summaries.findIndex((plan) => cursorOf(plan) === options.cursor);
  if (index === -1) fail(409, 'PLAN_LIST_CHANGED', '规划草稿列表已更新，请重新加载');
  const limit = options.limit ?? 20;
  const plans = summaries.slice(index + 1, index + 1 + limit);
  return { plans, nextCursor: index + 1 + plans.length < summaries.length && plans.length ? cursorOf(plans.at(-1)!) : null };
}

function readRow(db: DatabaseSync, scope: Scope, id: string): PlanRow {
  const row = db.prepare(`SELECT * FROM demo_travel_plans WHERE id = ? AND tenant_id = ? AND actor_id = ?`)
    .get(id, ...owner(scope)) as unknown as PlanRow | undefined;
  if (!row) fail(404, 'PLAN_NOT_FOUND', '未找到该规划草稿');
  return row;
}

export function readPlan(db: DatabaseSync, scope: Scope, id: string): StoredPlan {
  const row = readRow(db, scope, id);
  const { summary, body } = summarize(row);
  return { ...summary, linkedTripId: linkedTripOf(db, scope, id), body, createdAt: row.created_at };
}

function insertPlan(db: DatabaseSync, scope: Scope, body: PlanBody, source?: { sessionId?: string; branchId?: string }) {
  const id = randomUUID();
  const at = now();
  db.prepare(`INSERT INTO demo_travel_plans (id, tenant_id, actor_id, version, title, city, start_date, end_date,
      body_json, source_session_id, source_branch_id, created_at, updated_at)
    VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, ...owner(scope), body.title, body.city ?? null, body.startDate ?? null, body.endDate ?? null,
      JSON.stringify(body), source?.sessionId ?? null, source?.branchId ?? null, at, at);
  return readPlan(db, scope, id);
}

export function createPlan(db: DatabaseSync, scope: Scope, body: PlanBody, source?: { sessionId?: string; branchId?: string }) {
  return insertPlan(db, scope, body, source);
}

/** Copy rebuilds item IDs and clears checks, policy refs, times and booking-style markers. */
export function copyPlan(db: DatabaseSync, scope: Scope, sourceId: string, expectedVersion: number) {
  const source = readPlan(db, scope, sourceId);
  if (source.trashedAt) fail(409, 'PLAN_TRASHED', '回收站中的草稿请先恢复');
  if (source.version !== expectedVersion) fail(409, 'VERSION_CHANGED', '草稿已被更新，请刷新后再复制');
  const body: PlanBody = {
    ...source.body,
    title: `${source.body.title}（副本）`.slice(0, 80),
    items: source.body.items.map((item) => ({
      ...item,
      id: randomUUID(),
      source: item.source === 'verified' ? 'suggestion' : item.source,
      ...(item.note ? { note: item.note } : {}),
    })),
    checks: source.body.checks.map((check) => ({ id: randomUUID(), label: check.label, done: false })),
    refs: [],
  };
  return insertPlan(db, scope, body);
}

function nextBody(db: DatabaseSync, scope: Scope, id: string, expectedVersion: number) {
  const row = readRow(db, scope, id);
  if (row.trashed_at) fail(409, 'PLAN_TRASHED', '回收站中的草稿不可编辑');
  if (row.version !== expectedVersion) fail(409, 'VERSION_CHANGED', '草稿已被更新，请比较后再保存');
  return row;
}

export function savePlan(db: DatabaseSync, scope: Scope, id: string, expectedVersion: number, body: PlanBody) {
  const row = nextBody(db, scope, id, expectedVersion);
  const at = now();
  const result = db.prepare(`UPDATE demo_travel_plans SET version = version + 1, title = ?, city = ?, start_date = ?,
      end_date = ?, body_json = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND actor_id = ? AND version = ? AND trashed_at IS NULL`)
    .run(body.title, body.city ?? null, body.startDate ?? null, body.endDate ?? null, JSON.stringify(body), at,
      row.id, ...owner(scope), expectedVersion);
  if (!result.changes) fail(409, 'VERSION_CHANGED', '草稿已被更新，请比较后再保存');
  return readPlan(db, scope, id);
}

export function renamePlan(db: DatabaseSync, scope: Scope, id: string, expectedVersion: number, title: string) {
  const row = nextBody(db, scope, id, expectedVersion);
  const body = { ...parseBody(row.body_json), title };
  const result = db.prepare(`UPDATE demo_travel_plans SET version = version + 1, title = ?, body_json = ?, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ? AND version = ? AND trashed_at IS NULL`)
    .run(title, JSON.stringify(body), now(), row.id, ...owner(scope), expectedVersion);
  if (!result.changes) fail(409, 'VERSION_CHANGED', '草稿已被更新，请比较后再保存');
  return readPlan(db, scope, id);
}

export function trashPlan(db: DatabaseSync, scope: Scope, id: string, expectedVersion: number) {
  const row = readRow(db, scope, id);
  if (row.trashed_at) fail(409, 'PLAN_TRASHED', '草稿已在回收站');
  if (row.version !== expectedVersion) fail(409, 'VERSION_CHANGED', '草稿已被更新，请刷新后再操作');
  const at = now();
  const result = db.prepare(`UPDATE demo_travel_plans SET version = version + 1, trashed_at = ?, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ? AND version = ? AND trashed_at IS NULL`)
    .run(at, at, row.id, ...owner(scope), expectedVersion);
  if (!result.changes) fail(409, 'VERSION_CHANGED', '草稿已被更新，请刷新后再操作');
  return readPlan(db, scope, id);
}

export function restorePlan(db: DatabaseSync, scope: Scope, id: string, expectedVersion: number) {
  const row = readRow(db, scope, id);
  if (!row.trashed_at) fail(409, 'PLAN_NOT_TRASHED', '草稿不在回收站');
  if (row.version !== expectedVersion) fail(409, 'VERSION_CHANGED', '草稿已被更新，请刷新后再操作');
  const result = db.prepare(`UPDATE demo_travel_plans SET version = version + 1, trashed_at = NULL, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ? AND version = ? AND trashed_at IS NOT NULL`)
    .run(now(), row.id, ...owner(scope), expectedVersion);
  if (!result.changes) fail(409, 'VERSION_CHANGED', '草稿已被更新，请刷新后再操作');
  return readPlan(db, scope, id);
}
