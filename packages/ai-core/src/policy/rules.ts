import { createHash } from 'node:crypto';
import type { PolicySnapshot, PolicyVersion } from '@travelflow/shared/policy';
import type { PolicyRule } from '@travelflow/shared/protocol';

export interface PolicyScope { tenantId: string; departmentId: string }
export type ScopedVersion = PolicyVersion & { tenantId: string; departmentId: string | null };
export interface RuleContext {
  category: PolicyRule['category'];
  serviceDate: string;
  departmentId: string;
  subcategory?: string;
  level?: string;
  cityTier?: number;
  exceptionCode?: string;
}

export type Decision =
  | { kind: 'matched'; rules: PolicyRule[] }
  | { kind: 'needs_information'; missing: (keyof RuleContext)[] }
  | { kind: 'conflicted'; competing: PolicyRule[] }
  | { kind: 'unsupported' };

export function visibleVersion(version: ScopedVersion, scope: PolicyScope) {
  return version.tenantId === scope.tenantId && (version.departmentId === null || version.departmentId === scope.departmentId);
}

export function applicableVersion(version: ScopedVersion, scope: PolicyScope, date: string) {
  return visibleVersion(version, scope) && version.effectiveFrom <= date && (version.effectiveTo === null || date < version.effectiveTo);
}

function checkConditions(rule: PolicyRule, context: RuleContext) {
  const missing = new Set<keyof RuleContext>();
  for (const condition of rule.conditions) {
    const value = context[condition.field];
    if (value === undefined) { missing.add(condition.field); continue; }
    switch (condition.op) {
      case 'eq': if (value !== condition.value) return null; break;
      case 'in': if (!condition.values.some((option) => option === value)) return null; break;
      case 'dateRange': {
        if (context.serviceDate < condition.from || (condition.to && context.serviceDate >= condition.to)) return null;
        break;
      }
    }
  }
  return { rule, missing };
}

export function decidePolicy(versions: readonly ScopedVersion[], rules: readonly PolicyRule[], scope: PolicyScope, context: RuleContext): Decision {
  const eligible = new Set(versions.filter((version) => applicableVersion(version, scope, context.serviceDate)).map(({ versionId }) => versionId));
  const slots = new Map<string, { rule: PolicyRule; missing: Set<keyof RuleContext> }[]>();
  for (const rule of rules) {
    if (rule.category !== context.category || !eligible.has(rule.versionId)) continue;
    const matching = checkConditions(rule, context);
    if (!matching) continue;
    const slot = slots.get(rule.slot) ?? [];
    slot.push(matching);
    slots.set(rule.slot, slot);
  }

  const selected: PolicyRule[] = [];
  const unresolved = new Set<keyof RuleContext>();
  for (const slot of slots.values()) {
    const priority = Math.max(...slot.map(({ rule }) => rule.priority));
    const winners = slot.filter(({ rule }) => rule.priority === priority);
    const missing = winners.flatMap(({ missing }) => [...missing]);
    if (missing.length) { for (const field of missing) unresolved.add(field); continue; }
    const effects = new Set(winners.map(({ rule }) => canonical([rule.unit, rule.effect])));
    if (effects.size > 1) return { kind: 'conflicted', competing: winners.map(({ rule }) => rule) };
    const winner = winners.map(({ rule }) => rule).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (winner) selected.push(winner);
  }
  if (unresolved.size) return { kind: 'needs_information', missing: [...unresolved].sort() };
  if (!selected.length) return { kind: 'unsupported' };
  return { kind: 'matched', rules: selected.sort((a, b) => a.slot.localeCompare(b.slot)) };
}

function isoDay(value: string) {
  const day = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value ? day : NaN;
}

export function decideStay(versions: readonly ScopedVersion[], rules: readonly PolicyRule[], scope: PolicyScope,
  context: RuleContext, checkIn: string, checkOut: string, amountPerNightFen?: number) {
  const dayMs = 86_400_000;
  const start = isoDay(checkIn);
  const end = isoDay(checkOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > dayMs * 366 || (amountPerNightFen !== undefined
    && (!Number.isSafeInteger(amountPerNightFen) || amountPerNightFen < 0 || amountPerNightFen > Math.floor(Number.MAX_SAFE_INTEGER / 366)))) {
    throw new RangeError('Invalid stay dates or amount');
  }
  const nights = [];
  for (let day = start; day < end; day += dayMs) {
    const date = new Date(day).toISOString().slice(0, 10);
    const decision = decidePolicy(versions, rules, scope, { ...context, category: 'hotel', serviceDate: date });
    const cap = decision.kind === 'matched' ? decision.rules.find((rule) => rule.slot === 'hotel.cap' && rule.unit === 'night') : undefined;
    const capFen = cap?.effect.kind === 'capFen' ? cap.effect.amountFen : null;
    const reimbursableFen = capFen === null || amountPerNightFen === undefined ? null : Math.min(amountPerNightFen, capFen);
    nights.push({ date, decision, capFen, reimbursableFen });
  }
  return { nights, totalFen: nights.every(({ reimbursableFen }) => reimbursableFen !== null)
    ? nights.reduce((sum, night) => sum + (night.reimbursableFen ?? 0), 0) : null };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}

export function policyHash(value: unknown) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function buildPolicySnapshot(documents: readonly { versionId: string; contentHash: string }[],
  rules: readonly PolicyRule[], indexRevision: string): PolicySnapshot {
  const ordered = documents.toSorted((a, b) => a.versionId.localeCompare(b.versionId));
  const ruleSetId = policyHash(rules.toSorted((a, b) => a.id.localeCompare(b.id)));
  const contentHash = policyHash({ documents: ordered, ruleSetId, indexRevision });
  return { id: contentHash, docVersionIds: ordered.map(({ versionId }) => versionId), ruleSetId, indexRevision, contentHash };
}
