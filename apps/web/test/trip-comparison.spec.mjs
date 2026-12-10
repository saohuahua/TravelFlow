import { expect, test } from '@playwright/test';

test('the agent compares the two scenarios and opens the exact policy cell after refresh', async ({ page }) => {
  await page.goto('/agent?trip=TRIP-001');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('button', { name: '会议延期两天，帮我看下行程受哪些影响', exact: true }).click();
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
  await expect(page.getByRole('navigation', { name: '差旅全周期进度' })).toBeVisible();
  await expect(page.getByRole('region', { name: '费用基准与预算池明细' })).toContainText('¥1,200');
  await expect(page.getByRole('region', { name: '变更试算记录' })).toContainText('B · 协议酒店');
  await page.goto('/home');
  await expect(page.getByRole('region', { name: '差旅核心指标' })).toContainText('¥5,000');
  await expect(page.getByText(/核对「华南客户交付」A\/B 变更试算方案/)).toBeVisible();
});

test('the employee can revise one hotel quote and recover the revised comparison after refresh', async ({ page }) => {
  await page.goto('/agent?trip=TRIP-001');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('button', { name: '会议延期两天，帮我看下行程受哪些影响', exact: true }).click();
  await page.getByRole('button', { name: '发送消息' }).click();
  const alternate = page.getByRole('region', { name: 'B · 协议酒店' });
  await expect(alternate.getByText(/3,460/)).toBeVisible();
  await page.getByText('调整试算条件', { exact: true }).click();
  await page.getByLabel('每晚报价（元）').fill('300');
  await page.getByRole('button', { name: '重新试算' }).click();
  await expect(alternate.getByText(/3,500/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'A · 原酒店' }).getByText(/3,800/)).toBeVisible();
  await page.reload();
  await expect(alternate.getByText(/超预算.*500/)).toBeVisible();
  await expect(page.getByText(/将 B 方案的新增住宿改为/)).toBeVisible();
});

test('a trip checkpoint opens a new branch and keeps the two comparisons separate', async ({ page }) => {
  await page.goto('/agent?trip=TRIP-001');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await page.getByRole('button', { name: '会议延期两天，帮我看下行程受哪些影响', exact: true }).click();
  await page.getByRole('button', { name: '发送消息' }).click();
  const alternate = page.getByRole('region', { name: 'B · 协议酒店' });
  await expect(alternate.getByText(/3,460/)).toBeVisible();
  const original = new URL(page.url()).searchParams.get('branch');
  await page.getByRole('button', { name: '打开会话分支' }).click();
  await page.getByRole('button', { name: '从检查点创建分支' }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('branch')).not.toBe(original);
  await expect(alternate.getByText(/3,460/)).toBeVisible();
  await page.getByText('调整试算条件', { exact: true }).click();
  await page.getByLabel('每晚报价（元）').fill('300');
  await page.getByRole('button', { name: '重新试算' }).click();
  await expect(alternate.getByText(/3,500/)).toBeVisible();
  await page.getByRole('button', { name: '打开会话分支' }).click();
  await page.getByLabel('对比其他分支').selectOption({ label: '主分支' });
  await expect(page.getByLabel('分支试算对比')).toContainText('3,460');
  await expect(page.getByLabel('分支试算对比')).toContainText('3,500');
  await page.getByRole('button', { name: '主分支', exact: true }).click();
  await expect(alternate.getByText(/3,460/)).toBeVisible();
});
