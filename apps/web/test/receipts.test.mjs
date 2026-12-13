import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';
import { receiptPdf, receiptText, smallPng } from './receipt-fixtures.mjs';

test('uploads validate format, deduplicate, extract PDFs and keep originals private', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-receipt-test-'));
  const database = join(directory, 'demo.sqlite');
  const origin = 'http://127.0.0.1:4195';
  const base = '/api/trips/TRIP-001/attachments';
  let stop;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true', NUXT_DEMO_DATABASE: database });
    async function login(accountId) {
      const response = await fetch(`${origin}/api/auth/demo`, { method: 'POST', headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ accountId }) });
      assert.equal(response.status, 204);
      return response.headers.get('set-cookie').split(';', 1)[0];
    }
    const cookie = await login('chen-yu');
    const colleague = await login('test-colleague');
    const finance = await login('test-finance');
    const text = receiptText('flight order', '1,200.50', '2026-12-02', 'Order: AIR-1');
    const pdf = receiptPdf(receiptText('hotel invoice', '900', '2026-12-02', 'Order: HTL-1\nDocument ref: INV-1').split('\n'));
    const form = () => {
      const body = new FormData();
      body.append('files', new Blob([text], { type: 'text/plain' }), 'order.txt');
      body.append('files', new Blob([pdf], { type: 'application/pdf' }), 'invoice.pdf');
      body.append('files', new Blob([smallPng], { type: 'image/png' }), 'manual.png');
      return body;
    };
    const send = (body, key, actor = cookie) => fetch(origin + base, { method: 'POST',
      headers: { cookie: actor, origin, 'idempotency-key': key }, body });
    const invalid = new FormData();
    invalid.append('files', new Blob([text], { type: 'image/png' }), 'wrong.png');
    assert.equal((await send(invalid, 'receipt-format')).status, 422);
    assert.equal((await send(form(), 'wrong-owner', colleague)).status, 404);
    const first = await send(form(), 'receipt-upload');
    assert.equal(first.status, 201);
    const { items: [order, invoice, image] } = await first.json();
    assert.equal(order.fact.amountFen, 120050);
    assert.equal(invoice.fact?.amountFen, 90000, JSON.stringify(invoice));
    assert.equal(invoice.fact.locations.documentRef.page, 1);
    assert.equal(image.status, 'needs_review');
    assert.equal(image.source.mode, 'mock');
    assert.equal(image.errorCode, 'VISION_MANUAL_REVIEW');
    assert.equal((await send(form(), 'receipt-upload')).status, 201);
    const duplicate = await send(form(), 'receipt-upload-2');
    assert.ok((await duplicate.json()).items.every(({ duplicate }) => duplicate));
    assert.equal((await send(new FormData(), 'receipt-upload')).status, 422);
    const swapped = new FormData();
    swapped.append('files', new Blob(['Different attachment'], { type: 'text/plain' }), 'order.txt');
    assert.equal((await send(swapped, 'receipt-upload')).status, 409);
    const fileUrl = `${origin}${base}/${invoice.id}`;
    assert.equal((await fetch(fileUrl, { headers: { cookie: colleague } })).status, 404);
    assert.equal((await fetch(fileUrl + '?preview=lines', { headers: { cookie: colleague } })).status, 404);
    assert.equal((await fetch(fileUrl, { headers: { cookie: finance } })).status, 403);
    const original = await fetch(fileUrl, { headers: { cookie } });
    assert.equal(original.status, 200);
    assert.match(original.headers.get('content-disposition'), /^attachment/);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), pdf);

    const retry = (key) => fetch(`${origin}${base}/${image.id}/retry`, { method: 'POST',
      headers: { cookie, origin, 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ expectedAttempt: 1 }) });
    assert.equal((await (await retry('retry')).json()).attempt, 2);
    assert.equal((await (await retry('retry')).json()).attempt, 2);
    assert.equal((await retry('stale-attempt')).status, 409);
    using db = new DatabaseSync(database, { readOnly: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_attachments').get().count, 3);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_attachment_attempts').get().count, 4);
    assert.equal((await readdir(join(directory, 'attachments'))).length, 3);
  } finally {
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
