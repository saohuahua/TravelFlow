import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maxNightFen, explore, fixtureOffers, rankTrips } from '../src/trip/optimize.ts';

const limits = { budgetFen: 300000, sameHotel: true, latest: '22:00', allowChange: true,
  acceptLate: true, priority: 'cost', buffer: 60, meetingEnd: '17:00' };
test('reverse budget floors cents and preserves unknowns', () => {
  assert.equal(maxNightFen(300001,250000,40000,2),5000);
  assert.equal(maxNightFen(280000,250000,40000,2),null);
  assert.equal(maxNightFen(300000,250000,40000,0),null);
});
test('strict constraints, single and combined changes, absolute ordering and stale offers', () => {
  const result = explore(limits);
  assert.deepEqual(result.frontier, []);
  assert.deepEqual(result.alternatives.map(a => [a.condition,a.gapFen,a.savingFen]),
    [['hotel',46000,34000], ['arrival',9500,70500]]);
  assert.deepEqual(result.rows.map(r=>r.totalFen), [292500,309500,346000,380000]);
  assert.deepEqual(result.rows.map(r=>r.gapFen), [0,9500,46000,80000]);
  assert.deepEqual(result.rows[0].relax.sort(), ['arrival','hotel']);
  const open = { ...limits, latest:'23:40', sameHotel:false };
  assert.deepEqual(explore(open).frontier, ['evening-B']);
  const relaxed = { ...open, budgetFen: 400000 };
  assert.deepEqual(explore({ ...relaxed, priority: 'changes' }).frontier, ['evening-A','evening-B']);
  assert.deepEqual(explore({ ...relaxed, priority: 'arrival' }).frontier, ['evening-B','evening-A']);
  assert.deepEqual(explore({ ...relaxed, allowChange: false }).frontier, []);
  assert.deepEqual(explore({ ...relaxed, meetingEnd: undefined }).frontier, []);
  const offers = fixtureOffers();
  assert.deepEqual(explore(open, offers.reverse()).frontier, ['evening-B']);
  offers.forEach(o => { o.expiresAt = 0; });
  assert.deepEqual(explore(open, offers).frontier, []);
  assert.equal(explore({...open, buffer: 360}).frontier.length,0);
  assert.deepEqual(rankTrips([], 1200, true), []);
});
