import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildReceiptLedger } from '../src/receipt/ledger.ts';

const make = (id, kind, amountFen, extra = {}) => ({
  id, name: `${id}.txt`, mime: 'text/plain', size: 20, attempt: 1, status: 'ready',
  fact: { kind, amountFen, serviceDate: '2026-12-02', confidence: 'high', issues: [], locations: {}, ...extra },
});
const attachments = [
  make('air', 'flight_order', 120000, { orderRef: 'AIR-1' }),
  make('air-pay', 'payment', 120000, { orderRef: 'AIR-1', paymentRef: 'PAY-1' }),
  make('air-change', 'flight_change', 35000, { orderRef: 'AIR-1', documentRef: 'EX-88' }),
  make('hotel', 'hotel_order', 90000, { orderRef: 'ROOM-1' }),
  make('hotel-invoice', 'hotel_invoice', 90000, { orderRef: 'ROOM-1', documentRef: 'INV-1' }),
  make('hotel-pay', 'payment', 90000, { orderRef: 'ROOM-1', paymentRef: 'PAY-2' }),
  make('taxi', 'taxi_receipt', 6000, { documentRef: 'TX-1' }),
  make('orphan', 'unknown', 12800, { documentRef: 'UNK-1' }),
];

test('eight receipts produce three events without claiming the incomplete flight or the ¥128 orphan', () => {
  const before = buildReceiptLedger(attachments, [], {});
  const air = before.events.find(({ id }) => id === 'air');
  assert.deepEqual(air.missing, ['flight_itinerary']);
  assert.deepEqual(air.evidence.map(({ attachmentId }) => attachmentId), ['air', 'air-pay', 'air-change']);
  assert.equal(air.amountFen, 155000);
  assert.equal(air.eligibleFen, 0);
  const hotel = before.events.find(({ id }) => id === 'hotel');
  const taxi = before.events.find(({ id }) => id === 'taxi');
  const confirmed = buildReceiptLedger(attachments, [], { hotel: hotel.fingerprint, taxi: taxi.fingerprint });
  assert.equal(confirmed.totalFen, 96000);
  assert.deepEqual(confirmed.unlinked.map(({ attachmentId, amountFen }) => [attachmentId, amountFen]), [['orphan', 12800]]);
  const revised = buildReceiptLedger([...attachments, make('itinerary', 'flight_itinerary', 120000, { orderRef: 'AIR-1', documentRef: 'AIR-T1' })],
    [], { air: air.fingerprint, hotel: hotel.fingerprint, taxi: taxi.fingerprint });
  assert.deepEqual(revised.events.find(({ id }) => id === 'air').missing, []);
  assert.equal(revised.totalFen, 96000);
});

test('duplicate and mismatched evidence cannot create a second payment; corrections preserve review', () => {
  const input = [...attachments, make('copy-taxi', 'taxi_receipt', 6000, { documentRef: 'TX-1' }),
    make('taxi-extra', 'taxi_receipt', 6200, { documentRef: 'TX-2' }),
    make('wrong', 'hotel_invoice', 92000, { orderRef: 'ROOM-1' })];
  const before = buildReceiptLedger(input, [], {});
  assert.equal(before.events.filter(({ category }) => category === 'taxi').length, 2);
  assert.ok(before.events.find(({ id }) => id === 'taxi').conflicts.includes('duplicate_document'));
  assert.ok(before.events.find(({ id }) => id === 'hotel').conflicts.includes('amount_mismatch'));
  const corrected = buildReceiptLedger(input, [{ attachmentId: 'wrong', eventId: null }], {});
  assert.ok(!corrected.events.find(({ id }) => id === 'hotel').conflicts.includes('amount_mismatch'));
  assert.ok(corrected.unlinked.some(({ attachmentId, reason }) => attachmentId === 'wrong' && reason === 'excluded'));
});
