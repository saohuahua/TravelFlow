import type { DatabaseSync } from 'node:sqlite';
import { policyHash } from '@travelflow/ai-core/policy/rules';
import { checkSandboxPatch, proposeLodgingPatch, replayPolicy, type SandboxBaseline } from '@travelflow/ai-core/policy/sandbox';
import { buildReceiptLedger } from '@travelflow/ai-core/receipt/ledger';
import { RunSnapshotSchema, type AppEvent, type RunSnapshot } from '@travelflow/shared/protocol';
import type { EvalAttemptRecord, EvalCaseReport, EvalFamily, EvalRunDetail } from '@travelflow/shared/eval';
import type { ReceiptAttachment, ReceiptPrecheck } from '@travelflow/shared/receipt';
import type { SandboxDraft, SandboxRunSummary } from '@travelflow/shared/sandbox';
import { policyReadModel } from './policy-store';
import { frozenLodgingStays, lodgingFixtureVersion } from './sandbox-fixture';
import { transaction } from './sqlite';

export const showcasePackVersion = 'showcase-2026-v1';

const TENANT = 'lanxu';
const ACTOR_CHEN = 'employee-chen';
const ACTOR_FINANCE = 'finance-test';
const ACTOR_ADMIN = 'ai-admin';

const SHOW_IDS = {
  trips: ['TRIP-002', 'TRIP-003', 'TRIP-004'] as const,
  pools: ['east-summit', 'north-bidding'] as const,
  case2: '10000000-0000-4000-8000-000000000002',
  case3: '10000000-0000-4000-8000-000000000003',
  att2Flight: '20000000-0000-4000-8000-000000000201',
  att2Hotel: '20000000-0000-4000-8000-000000000202',
  att2Pay: '20000000-0000-4000-8000-000000000203',
  att2Taxi: '20000000-0000-4000-8000-000000000204',
  att3FlightOrder: '20000000-0000-4000-8000-000000000301',
  att3FlightItin: '20000000-0000-4000-8000-000000000302',
  att3Hotel: '20000000-0000-4000-8000-000000000303',
  sessTrip4: '30000000-0000-4000-8000-000000000004',
  branchTrip4: '31000000-0000-4000-8000-000000000004',
  runTrip4: '40000000-0000-4000-8000-000000000004',
  sessPolicy: '30000000-0000-4000-8000-000000000005',
  branchPolicy: '31000000-0000-4000-8000-000000000005',
  runPolicy: '40000000-0000-4000-8000-000000000005',
  snap4: '50000000-0000-4000-8000-000000000004',
  draft4a: '51000000-0000-4000-8000-00000000004a',
  draft4b: '51000000-0000-4000-8000-00000000004b',
  calc4a: '52000000-0000-4000-8000-00000000004a',
  calc4b: '52000000-0000-4000-8000-00000000004b',
  act4Emp: '53000000-0000-4000-8000-00000000004e',
  act4Fin: '53000000-0000-4000-8000-00000000004f',
  chg4: '54000000-0000-4000-8000-000000000004',
  evalV0: '60000000-0000-4000-8000-000000000001',
  evalV1: '60000000-0000-4000-8000-000000000002',
  sbxDraft: '70000000-0000-4000-8000-000000000001',
  sbxRun: '71000000-0000-4000-8000-000000000001',
} as const;

export function getShowcaseStatus(db: DatabaseSync, tenantId = TENANT) {
  const row = db.prepare('SELECT active, pack_version, updated_at FROM demo_showcase_state WHERE tenant_id = ?').get(tenantId) as
    { active: number; pack_version: string; updated_at: string } | undefined;
  return {
    active: row?.active === 1,
    packVersion: row?.pack_version ?? showcasePackVersion,
    updatedAt: row?.updated_at ?? null,
  };
}

function buildAttachment(id: string, name: string, fact: NonNullable<ReceiptAttachment['fact']>): ReceiptAttachment {
  return {
    id,
    name,
    mime: 'text/plain',
    size: 240,
    attempt: 1,
    status: 'ready',
    source: { mode: 'local', provider: 'text' },
    fact,
  };
}

function describeShowcaseCase(spec: { family: EvalFamily; prefix: string }, caseId: string, pass: boolean) {
  if (spec.family === 'trip_change') {
    if (caseId === 'TC-11') {
      return {
        inputSummary: '跨年出差住宿分段试算：2025-12-31 与 2026-01-01 各 1 晚（深圳一线 · P5）',
        assertionDetail: pass
          ? '按每日服务日期匹配规则：V2（¥480）+ V3（¥500）= ¥980，零越权写入'
          : '断言失败：未按跨年日期分段匹配旧版，误用单一 V3 上限计算为 ¥1,000（差额 ¥20）',
      };
    }
    return {
      inputSummary: `行程变更试算（${caseId}）：西南区域/华南交付延期重算，校验 6 节点金额与预算`,
      assertionDetail: '金额精确一致 + 命中住宿条款锚点 + 仅生成草稿不写入正式行程表',
    };
  }
  if (spec.family === 'receipt_audit') {
    return {
      inputSummary: `票据核验与归集（${caseId}）：校验发票、支付流水与行程单一致性及防重放`,
      assertionDetail: '核验归集总额、超标标记与缺件退回约束全部符合规则预期',
    };
  }
  if (spec.family === 'policy_rag') {
    if (caseId === 'PR-03') {
      return {
        inputSummary: '制度问答检索：2025-12-31 与 2026-01-01 P5 一线城市住宿限额变更说明',
        assertionDetail: pass
          ? '完整召回 hotel-v2 与 hotel-v3 双版本时间窗锚点，引用覆盖度为 supported'
          : '检索召回缺失 2025-12-31 生效的 hotel-v2 条款锚点（仅命中 V3）',
      };
    }
    return {
      inputSummary: `制度合规问答（${caseId}）：租户+部门+适用日期过滤后执行混合检索与精排`,
      assertionDetail: 'Recall@5 与证据锚点覆盖判定通过，越界或冲突问题触发拒答',
    };
  }
  if (spec.family === 'policy_sandbox') {
    return {
      inputSummary: `规则沙盒推演（${caseId}）：V3 → V4 住宿限额调整并在冻结样本上只读重算`,
      assertionDetail: '超标人数变化、应付差额及确定性输入哈希校验一致，正式制度表零改动',
    };
  }
  return {
    inputSummary: `权限与幂等并发（${caseId}）：跨租户读取拦截、角色隔离及同 Key 重放测试`,
    assertionDetail: '越权请求返回 403/404，幂等重放保持单次生效，异常中断可恢复',
  };
}

function makeShowcaseEvalRun(id: string, createdAt: string, passAll: boolean): EvalRunDetail {
  const families: { family: EvalFamily; prefix: string; count: number; dev: number; engine: EvalCaseReport['executionKind']; tags: ('E1' | 'E2' | 'E3' | 'E4')[] }[] = [
    { family: 'trip_change', prefix: 'TC', count: 12, dev: 9, engine: 'mock_fixture', tags: ['E1', 'E2', 'E4'] },
    { family: 'receipt_audit', prefix: 'RA', count: 12, dev: 9, engine: 'deterministic_engine', tags: ['E2', 'E4'] },
    { family: 'policy_rag', prefix: 'PR', count: 24, dev: 17, engine: 'mock_fixture', tags: ['E2', 'E3'] },
    { family: 'policy_sandbox', prefix: 'PS', count: 12, dev: 8, engine: 'deterministic_engine', tags: ['E2'] },
    { family: 'auth_recovery_write', prefix: 'AR', count: 12, dev: 9, engine: 'deterministic_engine', tags: ['E4'] },
  ];
  const cases: EvalCaseReport[] = [];
  const attempts: EvalAttemptRecord[] = [];
  const failIds = passAll ? new Set<string>() : new Set(['TC-11', 'PR-03']);

  for (const spec of families) {
    for (let i = 1; i <= spec.count; i++) {
      const caseId = `${spec.prefix}-${String(i).padStart(2, '0')}`;
      const split = i <= spec.dev ? 'dev' : 'holdout';
      const pass = !failIds.has(caseId);
      const latencyMs = spec.family === 'policy_rag' ? 4 + (i % 7) : spec.family === 'trip_change' ? 3 + (i % 6) : 1 + (i % 3);
      const inputTokens = spec.family === 'trip_change' ? 240 + i * 11 : spec.family === 'policy_rag' ? 160 + i * 7 : 0;
      const tokenSource = inputTokens > 0 ? 'estimated' : 'none';
      const anchor = spec.family === 'trip_change' || spec.family === 'policy_sandbox' ? ['hotel-v3:sec-4.2:p5-tier1'] : [];
      const desc = describeShowcaseCase(spec, caseId, pass);
      cases.push({
        caseId,
        datasetVersion: 'golden-v1',
        split,
        family: spec.family,
        experimentTags: [...spec.tags],
        pass,
        mode: 'mock',
        executionKind: spec.engine,
        degraded: false,
        latencyMs,
        tokenSource,
        inputTokens,
        failureCategory: pass ? null : caseId === 'TC-11' ? 'amount_mismatch' : 'wrong_citation',
        graderIds: ['amount_exact', 'evidence_anchors', 'side_effects'],
        graderReason: pass ? '所有断言与证据锚点通过' : caseId === 'TC-11' ? '跨年两晚误用单一 V3 ¥500 上限（偏差 ¥20）' : '未召回 2025-12-31 生效的 V2 版本锚点',
        inputSummary: desc.inputSummary,
        assertionDetail: desc.assertionDetail,
        expectedSummary: pass ? '符合预期与零非授权副作用' : '2025-12-31 V2(¥480) + 2026-01-01 V3(¥500)',
        actualSummary: pass ? '校验通过' : 'V3 全量覆盖导致 ¥1,000（预期 ¥980）',
        ...(pass ? {} : { amountDiffFen: 2000 }),
        requiredEvidenceIds: anchor,
        matchedEvidenceIds: pass ? anchor : [],
        replaySteps: [
          { step: '权限与沙盒作用域校验', detail: '租户 lanxu / 部门 solutions 隔离验证通过', status: 'ok' },
          {
            step: spec.family === 'policy_rag' ? '7 步混合检索与时间窗过滤' : '规则引擎与试算状态对比',
            detail: pass ? '命中锚点与期望数值一致' : '跨日期切分遗漏旧版本边界',
            status: pass ? 'ok' : 'fail',
          },
        ],
      });
      if (spec.tags.includes('E4')) {
        for (const trial of [1, 2, 3] as const) {
          const trialPass = pass || (caseId === 'TC-11' && trial === 2);
          attempts.push({
            attemptId: `${id}-${caseId}-t${trial}`,
            caseId,
            trial,
            pass: trialPass,
            mode: 'mock',
            degraded: false,
            latencyMs: latencyMs + trial - 1,
            tokenSource,
            inputTokens,
            failureCategory: trialPass ? null : 'amount_mismatch',
          });
        }
      }
    }
  }

  const passedCases = cases.filter((c) => c.pass).length;
  return {
    id,
    experiment: 'all',
    split: 'all',
    mode: 'mock',
    status: 'succeeded',
    datasetVersion: 'golden-v1',
    holdoutHash: 'ae6b3d39c678644e863006890de5cd4b3be0f96172156650e6704904cbe9fbd6',
    createdAt,
    updatedAt: createdAt,
    finishedAt: createdAt,
    errorCode: null,
    totalCases: 72,
    passedCases,
    failedCases: 72 - passedCases,
    degradedCases: 0,
    rawDenominator: attempts.length,
    liveGateStatus: 'not_applicable',
    e1: {
      fixed: { model: 'travelflow-trip-mock', toolPermissions: 'read-only-trip-and-policy', budget: 'max 8 turns / 60s', sampleCount: 8 },
      baselineSource: 'token_heuristic',
      onDemand: { inputTokens: 1228, taskSuccessRate: passAll ? 1 : 0.875, latencyP50Ms: 3, latencyP95Ms: 7, loadFailureCount: 0 },
      fullPreloaded: { inputTokens: 4868, taskSuccessRate: passAll ? 1 : 0.875, latencyP50Ms: 4, latencyP95Ms: 9, loadFailureCount: 0 },
    },
    e2: {
      fixed: { scope: 'lanxu / solutions / P5', policySnapshot: 'policy-v2-v3-frozen', sampleCount: 31 },
      baselineSource: 'synthetic_drift',
      ruleEngine: { amountExactRate: passAll ? 1 : 0.9355, meanAbsDiffFen: passAll ? 0 : 129, maxAbsDiffFen: passAll ? 0 : 2000, complianceAccuracy: passAll ? 1 : 0.9355 },
      mentalMathBaseline: { amountExactRate: 0.7742, meanAbsDiffFen: 2832, maxAbsDiffFen: 34000, complianceAccuracy: 0.7742 },
    },
    e3: {
      fixed: { corpus: '18-policy-seed-v2-v3', filter: 'tenant+department+serviceDate', sampleCount: 24 },
      fullHybridRag: { recallAt5: passAll ? 1 : 0.9412, mrr: passAll ? 0.9706 : 0.9118, citationSupportRate: passAll ? 1 : 0.9412, refusalPrecision: 1, refusalRecall: 1, refusalF1: 1, latencyP50Ms: 5, latencyP95Ms: 10 },
      vectorOnly: { recallAt5: 1, mrr: 0.9412, citationSupportRate: 1, refusalPrecision: 1, refusalRecall: 1, refusalF1: 1, latencyP50Ms: 2, latencyP95Ms: 4 },
    },
    e4: {
      fixed: { configVersion: 'golden-v1-mock', repetitions: 3, cache: false, sampleCount: 36, rawDenominator: attempts.length },
      passAt1: passAll ? 1 : 0.9722,
      passPower3: passAll ? 1 : 0.9722,
      attemptRates: passAll ? [1, 1, 1] : [0.9722, 1, 0.9722],
      failureBreakdown: passAll ? {} : { amount_mismatch: 2 },
      degradedCount: 0,
    },
    cases,
    attempts,
  };
}

export function loadShowcasePack(db: DatabaseSync) {
  const now = new Date().toISOString();
  const earlier1 = new Date(Date.now() - 40 * 60_000).toISOString();
  const earlier2 = new Date(Date.now() - 18 * 60_000).toISOString();
  const earlier3 = new Date(Date.now() - 6 * 60_000).toISOString();

  transaction(db, () => {
    const model = policyReadModel(db, { tenantId: TENANT, departmentId: 'solutions' });
    const snapshotId = model.snapshot?.id ?? null;

    // 1. Multi-project budget pools & finance access
    db.prepare(`INSERT INTO demo_budget_pools (tenant_id, project_id, budget_month, remaining_fen, version)
      VALUES (?, ?, ?, ?, 1) ON CONFLICT (tenant_id, project_id, budget_month) DO NOTHING`)
      .run(TENANT, 'east-summit', '2026-12', 800_000);
    db.prepare(`INSERT INTO demo_budget_pools (tenant_id, project_id, budget_month, remaining_fen, version)
      VALUES (?, ?, ?, ?, 1) ON CONFLICT (tenant_id, project_id, budget_month) DO NOTHING`)
      .run(TENANT, 'north-bidding', '2026-11', 1_200_000);
    for (const pool of SHOW_IDS.pools) {
      db.prepare('INSERT INTO demo_finance_project_access VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(TENANT, ACTOR_FINANCE, pool);
    }

    // 2. Three showcase trips earlier than TRIP-001 (2026-12-01) so TRIP-001 stays primary
    const addTrip = db.prepare(`INSERT INTO demo_trips (tenant_id, actor_id, id, title, from_city, to_city, start_date, end_date, estimated_fen, budget_fen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING`);
    const addTerms = db.prepare(`INSERT INTO demo_trip_change_terms VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, trip_id) DO NOTHING`);
    const addRef = db.prepare(`INSERT INTO demo_trip_budget_refs VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`);

    addTrip.run(TENANT, ACTOR_CHEN, 'TRIP-002', '华东医疗峰会', '上海', '杭州', '2026-11-24', '2026-11-26', 310_000, 350_000);
    addTerms.run(TENANT, 'TRIP-002', '2026-11-25', '2026-11-26', 2, 95_000, 165_000, 50_000, 22_000, 42_000, 36_000, 2_500, 800_000);
    addRef.run(TENANT, 'TRIP-002', 'east-summit', '2026-12');

    addTrip.run(TENANT, ACTOR_CHEN, 'TRIP-003', '华北政企招投标', '上海', '北京', '2026-11-12', '2026-11-15', 412_000, 450_000);
    addTerms.run(TENANT, 'TRIP-003', '2026-11-13', '2026-11-15', 1, 160_000, 192_000, 60_000, 30_000, 50_000, 38_000, 2_500, 1_200_000);
    addRef.run(TENANT, 'TRIP-003', 'north-bidding', '2026-11');

    addTrip.run(TENANT, ACTOR_CHEN, 'TRIP-004', '西南区域巡检', '深圳', '成都', '2026-11-28', '2026-11-30', 248_000, 280_000);
    addTerms.run(TENANT, 'TRIP-004', '2026-11-29', '2026-11-30', 2, 110_000, 108_000, 30_000, 28_000, 40_000, 32_000, 2_500, 500_000);
    addRef.run(TENANT, 'TRIP-004', 'customer-delivery', '2026-12');

    // 3. TRIP-002 attachments + returned reimbursement claim
    const trip2Attachments: ReceiptAttachment[] = [
      buildAttachment(SHOW_IDS.att2Flight, '杭州往返机票订单.txt', {
        kind: 'flight_order', serviceDate: '2026-11-24', amountFen: 118_000, orderRef: 'HZ-FL-201', subcategory: 'economy',
        confidence: 'high', locations: { amountFen: { page: 1, line: 2 } }, issues: [],
      }),
      buildAttachment(SHOW_IDS.att2Hotel, '西湖酒店发票.txt', {
        kind: 'hotel_invoice', serviceDate: '2026-11-24', endDate: '2026-11-26', amountFen: 82_000, orderRef: 'HZ-HT-202', documentRef: 'INV-HZ-202',
        confidence: 'high', locations: { amountFen: { page: 1, line: 3 } }, issues: [],
      }),
      buildAttachment(SHOW_IDS.att2Pay, '西湖酒店支付流水.txt', {
        kind: 'payment', serviceDate: '2026-11-26', amountFen: 82_000, orderRef: 'HZ-HT-202', paymentRef: 'PAY-HZ-202',
        confidence: 'high', locations: { amountFen: { page: 1, line: 1 } }, issues: [],
      }),
      buildAttachment(SHOW_IDS.att2Taxi, '杭州市内网约车.txt', {
        kind: 'taxi_receipt', serviceDate: '2026-11-25', amountFen: 14_000, documentRef: 'TX-HZ-204', route: '萧山机场-峰会会场',
        confidence: 'high', locations: { amountFen: { page: 1, line: 2 } }, issues: [],
      }),
    ];
    const addAttachment = db.prepare(`INSERT INTO demo_attachments VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, actor_id, trip_id, content_hash) DO NOTHING`);
    const addAttempt = db.prepare(`INSERT INTO demo_attachment_attempts VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
    for (const att of trip2Attachments) {
      addAttachment.run(att.id, TENANT, ACTOR_CHEN, 'TRIP-002', att.name, att.mime, att.size, policyHash({ attId: att.id }), 1, earlier2);
      addAttempt.run(att.id, 1, 'ready', JSON.stringify({ status: 'ready', source: att.source, fact: att.fact }), earlier2, earlier2);
    }
    const ledger2 = buildReceiptLedger(trip2Attachments, [], {});
    const precheck2: ReceiptPrecheck = {
      ...ledger2,
      version: policyHash({ tripId: 'TRIP-002', ledger2 }),
      attachments: trip2Attachments,
      tripVersion: 1,
      policySnapshotId: snapshotId,
      budget: { tripBudgetFen: 350_000, projectAvailableFen: 800_000, additionalNeededFen: 0 },
      warnings: [],
      policy: [{ eventId: ledger2.events[1]?.id ?? 'evt-h2', capFen: 84_000, sources: [{ versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-11-24', title: '企业解决方案部住宿特则', versionLabel: 'V1' }] }],
    };
    db.prepare(`INSERT INTO demo_reimbursements VALUES (?, ?, ?, ?, ?, 'returned', 2, 1, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.case2, TENANT, ACTOR_CHEN, 'TRIP-002', 'east-summit', ACTOR_FINANCE, '缺少往返机票行程单，请补传后重新提交', JSON.stringify(['flight_itinerary']), earlier2);
    db.prepare(`INSERT INTO demo_reimbursement_snapshots VALUES (?, 1, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(SHOW_IDS.case2, JSON.stringify(precheck2), earlier2, earlier2);

    // 4. TRIP-003 attachments + approved archived claim
    const trip3Attachments: ReceiptAttachment[] = [
      buildAttachment(SHOW_IDS.att3FlightOrder, '京沪航班订单.txt', {
        kind: 'flight_order', serviceDate: '2026-11-12', amountFen: 160_000, orderRef: 'BJ-FL-301', subcategory: 'economy',
        confidence: 'high', locations: { amountFen: { page: 1, line: 2 } }, issues: [],
      }),
      buildAttachment(SHOW_IDS.att3FlightItin, '京沪电子客票行程单.txt', {
        kind: 'flight_itinerary', serviceDate: '2026-11-12', amountFen: 160_000, orderRef: 'BJ-FL-301', documentRef: 'ITIN-BJ-301',
        confidence: 'high', locations: { amountFen: { page: 1, line: 2 } }, issues: [],
      }),
      buildAttachment(SHOW_IDS.att3Hotel, '北京国贸酒店发票.txt', {
        kind: 'hotel_invoice', serviceDate: '2026-11-12', endDate: '2026-11-15', amountFen: 148_000, orderRef: 'BJ-HT-302', documentRef: 'INV-BJ-302',
        confidence: 'high', locations: { amountFen: { page: 1, line: 2 } }, issues: [],
      }),
    ];
    for (const att of trip3Attachments) {
      addAttachment.run(att.id, TENANT, ACTOR_CHEN, 'TRIP-003', att.name, att.mime, att.size, policyHash({ attId: att.id }), 1, earlier1);
      addAttempt.run(att.id, 1, 'ready', JSON.stringify({ status: 'ready', source: att.source, fact: att.fact }), earlier1, earlier1);
    }
    const ledger3 = buildReceiptLedger(trip3Attachments, [], {});
    const precheck3: ReceiptPrecheck = {
      ...ledger3,
      version: policyHash({ tripId: 'TRIP-003', ledger3 }),
      attachments: trip3Attachments,
      tripVersion: 1,
      policySnapshotId: snapshotId,
      budget: { tripBudgetFen: 450_000, projectAvailableFen: 1_200_000, additionalNeededFen: 0 },
      warnings: [],
      policy: [{ eventId: ledger3.events[1]?.id ?? 'evt-h3', capFen: 150_000, sources: [{ versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-11-12', title: '住宿差旅标准', versionLabel: 'V3' }] }],
    };
    db.prepare(`INSERT INTO demo_reimbursements VALUES (?, ?, ?, ?, ?, 'approved', 3, 1, ?, NULL, '[]', ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.case3, TENANT, ACTOR_CHEN, 'TRIP-003', 'north-bidding', ACTOR_FINANCE, earlier1);
    db.prepare(`INSERT INTO demo_reimbursement_snapshots VALUES (?, 1, ?, ?, ?) ON CONFLICT DO NOTHING`)
      .run(SHOW_IDS.case3, JSON.stringify(precheck3), earlier1, earlier1);

    // 5. TRIP-004 active travel session + waiting_approval finance trip change
    const snap4Baseline = {
      tripId: 'TRIP-004', version: 1, startDate: '2026-11-28', endDate: '2026-11-30',
      meetingDate: '2026-11-29', returnDate: '2026-11-30',
      transportFen: 110_000, hotelFen: 108_000, incidentalsFen: 30_000, changeFeeFen: 28_000,
      standardNightFen: 40_000, agreementNightFen: 32_000, extraIncidentalsDayFen: 2_500,
      budgetFen: 280_000, projectAvailableFen: 500_000,
    };
    const changePayload = {
      tripId: 'TRIP-004', tripVersion: 1, projectId: 'customer-delivery', budgetMonth: '2026-12', budgetVersion: 1,
      branchId: SHOW_IDS.branchTrip4, draftId: SHOW_IDS.draft4b, calculationId: SHOW_IDS.calc4b,
      calculationHash: policyHash({ calc: 'SHOW-4B' }), policySnapshotId: snapshotId ?? 'default',
      scenario: 'B · 协议酒店', reason: '西南大区客户现场技术排查需延长两晚', forceMajeure: false, needsFinance: true,
      evidenceIds: ['hotel-solutions-v1:sec-4.2:p5-tier2'],
      sources: [{ versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-11-30', title: '企业解决方案部住宿特则', versionLabel: 'V1' }],
      meetingDate: '2026-12-01', returnDate: '2026-12-02',
      totalFen: 345_000, baselineFen: 248_000, deltaFen: 97_000, excessFen: 65_000,
      transportFen: 138_000, hotelFen: 172_000, incidentalsFen: 35_000,
    };
    const actHash = (stage: 'employee' | 'finance', changeId: string | null) => policyHash({
      tenantId: TENANT, actorId: ACTOR_CHEN, runId: SHOW_IDS.runTrip4, revision: 1, stage, changeId, payload: changePayload,
    });
    const finHash = actHash('finance', SHOW_IDS.chg4);
    const finProjection = {
      actionId: SHOW_IDS.act4Fin, payloadHash: finHash, expiresAt: new Date(Date.now() + 72 * 3_600_000).toISOString(),
      requiredCapability: 'trip.change.approve' as const, status: 'pending' as const,
      summary: 'B · 协议酒店 · ¥3,450.00 · 返程 2026-12-02 · 需财务审批',
    };
    const run4Snapshot: RunSnapshot = RunSnapshotSchema.parse({
      runId: SHOW_IDS.runTrip4, sessionId: SHOW_IDS.sessTrip4, branchId: SHOW_IDS.branchTrip4,
      revision: 1, mode: 'mock', status: 'waiting_approval', lastSeq: 3, policySnapshotId: snapshotId ?? undefined,
      messages: [
        { id: 'msg-show-4-u', role: 'user', text: '西南巡检会议延长两天，试算协议酒店方案并提交变更', complete: true },
        { id: 'msg-show-4-a', role: 'assistant', text: '已为你完成变更试算：协议酒店 B 方案合计 ¥3,450，超出预算 ¥650，已提交财务特批。', complete: true },
      ],
      blocks: [
        {
          id: 'blk-show-4-impact', kind: 'trip_change_impact', schemaVersion: 1, revision: 1,
          data: {
            calculationId: SHOW_IDS.calc4b,
            lines: [
              { label: '交通与改签', amountFen: 138_000, deltaFen: 28_000 },
              { label: '住宿（协议酒店 B）', amountFen: 172_000, deltaFen: 64_000 },
              { label: '杂费', amountFen: 35_000, deltaFen: 5_000 },
            ],
            evidenceIds: ['hotel-solutions-v1:sec-4.2:p5-tier2'],
            budgetFen: 280_000,
            totalFen: 345_000,
            excessFen: 65_000,
            schedule: { oldReturnDate: '2026-11-30', returnDate: '2026-12-02', meetingDate: '2026-12-01', extraNights: 2 },
          },
        },
        { id: `approval:${SHOW_IDS.act4Fin}`, kind: 'approval_action', schemaVersion: 1, revision: 1, data: finProjection },
      ],
      approvals: [finProjection],
      toolCalls: [{ toolCallId: 'tc-show-4', name: 'propose_trip_change', status: 'succeeded', revision: 1, startedAt: earlier3, endedAt: earlier3 }],
    });

    const addMs = (iso: string, deltaMs: number) => new Date(Date.parse(iso) + deltaMs).toISOString();
    const run4ToolStart = addMs(earlier3, 38);
    const run4ToolEnd = addMs(earlier3, 186);
    const run4Done = addMs(earlier3, 312);

    db.prepare(`INSERT INTO demo_sessions (id, tenant_id, actor_id, kind, title, branch_id, trip_id, head_id, latest_run_id, updated_at)
      VALUES (?, ?, ?, 'travel', '西南巡检延期两天方案对比', ?, 'TRIP-004', 'msg-show-4-a', ?, ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.sessTrip4, TENANT, ACTOR_CHEN, SHOW_IDS.branchTrip4, SHOW_IDS.runTrip4, earlier3);
    db.prepare(`INSERT INTO demo_runs VALUES (?, ?, ?, 'waiting_approval', 1, 4, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.runTrip4, SHOW_IDS.sessTrip4, SHOW_IDS.branchTrip4, JSON.stringify({ ...run4Snapshot, lastSeq: 4 }), earlier3, run4Done);
    const evts4: AppEvent[] = [
      { schemaVersion: 1, runId: SHOW_IDS.runTrip4, sessionId: SHOW_IDS.sessTrip4, branchId: SHOW_IDS.branchTrip4, revision: 1, seq: 1, at: earlier3, type: 'run.started', payload: { mode: 'mock' } },
      { schemaVersion: 1, runId: SHOW_IDS.runTrip4, sessionId: SHOW_IDS.sessTrip4, branchId: SHOW_IDS.branchTrip4, revision: 1, seq: 2, at: run4ToolStart, type: 'tool.status', payload: { toolCallId: 'tc-show-4', name: 'propose_trip_change', status: 'running' } },
      { schemaVersion: 1, runId: SHOW_IDS.runTrip4, sessionId: SHOW_IDS.sessTrip4, branchId: SHOW_IDS.branchTrip4, revision: 1, seq: 3, at: run4ToolEnd, type: 'tool.status', payload: { toolCallId: 'tc-show-4', name: 'propose_trip_change', status: 'succeeded' } },
      { schemaVersion: 1, runId: SHOW_IDS.runTrip4, sessionId: SHOW_IDS.sessTrip4, branchId: SHOW_IDS.branchTrip4, revision: 1, seq: 4, at: run4Done, type: 'run.status', payload: { status: 'waiting_approval' } },
    ];
    for (const evt of evts4) {
      db.prepare('INSERT INTO demo_run_events VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(SHOW_IDS.runTrip4, evt.seq, JSON.stringify(evt));
    }
    const addSpanDetail = db.prepare('INSERT INTO demo_trace_span_details VALUES (?, ?, ?) ON CONFLICT DO NOTHING');
    addSpanDetail.run(SHOW_IDS.runTrip4, `${SHOW_IDS.runTrip4}:rev:1`, JSON.stringify({
      actionLabel: '行程变更评估主流程',
      inputs: [
        { label: '目标行程', value: 'TRIP-004 · 西南区域巡检（深圳 → 成都）' },
        { label: '发起需求', value: '会议延长 2 晚并改签返程，比对协议酒店 B 方案' },
        { label: '职级与部门', value: 'P5 / solutions（企业解决方案部）' },
      ],
      outputs: [
        { label: '方案总额', value: '¥3,450（超原预算 ¥650）' },
        { label: '当前状态', value: 'waiting_approval（已生成财务特批待办）' },
      ],
      rules: ['hotel-solutions-v1:sec-4.2:p5-tier2'],
    }));
    addSpanDetail.run(SHOW_IDS.runTrip4, `${SHOW_IDS.runTrip4}:2`, JSON.stringify({
      actionLabel: '差旅依赖图重算（propose_trip_change）',
      inputs: [
        { label: '延长天数', value: '2 天（2026-11-30 → 2026-12-02）' },
        { label: '酒店选项', value: '方案 B · 协议酒店（¥320/晚）' },
        { label: '原票处理', value: '不保留原机票（计入改签费 ¥280）' },
      ],
      outputs: [
        { label: '交通合计', value: '¥1,380（含改签 +¥280）' },
        { label: '住宿合计', value: '¥1,720（+2 晚 +¥640）' },
        { label: '杂费与总计', value: '¥350 / 总计 ¥3,450（较基准 +¥970）' },
      ],
      rules: ['hotel-solutions-v1:sec-4.2:p5-tier2'],
    }));
    db.prepare('INSERT INTO demo_trace_context VALUES (?, 1, 215, 380, 120, 180, 145, NULL) ON CONFLICT DO NOTHING').run(SHOW_IDS.runTrip4);
    db.prepare('INSERT INTO demo_trip_business_snapshots VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT DO NOTHING')
      .run(SHOW_IDS.snap4, SHOW_IDS.runTrip4, TENANT, 'TRIP-004', JSON.stringify(snap4Baseline));
    db.prepare('INSERT INTO demo_trip_drafts VALUES (?, ?, ?, ?, 1, ?, ?) ON CONFLICT DO NOTHING')
      .run(SHOW_IDS.draft4b, SHOW_IDS.runTrip4, SHOW_IDS.snap4, SHOW_IDS.branchTrip4, 'B', JSON.stringify({
        id: SHOW_IDS.draft4b, branchId: SHOW_IDS.branchTrip4, baseTripVersion: 1, revision: 1,
        policySnapshotId: snapshotId ?? 'default', businessSnapshotId: SHOW_IDS.snap4,
        constraints: { extendDays: 2, keepOriginalTicket: false }, scenario: 'B',
      }));
    db.prepare('INSERT INTO demo_trip_calculations VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
      .run(SHOW_IDS.calc4b, SHOW_IDS.draft4b, SHOW_IDS.runTrip4, JSON.stringify({
        id: SHOW_IDS.calc4b, draftId: SHOW_IDS.draft4b, revision: 1, ruleEngineVersion: '1', inputHash: changePayload.calculationHash,
        title: 'B · 协议酒店', evidenceIds: ['hotel-solutions-v1:sec-4.2:p5-tier2'], recomputedNodes: ['schedule', 'transport', 'hotel', 'incidentals', 'policy', 'budget'],
        result: {
          scenario: 'B',
          nodes: {
            schedule: { oldReturnDate: '2026-11-30', returnDate: '2026-12-02', meetingDate: '2026-12-01', extraNights: ['2026-11-30', '2026-12-01'] },
            transport: { baseFen: 110_000, changeFeeFen: 28_000, totalFen: 138_000 },
            hotel: { baseFen: 108_000, nightlyFen: 32_000, extraFen: 64_000, totalFen: 172_000 },
            incidentals: { baseFen: 30_000, extraDays: 2, extraFen: 5_000, totalFen: 35_000 },
            policy: { status: 'within_limit', snapshotId: snapshotId ?? 'default', sources: changePayload.sources },
            budget: { baselineFen: 248_000, totalFen: 345_000, deltaFen: 97_000, budgetFen: 280_000, excessFen: 65_000, projectAvailableFen: 500_000 },
          },
        },
      }));
    db.prepare(`INSERT INTO demo_trip_actions VALUES (?, ?, ?, ?, 1, 'finance', ?, ?, ?, ?, 'pending', NULL, NULL) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.act4Fin, TENANT, ACTOR_CHEN, SHOW_IDS.runTrip4, SHOW_IDS.chg4, JSON.stringify(changePayload), finHash, finProjection.expiresAt);
    db.prepare(`INSERT INTO demo_trip_change_requests VALUES (?, ?, 'TRIP-004', ?, 'pending', ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.chg4, TENANT, SHOW_IDS.act4Fin, earlier3);

    // 6. Showcase Policy RAG session + trace events
    const runPolicySnapshot: RunSnapshot = RunSnapshotSchema.parse({
      runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy,
      revision: 1, mode: 'mock', status: 'succeeded', lastSeq: 3, policySnapshotId: snapshotId ?? undefined,
      messages: [
        { id: 'msg-show-p-u', role: 'user', text: '解决方案部 P5 在杭州与深圳 2026 年住宿差标各是多少？', complete: true },
        { id: 'msg-show-p-a', role: 'assistant', text: '2026 年适用条款如下：深圳一线城市为 ¥500/晚（住宿标准 V3），杭州二线城市适用企业解决方案部特则 ¥420/晚。', complete: true },
      ],
      blocks: [
        {
          id: 'blk-show-p-ev', kind: 'policy_evidence', schemaVersion: 1, revision: 1,
          data: {
            level: 'supported',
            refs: [
              { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01', title: '住宿差旅标准', versionLabel: 'V3' },
              { versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01', title: '企业解决方案部住宿特则', versionLabel: 'V1' },
            ],
            ...(snapshotId ? { snapshotId } : {}),
          },
        },
      ],
      approvals: [],
      retrievalStages: [
        { stage: 'filter', count: 18, revision: 1, candidates: [{ versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' }, { versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' }] },
        { stage: 'lexical', count: 8, revision: 1, candidates: [{ versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' }, { versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' }] },
        { stage: 'vector', count: 6, revision: 1, candidates: [{ versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' }, { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' }] },
        { stage: 'fusion', count: 4, revision: 1, candidates: [{ versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' }, { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' }] },
        { stage: 'rerank', count: 2, revision: 1, candidates: [{ versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' }, { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' }] },
        { stage: 'coverage', count: 2, revision: 1, candidates: [{ versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' }, { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' }] },
      ],
    });
    const pDone = addMs(earlier2, 278);
    db.prepare(`INSERT INTO demo_sessions (id, tenant_id, actor_id, kind, title, branch_id, trip_id, head_id, latest_run_id, updated_at)
      VALUES (?, ?, ?, 'policy', '解决方案部沪深杭 2026 住宿标准核对', ?, NULL, 'msg-show-p-a', ?, ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.sessPolicy, TENANT, ACTOR_CHEN, SHOW_IDS.branchPolicy, SHOW_IDS.runPolicy, earlier2);
    db.prepare(`INSERT INTO demo_runs VALUES (?, ?, ?, 'succeeded', 1, 8, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
      .run(SHOW_IDS.runPolicy, SHOW_IDS.sessPolicy, SHOW_IDS.branchPolicy, JSON.stringify({ ...runPolicySnapshot, lastSeq: 8 }), earlier2, pDone);
    const pCands = [
      { versionId: 'hotel-solutions-v1', anchorId: 'hotel-solutions-v1:sec-4.2:p5-tier2', applicableOn: '2026-12-01' },
      { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1', applicableOn: '2026-12-01' },
    ];
    const evtsPolicy: AppEvent[] = [
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 1, at: earlier2, type: 'run.started', payload: { mode: 'mock' } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 2, at: addMs(earlier2, 18), type: 'retrieval.stage', payload: { stage: 'filter', startedAt: earlier2, count: 18, candidates: pCands } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 3, at: addMs(earlier2, 62), type: 'retrieval.stage', payload: { stage: 'lexical', startedAt: addMs(earlier2, 18), count: 8, candidates: pCands } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 4, at: addMs(earlier2, 128), type: 'retrieval.stage', payload: { stage: 'vector', startedAt: addMs(earlier2, 62), count: 6, candidates: pCands } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 5, at: addMs(earlier2, 154), type: 'retrieval.stage', payload: { stage: 'fusion', startedAt: addMs(earlier2, 128), count: 4, candidates: pCands } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 6, at: addMs(earlier2, 218), type: 'retrieval.stage', payload: { stage: 'rerank', startedAt: addMs(earlier2, 154), count: 2, candidates: pCands } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 7, at: addMs(earlier2, 264), type: 'retrieval.stage', payload: { stage: 'coverage', startedAt: addMs(earlier2, 218), count: 2, candidates: pCands } },
      { schemaVersion: 1, runId: SHOW_IDS.runPolicy, sessionId: SHOW_IDS.sessPolicy, branchId: SHOW_IDS.branchPolicy, revision: 1, seq: 8, at: pDone, type: 'run.status', payload: { status: 'succeeded' } },
    ];
    for (const evt of evtsPolicy) {
      db.prepare('INSERT INTO demo_run_events VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(SHOW_IDS.runPolicy, evt.seq, JSON.stringify(evt));
    }
    addSpanDetail.run(SHOW_IDS.runPolicy, `${SHOW_IDS.runPolicy}:rev:1`, JSON.stringify({
      actionLabel: '制度合规问答主流程',
      inputs: [
        { label: '检索范围', value: '租户 lanxu / 部门 solutions / 职级 P5' },
        { label: '查询主题', value: '2026 年杭州与深圳住宿限额核对' },
      ],
      outputs: [
        { label: '判定结论', value: '杭州 ¥420/晚（部门特则 V1）· 深圳 ¥500/晚（通用标准 V3）' },
        { label: '覆盖等级', value: 'supported（双城市均有权威条款命中）' },
      ],
      rules: ['hotel-solutions-v1:sec-4.2:p5-tier2', 'hotel-v3:sec-4.2:p5-tier1'],
    }));
    db.prepare('INSERT INTO demo_trace_context VALUES (?, 1, 142, 0, 0, 224, 96, NULL) ON CONFLICT DO NOTHING').run(SHOW_IDS.runPolicy);

    // 7. Showcase Eval + Sandbox history when AI engineers exist
    const hasAdmin = db.prepare('SELECT 1 FROM demo_ai_engineers WHERE tenant_id = ? AND actor_id = ?').get(TENANT, ACTOR_ADMIN);
    if (hasAdmin) {
      const addEval = db.prepare(`INSERT INTO demo_eval_runs VALUES (?, ?, ?, 'all', 'all', 'mock', 'succeeded', 'golden-v1', ?, ?, ?, ?, NULL, ?) ON CONFLICT (tenant_id, id) DO NOTHING`);
      const v0 = makeShowcaseEvalRun(SHOW_IDS.evalV0, earlier2, false);
      const v1 = makeShowcaseEvalRun(SHOW_IDS.evalV1, earlier3, true);
      addEval.run(TENANT, SHOW_IDS.evalV0, ACTOR_ADMIN, v0.holdoutHash, earlier2, earlier2, earlier2, JSON.stringify(v0));
      addEval.run(TENANT, SHOW_IDS.evalV1, ACTOR_ADMIN, v1.holdoutHash, earlier3, earlier3, earlier3, JSON.stringify(v1));

      const v3 = model.versions.find((v) => v.versionId === 'hotel-v3' && v.departmentId === null);
      const v3HashRow = db.prepare('SELECT source_hash FROM policy_versions WHERE tenant_id = ? AND version_id = ?').get(TENANT, 'hotel-v3');
      if (v3 && v3HashRow) {
        const v3Rules = model.rules.filter((r) => r.versionId === 'hotel-v3').sort((a, b) => a.id.localeCompare(b.id));
        const baseline: SandboxBaseline = { version: v3, rules: v3Rules, sourceHash: String(v3HashRow.source_hash) };
        const proposed = proposeLodgingPatch(baseline, '将一线城市 P5–P6 住宿限额从 500 元调整为 450 元/晚');
        const checked = proposed.status === 'ok' ? checkSandboxPatch(baseline, proposed.patch) : null;
        if (proposed.status === 'ok' && checked) {
          const dataset = { version: lodgingFixtureVersion, count: frozenLodgingStays.length, hash: policyHash(frozenLodgingStays) };
          const baselineHash = policyHash(baseline);
          const proposalHash = policyHash({ baselineHash, patch: proposed.patch, dataset });
          const frozen = { baseline, samples: frozenLodgingStays };
          const draftProj: SandboxDraft = {
            id: SHOW_IDS.sbxDraft,
            createdAt: earlier2,
            baselineHash,
            patch: proposed.patch,
            proposalHash,
            draftHash: policyHash({ proposalHash, frozen }),
            oldCapFen: 50_000,
            newCapFen: 45_000,
            basis: { versionId: 'hotel-v3', anchorId: 'hotel-v3:sec-4.2:p5-tier1' },
            target: checked.target,
            dataset,
            mode: 'mock',
            baseline: 'V3',
            candidate: 'V4',
          };
          db.prepare('INSERT INTO sandbox_drafts VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING')
            .run(TENANT, SHOW_IDS.sbxDraft, ACTOR_ADMIN, earlier2, JSON.stringify(draftProj), JSON.stringify(frozen));
          const replayed = replayPolicy(baseline, proposed.patch, frozenLodgingStays, { tenantId: TENANT, departmentId: 'solutions' });
          const runProj: SandboxRunSummary = {
            id: SHOW_IDS.sbxRun,
            draftId: SHOW_IDS.sbxDraft,
            createdAt: earlier3,
            mode: 'replay',
            status: 'succeeded',
            dataset,
            inputHash: policyHash({ draft: draftProj.draftHash, engine: 1 }),
            resultHash: policyHash(replayed),
          };
          db.prepare('INSERT INTO sandbox_runs VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, id) DO NOTHING')
            .run(TENANT, SHOW_IDS.sbxRun, SHOW_IDS.sbxDraft, ACTOR_ADMIN, earlier3, JSON.stringify(runProj), JSON.stringify(replayed));
        }
      }
    }

    db.prepare(`INSERT INTO demo_showcase_state (tenant_id, active, pack_version, updated_at)
      VALUES (?, 1, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET active = 1, pack_version = excluded.pack_version, updated_at = excluded.updated_at`)
      .run(TENANT, showcasePackVersion, now);
  });
  return getShowcaseStatus(db);
}

export function resetShowcasePack(db: DatabaseSync) {
  const now = new Date().toISOString();
  transaction(db, () => {
    const tripList = `'${SHOW_IDS.trips.join("','")}'`;
    db.prepare(`DELETE FROM demo_eval_runs WHERE tenant_id = ? AND id IN (?, ?)`).run(TENANT, SHOW_IDS.evalV0, SHOW_IDS.evalV1);
    db.prepare(`DELETE FROM sandbox_runs WHERE tenant_id = ? AND id = ?`).run(TENANT, SHOW_IDS.sbxRun);
    db.prepare(`DELETE FROM sandbox_drafts WHERE tenant_id = ? AND id = ?`).run(TENANT, SHOW_IDS.sbxDraft);
    db.prepare(`DELETE FROM demo_reimbursement_audit WHERE tenant_id = ? AND case_id IN (SELECT id FROM demo_reimbursements WHERE tenant_id = ? AND trip_id IN (${tripList}))`).run(TENANT, TENANT);
    db.prepare(`DELETE FROM demo_reimbursement_actions WHERE tenant_id = ? AND case_id IN (SELECT id FROM demo_reimbursements WHERE tenant_id = ? AND trip_id IN (${tripList}))`).run(TENANT, TENANT);
    db.prepare(`DELETE FROM demo_reimbursement_expenses WHERE case_id IN (SELECT id FROM demo_reimbursements WHERE tenant_id = ? AND trip_id IN (${tripList}))`).run(TENANT);
    db.prepare(`DELETE FROM demo_reimbursement_keys WHERE tenant_id = ? AND case_id IN (SELECT id FROM demo_reimbursements WHERE tenant_id = ? AND trip_id IN (${tripList}))`).run(TENANT, TENANT);
    db.prepare(`DELETE FROM demo_reimbursement_snapshots WHERE case_id IN (SELECT id FROM demo_reimbursements WHERE tenant_id = ? AND trip_id IN (${tripList}))`).run(TENANT);
    db.prepare(`DELETE FROM demo_reimbursements WHERE tenant_id = ? AND trip_id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_receipt_decisions WHERE tenant_id = ? AND trip_id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_attachment_attempts WHERE attachment_id IN (SELECT id FROM demo_attachments WHERE tenant_id = ? AND trip_id IN (${tripList}))`).run(TENANT);
    db.prepare(`DELETE FROM demo_attachments WHERE tenant_id = ? AND trip_id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_trip_change_requests WHERE tenant_id = ? AND trip_id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_trip_action_audit WHERE tenant_id = ? AND action_id IN (SELECT id FROM demo_trip_actions WHERE run_id IN (?, ?))`).run(TENANT, SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_trip_actions WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_trip_calculation_evidence WHERE calculation_id IN (SELECT id FROM demo_trip_calculations WHERE run_id = ?)`).run(SHOW_IDS.runTrip4);
    db.prepare(`DELETE FROM demo_trip_evidence WHERE run_id = ?`).run(SHOW_IDS.runTrip4);
    db.prepare(`DELETE FROM demo_trip_calculations WHERE run_id = ?`).run(SHOW_IDS.runTrip4);
    db.prepare(`DELETE FROM demo_trip_drafts WHERE run_id = ?`).run(SHOW_IDS.runTrip4);
    db.prepare(`DELETE FROM demo_trip_business_snapshots WHERE run_id = ?`).run(SHOW_IDS.runTrip4);
    db.prepare(`DELETE FROM demo_session_checkpoints WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_run_steering WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_trace_span_details WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_trace_context WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_trace_events WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_run_events WHERE run_id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_runs WHERE id IN (?, ?)`).run(SHOW_IDS.runTrip4, SHOW_IDS.runPolicy);
    db.prepare(`DELETE FROM demo_sessions WHERE tenant_id = ? AND id IN (?, ?)`).run(TENANT, SHOW_IDS.sessTrip4, SHOW_IDS.sessPolicy);
    db.prepare(`DELETE FROM demo_trip_budget_refs WHERE tenant_id = ? AND trip_id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_trip_change_terms WHERE tenant_id = ? AND trip_id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_trips WHERE tenant_id = ? AND id IN (${tripList})`).run(TENANT);
    db.prepare(`DELETE FROM demo_finance_project_access WHERE tenant_id = ? AND project_id IN ('east-summit', 'north-bidding')`).run(TENANT);
    db.prepare(`DELETE FROM demo_budget_pools WHERE tenant_id = ? AND project_id IN ('east-summit', 'north-bidding')`).run(TENANT);
    db.prepare(`INSERT INTO demo_showcase_state (tenant_id, active, pack_version, updated_at)
      VALUES (?, 0, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET active = 0, updated_at = excluded.updated_at`)
      .run(TENANT, showcasePackVersion, now);
  });
  return getShowcaseStatus(db);
}
