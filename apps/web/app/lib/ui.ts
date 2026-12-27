import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { InjectionKey } from 'vue';
import type { RunSnapshot } from '@travelflow/shared/protocol';
import { reimbursementStatusLabels } from '@travelflow/shared/receipt';

export const ADAPTIVE_PANEL_KEY = Symbol('adaptive-panel') as InjectionKey<boolean>;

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

export function todayShanghai(): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
}

export interface TripDatePhase {
  key: 'upcoming' | 'active' | 'ended';
  label: string;
  shortLabel: string;
  sectionTitle: string;
}

export function tripDatePhase(startDate: string, endDate: string, today = todayShanghai()): TripDatePhase {
  if (startDate > today) {
    return {
      key: 'upcoming',
      label: `${shortDate(startDate)}出发`,
      shortLabel: '未出发',
      sectionTitle: '即将出发',
    };
  }
  if (endDate < today) {
    return {
      key: 'ended',
      label: '计划已结束',
      shortLabel: '计划已结束',
      sectionTitle: '最近行程',
    };
  }
  return {
    key: 'active',
    label: '计划行程中',
    shortLabel: '计划行程中',
    sectionTitle: '当前行程',
  };
}

export function scrollToWithHeaderOffset(target: HTMLElement | null | undefined, focusEl?: HTMLElement | null) {
  if (!target || typeof window === 'undefined') return;
  const header = document.querySelector<HTMLElement>('.shell-top');
  const offset = (header?.getBoundingClientRect().height ?? 68) + 16;
  const top = target.getBoundingClientRect().top + window.scrollY - offset;
  window.scrollTo({ top: Math.max(0, Math.round(top)), behavior: 'auto' });
  if (focusEl) focusEl.focus({ preventScroll: true });
}

export function claimStatusLabel(status?: string | null): string {
  if (!status) return '';
  return reimbursementStatusLabels[status as keyof typeof reimbursementStatusLabels] ?? status;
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

export function errorPayload(cause: unknown) {
  const data = (cause as { data?: { code?: string; message?: string; retryable?: boolean } } | undefined)?.data;
  return data && typeof data === 'object' ? data : undefined;
}

export function runErrorMessage(code?: string) {
  switch (code) {
    case 'MODEL_UNCONFIGURED': return '未配置真实模型凭据（NUXT_TRIP_API_KEY），请联系管理员配置后重试。';
    case 'MODEL_AUTH_FAILED': return '模型凭据鉴权失败（401/403），请检查密钥与服务地址配置。';
    case 'MODEL_RATE_LIMIT': return '模型请求触发限流（429），请稍后重试。';
    case 'MODEL_TIMEOUT': return '模型响应超时（15 秒），未生成不完整方案，请重试。';
    case 'MODEL_STREAM_ABORTED': return '模型流式响应意外中断，请重新发送。';
    case 'MODEL_OUTPUT_INVALID': return '模型返回格式无效，请重试或补充说明。';
    case 'MODEL_UNAVAILABLE': return '模型服务暂不可用，请稍后重试。';
    case 'RUN_DEADLINE_EXCEEDED': return '本次运行超出 60 秒总预算，未生成不完整方案。';
    case 'TOOL_TIMEOUT': return '工具读取超时，请重试。';
    case 'TOOL_FORBIDDEN': return '当前账号无权调用所需工具。';
    case 'TOOL_VALIDATION_FAILED': return '工具参数校验未通过，请补充或核对输入。';
    case 'TRIP_BASE_CHANGED': return '原行程已更新，请重新试算。';
    case 'SERVER_RESTART': return '服务重启使本次运行中断。';
    default: return '本次运行失败。';
  }
}
