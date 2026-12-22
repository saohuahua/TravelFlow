import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  findTool, travelTools,
  type MeSearchKind, type MeSearchResult, type PersonalItem, type PersonalItemKind, type ShortcutItem, type ShortcutResourceType,
} from '@travelflow/shared/tools';
import type { Identity } from '@travelflow/shared/protocol';
import { fail } from './demo-http';
import { listSessions, listTrips } from './demo-repository';
import { listPolicyVersions, policyScope } from './policy-store';
import { listPlans } from './plan-store';

const now = () => new Date().toISOString();
const owner = (identity: Identity) => [identity.tenantId, identity.actorId] as const;

interface PersonalRow {
  id: string;
  trip_id: string;
  kind: PersonalItemKind;
  item_key: string | null;
  source_version: number | null;
  title: string;
  body_json: string;
  business_date: string | null;
  amount_fen: number | null;
  version: number;
  updated_at: string;
}

interface ShortcutRow {
  resource_type: ShortcutResourceType;
  resource_id: string;
  pinned: number;
  last_opened_at: string | null;
  version: number;
}

function toPersonal(row: PersonalRow): PersonalItem {
  let body: { note?: string; done?: boolean } = {};
  try { body = JSON.parse(row.body_json) as { note?: string; done?: boolean }; } catch { body = {}; }
  return {
    id: row.id,
    tripId: row.trip_id,
    kind: row.kind,
    itemKey: row.item_key,
    sourceVersion: row.source_version,
    title: row.title,
    note: typeof body.note === 'string' ? body.note : '',
    businessDate: row.business_date,
    amountFen: row.amount_fen,
    done: body.done === true,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

function ownedTrip(db: DatabaseSync, identity: Identity, tripId: string) {
  const row = db.prepare(`SELECT id, title, to_city, start_date, end_date FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?`)
    .get(...owner(identity), tripId) as { id: string; title: string; to_city: string; start_date: string; end_date: string } | undefined;
  if (!row) fail(404, 'TRIP_NOT_FOUND', '未找到该行程');
  return row;
}

export function listPersonalItems(db: DatabaseSync, identity: Identity, options: { tripId: string; kind?: PersonalItemKind; cursor?: string; limit?: number }) {
  ownedTrip(db, identity, options.tripId);
  const kind = options.kind ?? null;
  const rows = db.prepare(`SELECT * FROM demo_personal_trip_items
    WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND (? IS NULL OR kind = ?)
    ORDER BY updated_at DESC, id DESC`).all(...owner(identity), options.tripId, kind, kind) as unknown as PersonalRow[];
  const items = rows.map(toPersonal);
  const cursorOf = (item: PersonalItem) => JSON.stringify([item.updatedAt, item.id]);
  const limit = options.limit ?? 50;
  const offset = options.cursor ? items.findIndex((item) => cursorOf(item) === options.cursor) + 1 : 0;
  if (options.cursor && !offset) fail(409, 'PERSONAL_LIST_CHANGED', '个人记录已有变化，请重新加载');
  const page = items.slice(offset, offset + limit);
  return { items: page, nextCursor: offset + page.length < items.length && page.length ? cursorOf(page.at(-1)!) : null };
}

type CreateInput =
  | { kind: 'check'; tripId: string; itemKey: string; sourceVersion: number; title: string; done?: boolean }
  | { kind: 'note'; tripId: string; title: string; note?: string; businessDate?: string }
  | { kind: 'expense'; tripId: string; title: string; amountFen: number; businessDate: string; note?: string };

export function createPersonalItem(db: DatabaseSync, identity: Identity, input: CreateInput): { item: PersonalItem; created: boolean } {
  ownedTrip(db, identity, input.tripId);
  if (input.kind === 'check') {
    const existing = db.prepare(`SELECT * FROM demo_personal_trip_items
      WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? AND kind = 'check' AND item_key = ? AND source_version = ?`)
      .get(...owner(identity), input.tripId, input.itemKey, input.sourceVersion) as unknown as PersonalRow | undefined;
    if (existing) return { item: toPersonal(existing), created: false };
  }
  const id = randomUUID();
  const at = now();
  const body = input.kind === 'check' ? { done: input.done === true }
    : input.kind === 'note' ? { ...(input.note ? { note: input.note } : {}) }
      : { ...(input.note ? { note: input.note } : {}) };
  const businessDate = input.kind === 'note' ? input.businessDate ?? null : input.kind === 'expense' ? input.businessDate : null;
  const amountFen = input.kind === 'expense' ? input.amountFen : null;
  const itemKey = input.kind === 'check' ? input.itemKey : null;
  const sourceVersion = input.kind === 'check' ? input.sourceVersion : null;
  db.prepare(`INSERT INTO demo_personal_trip_items (id, tenant_id, actor_id, trip_id, kind, item_key, source_version, title, body_json, business_date, amount_fen, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, ...owner(identity), input.tripId, input.kind, itemKey, sourceVersion, input.title, JSON.stringify(body), businessDate, amountFen, at, at);
  const row = db.prepare('SELECT * FROM demo_personal_trip_items WHERE id = ? AND tenant_id = ? AND actor_id = ?').get(id, ...owner(identity)) as unknown as PersonalRow;
  return { item: toPersonal(row), created: true };
}

type UpdateInput = {
  expectedVersion: number; action: 'check' | 'correct' | 'withdraw';
  done?: boolean; title?: string; note?: string; businessDate?: string; amountFen?: number;
};

export function updatePersonalItem(db: DatabaseSync, identity: Identity, id: string, input: UpdateInput): { item: PersonalItem | null; withdrawn: boolean } {
  const row = db.prepare('SELECT * FROM demo_personal_trip_items WHERE id = ? AND tenant_id = ? AND actor_id = ?')
    .get(id, ...owner(identity)) as unknown as PersonalRow | undefined;
  if (!row) fail(404, 'PERSONAL_ITEM_NOT_FOUND', '未找到该个人记录');
  if (row.version !== input.expectedVersion) fail(409, 'VERSION_CHANGED', '这条个人记录已被更新，请重新加载');
  if (input.action === 'withdraw') {
    db.prepare('DELETE FROM demo_personal_trip_items WHERE id = ? AND tenant_id = ? AND actor_id = ?').run(id, ...owner(identity));
    return { item: null, withdrawn: true };
  }
  if (input.action === 'check' && row.kind !== 'check') fail(422, 'ACTION_NOT_ALLOWED', '只有核对项可以勾选');
  let body: { note?: string; done?: boolean } = {};
  try { body = JSON.parse(row.body_json) as { note?: string; done?: boolean }; } catch { body = {}; }
  let title = row.title;
  let businessDate = row.business_date;
  let amountFen = row.amount_fen;
  if (input.action === 'check') body = { ...body, done: input.done ?? !body.done };
  else {
    if (input.title !== undefined) title = input.title;
    if (input.note !== undefined) body = { ...body, note: input.note };
    if (input.businessDate !== undefined) businessDate = input.businessDate;
    if (input.amountFen !== undefined) {
      if (row.kind !== 'expense') fail(422, 'ACTION_NOT_ALLOWED', '只有个人消费可以修改金额');
      amountFen = input.amountFen;
    }
  }
  if (row.kind === 'expense' && businessDate === null) fail(422, 'ACTION_NOT_ALLOWED', '个人消费需要日期');
  db.prepare(`UPDATE demo_personal_trip_items SET title = ?, body_json = ?, business_date = ?, amount_fen = ?, version = version + 1, updated_at = ?
    WHERE id = ? AND tenant_id = ? AND actor_id = ?`).run(title, JSON.stringify(body), businessDate, amountFen, now(), id, ...owner(identity));
  const updated = db.prepare('SELECT * FROM demo_personal_trip_items WHERE id = ? AND tenant_id = ? AND actor_id = ?')
    .get(id, ...owner(identity)) as unknown as PersonalRow;
  return { item: toPersonal(updated), withdrawn: false };
}

function resolveShortcut(db: DatabaseSync, identity: Identity, type: ShortcutResourceType, id: string): { title: string; to: string } | null {
  if (type === 'tool') {
    const tool = findTool(id);
    return tool ? { title: tool.title, to: `/tools?tool=${encodeURIComponent(tool.key)}` } : null;
  }
  if (type === 'trip') {
    const row = db.prepare(`SELECT id, title FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?`).get(...owner(identity), id) as { id: string; title: string } | undefined;
    return row ? { title: row.title, to: `/trips/${encodeURIComponent(row.id)}` } : null;
  }
  const row = db.prepare(`SELECT id, title FROM demo_travel_plans WHERE tenant_id = ? AND actor_id = ? AND id = ? AND trashed_at IS NULL`)
    .get(...owner(identity), id) as { id: string; title: string } | undefined;
  return row ? { title: row.title, to: `/profile?tab=trips&section=plans&plan=${encodeURIComponent(row.id)}` } : null;
}

export function listShortcuts(db: DatabaseSync, identity: Identity): { items: ShortcutItem[] } {
  const rows = db.prepare(`SELECT resource_type, resource_id, pinned, last_opened_at, version FROM demo_me_shortcuts
    WHERE tenant_id = ? AND actor_id = ? ORDER BY pinned DESC, (last_opened_at IS NULL), last_opened_at DESC, version DESC`)
    .all(...owner(identity)) as unknown as ShortcutRow[];
  const items: ShortcutItem[] = [];
  for (const row of rows) {
    const resolved = resolveShortcut(db, identity, row.resource_type, row.resource_id);
    if (!resolved) continue;
    items.push({
      resourceType: row.resource_type, resourceId: row.resource_id, pinned: Boolean(row.pinned),
      lastOpenedAt: row.last_opened_at, title: resolved.title, to: resolved.to, version: row.version,
    });
  }
  return { items };
}

export function patchShortcut(db: DatabaseSync, identity: Identity, input: { resourceType: ShortcutResourceType; resourceId: string; action: 'pin' | 'unpin' | 'open' }) {
  const resolved = resolveShortcut(db, identity, input.resourceType, input.resourceId);
  if (!resolved) fail(404, 'SHORTCUT_TARGET_NOT_FOUND', '未找到可收藏的内容');
  const row = db.prepare(`SELECT resource_type, resource_id, pinned, last_opened_at, version FROM demo_me_shortcuts
    WHERE tenant_id = ? AND actor_id = ? AND resource_type = ? AND resource_id = ?`).get(...owner(identity), input.resourceType, input.resourceId) as unknown as ShortcutRow | undefined;
  const at = now();
  if (row) {
    const pinned = input.action === 'pin' ? 1 : input.action === 'unpin' ? 0 : row.pinned;
    const opened = input.action === 'open' ? at : row.last_opened_at;
    db.prepare(`UPDATE demo_me_shortcuts SET pinned = ?, last_opened_at = ?, version = version + 1, updated_at = ?
      WHERE tenant_id = ? AND actor_id = ? AND resource_type = ? AND resource_id = ?`)
      .run(pinned, opened, at, ...owner(identity), input.resourceType, input.resourceId);
  } else {
    db.prepare(`INSERT INTO demo_me_shortcuts (tenant_id, actor_id, resource_type, resource_id, pinned, last_opened_at, version, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)`)
      .run(...owner(identity), input.resourceType, input.resourceId, input.action === 'pin' ? 1 : 0, input.action === 'open' ? at : null, at);
  }
  return listShortcuts(db, identity);
}

export function meSearch(db: DatabaseSync, identity: Identity, input: { query: string; kinds?: MeSearchKind[]; cursor?: string; limit?: number }) {
  const query = input.query.trim();
  const kinds = new Set<MeSearchKind>(input.kinds?.length ? input.kinds : ['tool', 'trip', 'session', 'policy', 'plan']);
  const lowered = query.toLowerCase();
  const results: MeSearchResult[] = [];
  if (kinds.has('tool')) {
    for (const tool of travelTools) {
      const haystack = `${tool.title} ${tool.description} ${tool.keywords.join(' ')}`.toLowerCase();
      if (haystack.includes(lowered)) results.push({ id: `tool-${tool.key}`, kind: 'tool', title: tool.title, meta: tool.description, to: `/tools?tool=${encodeURIComponent(tool.key)}` });
    }
  }
  if (kinds.has('trip')) {
    for (const trip of listTrips(db, identity)) {
      const haystack = `${trip.title} ${trip.fromCity} ${trip.toCity}`.toLowerCase();
      if (haystack.includes(lowered)) results.push({ id: `trip-${trip.id}`, kind: 'trip', title: trip.title, meta: `${trip.fromCity} → ${trip.toCity} · ${trip.startDate}`, to: `/trips/${encodeURIComponent(trip.id)}` });
    }
  }
  if (kinds.has('session')) {
    for (const kind of ['travel', 'policy'] as const) {
      const { sessions } = listSessions(db, identity, kind, { search: query, limit: 5 });
      for (const session of sessions) results.push({ id: `session-${session.id}`, kind: 'session', title: session.title, meta: `${kind === 'policy' ? '制度问答' : '差旅助手'} · 我的会话`, to: `${kind === 'policy' ? '/ask' : '/trips'}?session=${encodeURIComponent(session.id)}&branch=${encodeURIComponent(session.branchId)}` });
    }
  }
  if (kinds.has('policy')) {
    for (const version of listPolicyVersions(db, policyScope(identity))) {
      const haystack = `${version.title} ${version.versionLabel} ${version.versionId}`.toLowerCase();
      if (haystack.includes(lowered)) results.push({ id: `policy-${version.versionId}`, kind: 'policy', title: `${version.title} (${version.versionLabel})`, meta: `生效 ${version.effectiveFrom}`, to: `/policies?version=${encodeURIComponent(version.versionId)}` });
    }
  }
  if (kinds.has('plan')) {
    const { plans } = listPlans(db, identity, { limit: 100 });
    for (const plan of plans) {
      const haystack = `${plan.title} ${plan.city ?? ''}`.toLowerCase();
      if (haystack.includes(lowered)) results.push({ id: `plan-${plan.id}`, kind: 'plan', title: plan.title, meta: `规划草稿 · ${plan.startDate ?? '日期待定'}`, to: `/profile?tab=trips&section=plans&plan=${encodeURIComponent(plan.id)}` });
    }
  }
  const order: Record<MeSearchKind, number> = { tool: 0, trip: 1, session: 2, policy: 3, plan: 4 };
  results.sort((a, b) => order[a.kind] - order[b.kind] || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const keyOf = (item: MeSearchResult) => JSON.stringify([item.kind, item.id]);
  const limit = input.limit ?? 10;
  const offset = input.cursor ? results.findIndex((item) => keyOf(item) === input.cursor) + 1 : 0;
  if (input.cursor && !offset) fail(409, 'SEARCH_CHANGED', '搜索结果已更新，请重新搜索');
  const page = results.slice(offset, offset + limit);
  return { results: page, nextCursor: offset + page.length < results.length && page.length ? keyOf(page.at(-1)!) : null };
}
