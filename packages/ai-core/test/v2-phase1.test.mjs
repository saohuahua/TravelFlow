import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { computeTravelAllowance } from '../src/receipt/allowance.ts';
import { buildReceiptLedger, computeSettlementSplit } from '../src/receipt/ledger.ts';
import {
  parseNativeInvoiceXml,
  parseNativePdfInvoice,
  parsePaymentBillText,
  suggestBillMatches,
} from '../src/receipt/native-invoice.ts';
import {
  computeAuditRiskSignals,
  isGreenPoolEligible,
  shouldHoldForRandomAudit,
} from '../src/receipt/risk.ts';

test('native XML & PDF e-invoice parsing extracts metadata and detects red-offset', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <EInvoice>
      <InvoiceNumber>26312000000123456789</InvoiceNumber>
      <IssueTime>2026-12-02T14:20:00</IssueTime>
      <TaxInclusiveTotalAmount>450.00</TaxInclusiveTotalAmount>
      <TotalTaxAm>25.47</TotalTaxAm>
      <BuyerIdNum>91310000MA1FL1234X</BuyerIdNum>
      <SellerIdNum>91440300MA5AB5678Y</SellerIdNum>
      <ItemName>住宿服务</ItemName>
      <Route>深圳</Route>
    </EInvoice>`;
  const parsed = parseNativeInvoiceXml(xml, 'native_xml', 'hotel.xml');
  assert.equal(parsed.status, 'ready');
  assert.equal(parsed.source.sourceKind, 'native_xml');
  assert.equal(parsed.fact.kind, 'hotel_invoice');
  assert.equal(parsed.fact.amountFen, 45000);
  assert.equal(parsed.fact.taxFen, 2547);
  assert.equal(parsed.fact.serviceDate, '2026-12-02');
  assert.equal(parsed.fact.buyerTaxId, '91310000MA1FL1234X');
  assert.equal(parsed.fact.sellerTaxId, '91440300MA5AB5678Y');

  const pdfParsed = parseNativePdfInvoice([
    { page: 1, text: '电子发票（普通发票）\n发票号码：263199990001\n开票日期：2026年12月03日\n价税合计（小写） ¥68.50\n滴滴出行 客运服务费' },
  ], 'didi.pdf');
  assert.ok(pdfParsed);
  assert.equal(pdfParsed.source.sourceKind, 'native_pdf');
  assert.equal(pdfParsed.fact.kind, 'taxi_receipt');
  assert.equal(pdfParsed.fact.subtype, 'aggregated_taxi');
  assert.equal(pdfParsed.fact.amountFen, 6850);
});

test('payment bill fuzzy pairing matches exact amount within +/-1 day', () => {
  const bills = parsePaymentBillText('2026-12-02 滴滴出行 -68.50 微信支付 单号 TXN123456\n2026-12-05 咖啡店 -32.00 支付宝');
  assert.equal(bills.length, 2);
  assert.equal(bills[0].channel, 'wechat');
  assert.equal(bills[0].amountFen, 6850);
  const suggestions = suggestBillMatches(
    bills.map((b, i) => ({ id: `b-${i}`, ...b })),
    [
      {
        id: 'att-1', name: 'didi.pdf', mime: 'application/pdf', size: 100, status: 'ready', attempt: 1,
        fact: { kind: 'taxi_receipt', serviceDate: '2026-12-03', amountFen: 6850, confidence: 'high', issues: [], locations: {} },
      },
    ],
  );
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].deltaDays, 1);
  assert.equal(suggestions[0].attachmentId, 'att-1');
});

test('red-offset old invoice linked to new replacement does not trigger duplicate conflict', () => {
  const ledger = buildReceiptLedger([
    {
      id: 'old-inv', name: 'old.xml', mime: 'application/xml', size: 100, status: 'ready', attempt: 1,
      isRedOffset: true, replacedByDocRef: 'INV-NEW',
      fact: { kind: 'hotel_invoice', serviceDate: '2026-12-02', amountFen: 50000, documentRef: 'INV-OLD', orderRef: 'RM-1', confidence: 'high', issues: [], locations: {} },
    },
    {
      id: 'new-inv', name: 'new.xml', mime: 'application/xml', size: 100, status: 'ready', attempt: 1,
      fact: { kind: 'hotel_invoice', serviceDate: '2026-12-02', amountFen: 50000, documentRef: 'INV-NEW', orderRef: 'RM-1', confidence: 'high', issues: [], locations: {} },
    },
    {
      id: 'order', name: 'order.txt', mime: 'text/plain', size: 50, status: 'ready', attempt: 1,
      fact: { kind: 'hotel_order', serviceDate: '2026-12-02', amountFen: 50000, orderRef: 'RM-1', confidence: 'high', issues: [], locations: {} },
    },
  ], [], {});
  const hotel = ledger.events.find((e) => e.category === 'hotel');
  assert.ok(hotel);
  assert.equal(hotel.conflicts.includes('duplicate_document'), false);
  assert.equal(ledger.unlinked.some((u) => u.attachmentId === 'old-inv' && u.reason === 'excluded'), true);
});

test('PairedDocumentRule blocks aggregated taxi without itinerary_sheet and unblocks with pair', () => {
  const taxi = {
    id: 'taxi-1', name: '滴滴电子发票.pdf', mime: 'application/pdf', size: 100, status: 'ready', attempt: 1,
    sourceKind: 'native_pdf', subtype: 'aggregated_taxi',
    fact: { kind: 'taxi_receipt', subtype: 'aggregated_taxi', serviceDate: '2026-12-02', amountFen: 6850, documentRef: 'DD-001', confidence: 'high', issues: [], locations: {} },
  };
  const blocked = buildReceiptLedger([taxi], [], {});
  assert.equal(blocked.events[0].pairStatus, 'incomplete_pair');
  assert.ok(blocked.events[0].missing.includes('INCOMPLETE_PAIR'));
  assert.equal(blocked.events[0].status, 'blocked');
  assert.equal(blocked.events[0].eligibleFen, 0);

  const sheet = {
    id: 'sheet-1', name: '滴滴行程单.pdf', mime: 'application/pdf', size: 100, status: 'ready', attempt: 1,
    sourceKind: 'native_pdf', subtype: 'itinerary_sheet',
    fact: { kind: 'itinerary_sheet', subtype: 'itinerary_sheet', serviceDate: '2026-12-02', amountFen: 6850, documentRef: 'DD-S001', confidence: 'high', issues: [], locations: {} },
  };
  const complete = buildReceiptLedger([taxi, sheet], [], {});
  assert.equal(complete.events[0].pairStatus, 'complete');
  assert.equal(complete.events[0].missing.includes('INCOMPLETE_PAIR'), false);
  assert.equal(complete.events[0].status, 'ready');
});

test('refund_fee does not trigger duplicate warning against same-trip rail ticket', () => {
  const ledger = buildReceiptLedger([
    {
      id: 'rail-orig', name: 'rail.txt', mime: 'text/plain', size: 20, status: 'ready', attempt: 1,
      fact: { kind: 'rail_ticket', serviceDate: '2026-12-02', amountFen: 55300, documentRef: '12306-001', confidence: 'high', issues: [], locations: {} },
    },
    {
      id: 'rail-fee', name: 'refund.txt', mime: 'text/plain', size: 20, status: 'ready', attempt: 1,
      subtype: 'refund_fee',
      fact: { kind: 'rail_ticket', subtype: 'refund_fee', serviceDate: '2026-12-02', amountFen: 2750, documentRef: '12306-001', confidence: 'high', issues: [], locations: {} },
    },
  ], [], {});
  assert.equal(ledger.events.length, 2);
  assert.equal(ledger.events.some((e) => e.conflicts.includes('duplicate_document')), false);
});

test('settlement split separates company cost and employee reimbursement; allowance calculates per day', () => {
  const split = computeSettlementSplit([
    { id: '1', category: 'hotel', date: '2026-12-02', amountFen: 90000, eligibleFen: 90000, status: 'confirmed', missing: [], conflicts: [], evidence: [], fingerprint: 'a', claimKeys: [], paymentMethod: 'corporate_card' },
    { id: '2', category: 'flight', date: '2026-12-01', amountFen: 120000, eligibleFen: 120000, status: 'confirmed', missing: [], conflicts: [], evidence: [], fingerprint: 'b', claimKeys: [], paymentMethod: 'company_direct' },
    { id: '3', category: 'taxi', date: '2026-12-02', amountFen: 8000, eligibleFen: 8000, status: 'confirmed', missing: [], conflicts: [], evidence: [], fingerprint: 'c', claimKeys: [], paymentMethod: 'personal_advance' },
  ]);
  assert.equal(split.totalCompanyCostFen, 218000);
  assert.equal(split.employeeReimburseFen, 8000);
  assert.equal(split.corporateCardFen, 90000);
  assert.equal(split.companyDirectFen, 120000);

  const allowance = computeTravelAllowance({
    startAt: '2026-12-01T14:00',
    endAt: '2026-12-03T10:00',
    dailyRateFen: 10000,
    hostedMeals: [{ date: '2026-12-02', meal: 'lunch' }, { date: '2026-12-02', meal: 'dinner' }],
  });
  // Day 1 (depart 14:00 -> 50% = 5000), Day 2 (full 10000 - 40% - 40% = 2000), Day 3 (return 10:00 -> 50% = 5000)
  assert.equal(allowance.days.length, 3);
  assert.equal(allowance.days[0].finalFen, 5000);
  assert.equal(allowance.days[1].finalFen, 2000);
  assert.equal(allowance.days[2].finalFen, 5000);
  assert.equal(allowance.totalFen, 12000);
});

test('computeAuditRiskSignals detects all 5 risk patterns and seeded sampling is deterministic', () => {
  const signals = computeAuditRiskSignals({
    trip: { fromCity: '上海', toCity: '深圳', startDate: '2026-12-01', endDate: '2026-12-03' },
    attachments: [
      { id: 'a1', name: 'chengdu-meal.txt', mime: 'text/plain', size: 20, status: 'ready', attempt: 1,
        fact: { kind: 'meal_receipt', route: '成都', serviceDate: '2026-11-30', amountFen: 20000, documentRef: 'INV-1001', confidence: 'high', issues: [], locations: {} } },
      { id: 'a2', name: 'late-taxi.txt', mime: 'text/plain', size: 20, status: 'ready', attempt: 1,
        fact: { kind: 'taxi_receipt', serviceDate: '2026-12-02', occurredAt: '2026-12-02T23:45', amountFen: 10000, documentRef: 'INV-1002', confidence: 'high', issues: [], locations: {} } },
    ],
  });
  const codes = new Set(signals.map((s) => s.code));
  assert.ok(codes.has('OFF_ROUTE_CITY'));
  assert.ok(codes.has('ODD_HOUR_LOCAL_TAXI'));
  assert.ok(codes.has('ROUND_AMOUNT_CLUSTER'));
  assert.ok(codes.has('SERIAL_INVOICE_NUMBER'));
  assert.ok(codes.has('PRE_TRIP_INVOICE'));

  assert.equal(isGreenPoolEligible({ events: [], unlinked: [], totalFen: 0, version: 'a', attachments: [], tripVersion: 1, policySnapshotId: null, budget: { tripBudgetFen: 1000, projectAvailableFen: 1000, additionalNeededFen: 0 }, warnings: [], policy: [] }, signals), false);
  const first = shouldHoldForRandomAudit('seed-fixed-01', 'case-abc', 1000);
  const second = shouldHoldForRandomAudit('seed-fixed-01', 'case-abc', 1000);
  assert.equal(first, second);
  assert.equal(shouldHoldForRandomAudit('seed-fixed-01', 'case-abc', 0), false);
  assert.equal(shouldHoldForRandomAudit('seed-fixed-01', 'case-abc', 10000), true);
});

test('migrations 001 through 026 apply cleanly with foreign keys enabled', () => {
  const migDir = resolve(import.meta.dirname, '../../../apps/web/server/demo-migrations');
  const files = readdirSync(migDir).filter((f) => /^\d{3}-[\w-]+\.sql$/.test(f)).sort();
  assert.ok(files.includes('025-smart-wallet-inbox.sql'));
  assert.ok(files.includes('026-finance-batch-and-eval-inbox.sql'));
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  try {
    for (const file of files) {
      db.exec(readFileSync(join(migDir, file), 'utf8'));
    }
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => String(r.name)));
    assert.ok(tables.has('demo_attachment_meta'));
    assert.ok(tables.has('demo_smart_wallet_items'));
    assert.ok(tables.has('demo_payment_bills'));
    assert.ok(tables.has('demo_trip_payment_overrides'));
    assert.ok(tables.has('demo_trip_allowance_claims'));
    assert.ok(tables.has('demo_trip_promote_actions'));
    assert.ok(tables.has('demo_plan_promotions'));
    assert.ok(tables.has('demo_audit_risk_snapshots'));
    assert.ok(tables.has('demo_finance_batch_receipts'));
    assert.ok(tables.has('demo_reimbursement_annotations'));
    assert.ok(tables.has('demo_finance_ai_briefs'));
    assert.ok(tables.has('demo_eval_correction_inbox'));
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    db.close();
  }
});
