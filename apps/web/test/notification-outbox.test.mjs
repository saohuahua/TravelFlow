import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { fakeOutbox } from './notification-fixture.mjs';
import { calendarPreview } from '../server/lib/calendar-change.ts';

test('D6 isolated delivery survives rollback, duplicate commands, expired leases and unknown sends', t => {
  const root = mkdtempSync(join(tmpdir(),'travelflow-fake-'));
  const file = join(root,'delivery.sqlite');
  let db = new DatabaseSync(file);
  t.after(() => {
    if (db.isOpen) db.close();
    rmSync(root,{recursive:true,force:true});
  });
  let queue = fakeOutbox(db);
  const event = {tenant:'a',eventId:'ok-1',recipient:'employee',channel:'fake',version:1,template:'approved'};
  db.exec('BEGIN');
  queue.enqueue(event);
  db.exec('ROLLBACK');
  assert.equal(queue.take(0),undefined);
  queue.enqueue(event);
  queue.enqueue(event);
  const accepted = new Map();
  function fakeReceiver(job) {
    if (!accepted.has(job.key)) accepted.set(job.key,'fake-' + job.key);
    return accepted.get(job.key);
  }
  const first = queue.take(0);
  const acknowledgement = fakeReceiver(first);
  assert.equal(queue.take(1),undefined);
  db.close();
  db = new DatabaseSync(file);
  queue = fakeOutbox(db);
  const afterCrash = queue.take(31);
  assert.equal(afterCrash.key,first.key);
  assert.equal(fakeReceiver(afterCrash),acknowledgement);
  assert.equal(accepted.size,1);
  assert.equal(queue.finish(first,32,'delivered'),false);
  assert.equal(queue.finish(afterCrash,32,'limited'),true);
  assert.equal(queue.take(33),undefined);
  const retry = queue.take(60);
  assert.equal(retry.attempt,3);
  assert.equal(queue.finish(retry,61,'unknown'),true);
  assert.equal(queue.status(first.key),'review');
  queue.enqueue({...event,eventId:'ok-2'});
  const revoked = queue.take(70);
  queue.finish(revoked,71,'revoked');
  assert.equal(queue.status(revoked.key),'stopped');
  queue.enqueue({...event,tenant:'b'});
  const delivered = queue.take(80);
  queue.finish(delivered,81,'delivered');
  assert.equal(queue.status(delivered.key),'delivered');
  queue.enqueue({...event,eventId:'ambiguous'});
  const ambiguous = queue.take(90,false);
  assert.equal(queue.take(130,false),undefined);
  assert.equal(queue.status(ambiguous.key),'review');
  assert.equal(queue.take(1000),undefined);
});

test('D6 signed calendar fixtures only produce review suggestions for explicitly linked trips', () => {
  const grant = {tenant:'a',secret:'synthetic',expires:100,eventId:'event',tripId:'TRIP-001'};
  const trip = Object.freeze({id:'TRIP-001',tenant:'a',meetingEnd:'2026-12-04T17:00:00+08:00',
    departure:'2026-12-04T20:00:00+08:00',transferMinutes:60,bufferMinutes:60});
  const preview = calendarPreview(grant,trip);
  const submit = (version,changes={},now=1) => {
    const raw = JSON.stringify({tenant:'a',eventId:'event',version,end:'2026-12-04T19:00:00+08:00',...changes});
    return preview.receive(raw,createHmac('sha256',grant.secret).update(raw).digest('hex'),now);
  };
  assert.equal(preview.receive('{}','invalid',1),'invalid');
  assert.equal(submit(1,{tenant:'b'}),'invalid');
  assert.equal(submit(1,{end:'2026-12-04T09:00:00Z'}),'unchanged');
  assert.equal(submit(3),'conflict');
  assert.equal(submit(2),'ignored');
  assert.equal(submit(3),'ignored');
  assert.equal(preview.pending().shortMinutes,60);
  preview.dismiss();
  assert.equal(submit(3),'ignored');
  assert.equal(preview.pending(),null);
  assert.equal(submit(4),'conflict');
  assert.equal(submit(5,{cancelled:true}),'cancelled');
  assert.equal(preview.pending(),null);
  assert.equal(submit(6,{},100),'inactive');
  grant.tripId = undefined;
  assert.equal(submit(6),'needs_link');
  grant.revoked = true;
  assert.equal(submit(7),'inactive');
});
