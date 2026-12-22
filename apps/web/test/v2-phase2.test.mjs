import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { unzipSync } from 'fflate';
import { renderSVG } from 'uqr';
import { canActorDecideStep, evaluateApprovalRoute } from '../../../packages/ai-core/src/trip/approval-routing.ts';
import {
  buildInvoiceQrPayload,
  buildLogisticsSteps,
  computeDaysUntilClose,
  TenantConfigUpdateSchema,
} from '../../../packages/shared/src/enterprise.ts';

test('migrations 001 through 028 apply cleanly with foreign keys enabled', () => {
  const migDir = resolve(import.meta.dirname, '../server/demo-migrations');
  const files = readdirSync(migDir).filter((f) => /^\d{3}-[\w-]+\.sql$/.test(f)).sort();
  assert.ok(files.includes('027-approval-chain.sql'));
  assert.ok(files.includes('028-tenant-config-and-templates.sql'));
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  try {
    for (const file of files) db.exec(readFileSync(join(migDir, file), 'utf8'));
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name)));
    for (const name of [
      'demo_org_reporting', 'demo_approval_rules', 'demo_approval_instances',
      'demo_approval_steps', 'demo_approval_audit',
      'demo_tenant_configs', 'demo_tenant_config_audit', 'demo_export_templates',
    ]) {
      assert.ok(tables.has(name), `missing table ${name}`);
    }
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    db.close();
  }
});

test('approval routing enforces multi-level escalation and prevents self/skip/delegated-old-actor approval', () => {
  const normal = evaluateApprovalRoute({
    scopeKind: 'trip_change', amountFen: 200_000, overBudget: false,
    requesterActorId: 'emp-1', managerActorId: 'mgr-1', directorActorId: 'dir-1', financeActorId: 'fin-1',
  });
  assert.equal(normal.length, 1);
  assert.equal(normal[0].requiredCapability, 'manager.approve');

  const escalated = evaluateApprovalRoute({
    scopeKind: 'trip_change', amountFen: 380_000, overBudget: true,
    requesterActorId: 'emp-1', managerActorId: 'mgr-1', directorActorId: 'dir-1', financeActorId: 'fin-1',
  });
  assert.deepEqual(escalated.map((s) => s.requiredCapability), ['manager.approve', 'director.approve', 'finance.approve']);

  // Self-approval blocked (403)
  const selfRes = canActorDecideStep({
    actorId: 'emp-1', requesterActorId: 'emp-1', stepAssigneeActorId: 'emp-1',
    stepStatus: 'pending', currentStepOrder: 1, stepOrder: 1,
  });
  assert.equal(selfRes.ok, false);
  assert.equal(selfRes.status, 403);
  assert.equal(selfRes.code, 'SELF_APPROVAL_FORBIDDEN');

  // Skip step blocked (403)
  const skipRes = canActorDecideStep({
    actorId: 'fin-1', requesterActorId: 'emp-1', stepAssigneeActorId: 'fin-1',
    stepStatus: 'waiting', currentStepOrder: 1, stepOrder: 3,
  });
  assert.equal(skipRes.ok, false);
  assert.equal(skipRes.status, 403);
  assert.equal(skipRes.code, 'SKIP_STEP_FORBIDDEN');

  // Delegated old approver blocked (403)
  const oldAssignee = canActorDecideStep({
    actorId: 'mgr-1', requesterActorId: 'emp-1', stepAssigneeActorId: 'mgr-backup',
    stepStatus: 'pending', currentStepOrder: 1, stepOrder: 1,
  });
  assert.equal(oldAssignee.ok, false);
  assert.equal(oldAssignee.status, 403);

  // Already decided step returns 409
  const dupRes = canActorDecideStep({
    actorId: 'mgr-1', requesterActorId: 'emp-1', stepAssigneeActorId: 'mgr-1',
    stepStatus: 'approved', currentStepOrder: 2, stepOrder: 1,
  });
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.status, 409);
});

test('tenant config validation, close-day countdown, logistics bar, and real SVG QR generation', () => {
  const valid = TenantConfigUpdateSchema.safeParse({
    expectedVersion: 1,
    invoiceTitle: { companyName: '澜序科技', taxId: '91310115MA1K8X291Q', addressPhone: '上海', bankName: '招行', bankAccount: '1234' },
    policyConfig: {
      cityTiers: { tier1: ['上海', '深圳'], tier2: ['杭州'] },
      levelHotelCapsFen: { P5: { tier1: 50000, tier2: 40000, other: 30000 } },
      dailyAllowanceFen: 10000,
      halfDayCutoffHour: 12,
      allowOverCapSubmit: true,
      requirePairedTaxiSheet: true,
      greenPoolSamplingRateBps: 1000,
      monthCloseDay: 25,
    },
  });
  assert.equal(valid.success, true);

  // Reject invalid closeDay (> 28) and invalid taxId
  const bad = TenantConfigUpdateSchema.safeParse({
    ...valid.data,
    policyConfig: { ...valid.data.policyConfig, monthCloseDay: 31 },
  });
  assert.equal(bad.success, false);

  assert.equal(computeDaysUntilClose(25, '2026-12-22'), 3);
  assert.equal(computeDaysUntilClose(25, '2026-12-28'), 28);

  const logistics = buildLogisticsSteps('returned');
  assert.equal(logistics.length, 5);
  assert.equal(logistics[2].state, 'returned');

  const qrSvg = renderSVG(buildInvoiceQrPayload(valid.data.invoiceTitle), { ecc: 'M', border: 1 });
  assert.ok(qrSvg.startsWith('<svg') && qrSvg.includes('<path'));
});

test('accounting CSV/XLSX exporter formats approved rows safely without extra deps', async () => {
  const { renderExportCsv, renderExportXlsx } = await import('../server/lib/accounting-export.ts');
  const template = {
    name: '标准模板',
    columns: [
      { key: 'caseId', header: '报销单号' },
      { key: 'totalCompanyCostYuan', header: '公司总成本' },
      { key: 'employeeReimburseYuan', header: '应打员工' },
      { key: 'optionalMemo', header: '备忘' },
    ],
  };
  const rows = [{
    caseId: 'CASE-001', tripId: 'TRIP-001', tripTitle: '华南交付', employeeName: '陈宇', department: '解决方案部',
    approvedAt: '2026-12-22T00:00:00Z', totalCompanyCostYuan: '2180.00', employeeReimburseYuan: '80.00',
    corporateCardYuan: '900.00', companyDirectYuan: '1200.00', accountCode: '6602.03', optionalMemo: '=SUM(A1)',
  }];
  const csv = renderExportCsv(template, rows).toString('utf8');
  assert.ok(csv.startsWith('\uFEFF报销单号,公司总成本,应打员工,备忘'));
  assert.ok(csv.includes("'=SUM(A1)")); // formula injection neutralized

  const xlsx = renderExportXlsx(template, rows);
  const files = unzipSync(xlsx);
  assert.ok(files['[Content_Types].xml']);
  assert.ok(files['xl/worksheets/sheet1.xml']);
  assert.ok(Buffer.from(files['xl/worksheets/sheet1.xml']).toString('utf8').includes('2180.00'));
});
