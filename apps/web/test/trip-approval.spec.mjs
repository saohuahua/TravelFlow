import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

test('employee submits an over-budget change and finance approves it after a refresh', async ({ page, browser }, info) => {
  test.setTimeout(45_000);
  const origin = `http://127.0.0.1:${info.project.name === 'desktop' ? 4192 : 4193}`;
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-approval-browser-'));
  let stop;
  let finance;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
    await page.goto(`${origin}/agent?trip=TRIP-001`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    await page.getByRole('button', { name: '会议延期两天，帮我看下行程受哪些影响', exact: true }).click();
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page.getByRole('region', { name: 'B · 协议酒店' }).getByText(/3,460/)).toBeVisible();
    await page.getByText('提交行程变更', { exact: true }).click();
    await page.getByLabel('选择试算方案').selectOption({ label: 'B · 协议酒店' });
    await page.getByLabel('变更理由').fill('客户会议延期两天');
    await page.getByLabel('申请不可抗力特批').check();
    await page.getByRole('button', { name: '生成确认单' }).click();
    await expect(page.getByRole('region', { name: '员工提交确认' })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: '确认提交变更' }).click();
    await expect(page.getByRole('region', { name: '财务审批' })).toContainText('待财务批准');
    const trip = await page.context().request.get(`${origin}/api/trips/TRIP-001`);
    expect(await trip.json()).toMatchObject({ estimatedFen: 250000, endDate: '2026-12-03' });

    finance = await browser.newContext({ viewport: page.viewportSize() });
    const reviewer = await finance.newPage();
    await reviewer.goto(`${origin}/finance`);
    await reviewer.getByRole('button', { name: '以 财务测试账号 登录演示' }).click();
    await expect(reviewer.getByRole('region', { name: '待审行程变更' })).toContainText('不可抗力特批申请');
    await reviewer.reload();
    await reviewer.getByRole('button', { name: '批准行程变更' }).click();
    await expect(reviewer.getByRole('status')).toContainText('已批准');
    await expect(page.getByRole('region', { name: '财务审批' })).toContainText('已批准');
    await page.goto(`${origin}/trips/TRIP-001`);
    await expect(page.getByRole('region', { name: '行程变更申请' })).toContainText('已批准');
    await expect(page.getByRole('region', { name: '行程变更申请' })).toContainText('3,460');
  } finally {
    await finance?.close();
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
