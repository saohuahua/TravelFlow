import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';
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
      NUXT_TRIP_MODE: 'mock', NUXT_DEMO_ATTACHMENTS: directory, NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
    await page.goto(`${origin}/trips?trip=TRIP-001`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    await page.getByRole('textbox', { name: '差旅消息' }).fill('会议延期两天，帮我看下行程受哪些影响');
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page.getByRole('region', { name: 'B · 协议酒店' }).getByText(/3,460/)).toBeVisible();
    await page.getByText('提交行程变更', { exact: true }).click();
    await page.getByLabel('选择试算方案').click();
    await page.getByRole('option', { name: 'B · 协议酒店' }).click();
    await page.getByLabel('变更理由').fill('客户会议延期两天');
    await page.getByLabel('申请不可抗力特批').check();
    await page.getByRole('button', { name: '生成确认单' }).click();
    await expect(page.getByRole('region', { name: '员工提交确认' })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: '确认提交变更' }).click();
    await expect(page.getByRole('region', { name: '财务审批' })).toContainText('待财务批准');
    context = await browser.newContext({ viewport: page.viewportSize() });
    const finance = await context.newPage();
    await finance.goto(`${origin}/finance`);
    await finance.getByRole('button', { name: '以 财务测试账号 登录演示' }).click();
    await finance.getByRole('button', { name: '批准行程变更' }).click();
    await expect(finance.getByRole('status')).toContainText('已批准');
    await page.goto(origin + '/trips/TRIP-001');
    const report = page.getByRole('region', { name: '费用对账' });
    await expect(report).toContainText('¥2,500');
    await expect(report).toContainText('¥3,460');
    const uploads = page.getByRole('region', { name: '行程凭证', exact: true });
    await uploads.getByLabel('选择凭证文件').setInputFiles(eightReceipts());
    await uploads.getByRole('button', { name: '上传凭证' }).click();
    await expect(uploads.getByRole('status')).toContainText('已上传 8 份');
    const precheck = page.getByRole('region', { name: '费用时间线与预检' });
    await expect(precheck.getByText('缺机票行程单', { exact: true })).toBeVisible();
    await expect(precheck.getByText(/孤立凭证.*128/)).toBeVisible();
    await precheck.getByRole('button', { name: '核对 hotel-invoice.pdf' }).click();
    await precheck.getByRole('button', { name: '定位金额' }).click();
    const source = page.getByLabel('原件定位', { exact: true });
    await expect(source.locator('mark')).toContainText('Amount: 900');
    if (mobile) await source.getByText('收起原件').click();
    await precheck.getByRole('button', { name: '核对 taxi.txt' }).click();
    await precheck.getByRole('button', { name: '定位票据号码' }).click();
    await expect(source.locator('mark')).toHaveText('Document ref: TX-1');
    if (mobile) await source.getByText('收起原件').click();
    await precheck.getByLabel('票据号码', { exact: true }).fill('TX-01');
    await precheck.getByText('保存字段订正').click();
    await expect(precheck).toContainText('TX-1 → TX-01');
    await page.reload();
    await precheck.getByRole('button', { name: '核对 taxi.txt' }).click();
    await expect(precheck.getByLabel('票据号码', { exact: true })).toHaveValue('TX-01');
    await precheck.getByRole('button', { name: '确认酒店费用' }).click();
    await expect(precheck.getByText('已确认可报', { exact: false })).toContainText('¥900');
    await precheck.getByRole('button', { name: '确认打车费用' }).click();
    await expect(precheck).toContainText('¥960');
    const claim = page.getByRole('region', { name: '行程报销' });
    await claim.getByRole('button', { name: '创建报销草稿' }).click();
    await claim.getByRole('button', { name: '提交报销', exact: true }).click();
    await claim.getByRole('button', { name: '确认提交报销' }).click();
    await expect(claim).toContainText('已提交');

    await finance.reload();
    const queue = finance.getByRole('region', { name: '报销审核队列' });
    await queue.getByLabel('报销状态').click();
    await finance.getByRole('option', { name: '已提交', exact: true }).click();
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
    await expect(finance.getByText('待补件', { exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(claim).toContainText('请补机票行程单');
    const check = claim.getByLabel('指定补件核对');
    await expect(check).toContainText('AIR-1');
    await uploads.getByLabel('选择凭证文件').setInputFiles([eightReceipts()[4], {
      name: 'wrong.txt', mimeType: 'text/plain', buffer: Buffer.from(
        receiptText('flight itinerary', '1200', '2026-12-02', 'Order: AIR-2\nDocument ref: IT-2\nRoute: Shanghai-Shenzhen')) }]);
    await uploads.getByRole('button', { name: '上传凭证' }).click();
    await expect(uploads.getByRole('status')).toContainText('已上传 1 份，1 份已存在');
    await expect(check).toContainText('AIR-2');
    await expect(check).toContainText('仍缺');
    await expect(precheck.getByLabel('费用对账')).toContainText('预检可报 ¥960');
    await uploads.getByLabel('选择凭证文件').setInputFiles({ name: 'itinerary.txt', mimeType: 'text/plain', buffer: Buffer.from(
      receiptText('flight itinerary', '1200', '2026-12-02', 'Order: AIR-1\nDocument ref: IT-1\nRoute: Shanghai-Shenzhen')) });
    await uploads.getByRole('button', { name: '上传凭证' }).click();
    await precheck.getByRole('button', { name: '确认机票费用' }).click();
    await expect(precheck).toContainText('¥2,510');
    await expect(check).toContainText('已匹配，待复核');
    await expect(precheck.getByLabel('费用对账')).toContainText('预检可报 ¥2,510');
    await claim.getByRole('button', { name: '提交补件', exact: true }).click();
    await claim.getByRole('button', { name: '确认提交补件' }).click();
    await expect(claim).toContainText('补件已提交');

    await finance.goto(caseUrl);
    await expect(review.getByLabel('费用对账')).toContainText('¥3,460');
    await expect(review.getByLabel('费用对账')).toContainText('¥2,510');
    await expect(review.getByLabel('补件差异')).toContainText('itinerary.txt');
    await expect(review.getByLabel('补件差异')).toContainText('¥1,550');
    await expect(review.getByLabel('指定补件核对')).toContainText('已匹配，待复核');
    await expect(review.getByLabel('指定补件核对')).toContainText('AIR-1');
    await review.getByRole('button', { name: '开始复核' }).click();
    await review.getByRole('button', { name: '确认开始审核' }).click();
    await review.getByRole('button', { name: '批准报销', exact: true }).click();
    await review.getByLabel('审核说明').fill('已核对改签回执和新增行程单');
    await review.getByRole('button', { name: '生成批准确认' }).click();
    await review.getByRole('button', { name: '确认批准报销' }).click();
    await expect(finance.getByText('审批通过', { exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(claim).toContainText('审批通过');
    await expect(claim).toContainText('¥2,510');
    await claim.getByText('查看审批通过时的对账明细').click();
    await expect(claim.getByLabel('费用对账')).toContainText('预检可报 ¥2,510');
  } finally {
    await context?.close();
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});

test('lost approval resolve response verifies committed state after reload without duplicate mutation', async ({ page }, info) => {
  test.setTimeout(60_000);
  const mobile = info.project.name === 'mobile';
  const origin = `http://127.0.0.1:${mobile ? 4197 : 4196}`;
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-approval-lost-'));
  let stop;
  try {
    stop = await launchBuiltServer(origin, {
      NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_TRIP_MODE: 'mock', NUXT_DEMO_ATTACHMENTS: directory, NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
    });
    await page.goto(`${origin}/trips?trip=TRIP-001`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    await page.getByRole('textbox', { name: '差旅消息' }).fill('会议延期两天，帮我看下行程受哪些影响');
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page.getByRole('region', { name: 'B · 协议酒店' }).getByText(/3,460/)).toBeVisible();
    await page.getByText('提交行程变更', { exact: true }).click();
    await page.getByLabel('选择试算方案').click();
    await page.getByRole('option', { name: 'B · 协议酒店' }).click();
    await page.getByLabel('变更理由').fill('客户会议延期两天');
    await page.getByRole('button', { name: '生成确认单' }).click();
    await expect(page.getByRole('region', { name: '员工提交确认' })).toBeVisible();

    let droppedResolves = 0;
    let dropActive = true;
    await page.route('**/api/actions/*/resolve', async (route) => {
      if (route.request().method() !== 'POST' || !dropActive) return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      try { await route.abort('failed'); } catch { /* route closed during reload */ }
      droppedResolves++;
    });

    await page.getByRole('button', { name: '确认提交变更' }).click();
    await expect.poll(() => droppedResolves).toBe(1);
    dropActive = false;
    await page.unroute('**/api/actions/*/resolve');
    await page.reload();

    let extraResolves = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/api\/actions\/[^/]+\/resolve$/.test(new URL(request.url()).pathname)) extraResolves++;
    });

    await expect(page.getByRole('region', { name: '财务审批' })).toContainText('待财务批准');
    await expect(page.getByText(/已核实最新状态|不会重复/)).toBeVisible({ timeout: 10_000 });
    expect(extraResolves).toBe(0);

    // Verify formal trip, budget pool and audit count were mutated only once.
    const overview = await page.evaluate(async () => (await fetch('/api/trips/TRIP-001/overview')).json());
    expect(overview.changeRequests.filter((c) => c.status === 'pending').length).toBe(1);
    expect(overview.trip.estimatedFen).toBe(250000);
    expect(overview.terms.projectAvailableFen).toBe(500000);
    const db = new DatabaseSync(join(directory, 'demo.sqlite'), { readOnly: true });
    try {
      const audits = db.prepare('SELECT COUNT(*) AS count FROM demo_trip_action_audit').get();
      expect(audits.count).toBe(1);
    } finally { db.close(); }
  } finally {
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
