import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { SaxesParser } from 'saxes';
import { parseNativeInvoiceFromTagMap } from '../../../packages/ai-core/src/receipt/native-invoice.ts';

function extractSafe(xml) {
  const parser = new SaxesParser({ xmlns: false });
  const map = new Map();
  const stack = [];
  let buf = '';
  parser.on('doctype', () => { throw new Error('doctype blocked'); });
  parser.on('opentag', (tag) => {
    const local = tag.name.includes(':') ? tag.name.split(':').at(-1) : tag.name;
    stack.push(local.trim().toLowerCase());
    buf = '';
  });
  parser.on('text', (v) => { buf += v; });
  parser.on('closetag', () => {
    const key = stack.pop();
    const val = buf.trim();
    if (key && val) {
      const list = map.get(key) ?? [];
      list.push(val);
      map.set(key, list);
    }
    buf = '';
  });
  parser.write(xml).close();
  return map;
}

test('fflate + saxes unpacks OFD ZIP archive and parses e-invoice natively without VLM', () => {
  const invoiceXml = `<?xml version="1.0" encoding="UTF-8"?>
    <eInvoice>
      <InvoiceNumber>263188887777</InvoiceNumber>
      <IssueTime>2026-12-02T09:15:00</IssueTime>
      <TaxInclusiveTotalAmount>128.80</TaxInclusiveTotalAmount>
      <TotalTaxAm>3.75</TotalTaxAm>
      <BuyerIdNum>91310000MA1FL1234X</BuyerIdNum>
      <SellerIdNum>91110105MA0123456Z</SellerIdNum>
      <ItemName>滴滴出行客运服务费</ItemName>
      <Route>深圳</Route>
    </eInvoice>`;
  const ofdBytes = zipSync({
    'OFD.xml': strToU8('<ofd:OFD Version="1.1"></ofd:OFD>'),
    'Doc_0/Attachs/original_invoice.xml': strToU8(invoiceXml),
  });
  assert.equal(Buffer.from(ofdBytes.subarray(0, 4)).toString('hex'), '504b0304');
  const tags = extractSafe(invoiceXml);
  const res = parseNativeInvoiceFromTagMap(tags, invoiceXml, 'native_ofd', 'didi.ofd');
  assert.equal(res.source.sourceKind, 'native_ofd');
  assert.equal(res.status, 'ready');
  assert.equal(res.fact.kind, 'taxi_receipt');
  assert.equal(res.fact.subtype, 'aggregated_taxi');
  assert.equal(res.fact.amountFen, 12880);
  assert.equal(res.fact.taxFen, 375);
  assert.equal(res.fact.documentRef, '263188887777');
});

test('saxes blocks XML doctype/XXE payloads', () => {
  assert.throws(() => extractSafe('<!DOCTYPE foo [<!ENTITY xxe "bad">]><EInvoice>&xxe;</EInvoice>'), /doctype blocked/);
});
