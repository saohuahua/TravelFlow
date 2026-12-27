<script setup lang="ts">
import { Save, ShieldAlert, SlidersHorizontal } from 'lucide-vue-next';
import type { TenantConfigView } from '@travelflow/shared/enterprise';
import { errorPayload, errorStatus, shortDate } from '~/lib/ui';

definePageMeta({ layout: false });
useHead({ title: '企业差标与制度配置' });

const request = useRequestFetch();
const { data, error, refresh } = await useAsyncData('tenant-config-admin', () =>
  request<{ config: TenantConfigView; audit: { id: string; version: number; actorId: string; diffSummary: string; createdAt: string }[]; canEdit: boolean }>('/api/tenant/config'),
{ getCachedData: () => undefined });
if (errorStatus(error.value) === 401) await navigateTo('/auth?next=/settings');

const form = reactive({
  companyName: '',
  taxId: '',
  addressPhone: '',
  bankName: '',
  bankAccount: '',
  tier1Text: '',
  tier2Text: '',
  p5Tier1Yuan: '500',
  p5Tier2Yuan: '400',
  dailyAllowanceYuan: '100',
  halfDayCutoffHour: '12',
  allowOverCapSubmit: true,
  requirePairedTaxiSheet: true,
  samplingRatePct: '10',
  monthCloseDay: '25',
  diffSummary: '',
});

watchEffect(() => {
  const cfg = data.value?.config;
  if (!cfg) return;
  form.companyName = cfg.invoiceTitle.companyName;
  form.taxId = cfg.invoiceTitle.taxId;
  form.addressPhone = cfg.invoiceTitle.addressPhone;
  form.bankName = cfg.invoiceTitle.bankName;
  form.bankAccount = cfg.invoiceTitle.bankAccount;
  form.tier1Text = cfg.policyConfig.cityTiers.tier1.join('、');
  form.tier2Text = cfg.policyConfig.cityTiers.tier2.join('、');
  form.p5Tier1Yuan = String(Math.round((cfg.policyConfig.levelHotelCapsFen.P5?.tier1 ?? 50_000) / 100));
  form.p5Tier2Yuan = String(Math.round((cfg.policyConfig.levelHotelCapsFen.P5?.tier2 ?? 40_000) / 100));
  form.dailyAllowanceYuan = String(Math.round(cfg.policyConfig.dailyAllowanceFen / 100));
  form.halfDayCutoffHour = String(cfg.policyConfig.halfDayCutoffHour);
  form.allowOverCapSubmit = cfg.policyConfig.allowOverCapSubmit;
  form.requirePairedTaxiSheet = cfg.policyConfig.requirePairedTaxiSheet;
  form.samplingRatePct = String(Math.round(cfg.policyConfig.greenPoolSamplingRateBps / 100));
  form.monthCloseDay = String(cfg.policyConfig.monthCloseDay);
});

const saving = ref(false);
const message = ref('');
const failure = ref('');

const splitCities = (raw: string) => raw.split(/[、,，\s]+/).map((s) => s.trim()).filter(Boolean);

async function save() {
  const cfg = data.value?.config;
  if (!cfg || !data.value?.canEdit || saving.value) return;
  saving.value = true;
  message.value = '';
  failure.value = '';
  try {
    const updated = await $fetch<{ config: TenantConfigView; audit: typeof data.value.audit; canEdit: boolean }>('/api/tenant/config', {
      method: 'PATCH',
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: {
        expectedVersion: cfg.version,
        invoiceTitle: {
          companyName: form.companyName.trim(),
          taxId: form.taxId.trim().toUpperCase(),
          addressPhone: form.addressPhone.trim(),
          bankName: form.bankName.trim(),
          bankAccount: form.bankAccount.trim(),
        },
        policyConfig: {
          ...cfg.policyConfig,
          cityTiers: { tier1: splitCities(form.tier1Text), tier2: splitCities(form.tier2Text) },
          levelHotelCapsFen: {
            ...cfg.policyConfig.levelHotelCapsFen,
            P5: {
              tier1: Math.max(0, Math.round(Number(form.p5Tier1Yuan || '500') * 100)),
              tier2: Math.max(0, Math.round(Number(form.p5Tier2Yuan || '400') * 100)),
              other: cfg.policyConfig.levelHotelCapsFen.P5?.other ?? 30_000,
            },
          },
          dailyAllowanceFen: Math.max(0, Math.round(Number(form.dailyAllowanceYuan || '100') * 100)),
          halfDayCutoffHour: Math.min(18, Math.max(8, Number(form.halfDayCutoffHour || '12'))),
          allowOverCapSubmit: form.allowOverCapSubmit,
          requirePairedTaxiSheet: form.requirePairedTaxiSheet,
          greenPoolSamplingRateBps: Math.min(10_000, Math.max(0, Math.round(Number(form.samplingRatePct || '10') * 100))),
          monthCloseDay: Math.min(28, Math.max(1, Number(form.monthCloseDay || '25'))),
        },
        ...(form.diffSummary.trim() ? { diffSummary: form.diffSummary.trim() } : {}),
      },
    });
    data.value = updated;
    form.diffSummary = '';
    message.value = `配置已保存至版本 v${updated.config.version}，已实时同步开票抬头卡与月度关账提醒。`;
  } catch (cause) {
    failure.value = errorStatus(cause) === 409
      ? '配置已被其他管理员修改，请刷新后重试。'
      : errorPayload(cause)?.message || '保存失败，请检查表单字段。';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="min-h-dvh bg-muted/40">
    <header class="sticky top-0 z-10 border-b border-border bg-card">
      <div class="mx-auto flex max-w-[68rem] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-8">
        <div class="flex items-center gap-3">
          <BrandMark compact />
          <span class="text-border">/</span>
          <span class="text-sm font-medium">企业差标与制度配置</span>
        </div>
        <div class="flex items-center gap-2 text-xs">
          <NuxtLink to="/home" class="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">返回首页</NuxtLink>
          <NuxtLink to="/approvals" class="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">我的审批</NuxtLink>
          <NuxtLink v-if="data?.canEdit" to="/finance" class="rounded-lg border border-border px-3 py-1.5 hover:bg-muted">返回财务工作台</NuxtLink>
        </div>
      </div>
    </header>

    <main class="mx-auto grid max-w-[68rem] gap-5 px-4 py-6 sm:px-8">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <SlidersHorizontal class="size-5 text-primary" aria-hidden="true" />
          <h1 class="text-2xl font-bold tracking-tight">企业配置后台</h1>
        </div>
        <span v-if="data" class="rounded bg-card px-2.5 py-1 font-mono text-xs border border-border tabular-nums">
          当前版本 v{{ data.config.version }}
        </span>
      </div>

      <UiCard v-if="data && !data.canEdit" role="alert" class="grid gap-3 border-[var(--risk)]/40 bg-[var(--risk-soft)] p-5 text-sm text-[var(--risk)]">
        <div class="flex items-start gap-3">
          <ShieldAlert class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div>
            <p class="font-semibold">当前账号没有配置权限</p>
            <p class="mt-0.5 text-xs">仅授权财务管理员可修改开票抬头、差标上限、抽检比例与关账日。</p>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <UiButton as-child size="sm" variant="outline" class="bg-background text-foreground">
            <NuxtLink to="/approvals">返回我的审批</NuxtLink>
          </UiButton>
          <UiButton as-child size="sm" variant="outline" class="bg-background text-foreground">
            <NuxtLink to="/home">返回首页</NuxtLink>
          </UiButton>
        </div>
      </UiCard>

      <p v-if="message" role="status" class="rounded-lg bg-[var(--success-soft)] px-4 py-2.5 text-sm text-[var(--success)]">{{ message }}</p>
      <p v-if="failure" role="alert" class="rounded-lg bg-[var(--risk-soft)] px-4 py-2.5 text-sm text-[var(--risk)]">{{ failure }}</p>

      <form v-if="data?.canEdit" class="grid gap-5" @submit.prevent="save">
        <UiCard class="grid gap-3 p-5 text-sm">
          <h2 class="font-semibold">1. 公司开票抬头（实时联动开票信息卡与二维码）</h2>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid gap-1 text-xs text-muted-foreground">企业名称<UiInput v-model="form.companyName" required /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">纳税人识别号<UiInput v-model="form.taxId" required class="font-mono" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground sm:col-span-2">注册地址及电话<UiInput v-model="form.addressPhone" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">开户银行<UiInput v-model="form.bankName" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">银行账号<UiInput v-model="form.bankAccount" class="font-mono" /></label>
          </div>
        </UiCard>

        <UiCard class="grid gap-3 p-5 text-sm">
          <h2 class="font-semibold">2. 城市分档、差标与津贴口径</h2>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="grid gap-1 text-xs text-muted-foreground">一线城市（顿号分隔）<UiInput v-model="form.tier1Text" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">二线城市（顿号分隔）<UiInput v-model="form.tier2Text" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">P5 一线住宿上限（元/晚）<UiInput v-model="form.p5Tier1Yuan" inputmode="numeric" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">P5 二线住宿上限（元/晚）<UiInput v-model="form.p5Tier2Yuan" inputmode="numeric" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">出差日津贴/餐补（元/天）<UiInput v-model="form.dailyAllowanceYuan" inputmode="numeric" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">半天分界时刻（小时 8-18）<UiInput v-model="form.halfDayCutoffHour" inputmode="numeric" /></label>
          </div>
        </UiCard>

        <UiCard class="grid gap-3 p-5 text-sm">
          <h2 class="font-semibold">3. 合规开关、随机抽检与关账日</h2>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="flex items-center gap-2 rounded-lg border border-border p-3 text-xs">
              <input v-model="form.allowOverCapSubmit" type="checkbox" class="size-4 accent-[var(--primary)]" />
              <span>允许超标单据提交（需附特批说明）</span>
            </label>
            <label class="flex items-center gap-2 rounded-lg border border-border p-3 text-xs">
              <input v-model="form.requirePairedTaxiSheet" type="checkbox" class="size-4 accent-[var(--primary)]" />
              <span>聚合打车电子发票强校验成对行程单</span>
            </label>
            <label class="grid gap-1 text-xs text-muted-foreground">绿灯池随机抽检比例（0–100%）<UiInput v-model="form.samplingRatePct" inputmode="numeric" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground">月度关账日（每月 1–28 日）<UiInput v-model="form.monthCloseDay" inputmode="numeric" /></label>
            <label class="grid gap-1 text-xs text-muted-foreground sm:col-span-2">变更摘要备注（写入审计日志）<UiInput v-model="form.diffSummary" placeholder="例如：2027 Q1 上调 P5 一线住宿标准" /></label>
          </div>
          <div class="flex flex-wrap items-center gap-2 pt-2">
            <UiButton type="submit" :disabled="saving"><Save class="size-4" aria-hidden="true" />{{ saving ? '保存中…' : '保存并发布配置' }}</UiButton>
            <UiButton type="button" variant="outline" @click="refresh()">重新加载</UiButton>
          </div>
        </UiCard>

        <UiCard v-if="data.audit.length" class="grid gap-2 p-5 text-xs">
          <h2 class="text-sm font-semibold">最近配置变更审计</h2>
          <ul class="divide-y divide-border">
            <li v-for="entry in data.audit" :key="entry.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
              <span><strong>v{{ entry.version }}</strong> · {{ entry.diffSummary }} <span class="text-muted-foreground">（{{ entry.actorId }}）</span></span>
              <span class="font-mono text-muted-foreground">{{ shortDate(entry.createdAt) }}</span>
            </li>
          </ul>
        </UiCard>
      </form>
    </main>
  </div>
</template>
