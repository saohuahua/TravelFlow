import type { DatabaseSync } from 'node:sqlite';
import type { HomeTodoItem, HomeNotice } from '@travelflow/shared/protocol';
import { receiptKindLabels } from '@travelflow/shared/receipt';
import type { Scope } from './demo-identity';

export function homeTasks(db: DatabaseSync, scope: Scope): HomeTodoItem[] {
  const owner = [scope.tenantId, scope.actorId] as const;
  const items: { task: HomeTodoItem; priority: number; at: string }[] = [];
  const claims = db.prepare(`SELECT c.id, c.trip_id, t.title, c.missing_json, c.return_reason, c.version, c.updated_at
    FROM demo_reimbursements c JOIN demo_trips t ON t.tenant_id=c.tenant_id AND t.actor_id=c.actor_id AND t.id=c.trip_id
    WHERE c.tenant_id=? AND c.actor_id=? AND c.status='returned'`).all(...owner);
  for (const row of claims) {
    const missing = (JSON.parse(String(row.missing_json)) as (keyof typeof receiptKindLabels)[])
      .map(k => receiptKindLabels[k] ?? '其他材料').join('、');
    items.push({ priority: 0, at: String(row.updated_at), task: {
      id: 'claim-' + row.id, kind: 'returned_claim', audience: 'mine', sourceVersion: Number(row.version),
      label: '补传凭证：「' + row.title + '」报销单已退回',
      meta: [missing, row.return_reason].filter(Boolean).join(' · ') || '查看补件要求',
      to: '/trips/' + encodeURIComponent(String(row.trip_id)) + '#supplements',
    } });
  }
  const rows = db.prepare(`SELECT COALESCE(s.root_session_id,s.id) session, s.branch_id, s.title, s.kind,
      r.id, r.status, r.revision, r.updated_at, a.stage, a.status action_status, a.expires_at,
      EXISTS (SELECT 1 FROM json_each(r.snapshot_json, '$.blocks') block, json_each(block.value, '$.data.fields') field
        WHERE json_extract(block.value,'$.kind')='missing_information' AND json_extract(block.value,'$.revision')=r.revision
          AND field.value='return_ticket') ticket_conflict, c.id change_id, t.title trip_title,
      EXISTS (SELECT 1 FROM demo_trip_drafts d JOIN demo_trip_calculations k ON k.draft_id=d.id AND k.run_id=d.run_id
        WHERE d.run_id=r.id AND d.branch_id=r.branch_id AND d.revision=r.revision AND d.business_snapshot_id=b.id
        AND b.base_trip_version=t.version AND EXISTS (
          SELECT 1 FROM demo_trip_budget_refs ref JOIN demo_budget_pools p
            ON p.tenant_id=ref.tenant_id AND p.project_id=ref.project_id AND p.budget_month=ref.budget_month
          WHERE ref.tenant_id=t.tenant_id AND ref.trip_id=t.id
            AND p.remaining_fen=json_extract(b.snapshot_json,'$.projectAvailableFen'))) editable
    FROM demo_sessions s JOIN demo_runs r ON r.session_id=s.id AND r.branch_id=s.branch_id AND r.id=s.latest_run_id
    LEFT JOIN demo_trip_business_snapshots b ON b.run_id=r.id AND b.tenant_id=s.tenant_id
    LEFT JOIN demo_trips t ON t.tenant_id=s.tenant_id AND t.actor_id=s.actor_id AND t.id=COALESCE(s.trip_id,b.trip_id)
    LEFT JOIN demo_trip_actions a ON a.run_id=r.id AND a.revision=r.revision AND a.tenant_id=s.tenant_id
      AND a.actor_id=s.actor_id AND a.status IN ('pending','expired','stale') AND a.rowid=(SELECT max(z.rowid) FROM demo_trip_actions z WHERE z.run_id=r.id AND z.revision=r.revision)
    LEFT JOIN demo_trip_change_requests c ON c.id=a.change_id AND c.tenant_id=s.tenant_id AND c.trip_id=t.id AND c.status='pending'
    WHERE s.tenant_id=? AND s.actor_id=? AND (s.trip_id IS NULL OR t.id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM demo_consultation_links l WHERE l.child_branch_id = s.branch_id)
      AND (b.trip_id IS NULL OR b.trip_id=t.id) AND json_extract(r.snapshot_json,'$.mode') <> 'replay'
      AND (r.status IN ('interrupted','failed','running','waiting_approval') OR
        (r.status='succeeded' AND (a.status IN ('expired','stale') OR NOT EXISTS (SELECT 1 FROM demo_trip_actions x WHERE x.run_id=r.id
          AND x.tenant_id=s.tenant_id AND x.actor_id=s.actor_id AND x.revision=r.revision))))`).all(...owner);
  for (const row of rows) {
    const policy = row.kind === 'policy';
    const to = (policy ? '/ask?' : '/trips?') + new URLSearchParams({
      session: String(row.session), branch: String(row.branch_id), run: String(row.id),
    });
    const add = (priority: number, kind: HomeTodoItem['kind'], label: string, meta: string) =>
      items.push({ priority, at: String(row.updated_at), task: { kind, label, meta, to,
        id: row.change_id ? 'change-' + row.change_id : 'run-' + row.id,
        sourceVersion: Number(row.revision), audience: priority >= 4 ? 'waiting' : 'mine' } });
    if (row.action_status === 'expired' || row.action_status === 'stale' ||
        (row.action_status === 'pending' && Date.parse(String(row.expires_at)) <= Date.now())) {
      add(1, 'expired_confirmation', '确认失效 · ' + (row.trip_title ?? row.title), '请重新试算并核对最新版本');
    } else if (row.ticket_conflict && row.status === 'succeeded') {
      add(1, 'return_conflict', '返程日期冲突 · ' + (row.trip_title ?? row.title), '延期与保留原票冲突，请核对改签条件');
    } else if (row.status === 'waiting_approval') {
      if (row.stage === 'employee') add(1, 'active_run', '确认行程变更 · ' + row.trip_title, '核对确认单');
      else if (row.stage === 'finance' && row.change_id) add(4, 'pending_change', '跟踪审批 · ' + row.trip_title, '待财务批准');
    } else if (row.status === 'interrupted' || row.status === 'failed') {
      add(2, 'interrupted_run', (policy ? '恢复制度对话 · ' : '恢复差旅对话 · ') + row.title, '运行未完成');
    } else if (row.status === 'succeeded' && row.editable) {
      add(3, 'trip_comparison', '核对「' + row.trip_title + '」A/B 变更试算方案', '查看费用和预算');
    } else if (row.status === 'running') add(4, 'active_run', String(row.title), '处理中');
  }
  const returnedTrips = new Set(claims.map((row) => String(row.trip_id)));
  try {
    const taskRows = db.prepare(`SELECT ct.id, ct.trip_id, ct.state, ct.version, ct.last_reason, ct.updated_at, t.title
      FROM concierge_tasks ct JOIN demo_trips t ON t.tenant_id = ct.tenant_id AND t.actor_id = ct.actor_id AND t.id = ct.trip_id
      WHERE ct.tenant_id = ? AND ct.actor_id = ? AND ct.state = 'waiting_user' AND ct.last_reason IN ('resolve_evidence', 'confirm_expense', 'review_draft', 'preview')`).all(...owner);
    for (const row of taskRows) {
      const tripId = String(row.trip_id);
      if (returnedTrips.has(tripId)) continue;
      const reason = String(row.last_reason);
      const labelMap: Record<string, string> = {
        resolve_evidence: `核票待补材料 · ${row.title}`,
        confirm_expense: `核票待确认费用 · ${row.title}`,
        review_draft: `报销草稿待提交 · ${row.title}`,
        preview: `费用已齐，可预览报销 · ${row.title}`,
      };
      const anchor = reason === 'resolve_evidence' ? '#receipt-upload-section' : reason === 'confirm_expense' ? '#receipt-precheck' : '#reimbursement';
      items.push({
        priority: 1,
        at: new Date(Number(row.updated_at)).toISOString(),
        task: {
          id: 'followup-' + row.id,
          kind: 'active_run',
          audience: 'mine',
          sourceVersion: Number(row.version),
          label: labelMap[reason] ?? `返程核票待处理 · ${row.title}`,
          meta: '来自返程核票跟进任务',
          to: '/trips/' + encodeURIComponent(tripId) + anchor,
        },
      });
    }
  } catch {
    // Optional concierge table may not exist in legacy fixtures.
  }

  const seen = new Set<string>();
  return items.sort((a,b) => a.priority - b.priority || b.at.localeCompare(a.at) || a.task.id.localeCompare(b.task.id))
    .map(item => item.task).filter(task => {
      const key = [task.id,task.kind,task.sourceVersion].join(':');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

// Read existing receipts only. Approval, delivery and read state are independent.
export function homeNotices(db: DatabaseSync, scope: Scope): HomeNotice[] {
  const rows = db.prepare(`
    SELECT 'claim_approved' kind, c.id notice_id, c.trip_id, t.title, c.updated_at at_time
    FROM demo_reimbursements c JOIN demo_trips t
      ON t.tenant_id=c.tenant_id AND t.actor_id=c.actor_id AND t.id=c.trip_id
    WHERE c.tenant_id=? AND c.actor_id=? AND c.status='approved'
      AND NOT EXISTS (SELECT 1 FROM demo_reimbursements later WHERE later.tenant_id=c.tenant_id
        AND later.actor_id=c.actor_id AND later.trip_id=c.trip_id AND later.rowid>c.rowid)
    UNION ALL
    SELECT 'change_' || c.status, c.id, c.trip_id, t.title, COALESCE(MAX(au.at),c.created_at)
    FROM demo_trip_change_requests c JOIN demo_trips t ON t.tenant_id=c.tenant_id AND t.id=c.trip_id
    JOIN demo_trip_actions a ON a.tenant_id=c.tenant_id AND a.actor_id=t.actor_id
      AND (a.id=c.submitted_action_id OR a.change_id=c.id)
    JOIN demo_trip_action_audit au ON au.tenant_id=a.tenant_id AND au.action_id=a.id
    WHERE c.tenant_id=? AND t.actor_id=? AND c.status IN ('approved','rejected')
    GROUP BY c.id
    ORDER BY at_time DESC, notice_id DESC LIMIT 5`).all(scope.tenantId,scope.actorId,scope.tenantId,scope.actorId);
  return rows.map(row => ({
    id: row.kind + '-' + row.notice_id, kind: row.kind as HomeNotice['kind'], title:String(row.title), at:String(row.at_time),
    to: '/trips/' + encodeURIComponent(String(row.trip_id)) + (row.kind === 'claim_approved'
      ? '#reimbursement' : '#change-' + encodeURIComponent(String(row.notice_id))),
  }));
}
