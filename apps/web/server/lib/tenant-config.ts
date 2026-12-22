import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  computeDaysUntilClose,
  exportColumnDefaultLabels,
  InvoiceTitleSchema,
  TenantPolicyConfigSchema,
  type ColdStartChecklist,
  type ExportColumnKey,
  type ExportTemplateInput,
  type ExportTemplateView,
  type InvoiceTitleConfig,
  type MonthCloseBannerInfo,
  type TenantConfigUpdate,
  type TenantConfigView,
  type TenantPolicyConfig,
} from '@travelflow/shared/enterprise';
import { fail } from './demo-http';
import type { Scope } from './demo-identity';

const now = () => new Date().toISOString();

export const defaultInvoiceTitle: InvoiceTitleConfig = {
  companyName: '澜序科技有限公司',
  taxId: '91310115MA1K8X291Q',
  addressPhone: '上海市浦东新区张江高科技园区 021-50008800',
  bankName: '招商银行上海张江支行',
  bankAccount: '1219 0888 6666 001',
};

export const defaultPolicyConfig: TenantPolicyConfig = {
  cityTiers: {
    tier1: ['上海', '北京', '深圳', '广州'],
    tier2: ['杭州', '成都', '南京', '武汉', '西安', '苏州', '厦门', '青岛'],
  },
  levelHotelCapsFen: {
    P5: { tier1: 50_000, tier2: 40_000, other: 30_000 },
    P6: { tier1: 60_000, tier2: 45_000, other: 35_000 },
    P7: { tier1: 80_000, tier2: 60_000, other: 45_000 },
  },
  dailyAllowanceFen: 10_000,
  halfDayCutoffHour: 12,
  allowOverCapSubmit: true,
  requirePairedTaxiSheet: true,
  greenPoolSamplingRateBps: 1000,
  monthCloseDay: 25,
};

export function defaultExportColumns(): { key: ExportColumnKey; header: string }[] {
  return (Object.keys(exportColumnDefaultLabels) as ExportColumnKey[]).map((key) => ({
    key,
    header: exportColumnDefaultLabels[key],
  }));
}

export function readTenantConfig(db: DatabaseSync, tenantId: string): TenantConfigView {
  const row = db.prepare('SELECT * FROM demo_tenant_configs WHERE tenant_id = ?').get(tenantId) as Record<string, unknown> | undefined;
  if (!row) {
    return {
      tenantId,
      version: 1,
      invoiceTitle: defaultInvoiceTitle,
      policyConfig: defaultPolicyConfig,
      onboardingStep: 0,
      onboardingCompletedAt: null,
      updatedBy: 'system',
      updatedAt: now(),
    };
  }
  const invoiceTitle = InvoiceTitleSchema.safeParse(JSON.parse(String(row.invoice_title_json))).data ?? defaultInvoiceTitle;
  const policyConfig = TenantPolicyConfigSchema.safeParse(JSON.parse(String(row.policy_config_json))).data ?? defaultPolicyConfig;
  return {
    tenantId,
    version: Number(row.version),
    invoiceTitle,
    policyConfig,
    onboardingStep: Number(row.onboarding_step),
    onboardingCompletedAt: row.onboarding_completed_at ? String(row.onboarding_completed_at) : null,
    updatedBy: String(row.updated_by),
    updatedAt: String(row.updated_at),
  };
}

export function updateTenantConfig(db: DatabaseSync, scope: Scope, input: TenantConfigUpdate): TenantConfigView {
  const existing = db.prepare('SELECT version, onboarding_step FROM demo_tenant_configs WHERE tenant_id = ?').get(scope.tenantId);
  const at = now();
  const nextVersion = existing ? Number(existing.version) + 1 : 2;
  if (existing && Number(existing.version) !== input.expectedVersion) {
    fail(409, 'CONFIG_VERSION_CHANGED', '企业配置已被其他管理员更新，请刷新后重试');
  }
  if (!existing && input.expectedVersion !== 1) {
    fail(409, 'CONFIG_VERSION_CHANGED', '企业配置版本不匹配，请刷新后重试');
  }
  const onboardingStep = Math.max(Number(existing?.onboarding_step ?? 0), 2);
  if (!existing) {
    db.prepare(`INSERT INTO demo_tenant_configs (tenant_id, version, invoice_title_json, policy_config_json, onboarding_step, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      scope.tenantId, nextVersion, JSON.stringify(input.invoiceTitle), JSON.stringify(input.policyConfig), onboardingStep, scope.actorId, at,
    );
  } else {
    const res = db.prepare(`UPDATE demo_tenant_configs
      SET version = ?, invoice_title_json = ?, policy_config_json = ?, onboarding_step = ?, updated_by = ?, updated_at = ?
      WHERE tenant_id = ? AND version = ?`).run(
      nextVersion, JSON.stringify(input.invoiceTitle), JSON.stringify(input.policyConfig), onboardingStep, scope.actorId, at,
      scope.tenantId, input.expectedVersion,
    );
    if (!res.changes) fail(409, 'CONFIG_VERSION_CHANGED', '企业配置版本冲突，请重试');
  }
  db.prepare(`INSERT INTO demo_tenant_config_audit (id, tenant_id, version, actor_id, diff_summary, snapshot_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    randomUUID(), scope.tenantId, nextVersion, scope.actorId,
    input.diffSummary || '更新企业开票抬头与差标参数',
    JSON.stringify({ invoiceTitle: input.invoiceTitle, policyConfig: input.policyConfig }),
    at,
  );
  return readTenantConfig(db, scope.tenantId);
}

export function listTenantConfigAudit(db: DatabaseSync, tenantId: string) {
  const rows = db.prepare(`SELECT id, version, actor_id, diff_summary, created_at FROM demo_tenant_config_audit
    WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 20`).all(tenantId);
  return rows.map((r) => ({
    id: String(r.id),
    version: Number(r.version),
    actorId: String(r.actor_id),
    diffSummary: String(r.diff_summary),
    createdAt: String(r.created_at),
  }));
}

export function buildMonthCloseBanner(db: DatabaseSync, scope: Scope, todayIso: string): MonthCloseBannerInfo {
  const cfg = readTenantConfig(db, scope.tenantId);
  const closeDay = cfg.policyConfig.monthCloseDay;
  const daysRemaining = computeDaysUntilClose(closeDay, todayIso);
  const incompleteRow = db.prepare(`SELECT COUNT(*) AS count FROM demo_trips t
    LEFT JOIN demo_reimbursements r ON r.tenant_id = t.tenant_id AND r.actor_id = t.actor_id AND r.trip_id = t.id AND r.status = 'approved'
    WHERE t.tenant_id = ? AND t.actor_id = ? AND r.id IS NULL`).get(scope.tenantId, scope.actorId);
  const walletRow = db.prepare(`SELECT COUNT(*) AS count FROM demo_smart_wallet_items
    WHERE tenant_id = ? AND actor_id = ? AND status = 'unassigned'`).get(scope.tenantId, scope.actorId);
  const incompleteTripsCount = Number(incompleteRow?.count ?? 0);
  const unassignedWalletCount = Number(walletRow?.count ?? 0);
  const targetHref = unassignedWalletCount > 0 ? '/tools?tool=wallet' : incompleteTripsCount > 0 ? '/profile?tab=trips&filter=in_progress' : '/profile?tab=trips';
  return {
    monthCloseDay: closeDay,
    daysRemaining,
    isUrgent: daysRemaining <= 5 && (incompleteTripsCount > 0 || unassignedWalletCount > 0),
    incompleteTripsCount,
    unassignedWalletCount,
    targetHref,
  };
}

export function buildColdStartChecklist(db: DatabaseSync, scope: Scope): ColdStartChecklist {
  const cfgRow = db.prepare('SELECT version, onboarding_completed_at FROM demo_tenant_configs WHERE tenant_id = ?').get(scope.tenantId);
  const receiptRow = db.prepare(`SELECT COUNT(*) AS count FROM demo_attachments WHERE tenant_id = ? AND actor_id = ?`).get(scope.tenantId, scope.actorId);
  const walletRow = db.prepare(`SELECT COUNT(*) AS count FROM demo_smart_wallet_items WHERE tenant_id = ? AND actor_id = ?`).get(scope.tenantId, scope.actorId);
  const hasConfig = Boolean(cfgRow && Number(cfgRow.version) >= 2);
  const hasReceipt = Number(receiptRow?.count ?? 0) > 0 || Number(walletRow?.count ?? 0) > 0;
  const visible = !cfgRow?.onboarding_completed_at && (!hasConfig || !hasReceipt);
  return {
    visible,
    steps: [
      { key: 'invoice_title', label: '填写公司开票抬头', done: hasConfig, href: '/auth?next=/settings' },
      { key: 'policy_config', label: '确认差标上限与津贴口径', done: hasConfig, href: '/auth?next=/settings' },
      { key: 'first_receipt', label: '试传第一张票据（支持 XML/OFD/PDF）', done: hasReceipt, href: '/tools?tool=wallet' },
    ],
  };
}

export function listExportTemplates(db: DatabaseSync, tenantId: string): ExportTemplateView[] {
  const rows = db.prepare(`SELECT * FROM demo_export_templates WHERE tenant_id = ? ORDER BY is_default DESC, updated_at DESC`).all(tenantId);
  if (!rows.length) {
    return [{
      id: 'default-template',
      name: '标准财务导账模板',
      version: 1,
      format: 'xlsx',
      columns: defaultExportColumns(),
      accountCodes: { flight: '6602.01', rail: '6602.02', hotel: '6602.03', taxi: '6602.04', meal: '6602.05' },
      isDefault: true,
      updatedAt: now(),
    }];
  }
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    version: Number(row.version),
    format: String(row.format) as 'csv' | 'xlsx',
    columns: JSON.parse(String(row.columns_json)) as { key: ExportColumnKey; header: string }[],
    accountCodes: JSON.parse(String(row.account_codes_json)) as Record<string, string>,
    isDefault: Boolean(row.is_default),
    updatedAt: String(row.updated_at),
  }));
}

export function saveExportTemplate(db: DatabaseSync, scope: Scope, input: ExportTemplateInput): ExportTemplateView {
  const at = now();
  if (input.isDefault) {
    db.prepare('UPDATE demo_export_templates SET is_default = 0 WHERE tenant_id = ?').run(scope.tenantId);
  }
  if (input.id && input.id !== 'default-template') {
    const existing = db.prepare('SELECT version FROM demo_export_templates WHERE id = ? AND tenant_id = ?').get(input.id, scope.tenantId);
    if (!existing) fail(404, 'TEMPLATE_NOT_FOUND', '未找到该导账模板');
    if (input.expectedVersion !== undefined && Number(existing.version) !== input.expectedVersion) {
      fail(409, 'TEMPLATE_VERSION_CHANGED', '导账模板已更新，请刷新后重试');
    }
    const nextVersion = Number(existing.version) + 1;
    db.prepare(`UPDATE demo_export_templates SET name = ?, version = ?, format = ?, columns_json = ?, account_codes_json = ?, is_default = ?, updated_by = ?, updated_at = ?
      WHERE id = ? AND tenant_id = ?`).run(
      input.name, nextVersion, input.format, JSON.stringify(input.columns), JSON.stringify(input.accountCodes),
      input.isDefault ? 1 : 0, scope.actorId, at, input.id, scope.tenantId,
    );
    return {
      id: input.id, name: input.name, version: nextVersion, format: input.format,
      columns: input.columns, accountCodes: input.accountCodes, isDefault: input.isDefault, updatedAt: at,
    };
  }
  const id = randomUUID();
  db.prepare(`INSERT INTO demo_export_templates (id, tenant_id, name, version, format, columns_json, account_codes_json, is_default, updated_by, updated_at)
    VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`).run(
    id, scope.tenantId, input.name, input.format, JSON.stringify(input.columns), JSON.stringify(input.accountCodes),
    input.isDefault ? 1 : 0, scope.actorId, at,
  );
  return {
    id, name: input.name, version: 1, format: input.format,
    columns: input.columns, accountCodes: input.accountCodes, isDefault: input.isDefault, updatedAt: at,
  };
}
