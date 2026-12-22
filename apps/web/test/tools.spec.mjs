import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

const freshEmployee = test.extend({
  baseURL: async ({}, use, info) => {
    const origin = 'http://127.0.0.1:' + (info.project.name === 'mobile' ? 4216 : 4215);
    const directory = await mkdtemp(join(tmpdir(), 'travelflow-tools-browser-'));
    let stop;
    try {
      stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_TRIP_MODE: 'mock', NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite') });
      await use(origin);
    } finally {
      await stop?.();
      await rm(directory, { recursive: true, force: true });
    }
  },
});

async function signIn(page, target) {
  await page.goto(target);
  await expect(page).toHaveURL(/\/auth\?next=/);
  await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === target);
}

freshEmployee('tools center pins a favorite, opens a panel and records a personal expense', async ({ page }, testInfo) => {
  await signIn(page, '/tools');
  await expect(page.getByRole('heading', { name: '工具中心' })).toBeVisible();

  if (testInfo.project.name === 'desktop') {
    await expect(page.getByRole('link', { name: '工具中心', exact: true }).first()).toBeVisible();
  } else {
    await expect(page.locator('nav.shell-bottom a')).toHaveCount(4);
    await expect(page.getByRole('link', { name: '工具中心', exact: true })).toHaveCount(0);
  }

  await page.getByRole('button', { name: '收藏下一站', exact: true }).click();
  await expect(page.getByRole('region', { name: '收藏' })).toContainText('下一站');

  await page.getByRole('button', { name: '打开工具：下一站', exact: true }).first().click();
  const nextStop = page.getByRole('dialog', { name: '下一站' });
  await expect(nextStop).toBeVisible();
  await nextStop.getByRole('button', { name: '关闭工具面板' }).click();
  await expect(nextStop).toBeHidden();

  await page.getByRole('button', { name: '打开工具：个人消费速记', exact: true }).click();
  const panel = page.getByRole('dialog', { name: '个人消费速记' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('消费标题').fill('机场打车');
  await panel.getByLabel('金额（元）').fill('35');
  await panel.getByRole('button', { name: '记一笔' }).click();
  await expect(panel).toContainText('机场打车');
  await expect(panel).toContainText('个人消费合计 ¥35 · 不计入报销');

  await page.reload();
  const reloaded = page.getByRole('dialog', { name: '个人消费速记' });
  await expect(reloaded).toContainText('机场打车');
  await reloaded.getByRole('button', { name: '关闭工具面板' }).click();

  await page.getByRole('button', { name: '打开工具：天气与交通动态', exact: true }).click();
  const weather = page.getByRole('dialog', { name: '天气与交通动态' });
  await expect(weather).toContainText('未配置');
  await expect(weather).toContainText('尚未配置目的地天气数据源');
  await weather.getByRole('button', { name: '关闭工具面板' }).click();

  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 844 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 390, height: 844 });
  }
});

freshEmployee('wallet links to precheck and missing supplements in tool center', async ({ page }) => {
  await signIn(page, '/tools');
  await page.getByRole('button', { name: '打开工具：票夹与重复检查', exact: true }).click();
  const wallet = page.getByRole('dialog', { name: '票夹与重复检查' });
  await expect(wallet).toBeVisible();
  await expect(wallet).toContainText('还没有上传凭证');
  await wallet.getByRole('button', { name: '关闭工具面板' }).click();

  await page.getByRole('button', { name: '打开工具：缺票与补件', exact: true }).click();
  const missing = page.getByRole('dialog', { name: '缺票与补件' });
  await expect(missing).toContainText('当前行程没有待补件或缺票记录');
});

freshEmployee('assistant plus menu links to planning and tools center', async ({ page }) => {
  await signIn(page, '/trips?trip=TRIP-001');
  await page.getByRole('button', { name: '上传凭证、规划出差或打开工具中心' }).click();
  const toolsLink = page.getByRole('menuitem', { name: /工具中心与更多工具/ });
  await expect(toolsLink).toBeVisible();
  await expect(toolsLink).toHaveAttribute('href', '/tools');
});
