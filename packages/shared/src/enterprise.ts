import { z } from 'zod';

export const InvoiceTitleSchema = z.strictObject({
  companyName: z.string().trim().min(1).max(120),
  taxId: z.string().trim().regex(/^[A-Z0-9]{10,25}$/i, '请输入有效的 10-25 位纳税人识别号'),
  addressPhone: z.string().trim().max(200).default(''),
  bankName: z.string().trim().max(120).default(''),
  bankAccount: z.string().trim().max(64).default(''),
});
export type InvoiceTitleConfig = z.infer<typeof InvoiceTitleSchema>;

export const TenantPolicyConfigSchema = z.strictObject({
  cityTiers: z.strictObject({
    tier1: z.array(z.string().trim().min(1).max(20)).max(30),
    tier2: z.array(z.string().trim().min(1).max(20)).max(50),
  }),
  levelHotelCapsFen: z.record(z.string().min(1).max(12), z.strictObject({
    tier1: z.int().nonnegative().max(1_000_000),
    tier2: z.int().nonnegative().max(1_000_000),
    other: z.int().nonnegative().max(1_000_000),
  })),
  dailyAllowanceFen: z.int().nonnegative().max(500_000),
  halfDayCutoffHour: z.int().min(8).max(18),
  allowOverCapSubmit: z.boolean(),
  requirePairedTaxiSheet: z.boolean(),
  greenPoolSamplingRateBps: z.int().min(0).max(10_000),
  monthCloseDay: z.int().min(1).max(28),
});
export type TenantPolicyConfig = z.infer<typeof TenantPolicyConfigSchema>;

export const TenantConfigUpdateSchema = z.strictObject({
  expectedVersion: z.int().positive(),
  invoiceTitle: InvoiceTitleSchema,
  policyConfig: TenantPolicyConfigSchema,
  diffSummary: z.string().trim().max(240).optional(),
});
export type TenantConfigUpdate = z.infer<typeof TenantConfigUpdateSchema>;

export interface TenantConfigView {
  tenantId: string;
  version: number;
  invoiceTitle: InvoiceTitleConfig;
  policyConfig: TenantPolicyConfig;
  onboardingStep: number;
  onboardingCompletedAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

export const ExportColumnKeySchema = z.enum([
  'caseId', 'tripId', 'tripTitle', 'employeeName', 'department', 'approvedAt',
  'totalCompanyCostYuan', 'employeeReimburseYuan', 'corporateCardYuan', 'companyDirectYuan',
  'accountCode', 'optionalMemo',
]);
export type ExportColumnKey = z.infer<typeof ExportColumnKeySchema>;

export const exportColumnDefaultLabels: Record<ExportColumnKey, string> = {
  caseId: '报销单号',
  tripId: '行程编号',
  tripTitle: '行程名称',
  employeeName: '报销人',
  department: '部门',
  approvedAt: '审批通过时间',
  totalCompanyCostYuan: '公司总成本(元)',
  employeeReimburseYuan: '应打员工(元)',
  corporateCardYuan: '公务卡/月结(元)',
  companyDirectYuan: '对公直付(元)',
  accountCode: '会计科目编码',
  optionalMemo: '出差备忘(可选)',
};

export const ExportRequestSchema = z.strictObject({
  templateId: z.string().max(80).optional(),
  format: z.enum(['csv', 'xlsx']).optional(),
});
export const ExportTemplateSchema = z.strictObject({
  id: z.string().max(80).optional(),
  expectedVersion: z.int().positive().optional(),
  name: z.string().trim().min(1).max(80),
  format: z.enum(['csv', 'xlsx']),
  columns: z.array(z.strictObject({
    key: ExportColumnKeySchema,
    header: z.string().trim().min(1).max(40),
  })).min(1).max(20),
  accountCodes: z.record(z.string().min(1).max(32), z.string().trim().max(40)).default({}),
  isDefault: z.boolean().default(true),
});
export type ExportTemplateInput = z.infer<typeof ExportTemplateSchema>;

export interface ExportTemplateView extends Omit<ExportTemplateInput, 'id' | 'expectedVersion'> {
  id: string;
  version: number;
  updatedAt: string;
}

export const approvalStepCapabilities = ['manager.approve', 'director.approve', 'finance.approve'] as const;
export type ApprovalStepCapability = (typeof approvalStepCapabilities)[number];

export const approvalStepCapabilityLabels: Record<ApprovalStepCapability, string> = {
  'manager.approve': '直属主管审批',
  'director.approve': '部门总监审批',
  'finance.approve': '财务稽核审批',
};

export interface ApprovalStepView {
  id: string;
  actionId: string;
  stepOrder: number;
  requiredCapability: ApprovalStepCapability;
  assigneeActorId: string;
  assigneeName?: string;
  status: 'waiting' | 'pending' | 'approved' | 'rejected' | 'returned';
  decisionNote?: string | null;
  delegatedFrom?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
}

export interface ApprovalInstanceView {
  actionId: string;
  targetKind: 'trip_change' | 'reimbursement';
  targetId: string;
  requesterActorId: string;
  requesterName?: string;
  title: string;
  amountFen: number;
  overBudget: boolean;
  forceMajeure: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'returned';
  currentStepOrder: number;
  version: number;
  payloadHash: string;
  steps: ApprovalStepView[];
  createdAt: string;
  updatedAt: string;
}

export const ApprovalStepDecisionSchema = z.strictObject({
  expectedVersion: z.int().positive(),
  payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  decision: z.enum(['approve', 'reject', 'return']),
  note: z.string().trim().max(400).optional(),
});
export type ApprovalStepDecisionInput = z.infer<typeof ApprovalStepDecisionSchema>;

export const ApprovalStepDelegateSchema = z.strictObject({
  expectedVersion: z.int().positive(),
  toActorId: z.string().trim().min(1).max(80),
  note: z.string().trim().max(240).optional(),
});
export type ApprovalStepDelegateInput = z.infer<typeof ApprovalStepDelegateSchema>;

export interface MonthCloseBannerInfo {
  monthCloseDay: number;
  daysRemaining: number;
  isUrgent: boolean;
  incompleteTripsCount: number;
  unassignedWalletCount: number;
  targetHref: string;
}

export interface ColdStartChecklist {
  visible: boolean;
  steps: { key: 'invoice_title' | 'policy_config' | 'first_receipt'; label: string; done: boolean; href: string }[];
}

export interface LogisticsStep {
  key: 'submitted' | 'manager' | 'finance' | 'payout' | 'settled';
  label: string;
  roleLabel: string;
  state: 'done' | 'current' | 'waiting' | 'returned';
}

export function buildLogisticsSteps(
  status: string | null | undefined,
  approvalSteps?: Pick<ApprovalStepView, 'requiredCapability' | 'status'>[],
): LogisticsStep[] {
  if (!status || status === 'draft') {
    return [
      { key: 'submitted', label: '已提交', roleLabel: '员工本人', state: 'waiting' },
      { key: 'manager', label: '直属待审', roleLabel: '直属主管', state: 'waiting' },
      { key: 'finance', label: '财务复核', roleLabel: '财务稽核', state: 'waiting' },
      { key: 'payout', label: '待打款', roleLabel: '出纳', state: 'waiting' },
      { key: 'settled', label: '已到账', roleLabel: '银行回单', state: 'waiting' },
    ];
  }
  const hasManagerPending = approvalSteps?.some((s) => s.requiredCapability !== 'finance.approve' && s.status === 'pending');
  const managerDone = approvalSteps?.length
    ? approvalSteps.filter((s) => s.requiredCapability !== 'finance.approve').every((s) => s.status === 'approved')
    : status !== 'submitted';

  if (status === 'returned') {
    return [
      { key: 'submitted', label: '已提交', roleLabel: '员工本人', state: 'done' },
      { key: 'manager', label: '直属待审', roleLabel: '直属主管', state: 'done' },
      { key: 'finance', label: '退回补件', roleLabel: '待员工补充', state: 'returned' },
      { key: 'payout', label: '待打款', roleLabel: '出纳', state: 'waiting' },
      { key: 'settled', label: '已到账', roleLabel: '银行回单', state: 'waiting' },
    ];
  }
  if (status === 'approved') {
    return [
      { key: 'submitted', label: '已提交', roleLabel: '员工本人', state: 'done' },
      { key: 'manager', label: '直属已批', roleLabel: '直属主管', state: 'done' },
      { key: 'finance', label: '财务已批', roleLabel: '财务稽核', state: 'done' },
      { key: 'payout', label: '待打款', roleLabel: '出纳排期', state: 'current' },
      { key: 'settled', label: '已到账', roleLabel: '银行回单', state: 'waiting' },
    ];
  }
  return [
    { key: 'submitted', label: '已提交', roleLabel: '员工本人', state: 'done' },
    { key: 'manager', label: '直属待审', roleLabel: '直属主管', state: hasManagerPending ? 'current' : managerDone ? 'done' : 'current' },
    { key: 'finance', label: '财务复核', roleLabel: '财务稽核', state: !hasManagerPending && managerDone ? 'current' : 'waiting' },
    { key: 'payout', label: '待打款', roleLabel: '出纳', state: 'waiting' },
    { key: 'settled', label: '已到账', roleLabel: '银行回单', state: 'waiting' },
  ];
}

export function buildInvoiceQrPayload(title: InvoiceTitleConfig): string {
  return [
    `名称：${title.companyName}`,
    `税号：${title.taxId}`,
    title.addressPhone ? `地址电话：${title.addressPhone}` : '',
    title.bankName || title.bankAccount ? `开户行及账号：${title.bankName} ${title.bankAccount}`.trim() : '',
  ].filter(Boolean).join('\n');
}

export function computeDaysUntilClose(closeDay: number, todayIso: string): number {
  const [y, m, d] = todayIso.split('-').map(Number);
  if (!y || !m || !d) return closeDay;
  if (d <= closeDay) return closeDay - d;
  const nextMonthLast = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const nextTarget = Math.min(closeDay, nextMonthLast);
  const currentLast = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return (currentLast - d) + nextTarget;
}
