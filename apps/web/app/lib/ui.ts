import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function money(fen: number) {
  return new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: fen % 100 ? 2 : 0,
    minimumFractionDigits: fen % 100 ? 2 : 0 }).format(fen / 100);
}

export function tripDates(start: string, end: string) {
  const format = (date: string) => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
  return `${format(start)} – ${format(end)}`;
}

export function errorStatus(cause: unknown) {
  return (cause as { status?: number } | undefined)?.status;
}
