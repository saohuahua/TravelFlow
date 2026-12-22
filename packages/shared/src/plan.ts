import { z } from 'zod';

const idText = z.string().trim().min(1).max(80);
const dateText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '请使用 YYYY-MM-DD 日期');
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, '请使用 YYYY-MM-DDTHH:mm 时间');

export const planKinds = ['transport', 'meeting', 'stay', 'other'] as const;
export const planKindLabels: Record<(typeof planKinds)[number], string> = {
  transport: '交通', meeting: '会议', stay: '住宿', other: '其他',
};
export const planSources = ['user', 'suggestion', 'verified'] as const;
export const planSourceLabels: Record<(typeof planSources)[number], string> = {
  user: '本人填写', suggestion: '建议', verified: '已核实',
};

export const planItemSchema = z.strictObject({
  id: idText,
  day: z.int().min(1).max(60),
  order: z.int().min(0).max(999),
  title: z.string().trim().min(1).max(160),
  kind: z.enum(planKinds),
  startAt: localTime.optional(),
  endAt: localTime.optional(),
  place: z.string().trim().max(160).optional(),
  note: z.string().trim().max(500).optional(),
  source: z.enum(planSources),
}).refine((item) => !item.startAt || !item.endAt || item.endAt >= item.startAt, {
  message: '结束时间不能早于开始时间', path: ['endAt'],
});

export const planCheckSchema = z.strictObject({
  id: idText,
  label: z.string().trim().min(1).max(120),
  done: z.boolean(),
});

export const planRefSchema = z.strictObject({
  versionId: idText,
  anchorId: idText,
  appliesOn: z.array(dateText).max(60),
});

export const planBodySchema = z.strictObject({
  title: z.string().trim().min(1).max(80),
  city: z.string().trim().max(40).optional(),
  startDate: dateText.optional(),
  endDate: dateText.optional(),
  items: z.array(planItemSchema).max(200),
  checks: z.array(planCheckSchema).max(80),
  refs: z.array(planRefSchema).max(60),
  tags: z.array(z.string().trim().min(1).max(24)).max(12),
}).superRefine((body, ctx) => {
  if (body.startDate && body.endDate && body.endDate < body.startDate) {
    ctx.addIssue({ code: 'custom', message: '结束日期不能早于开始日期', path: ['endDate'] });
  }
  const ids = new Set<string>();
  for (const item of body.items) {
    if (ids.has(item.id)) {
      ctx.addIssue({ code: 'custom', message: '条目编号重复', path: ['items'] });
      break;
    }
    ids.add(item.id);
  }
  const checkIds = new Set<string>();
  for (const check of body.checks) {
    if (checkIds.has(check.id)) {
      ctx.addIssue({ code: 'custom', message: '清单编号重复', path: ['checks'] });
      break;
    }
    checkIds.add(check.id);
  }
});

export type PlanBody = z.infer<typeof planBodySchema>;
export type PlanItem = z.infer<typeof planItemSchema>;
export type PlanCheck = z.infer<typeof planCheckSchema>;
export type PlanRef = z.infer<typeof planRefSchema>;

export interface PlanSummary {
  id: string;
  version: number;
  title: string;
  city?: string;
  startDate?: string;
  endDate?: string;
  itemCount: number;
  unfinishedChecks: number;
  updatedAt: string;
  trashedAt: string | null;
  linkedTripId?: string | null;
}

export interface StoredPlan extends PlanSummary {
  body: PlanBody;
  createdAt: string;
}

export interface PlanExportView {
  title: string;
  city?: string;
  startDate?: string;
  endDate?: string;
  version: number;
  exportedAt: string;
  watermark: string;
  days: { day: number; label: string; items: { kind: string; title: string; time: string; place?: string; note?: string }[] }[];
  checks: { label: string; done: boolean }[];
  refs: { versionId: string; anchorId: string; appliesOn: string[] }[];
  pending: string[];
  includedFields: string[];
}

export const planExportFormats = ['pdf', 'docx', 'ics'] as const;
export type PlanExportFormat = (typeof planExportFormats)[number];
export const planExportIncludeFields = ['notes'] as const;
export type PlanExportIncludeField = (typeof planExportIncludeFields)[number];

export const PlanSaveSchema = z.strictObject({ expectedVersion: z.int().positive(), body: planBodySchema });
export const PlanRenameSchema = z.strictObject({ expectedVersion: z.int().positive(), title: z.string().trim().min(1).max(80) });
export const PlanLifecycleSchema = z.strictObject({
  expectedVersion: z.int().positive(), action: z.enum(['trash', 'restore']),
});
export const PlanCreateSchema = z.strictObject({ body: planBodySchema });
export const PlanCopySchema = z.strictObject({ copyOf: idText, expectedVersion: z.int().positive() });
export const PlanExportSchema = z.strictObject({
  expectedVersion: z.int().positive(),
  format: z.enum(planExportFormats),
  includeFields: z.array(z.enum(planExportIncludeFields)).max(4).optional(),
});
export const PlanCreateRequestSchema = z.union([PlanCreateSchema, PlanCopySchema]);
export const PlanPatchSchema = z.union([PlanSaveSchema, PlanRenameSchema, PlanLifecycleSchema]);
export const PlanExportRequestSchema = z.strictObject({ ...PlanExportSchema.shape, previewHash: z.string().regex(/^[a-f0-9]{32}$/) });
export const PlanPromoteSchema = z.strictObject({
  expectedVersion: z.int().positive(),
  fromCity: z.string().trim().min(1).max(40).default('上海'),
  budgetFen: z.int().nonnegative().max(100_000_000).optional(),
  projectId: z.string().trim().min(1).max(80).optional(),
});
export type PlanPromoteInput = z.infer<typeof PlanPromoteSchema>;
export interface PlanPromoteProjection {
  actionId: string;
  kind: 'trip.create';
  planId: string;
  planVersion: number;
  title: string;
  fromCity: string;
  toCity: string;
  startDate: string;
  endDate: string;
  budgetFen: number;
  payloadHash: string;
  expiresAt: string;
  status: 'pending' | 'applied' | 'rejected' | 'stale' | 'expired';
  linkedTripId?: string | null;
}

export function emptyPlanBody(overrides: Partial<PlanBody> = {}): PlanBody {
  return { title: '未命名出行规划', items: [], checks: [], refs: [], tags: [], ...overrides };
}

/** Count of days covered by dates or the largest item day. */
export function planDayCount(body: Pick<PlanBody, 'startDate' | 'endDate' | 'items'>) {
  if (body.startDate && body.endDate) {
    const span = Math.round((Date.parse(`${body.endDate}T00:00:00Z`) - Date.parse(`${body.startDate}T00:00:00Z`)) / 86_400_000) + 1;
    if (Number.isFinite(span) && span >= 1) return Math.min(60, span);
  }
  return Math.min(60, Math.max(1, ...body.items.map((item) => item.day)));
}

/** Absolute date for a day index when the plan has a start date. */
export function planDayDate(body: Pick<PlanBody, 'startDate' | 'endDate' | 'items'>, day: number): string | undefined {
  if (!body.startDate) return undefined;
  const base = Date.parse(`${body.startDate}T00:00:00Z`);
  if (!Number.isFinite(base)) return undefined;
  const date = new Date(base + (day - 1) * 86_400_000).toISOString().slice(0, 10);
  if (body.endDate && date > body.endDate) return undefined;
  return date;
}
