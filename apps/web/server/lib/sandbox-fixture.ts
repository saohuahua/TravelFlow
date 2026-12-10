import type { FrozenStay } from '@travelflow/ai-core/policy/sandbox';

export const lodgingFixtureVersion = 'lodging-replay-v1';
export const frozenLodgingStays: readonly FrozenStay[] = [44_000, 45_000, 48_000, 52_000].flatMap((actualFen, group) =>
  Array.from({ length: 5 }, (_, index) => ({ sampleId: 'STAY-' + String(group * 5 + index + 1).padStart(2, '0'),
    serviceDate: '2026-12-01', checkOut: '2026-12-02', level: index % 2 === 0 ? 'P5' : 'P6', cityTier: 1, actualFen })));
