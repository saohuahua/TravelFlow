import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { demoTraceRuns } from './ai-trace-fixtures.mjs';
import { launchBuiltServer } from './built-server.mjs';

test('console routes enforce permissions and the authorized account can rerun V3 to V4', async ({ page }, info) => {
  test.setTimeout(55_000);
  const origin = 'http://127.0.0.1:' + (info.project.name === 'mobile' ? 4212 : 4211);
  const directory = await mkdtemp(join(tmpdir(), 'travelflow-ai-browser-'));
  let stop;
  try {
    stop = await launchBuiltServer(origin, { NUXT_DEMO_ENABLED: 'true', NUXT_DEMO_TEST_ACCOUNTS: 'true',
      NUXT_DEMO_DATABASE: join(directory, 'demo.sqlite'), NUXT_TRIP_API_KEY: '', NUXT_POLICY_API_KEY: '',
      NUXT_POLICY_WORKSPACE: '', NUXT_TRIP_MODE: 'mock', NUXT_POLICY_MODE: 'mock' });
    const login = (name) => page.getByRole('button', { name: '以 ' + name + ' 登录演示' }).click();
    await page.goto(origin + '/ai?tab=trace');
    await login('陈宇');
    // Employee login selects workbench home. A direct console route still checks the session role.
    await page.goto(origin + '/ai?tab=trace');
    await expect(page.getByRole('heading', { name: '当前账号无法访问 AI 控制台' })).toBeVisible();
    const employeeCookie = (await page.context().cookies()).find(({ name }) => name === 'travelflow_session');
    const runs = await demoTraceRuns(origin, employeeCookie.name + '=' + employeeCookie.value);
    await page.getByRole('link', { name: '切换账号' }).click();
    await login('Trace 只读账号');
    await page.goto(origin + '/ai?tab=sandbox');
    await expect(page.getByRole('heading', { name: '当前账号没有此功能的读取权限' })).toBeVisible();
    await page.goto(origin + '/ai?tab=eval');
    await expect(page.getByRole('heading', { name: '当前账号没有此功能的读取权限' })).toBeVisible();

    const tracePage = await page.goto(origin + '/ai?tab=trace&run=' + runs.policy);
    expect(tracePage.headers()['cache-control']).toBe('no-store');
    await expect(page.getByRole('region', { name: 'Trace 运行概览' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '制度问答瀑布图' })).toBeVisible();
    await page.getByRole('button', { name: /重排/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('columnheader', { name: '上阶段' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: '变化' })).toBeVisible();
    await expect(page.getByRole('table')).toContainText('invoice-v1:sec-1');
    await page.goto(origin + '/ai?tab=trace&run=' + runs.trip);
    await expect(page.getByText('模型实测 不可用')).toBeVisible();
    await page.getByRole('link', { name: '用员工账号打开分支' }).click();
    await login('陈宇');
    await expect(page).toHaveURL(/\/agent\?session=/);

    await page.goto(origin + '/auth?next=/ai');
    await login('AI 工程管理员');
    await page.getByRole('link', { name: 'Eval' }).click();
    const evalSection = page.getByRole('region', { name: 'Eval 评测控制台' });
    await expect(evalSection.getByText('金标数据集 · golden-v1')).toBeVisible();
    await evalSection.getByRole('button', { name: '运行评测' }).click();
    await expect(evalSection.getByRole('region', { name: 'E1 对照结果' })).toBeVisible({ timeout: 25_000 });
    await expect(evalSection.getByRole('region', { name: 'E4 稳定性结果' })).toContainText('pass^3');
    await expect(evalSection.getByText('通过 72 / 72')).toBeVisible();
    await expect(evalSection.getByText('只读回放 · 禁用写入')).toBeVisible();
    await evalSection.getByRole('button', { name: '运行评测', exact: true }).click();
    await expect(evalSection.getByText('版本回归对比')).toBeVisible({ timeout: 25_000 });
    await expect(evalSection.getByText('通过数 +0', { exact: false })).toBeVisible();
    await evalSection.getByLabel('对比基线').selectOption('');
    await expect(evalSection.getByText('版本回归对比')).toBeHidden();
    await evalSection.getByLabel('选择实验').selectOption('E1');
    await evalSection.getByLabel('选择数据集划分').selectOption('holdout');
    await evalSection.getByLabel('选择运行模式').selectOption('live');
    await evalSection.getByRole('button', { name: '运行评测' }).click();
    await expect(evalSection.getByText('通过 0 / 2')).toBeVisible({ timeout: 25_000 });
    await expect(evalSection.getByText('Live 门槛未通过', { exact: false })).toBeVisible();
    await expect(evalSection.getByLabel('对比基线')).toBeHidden();
    await expect(evalSection.getByText('版本回归对比')).toBeHidden();
    await evalSection.getByRole('button', { name: '仅失败', exact: true }).click();
    const comparisonTab = evalSection.getByRole('button', { name: '预期与实际对照' });
    if (await comparisonTab.isVisible()) await comparisonTab.click();
    await expect(evalSection.getByText(/LIVE_UNCONFIGURED: 缺少 NUXT_TRIP_API_KEY$/)).toBeVisible();
    await page.getByRole('link', { name: '规则沙盒' }).click();
    const compare = page.getByRole('region', { name: '规则沙盒' });
    await compare.getByRole('button', { name: '预览改动' }).click();
    await expect(compare.getByRole('heading', { name: 'V3 → V4 改动' })).toBeVisible();
    await expect(compare.getByText('hotel-v3:sec-4.2:p5-tier1', { exact: true })).toBeVisible();
    await compare.getByRole('button', { name: '确认保存草案' }).click();
    await expect(compare.getByRole('status')).toContainText('已保存草案');
    await compare.getByRole('button', { name: '运行回放', exact: true }).click();
    const result = compare.getByRole('region', { name: '回放结果' });
    await expect(result).toContainText('25% → 50%');
    await expect(result).toContainText('-¥400');
    await expect(result.getByLabel('价位区间超标分布')).toContainText('新增 5/5 超标');
    const table = result.getByRole('table');
    await expect(table.getByRole('row')).toHaveCount(21);
    await table.getByText('STAY-11', { exact: true }).click();
    await expect(result).toContainText('hotel-v3:sec-4.2:p5-tier1');
    await expect(result).toContainText(/hotel-v4-draft-/);
    await expect(result.getByText('逐样本模型调用 0 次')).toBeVisible();
    await result.getByText('回放校验信息').click();
    const hash = await result.getByLabel('输入哈希').innerText();
    await compare.getByRole('button', { name: '重跑同一草案' }).click();
    await expect(compare.getByRole('status').filter({ hasText: '回放完成。' })).toBeVisible();
    await expect(result.getByLabel('输入哈希')).toHaveText(hash);
    await expect(compare.getByRole('link', { name: /第 .* 次回放/ })).toHaveCount(2);
    await page.reload();
    await expect(result).toContainText('25% → 50%');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width + 1);
  } finally {
    await stop?.();
    await rm(directory, { recursive: true, force: true });
  }
});
