import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPolicySnapshot, decidePolicy, decideStay } from '../src/policy/rules.ts';

const v2 = { tenantId: 'lanxu', familyId: 'hotel', versionId: 'hotel-v2', title: '住宿差旅标准', versionLabel: 'V2',
  departmentId: null, publishedAt: '2025-01-01T00:00:00Z', effectiveFrom: '2025-01-01', effectiveTo: '2026-01-01' };
const v3 = { ...v2, versionId: 'hotel-v3', versionLabel: 'V3', effectiveFrom: '2026-01-01', effectiveTo: null };
const team = { ...v3, versionId: 'hotel-team', departmentId: 'solutions' };

function rule(versionId, amountFen, priority = 10, extra = []) {
  return { id: `${versionId}:${priority}:${amountFen}`, versionId, anchorId: `${versionId}:sec-4.2:p5-tier1`,
    slot: 'hotel.cap', priority, category: 'hotel', unit: 'night', conditions: [
      { field: 'cityTier', op: 'eq', value: 1 }, { field: 'level', op: 'in', values: ['P5', 'P6'] }, ...extra,
    ], effect: { kind: 'capFen', amountFen } };
}

const scope = { tenantId: 'lanxu', departmentId: 'sales' };
const input = { category: 'hotel', serviceDate: '2026-01-01', cityTier: 1, level: 'P5', departmentId: scope.departmentId };
const rules = [rule('hotel-v2', 48_000), rule('hotel-v3', 50_000)];

test('policy selection uses the service day and links to the actual version anchor', () => {
  const previous = decidePolicy([v2, v3], rules, scope, { ...input, serviceDate: '2025-12-31' });
  const current = decidePolicy([v2, v3], rules, scope, input);
  assert.equal(previous.rules[0].effect.amountFen, 48_000);
  assert.equal(current.rules[0].effect.amountFen, 50_000);
  assert.equal(current.rules[0].anchorId, 'hotel-v3:sec-4.2:p5-tier1');
  const stay = decideStay([v2, v3], rules, scope, input, '2025-12-31', '2026-01-02', 52_000);
  assert.deepEqual(stay.nights.map(({ date, capFen, reimbursableFen }) => [date, capFen, reimbursableFen]),
    [['2025-12-31', 48_000, 48_000], ['2026-01-01', 50_000, 50_000]]);
  assert.equal(stay.totalFen, 98_000);
});

test('restricted versions are invisible, and conflicted priorities never return a cap', () => {
  const candidates = [...rules, rule(team.versionId, 60_000, 20, [{ field: 'departmentId', op: 'eq', value: 'solutions' }])];
  const authorized = { ...scope, departmentId: 'solutions' };
  const documents = [v2, v3, team];
  assert.equal(decidePolicy(documents, candidates, scope, input).rules[0].effect.amountFen, 50_000);
  assert.equal(decidePolicy(documents, candidates, authorized, { ...input, departmentId: 'solutions' }).rules[0].effect.amountFen, 60_000);
  assert.equal(decidePolicy(documents, candidates, { ...scope, tenantId: 'other' }, input).kind, 'unsupported');
  const conflict = decidePolicy(documents, [...candidates, rule('hotel-v3', 45_000)], scope, input);
  assert.equal(conflict.kind, 'conflicted');
  assert.equal('rules' in conflict, false);
  const missing = decidePolicy(documents, candidates, scope, { ...input, cityTier: undefined });
  assert.deepEqual(missing, { kind: 'needs_information', missing: ['cityTier'] });
  assert.equal(decidePolicy(documents, candidates, scope, { ...input, serviceDate: '2024-12-31' }).kind, 'unsupported');
});

test('snapshot identity is stable across ordering and changes when indexed content changes', () => {
  const manifests = [{ versionId: 'hotel-v2', contentHash: 'a' }, { versionId: 'hotel-v3', contentHash: 'b' }];
  const first = buildPolicySnapshot(manifests, rules, 'mock-v1');
  assert.deepEqual(first, buildPolicySnapshot(manifests.toReversed(), rules.toReversed(), 'mock-v1'));
  assert.notEqual(first.id, buildPolicySnapshot(manifests, rules, 'mock-v2').id);
  assert.notEqual(first.id, buildPolicySnapshot([{ ...manifests[0], contentHash: 'c' }, manifests[1]], rules, 'mock-v1').id);
});
