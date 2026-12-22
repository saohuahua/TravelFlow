import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import type { PlanPromoteInput, PlanPromoteProjection } from '@travelflow/shared/plan';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';
import { readPlan } from './plan-store';

interface PromoteActionRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  plan_id: string;
  plan_version: number;
  payload_json: string;
  payload_hash: string;
  status: PlanPromoteProjection['status'];
  expires_at: string;
  decision: 'approve' | 'reject' | null;
  result_json: string | null;
}

interface PromotePayload {
  planId: string;
  planVersion: number;
  title: string;
  fromCity: string;
  toCity: string;
  startDate: string;
  endDate: string;
  budgetFen: number;
  projectId: string;
}

function hashPayload(tenantId: string, actorId: string, payload: PromotePayload) {
  return policyHash({ kind: 'trip.create', tenantId, actorId, payload });
}

function toProjection(row: PromoteActionRow, linkedTripId?: string | null): PlanPromoteProjection {
  const p = JSON.parse(row.payload_json) as PromotePayload;
  return {
    actionId: row.id,
    kind: 'trip.create',
    planId: row.plan_id,
    planVersion: row.plan_version,
    title: p.title,
    fromCity: p.fromCity,
    toCity: p.toCity,
    startDate: p.startDate,
    endDate: p.endDate,
    budgetFen: p.budgetFen,
    payloadHash: row.payload_hash,
    expiresAt: row.expires_at,
    status: row.status,
    linkedTripId: linkedTripId ?? null,
  };
}

export function proposePlanPromote(db: DatabaseSync, scope: Scope, planId: string, input: PlanPromoteInput): PlanPromoteProjection {
  const plan = readPlan(db, scope, planId);
  if (plan.trashedAt) fail(409, 'PLAN_TRASHED', '回收站中的草稿无法转为正式行程');
  if (plan.version !== input.expectedVersion) fail(409, 'VERSION_CHANGED', '草稿版本已更新，请刷新后再立项');
  const existingLink = db.prepare('SELECT trip_id FROM demo_plan_promotions WHERE tenant_id = ? AND actor_id = ? AND plan_id = ?')
    .get(scope.tenantId, scope.actorId, planId);
  if (existingLink?.trip_id) {
    fail(409, 'PLAN_ALREADY_PROMOTED', `该草稿已转为正式行程 ${String(existingLink.trip_id)}`);
  }
  const existingPending = db.prepare(`SELECT * FROM demo_trip_promote_actions
    WHERE tenant_id = ? AND actor_id = ? AND plan_id = ? AND status = 'pending'`).get(scope.tenantId, scope.actorId, planId) as unknown as PromoteActionRow | undefined;
  if (existingPending && Date.parse(existingPending.expires_at) > Date.now() && existingPending.plan_version === plan.version) {
    return toProjection(existingPending);
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const startDate = plan.body.startDate ?? today;
  const endDate = plan.body.endDate && plan.body.endDate >= startDate ? plan.body.endDate : startDate;
  const payload: PromotePayload = {
    planId: plan.id,
    planVersion: plan.version,
    title: plan.body.title,
    fromCity: input.fromCity || '上海',
    toCity: plan.body.city || '深圳',
    startDate,
    endDate,
    budgetFen: input.budgetFen ?? 300_000,
    projectId: input.projectId ?? 'customer-delivery',
  };
  const id = randomUUID();
  const payloadJson = JSON.stringify(payload);
  const parsed = JSON.parse(payloadJson) as PromotePayload;
  const payloadHash = hashPayload(scope.tenantId, scope.actorId, parsed);
  const expiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  db.prepare(`INSERT INTO demo_trip_promote_actions (id, tenant_id, actor_id, plan_id, plan_version, payload_json, payload_hash, status, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
    .run(id, scope.tenantId, scope.actorId, planId, plan.version, payloadJson, payloadHash, expiresAt, new Date().toISOString());
  const row = db.prepare('SELECT * FROM demo_trip_promote_actions WHERE id = ?').get(id) as unknown as PromoteActionRow;
  return toProjection(row);
}

export function resolvePlanPromote(db: DatabaseSync, scope: Scope, actionId: string, decision: 'approve' | 'reject', payloadHash: string) {
  const row = db.prepare('SELECT * FROM demo_trip_promote_actions WHERE id = ? AND tenant_id = ?').get(actionId, scope.tenantId) as unknown as PromoteActionRow | undefined;
  if (!row) return undefined;
  if (row.actor_id !== scope.actorId) fail(404, 'ACTION_NOT_FOUND', '未找到该立项确认单');
  const payload = JSON.parse(row.payload_json) as PromotePayload;
  if (payloadHash !== row.payload_hash || hashPayload(row.tenant_id, row.actor_id, payload) !== row.payload_hash) {
    fail(409, 'PAYLOAD_CHANGED', '立项载荷已变化，请重新发起');
  }
  if (row.status !== 'pending') {
    const existing = row.result_json ? JSON.parse(row.result_json) as { tripId?: string; status: PlanPromoteProjection['status'] } : { status: row.status };
    return { receipt: { actionId, status: existing.status, tripId: existing.tripId ?? null } };
  }
  if (Date.parse(row.expires_at) <= Date.now()) {
    db.prepare(`UPDATE demo_trip_promote_actions SET status = 'expired', result_json = ? WHERE id = ?`).run(JSON.stringify({ status: 'expired' }), actionId);
    return { receipt: { actionId, status: 'expired' as const, tripId: null } };
  }
  if (decision === 'reject') {
    db.prepare(`UPDATE demo_trip_promote_actions SET status = 'rejected', decision = 'reject', result_json = ? WHERE id = ?`)
      .run(JSON.stringify({ status: 'rejected' }), actionId);
    return { receipt: { actionId, status: 'rejected' as const, tripId: null } };
  }
  const existingPromo = db.prepare('SELECT trip_id FROM demo_plan_promotions WHERE tenant_id = ? AND plan_id = ?')
    .get(scope.tenantId, row.plan_id);
  if (existingPromo?.trip_id) {
    const tripId = String(existingPromo.trip_id);
    db.prepare(`UPDATE demo_trip_promote_actions SET status = 'applied', decision = 'approve', result_json = ? WHERE id = ?`)
      .run(JSON.stringify({ status: 'applied', tripId }), actionId);
    return { receipt: { actionId, status: 'applied' as const, tripId } };
  }
  const currentPlan = db.prepare('SELECT version, trashed_at FROM demo_travel_plans WHERE id = ? AND tenant_id = ? AND actor_id = ?')
    .get(row.plan_id, scope.tenantId, scope.actorId);
  if (!currentPlan || currentPlan.trashed_at || Number(currentPlan.version) !== row.plan_version) {
    db.prepare(`UPDATE demo_trip_promote_actions SET status = 'stale', result_json = ? WHERE id = ?`)
      .run(JSON.stringify({ status: 'stale' }), actionId);
    return { receipt: { actionId, status: 'stale' as const, tripId: null } };
  }
  const tripId = `TRIP-${randomUUID().slice(0, 8).toUpperCase()}`;
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO demo_trips (tenant_id, actor_id, id, title, from_city, to_city, start_date, end_date, estimated_fen, budget_fen, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`)
    .run(scope.tenantId, scope.actorId, tripId, payload.title, payload.fromCity, payload.toCity,
      payload.startDate, payload.endDate, Math.min(payload.budgetFen, 200_000), payload.budgetFen);
  db.prepare(`INSERT INTO demo_trip_budget_refs (tenant_id, trip_id, project_id, budget_month)
    VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`)
    .run(scope.tenantId, tripId, payload.projectId, payload.startDate.slice(0, 7));
  db.prepare(`INSERT INTO demo_plan_promotions (tenant_id, actor_id, plan_id, action_id, trip_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)`).run(scope.tenantId, scope.actorId, row.plan_id, actionId, tripId, at);
  db.prepare(`UPDATE demo_trip_promote_actions SET status = 'applied', decision = 'approve', result_json = ? WHERE id = ? AND status = 'pending'`)
    .run(JSON.stringify({ status: 'applied', tripId }), actionId);
  return { receipt: { actionId, status: 'applied' as const, tripId } };
}
