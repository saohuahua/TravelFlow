import type { TripConstraints } from './calculate.ts';

type ChatMessage = { role: 'user' | 'assistant'; text: string };
export interface TripContextFacts {
  evidenceIds: string[];
  constraints?: TripConstraints;
  confirmations: string[];
  policySnapshotId?: string;
  calculatedPolicySnapshotId?: string;
}

export function compactTripContext(history: readonly ChatMessage[], facts: TripContextFacts) {
  const recent = history.slice(-6).map(({ role, text }) => ({ role, text: text.slice(0, 140) }));
  return { recent, facts, earlierMessages: history.length - recent.length };
}

export type CompactTripContext = ReturnType<typeof compactTripContext>;
