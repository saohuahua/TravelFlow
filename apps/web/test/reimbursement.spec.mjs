import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';
import { eightReceipts, receiptText } from './receipt-fixtures.mjs';

test('employees submit eight receipts and finance returns, reviews the supplement and approves', async ({ page, browser }, info) => {
  test.setTimeout(60_000);
  const mobile = info.project.name === 'mobile';
  const origin = `http://127.0.0.1:${mobile ? 4199 : 4198}`;
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-claims-browser-'));
  let stop;
  let context;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
    await page.goto(`${origin}/trips/TRIP-001`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    const uploads = page.getByRole('region', { name: '行程凭证', exact: true });
    await uploads.getByLabel('选择凭证文件').setInputFiles(eightReceipts());
    await uploads.getByRole('button', { name: '上传凭证' }).click();
    await expect(uploads.getByRole('status')).toContainText('已上传 8 份');
    const precheck = page.getByRole('region', { name: '费用时间线与预检' });
    await expect(precheck.getByText('缺机票行程单', { exact: true })).toBeVisible();
    await expect(precheck.getByText(/孤立凭证.*128/)).toBeVisible();
    await precheck.getByRole('button', { name: '确认酒店费用' }).click();
    await expect(precheck.getByText('已确认可报', { exact: false })).toContainText('¥900');
    await precheck.getByRole('button', { name: '确认打车费用' }).click();
    await expect(precheck).toContainText('¥960');
    const claim = page.getByRole('region', { name: '行程报销' });
    await claim.getByRole('button', { name: '创建报销草稿' }).click();
    await claim.getByRole('button', { name: '提交报销', exact: true }).click();
    await claim.getByRole('button', { name: '确认提交报销' }).click();
    await expect(claim).toContainText('已提交');

    context = await browser.newContext({ viewport: page.viewportSize() });
    const finance = await context.newPage();
    await finance.goto(`${origin}/finance`);
    await finance.getByRole('button', { name: '以 财务测试账号 登录演示' }).click();
    const queue = finance.getByRole('region', { name: '报销审核队列' });
    await queue.getByLabel('报销状态').selectOption('submitted');
    await queue.getByRole('link', { name: /查看报销单/ }).click();
    await expect(finance).toHaveURL(/\/finance\/cases\//);
    const caseUrl = finance.url();
    if (mobile) await finance.getByRole('button', { name: '凭证与时间线', exact: true }).click();
    await expect(finance.getByRole('region', { name: '凭证与时间线' }).getByText('hotel-invoice.pdf', { exact: true }).last()).toBeVisible();
    if (mobile) await finance.getByRole('button', { name: '适用制度', exact: true }).click();
    await finance.getByRole('button', { name: /住宿差旅标准 V3/ }).click();
    await expect(finance.getByLabel('制度条款')).toContainText('¥500');
    if (mobile) await finance.getByRole('button', { name: '审核结论', exact: true }).click();
    const review = finance.getByRole('region', { name: '审核结论' });
    await review.getByRole('button', { name: '开始审核', exact: true }).click();
    await review.getByRole('button', { name: '确认开始审核' }).click();
    await review.getByRole('button', { name: '退回补件', exact: true }).click();
    await review.getByLabel('退回理由').fill('请补机票行程单');
    await review.getByRole('checkbox', { name: '机票行程单' }).check();
    await review.getByRole('button', { name: '生成退回确认' }).click();
    await review.getByRole('button', { name: '确认退回补件' }).click();
    await expect(finance.getByText('待补件', { exact: true })).toBeVisible();
    await page.reload();
    await expect(claim).toContainText('请补机票行程单');
    await uploads.getByLabel('选择凭证文件').setInputFiles({ name: 'itinerary.txt', mimeType: 'text/plain', buffer: Buffer.from(
      receiptText('flight itinerary', '1200', '2026-12-02', 'Order: AIR-1\nDocument ref: IT-1\nRoute: Shanghai-Shenzhen')) });
    await uploads.getByRole('button', { name: '上传凭证' }).click();
    await precheck.getByRole('button', { name: '确认机票费用' }).click();
    await expect(precheck).toContainText('¥2,510');
    await claim.getByRole('button', { name: '提交补件', exact: true }).click();
    await claim.getByRole('button', { name: '确认提交补件' }).click();
    await expect(claim).toContainText('已补件');

    await finance.goto(caseUrl);
    await expect(review.getByLabel('补件差异')).toContainText('itinerary.txt');
    await expect(review.getByLabel('补件差异')).toContainText('¥1,550');
    await review.getByRole('button', { name: '开始复核' }).click();
    await review.getByRole('button', { name: '确认开始审核' }).click();
    await review.getByRole('button', { name: '批准报销', exact: true }).click();
    await review.getByLabel('审核说明').fill('已核对改签回执和新增行程单');
    await review.getByRole('button', { name: '生成批准确认' }).click();
    await review.getByRole('button', { name: '确认批准报销' }).click();
    await expect(finance.getByText('已通过', { exact: true })).toBeVisible();
    await page.reload();
    await expect(claim).toContainText('已通过');
    await expect(claim).toContainText('¥2,510');
  } finally {
    await context?.close();
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
