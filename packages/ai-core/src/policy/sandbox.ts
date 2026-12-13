import { SandboxPatchSchema, type SandboxDiff, type SandboxPatch, type SandboxResult, type SandboxStructuredPatch } from '@travelflow/shared/sandbox';
import type { PolicyRule } from '@travelflow/shared/protocol';
import { decideStay, policyHash, type PolicyScope, type ScopedVersion } from './rules.ts';

export type FrozenStay = {
  sampleId: string;
  serviceDate: string;
  checkOut: string;
  level: string;
  cityTier: number;
  actualFen: number;
  cityName?: string;
  departmentId?: string;
  note?: string;
};
export type SandboxBaseline = { version: ScopedVersion; rules: PolicyRule[]; sourceHash: string };
type LodgingCap = PolicyRule & { effect: { kind: 'capFen'; amountFen: number } };
function lodgingCap(rule?: PolicyRule): rule is LodgingCap {
  return rule?.category === 'hotel' && rule.slot === 'hotel.cap' && rule.unit === 'night' && rule.effect.kind === 'capFen';
}

function capTarget(rule: PolicyRule) {
  const levels = rule.conditions.find((item) => item.field === 'level' && item.op === 'in');
  const tier = rule.conditions.find((item) => item.field === 'cityTier' && item.op === 'eq');
  return { levels: levels?.op === 'in' ? levels.values.map(String) : [], tier: tier?.op === 'eq' ? Number(tier.value) : 0, ruleId: rule.id };
}
const patchPath = (ruleId: string) => '/rules/' + ruleId + '/effect/amountFen';
export function checkSandboxPatch(baseline: SandboxBaseline, patch: SandboxPatch) {
  const parsed = SandboxPatchSchema.safeParse(patch);
  if (!parsed.success) return null;
  const rule = baseline.rules.find((item) => patch.path === patchPath(item.id));
  if (!lodgingCap(rule) || rule.versionId !== baseline.version.versionId || patch.value === rule.effect.amountFen) return null;
  return { rule, target: capTarget(rule) };
}

export function proposeLodgingPatch(baseline: SandboxBaseline, input: string) {
  const normalized = input.normalize('NFKC').replace(/[–—~至](?=\s*P\d)/gi, '-').trim();
  const pattern = /^(?:请\s*)?(?:把|将)?\s*(?:深圳\s*)?(?:(一|二)线(?:城市)?\s*)?(P\d+)\s*-\s*(P\d+)\s*(?:(一|二)线(?:城市)?\s*)?的?\s*住宿(?:每晚)?限额\s*(?:从\s*(\d{1,5}(?:\.\d{1,2})?)\s*元\s*)?(降低到|提高到|下调到|上调到|改为|设为|调整为|降到|升到)\s*(\d{1,5}(?:\.\d{1,2})?)\s*元(?:\s*\/\s*晚|每晚)?[。！!]?$/i;
  const match = pattern.exec(normalized);
  if (!match) return { status: 'invalid' } as const;
  const [, beforeTier, start, end, afterTier, from, verb, to] = match;
  const tier = beforeTier ?? afterTier;
  if (!tier || (beforeTier && afterTier) || (normalized.includes('深圳') && tier !== '一')) return { status: 'invalid' } as const;
  const expectedTier = tier === '一' ? 1 : 2;
  const candidates = baseline.rules.filter((rule) => {
    const { levels, tier: ruleTier } = capTarget(rule);
    return lodgingCap(rule) && ruleTier === expectedTier
      && levels.join('/') === [start?.toUpperCase(), end?.toUpperCase()].join('/');
  });
  const rule = candidates[0];
  if (candidates.length !== 1 || !lodgingCap(rule)) return { status: 'invalid' } as const;
  if (from && Math.round(Number(from) * 100) !== rule.effect.amountFen) return { status: 'stale' } as const;
  const amount = Math.round(Number(to) * 100);
  const direction = /^(降|下)/.test(verb ?? '') ? -1 : /^(升|提|上)/.test(verb ?? '') ? 1 : 0;
  if (direction && Math.sign(amount - rule.effect.amountFen) !== direction) return { status: 'invalid' } as const;
  const patch = SandboxPatchSchema.safeParse({ op: 'replace', path: patchPath(rule.id), value: amount });
  if (!patch.success || !checkSandboxPatch(baseline, patch.data)) return { status: 'invalid' } as const;
  return { status: 'ok', patch: patch.data } as const;
}

export function proposeStructuredLodgingPatch(baseline: SandboxBaseline, structured: SandboxStructuredPatch) {
  const normalizedLevels = structured.levels.map((item) => item.trim().toUpperCase()).filter(Boolean);
  const candidates = baseline.rules.filter((rule) => {
    const { levels, tier } = capTarget(rule);
    return lodgingCap(rule) && tier === structured.cityTier && levels.join('/') === normalizedLevels.join('/');
  });
  const rule = candidates[0];
  if (candidates.length !== 1 || !lodgingCap(rule)) return { status: 'invalid' } as const;
  const patch = SandboxPatchSchema.safeParse({ op: 'replace', path: patchPath(rule.id), value: structured.newCapFen });
  if (!patch.success || !checkSandboxPatch(baseline, patch.data)) return { status: 'invalid' } as const;
  return { status: 'ok', patch: patch.data } as const;
}

export function replayPolicy(baseline: SandboxBaseline, patch: SandboxPatch, samples: readonly FrozenStay[], scope: PolicyScope): SandboxResult {
  const change = checkSandboxPatch(baseline, patch);
  if (!change || !samples.length) throw new Error('Invalid frozen replay input');
  const v4 = 'hotel-v4-draft-' + policyHash({ baseline, patch }).slice(0, 12);
  const candidate = { ...baseline.version, versionId: v4, versionLabel: 'V4' };
  const rules = baseline.rules.map((rule) => ({
    ...rule, versionId: v4, anchorId: rule.anchorId.replace(baseline.version.versionId, v4),
    effect: rule.id === change.rule.id ? { kind: 'capFen' as const, amountFen: patch.value } : rule.effect,
  }));
  const rows = samples.map((sample): SandboxDiff => {
    const context = { category: 'hotel' as const, serviceDate: sample.serviceDate, level: sample.level,
      cityTier: sample.cityTier, departmentId: sample.departmentId ?? scope.departmentId };
    const old = decideStay([baseline.version], baseline.rules, scope, context, sample.serviceDate, sample.checkOut, sample.actualFen).nights[0];
    const next = decideStay([candidate], rules, scope, context, sample.serviceDate, sample.checkOut, sample.actualFen).nights[0];
    const oldRule = old?.decision.kind === 'matched' ? old.decision.rules.find(lodgingCap) : undefined;
    const nextRule = next?.decision.kind === 'matched' ? next.decision.rules.find(lodgingCap) : undefined;
    if (!oldRule || !nextRule || old?.capFen == null || next?.capFen == null
      || old.reimbursableFen == null || next.reimbursableFen == null) throw new Error('Sandbox policy has no unambiguous cap');
    return { sampleId: sample.sampleId, serviceDate: sample.serviceDate, level: sample.level, actualFen: sample.actualFen,
      oldCapFen: old.capFen, newCapFen: next.capFen, oldPayableFen: old.reimbursableFen, newPayableFen: next.reimbursableFen,
      oldExceeded: sample.actualFen > old.capFen, newExceeded: sample.actualFen > next.capFen,
      deltaFen: next.reimbursableFen - old.reimbursableFen,
      oldAnchor: { versionId: oldRule.versionId, anchorId: oldRule.anchorId },
      newAnchor: { versionId: nextRule.versionId, anchorId: nextRule.anchorId },
      ...(sample.cityTier ? { cityTier: sample.cityTier } : {}),
      ...(sample.cityName ? { cityName: sample.cityName } : {}),
      ...(sample.departmentId ? { departmentId: sample.departmentId } : {}),
      ...(sample.note ? { note: sample.note } : {}) };
  });
  const oldExceeded = rows.filter((row) => row.oldExceeded).length;
  const newExceeded = rows.filter((row) => row.newExceeded).length;
  const oldTotalFen = rows.reduce((sum, row) => sum + row.oldPayableFen, 0);
  const newTotalFen = rows.reduce((sum, row) => sum + row.newPayableFen, 0);
  return { rows, metrics: { samples: rows.length, newlyExceeded: rows.filter((row) => !row.oldExceeded && row.newExceeded).length,
    oldExceeded, newExceeded, oldRate: oldExceeded / rows.length, newRate: newExceeded / rows.length, oldTotalFen, newTotalFen,
    deltaFen: newTotalFen - oldTotalFen, modelCalls: 0 } };
}
