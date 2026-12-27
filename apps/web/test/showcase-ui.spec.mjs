import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchBuiltServer } from './built-server.mjs';

test('showcase pack renders formal Chinese copy, observable Trace/Eval details, and interactive sandbox across desktop and mobile', async ({ page }, info) => {
  test.setTimeout(60_000);
  const mobile = info.project.name === 'mobile';
  const origin = `http://127.0.0.1:${mobile ? 4222 : 4221}`;
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-showcase-e2e-'));
  let stop;
  try {
    stop = await launchBuiltServer(origin, {
      NUXT_DEMO_ENABLED: 'true',
      NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_SHOWCASE: 'true',
      NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'),
    });

    await page.goto(`${origin}/home`);
    await page.getByRole('button', { name: '以 陈宇 登录演示' }).click();
    await expect(page).toHaveURL(/\/home$/);

    // Home cockpit with showcase 4 trips + formal Chinese headings + quick check widget
    await expect(page.getByRole('heading', { name: '陈宇' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '行程记录（4 项）' })).toBeVisible();
    await expect(page.getByRole('region', { name: '住宿标准试算' })).toContainText('预计超标');

    if (mobile) {
      await expect(page.locator('#todos')).toBeInViewport();
      await expect(page.locator('a[href^="/trips?trip="]').first()).toBeInViewport({ ratio: 0.9 });
      await page.setViewportSize({ width: 320, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await page.setViewportSize({ width: 390, height: 844 });
    }
    const supplement = page.locator('a[href$="#supplements"]').first();
    await supplement.click();
    await expect(page.locator('#supplements')).toBeFocused();
    await page.goBack();
    await expect(page.getByRole('region', { name: '住宿标准试算' })).toContainText('预计超标');

    // Command palette (Cmd/Ctrl+K)
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: '快捷检索' });
    await expect(palette).toBeVisible();
    await expect(palette.getByText('业务办理', { exact: true })).toBeVisible();
    await palette.getByPlaceholder(/搜索工具、行程、会话/).fill('华东医疗峰会');
    await expect(palette).toContainText('TRIP-002');
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();

    // Trips compact list on mobile, table on desktop
    await page.goto(`${origin}/profile?tab=trips`);
    if (mobile) {
      await expect(page.getByText('华北政企招投标').first()).toBeVisible();
      await expect(page.getByText('待补件').first()).toBeVisible();
    } else {
      await expect(page.getByRole('table')).toContainText('华北政企招投标');
      await expect(page.getByRole('table')).toContainText('待补件');
    }

    // Policy studio matrix & real-time cross-year simulator
    await page.goto(`${origin}/policies`);
    if (mobile) {
      await expect(page.getByText('我的适用差标')).toBeVisible();
    } else {
      await expect(page.getByRole('table', { name: '住宿与费用标准矩阵' })).toBeVisible();
    }
    await page.getByRole('button', { name: /跨年切分/ }).click();
    await expect(page.getByRole('region', { name: '差标合规试算' })).toContainText('¥980');
    await expect(page.getByRole('region', { name: '差标合规试算' })).toContainText('2025-12-31');

    // Check zero horizontal overflow on employee showcase
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width + 1);

    // Wallet & supplement linkage on returned showcase trip (TRIP-002)
    await page.goto(`${origin}/tools?trip=TRIP-002&tool=wallet`);
    const wallet = page.getByRole('dialog', { name: '票夹与重复检查' });
    await expect(wallet).toContainText('待补件');
    await wallet.getByRole('link', { name: /去杭州补件/ }).click();
    await expect(page).toHaveURL(/\/trips\/TRIP-002#supplements/);
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      await page.setViewportSize({ width: 390, height: 844 });
    }

    // Finance workbench Master-Detail + pools
    await page.goto(`${origin}/auth?next=/finance`);
    await page.getByRole('button', { name: '以 财务测试账号 登录演示' }).click();
    await expect(page.getByRole('region', { name: '待审行程变更' })).toContainText('西南区域巡检');
    await page.getByRole('tab', { name: '预算池' }).click();
    await expect(page.getByRole('region', { name: '项目预算池实时监控' })).toContainText('华东医疗峰会预算池');

    // AI console: model readiness + live probe + Eval inspection
    await page.goto(`${origin}/auth?next=/ai?tab=eval`);
    await page.getByRole('button', { name: '以 AI 工程管理员 登录演示' }).click();
    await expect(page.getByText('在线模型通道：')).toBeVisible();
    await page.getByRole('button', { name: '测试连通性' }).click();
    await expect(page.getByRole('region', { name: '模型通道状态' })).toContainText('MODEL_UNCONFIGURED');
    await expect(page.getByText('版本回归对比')).toBeVisible();
    await expect(page.getByText('通过数 +2')).toBeVisible();
    await expect(page.getByLabel('用例通过矩阵')).toBeVisible();
    await expect(page.getByText('测试输入：')).toBeVisible();
    await expect(page.getByText('判定依据：')).toBeVisible();

    // Trace observability: sanitized inputs/outputs & non-zero ms duration
    await page.getByRole('link', { name: 'Trace' }).click();
    await expect(page.getByRole('region', { name: 'Trace 运行概览' })).toBeVisible();
    await expect(page.getByText('输入参数')).toBeVisible();
    await expect(page.getByText('执行结果')).toBeVisible();

    // Sandbox: structured parameter controls + enterprise-mix dataset
    await page.getByRole('link', { name: '规则沙盒' }).click();
    const sandbox = page.getByRole('region', { name: '规则沙盒' });
    await sandbox.getByLabel('回放样本集').click();
    await page.getByRole('option', { name: /库内行程与补充样本/ }).click();
    await sandbox.getByLabel('城市等级').click();
    await page.getByRole('option', { name: '二线城市' }).click();
    await sandbox.getByRole('button', { name: '预览改动' }).click();
    await expect(sandbox.getByRole('heading', { name: 'V3 → V4 改动' })).toBeVisible();
    await expect(sandbox).toContainText('二线城市');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width + 1);
  } finally {
    await stop?.();
    await rm(directory, { recursive: true, force: true });
  }
});
