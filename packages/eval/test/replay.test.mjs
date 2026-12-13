import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayStep, replayCandidate } from '../src/replay.ts';

test('isolated replay verifies input and rule version, replacing a quote cannot mutate the original', () => {
  const candidate = replayCandidate();
  for (const key of ['inputHash','fixtureId','ruleVersion'])
    assert.equal(replayStep({...candidate,[key]:'bad'}).reproducible,false);
  assert.equal(replayStep({...candidate,allowedEffects:['approve']}).reproducible,false);
  const base = replayStep(candidate);
  assert.equal(base.deltaFen,0);
  assert.equal(base.evidenceChanged,false);
  const changed = replayStep(candidate,30000);
  assert.equal(changed.deltaFen,4000);
  assert.notEqual(changed.inputHash,base.inputHash);
  assert.deepEqual(changed.effects,[]);
  assert.deepEqual(replayStep(candidate),base);
});
