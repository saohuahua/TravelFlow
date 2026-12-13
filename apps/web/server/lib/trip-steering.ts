import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { resolveTripChange, type TripConstraints } from '@travelflow/ai-core/trip/calculate';
import { mockTripConstraints } from '@travelflow/ai-core/trip/harness';
import type { Identity, RunSnapshot } from '@travelflow/shared/protocol';
import type { TripSteering } from '@travelflow/shared/trip';
import { fail } from './demo-http';
import { appendRunEvents, readRun, readSession } from './demo-repository';
import { lastBranchTrial, readTripCheckpoint, readTripFixture } from './trip-store';

export function loadSteering(db: DatabaseSync, run: RunSnapshot) {
  if (run.revision === 1) return undefined;
  const saved = db.prepare('SELECT constraints_json FROM demo_run_steering WHERE run_id = ? AND revision = ?')
    .get(run.runId, run.revision);
  return saved ? JSON.parse(String(saved.constraints_json)) as TripConstraints : undefined;
}

export function steerTrip(db: DatabaseSync, identity: Identity, runId: string, request: TripSteering) {
  const { snapshot } = readRun(db, identity, runId);
  const session = readSession(db, identity, snapshot.sessionId, snapshot.branchId);
  if (session.kind !== 'travel') fail(404, 'TRIP_RUN_NOT_FOUND', '未找到该差旅运行');
  if (snapshot.mode === 'replay' || snapshot.revision !== request.expectedRevision || runId !== session.latestRunId) {
    fail(409, 'REVISION_CHANGED', '运行已经更新，请刷新后重试');
  }
  if ((snapshot.status !== 'running' && snapshot.status !== 'succeeded')
    || snapshot.approvals.some(({ status }) => status === 'applied')) fail(409, 'RUN_NOT_EDITABLE', '请发起新的试算');
  const checkpoint = readTripCheckpoint(db, snapshot);
  const branchTrial = lastBranchTrial(db, snapshot);
  const clarification = snapshot.blocks.find(block => block.kind === 'missing_information');
  const prior = loadSteering(db, snapshot)
    ?? clarification?.data.tripConditions
    ?? checkpoint?.prior?.constraints
    ?? branchTrial?.prior?.constraints
    ?? mockTripConstraints(snapshot.messages[0]?.text ?? '')
    ?? (request.intent.kind === 'meeting_date' ? { keepOriginalTicket: false } : undefined);
  if (!prior) fail(422, 'STEERING_NEEDS_TRIAL', '请先说明会议延期日期，再调整试算条件');
  const fixture = readTripFixture(db, identity, session.tripId);
  if (!fixture || (checkpoint && checkpoint.baseline.version !== fixture.version)) {
    fail(409, 'TRIP_BASE_CHANGED', '原行程已更新，请重新试算');
  }
  const { intent } = request;
  const next: TripConstraints = { ...prior };
  let summary: string;
  switch (intent.kind) {
    case 'hotel_quote':
      next.hotelQuotes = { ...next.hotelQuotes, [intent.scenario]: intent.nightFen };
      summary = `将 ${intent.scenario} 方案的新增住宿改为 ¥${(intent.nightFen / 100).toFixed(2)}/晚`;
      break;
    case 'meeting_date':
      delete next.extendDays;
      next.meetingDate = intent.date;
      summary = `将会议日期改为 ${intent.date}`;
      break;
    case 'return_ticket':
      next.keepOriginalTicket = intent.keepOriginalTicket;
      summary = intent.keepOriginalTicket ? '保留原返程机票' : '允许调整返程机票';
      break;
  }
  if (resolveTripChange(fixture, next).kind === 'missing') fail(422, 'STEERING_NEEDS_DATE', '请提供有效的延期日期');
  const steeringId = randomUUID();
  const revision = snapshot.revision + 1;
  db.prepare('INSERT INTO demo_run_steering VALUES (?, ?, ?, ?)').run(steeringId, runId, revision, JSON.stringify(next));
  appendRunEvents(db, snapshot, [
    { type: 'revision.changed', payload: { previousRevision: snapshot.revision } },
    { type: 'steering.accepted', payload: { steeringId, summary } },
    { type: 'run.status', payload: { status: 'running' } },
  ]);
  return { runId, revision, status: 'running' as const };
}
