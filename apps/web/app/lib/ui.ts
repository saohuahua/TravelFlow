import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { RunSnapshot } from '@travelflow/shared/protocol';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function money(fen: number) {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency',
    currency: 'CNY',
    maximumFractionDigits: fen % 100 ? 2 : 0,
    minimumFractionDigits: fen % 100 ? 2 : 0,
  }).format(fen / 100);
}

export function moneyChange(fen: number) {
  return fen > 0 ? `+${money(fen)}` : money(fen);
}

export function tripDates(start: string, end: string) {
  const format = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
  return `${format(start)} – ${format(end)}`;
}

export function shortDate(value: string) {
  const iso = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return value;
  return `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
}

export function tripDaysCount(start: string, end: string) {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`);
  if (!Number.isFinite(ms) || ms < 0) return 1;
  return Math.round(ms / 86_400_000) + 1;
}

export function runStatusLabel(status?: RunSnapshot['status'] | null) {
  switch (status) {
    case 'running': return '处理中';
    case 'waiting_approval': return '待确认';
    case 'succeeded': return '已完成';
    case 'failed': return '未完成';
    case 'cancelled': return '已取消';
    case 'interrupted': return '已中断';
    default: return '草稿';
  }
}

export function policyStatusLabel(status: 'exceeds_limit' | 'within_limit' | 'unverified') {
  switch (status) {
    case 'within_limit': return '符合差标';
    case 'exceeds_limit': return '超出差标';
    case 'unverified': return '待核实';
  }
}

export function errorStatus(cause: unknown) {
  return (cause as { status?: number } | undefined)?.status;
}
