import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseReceiptText, receiptVision } from '../src/receipt/extract.ts';

test('text extraction preserves integer amounts, service dates and field locations', () => {
  const result = parseReceiptText([{ page: 2, text: '票据类型：酒店发票\n日期：2026年12月5日\n金额：¥1,280.05\n订单号：H0048\n票据号码：INV-002' }], 'pdf');
  assert.equal(result.fact.kind, 'hotel_invoice');
  assert.equal(result.fact.serviceDate, '2026-12-05');
  assert.equal(result.fact.amountFen, 128005);
  assert.equal(result.fact.orderRef, 'H0048');
  assert.deepEqual(result.fact.locations.amountFen, { page: 2, line: 3 });
  assert.equal(result.fact.confidence, 'high');
  assert.equal(result.fact.documentRef, 'INV-002');
});

test('invalid dates, contradictory amounts and missing identifiers stay uncertain', () => {
  const result = parseReceiptText([{ page: 1, text: 'type: taxi receipt\nDate: 2026-02-30\nAmount: 40.01\nAmount: 40.02' }], 'text');
  assert.equal(result.fact.kind, 'taxi_receipt');
  assert.equal(result.fact.confidence, 'low');
  assert.equal(result.fact.serviceDate, undefined);
  assert.equal(result.fact.amountFen, undefined);
  assert.deepEqual(result.fact.issues, ['date_invalid', 'amount_conflict', 'reference_missing']);
});

test('vision sends a single image to the selected provider and validates fields with an image locator', async () => {
  const result = await receiptVision({ provider: 'deepseek', key: 'fixture' }, 'image/png', new Uint8Array([1, 2]), async (url, params) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(params.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.messages[1].content[1].image_url.url, 'data:image/png;base64,AQI=');
    return Response.json({ choices: [{ message: { content: JSON.stringify({ kind: 'taxi_receipt', serviceDate: '2026-12-04',
      amountFen: 4200, documentRef: 'P42', confidence: 'high',
      locations: { amountFen: { page: 1, region: [0.3, 0.5, 0.2, 0.1] } } }) } }] });
  });
  assert.equal(result.status, 'needs_review');
  assert.equal(result.source.provider, 'deepseek');
  assert.equal(result.fact.amountFen, 4200);
  assert.deepEqual(result.fact.locations.amountFen.region, [0.3, 0.5, 0.2, 0.1]);
});
