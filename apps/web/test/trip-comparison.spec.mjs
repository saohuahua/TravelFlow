import { expect, test } from '@playwright/test';

test('the agent compares the two scenarios and opens the exact policy cell after refresh', async ({ page }) => {
  await page.goto('/agent?trip=TRIP-001');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('button', { name: '会议延期两天，帮我看下行程受哪些影响' }).click();
  await page.getByRole('button', { name: '发送消息' }).click();
  const compare = page.getByRole('region', { name: '方案对比' });
  const impact = page.getByRole('region', { name: '变更影响' });
  await expect(impact.getByText(/2026-12-03 → 2026-12-05/)).toBeVisible();
  await expect(compare.getByRole('region', { name: 'A · 原酒店' }).getByText(/3,800/)).toBeVisible();
  const alternative = compare.getByRole('region', { name: 'B · 协议酒店' });
  await expect(alternative.getByText(/3,460/)).toBeVisible();
  await page.reload();
  await expect(alternative.getByText(/超预算.*460/)).toBeVisible();
  await alternative.getByRole('button', { name: /查看B/ }).click();
  const detail = page.getByRole('dialog', { name: '试算明细' });
  await expect(detail.getByText('新增住宿在制度限额内')).toBeVisible();
  await detail.getByRole('link', { name: /住宿差旅标准 V3/ }).click();
  await expect(page.getByRole('row', { name: /P5–P6 一线城市/ })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByText('与 V2 差异对比')).toBeVisible();

  await page.goto('/trips/TRIP-001');
  await expect(page.getByRole('region', { name: '费用基准与预算池明细' })).toContainText('¥1,200');
  await expect(page.getByRole('region', { name: '变更试算记录' })).toContainText('B · 协议酒店');
  await page.goto('/home');
  await expect(page.getByRole('region', { name: '差旅核心指标' })).toContainText('¥5,000');
  await expect(page.getByText(/核对「华南客户交付」A\/B 变更试算方案/)).toBeVisible();
});
