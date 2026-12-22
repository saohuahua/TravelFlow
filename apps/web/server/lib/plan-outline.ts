import { randomUUID } from 'node:crypto';
import { planDayCount, type PlanBody, type PlanCheck } from '@travelflow/shared/plan';

const cities = ['北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '苏州', '重庆', '天津', '厦门', '青岛', '长沙', '郑州', '昆明', '三亚', '香港', '合肥', '福州', '济南'];

const defaultChecks: Omit<PlanCheck, 'id'>[] = [
  { label: '证件随身携带', done: false },
  { label: '会议材料已准备', done: false },
  { label: '交通与住宿已确认', done: false },
  { label: '报销凭证准备齐全', done: false },
];

function businessToday(now: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function weekdayIndex(label: string) {
  return ({ 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 } as Record<string, number>)[label] ?? 0;
}

/** Extracts a *draft outline* from the employee's planning request. Never produces approved or booked facts. */
export function extractPlanOutline(text: string, now = new Date()): PlanBody {
  const today = businessToday(now);
  const city = cities.find((name) => text.includes(name));
  const dates: string[] = [];
  for (const match of text.matchAll(/(\d{4})-(\d{2})-(\d{2})/g)) dates.push(`${match[1]}-${match[2]}-${match[3]}`);
  if (!dates.length) {
    for (const match of text.matchAll(/(\d{1,2})月(\d{1,2})[日号]?/g)) {
      const year = Number(today.slice(0, 4));
      const month = String(Number(match[1])).padStart(2, '0');
      const day = String(Number(match[2])).padStart(2, '0');
      const candidate = `${year}-${month}-${day}`;
      dates.push(candidate < today ? `${year + 1}-${month}-${day}` : candidate);
    }
  }
  if (!dates.length) {
    const todayWeekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const relative = text.match(/(今天|明天|后天)/);
    if (relative) dates.push(addDays(today, relative[1] === '今天' ? 0 : relative[1] === '明天' ? 1 : 2));
    const week = text.match(/(下周|本周|这周)([一二三四五六日天])/);
    if (week) {
      const target = weekdayIndex(week[2]!);
      let delta = (target - todayWeekday + 7) % 7;
      if (week[1] === '下周') delta += delta === 0 ? 7 : 7;
      dates.push(addDays(today, delta));
    }
  }
  let [startDate, endDate] = dates.sort();
  if (startDate && !endDate) {
    const span = text.match(/(\d+)\s*天/);
    const nights = text.match(/(\d+)\s*晚/);
    const length = span ? Number(span[1]) : nights ? Number(nights[1]) + 1 : 1;
    endDate = addDays(startDate, Math.max(0, Math.min(59, length - 1)));
  }
  if (startDate && endDate && endDate < startDate) [startDate, endDate] = [endDate, startDate];
  const title = city ? `去${city}的出行规划` : '新的出行规划';
  const checks: PlanCheck[] = defaultChecks.map((check) => ({ id: randomUUID(), ...check }));
  const body: PlanBody = {
    title,
    ...(city ? { city } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    items: [],
    checks,
    refs: [],
    tags: ['规划草案'],
  };
  void planDayCount(body);
  return body;
}
