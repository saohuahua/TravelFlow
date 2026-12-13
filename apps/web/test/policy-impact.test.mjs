import assert from 'node:assert/strict';
import { test } from 'node:test';
import { policyHash } from '../../../packages/ai-core/src/policy/rules.ts';
import { replayPolicy, proposeStructuredLodgingPatch } from '../../../packages/ai-core/src/policy/sandbox.ts';
import { seedPolicies } from '../server/lib/policy-seed.ts';
import { frozenLodgingStays } from '../server/lib/sandbox-fixture.ts';

// D8: synthetic inputs only. No business endpoint or published policy.
const { version, rules } = seedPolicies.find(p => p.version.versionId === 'hotel-v3');
const baseline = { version, rules, sourceHash: policyHash(version) };
function optionsFor(stays, caps) {
  if (!stays.length) return 'no_samples';
  const candidates = [];
  for (const newCapFen of new Set(caps)) {
    const patch = proposeStructuredLodgingPatch(baseline,{cityTier:1,levels:['P5','P6'],newCapFen});
    if (patch.status !== 'ok') continue;
    const { metrics, rows } = replayPolicy(baseline,patch.patch,stays,{tenantId:'lanxu',departmentId:'solutions'});
    if (!metrics.oldTotalFen) return 'zero_baseline';
    if (BigInt(metrics.newTotalFen)*100n > BigInt(metrics.oldTotalFen)*103n) continue;
    const recovered = rows.filter(r => r.oldExceeded && !r.newExceeded).map(r => r.sampleId);
    candidates.push({newCapFen, recovered, deltaFen:metrics.deltaFen});
  }
  return candidates.sort((a,b) => b.recovered.length-a.recovered.length || a.deltaFen-b.deltaFen || a.newCapFen-b.newCapFen);
}

test('D8 synthetic cap options use a fixed cohort and exact 3% boundary', () => {
  const one = frozenLodgingStays.at(-1);
  const raised = proposeStructuredLodgingPatch(baseline,{cityTier:1,levels:['P5','P6'],newCapFen:55000});
  const result = replayPolicy(baseline,raised.patch,[one],{tenantId:'lanxu',departmentId:'solutions'});
  assert.equal(result.metrics.deltaFen,2000);
  assert.equal(result.metrics.oldExceeded,1);
  assert.equal(result.metrics.newExceeded,0);
  const unaffected = replayPolicy(baseline,raised.patch,[{...one,cityTier:2}],{tenantId:'lanxu',departmentId:'solutions'});
  assert.equal(unaffected.metrics.deltaFen,0);
  assert.equal(optionsFor([], [55000]),'no_samples');
  assert.equal(optionsFor([{...one,actualFen:0}],[55000]),'zero_baseline');
  assert.deepEqual(optionsFor([one],[51501,55000]),[]);
  assert.equal(optionsFor([one],[51500])[0].deltaFen,1500);
  const [best] = optionsFor(frozenLodgingStays,[51000,55000,52000]);
  assert.equal(best.newCapFen,52000);
  assert.equal(best.deltaFen,10000);
  assert.equal(best.recovered.length,5);
  const own = frozenLodgingStays.map((stay,i) => ({...stay,owner:i % 2,trip:'sample-'+i}));
  const month = own.filter(r => r.owner === 0 && r.serviceDate.startsWith('2026-12') && r.actualFen > 50000);
  assert.deepEqual(month.map(r => r.trip),['sample-16','sample-18']);
});
