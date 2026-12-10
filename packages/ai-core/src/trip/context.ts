import type { TripConstraints } from './calculate.ts';

type ChatMessage = { role: 'user' | 'assistant'; text: string };
export interface TripContextFacts {
  evidenceIds: string[];
  constraints?: TripConstraints;
  confirmations: string[];
  policySnapshotId?: string;
  calculatedPolicySnapshotId?: string;
}

export function estimateContextTokens(value: string) {
  const cjk = value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return cjk + Math.ceil((Array.from(value).length - cjk) / 4);
}

export function compactTripContext(history: readonly ChatMessage[], facts: TripContextFacts) {
  const recent = history.slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 140) }));
  return { recent, facts, earlierMessages: history.length - recent.length };
}

export type CompactTripContext = ReturnType<typeof compactTripContext>;
