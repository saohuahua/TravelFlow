import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { launchBuiltServer } from './built-server.mjs';
import { eightReceipts, receiptsForm, receiptText } from './receipt-fixtures.mjs';

test('precheck freezes confirmed amounts and audits corrections against the attachment revision', async () => {
  const origin = 'http://127.0.0.1:4196';
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-precheck-test-'));
  const database = join(directory, 'demo.sqlite');
  const trip = '/api/trips/TRIP-001';
  let stop;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_DATABASE: database });
    const login = await fetch(origin + '/api/auth/demo', { method: 'POST', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'chen-yu' }) });
    const cookie = login.headers.get('set-cookie').split(';', 1)[0];
    const uploaded = await fetch(origin + trip + '/attachments', { method: 'POST',
      headers: { cookie, origin, 'idempotency-key': 'eight-receipts' }, body: receiptsForm(eightReceipts()) });
    assert.equal(uploaded.status, 201);
    assert.equal((await uploaded.json()).items.length, 8);
    const check = async () => (await fetch(origin + trip + '/receipt-precheck', { headers: { cookie } })).json();
    const patch = (expectedVersion, change, key) => fetch(origin + trip + '/evidence-links', { method: 'PATCH',
      headers: { cookie, origin, 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ expectedVersion, change }) });
    let view = await check();
    const flight = view.events.find(({ category }) => category === 'flight');
    const hotel = view.events.find(({ category }) => category === 'hotel');
    const taxi = view.events.find(({ category }) => category === 'taxi');
    assert.deepEqual(flight.missing, ['flight_itinerary']);
    assert.equal(hotel.evidence.length, 3);
    assert.equal(view.policy.find(({ eventId }) => eventId === hotel.id).capFen, 100000);
    assert.equal(view.policy.find(({ eventId }) => eventId === hotel.id).sources[0].versionId, 'hotel-v3');
    assert.ok(view.warnings.some(({ code }) => code === 'change_approval_missing'));
    assert.deepEqual(view.unlinked.map(({ amountFen, reason }) => [amountFen, reason]), [[12800, 'orphan']]);
    assert.equal(view.totalFen, 0);
    assert.equal((await patch(view.version, { kind: 'confirm', eventId: flight.id }, 'flight')).status, 422);
    const original = view.version;
    view = await (await patch(view.version, { kind: 'confirm', eventId: hotel.id }, 'hotel')).json();
    assert.equal(view.totalFen, 90000);
    assert.equal((await patch(original, { kind: 'confirm', eventId: taxi.id }, 'stale')).status, 409);
    view = await (await patch(view.version, { kind: 'confirm', eventId: taxi.id }, 'taxi')).json();
    assert.equal(view.totalFen, 96000);
    const orphan = view.unlinked[0].attachmentId;
    const excluded = await patch(view.version, { kind: 'link', attachmentId: orphan, eventId: null }, 'exclude');
    assert.equal(excluded.status, 200);
    assert.equal((await check()).unlinked[0].reason, 'excluded');
    const rewritten = await patch((await check()).version, { kind: 'fields', attachmentId: taxi.id,
      fields: { kind: 'taxi_receipt', serviceDate: '2026-12-02', amountFen: 6100, documentRef: 'TX-1' } }, 'review-taxi');
    assert.equal(rewritten.status, 200);
    const adjusted = await check();
    assert.equal(adjusted.totalFen, 90000);
    assert.equal(adjusted.events.find(({ id }) => id === taxi.id).amountFen, 6100);
    assert.equal(adjusted.attachments.find(({ id }) => id === taxi.id).fact.amountFen, 6000);
    using db = new DatabaseSync(database, { readOnly: true });
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM demo_receipt_decisions').get().count, 4);
    const otherCategories = [
      ['rail', 'rail ticket', '120', 'Class: second'],
      ['meal-lunch', 'meal receipt', '45', 'Subtype: meal'],
      ['meal-dinner', 'meal receipt', '55', 'Subtype: meal'],
      ['entertainment', 'meal receipt', '200', 'Subtype: entertainment'],
    ].map(([id, kind, amount, subtype]) => ({ name: `${id}.txt`, mimeType: 'text/plain',
      buffer: Buffer.from(receiptText(kind, amount, '2026-12-02', `Document ref: ${id}\n${subtype}`)) }));
    const extras = await fetch(origin + trip + '/attachments', { method: 'POST',
      headers: { cookie, origin, 'idempotency-key': 'additional-categories' }, body: receiptsForm(otherCategories) });
    assert.equal(extras.status, 201);
    const all = await check();
    assert.equal(new Set(all.events.map(({ category }) => category)).size, 5);
    const versions = new Set(all.policy.flatMap(({ sources }) => sources.map(({ versionId }) => versionId)));
    assert.deepEqual(versions, new Set(['flight-v1', 'hotel-v3', 'taxi-v1', 'rail-v1', 'meal-v1', 'entertainment-v1']));
    assert.deepEqual(all.warnings.filter(({ code }) => code === 'receipt_cap_exceeded').map(({ amountFen }) => amountFen), [2000]);
    assert.ok(all.warnings.some(({ code }) => code === 'entertainment_approval_required'));
  } finally {
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
