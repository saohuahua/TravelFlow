import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';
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

test('chat requires a trip before uploading and preserves the review reference after refresh', async ({ page }, info) => {
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-chat-receipts-'));
  const origin = `http://127.0.0.1:${info.project.name === 'mobile' ? 4238 : 4237}`;
  let stop;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'), NUXT_DEMO_ATTACHMENTS: join(directory, 'files'), NUXT_TRIP_MODE: 'mock' });
    await page.goto(origin + '/trips');
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    const posted = [];
    page.on('request', (request) => { if (request.method() === 'POST') posted.push({ url: request.url(), contentType: request.headers()['content-type'] }); });
    await page.getByRole('button', { name: '上传凭证、规划出差或打开工具中心' }).click();
    await page.getByRole('menuitem', { name: '拍照 / 传凭证' }).click();
    const panel = page.getByRole('dialog', { name: '凭证与报销' });
    await expect(panel.getByRole('button', { name: '选择文件' })).toHaveCount(0);
    await panel.getByLabel('凭证所属行程').click();
    await page.getByRole('option', { name: /华南客户交付/ }).click();
    await panel.getByLabel('选择凭证文件').setInputFiles({
      name: 'chat-taxi.txt', mimeType: 'text/plain',
      buffer: Buffer.from(receiptText('taxi invoice', '60', '2026-12-03', 'Document ref: CHAT-1')),
    });
    expect(posted.some(({ url }) => url.includes('/attachments') || url.endsWith('/api/runs'))).toBe(false);
    await expect(panel.getByRole('button', { name: '移除 chat-taxi.txt' })).toBeVisible();
    await panel.getByRole('button', { name: '上传并识别 1 份' }).click();
    await expect(panel.getByRole('status')).toContainText('已上传 1 份');
    await panel.getByRole('button', { name: '将凭证核对卡添加到对话' }).click();
    const card = page.getByRole('region', { name: '凭证核对卡' });
    await expect(card).toContainText('核对 1 份凭证');
    await page.reload();
    await card.getByRole('button', { name: '打开当前材料' }).click();
    await expect(panel.getByRole('region', { name: '费用时间线与预检' })).toBeVisible();
    expect(posted.filter(({ contentType }) => contentType?.includes('multipart/form-data')).map(({ url }) => new URL(url).pathname))
      .toEqual(['/api/trips/TRIP-001/attachments']);
  } finally {
    await stop?.();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a batch of two chat receipts previews and switches between them', async ({ page }, info) => {
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-chat-batch-'));
  const origin = `http://127.0.0.1:${info.project.name === 'mobile' ? 4248 : 4247}`;
  let stop;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'), NUXT_DEMO_ATTACHMENTS: join(directory, 'files'), NUXT_TRIP_MODE: 'mock' });
    await page.goto(origin + '/trips');
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    await page.getByRole('button', { name: '上传凭证、规划出差或打开工具中心' }).click();
    await page.getByRole('menuitem', { name: '拍照 / 传凭证' }).click();
    const panel = page.getByRole('dialog', { name: '凭证与报销' });
    await panel.getByLabel('凭证所属行程').click();
    await page.getByRole('option', { name: /华南客户交付/ }).click();
    await panel.getByLabel('选择凭证文件').setInputFiles([
      { name: 'batch-taxi.txt', mimeType: 'text/plain',
        buffer: Buffer.from(receiptText('taxi invoice', '60', '2026-12-03', 'Document ref: BATCH-1')) },
      { name: 'batch-hotel.txt', mimeType: 'text/plain',
        buffer: Buffer.from(receiptText('hotel invoice', '480', '2026-12-03', 'Document ref: BATCH-2')) },
    ]);
    await expect(panel.getByRole('button', { name: '移除 batch-hotel.txt' })).toBeVisible();
    await panel.getByRole('button', { name: '上传并识别 2 份' }).click();
    await expect(panel.getByRole('status')).toContainText('已上传 2 份');
    await panel.getByRole('button', { name: '核对本批凭证' }).click();
    const review = panel.getByRole('region', { name: '费用时间线与预检' });
    await expect(review).toBeVisible();
    await expect(review).toContainText('batch-taxi.txt');
    await expect(review).toContainText('batch-hotel.txt');
    await review.locator('summary').filter({ hasText: '订正凭证' }).click();
    await review.getByRole('button', { name: '展开需订正的凭证' }).click();
    await page.getByRole('option', { name: 'batch-taxi.txt' }).click();
    await expect(review.getByText('1 / 2')).toBeVisible();
    await review.getByRole('button', { name: '下一份' }).click();
    await expect(review.getByText('2 / 2')).toBeVisible();
    await panel.getByRole('tab', { name: '报销与补件' }).click();
    await expect(panel.getByRole('region', { name: '行程报销' })).toBeVisible();
  } finally {
    await stop?.();
    await rm(directory, { recursive: true, force: true });
  }
});
