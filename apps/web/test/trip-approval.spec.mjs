import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

function originFor(info, slot) {
  return `http://127.0.0.1:${4232 + info.parallelIndex * 8 + info.repeatEachIndex * 4 + (info.project.name === 'desktop' ? 0 : 2) + slot}`;
}

test('employee submits an over-budget change and finance approves it after a refresh', async ({ page, browser }, info) => {
  test.setTimeout(45_000);
  const origin = originFor(info, 0);
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-approval-browser-'));
  let stop;
  let finance;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
    page.on('console', msg => { if (msg.type() === 'error') console.log('CONSOLE', msg.text().slice(0, 500)); });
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
    const pendingUrl = page.url();
    const prompt = page.getByRole('textbox', { name: '差旅消息' });
    let newRuns = 0;
    page.on('request', r => { if (r.method() === 'POST' && (r.url().endsWith('/api/runs') || r.url().endsWith('/consultations'))) newRuns++; });
    await prompt.fill('我的预算还剩多少？');
    await prompt.press('Enter');
    // 原试算轮与被追问的子分支各有一张概览卡，取最新的一张。
    const summary = page.getByRole('region', { name: '行程概览' }).last();
    await expect(summary).toContainText('行程剩余预算');
    await expect(summary).toContainText('¥500');
    await expect(summary).toContainText('¥3,000');
    expect(newRuns).toBe(1);
    const waiting = (await (await page.request.get(origin + '/api/home')).json()).todos;
    expect(waiting.map(item => [item.kind, item.audience])).toEqual([['pending_change', 'waiting']]);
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
    await page.goto(pendingUrl);
    await expect(page.getByRole('region', { name: '财务审批' })).toContainText('已批准');
    if (info.project.name !== 'desktop') await page.getByRole('button', { name: '行程信息' }).click();
    const latest = page.getByRole('region', { name: '最新行程' });
    await expect(latest).toContainText('3,460');
    await expect(latest).toContainText('4,040');
    await expect(latest).toContainText('12-05');
    expect((await (await page.request.get(origin + '/api/home')).json()).todos
      .filter(item => ['trip_comparison','pending_change'].includes(item.kind))).toEqual([]);
    await page.goto(origin + '/home');
    const notices = page.getByRole('region',{name:'审批结果通知'});
    await expect(notices.getByRole('link')).toHaveCount(1);
    await notices.getByRole('link',{name:/行程变更已批准/}).click();
    await expect(page.getByRole('region', { name: '行程变更申请' })).toContainText('已批准');
    await expect(page.getByRole('region', { name: '行程变更申请' })).toContainText('3,460');
    const report = page.getByRole('region', { name: '费用对账' });
    await expect(report).toContainText('¥2,500');
    await expect(report).toContainText('¥3,460');
    await expect(report).toContainText('¥960');
    await report.getByText('分类、凭证与批准依据').click();
    await expect(report).toContainText('当时另一方案估算 ¥3,800');
  } finally {
    await finance?.close();
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});

test('employee previews the pending request before replacing it with a new trial', async ({ page }, info) => {
  test.setTimeout(45_000);
  const origin = originFor(info, 1);
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-replace-browser-'));
  let stop;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
    await page.goto(`${origin}/trips?trip=TRIP-001`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    const prompt = page.getByRole('textbox', { name: '差旅消息' });
    await prompt.fill('会议延期两天，帮我看下行程受哪些影响');
    await page.getByRole('button', { name: '发送消息' }).click();
    await expect(page.getByRole('region', { name: 'B · 协议酒店' }).getByText(/3,460/)).toBeVisible();
    await page.getByText('提交行程变更', { exact: true }).click();
    await page.getByLabel('选择试算方案').click();
    await page.getByRole('option', { name: 'B · 协议酒店' }).click();
    await page.getByLabel('变更理由').fill('客户会议延期两天');
    await page.getByLabel('申请不可抗力特批').check();
    await page.getByRole('button', { name: '生成确认单' }).click();
    await page.getByRole('button', { name: '确认提交变更' }).click();
    await expect(page.getByRole('region', { name: '财务审批' })).toContainText('待财务批准');

    await prompt.fill('会议延期三天');
    await page.getByRole('button', { name: '预览替换待审申请' }).click();
    const diff = page.getByRole('region', { name: '替换差异预览' });
    await expect(diff).toContainText('当前待审方案');
    await expect(diff).toContainText('B · 协议酒店');
    await expect(diff).toContainText('申请金额');
    await expect(diff).toContainText('¥3,460');
    await expect(diff).toContainText('撤回后需重新试算并再次确认');
    await diff.getByRole('button', { name: '取消' }).click();
    await expect(diff).toHaveCount(0);
    expect((await page.request.get(`${origin}/api/trips/TRIP-001/pending-action`)).status()).toBe(200);

    await page.getByRole('button', { name: '预览替换待审申请' }).click();
    await page.getByRole('button', { name: '确认撤回并重新试算' }).click();
    await expect(page.getByRole('region', { name: '方案对比' })).toBeVisible();
    await expect.poll(async () => (await (await page.request.get(`${origin}/api/home`)).json()).todos
      .filter(item => item.kind === 'pending_change').length, { timeout: 8_000 }).toBe(0);
  } finally {
    try { await stop?.(); } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
