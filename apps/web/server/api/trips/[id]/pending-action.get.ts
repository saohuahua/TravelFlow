import { employeeApi, resourceId } from '../../../lib/demo-runtime';
import { tripDetail } from '../../../lib/demo-repository';
import { fail } from '../../../lib/demo-http';

type PendingPayload = {
  tripId: string;
  scenario: string;
  reason: string;
  returnDate: string;
  meetingDate: string;
  totalFen: number;
  baselineFen: number;
  deltaFen: number;
  excessFen: number;
  needsFinance: boolean;
};

/**
 * 替换待审申请前的差异预览只读取员工本人的待审动作，不改变任何业务状态。
 * 金额与日期直接来自已冻结的申请负载，避免用模型或前端重新估算。
 */
export default employeeApi((event, db, scope) => {
  const tripId = resourceId(event);
  tripDetail(db, scope, tripId);
  const row = db.prepare(`SELECT a.id, a.payload_hash, a.payload_json, a.expires_at, a.revision, a.run_id
    FROM demo_trip_actions a
    WHERE a.tenant_id = ? AND a.actor_id = ? AND a.status = 'pending'
      AND json_extract(a.payload_json, '$.tripId') = ?
    ORDER BY a.rowid DESC LIMIT 1`).get(scope.tenantId, scope.actorId, tripId) as
    { id: string; payload_hash: string; payload_json: string; expires_at: string; revision: number; run_id: string } | undefined;
  if (!row) fail(404, 'ACTION_NOT_FOUND', '当前没有待确认的申请');
  const payload = JSON.parse(row.payload_json) as PendingPayload;
  return {
    actionId: row.id,
    payloadHash: row.payload_hash,
    expiresAt: row.expires_at,
    runId: row.run_id,
    revision: row.revision,
    tripId: payload.tripId,
    scenario: payload.scenario,
    reason: payload.reason,
    meetingDate: payload.meetingDate,
    returnDate: payload.returnDate,
    totalFen: payload.totalFen,
    baselineFen: payload.baselineFen,
    deltaFen: payload.deltaFen,
    excessFen: payload.excessFen,
    needsFinance: payload.needsFinance,
  };
});
