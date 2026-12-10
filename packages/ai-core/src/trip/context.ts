import type { AssistantMessage, Message, UserMessage } from '@earendil-works/pi-ai';
import type { TripConstraints } from './calculate.ts';

type ChatMessage = { role: 'user' | 'assistant'; text: string };

export interface ContextToolSummary {
  toolCallId: string;
  name: string;
  status: string;
  revision: number;
  errorCode?: string;
}

export interface ContextScenarioSummary {
  label: string;
  totalFen: number;
  excessFen: number;
  returnDate: string;
}

export interface TripContextFacts {
  evidenceIds: string[];
  constraints?: TripConstraints;
  confirmations: string[];
  policySnapshotId?: string;
  calculatedPolicySnapshotId?: string;
  tripId?: string;
  tripVersion?: number;
  toolHistory?: ContextToolSummary[];
  activeScenarios?: ContextScenarioSummary[];
}

export function estimateContextTokens(value: string) {
  const cjk = value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
  return cjk + Math.ceil((Array.from(value).length - cjk) / 4);
}

export function compactTripContext(
  history: readonly ChatMessage[],
  facts: TripContextFacts,
  options: { maxMessages?: number; maxCharsPerMessage?: number; maxHistoryTokens?: number } = {},
) {
  const maxMessages = options.maxMessages ?? 6;
  const maxChars = options.maxCharsPerMessage ?? 140;
  const recent = history
    .slice(-maxMessages)
    .map(({ role, text }) => ({ role, text: text.slice(0, maxChars) }));

  if (options.maxHistoryTokens !== undefined) {
    while (recent.length > 1 && estimateContextTokens(JSON.stringify(recent)) > options.maxHistoryTokens) {
      recent.shift();
    }
  }

  return { recent, facts, earlierMessages: history.length - recent.length };
}

export type CompactTripContext = ReturnType<typeof compactTripContext>;

export function buildModelHistoryMessages(
  context: CompactTripContext | undefined,
  model: { api: string; provider: string; id: string },
): Message[] {
  if (!context?.recent.length) return [];
  const messages: Message[] = [];
  const baseTime = Date.now() - context.recent.length * 1_000;
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };

  if (context.earlierMessages > 0) {
    const note: UserMessage = {
      role: 'user',
      content: [{ type: 'text', text: `[历史摘要：此前共省略 ${context.earlierMessages} 条消息；金额与规则以工具和服务端事实为准]` }],
      timestamp: baseTime - 500,
    };
    messages.push(note);
  }

  for (const [index, item] of context.recent.entries()) {
    const timestamp = baseTime + index * 1_000;
    if (item.role === 'user') {
      const msg: UserMessage = {
        role: 'user',
        content: [{ type: 'text', text: item.text }],
        timestamp,
      };
      messages.push(msg);
    } else {
      const msg: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: item.text }],
        stopReason: 'stop',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost },
        timestamp,
      };
      messages.push(msg);
    }
  }

  return messages;
}
