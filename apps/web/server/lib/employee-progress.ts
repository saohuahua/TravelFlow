import type { DatabaseSync } from 'node:sqlite';
import type { Scope } from './demo-identity';
import { tripDetail } from './demo-repository';
import { homeTasks } from './home-tasks';
import { fail } from './demo-http';

const states = {
  draft: ['草稿', '继续核对凭证'], submitted: ['已提交', '等待财务受理'],
  in_review: ['审核中', '等待财务审核'], approved: ['已通过', '查看回执'],
  returned: ['已退回', '核对退回原因并补件'], resubmitted: ['已补件重提', '等待财务复核'],
  pending: ['财务审核中', '等待财务审批'], rejected: ['未通过', '查看审批结果'],
  stale: ['已失效', '核对最新行程'], expired: ['已过期', '核对最新行程'],
} as const;
type Group = 'mine' | 'waiting' | 'recent';
type Entry = { id: string; tripId?: string; title: string; status: string; next: string; at?: string; version: number; href: string; group: Group };

export function employeeProgress(db: DatabaseSync, scope: Scope, options: { tripId?: string; cursor?: string; limit?: number } = {}) {
  const { tripId, cursor, limit = 20 } = options;
  if (tripId) tripDetail(db, scope, tripId);
  const args = [scope.tenantId, scope.actorId, tripId ?? null, tripId ?? null] as const;
  const entries: Entry[] = [];
  const claims = db.prepare(`SELECT c.id, c.trip_id, c.status, c.version, c.updated_at, t.title
    FROM demo_reimbursements c JOIN demo_trips t ON t.tenant_id = c.tenant_id AND t.actor_id = c.actor_id AND t.id = c.trip_id
    WHERE c.tenant_id = ? AND c.actor_id = ? AND (? IS NULL OR t.id = ?)`).all(...args);
  for (const claim of claims) {
    const state = String(claim.status) as keyof typeof states;
    const [status, next] = states[state];
    entries.push({ id: 'claim-' + claim.id, tripId: String(claim.trip_id), title: claim.title + ' · 报销单', status, next,
      at: String(claim.updated_at), version: Number(claim.version), group: state === 'draft' || state === 'returned' ? 'mine'
        : state === 'approved' ? 'recent' : 'waiting',
      href: '/trips/' + encodeURIComponent(String(claim.trip_id)) + (state === 'returned' ? '#supplements' : '#reimbursement'),
    });
  }
  const changes = db.prepare(`SELECT c.id, c.trip_id, c.status, t.title, r.revision,
      COALESCE((SELECT MAX(audit.at) FROM demo_trip_actions a JOIN demo_trip_action_audit audit ON audit.action_id = a.id
        WHERE a.tenant_id = c.tenant_id AND a.actor_id = t.actor_id AND (a.change_id = c.id OR a.id = submitted.id)), c.created_at) at_time
    FROM demo_trip_change_requests c JOIN demo_trips t ON t.tenant_id = c.tenant_id AND t.id = c.trip_id
      JOIN demo_trip_actions submitted ON submitted.id = c.submitted_action_id AND submitted.actor_id = t.actor_id
      JOIN demo_runs r ON r.id = submitted.run_id
    WHERE c.tenant_id = ? AND t.actor_id = ? AND (? IS NULL OR t.id = ?)`).all(...args);
  for (const change of changes) {
    const state = String(change.status) as keyof typeof states;
    const [status, next] = states[state];
    entries.push({ id: 'change-' + change.id, tripId: String(change.trip_id), title: change.title + ' · 行程变更', status, next,
      at: String(change.at_time), version: Number(change.revision), group: state === 'pending' ? 'waiting' : 'recent',
      href: '/trips/' + encodeURIComponent(String(change.trip_id)) + '#change-' + encodeURIComponent(String(change.id)),
    });
  }
  const included = new Set(entries.map(({ id }) => id));
  for (const task of homeTasks(db, scope)) {
    if (included.has(task.id) || !task.to.startsWith('/trips?')) continue;
    const branch = new URL(task.to, 'http://local').searchParams.get('branch');
    if (!branch) continue;
    const row = db.prepare(`SELECT s.trip_id, r.updated_at FROM demo_sessions s
      JOIN demo_runs r ON r.id = s.latest_run_id WHERE s.tenant_id = ? AND s.actor_id = ? AND s.branch_id = ?`)
      .get(scope.tenantId, scope.actorId, branch);
    if (!row || (tripId && row.trip_id !== tripId)) continue;
    if (task.kind !== 'trip_comparison' && task.kind !== 'expired_confirmation' && task.kind !== 'active_run' && task.kind !== 'return_conflict') continue;
    entries.push({ id: task.id, ...(row.trip_id ? { tripId: String(row.trip_id) } : {}), title: task.label, next: task.meta,
      status: task.kind === 'trip_comparison' ? '仅试算' : task.meta, href: task.to, version: task.sourceVersion ?? 1,
      at: String(row.updated_at), group: task.audience === 'waiting' ? 'waiting' : 'mine' });
  }
  const order = { mine: 0, waiting: 1, recent: 2 };
  const key = (entry: Entry) => JSON.stringify([order[entry.group], entry.at ?? '', entry.id]);
  entries.sort((a, b) => order[a.group] - order[b.group] || (b.at ?? '').localeCompare(a.at ?? '') || a.id.localeCompare(b.id));
  const start = cursor ? entries.findIndex((entry) => key(entry) === cursor) + 1 : 0;
  if (cursor && !start) fail(409, 'PROGRESS_CHANGED', '进度已有变化，请重新查看');
  const page = entries.slice(start, start + limit);
  return {
    mine: page.filter((entry) => entry.group === 'mine'), waiting: page.filter((entry) => entry.group === 'waiting'),
    recent: page.filter((entry) => entry.group === 'recent'),
    nextCursor: start + page.length < entries.length && page.length ? key(page.at(-1)!) : null,
  };
}
