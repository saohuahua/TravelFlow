import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { parseReceiptText } from '../../../packages/ai-core/src/receipt/extract.ts';
import { buildReceiptLedger } from '../../../packages/ai-core/src/receipt/ledger.ts';

test('parseReceiptText maps Subtype to subcategory without overwriting by subtype', () => {
  const meal = parseReceiptText([{ page: 1, text: 'Type: meal receipt\nAmount: 45\nDate: 2026-12-02\nDocument ref: m1\nSubtype: meal' }], 'text');
  assert.equal(meal.fact?.subcategory, 'meal');
  assert.equal(meal.fact?.subtype, undefined);

  const ent = parseReceiptText([{ page: 1, text: 'Type: meal receipt\nAmount: 200\nDate: 2026-12-02\nDocument ref: e1\nSubtype: entertainment' }], 'text');
  assert.equal(ent.fact?.subcategory, 'entertainment');

  const refund = parseReceiptText([{ page: 1, text: '类型: 火车票\n金额: 25\n日期: 2026-12-02\n票据号码: r1\n子类型: 退改签手续费' }], 'text');
  assert.equal(refund.fact?.subtype, 'refund_fee');
});

test('buildReceiptLedger respects tenant requirePairedTaxiSheet config', () => {
  const taxi = [{
    id: 'taxi-agg', name: 'didi.pdf', mime: 'application/pdf', size: 100, status: 'ready', attempt: 1,
    sourceKind: 'native_pdf', subtype: 'aggregated_taxi',
    fact: { kind: 'taxi_receipt', subtype: 'aggregated_taxi', serviceDate: '2026-12-02', amountFen: 6800, documentRef: 'DD-9', confidence: 'high', issues: [], locations: {} },
  }];
  const strict = buildReceiptLedger(taxi, [], {}, {}, { requirePairedTaxiSheet: true });
  assert.equal(strict.events[0].status, 'blocked');
  assert.ok(strict.events[0].missing.includes('INCOMPLETE_PAIR'));

  const relaxed = buildReceiptLedger(taxi, [], {}, {}, { requirePairedTaxiSheet: false });
  assert.equal(relaxed.events[0].status, 'ready');
  assert.equal(relaxed.events[0].missing.includes('INCOMPLETE_PAIR'), false);
});

test('migration 029 enforces CHECK (split = dev) blocking holdout mutation', () => {
  const migDir = resolve(import.meta.dirname, '../server/demo-migrations');
  const files = readdirSync(migDir).filter((f) => /^\d{3}-[\w-]+\.sql$/.test(f)).sort();
  assert.ok(files.includes('029-eval-dev-candidates.sql'));
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });
  try {
    for (const file of files) db.exec(readFileSync(join(migDir, file), 'utf8'));
    db.prepare(`INSERT INTO demo_eval_dev_candidates (id, tenant_id, source_kind, source_id, split, summary_redacted, expected_assertion, created_by, created_at)
      VALUES ('c1', 'lanxu', 'vlm_correction', 'src1', 'dev', 'redacted', 'assert', 'ai-admin', '2026-12-22T00:00:00Z')`).run();
    assert.throws(() => {
      db.prepare(`INSERT INTO demo_eval_dev_candidates (id, tenant_id, source_kind, source_id, split, summary_redacted, expected_assertion, created_by, created_at)
        VALUES ('c2', 'lanxu', 'vlm_correction', 'src2', 'holdout', 'redacted', 'assert', 'ai-admin', '2026-12-22T00:00:00Z')`).run();
    });
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    db.close();
  }
});
