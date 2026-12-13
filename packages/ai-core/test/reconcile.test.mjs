import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReconciliation, variance } from '../src/receipt/reconcile.ts';

test('frozen approval chain and confirmed events only', () => {
  assert.equal(variance(null,[90000]), null);
  assert.equal(variance(346000,[null]), null);
  const original = { transportFen:120000, hotelFen:90000, incidentalsFen:40000 };
  const b = { transportFen:155000, hotelFen:146000, incidentalsFen:45000, tripVersion:1,
    baselineFen:250000, totalFen:346000, calculationId:'B', scenario:'B' };
  const events = [155000,166000,51000].map((amountFen,i) => ({ id:String(i), category:['flight','hotel','taxi'][i],
    amountFen, eligibleFen:amountFen, status:'confirmed', conflicts:[], evidence:[{attachmentId:'a'},{attachmentId:'b'}] }));
  const ledger = {events,unlinked:[],tripVersion:2};
  const result = buildReconciliation(ledger,original,[b]);
  assert.equal(result.actualFen,372000);
  assert.equal(result.deltaFen,26000);
  assert.equal(result.changeFen,96000);
  assert.equal(buildReconciliation(ledger,original,[b,b]).approvedFen,null);
  const next = {...b, tripVersion:2, baselineFen:346000, totalFen:350000, hotelFen:150000};
  assert.equal(buildReconciliation({...ledger,tripVersion:3},original,[next]).approvedFen,null);
  assert.equal(buildReconciliation({...ledger,tripVersion:3},original,[next,b]).approvedFen,350000);
  events[0].status='blocked';
  assert.equal(buildReconciliation(ledger,original,[b]).deltaFen,null);
});