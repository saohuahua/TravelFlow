import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { buildReceiptLedger } from '@travelflow/ai-core/receipt/ledger';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import { computeReturnReviewDueAt } from '@travelflow/ai-core/concierge/decide';
import { createConciergeRepository, ISOLATED_CONCIERGE_DDL } from '../server/lib/concierge/repository.ts';
import { runConciergeTick } from '../server/lib/concierge/driver.ts';
import { applyMigrations, transaction } from '../server/lib/sqlite.ts';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '../server/demo-migrations');

export const SH_TRIP_ID = 'T1-SH';
export const OTHER_SH_TRIP_ID = 'T2-SH';
export const TENANT = 'lanxu';
export const ACTOR = 'employee-chen';
export const OTHER_ACTOR = 'employee-other';
export const OTHER_TENANT = 'other-tenant';
export const STRATEGY_VERSION = 'return-review-v1';

export const shMs = (iso) => Date.parse(iso);
export const toShIso = (ms) => {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}:${map.second}+08:00`;
};

function loadDemoMigrations() {
  return readdirSync(migrationsDir)
    .filter((name) => /^\d{3}-[\w-]+\.sql$/.test(name))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), 'utf8') }));
}

function readTenantRequirePairedTaxiSheet(db, tenantId) {
  const row = db.prepare('SELECT policy_config_json FROM demo_tenant_configs WHERE tenant_id = ?').get(tenantId);
  if (!row?.policy_config_json) return true;
  try {
    const parsed = JSON.parse(String(row.policy_config_json));
    return parsed.requirePairedTaxiSheet !== false;
  } catch {
    return true;
  }
}

function readAttachmentsForTrip(db, tenantId, actorId, tripId) {
  const rows = db.prepare(`SELECT a.id, a.original_name AS name, a.mime, a.size_bytes AS sizeBytes,
      a.content_hash AS contentHash, a.active_attempt AS attempt, a.created_at AS createdAt,
      t.status, t.result_json AS resultJson
    FROM demo_attachments a
    JOIN demo_attachment_attempts t ON t.attachment_id = a.id AND t.attempt = a.active_attempt
    WHERE a.tenant_id = ? AND a.actor_id = ? AND a.trip_id = ?
    ORDER BY a.created_at ASC, a.id ASC`).all(tenantId, actorId, tripId);

  return rows.map((row) => {
    const parsed = row.resultJson ? JSON.parse(String(row.resultJson)) : undefined;
    return {
      id: String(row.id),
      name: String(row.name),
      mime: String(row.mime),
      sizeBytes: Number(row.sizeBytes),
      contentHash: String(row.contentHash),
      attempt: Number(row.attempt),
      status: String(row.status),
      createdAt: String(row.createdAt),
      ...(parsed?.sourceKind ? { sourceKind: parsed.sourceKind } : {}),
      ...(parsed?.subtype ? { subtype: parsed.subtype } : {}),
      ...(parsed?.fact ? { fact: parsed.fact } : {}),
    };
  });
}

function readDecisionsForTrip(db, tenantId, actorId, tripId) {
  const corrections = [];
  const confirmations = Object.create(null);
  const rows = db.prepare(`SELECT change_json FROM demo_receipt_decisions
    WHERE tenant_id = ? AND actor_id = ? AND trip_id = ? ORDER BY rowid`).all(tenantId, actorId, tripId);
  for (const row of rows) {
    const change = JSON.parse(String(row.change_json));
    if ('attachmentId' in change) corrections.push(change);
    else confirmations[change.eventId] = change.fingerprint;
  }
  return { corrections, confirmations };
}

function readClaimForTrip(db, tenantId, actorId, tripId) {
  const row = db.prepare(`SELECT c.id, c.version, c.status, c.return_reason AS returnReason,
      c.missing_json AS missingJson, s.precheck_json AS precheckJson,
      EXISTS (SELECT 1 FROM demo_reimbursement_actions a WHERE a.case_id = c.id AND a.status = 'pending') AS hasPendingAction
    FROM demo_reimbursements c
    JOIN demo_reimbursement_snapshots s ON s.case_id = c.id AND s.number = c.snapshot_no
    WHERE c.tenant_id = ? AND c.actor_id = ? AND c.trip_id = ?
    ORDER BY (c.status <> 'approved') DESC, c.rowid DESC LIMIT 1`).get(tenantId, actorId, tripId);
  if (!row) return null;
  const precheck = JSON.parse(String(row.precheckJson));
  return {
    id: String(row.id),
    version: Number(row.version),
    status: String(row.status),
    precheckVersion: String(precheck.version),
    ...(row.returnReason ? { returnReason: String(row.returnReason) } : {}),
    missingItems: JSON.parse(String(row.missingJson ?? '[]')),
    annotations: [],
    hasPendingAction: Boolean(row.hasPendingAction),
  };
}

function openSqlite(filePath) {
  const db = new DatabaseSync(filePath, { enableForeignKeyConstraints: true, timeout: 250 });
  if (db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode !== 'wal') {
    throw new Error('Isolated concierge DB requires WAL mode');
  }
  return db;
}

export function createConciergeFixture(initialIso = '2026-12-18T10:00:00+08:00') {
  const root = mkdtempSync(join(tmpdir(), 'travelflow-v32-'));
  const filePath = join(root, 'concierge-isolated.sqlite');
  const migrations = loadDemoMigrations();
  let nowMs = shMs(initialIso);
  let db = openSqlite(filePath);
  let repo = createConciergeRepository(db);
  const timeline = [];
  let staleRejected = 0;
  let duplicateEffects = 0;

  applyMigrations(db, migrations);
  db.exec(ISOLATED_CONCIERGE_DDL);

  // Seed isolated synthetic identities, trips (including same-named colleague & other-tenant trips),
  // a second Shanghai trip T2 for the same employee, and one taxi invoice E1 (8650 fen) missing itinerary_sheet.
  transaction(db, () => {
    const addPerson = db.prepare(`INSERT INTO demo_people (tenant_id, actor_id, account_id, organization, name, department, level, role)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    addPerson.run(TENANT, ACTOR, 'chen-yu', '澜序科技', '陈宇', '企业解决方案部', 'P5', 'employee');
    addPerson.run(TENANT, OTHER_ACTOR, 'other-colleague', '澜序科技', '同事', '企业解决方案部', 'P5', 'employee');
    addPerson.run(OTHER_TENANT, ACTOR, 'other-tenant-user', '隔离企业', '外租户员工', '测试部', 'P5', 'employee');

    const addTrip = db.prepare(`INSERT INTO demo_trips (tenant_id, actor_id, id, title, from_city, to_city, start_date, end_date, estimated_fen, budget_fen, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    addTrip.run(TENANT, ACTOR, SH_TRIP_ID, '上海客户交付', '上海', '上海', '2026-12-18', '2026-12-20', 8650, 50000, 7);
    addTrip.run(TENANT, ACTOR, OTHER_SH_TRIP_ID, '上海季度复盘', '上海', '上海', '2026-12-28', '2026-12-29', 0, 30000, 1);
    addTrip.run(TENANT, OTHER_ACTOR, SH_TRIP_ID + '-COL', '上海客户交付', '上海', '上海', '2026-12-18', '2026-12-20', 0, 30000, 1);
    addTrip.run(OTHER_TENANT, ACTOR, SH_TRIP_ID, '上海客户交付', '上海', '上海', '2026-12-18', '2026-12-20', 0, 30000, 1);

    db.prepare(`INSERT INTO demo_trip_change_terms VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(TENANT, SH_TRIP_ID, '2026-12-19', '2026-12-20', 1, 0, 0, 8650, 0, 0, 0, 0, 500000);
    db.prepare(`INSERT INTO demo_budget_pools (tenant_id, project_id, budget_month, remaining_fen) VALUES (?, ?, ?, ?)`)
      .run(TENANT, 'sh-delivery', '2026-12', 500000);
    db.prepare(`INSERT INTO demo_trip_budget_refs VALUES (?, ?, ?, ?)`)
      .run(TENANT, SH_TRIP_ID, 'sh-delivery', '2026-12');

    // Taxi invoice E1 (8650 fen) — aggregated electronic taxi invoice, intentionally missing itinerary_sheet.
    const invoiceId = 'att-taxi-inv-e1';
    const hash = createHash('sha256').update('synthetic-taxi-invoice-e1-8650').digest('hex');
    const createdAt = toShIso(nowMs);
    db.prepare(`INSERT INTO demo_attachments (id, tenant_id, actor_id, trip_id, original_name, mime, size_bytes, content_hash, active_attempt, created_at)
      VALUES (?, ?, ?, ?, ?, 'application/pdf', 1200, ?, 1, ?)`).run(
      invoiceId, TENANT, ACTOR, SH_TRIP_ID, 'didi-taxi-invoice.pdf', hash, createdAt,
    );
    db.prepare(`INSERT INTO demo_attachment_attempts (attachment_id, attempt, status, result_json, started_at, finished_at)
      VALUES (?, 1, 'ready', ?, ?, ?)`).run(
      invoiceId,
      JSON.stringify({
        sourceKind: 'native_pdf',
        subtype: 'aggregated_taxi',
        fact: {
          kind: 'taxi_receipt',
          subtype: 'aggregated_taxi',
          serviceDate: '2026-12-20',
          amountFen: 8650,
          orderRef: 'DD-SH-001',
          documentRef: 'INV-SH-001',
          route: '滴滴出行聚合打车 上海',
          confidence: 'high',
          issues: [],
          locations: {
            kind: { line: 1 },
            serviceDate: { line: 2 },
            amountFen: { line: 3 },
          },
        },
      }),
      createdAt,
      createdAt,
    );
  });

  function readFactsFor(claimed, checkedAtIso) {
    const { tenant_id: tenantId, actor_id: actorId, trip_id: tripId } = claimed.task;
    const trip = db.prepare(`SELECT id, title, end_date AS endDate, version, estimated_fen AS estimatedFen, budget_fen AS budgetFen
      FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?`).get(tenantId, actorId, tripId);
    if (!trip) {
      return {
        accessRevoked: true,
        tripId,
        tripTitle: '',
        tripVersion: 0,
        endDate: '2026-12-20',
        dueAt: null,
        checkedAt: checkedAtIso,
        manualCheck: false,
        strategyVersion: STRATEGY_VERSION,
        requirePairedTaxiSheet: true,
        policySnapshotId: null,
        projectAvailableFen: null,
        precheckVersion: null,
        processingCount: 0,
        confirmedTotalFen: 0,
        events: [],
        unlinked: [],
        warnings: [],
        claim: null,
      };
    }

    const terms = db.prepare(`SELECT p.remaining_fen AS projectAvailableFen
      FROM demo_trip_budget_refs r
      JOIN demo_budget_pools p USING (tenant_id, project_id, budget_month)
      WHERE r.tenant_id = ? AND r.trip_id = ?`).get(tenantId, tripId);

    const requirePairedTaxiSheet = readTenantRequirePairedTaxiSheet(db, tenantId);
    const attachments = readAttachmentsForTrip(db, tenantId, actorId, tripId);
    const { corrections, confirmations } = readDecisionsForTrip(db, tenantId, actorId, tripId);
    const ledger = buildReceiptLedger(attachments, corrections, confirmations, {}, { requirePairedTaxiSheet });
    const warnings = [];
    for (const event of ledger.events) {
      if (event.pairStatus === 'incomplete_pair') {
        warnings.push({ code: 'INCOMPLETE_PAIR', eventId: event.id });
      }
    }
    const precheckVersion = policyHash({
      tripVersion: Number(trip.version),
      requirePairedTaxiSheet,
      attachments,
      corrections,
      confirmations,
      warnings,
    });
    const claim = readClaimForTrip(db, tenantId, actorId, tripId);
    const pendingTripAction = Boolean(db.prepare(`SELECT 1 FROM demo_trip_actions
      WHERE tenant_id = ? AND actor_id = ? AND json_extract(payload_json, '$.tripId') = ? AND status = 'pending' LIMIT 1`)
      .get(tenantId, actorId, tripId));
    const kindById = new Map(attachments.map((a) => [a.id, a.fact?.kind ?? 'unknown']));
    const nameById = new Map(attachments.map((a) => [a.id, a.name]));
    const processingCount = attachments.filter((a) => a.status === 'processing').length;
    const dueAt = computeReturnReviewDueAt(String(trip.endDate));

    return {
      tripId: String(trip.id),
      tripTitle: String(trip.title),
      tripVersion: Number(trip.version),
      endDate: String(trip.endDate),
      dueAt,
      checkedAt: checkedAtIso,
      manualCheck: false,
      strategyVersion: STRATEGY_VERSION,
      requirePairedTaxiSheet,
      policySnapshotId: 'isolated-policy-v3',
      projectAvailableFen: terms?.projectAvailableFen !== undefined ? Number(terms.projectAvailableFen) : null,
      precheckVersion,
      processingCount,
      confirmedTotalFen: ledger.totalFen,
      events: ledger.events.map((event) => ({
        id: event.id,
        category: event.category,
        date: event.date,
        amountFen: event.amountFen,
        eligibleFen: event.eligibleFen,
        status: event.status,
        missing: [...event.missing],
        conflicts: [...event.conflicts],
        pairStatus: event.pairStatus,
        evidenceKinds: event.evidence.map((e) => kindById.get(e.attachmentId) ?? e.kind),
      })),
      unlinked: ledger.unlinked.map((u) => ({
        attachmentId: u.attachmentId,
        name: nameById.get(u.attachmentId),
        amountFen: u.amountFen,
        reason: u.reason,
      })),
      warnings,
      claim,
      pendingTripAction,
    };
  }

  function readVersionStamp(claimed) {
    const { tenant_id: tenantId, actor_id: actorId, trip_id: tripId } = claimed.task;
    const trip = db.prepare('SELECT version, end_date FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
      .get(tenantId, actorId, tripId);
    const attCount = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(active_attempt), 0) AS m FROM demo_attachments WHERE tenant_id = ? AND actor_id = ? AND trip_id = ?')
      .get(tenantId, actorId, tripId);
    const claim = db.prepare('SELECT COALESCE(MAX(version), 0) AS v, COALESCE(GROUP_CONCAT(status), \'\') AS s FROM demo_reimbursements WHERE tenant_id = ? AND actor_id = ? AND trip_id = ?')
      .get(tenantId, actorId, tripId);
    return JSON.stringify([trip?.version, trip?.end_date, attCount?.n, attCount?.m, claim?.v, claim?.s]);
  }

  return {
    filePath,
    get db() { return db; },
    get repo() { return repo; },
    get nowMs() { return nowMs; },
    get timeline() { return timeline; },
    get staleRejected() { return staleRejected; },
    get duplicateEffects() { return duplicateEffects; },

    setTime(isoOrMs) {
      nowMs = typeof isoOrMs === 'number' ? isoOrMs : shMs(isoOrMs);
      return nowMs;
    },
    advanceMs(deltaMs) {
      nowMs += deltaMs;
      return nowMs;
    },

    enableFollowUp({ expiresIso = '2027-01-18T00:00:00+08:00', tripId = SH_TRIP_ID } = {}) {
      const trip = db.prepare('SELECT end_date FROM demo_trips WHERE tenant_id = ? AND actor_id = ? AND id = ?')
        .get(TENANT, ACTOR, tripId);
      const dueAt = shMs(computeReturnReviewDueAt(String(trip.end_date)));
      const grantExpiresAt = shMs(expiresIso);
      const grantRef = repo.createGrant({ tenantId: TENANT, actorId: ACTOR, tripId, expiresAt: grantExpiresAt, nowMs });
      return { grantRef, ...repo.createOrGetTask({
        tenantId: TENANT, actorId: ACTOR, tripId, grantRef, grantExpiresAt,
        strategyVersion: STRATEGY_VERSION, dueAt, nowMs,
      }) };
    },

    rescheduleTrip(newEndDate, { bumpDirty = true, trigger = 'plan_effective' } = {}) {
      return transaction(db, () => {
        const res = db.prepare(`UPDATE demo_trips SET end_date = ?, version = version + 1
          WHERE tenant_id = ? AND actor_id = ? AND id = ?`).run(newEndDate, TENANT, ACTOR, SH_TRIP_ID);
        db.prepare(`UPDATE demo_trip_change_terms SET return_date = ?, meeting_date = ?
          WHERE tenant_id = ? AND trip_id = ?`).run(newEndDate, newEndDate, TENANT, SH_TRIP_ID);
        if (bumpDirty) {
          repo.markDirtyInTx({
            tenantId: TENANT, actorId: ACTOR, tripId: SH_TRIP_ID,
            trigger, nowMs, newDueAt: shMs(computeReturnReviewDueAt(newEndDate)),
          });
        }
        return Number(res.changes);
      });
    },

    uploadItinerarySheet({ serviceDate = '2026-12-20', bumpDirty = true, id = 'att-taxi-sheet-e1' } = {}) {
      return transaction(db, () => {
        const hash = createHash('sha256').update(`synthetic-itinerary-${id}-${serviceDate}`).digest('hex');
        const createdAt = toShIso(nowMs);
        db.prepare(`INSERT INTO demo_attachments (id, tenant_id, actor_id, trip_id, original_name, mime, size_bytes, content_hash, active_attempt, created_at)
          VALUES (?, ?, ?, ?, ?, 'application/pdf', 980, ?, 1, ?)`).run(
          id, TENANT, ACTOR, SH_TRIP_ID, 'didi-itinerary-sheet.pdf', hash, createdAt,
        );
        db.prepare(`INSERT INTO demo_attachment_attempts (attachment_id, attempt, status, result_json, started_at, finished_at)
          VALUES (?, 1, 'ready', ?, ?, ?)`).run(
          id,
          JSON.stringify({
            sourceKind: 'native_pdf',
            fact: {
              kind: 'itinerary_sheet',
              serviceDate,
              amountFen: 8650,
              orderRef: 'DD-SH-001',
              documentRef: 'SHEET-SH-001',
              route: '滴滴出行聚合打车 上海',
              confidence: 'high',
              issues: [],
              locations: {
                kind: { line: 1 },
                serviceDate: { line: 2 },
                amountFen: { line: 3 },
              },
            },
          }),
          createdAt,
          createdAt,
        );
        if (bumpDirty) {
          repo.markDirtyInTx({
            tenantId: TENANT, actorId: ACTOR, tripId: SH_TRIP_ID,
            trigger: 'evidence_changed', nowMs,
          });
        }
        return id;
      });
    },

    createPendingTripApproval(actionId = 'act-pending-trip-1') {
      const sessionId = randomUUID();
      const branchId = randomUUID();
      const runId = randomUUID();
      const at = toShIso(nowMs);
      transaction(db, () => {
        db.prepare(`INSERT INTO demo_sessions (id, tenant_id, actor_id, kind, title, branch_id, trip_id, updated_at)
          VALUES (?, ?, ?, 'travel', '行程变更审批', ?, ?, ?)`).run(sessionId, TENANT, ACTOR, branchId, SH_TRIP_ID, at);
        db.prepare(`INSERT INTO demo_runs VALUES (?, ?, ?, 'waiting_approval', 1, 0, ?, ?, ?)`)
          .run(runId, sessionId, branchId, JSON.stringify({
            runId, sessionId, branchId, revision: 1, mode: 'mock', status: 'waiting_approval', lastSeq: 0,
            messages: [], blocks: [], approvals: [],
          }), at, at);
        db.prepare(`INSERT INTO demo_trip_actions (id, tenant_id, actor_id, run_id, revision, stage, change_id, payload_json, payload_hash, expires_at, status)
          VALUES (?, ?, ?, ?, 1, 'employee', NULL, ?, ?, ?, 'pending')`).run(
          actionId, TENANT, ACTOR, runId,
          JSON.stringify({ tripId: SH_TRIP_ID }),
          createHash('sha256').update(actionId).digest('hex'),
          toShIso(nowMs + 3_600_000),
        );
      });
      return actionId;
    },

    recordTimelineEvent(row) {
      if (row.outcome === 'rejected' || row.outcome === 'superseded') staleRejected++;
      timeline.push({ at: toShIso(nowMs), ...row });
    },

    async tick(options = {}) {
      const result = await runConciergeTick({
        repo,
        nowMs,
        clock: () => nowMs,
        leaseMs: options.leaseMs ?? 30_000,
        executionBudgetMs: options.executionBudgetMs ?? 10_000,
        batchSize: options.batchSize ?? 10,
        readFacts: (claimed, checkedAtIso) => readFactsFor(claimed, checkedAtIso),
        readVersionStamp,
        beforeCommit: options.beforeCommit,
      });
      for (const rec of result.reclaimed) {
        timeline.push({
          at: toShIso(nowMs),
          task: rec.taskId.slice(0, 8),
          attempt: rec.attemptNo,
          epoch: '-',
          trigger: 'lease_reclaimed',
          tripVer: '-',
          precheckVer: '-',
          state: rec.nextState,
          reason: 'unavailable',
          outcome: 'interrupted',
          nextAt: toShIso(nowMs + 5_000),
          todo: 'none',
        });
      }
      for (const entry of result.entries) {
        if (entry.outcome === 'rejected' || entry.outcome === 'superseded') staleRejected++;
        timeline.push({
          at: toShIso(nowMs),
          task: entry.taskId.slice(0, 8),
          attempt: entry.attemptNo,
          epoch: entry.leaseEpoch,
          trigger: entry.trigger,
          tripVer: entry.tripVersion ?? '-',
          precheckVer: entry.precheckVersion ? entry.precheckVersion.slice(0, 8) : '-',
          state: entry.state ?? 'unchanged',
          reason: entry.endReason ? `${entry.reason}/${entry.endReason}` : entry.reason,
          outcome: entry.outcome,
          nextAt: entry.nextAt ? toShIso(Date.parse(entry.nextAt)) : '-',
          todo: entry.todoEmitted ? 'emitted' : 'none',
        });
      }
      return result;
    },

    formatTimeline() {
      const lines = timeline.map((row) =>
        `[${row.at}] task=${row.task} attempt=#${row.attempt} epoch=${row.epoch} trigger=${row.trigger}` +
        ` tripVer=${row.tripVer} precheck=${row.precheckVer} outcome=${row.outcome}` +
        ` state=${row.state} reason=${row.reason} todo=${row.todo} nextAt=${row.nextAt}`,
      );
      lines.push(`SUMMARY modelCalls=0 duplicateEffects=${duplicateEffects} staleRejected=${staleRejected}`);
      return lines.join('\n');
    },

    reopen() {
      if (db.isOpen) db.close();
      db = openSqlite(filePath);
      repo = createConciergeRepository(db);
    },

    dispose() {
      if (db.isOpen) db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
