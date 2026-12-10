import { expect, test } from '@playwright/test';
import { receiptText } from './receipt-fixtures.mjs';

test('a trip owner uploads a receipt and sees the recovered attachment after refresh', async ({ page }) => {
  await page.goto('/auth');
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await expect(page).toHaveURL(/\/home$/);
  await page.goto('/trips/TRIP-001');
  const receipts = page.getByRole('region', { name: '行程凭证' });
  const name = `行程凭证-${test.info().project.name}.txt`;
  await receipts.getByLabel('选择凭证文件').setInputFiles({ name, mimeType: 'text/plain',
    buffer: Buffer.from(receiptText('taxi receipt', '45.20', '2026-12-02', `Document ref: TAXI-${test.info().project.name}`)) });
  await receipts.getByRole('button', { name: '上传凭证' }).click();
  await expect(receipts.getByRole('status')).toContainText('已上传 1 份');
  await page.reload();
  const item = receipts.getByRole('listitem').filter({ hasText: name });
  await expect(item).toContainText('45.20');
  await expect(item.getByRole('link', { name: '下载原件' })).toBeVisible();
});
