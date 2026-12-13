import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSupplements } from '../src/receipt/supplements.ts';

test('same amount and explicit link cannot substitute a different order', () => {
  const kind = 'flight_itinerary';
  const event = {id:'air', category:'flight', missing:[kind], evidence:[], conflicts:[]};
  const anchor = {id:'air',status:'ready',fact:{orderRef:'AIR-1',amountFen:120000}};
  const prior = {events:[event],attachments:[anchor]};
  const item = {id:'proof',status:'ready',fact:{kind,confidence:'high',orderRef:'AIR-2',amountFen:120000}};
  const current = {events:[{...event,missing:[],status:'confirmed',evidence:[{kind,attachmentId:item.id}]}],attachments:[anchor,item]};
  const state = () => checkSupplements([kind],prior,current)[0].state;
  assert.equal(state(),'missing');
  item.fact.orderRef='AIR-1';
  assert.equal(state(),'matched');
  item.fact.confidence='low';
  assert.equal(state(),'ambiguous');
  item.status='processing';
  assert.equal(state(),'processing');
  prior.events.push({...event,id:'other'});
  assert.equal(state(),'ambiguous');
});