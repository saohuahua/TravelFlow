import { expect, test } from '@playwright/test';

test('policy question opens the cited version and anchors the source row', async ({ page }) => {
  await page.goto('/ask');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await expect(page.getByRole('heading', { name: '制度问答', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '深圳 P5 酒店住宿限额是多少？' }).click();
  await page.getByRole('button', { name: '发送消息' }).click();
  await expect(page.getByText(/住宿限额为 ¥500\/晚/)).toBeVisible();
  const citation = page.getByRole('button', { name: '住宿差旅标准 V3' });
  await citation.click();
  const drawer = page.getByRole('dialog', { name: '制度原文' });
  await expect(drawer.getByRole('row', { name: /P5–P6 一线城市/ })).toHaveAttribute('aria-current', 'true');
  await drawer.getByRole('link', { name: '在制度库查看' }).click();
  await expect(page).toHaveURL(/\/policies\?version=hotel-v3&anchor=/);
  await expect(page.getByRole('heading', { name: '制度库' })).toBeVisible();
  await expect(page.getByRole('row', { name: /P5–P6 一线城市/ })).toHaveAttribute('aria-current', 'true');
  await page.getByRole('navigation', { name: '制度版本' }).getByRole('link', { name: 'V2' }).click();
  await expect(page.getByRole('row', { name: /P5–P6 一线城市/ })).toContainText('¥480');
  await page.goto('/agent');
  await expect(page.getByRole('heading', { name: '差旅助手' })).toBeVisible();
  await expect(page.getByText('深圳 P5 酒店住宿限额是多少？')).toHaveCount(0);
});
