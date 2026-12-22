import type { AllowanceBreakdown, AllowanceDayDetail, AllowanceInput } from '@travelflow/shared/receipt';

const DAY_MS = 86_400_000;
const MEAL_RATIO_BPS = { breakfast: 2000, lunch: 4000, dinner: 4000 } as const;

function parseLocalDateTime(raw: string, fallbackTime: string): { date: string; minutes: number } {
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?$/);
  if (!match) throw new Error(`Invalid datetime: ${raw}`);
  const time = match[2] && match[3] ? `${match[2]}:${match[3]}` : fallbackTime;
  const [h, m] = time.split(':').map(Number);
  return { date: match[1]!, minutes: h! * 60 + m! };
}

function addDays(date: string, delta: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Deterministic integer-fen daily per-diem / meal allowance calculator.
 * - Single-day trip:
 *   - duration >= 6h -> 100%
 *   - duration >= 2h -> 50%
 *   - else -> 0%
 * - Departure day:
 *   - depart before 12:00 -> 100%
 *   - depart 12:00..17:59 -> 50%
 *   - depart >= 18:00 -> 0%
 * - Return day:
 *   - return >= 12:00 -> 100%
 *   - return 08:00..11:59 -> 50%
 *   - return < 08:00 -> 0%
 * - Middle days: 100%
 * - Client-hosted meal deductions: breakfast 20%, lunch 40%, dinner 40% of dailyRateFen (capped at baseFen).
 */
export function computeTravelAllowance(input: AllowanceInput): AllowanceBreakdown {
  const start = parseLocalDateTime(input.startAt, '09:00');
  const end = parseLocalDateTime(input.endAt, '18:00');
  const startMs = Date.parse(`${start.date}T00:00:00Z`) + start.minutes * 60_000;
  const endMs = Date.parse(`${end.date}T00:00:00Z`) + end.minutes * 60_000;
  if (endMs < startMs) throw new Error('End time cannot precede start time');

  const spanDays = Math.round((Date.parse(`${end.date}T00:00:00Z`) - Date.parse(`${start.date}T00:00:00Z`)) / DAY_MS);
  if (spanDays > 90) throw new Error('Allowance span exceeds 90 days');

  const hostedByDate = new Map<string, Set<'breakfast' | 'lunch' | 'dinner'>>();
  for (const item of input.hostedMeals ?? []) {
    const set = hostedByDate.get(item.date) ?? new Set();
    set.add(item.meal);
    hostedByDate.set(item.date, set);
  }

  const days: AllowanceDayDetail[] = [];
  for (let i = 0; i <= spanDays; i++) {
    const date = addDays(start.date, i);
    let dayType: AllowanceDayDetail['dayType'];
    let coefficient: number;

    if (spanDays === 0) {
      dayType = 'single';
      const durationMinutes = end.minutes - start.minutes;
      coefficient = durationMinutes >= 360 ? 1 : durationMinutes >= 120 ? 0.5 : 0;
    } else if (i === 0) {
      dayType = 'departure';
      coefficient = start.minutes < 720 ? 1 : start.minutes < 1080 ? 0.5 : 0;
    } else if (i === spanDays) {
      dayType = 'return';
      coefficient = end.minutes >= 720 ? 1 : end.minutes >= 480 ? 0.5 : 0;
    } else {
      dayType = 'middle';
      coefficient = 1;
    }

    const baseFen = Math.floor(input.dailyRateFen * coefficient);
    const hostedMeals = [...(hostedByDate.get(date) ?? [])];
    const deductionBps = hostedMeals.reduce((sum, meal) => sum + MEAL_RATIO_BPS[meal], 0);
    const rawDeduction = Math.floor((input.dailyRateFen * Math.min(deductionBps, 10_000)) / 10_000);
    const deductionFen = Math.min(baseFen, rawDeduction);
    const finalFen = baseFen - deductionFen;

    days.push({ date, dayType, coefficient, baseFen, hostedMeals, deductionFen, finalFen });
  }

  return {
    startAt: input.startAt,
    endAt: input.endAt,
    dailyRateFen: input.dailyRateFen,
    totalFen: days.reduce((sum, day) => sum + day.finalFen, 0),
    days,
    formulaVersion: 'allowance-v1',
  };
}
